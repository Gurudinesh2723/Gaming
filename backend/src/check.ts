/**
 * `npm run check:prod` / `node backend/dist/check.js [--connect]` on the live server, before starting the app.
 * Checks the settings file (.env) and, with --connect, runs READ ONLY queries against the database:
 * version, user, existing tables and permission to create tables. Never prints a password or secret.
 */
import { envFile } from './envBoot.js';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { REPO_ROOT } from './config.js';
import { checkProdSettings, type Finding } from './prodCheck.js';

const BUILD = ['backend/dist/index.js', 'frontend/dist/index.html', 'backend/db/postgres/schema.sql', 'backend/node_modules/express', 'backend/node_modules/pg'];
const mark = { ok: '  ok   ', warn: '  WARN ', error: '  ERROR' } as const;

let mode: number | null = null;
if (envFile && process.platform !== 'win32') {
  try {
    mode = fs.statSync(envFile.file).mode & 0o777;
  } catch {}
}
const findings: Finding[] = checkProdSettings(process.env, {
  envFile: envFile?.file ?? null,
  envMode: mode,
  missingBuild: BUILD.filter((f) => !fs.existsSync(path.join(REPO_ROOT, f))),
});

console.log(`\nProduction check  (settings: ${envFile?.file ?? 'none found'})\n`);
for (const f of findings) console.log(`${mark[f.level]}  ${f.key.padEnd(16)} ${f.message}`);

if (process.argv.includes('--connect')) await connect();

const errors = findings.filter((f) => f.level === 'error').length;
const warns = findings.filter((f) => f.level === 'warn').length;
console.log(`\n${errors ? `${errors} error(s) must be fixed before going live` : 'No errors'}${warns ? `, ${warns} warning(s)` : ''}.\n`);
process.exit(errors ? 1 : 0);

async function connect() {
  const url = process.env.DATABASE_URL?.trim();
  console.log('\nDatabase (read only)\n');
  if (!url) {
    console.log('  skip   DATABASE_URL is empty');
    return;
  }
  const pg = createRequire(import.meta.url)('pg');
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000, application_name: 'proxplay-check' });
  try {
    await client.connect();
  } catch (e: any) {
    const why: Record<string, string> = { '28P01': 'wrong user or password', '3D000': 'the database does not exist: create it first', ECONNREFUSED: 'nothing listens on that host and port', ENOTFOUND: 'unknown host', ETIMEDOUT: 'no answer (firewall?)', '28000': 'the server refused this connection (pg_hba.conf or SSL)' };
    findings.push({ level: 'error', key: 'connect', message: why[e.code] ?? `failed (${e.code ?? 'unknown error'})` });
    console.log(`  ERROR  connect          ${why[e.code] ?? `failed (${e.code ?? 'unknown error'})`}`);
    return;
  }
  try {
    const q = async (sql: string) => (await client.query(sql)).rows[0];
    await client.query('SET default_transaction_read_only = on'); // this session cannot write anything
    const info = await q(`SELECT split_part(version(), ' ', 2) AS version, current_user AS usr, current_database() AS db,
      (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) AS ssl,
      has_database_privilege(current_user, current_database(), 'CREATE') AS create_db,
      has_schema_privilege(current_user, 'public', 'CREATE') AS create_public,
      (SELECT count(*)::int FROM information_schema.tables WHERE table_schema = 'public') AS tables,
      to_regclass('public.users') IS NOT NULL AS has_app_tables`);
    const line = (lvl: keyof typeof mark, k: string, m: string) => {
      findings.push({ level: lvl, key: k, message: m });
      console.log(`${mark[lvl]}  ${k.padEnd(16)} ${m}`);
    };
    line(Number(info.version.split('.')[0]) >= 13 ? 'ok' : 'warn', 'version', `PostgreSQL ${info.version}`);
    line('ok', 'database', `${info.db} as ${info.usr}`);
    line(info.ssl ? 'ok' : 'warn', 'encryption', info.ssl ? 'connection is encrypted (SSL)' : 'connection is NOT encrypted (fine on the same machine)');
    if (info.has_app_tables) line('ok', 'tables', `${info.tables} tables, the app's tables are present: it will use them as they are`);
    else if (info.tables === 0) line('ok', 'tables', 'empty: the app creates its tables on first start');
    else line('warn', 'tables', `${info.tables} other tables and none of the app's: use an empty database for the platform`);
    if (!info.has_app_tables && !info.create_public) line('error', 'permission', `${info.usr} cannot create tables in schema public. Run as the database owner: GRANT ALL ON SCHEMA public TO ${info.usr};`);
    else line('ok', 'permission', 'can create the app tables');
  } finally {
    await client.end();
  }
}
