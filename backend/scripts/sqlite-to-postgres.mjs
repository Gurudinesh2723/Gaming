#!/usr/bin/env node
/**
 * SQLite to PostgreSQL migration for ProxPlay: schema, data, sequences, triggers, and a full verification.
 *
 *   node apps/server/scripts/sqlite-to-postgres.mjs --source <file.db> [--db StringArena] [--create-db] [--replace]
 *                                                   [--analyze-only] [--schema-only] [--verify-only] [--report <file.json>]
 *
 *   --analyze-only  read the source, report every problem, write nothing (no Postgres connection needed)
 *   --schema-only   create the complete structure (tables, indexes, constraints, triggers, functions) but load no rows
 *   --verify-only   write nothing; read every row back from Postgres and compare it with the source again
 *   --replace       rebuild a database that already has tables (without it the tool refuses to touch one)
 *   --emit-schema <file.sql>  write the complete PostgreSQL schema to a file and stop (no Postgres connection needed)
 *
 * Connection: the standard libpq environment, so credentials stay in the environment and never in a file or on the command line:
 *   PGHOST (default 127.0.0.1)  PGPORT (5432)  PGUSER (postgres)  PGPASSWORD   [PSQL = path to psql if it is not found]
 *
 * What it guarantees
 *   - The source file is opened READ ONLY and is never modified. Use a backup copy of the live file (admin Settings, Database backup).
 *   - Nothing is converted silently. Types are checked against what is really stored (integer, real, text, blob). Anything that
 *     does not map exactly (mixed storage types, NUL bytes, invalid UTF-8, unknown triggers, generated columns, collations,
 *     SQL functions in a CHECK or index, NULL in a primary key, WITHOUT ROWID) is reported and the migration STOPS.
 *   - Integers are read as 64 bit BigInt, reals are written with the shortest round trip text, text is checked as strict UTF-8.
 *   - All data loads in ONE transaction (all or nothing), constraints and secondary indexes are built after the load.
 *   - Afterwards EVERY row of every table is read back from Postgres and compared with SQLite (count plus an order independent
 *     SHA-256 based checksum, including the computed column). Any difference makes the run fail with a non zero exit code.
 *
 * SQLite semantics kept:
 *   - TEXT columns are COLLATE "C" (byte order, like SQLite BINARY): ordering and comparisons of ISO dates and ids stay the same.
 *   - users.email (COLLATE NOCASE) becomes citext. Dates and JSON stay TEXT exactly as stored.
 *   - INTEGER PRIMARY KEY (AUTOINCREMENT) becomes an identity column whose next value continues from sqlite_sequence.
 *   - credit_tx.agent_ref (computed) and the two matches.winner_team triggers are translated by hand (checked against the
 *     exact SQLite definition) and the translation is cross checked against the real data.
 */
import { DatabaseSync } from 'node:sqlite';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// ------------------------------------------------------------------ arguments and environment
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const SOURCE = opt('source');
const DBNAME = opt('db', 'StringArena');
const REPORT = opt('report');
/** Build the complete structure (tables, indexes, constraints, triggers, functions) from the source schema but load no rows. */
const SCHEMA_ONLY = flag('schema-only');
/** Write the complete PostgreSQL schema to this file and stop (no Postgres connection, nothing else written). */
const EMIT = opt('emit-schema');
if (!SOURCE || flag('help')) { console.log('usage: node sqlite-to-postgres.mjs --source <file.db> [--db StringArena] [--create-db] [--replace] [--analyze-only] [--report file.json]'); process.exit(SOURCE ? 0 : 2); }
if (!fs.existsSync(SOURCE)) { console.error(`source not found: ${SOURCE}`); process.exit(2); }

function findPsql() {
  if (process.env.PSQL) return process.env.PSQL;
  const base = 'C:/Program Files/PostgreSQL';
  try {
    const v = fs.readdirSync(base).filter((d) => fs.existsSync(`${base}/${d}/bin/psql.exe`)).sort((a, b) => Number(b) - Number(a))[0];
    if (v) return `${base}/${v}/bin/psql.exe`;
  } catch { /* not on Windows */ }
  return 'psql';
}
const PSQL = findPsql();
const penv = { ...process.env, PGCLIENTENCODING: 'UTF8', PGOPTIONS: '-c extra_float_digits=3 -c client_min_messages=warning', PGHOST: process.env.PGHOST ?? '127.0.0.1', PGUSER: process.env.PGUSER ?? 'postgres' };
const psqlArgs = (db, extra = []) => ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', db, ...extra];

const blockers = [];
const warnings = [];
const block = (m) => { blockers.push(m); };
const q = (id) => `"${String(id).replace(/"/g, '""')}"`;
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const log = (m) => console.log(m);
const T0 = Date.now();
const secs = () => `${((Date.now() - T0) / 1000).toFixed(1)}s`;

