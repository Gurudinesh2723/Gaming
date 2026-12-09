/**
 * SQLite SQL → PostgreSQL SQL, so the app's ~860 statements run unchanged on PostgreSQL with the meaning they had on SQLite.
 *
 * Everything is rewritten outside string literals and quoted identifiers (those are masked first and restored last):
 *  - `?` parameters become `$1, $2, ...`
 *  - strftime('%Y-%m-%dT%H:%M:%fZ','now') → sax_now(); julianday, json_extract, json_each, json_valid, round → sax_* (compat.ts);
 *    instr → strpos; scalar max(a, b) / min(a, b) → GREATEST / LEAST; `==` → `=`
 *  - CAST(x AS INTEGER) → sax_cast_int(x) (SQLite semantics: leading digits, else 0); AS REAL → double precision
 *  - LIKE → ILIKE (SQLite LIKE ignores ASCII case); `x COLLATE NOCASE` → lower(x)
 *  - camelCase aliases are quoted (PostgreSQL would fold `AS createdAt` to createdat)
 *  - ORDER BY on a nullable column gets SQLite's NULL order (NULLS FIRST ascending, NULLS LAST descending)
 *  - INSERT OR IGNORE → ON CONFLICT DO NOTHING; INSERT OR REPLACE → ON CONFLICT (primary key) DO UPDATE
 *  - INSERT into a table with an identity column → RETURNING it (for lastInsertRowid)
 *  - PRAGMA table_info → information_schema; other PRAGMAs → nothing; BEGIN IMMEDIATE → BEGIN
 *  - CREATE TABLE / TRIGGER IF NOT EXISTS for objects the PostgreSQL schema already has → nothing
 */

export interface TableMeta {
  cols: string[];
  pk: string[];
  identity: string | null;
}
export interface Meta {
  tables: Map<string, TableMeta>;
  /** Column names that are nullable in at least one table (ORDER BY on them needs an explicit NULL order). */
  nullable: Set<string>;
  indexes: Set<string>;
  triggers: Set<string>;
}

export type Kind = 'read' | 'write' | 'begin' | 'end' | 'tx' | 'noop' | 'ddl';
export interface Translated {
  text: string;
  kind: Kind;
  /** The statement returns the new identity value (lastInsertRowid). */
  returningId: boolean;
  /** Number of `?` parameters. */
  params: number;
}

export class TranslateError extends Error {}

const MARK = '\u0001';

/** Replace string literals, quoted identifiers and comments by placeholders; returns the masked text and the pieces. */
export function mask(sql: string): { text: string; parts: string[] } {
  const parts: string[] = [];
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      for (;;) {
        if (j >= sql.length) throw new TranslateError(`unterminated quote in SQL: ${sql.slice(0, 120)}`);
        if (sql[j] === c) {
          if (sql[j + 1] === c) { j += 2; continue; }
          break;
        }
        j++;
      }
      let piece = sql.slice(i, j + 1);
      if (c === '`') piece = `"${piece.slice(1, -1).replace(/"/g, '""')}"`;
      parts.push(piece);
      out += `${MARK}${parts.length - 1}${MARK}`;
      i = j + 1;
    } else if (c === '-' && sql[i + 1] === '-') {
      const j = sql.indexOf('\n', i);
      out += ' ';
      i = j < 0 ? sql.length : j;
    } else if (c === '/' && sql[i + 1] === '*') {
      const j = sql.indexOf('*/', i + 2);
      out += ' ';
      i = j < 0 ? sql.length : j + 2;
    } else {
      out += c;
      i++;
    }
  }
  return { text: out, parts };
}
export function unmask(text: string, parts: string[]): string {
  return text.replace(/\u0001(\d+)\u0001/g, (_m, n) => parts[Number(n)]);
}
const partAt = (parts: string[], token: string) => {
  const m = /^\u0001(\d+)\u0001$/.exec(token.trim());
  return m ? parts[Number(m[1])] : null;
};

