import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadEnvFile, loadSecretFiles } from './loadEnv.js';

describe('settings file (.env)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sax-env-'));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('loads ports, passwords and quoted values; the real environment wins; empty means not set', () => {
    fs.writeFileSync(path.join(dir, '.env'), [
      '# comment', 'PORT=1360', 'LOG_LEVEL=warn   # comment after a value', 'TOKEN_SECRET=abc', 'DATABASE_URL="postgresql://u:p#ss@h:5432/db"', 'PUBLIC_WEB_URL=', 'ADMIN_PASSWORD=from-file',
    ].join('\n'));
    const env: NodeJS.ProcessEnv = { ADMIN_PASSWORD: 'from-panel' };
    const r = loadEnvFile(dir, env);
    expect(r?.file).toBe(path.join(dir, '.env'));
    expect(env.PORT).toBe('1360');
    expect(env.LOG_LEVEL).toBe('warn');
    expect(env.DATABASE_URL).toBe('postgresql://u:p#ss@h:5432/db');
    expect(env.ADMIN_PASSWORD).toBe('from-panel');
    expect('PUBLIC_WEB_URL' in env).toBe(false);
    expect(r?.applied).toBe(4);
  });

  it('uses ENV_FILE when set and does nothing without a file', () => {
    fs.writeFileSync(path.join(dir, 'live.env'), 'PORT=9');
    const env: NodeJS.ProcessEnv = { ENV_FILE: 'live.env' };
    loadEnvFile(dir, env);
    expect(env.PORT).toBe('9');
    expect(loadEnvFile(path.join(dir, 'nope'), {})).toBeNull();
  });
});

describe('secrets from files (<NAME>_FILE)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sax-secret-'));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('reads a secret file, trims it, and the real environment wins', () => {
    fs.writeFileSync(path.join(dir, 'seed'), 'ab'.repeat(32) + '\n');
    const env: NodeJS.ProcessEnv = { WALLET_MASTER_SEED_FILE: path.join(dir, 'seed'), TREASURY_WALLET_PRIVATE_KEY: 'from-env', TREASURY_WALLET_PRIVATE_KEY_FILE: path.join(dir, 'seed') };
    expect(loadSecretFiles(env)).toEqual(['WALLET_MASTER_SEED']);
    expect(env.WALLET_MASTER_SEED).toBe('ab'.repeat(32));
    expect(env.TREASURY_WALLET_PRIVATE_KEY).toBe('from-env');
  });

  it('stops the boot on a missing or empty file, without printing contents', () => {
    expect(() => loadSecretFiles({ WITHDRAWAL_AUTHORITY_SEED_FILE: path.join(dir, 'missing') })).toThrow(/WITHDRAWAL_AUTHORITY_SEED_FILE .* cannot be read/);
    fs.writeFileSync(path.join(dir, 'empty'), '  \n');
    expect(() => loadSecretFiles({ WALLET_MASTER_SEED_FILE: path.join(dir, 'empty') })).toThrow(/is empty/);
  });

  it('ignores names that are not on the secret list', () => {
    const env: NodeJS.ProcessEnv = { ADMIN_PASSWORD_FILE: path.join(dir, 'seed') };
    expect(loadSecretFiles(env)).toEqual([]);
    expect(env.ADMIN_PASSWORD).toBeUndefined();
  });
});