function psqlSync(db, sql, extra = []) {
  const r = spawnSync(PSQL, psqlArgs(db, extra), { input: sql, env: penv, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.error) throw new Error(`cannot run psql (${PSQL}): ${r.error.message}`);
  if (r.status !== 0) throw new Error(`psql failed (${r.status}): ${(r.stderr || '').trim()}`);
  return (r.stdout || '').trim();
}

// ------------------------------------------------------------------ SQL text scanner (strings, quoted identifiers, comments, parens)
function scan(sql, onChar) {
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      for (; j < sql.length; j++) { if (sql[j] === c) { if (sql[j + 1] === c) j++; else break; } }
      onChar({ kind: 'str', quote: c, text: sql.slice(i, j + 1), at: i });
      i = j + 1;
    } else if (c === '[') {
      const j = sql.indexOf(']', i);
      onChar({ kind: 'str', quote: '[', text: sql.slice(i, j + 1), at: i });
      i = j + 1;
    } else if (c === '-' && sql[i + 1] === '-') {
      const j = sql.indexOf('\n', i); onChar({ kind: 'cmt', text: ' ', at: i }); i = j < 0 ? sql.length : j + 1;
    } else if (c === '/' && sql[i + 1] === '*') {
      const j = sql.indexOf('*/', i); onChar({ kind: 'cmt', text: ' ', at: i }); i = j < 0 ? sql.length : j + 2;
    } else { onChar({ kind: 'chr', text: c, at: i }); i++; }
  }
}
/** Index of the paren that closes the one opened at `open`. */
function closeParen(sql, open) {
  let depth = 0, found = -1;
  scan(sql, (t) => { if (found >= 0 || t.at < open || t.kind !== 'chr') return; if (t.text === '(') depth++; else if (t.text === ')') { depth--; if (depth === 0) found = t.at; } });
  return found;
}
function splitTop(body) {
  const parts = []; let depth = 0, start = 0;
  scan(body, (t) => { if (t.kind !== 'chr') return; if (t.text === '(') depth++; else if (t.text === ')') depth--; else if (t.text === ',' && depth === 0) { parts.push(body.slice(start, t.at)); start = t.at + 1; } });
  parts.push(body.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}
/** Text of every CHECK (...) clause found at any depth outside string literals. */
function findChecks(sql) {
  const out = []; const words = [];
  let buf = '';
  const flush = () => { if (buf) { words.push({ w: buf, end: null }); buf = ''; } };
  let idx = 0;
  const pos = [];
  scan(sql, (t) => { if (t.kind === 'chr' && /[A-Za-z_]/.test(t.text)) { if (!buf) idx = t.at; buf += t.text; } else if (t.kind === 'chr' && /\d/.test(t.text) && buf) buf += t.text; else { if (buf) { pos.push({ w: buf, at: idx, end: t.at }); buf = ''; } } });
  if (buf) pos.push({ w: buf, at: idx, end: sql.length });
  for (const p of pos) {
    if (p.w.toUpperCase() !== 'CHECK') continue;
    const open = sql.indexOf('(', p.end);
    if (open < 0 || sql.slice(p.end, open).trim() !== '') continue;
    const close = closeParen(sql, open);
    out.push(sql.slice(open + 1, close).trim());
  }
  return out;
}
/** The statement without comments (a comment becomes one space), strings and quoted identifiers untouched. */
const cleanSql = (sql) => { let out = ''; scan(sql, (t) => { out += t.text; }); return out; };
const stripLits = (s) => { let out = ''; scan(s, (t) => { out += t.kind === 'str' ? ' ' : t.text; }); return out; };
const norm = (s) => s.replace(/\s+/g, ' ').replace(/\s*([(),])\s*/g, '$1').trim();

// ------------------------------------------------------------------ hand translated objects (compared with the exact SQLite definition)
const AGENT_REF_SQLITE = norm(`CASE
  WHEN kind IN ('match_entry','match_payout','match_refund') THEN CAST(substr(idem_key, length(rtrim(idem_key, '0123456789')) + 1) AS INTEGER)
  WHEN kind IN ('tournament_entry','tournament_prize','tournament_refund') THEN CAST(substr(idem_key, CASE WHEN instr(idem_key, ':prize:') > 0 THEN instr(idem_key, ':prize:') ELSE instr(idem_key, ':entry:') END + 7) AS INTEGER)
  END`);
const AGENT_REF_PG = `CASE
    WHEN kind IN ('match_entry','match_payout','match_refund') THEN sax_cast_int(substring(idem_key from '[0-9]*$'))
    WHEN kind IN ('tournament_entry','tournament_prize','tournament_refund') THEN sax_cast_int(substr(idem_key, CASE WHEN strpos(idem_key, ':prize:') > 0 THEN strpos(idem_key, ':prize:') ELSE strpos(idem_key, ':entry:') END + 7))
  END`;
const GENERATED = { 'credit_tx.agent_ref': { sqlite: AGENT_REF_SQLITE, pg: AGENT_REF_PG, type: 'BIGINT' } };

const WINNER_BODY = norm(`BEGIN UPDATE matches SET winner_team = CASE WHEN json_valid(NEW.result) THEN json_extract(NEW.result, '$.winnerTeam') END WHERE id = NEW.id; END`);
const TRIGGERS = {
  trg_matches_winner_ins: { table: 'matches', head: norm('CREATE TRIGGER trg_matches_winner_ins AFTER INSERT ON matches WHEN NEW.result IS NOT NULL'), body: WINNER_BODY,
    pg: `CREATE TRIGGER trg_matches_winner_ins BEFORE INSERT ON "matches" FOR EACH ROW WHEN (NEW.result IS NOT NULL) EXECUTE FUNCTION sax_matches_winner()` },
  trg_matches_winner_upd: { table: 'matches', head: norm('CREATE TRIGGER trg_matches_winner_upd AFTER UPDATE OF result ON matches'), body: WINNER_BODY,
    pg: `CREATE TRIGGER trg_matches_winner_upd BEFORE UPDATE OF result ON "matches" FOR EACH ROW EXECUTE FUNCTION sax_matches_winner()` },
};
const HELPERS_SQL = `
-- SQLite CAST(text AS INTEGER): optional leading whitespace, optional sign, leading digits; nothing numeric gives 0; clamps to int64.
CREATE FUNCTION sax_cast_int(t text) RETURNS bigint LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $f$
  SELECT CASE WHEN m IS NULL THEN 0::bigint ELSE LEAST(GREATEST(m::numeric, -9223372036854775808::numeric), 9223372036854775807::numeric)::bigint END
  FROM (SELECT substring(t from '^[ \\t\\n\\v\\f\\r]*([+-]?[0-9]+)') AS m) s
$f$;
-- SQLite json_extract(result, '$.winnerTeam') stored into an INTEGER column (integral numbers and booleans; anything else NULL).
CREATE FUNCTION sax_winner_team(r text) RETURNS bigint LANGUAGE plpgsql STABLE AS $f$
DECLARE j jsonb; v jsonb; n numeric; s text;
BEGIN
  IF r IS NULL OR NOT pg_input_is_valid(r, 'jsonb') THEN RETURN NULL; END IF;
  j := r::jsonb;
  IF jsonb_typeof(j) <> 'object' THEN RETURN NULL; END IF;
  v := j -> 'winnerTeam';
  IF v IS NULL THEN RETURN NULL; END IF;
  IF jsonb_typeof(v) = 'boolean' THEN RETURN CASE WHEN v = 'true'::jsonb THEN 1 ELSE 0 END; END IF;
  -- SQLite INTEGER affinity turns text that is an integer literal into that integer
  IF jsonb_typeof(v) = 'string' THEN
    s := btrim(v #>> '{}', E' \\t\\n\\r\\f\\v');
    IF s ~ '^[+-]?[0-9]+$' THEN
      n := s::numeric;
      IF n BETWEEN -9223372036854775808 AND 9223372036854775807 THEN RETURN n::bigint; END IF;
    END IF;
    RETURN NULL;
  END IF;
  IF jsonb_typeof(v) = 'number' THEN
    n := (v #>> '{}')::numeric;
    IF n = trunc(n) AND n BETWEEN -9223372036854775808 AND 9223372036854775807 THEN RETURN n::bigint; END IF;
  END IF;
  RETURN NULL;
END $f$;
CREATE FUNCTION sax_matches_winner() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  NEW.winner_team := sax_winner_team(NEW.result);
  RETURN NEW;
END $f$;
`;

// ------------------------------------------------------------------ default value translation
const TS_DEFAULT = `to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
function translateDefault(table, col, d, pgType) {
  const t = String(d).trim();
  if (/^NULL$/i.test(t)) return 'NULL';
  if (/^[-+]?\d+$/.test(t) || /^[-+]?\d+\.\d+([eE][-+]?\d+)?$/.test(t)) return pgType === 'TEXT' ? lit(t) : t;
  if (/^'(?:[^']|'')*'$/.test(t)) return t;
  const wrapped = t.startsWith('(') && closeParen(t, 0) === t.length - 1;
  const n = (wrapped ? t.slice(1, -1) : t).replace(/\s+/g, '');
  if (n === "strftime('%Y-%m-%dT%H:%M:%fZ','now')") return TS_DEFAULT;
  if (/^CURRENT_TIMESTAMP$/i.test(t) || n === "datetime('now')") return `to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`;
  if (n === "strftime('%s','now')") return pgType === 'TEXT' ? `floor(extract(epoch FROM now()))::bigint::text` : 'floor(extract(epoch FROM now()))::bigint';
  block(`default of ${table}.${col} is not translated: ${t}`);
  return 'NULL';
}

// ------------------------------------------------------------------ read the SQLite model
function readModel(db) {
  const master = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
  const model = { tables: [], triggers: [], seq: new Map(), nocase: false };
  for (const o of master) if (o.type === 'view') block(`view ${o.name} is not supported`);
  for (const o of master.filter((x) => x.type === 'table')) {
    if (/^\s*CREATE\s+VIRTUAL/i.test(o.sql)) { block(`virtual table ${o.name} is not supported`); continue; }
    const t = { name: o.name, sql: o.sql, cols: [], pk: [], uniques: [], fks: [], indexes: [], checks: [], autoinc: false, identity: null };
    const sqlc = cleanSql(o.sql);
    const open = sqlc.indexOf('(');
    const close = closeParen(sqlc, open);
    const tail = sqlc.slice(close + 1);
    if (/WITHOUT\s+ROWID/i.test(tail)) block(`table ${o.name} is WITHOUT ROWID (not supported)`);
    const items = splitTop(sqlc.slice(open + 1, close));
    const colItem = new Map();
    for (const it of items) {
      if (/^(CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY)\b/i.test(it)) { t.checks.push(...findChecks(it)); if (/ON\s+CONFLICT/i.test(stripLits(it))) block(`${o.name}: ON CONFLICT clause`); continue; }
      const m = /^(?:"((?:[^"]|"")+)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_]\w*))\s*(.*)$/s.exec(it);
      if (!m) { block(`${o.name}: cannot parse column definition: ${it.slice(0, 60)}`); continue; }
      const name = (m[1] ?? m[2] ?? m[3] ?? m[4]).replace(/""/g, '"');
      colItem.set(name, it);
      t.checks.push(...findChecks(m[5]));
      if (/ON\s+CONFLICT/i.test(stripLits(m[5]))) block(`${o.name}.${name}: ON CONFLICT clause`);
    }
    if (/AUTOINCREMENT/i.test(stripLits(sqlc))) t.autoinc = true;
    for (const c of db.prepare(`PRAGMA table_xinfo(${q(o.name)})`).all()) {
      if (c.hidden === 1) { block(`${o.name}.${c.name}: hidden column`); continue; }
      const item = colItem.get(c.name) ?? '';
      const collate = /\bCOLLATE\s+([A-Za-z_]+)/i.exec(stripLits(item).replace(/\s+/g, ' '))?.[1]?.toUpperCase() ?? null;
      const decl = String(c.type ?? '').toUpperCase().trim();
      const aff = /INT/.test(decl) ? 'INTEGER' : /CHAR|CLOB|TEXT/.test(decl) ? 'TEXT' : /BLOB/.test(decl) || decl === '' ? 'BLOB' : /REAL|FLOA|DOUB/.test(decl) ? 'REAL' : 'NUMERIC';
      t.cols.push({ cid: c.cid, name: c.name, decl, aff, notnull: !!c.notnull, dflt: c.dflt_value, pk: c.pk, generated: c.hidden === 2 || c.hidden === 3, stored: c.hidden === 3, collate, item });
    }
    t.pk = t.cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
    t.hasRowidPk = t.pk.length === 1 && t.cols.find((c) => c.name === t.pk[0]).decl === 'INTEGER';
    for (const il of db.prepare(`PRAGMA index_list(${q(o.name)})`).all()) {
      const cols = db.prepare(`PRAGMA index_xinfo(${q(il.name)})`).all().filter((x) => x.key === 1);
      if (il.origin === 'u') t.uniques.push(cols.map((x) => x.name));
      else if (il.origin === 'c') {
        const sql = db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(il.name)?.sql;
        t.indexes.push({ name: il.name, unique: !!il.unique, partial: !!il.partial, cols: cols.map((x) => ({ name: x.name, desc: !!x.desc, coll: x.coll })), sql });
      }
    }
    const fk = new Map();
    for (const f of db.prepare(`PRAGMA foreign_key_list(${q(o.name)})`).all()) { if (!fk.has(f.id)) fk.set(f.id, { table: f.table, from: [], to: [], onDelete: f.on_delete, onUpdate: f.on_update }); const e = fk.get(f.id); e.from[f.seq] = f.from; e.to[f.seq] = f.to; }
    t.fks = [...fk.values()];
    model.tables.push(t);
  }
  for (const o of master.filter((x) => x.type === 'trigger')) model.triggers.push(o);
  try { for (const r of db.prepare('SELECT name, seq FROM sqlite_sequence').all()) model.seq.set(r.name, BigInt(r.seq)); } catch { /* no AUTOINCREMENT tables */ }
  return model;
}

// ------------------------------------------------------------------ analysis and type decisions
const PGTYPE = { INTEGER: 'BIGINT', TEXT: 'TEXT', REAL: 'DOUBLE PRECISION', BLOB: 'BYTEA' };
const SQ_CLASS = { INTEGER: 'integer', TEXT: 'text', REAL: 'real', BLOB: 'blob' };
function analyse(db, model) {
  const byName = new Map(model.tables.map((t) => [t.name, t]));
  for (const t of model.tables) {
    for (const c of t.cols) {
      if (c.aff === 'NUMERIC') block(`${t.name}.${c.name}: declared type "${c.decl}" has NUMERIC affinity (mixed storage), not supported`);
      if (c.collate && c.collate !== 'NOCASE') block(`${t.name}.${c.name}: COLLATE ${c.collate} is not supported`);
      if (c.collate === 'NOCASE') { if (c.aff !== 'TEXT') block(`${t.name}.${c.name}: NOCASE on a non text column`); else { c.pgType = 'CITEXT'; model.nocase = true; } }
      c.pgType = c.pgType ?? (c.generated ? null : PGTYPE[c.aff]);
      if (c.generated) {
        const g = GENERATED[`${t.name}.${c.name}`];
        const m = /\bAS\s*\(/i.exec(c.item);
        const expr = m ? c.item.slice(m.index + m[0].length - 1, closeParen(c.item, m.index + m[0].length - 1) + 1).slice(1, -1) : '';
        if (!g) block(`${t.name}.${c.name}: generated column without a translation`);
        else if (norm(expr) !== g.sqlite) block(`${t.name}.${c.name}: generated expression differs from the translated one`);
        else { c.pgType = g.type; c.genPg = g.pg; }
      }
    }
    // constraints: CHECK expressions may only use the table's columns and plain operators
    const names = new Set(t.cols.map((c) => c.name.toUpperCase()));
    const ok = new Set(['IN', 'AND', 'OR', 'NOT', 'NULL', 'IS', 'BETWEEN', 'LENGTH', 'TRUE', 'FALSE']);
    t.pgChecks = [];
    for (const ck of t.checks) {
      const bad = [...stripLits(ck).matchAll(/[A-Za-z_]\w*/g)].map((m) => m[0]).filter((w) => !names.has(w.toUpperCase()) && !ok.has(w.toUpperCase()));
      if (bad.length || /\bLIKE\b|\bGLOB\b/i.test(ck)) block(`${t.name}: CHECK uses unsupported SQL (${bad.join(', ') || 'LIKE/GLOB'}): ${ck}`);
      else t.pgChecks.push(ck);
    }
    for (const ix of t.indexes) {
      if (!ix.sql) { block(`index ${ix.name}: no SQL`); continue; }
      if (ix.cols.some((x) => x.name == null)) block(`index ${ix.name}: expression index is not supported`);
      for (const x of ix.cols) { const c = t.cols.find((cc) => cc.name === x.name); if (x.coll && x.coll !== 'BINARY' && !(x.coll === 'NOCASE' && c?.collate === 'NOCASE')) block(`index ${ix.name}: collation ${x.coll}`); }
      let pred = null;
      if (ix.partial) {
        const s = ix.sql; const inner = s.indexOf('('); const cl = closeParen(s, inner);
        const m = /^\s*WHERE\s+([\s\S]+)$/i.exec(s.slice(cl + 1));
        if (!m) block(`index ${ix.name}: cannot read the WHERE predicate`);
        else {
          const bad = [...stripLits(m[1]).matchAll(/[A-Za-z_]\w*/g)].map((x) => x[0]).filter((w) => !names.has(w.toUpperCase()) && !ok.has(w.toUpperCase()));
          if (bad.length) block(`index ${ix.name}: predicate uses unsupported SQL (${bad.join(', ')})`); else pred = m[1].trim();
        }
      }
      ix.pred = pred;
    }
    for (const f of t.fks) {
      const parent = byName.get(f.table);
      if (!parent) { block(`${t.name}: foreign key to missing table ${f.table}`); continue; }
      f.to = f.to.map((x, i) => x ?? parent.pk[i]);
      if (f.onDelete === 'SET DEFAULT' || f.onUpdate === 'SET DEFAULT') block(`${t.name}: SET DEFAULT foreign key action`);
    }
    t.defaults = t.cols.map((c) => (c.dflt != null && !c.generated ? translateDefault(t.name, c.name, c.dflt, c.pgType) : null));
  }
  for (const tr of model.triggers) {
    const spec = TRIGGERS[tr.name];
    const m = /^(.*?)\bBEGIN\b/is.exec(tr.sql);
    const head = m ? norm(m[1]) : '';
    const body = norm('BEGIN' + tr.sql.slice(m ? m[1].length + 5 : 0));
    if (!spec) block(`trigger ${tr.name} has no translation`);
    else if (head !== spec.head || body !== spec.body) block(`trigger ${tr.name} differs from the translated definition`);
    else tr.pg = spec.pg;
  }
  // what is really stored must fit the target type exactly
  for (const t of model.tables) {
    const parts = ['COUNT(*) AS n'];
    t.cols.forEach((c, i) => {
      const want = SQ_CLASS[c.aff];
      if (want) parts.push(`SUM(CASE WHEN typeof(${q(c.name)}) NOT IN ('${want}','null') THEN 1 ELSE 0 END) AS bad${i}`);
      if (c.aff === 'TEXT' && !c.generated) parts.push(`SUM(CASE WHEN instr(CAST(${q(c.name)} AS BLOB), x'00') > 0 THEN 1 ELSE 0 END) AS nul${i}`);
      if (t.pk.includes(c.name) && !c.notnull) parts.push(`SUM(CASE WHEN ${q(c.name)} IS NULL THEN 1 ELSE 0 END) AS pknull${i}`);
    });
    const r = db.prepare(`SELECT ${parts.join(', ')} FROM ${q(t.name)}`).get();
    t.rows = Number(r.n);
    t.cols.forEach((c, i) => {
      if (r[`bad${i}`]) block(`${t.name}.${c.name}: ${r[`bad${i}`]} value(s) are not ${SQ_CLASS[c.aff]} (column is ${c.decl || 'untyped'})`);
      if (r[`nul${i}`]) block(`${t.name}.${c.name}: ${r[`nul${i}`]} text value(s) contain a NUL byte (Postgres cannot store them)`);
      if (r[`pknull${i}`]) block(`${t.name}.${c.name}: NULL in a primary key column (${r[`pknull${i}`]} rows)`);
    });
  }
  // text must be strict UTF-8 (checked here, before anything is written, by decoding every text value once)
  for (const t of model.tables) {
    const tc = t.cols.filter((c) => c.aff === 'TEXT' && !c.generated);
    if (!tc.length) continue;
    const stmt = db.prepare(`SELECT ${tc.map((c, i) => `CAST(${q(c.name)} AS BLOB) AS c${i}`).join(', ')} FROM ${q(t.name)}`);
    const bad = new Map(); let rowNo = 0;
    for (const row of stmt.iterate()) {
      rowNo++;
      for (let i = 0; i < tc.length; i++) {
        const v = row[`c${i}`];
        if (v === null) continue;
        try { dec.decode(v); } catch { const e = bad.get(tc[i].name) ?? { n: 0, first: rowNo }; e.n++; bad.set(tc[i].name, e); }
      }
    }
    for (const [col, e] of bad) block(`${t.name}.${col}: ${e.n} text value(s) are not valid UTF-8 (first at row ${e.first} in scan order)`);
  }
  const fkv = db.prepare('PRAGMA foreign_key_check').all();
  model.fkViolations = fkv.length;
  if (fkv.length) warnings.push(`${fkv.length} foreign key violation(s) already exist in the source; those constraints are added NOT VALID (nothing is changed or dropped)`);
}

// ------------------------------------------------------------------ DDL
function ddlTable(t) {
  const lines = t.cols.map((c, i) => {
    let s = `${q(c.name)} ${c.pgType}`;
    if (c.pgType === 'TEXT') s += ' COLLATE "C"';
    if (c.generated) return `${s} GENERATED ALWAYS AS (${c.genPg}) STORED`;
    if (t.hasRowidPk && c.name === t.pk[0]) return `${s} GENERATED BY DEFAULT AS IDENTITY`;
    if (c.notnull || t.pk.includes(c.name)) s += ' NOT NULL';
    if (t.defaults[i] != null) s += ` DEFAULT ${t.defaults[i]}`;
    return s;
  });
  if (t.pk.length) lines.push(`PRIMARY KEY (${t.pk.map(q).join(', ')})`);
  for (const u of t.uniques) lines.push(`UNIQUE (${u.map(q).join(', ')})`);
  for (const ck of t.pgChecks) lines.push(`CHECK (${ck})`);
  return `CREATE TABLE ${q(t.name)} (\n  ${lines.join(',\n  ')}\n);`;
}
const ddlIndex = (t, ix) => `CREATE ${ix.unique ? 'UNIQUE ' : ''}INDEX ${q(ix.name)} ON ${q(t.name)} (${ix.cols.map((c) => q(c.name) + (c.desc ? ' DESC' : '')).join(', ')})${ix.pred ? ` WHERE ${ix.pred}` : ''};`;
/** The complete PostgreSQL structure as one SQL file, in the same order the loader creates it (no data, sequences start at 1). */
function schemaSql(model) {
  const out = [
    '-- ProxPlay: PostgreSQL schema',
    '-- Generated by apps/server/scripts/sqlite-to-postgres.mjs --emit-schema from a database created by the app itself',
    '-- (apps/server/src/db.ts plus the tables the wallet, finance, memo, provider and pairing modules create).',
    `-- ${model.tables.length} tables. Do not edit by hand: change the app schema and generate again (see db/postgres/README.md).`,
    '-- Apply to an empty database: psql -v ON_ERROR_STOP=1 -1 -d <database> -f db/postgres/schema.sql',
    '',
    'SET client_encoding = \'UTF8\';',
  ];
  if (model.nocase) out.push('CREATE EXTENSION IF NOT EXISTS citext;');
  out.push('', '-- helper functions used by computed columns and triggers', HELPERS_SQL.trim(), '', '-- tables');
  for (const t of model.tables) out.push(ddlTable(t), '');
  out.push('-- indexes');
  for (const t of model.tables) for (const ix of t.indexes) out.push(ddlIndex(t, ix));
  out.push('', '-- foreign keys');
  for (const t of model.tables) t.fks.forEach((f, i) => out.push(ddlFk(t, f, i, false)));
  out.push('', '-- triggers');
  for (const tr of model.triggers) out.push(tr.pg + ';');
  return out.join('\n') + '\n';
}
const ddlFk = (t, f, i, notValid) => `ALTER TABLE ${q(t.name)} ADD CONSTRAINT ${q(`${t.name}_fk${i + 1}`)} FOREIGN KEY (${f.from.map(q).join(', ')}) REFERENCES ${q(f.table)} (${f.to.map(q).join(', ')})${f.onDelete !== 'NO ACTION' ? ` ON DELETE ${f.onDelete}` : ''}${f.onUpdate !== 'NO ACTION' ? ` ON UPDATE ${f.onUpdate}` : ''}${notValid ? ' NOT VALID' : ''};`;

// ------------------------------------------------------------------ row encoding (COPY text format) and canonical hashing
const loadCols = (t) => t.cols.filter((c) => !c.generated);
function selectSql(t, cols) {
  return `SELECT ${cols.map((c, i) => (c.aff === 'TEXT' ? `CAST(${q(c.name)} AS BLOB)` : q(c.name)) + ` AS c${i}`).join(', ')} FROM ${q(t.name)}`;
}
const dec = new TextDecoder('utf-8', { fatal: true });
function sqliteValue(c, v, where) {
  if (v === null || v === undefined) return null;
  if (c.aff === 'TEXT') { try { return dec.decode(v); } catch { throw new Error(`${where}: text is not valid UTF-8`); } }
  return v; // bigint, number or Uint8Array
}
const realRepr = (n) => (Object.is(n, -0) ? '-0' : Number.isNaN(n) ? 'NaN' : n === Infinity ? 'Infinity' : n === -Infinity ? '-Infinity' : String(n));
function copyField(c, v) {
  if (v === null) return '\\N';
  switch (c.aff) {
    case 'INTEGER': return v.toString();
    case 'REAL': return realRepr(v);
    case 'BLOB': return '\\\\x' + Buffer.from(v).toString('hex');
    // every control character is escaped, so Windows psql can never see a stray 0x1A (its end of file) or alter a line ending
    default: return v.replace(/[\\\x00-\x1f]/g, (ch) => (ch === '\\' ? '\\\\' : ch === '\n' ? '\\n' : ch === '\r' ? '\\r' : ch === '\t' ? '\\t' : '\\x' + ch.charCodeAt(0).toString(16).padStart(2, '0')));
  }
}
const TAG = { n: 0, i: 1, r: 2, t: 3, b: 4 };
function canon(c, v) {
  let tag, bytes;
  if (v === null) { tag = TAG.n; bytes = Buffer.alloc(0); }
  else if (c.aff === 'INTEGER') { tag = TAG.i; bytes = Buffer.from(BigInt(v).toString()); }
  else if (c.aff === 'REAL') { tag = TAG.r; bytes = Buffer.from(realRepr(typeof v === 'number' ? v : Number(v))); }
  else if (c.aff === 'BLOB') { tag = TAG.b; bytes = Buffer.from(v); }
  else { tag = TAG.t; bytes = typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v); }
  const head = Buffer.alloc(5); head[0] = tag; head.writeUInt32BE(bytes.length, 1);
  return [head, bytes];
}
class Digest {
  constructor() { this.n = 0n; this.s0 = 0n; this.s1 = 0n; this.s2 = 0n; this.x = 0n; }
  add(parts) {
    const h = crypto.createHash('sha256');
    for (const p of parts) h.update(p);
    const d = h.digest();
    this.n++;
    this.s0 = BigInt.asUintN(64, this.s0 + d.readBigUInt64LE(0));
    this.s1 = BigInt.asUintN(64, this.s1 + d.readBigUInt64LE(8));
    this.s2 = BigInt.asUintN(64, this.s2 + d.readBigUInt64LE(16));
    this.x ^= d.readBigUInt64LE(24);
  }
  toString() { return `${this.n}:${this.s0.toString(16)}:${this.s1.toString(16)}:${this.s2.toString(16)}:${this.x.toString(16)}`; }
}

// ------------------------------------------------------------------ Postgres side
function pgDbExists() { return psqlSync('postgres', `SELECT 1 FROM pg_database WHERE datname = ${lit(DBNAME)}`) === '1'; }
function pgTableCount() { return Number(psqlSync(DBNAME, `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'`)); }
function createDb() {
  psqlSync('postgres', `CREATE DATABASE ${q(DBNAME)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER libc LC_COLLATE 'C' LC_CTYPE 'C'`);
}

async function loadAll(db, model) {
  const child = spawn(PSQL, psqlArgs(DBNAME, ['-1']), { env: penv, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = ''; child.stderr.on('data', (d) => { stderr += d; }); child.stdout.on('data', () => {});
  let dead = false;
  const done = new Promise((resolve) => child.on('close', (code) => { dead = true; resolve(code); }));
  child.stdin.on('error', () => {});
  const send = async (s) => {
    if (dead) throw new Error(`psql stopped early: ${stderr.trim()}`);
    if (!child.stdin.write(s)) await Promise.race([new Promise((r) => child.stdin.once('drain', r)), done]);
    if (dead) throw new Error(`psql stopped early: ${stderr.trim()}`);
  };
  const nocase = model.nocase;
  await send(`${nocase ? 'CREATE EXTENSION IF NOT EXISTS citext;\n' : ''}${HELPERS_SQL}\n`);
  for (const t of model.tables) await send(ddlTable(t) + '\n');
  const stats = [];
  for (const t of SCHEMA_ONLY ? [] : model.tables) {
    const cols = loadCols(t);
    await send(`COPY ${q(t.name)} (${cols.map((c) => q(c.name)).join(', ')}) FROM STDIN;\n`);
    const stmt = db.prepare(selectSql(t, cols)); stmt.setReadBigInts(true);
    let buf = [], size = 0, n = 0;
    for (const row of stmt.iterate()) {
      const f = new Array(cols.length);
      for (let i = 0; i < cols.length; i++) f[i] = copyField(cols[i], sqliteValue(cols[i], row[`c${i}`], `${t.name}.${cols[i].name}`));
      const line = f.join('\t') + '\n';
      buf.push(line); size += line.length; n++;
      if (size > 1 << 20) { await send(buf.join('')); buf = []; size = 0; }
    }
    if (buf.length) await send(buf.join(''));
    await send('\\.\n');
    stats.push([t.name, n]);
    log(`  loaded ${t.name.padEnd(28)} ${String(n).padStart(9)} rows  [${secs()}]`);
  }
  // constraints, indexes, sequences and triggers after the data (so they cannot change or reject loaded rows)
  const post = [];
  for (const t of model.tables) for (const ix of t.indexes) post.push(ddlIndex(t, ix));
  for (const t of model.tables) t.fks.forEach((f, i) => post.push(ddlFk(t, f, i, model.fkViolations > 0 && !SCHEMA_ONLY)));
  for (const t of model.tables) {
    if (!t.hasRowidPk || SCHEMA_ONLY) continue;
    const id = t.pk[0];
    const seq = model.seq.get(t.name) ?? 0n;
    post.push(`SELECT setval(pg_get_serial_sequence(${lit(`public.${q(t.name)}`)}, ${lit(id)}), GREATEST(${seq}::bigint, COALESCE((SELECT max(${q(id)}) FROM ${q(t.name)}), 0), 1), (${seq}::bigint > 0 OR EXISTS (SELECT 1 FROM ${q(t.name)})));`);
  }
  for (const tr of model.triggers) post.push(tr.pg + ';');
  post.push('ANALYZE;');
  await send(post.join('\n') + '\n');
  child.stdin.end();
  const code = await done;
  if (code !== 0) throw new Error(`psql load failed (${code}): ${stderr.trim()}`);
  return stats;
}

// COPY text unescaping of one field (a Buffer), returns null for \N
function unescapeField(b) {
  if (b.length === 2 && b[0] === 0x5c && b[1] === 0x4e) return null;
  if (!b.includes(0x5c)) return b;
  const out = [];
  for (let i = 0; i < b.length; i++) {
    if (b[i] !== 0x5c) { out.push(b[i]); continue; }
    const c = b[++i];
    out.push(c === 0x6e ? 10 : c === 0x72 ? 13 : c === 0x74 ? 9 : c === 0x62 ? 8 : c === 0x66 ? 12 : c === 0x76 ? 11 : c);
  }
  return Buffer.from(out);
}
async function pgDigest(t, cols) {
  const sel = cols.map((c) => q(c.name)).join(', ');
  const child = spawn(PSQL, psqlArgs(DBNAME, ['-c', `COPY (SELECT ${sel} FROM ${q(t.name)}) TO STDOUT`]), { env: penv, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = ''; child.stderr.on('data', (d) => { stderr += d; });
  const closed = new Promise((r) => child.on('close', r));
  const dg = new Digest();
  let pending = Buffer.alloc(0);
  const row = (line) => {
    // Windows psql may write CRLF; a real CR inside data is always escaped as the two characters \r
    if (line.length && line[line.length - 1] === 0x0d) line = line.subarray(0, line.length - 1);
    const fields = []; let s = 0;
    for (let i = 0; i <= line.length; i++) if (i === line.length || line[i] === 0x09) { fields.push(line.subarray(s, i)); s = i + 1; }
    if (fields.length !== cols.length) throw new Error(`${t.name}: Postgres returned ${fields.length} fields, expected ${cols.length}`);
    const parts = [];
    for (let i = 0; i < cols.length; i++) {
      const raw = unescapeField(fields[i]); const c = cols[i];
      let v = raw;
      if (raw !== null) {
        if (c.aff === 'INTEGER') v = BigInt(raw.toString('ascii'));
        else if (c.aff === 'REAL') v = Number(raw.toString('ascii'));
        else if (c.aff === 'BLOB') v = Buffer.from(raw.toString('ascii').slice(2), 'hex');
      }
      parts.push(...canon(c, v));
    }
    dg.add(parts);
  };
  for await (const chunk of child.stdout) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    let start = 0, idx;
    while ((idx = pending.indexOf(0x0a, start)) >= 0) { row(pending.subarray(start, idx)); start = idx + 1; }
    pending = pending.subarray(start);
  }
  if (pending.length) row(pending);
  const code = await closed;
  if (code !== 0) throw new Error(`psql read failed on ${t.name}: ${stderr.trim()}`);
  return dg;
}
function sqliteDigest(db, t, cols) {
  const stmt = db.prepare(selectSql(t, cols)); stmt.setReadBigInts(true);
  const dg = new Digest();
  for (const row of stmt.iterate()) {
    const parts = [];
    for (let i = 0; i < cols.length; i++) parts.push(...canon(cols[i], sqliteValue(cols[i], row[`c${i}`], `${t.name}.${cols[i].name}`)));
    dg.add(parts);
  }
  return dg;
}

async function verify(db, model) {
  const results = []; let bad = 0;
  for (const t of SCHEMA_ONLY ? [] : model.tables) {
    const cols = t.cols; // every column, including the computed one
    const a = sqliteDigest(db, t, cols).toString();
    const b = (await pgDigest(t, cols)).toString();
    const ok = a === b;
    if (!ok) bad++;
    results.push({ table: t.name, rows: Number(a.split(':')[0]), ok, sqlite: a, postgres: b });
    log(`  ${ok ? 'OK ' : 'BAD'} ${t.name.padEnd(28)} ${String(a.split(':')[0]).padStart(9)} rows${ok ? '' : `   sqlite ${a}  postgres ${b}`}`);
  }
  // structure: objects that must exist
  const pgCount = (sql) => Number(psqlSync(DBNAME, sql));
  const exp = { tables: model.tables.length, indexes: model.tables.reduce((n, t) => n + t.indexes.length, 0), fks: model.tables.reduce((n, t) => n + t.fks.length, 0), triggers: model.triggers.length, checks: model.tables.reduce((n, t) => n + t.pgChecks.length, 0) };
  const got = {
    tables: pgCount(`SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`),
    indexes: exp.indexes === 0 ? 0 : pgCount(`SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname IN (${model.tables.flatMap((t) => t.indexes.map((ix) => lit(ix.name))).join(', ')})`),
    fks: pgCount(`SELECT count(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public' AND c.contype='f'`),
    triggers: pgCount(`SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal`),
    checks: pgCount(`SELECT count(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public' AND c.contype='c'`),
  };
  const structure = {};
  for (const k of Object.keys(exp)) { structure[k] = { expected: exp[k], actual: got[k], ok: exp[k] === got[k] }; if (exp[k] !== got[k]) bad++; log(`  ${exp[k] === got[k] ? 'OK ' : 'BAD'} ${k.padEnd(10)} expected ${exp[k]}, found ${got[k]}`); }
  if (model.fkViolations === 0 || SCHEMA_ONLY) {
    const nv = pgCount(`SELECT count(*) FROM pg_constraint WHERE contype='f' AND NOT convalidated`);
    if (nv) { bad++; log(`  BAD ${nv} foreign key(s) are not validated`); } else log('  OK  all foreign keys validated against the loaded data');
  }
  // sequences continue where SQLite would
  const seqs = [];
  for (const t of model.tables.filter((x) => x.hasRowidPk && !SCHEMA_ONLY)) {
    const id = t.pk[0];
    const want = (() => { const s = model.seq.get(t.name) ?? 0n; const m = BigInt(psqlSync(DBNAME, `SELECT COALESCE(max(${q(id)}),0) FROM ${q(t.name)}`)); return (s > m ? s : m) + 1n; })();
    const gotNext = BigInt(psqlSync(DBNAME, `SELECT CASE WHEN is_called THEN last_value + 1 ELSE last_value END FROM ${q(psqlSync(DBNAME, `SELECT pg_get_serial_sequence(${lit(`public.${q(t.name)}`)}, ${lit(id)})`).split('.').pop().replace(/"/g, ''))}`));
    const ok = want === gotNext; if (!ok) bad++;
    seqs.push({ table: t.name, nextId: gotNext.toString(), expected: want.toString(), ok });
  }
  log(`  ${seqs.every((s) => s.ok) ? 'OK ' : 'BAD'} ${seqs.length} id sequences continue from max(id, sqlite_sequence)`);
  // the winner_team trigger translation against the real data
  let winner = null;
  if (!SCHEMA_ONLY && model.tables.some((t) => t.name === 'matches') && model.triggers.length) {
    const n = pgCount(`SELECT count(*) FROM matches WHERE result IS NOT NULL AND winner_team IS DISTINCT FROM sax_winner_team(result)`);
    winner = { rowsDiffering: n, ok: n === 0 }; if (n) bad++;
    log(`  ${n === 0 ? 'OK ' : 'BAD'} winner_team trigger function agrees with the stored value on every match (${n} differ)`);
  }
  return { results, structure, sequences: seqs, winner, failed: bad };
}

// ------------------------------------------------------------------ main
async function main() {
  log(`source   ${path.resolve(SOURCE)}  (${(fs.statSync(SOURCE).size / 1048576).toFixed(1)} MB, opened read only)`);
  const db = new DatabaseSync(SOURCE, { readOnly: true });
  log(`target   ${process.env.PGUSER ?? 'postgres'}@${penv.PGHOST}:${process.env.PGPORT ?? 5432}/${DBNAME}   psql ${PSQL}`);
  const integrity = db.prepare('PRAGMA quick_check').get();
  if (Object.values(integrity)[0] !== 'ok') block(`SQLite integrity check failed: ${Object.values(integrity)[0]}`);
  const model = readModel(db);
  analyse(db, model);
  const rows = model.tables.reduce((n, t) => n + t.rows, 0);
  log(`\nanalysis ${model.tables.length} tables, ${model.tables.reduce((n, t) => n + t.indexes.length, 0)} indexes, ${model.tables.reduce((n, t) => n + t.fks.length, 0)} foreign keys, ${model.tables.reduce((n, t) => n + t.pgChecks.length, 0)} checks, ${model.triggers.length} triggers, ${rows.toLocaleString('en-US')} rows`);
  for (const w of warnings) log(`  warning: ${w}`);
  if (blockers.length) { log('\nBLOCKERS (nothing was written):'); for (const b of blockers) log(`  - ${b}`); process.exit(1); }
  log('  no blockers: every column, default, constraint, index and trigger maps exactly');
  const report = { source: path.resolve(SOURCE), database: DBNAME, startedAt: new Date(T0).toISOString(), tables: model.tables.map((t) => ({ name: t.name, rows: t.rows })), warnings };
  if (flag('analyze-only')) { if (REPORT) fs.writeFileSync(REPORT, JSON.stringify(report, null, 1)); log('\nanalyze only: done'); return; }
  if (EMIT) { fs.writeFileSync(EMIT, schemaSql(model)); log(`\nschema written to ${path.resolve(EMIT)} (${model.tables.length} tables, no Postgres connection used)`); return; }

  if (flag('verify-only')) {
    log('\nverify only (nothing is written): every row of every table read back from Postgres');
    if (!pgDbExists()) { log(`  database ${DBNAME} does not exist`); process.exit(1); }
    const v = await verify(db, model);
    if (REPORT) fs.writeFileSync(REPORT, JSON.stringify({ ...report, verification: v }, (_k, x) => (typeof x === 'bigint' ? x.toString() : x), 1));
    if (v.failed) { log(`\nFAILED: ${v.failed} check(s) did not match`); process.exit(3); }
    log(`\nALL CHECKS PASSED: ${rows.toLocaleString('en-US')} rows in ${model.tables.length} tables identical in SQLite and Postgres [${secs()}]`);
    return;
  }

  log('\nprepare database');
  if (!pgDbExists()) { if (!flag('create-db')) { log(`  database ${DBNAME} does not exist; add --create-db`); process.exit(1); } createDb(); log(`  created ${DBNAME} (UTF8, C collation)`); }
  const existing = pgTableCount();
  if (existing > 0) {
    if (!flag('replace')) { log(`  ${DBNAME} already has ${existing} tables; refusing to touch it. Use --replace to rebuild it from this file.`); process.exit(1); }
    psqlSync(DBNAME, 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); log('  replaced the existing public schema');
  }

  log('\nload (one transaction)');
  await loadAll(db, model);
  log(`  committed [${secs()}]`);
  log('\nverify (every row of every table read back from Postgres)');
  const v = await verify(db, model);
  report.verification = v; report.finishedAt = new Date().toISOString(); report.totalRows = rows;
  if (REPORT) fs.writeFileSync(REPORT, JSON.stringify(report, (_k, x) => (typeof x === 'bigint' ? x.toString() : x), 1));
  if (v.failed) { log(`\nFAILED: ${v.failed} check(s) did not match`); process.exit(3); }
  if (SCHEMA_ONLY) log(`\nSTRUCTURE CREATED AND VERIFIED: ${model.tables.length} tables, no rows loaded [${secs()}]. Load the data later with: --source <backup.db> --replace`);
  else log(`\nALL CHECKS PASSED: ${rows.toLocaleString('en-US')} rows in ${model.tables.length} tables identical in SQLite and Postgres [${secs()}]`);
}
main().catch((e) => { console.error(`\nERROR: ${e.message}`); process.exit(1); });