/** Split masked text into statements at top level semicolons. */
export function splitStatements(masked: string): string[] {
  return masked.split(';').map((s) => s.trim()).filter((s) => s.length > 0);
}

/** Index of the parenthesis closing the one at `open`. */
function closeParen(s: string, open: number): number {
  let d = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') d++;
    else if (s[i] === ')') { d--; if (d === 0) return i; }
  }
  throw new TranslateError(`unbalanced parentheses in SQL: ${s.slice(0, 120)}`);
}
/** Split at top level commas. */
function topLevelSplit(s: string, sep = ','): string[] {
  const out: string[] = [];
  let d = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') d++;
    else if (s[i] === ')') d--;
    else if (s[i] === sep && d === 0) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out;
}

/** Rewrite every `name(` call (case-insensitive) with a function of its argument text. */
function rewriteCalls(s: string, name: RegExp, fn: (args: string, fname: string) => string | null): string {
  const re = new RegExp(`\\b(${name.source})\\s*\\(`, 'gi');
  let out = '';
  let last = 0;
  for (;;) {
    re.lastIndex = last;
    const m = re.exec(s);
    if (!m) break;
    const open = m.index + m[0].length - 1;
    const close = closeParen(s, open);
    const inner = rewriteCalls(s.slice(open + 1, close), name, fn);
    const rep = fn(inner, m[1]);
    out += s.slice(last, m.index) + (rep ?? `${m[1]}(${inner})`);
    last = close + 1;
  }
  return out + s.slice(last);
}

const CAMEL = /\b([A-Za-z_][A-Za-z0-9_]*)\b/g;
const KEYWORDS_AFTER_ORDER = /^(LIMIT|OFFSET|FETCH|FOR|UNION|EXCEPT|INTERSECT|RETURNING|ON|WINDOW)\b/i;

function orderNulls(s: string, meta: Meta): string {
  const re = /\bORDER\s+BY\b/gi;
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    // the ORDER BY list ends at a closing parenthesis of the enclosing level, or a clause keyword at this level
    let d = 0, end = s.length;
    for (let i = start; i < s.length; i++) {
      const ch = s[i];
      if (ch === '(') d++;
      else if (ch === ')') { if (d === 0) { end = i; break; } d--; }
      else if (d === 0 && /\s/.test(ch) && KEYWORDS_AFTER_ORDER.test(s.slice(i + 1))) { end = i; break; }
    }
    const list = s.slice(start, end);
    const terms = topLevelSplit(list).map((t) => {
      const term = t.trim();
      if (/\bNULLS\s+(FIRST|LAST)$/i.test(term)) return t;
      const desc = /\s+DESC$/i.test(term);
      const expr = term.replace(/\s+(ASC|DESC)$/i, '').trim();
      const col = /^(?:[A-Za-z_][A-Za-z0-9_]*\.)?([A-Za-z_][A-Za-z0-9_]*)$/.exec(expr);
      if (!col || !meta.nullable.has(col[1])) return t;
      return ` ${term} ${desc ? 'NULLS LAST' : 'NULLS FIRST'}`;
    });
    out += s.slice(last, start) + terms.join(',');
    last = end;
    re.lastIndex = end;
  }
  return out + s.slice(last);
}

/**
 * In `ON CONFLICT ... DO UPDATE SET a = a + 1 WHERE b = 'x'` SQLite reads a bare column as the existing row; PostgreSQL
 * calls it ambiguous (existing row or EXCLUDED). Qualify bare columns of the target table with the table name, except
 * the assignment targets themselves.
 */
