import { describe, expect, it } from 'vitest';
import { checkProdSettings, type Finding } from './prodCheck.js';

const SECRET = 'a3f9c2e17b4d8065f1e2d3c4b5a69788a3f9c2e17b4d8065';
const good = {
  NODE_ENV: 'production', PORT: '1360', HOST: '127.0.0.1',
  SERVE_WEB: '1', TRUST_PROXY: 'loopback', PUBLIC_WEB_URL: 'https://proxplay.io', TOKEN_SECRET: SECRET,
  ADMIN_EMAIL: 'owner@proxplay.io', ADMIN_PASSWORD: 'Str0ng#Admin-2026', DATABASE_URL: 'postgresql://app:S3cret%40pw@127.0.0.1:5432/stringarena', WALLET_MODE: 'off',
};
const ctx = { envFile: '/srv/proxplay/.env', envMode: 0o600, missingBuild: [] };
const errors = (f: Finding[]) => f.filter((x) => x.level === 'error').map((x) => x.key);
const warns = (f: Finding[]) => f.filter((x) => x.level === 'warn').map((x) => x.key);

describe('production settings check', () => {
  it('passes a complete live configuration', () => {
    const f = checkProdSettings(good, ctx);
    expect(errors(f)).toEqual([]);
    expect(warns(f)).toEqual([]);
  });

  it('never puts a secret value in a message', () => {
    const text = JSON.stringify(checkProdSettings({ ...good, ADMIN_PASSWORD: 'short' }, ctx));
    for (const secret of [SECRET, 'S3cret', 'Str0ng#Admin', 'short']) expect(text).not.toContain(secret);
  });

  it('catches the example database address and missing secrets', () => {
    const f = checkProdSettings({ ...good, DATABASE_URL: 'postgresql://USER:PASSWORD@HOST:5432/stringarena', TOKEN_SECRET: '', ADMIN_PASSWORD: 'admin1234567' }, ctx);
    expect(errors(f)).toEqual(expect.arrayContaining(['DATABASE_URL', 'TOKEN_SECRET', 'ADMIN_PASSWORD']));
  });

  it('needs one valid port, the website served by the server, and the port private behind nginx', () => {
    const f = checkProdSettings({ ...good, PORT: '99999', SERVE_WEB: '0', HOST: '0.0.0.0', WEB_PORT: '1361' }, ctx);
    expect(errors(f)).toEqual(expect.arrayContaining(['PORT', 'SERVE_WEB']));
    expect(warns(f)).toEqual(expect.arrayContaining(['HOST', 'WEB_PORT']));
  });

  it('flags a settings file in a public web folder or readable by others', () => {
    expect(errors(checkProdSettings(good, { ...ctx, envFile: '/home/me/public_html/app/.env' }))).toContain('.env');
    expect(warns(checkProdSettings(good, { ...ctx, envMode: 0o644 }))).toContain('.env');
  });

  it('warns about an unencrypted remote database and requires wallet keys when wallets are on', () => {
    expect(warns(checkProdSettings({ ...good, DATABASE_URL: 'postgresql://app:pw123@10.0.0.5:5432/db' }, ctx))).toContain('DATABASE_URL');
    expect(warns(checkProdSettings({ ...good, DATABASE_URL: 'postgresql://app:pw123@10.0.0.5:5432/db?sslmode=require' }, ctx))).not.toContain('DATABASE_URL');
    expect(errors(checkProdSettings({ ...good, WALLET_MODE: 'mainnet' }, ctx))).toEqual(expect.arrayContaining(['WALLET_MASTER_SEED', 'TREASURY_WALLET_PRIVATE_KEY']));
    expect(errors(checkProdSettings({ ...good, WALLET_MODE: 'sim' }, ctx))).toContain('WALLET_MODE');
    expect(errors(checkProdSettings({ ...good, WALLET_MODE: 'mainnet' }, ctx))).toContain('SOLANA_RPC_URL');
    expect(errors(checkProdSettings({ ...good, WALLET_MODE: 'devnet' }, ctx))).not.toContain('SOLANA_RPC_URL');
  });

  it('reports missing build files', () => {
    expect(errors(checkProdSettings(good, { ...ctx, missingBuild: ['backend/dist/web.js'] }))).toContain('build');
  });
});
