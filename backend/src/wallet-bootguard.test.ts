/**
 * Wallet boot guards: the public dev seed is refused on a real chain, and stored wallet addresses that the current master seed
 * did not derive (a copied local DB, a changed seed) are detected so the worker refuses to run.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Keypair } from '@solana/web3.js';
import { signup, startTestApp, type TestApp } from './testkit.js';
import { DEV_SIM_MASTER_SEED, walletConfig } from './wallet/config.js';
import { alertIssue, ensureWallet, raiseIssue, walletSeedMismatches } from './wallet/wallets.js';

const realEnv = (seed: string): NodeJS.ProcessEnv => ({
  WALLET_MODE: 'devnet',
  WALLET_MASTER_SEED: seed,
  TREASURY_WALLET_PRIVATE_KEY: 'x',
  TREASURY_WALLET_ADDRESS: Keypair.generate().publicKey.toBase58(),
  IDLE_MINT: Keypair.generate().publicKey.toBase58(),
});

describe('wallet config: development seed', () => {
  it('refuses the public dev seed on devnet and mainnet (wallet stays off)', () => {
    for (const mode of ['devnet', 'mainnet']) {
      const c = walletConfig({ ...realEnv(DEV_SIM_MASTER_SEED.toUpperCase()), WALLET_MODE: mode, SOLANA_RPC_URL: 'https://rpc.example.org' });
      expect(c.mode).toBe('off');
      expect(c.problems.join(' ')).toMatch(/public development seed/);
    }
  });
  it('accepts a fresh seed and still uses the dev seed in sim', () => {
    const c = walletConfig(realEnv('cd'.repeat(32)));
    expect(c.problems).toEqual([]);
    expect(c.mode).toBe('devnet');
    expect(walletConfig({ WALLET_MODE: 'sim' }).masterSeedHex).toBe(DEV_SIM_MASTER_SEED);
  });
});

describe('wallet boot guard: stored addresses vs master seed', () => {
  let t: TestApp;
  const saved = process.env.WALLET_MASTER_SEED;
  beforeAll(async () => { t = await startTestApp(); });
  afterAll(() => {
    if (saved === undefined) delete process.env.WALLET_MASTER_SEED; else process.env.WALLET_MASTER_SEED = saved;
    t.close();
  });

  it('finds no mismatch with the seed that created the wallets, and every wallet once the seed changes', async () => {
    const ids: number[] = [];
    for (let i = 0; i < 3; i++) {
      const u = await signup(t, `Guard ${i}`);
      const id = Number(t.ctx.db.prepare("INSERT INTO agents (owner_id, name, kind) VALUES (?, ?, 'builtin')").run(u.id, `Guard agent ${i}`).lastInsertRowid);
      ensureWallet(t.ctx.db, id);
      ids.push(id);
    }
    expect(walletSeedMismatches(t.ctx.db)).toEqual([]);
    process.env.WALLET_MASTER_SEED = 'ef'.repeat(32); // as if the DB were copied to a server with another seed
    const bad = walletSeedMismatches(t.ctx.db);
    for (const id of ids) expect(bad).toContain(id);
  });
});

describe('wallet issue alerts (WALLET_ALERT_WEBHOOK_URL)', () => {
  let t: TestApp;
  const sent: any[] = [];
  const realFetch = globalThis.fetch;
  beforeAll(async () => {
    t = await startTestApp();
    globalThis.fetch = vi.fn(async (url: any, init: any) => { sent.push({ url: String(url), body: JSON.parse(init.body) }); return new Response('ok'); }) as any;
  });
  afterAll(() => {
    globalThis.fetch = realFetch;
    delete process.env.WALLET_ALERT_WEBHOOK_URL;
    delete process.env.WALLET_ALERT_MIN_SEVERITY;
    t.close();
  });

  it('is off without a URL, refuses plain http, and honours the minimum severity', () => {
    const i = { kind: 'k', severity: 'warning' as const, refType: 'wallet', refKey: 'X' };
    expect(alertIssue(i, {})).toBeNull();
    expect(alertIssue(i, { WALLET_ALERT_WEBHOOK_URL: 'http://hooks.example.org/x' })).toBeNull();
    expect(alertIssue(i, { WALLET_ALERT_WEBHOOK_URL: 'https://hooks.example.org/x', WALLET_ALERT_MIN_SEVERITY: 'critical' })).toBeNull();
  });

  it('posts once per new or reopened issue, not on every re-raise, and sends no details', async () => {
    process.env.WALLET_ALERT_WEBHOOK_URL = 'https://hooks.example.org/x';
    const db = t.ctx.db;
    raiseIssue(db, 'treasury_low_sol', 'warning', 'wallet', 'TREASURY', { sol: '0.001' });
    raiseIssue(db, 'treasury_low_sol', 'warning', 'wallet', 'TREASURY', { sol: '0.001' }); // still open: quiet
    await new Promise((r) => setTimeout(r, 10));
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toMatchObject({ kind: 'treasury_low_sol', severity: 'warning', refKey: 'TREASURY' });
    expect(JSON.stringify(sent[0].body)).not.toContain('0.001');
    db.prepare("UPDATE wallet_issues SET status = 'resolved' WHERE kind = 'treasury_low_sol'").run();
    raiseIssue(db, 'treasury_low_sol', 'warning', 'wallet', 'TREASURY', {}); // came back: alert again
    await new Promise((r) => setTimeout(r, 10));
    expect(sent).toHaveLength(2);
  });
});