function qualifyUpsert(s: string, table: string, meta: Meta): string {
  const cols = new Set(meta.tables.get(table)?.cols ?? []);
  if (!cols.size) return s;
  const m = /\bDO\s+UPDATE\s+SET\b/i.exec(s)!;
  const start = m.index + m[0].length;
  let end = s.length;
  const ret = /\bRETURNING\b/i.exec(s.slice(start));
  if (ret) end = start + ret.index;
  const clause = s.slice(start, end);
  const qualify = (expr: string) =>
    expr.replace(/(?<![.\w$"])([A-Za-z_][A-Za-z0-9_]*)\b(?!\s*\(|\s*\.)/g, (w) => (cols.has(w) ? `${table}.${w}` : w));
  // split off a trailing WHERE (at top level)
  let d = 0, whereAt = -1;
  for (let i = 0; i < clause.length; i++) {
    if (clause[i] === '(') d++;
    else if (clause[i] === ')') d--;
    else if (d === 0 && /\s/.test(clause[i]) && /^WHERE\b/i.test(clause.slice(i + 1))) { whereAt = i; break; }
  }
  const sets = whereAt < 0 ? clause : clause.slice(0, whereAt);
  const where = whereAt < 0 ? '' : clause.slice(whereAt);
  const newSets = topLevelSplit(sets)
    .map((a) => {
      const eq = a.indexOf('=');
      return eq < 0 ? a : a.slice(0, eq + 1) + qualify(a.slice(eq + 1));
    })
    .join(',');
  const newWhere = where ? where.replace(/^(\s*WHERE)([\s\S]*)$/i, (_x, w, rest) => w + qualify(rest)) : '';
  return s.slice(0, start) + newSets + newWhere + s.slice(end);
}

function pragma(stmt: string): { text: string; kind: Kind } {
  const m = /^PRAGMA\s+(\w+)\s*(?:\(\s*([\w]+)\s*\))?/i.exec(stmt);
  const name = m?.[1]?.toLowerCase() ?? '';
  const arg = m?.[2];
  if ((name === 'table_info' || name === 'table_xinfo') && arg) {
    return {
      kind: 'read',
      text: `SELECT (c.ordinal_position - 1)::bigint AS cid, c.column_name::text AS name, upper(c.data_type)::text AS type,
        CASE WHEN c.is_nullable = 'NO' THEN 1 ELSE 0 END AS notnull, c.column_default::text AS dflt_value,
        COALESCE((SELECT array_position(i.indkey::int2[], c.ordinal_position::int2) FROM pg_index i WHERE i.indrelid = to_regclass(quote_ident('${arg.replace(/'/g, "''")}')) AND i.indisprimary), 0)::bigint AS pk
        FROM information_schema.columns c WHERE c.table_schema = current_schema() AND c.table_name = '${arg.replace(/'/g, "''")}' ORDER BY c.ordinal_position`,
    };
  }
  if (name === 'foreign_key_check' || name === 'quick_check' || name === 'integrity_check') {
    return { kind: 'read', text: name === 'foreign_key_check' ? 'SELECT 1 WHERE false' : `SELECT 'ok'::text AS ${name}` };
  }
  return { kind: 'noop', text: '' };
}

export function translateOne(rawStmt: string, meta: Meta, parts: string[], paramStart = 0): Translated {
  let s = rawStmt.trim();
  const head = s.slice(0, 40).toUpperCase();
  if (head.startsWith('PRAGMA')) return { ...pragma(s), returningId: false, params: 0 };
  if (/^BEGIN\b/.test(head)) return { text: 'BEGIN', kind: 'begin', returningId: false, params: 0 };
  if (/^(COMMIT|END)\b/.test(head)) return { text: 'COMMIT', kind: 'end', returningId: false, params: 0 };
  if (/^ROLLBACK\s*(TRANSACTION\s*)?$/.test(head.trim())) return { text: 'ROLLBACK', kind: 'end', returningId: false, params: 0 };
  if (/^(ROLLBACK\s+TO|RELEASE|SAVEPOINT)\b/.test(head)) return { text: s, kind: 'tx', returningId: false, params: 0 };
  if (/^(VACUUM|ANALYZE|REINDEX|ATTACH|DETACH)\b/.test(head)) return { text: '', kind: 'noop', returningId: false, params: 0 };

  const ct = /^CREATE\s+(?:TEMP\w*\s+)?TABLE\s+IF\s+NOT\s+EXISTS\s+([A-Za-z_][\w]*)/i.exec(s);
  if (ct) {
    if (meta.tables.has(ct[1])) return { text: '', kind: 'noop', returningId: false, params: 0 };
    throw new TranslateError(`table ${ct[1]} is missing from the PostgreSQL schema: add it to db/postgres/schema.sql (regenerate it, see db/postgres/README.md)`);
  }
  const ctr = /^CREATE\s+TRIGGER\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][\w]*)/i.exec(s);
  if (ctr) {
    if (meta.triggers.has(ctr[1])) return { text: '', kind: 'noop', returningId: false, params: 0 };
    throw new TranslateError(`trigger ${ctr[1]} is missing from the PostgreSQL schema (db/postgres/schema.sql)`);
  }
  const ci = /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([A-Za-z_][\w]*)/i.exec(s);
  if (ci && meta.indexes.has(ci[1])) return { text: '', kind: 'noop', returningId: false, params: 0 };
  const isDdl = /^(CREATE|ALTER|DROP)\b/.test(head);

  // parameters
  let n = paramStart;
  s = s.replace(/\?(\d*)/g, (_m, num) => {
    if (num) throw new TranslateError('numbered ?NNN parameters are not supported');
    n++;
    return `$${n}`;
  });

  // INSERT OR IGNORE / OR REPLACE / REPLACE INTO
  let conflict = '';
  const ins = /^(INSERT\s+OR\s+(IGNORE|REPLACE)|REPLACE)\s+INTO\s+([A-Za-z_][\w]*)\s*(\(([^)]*)\))?/i.exec(s);
  if (ins) {
    const mode = (ins[2] ?? 'REPLACE').toUpperCase();
    const table = ins[3];
    s = `INSERT INTO ${s.slice(ins[1].length).replace(/^\s+INTO\s+/i, '')}`;
    if (mode === 'IGNORE') conflict = ' ON CONFLICT DO NOTHING';
    else {
      const t = meta.tables.get(table);
      if (!t || !t.pk.length) throw new TranslateError(`INSERT OR REPLACE into ${table}: no primary key known`);
      const cols = ins[5] ? ins[5].split(',').map((c) => c.trim()) : t.cols;
      const upd = cols.filter((c) => !t.pk.includes(c));
      conflict = ` ON CONFLICT (${t.pk.join(', ')}) ${upd.length ? `DO UPDATE SET ${upd.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}` : 'DO NOTHING'}`;
    }
  }

  // functions
  s = rewriteCalls(s, /julianday|json_extract|json_each|json_valid|round|instr|max|min|cast/, (args, fname) => {
    const f = fname.toLowerCase();
    if (f === 'instr') return `strpos(${args})`;
    if (f === 'max' || f === 'min') return topLevelSplit(args).length > 1 ? `${f === 'max' ? 'GREATEST' : 'LEAST'}(${args})` : null;
    if (f === 'cast') {
      const m = /^([\s\S]*)\s+AS\s+(INTEGER|INT|BIGINT|REAL|FLOAT|DOUBLE|NUMERIC|TEXT)\s*$/i.exec(args);
      if (!m) return null;
      const ty = m[2].toUpperCase();
      if (ty === 'INTEGER' || ty === 'INT' || ty === 'BIGINT') return `sax_cast_int((${m[1]})::text)`;
      if (ty === 'REAL' || ty === 'FLOAT' || ty === 'DOUBLE') return `CAST(${m[1]} AS double precision)`;
      return null;
    }
    return `sax_${f}(${args})`;
  });

  s = s.replace(/==/g, '=');
  // SQLite accepts ON after CROSS JOIN (it only fixes the join order): an inner join
  s = s.replace(/\bCROSS\s+JOIN\b(?=[^()]*?\bON\b)/gi, (m, off: number) => {
    const rest = s.slice(off + m.length);
    const nextJoin = rest.search(/\b(JOIN|WHERE|GROUP|ORDER|LIMIT)\b/i);
    const on = rest.search(/\bON\b/i);
    return on >= 0 && (nextJoin < 0 || on < nextJoin) ? 'JOIN' : m;
  });
  s = s.replace(/\blast_insert_rowid\s*\(\s*\)/gi, 'lastval()');
  // rowid only orders rows that share a timestamp: the tuple position is the nearest PostgreSQL equivalent
  s = s.replace(/(?<![.\w])rowid\b|(?<=\.)rowid\b/gi, 'ctid');
  // COLLATE NOCASE: comparisons and ordering ignore case
  s = s.replace(/([A-Za-z_][\w.]*|\$\d+)\s*(=|<>|!=)\s*([A-Za-z_][\w.]*|\$\d+)\s+COLLATE\s+NOCASE\b/gi, 'lower($1) $2 lower($3)');
  s = s.replace(/([A-Za-z_][\w.]*)\s+COLLATE\s+NOCASE\b/gi, 'lower($1)');
  if (/COLLATE\s+NOCASE/i.test(s)) throw new TranslateError(`COLLATE NOCASE in an unsupported position: ${unmask(rawStmt, parts).slice(0, 160)}`);
  s = s.replace(/(?<![A-Za-z_])LIKE\b/gi, (m, off: number) => (/I$/i.test(s.slice(0, off)) ? m : 'ILIKE'));
  // camelCase identifiers are aliases (every schema name is snake_case): keep their case
  s = s.replace(CAMEL, (w, _x, off: number, all: string) => (/[a-z]/.test(w) && /[A-Z]/.test(w) && all[off - 1] !== '$' ? `"${w}"` : w));
  if (!isDdl) s = orderNulls(s, meta);

  let returningId = false;
  const upsertTable = /^INSERT\s+INTO\s+([A-Za-z_][\w]*)/i.exec(s)?.[1];
  if (upsertTable && /\bDO\s+UPDATE\s+SET\b/i.test(s)) s = qualifyUpsert(s, upsertTable, meta);
  if (/^INSERT\b/i.test(s)) {
    const hasReturning = /\bRETURNING\b/i.test(s);
    if (conflict) {
      if (hasReturning) s = s.replace(/\s+RETURNING\b/i, `${conflict} RETURNING`);
      else s += conflict;
    }
    const table = /^INSERT\s+INTO\s+([A-Za-z_][\w]*)/i.exec(s)?.[1];
    const t = table ? meta.tables.get(table) : undefined;
    if (!hasReturning && t?.identity) {
      s += ` RETURNING ${t.identity}`;
      returningId = true;
    }
  }
  const kind: Kind = isDdl ? 'ddl' : /^(INSERT|UPDATE|DELETE|WITH[\s\S]*\b(INSERT|UPDATE|DELETE)\b)/i.test(s) ? 'write' : 'read';
  return { text: s, kind, returningId, params: n - paramStart };
}

/** Translate one statement (prepare). Several statements in one prepare are rejected, as SQLite does. */
export function translate(sql: string, meta: Meta): Translated {
  const pre = sql.replace(/strftime\(\s*'%Y-%m-%dT%H:%M:%fZ'\s*,\s*'now'\s*\)/gi, 'sax_now()');
  const { text, parts } = mask(pre);
  const stmts = splitStatements(text);
  if (stmts.length === 0) return { text: '', kind: 'noop', returningId: false, params: 0 };
  if (stmts.length > 1) throw new TranslateError('prepare() takes one statement');
  const t = translateOne(stmts[0], meta, parts);
  return { ...t, text: unmask(t.text, parts) };
}

/** Translate a script (exec): one entry per statement. */
export function translateScript(sql: string, meta: Meta): Translated[] {
  const pre = sql.replace(/strftime\(\s*'%Y-%m-%dT%H:%M:%fZ'\s*,\s*'now'\s*\)/gi, 'sax_now()');
  const { text, parts } = mask(pre);
  return splitStatements(text).map((st) => {
    const t = translateOne(st, meta, parts);
    if (t.params) throw new TranslateError('exec() does not take parameters');
    return { ...t, text: unmask(t.text, parts) };
  });
}
