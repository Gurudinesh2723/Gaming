/**
 * Production settings check (`npm run check:prod`). Pure function over the settings, so it is unit tested; the runner is
 * check.ts. Messages never contain a secret value: only names, lengths, ports and host names.
 */
export type Level = 'error' | 'warn' | 'ok';
export interface Finding {
  level: Level;
  key: string;
  message: string;
}

type Settings = Record<string, string | undefined>;

const PLACEHOLDER = /YOUR_|CHANGE_?ME|^USER$|^PASSWORD$|^HOST$|example\.com|<.*>/i;
const WEAK_PASSWORDS = /^(admin|password|changeme|admin123|player123|12345678|qwerty)/i;
const isLoopback = (h: string) => h === 'localhost' || h === '::1' || h === '[::1]' || h.startsWith('127.');

export interface CheckContext {
  /** Absolute path of the settings file that was loaded, or null when none was found. */
  envFile: string | null;
  /** POSIX permission bits of the settings file (null on Windows or when unknown). */
  envMode: number | null;
  /** Build outputs that must exist next to the code. */
  missingBuild: string[];
}

export function checkProdSettings(v: Settings, ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  const add = (level: Level, key: string, message: string) => out.push({ level, key, message });
  const val = (k: string) => v[k]?.trim() ?? '';

  // ---- settings file
  if (!ctx.envFile) add('error', '.env', 'No settings file found. Copy .env.example to .env next to the code and fill it in.');
  else {
    if (/[\\/](public_html|htdocs|www|wwwroot|html)[\\/]/i.test(ctx.envFile))
      add('error', '.env', 'The code and .env are inside a public web folder. Anyone could download .env. Move the app outside public_html/htdocs/www.');
    if (ctx.envMode !== null && (ctx.envMode & 0o077) !== 0) add('warn', '.env', 'Other users on the server can read .env. Run: chmod 600 .env');
    else if (ctx.envMode !== null) add('ok', '.env', 'Only the app account can read .env');
  }
  for (const f of ctx.missingBuild) add('error', 'build', `Missing ${f}. Upload the complete release folder.`);

  // ---- mode and ports
  if (val('NODE_ENV') !== 'production') add('error', 'NODE_ENV', 'Must be production.');
  // One process serves the React build and the API on PORT; nginx in front adds the domain and https.
  const port = Number(val('PORT'));
  if (!Number.isInteger(port) || port < 1 || port > 65535) add('error', 'PORT', 'Set the server port (live server: 1360).');
  else add('ok', 'PORT', `${port} (React website and API)`);
  for (const k of ['WEB_PORT', 'API_ORIGIN']) if (val(k)) add('warn', k, 'Not used any more (the server serves the React website itself). Remove it from .env.');
  if (val('SERVE_WEB') !== '1') add('error', 'SERVE_WEB', 'Set 1: the server serves the React website (frontend/dist) together with the API.');
  if (val('TRUST_PROXY') !== 'loopback') add('warn', 'TRUST_PROXY', 'Set loopback: visitors arrive through nginx on this machine, so their real address is taken from it.');
  const host = val('HOST');
  if (!isLoopback(host)) add('warn', 'HOST', 'The port is reachable from outside, without https. Set HOST=127.0.0.1 and let nginx (https) be the only way in.');
  else add('ok', 'HOST', 'only nginx on this machine can reach the port');

  // ---- public address
  const pub = val('PUBLIC_WEB_URL');
  if (!pub) add('error', 'PUBLIC_WEB_URL', 'Set the public https address (used in agent instructions and links).');
  else {
    try {
      const u = new URL(pub);
      if (PLACEHOLDER.test(u.hostname)) add('error', 'PUBLIC_WEB_URL', 'Still the example address.');
      else if (u.protocol !== 'https:' && !isLoopback(u.hostname)) add('warn', 'PUBLIC_WEB_URL', 'Use https:// for the live site (put nginx with a certificate in front).');
      else add('ok', 'PUBLIC_WEB_URL', u.host);
    } catch {
      add('error', 'PUBLIC_WEB_URL', 'Not a valid address.');
    }
  }

  // ---- secrets
  const secret = val('TOKEN_SECRET');
  if (secret.length < 32 || PLACEHOLDER.test(secret) || new Set(secret).size < 10)
    add('error', 'TOKEN_SECRET', 'Needs at least 32 random characters (openssl rand -hex 32). Without it everyone is signed out on every restart.');
  else add('ok', 'TOKEN_SECRET', `set (${secret.length} characters)`);
  const email = val('ADMIN_EMAIL');
  const pass = v.ADMIN_PASSWORD ?? '';
  if (!email && !pass) add('warn', 'ADMIN_EMAIL', 'No admin login set: nobody can open the admin console.');
  else if (!email || !pass) add('error', 'ADMIN_EMAIL', 'Set both ADMIN_EMAIL and ADMIN_PASSWORD, or neither.');
  else {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) add('error', 'ADMIN_EMAIL', 'Not a valid email.');
    if (pass.length < 12) add('error', 'ADMIN_PASSWORD', 'Needs at least 12 characters.');
    else if (WEAK_PASSWORDS.test(pass)) add('error', 'ADMIN_PASSWORD', 'Too easy to guess.');
    else add('ok', 'ADMIN_PASSWORD', 'set');
  }

  // ---- database
  const db = val('DATABASE_URL');
  if (!db) add('warn', 'DATABASE_URL', 'Empty: the app will use a SQLite file (DB_PATH) instead of PostgreSQL.');
  else {
    try {
      const u = new URL(db);
      if (!/^postgres(ql)?:$/.test(u.protocol)) add('error', 'DATABASE_URL', 'Must start with postgresql://');
      else if ([u.username, u.password, u.hostname].some((p) => PLACEHOLDER.test(decodeURIComponent(p)))) add('error', 'DATABASE_URL', 'Still has the example USER, PASSWORD or HOST.');
      else if (!u.password) add('error', 'DATABASE_URL', 'Has no password.');
      else if (!u.pathname.replace('/', '')) add('error', 'DATABASE_URL', 'Has no database name at the end.');
      else {
        const remote = !isLoopback(u.hostname);
        const ssl = /sslmode=(require|verify-ca|verify-full)/.test(u.search) || u.searchParams.get('ssl') === 'true';
        if (remote && !ssl) add('warn', 'DATABASE_URL', `Database ${u.hostname} is on another machine without encryption. Add ?sslmode=require at the end if the server supports it.`);
        add('ok', 'DATABASE_URL', `${u.hostname}:${u.port || 5432}${u.pathname}${remote ? (ssl ? ' (encrypted)' : '') : ' (same machine)'}`);
      }
    } catch {
      add('error', 'DATABASE_URL', 'Not a valid address. Put it in double quotes and write @ in the password as %40.');
    }
  }

  // ---- demo content and wallet
  if (val('SEED_DEMO') === '1') add('ok', 'SEED_DEMO', 'demo agents are added to an empty database only');
  const wallet = (val('WALLET_MODE') || 'off').toLowerCase();
  if (!['off', 'devnet', 'mainnet'].includes(wallet)) add('error', 'WALLET_MODE', 'Must be off, devnet or mainnet (sim is for development only).');
  if (wallet === 'devnet' || wallet === 'mainnet') {
    for (const k of ['WALLET_MASTER_SEED', 'TREASURY_WALLET_ADDRESS', 'TREASURY_WALLET_PRIVATE_KEY', 'ADMIN_WALLET_ADDRESS', 'IDLE_MINT'])
      if (!val(k)) add('error', k, `Required when WALLET_MODE=${wallet}.`);
    if (!val('SOLANA_RPC_URL')) {
      if (wallet === 'mainnet') add('error', 'SOLANA_RPC_URL', 'Required on mainnet: use a dedicated RPC provider address.');
      else add('warn', 'SOLANA_RPC_URL', 'Empty: using the public devnet RPC, which is rate limited. Fine for testing.');
    }
    if (wallet === 'devnet') add('warn', 'WALLET_MODE', 'devnet: deposits and withdrawals use test tokens, not real money.');
    const seed = val('WALLET_MASTER_SEED');
    if (seed && !/^[0-9a-f]{64,}$/i.test(seed)) add('error', 'WALLET_MASTER_SEED', 'Must be hex, at least 32 bytes (64 characters).');
  } else if (wallet === 'off') add('ok', 'WALLET_MODE', 'off (no on chain deposits or withdrawals)');
  return out;
}
