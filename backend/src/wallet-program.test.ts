/**
 * Withdrawal program path (doc 09) on the simulated chain, and the extended withdrawal lifecycle.
 * The simulated chain re implements the program's checks (pause, cap, expiry window, authority signature, exact message,
 * nonce replay) so these tests prove the server never double pays, checks the chain before any resubmission, and fails
 * closed. The real RPC path is covered by an instruction layout test only (no live chain, see doc 12).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
import crypto from 'node:crypto';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { login, mkAdmin, signup as plainSignup, startTestApp, type TestApp } from './testkit.js';
import { walletConfig } from './wallet/config.js';
import { getChain } from './wallet/chain.js';
import { RpcChain } from './wallet/solana.js';
import { simControl, simProgram, SimChain } from './wallet/sim.js';
import { MAX_PROGRAM_ATTEMPTS, MAX_RECONCILE_ERRORS, reconcileProcessing, settleWithdrawals, withdrawalRow } from './wallet/withdrawals.js';
import { migrateWithdrawalsTable } from './wallet/schema.js';
import { withdrawalProgramConfig } from './finance/withdrawalProgram.js';
import { requestIdFromUuid, signAttestation } from './finance/attestation.js';
import { attestationSigner } from './finance/withdrawalProgram.js';
import { balanceOf } from './credits.js';
import { reconcile } from './finance/reconcile.js';

process.env.DEPOSIT_VERIFY_WAIT_SECONDS = '0';
vi.setConfig({ testTimeout: 60_000 });

let t: TestApp;
let admin: string;
const db = () => t.ctx.db;
const chain = () => getChain(db()) as SimChain;
const idleMint = () => walletConfig().mints.IDLE.mint!;
const raw = (n: number) => BigInt(n) * 10n ** BigInt(walletConfig().mints.IDLE.decimals);
const dest = () => Keypair.generate().publicKey.toBase58();
const recvBal = async (d: string) => (await chain().getTokenAccountBalance(chain().ata(d, idleMint()))) ?? 0n;
const treasuryIdle = async () => (await chain().platformBalances(idleMint())).idle;
const row = (id: string) => withdrawalRow(db(), id);

const addAgent = (userId: number, name: string) => Number(db().prepare("INSERT INTO agents (owner_id, name, kind) VALUES (?, ?, 'builtin')").run(userId, name).lastInsertRowid);
async function fundedUser(name: string, idleAmount: string) {
  const u = await plainSignup(t, name);
  addAgent(u.id, `${name} Agent`);
  const s = await t.call('POST', '/api/wallet/dev/send', { asset: 'IDLE', amount: idleAmount }, u.token);
  const v = await t.call('POST', '/api/wallet/deposit/verify', { signature: s.body.signature }, u.token);
  expect(v.body.deposits[0].status).toBe('credited');
  return u;
}
const addrOf = new Map<string, string>();
async function request(u: { token: string }, amountAc: number) {
  const first = !addrOf.has(u.token);
  const r = await t.call('POST', '/api/wallet/withdraw', { amountAc, ...(first ? { destination: dest() } : {}) }, u.token);
  if (first && r.status === 201) addrOf.set(u.token, r.body.withdrawal.destination);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { id: r.body.withdrawal.id as string, destination: r.body.withdrawal.destination as string };
}
const settle = (id: string) => settleWithdrawals(db(), chain(), [id], { source: 'admin', waitMs: 0 });

beforeAll(async () => {
  t = await startTestApp();
  mkAdmin(t);
  admin = await login(t, 'admin@t.local');
  expect((await t.call('POST', '/api/wallet/dev/fund-platform', {}, admin)).status).toBe(200);
});
afterAll(() => t.close());
afterEach(() => {
  simControl.dropBroadcasts = false;
  simControl.clockSkewSec = 0;
  simControl.landThenTimeout = false;
  simControl.stateCheckDown = false;
  simProgram.paused = false;
  simProgram.maxPerTxRaw = null;
  delete process.env.WITHDRAWAL_PROGRAM_ENABLED;
  delete process.env.WITHDRAWAL_ATTESTATION_TTL_SECS;
  delete process.env.WITHDRAWAL_MAX_PER_TX_AC;
});

describe('withdrawal program path is off by default', () => {
  it('uses the plain transfer path unless the flag is set and configuration is complete', async () => {
    expect(withdrawalProgramConfig().active).toBe(false);
    const u = await fundedUser('Prog Off', '3000');
    const w = await request(u, 1000);
    const r = await settle(w.id);
    expect(r[0].ok).toBe(true);
    expect(row(w.id)).toMatchObject({ status: 'completed', method: 'transfer', attestation_expiry: null });
    expect(await recvBal(w.destination)).toBe(raw(1000));
    expect(db().prepare('SELECT COUNT(*) n FROM sim_withdrawal_nonces').get()).toMatchObject({ n: 0 });
  });

  it('a flag without a complete real configuration stays inactive and lists the problems', () => {
    const cfg = withdrawalProgramConfig({ ...process.env, WITHDRAWAL_PROGRAM_ENABLED: '1', WALLET_MODE: 'sim' });
    expect(cfg.active).toBe(true); // sim has dev defaults
    process.env.WITHDRAWAL_PROGRAM_ENABLED = '1';
    process.env.WITHDRAWAL_PROGRAM_ID = 'not a key';
    try {
      const bad = withdrawalProgramConfig();
      expect(bad.active).toBe(false);
      expect(bad.problems.join(' ')).toMatch(/WITHDRAWAL_PROGRAM_ID/);
    } finally {
      delete process.env.WITHDRAWAL_PROGRAM_ID;
    }
  });
});

describe('withdrawal program path (simulated program checks)', () => {
  it('pays through the attestation path exactly once and records the nonce', async () => {
    process.env.WITHDRAWAL_PROGRAM_ENABLED = '1';
    const u = await fundedUser('Prog Pay', '3000');
    const before = await treasuryIdle();
    const w = await request(u, 1200);
    const r = await settle(w.id);
    expect(r[0]).toMatchObject({ ok: true, status: 'completed' });
    const rowNow = row(w.id);
    expect(rowNow).toMatchObject({ status: 'completed', method: 'program' });
    expect(rowNow.attestation_expiry).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(await recvBal(w.destination)).toBe(raw(1200));
    expect(before - (await treasuryIdle())).toBe(raw(1200));
    expect(db().prepare('SELECT COUNT(*) n FROM sim_withdrawal_nonces WHERE request_id = ?').get(requestIdFromUuid(w.id).toString('hex'))).toMatchObject({ n: 1 });
    // a second settle never signs another payout
    expect((await settle(w.id))[0].ok).toBe(false);
    expect(await recvBal(w.destination)).toBe(raw(1200));
  });

  it('rejects a replay of the same request id with a different signature, and pays nothing more', async () => {
    process.env.WITHDRAWAL_PROGRAM_ENABLED = '1';
    const u = await fundedUser('Prog Replay', '3000');
    const w = await request(u, 1000);
    expect((await settle(w.id))[0].ok).toBe(true);
    const prog = withdrawalProgramConfig();
    const signer = attestationSigner();
    const rid = requestIdFromUuid(w.id);
    const expiry = Math.floor(Date.now() / 1000) + 300; // a different expiry, so a different message and signature
    const att2 = await signAttestation(signer, { programId: prog.programId!, config: prog.config!, mint: prog.mint!, recipient: new PublicKey(w.destination), amount: raw(1000), requestId: rid, expiry });
    const dup = await chain().buildProgramWithdrawal({
      programId: prog.programId!.toBase58(), configAdmin: prog.configAdmin!.toBase58(), config: prog.config!.toBase58(), vault: prog.vault!, mint: idleMint(), decimals: prog.decimals,
      to: w.destination, amountRaw: raw(1000), requestId: rid, expiry, authority: signer.publicKey.toBase58(), message: att2.message, signature: att2.signature,
    });
    expect(await chain().broadcast(dup.rawB64)).toMatch(/NonceAlreadyUsed/);
    expect(await recvBal(w.destination)).toBe(raw(1000));
  });

  it('rejects a forged authority, a tampered amount, a wrong recipient and an expired attestation', async () => {
    process.env.WITHDRAWAL_PROGRAM_ENABLED = '1';
    const prog = withdrawalProgramConfig();
    const { signerFromSeed } = await import('./finance/attestation.js');
    const good = attestationSigner();
    const forger = signerFromSeed(crypto.randomBytes(32));
    const to = dest();
    const mk = async (o: { signer?: typeof good; amount?: bigint; signedAmount?: bigint; signedTo?: string; expiry?: number; reqId?: Buffer }) => {
      const rid = o.reqId ?? crypto.randomBytes(16);
      const expiry = o.expiry ?? Math.floor(Date.now() / 1000) + 300;
      const signer = o.signer ?? good;
      const att = await signAttestation(signer, { programId: prog.programId!, config: prog.config!, mint: prog.mint!, recipient: new PublicKey(o.signedTo ?? to), amount: o.signedAmount ?? o.amount ?? raw(10), requestId: rid, expiry: Math.max(expiry, Math.floor(Date.now() / 1000) + 5) }, Math.floor(Date.now() / 1000));
      const tx = await chain().buildProgramWithdrawal({
        programId: prog.programId!.toBase58(), configAdmin: prog.configAdmin!.toBase58(), config: prog.config!.toBase58(), vault: prog.vault!, mint: idleMint(), decimals: prog.decimals,
        to, amountRaw: o.amount ?? raw(10), requestId: rid, expiry: Math.max(expiry, Math.floor(Date.now() / 1000) + 5), authority: signer.publicKey.toBase58(), message: att.message, signature: att.signature,
      });
      return chain().broadcast(tx.rawB64);
    };
    expect(await mk({ signer: forger })).toMatch(/WrongAuthority/);
    expect(await mk({ amount: raw(11), signedAmount: raw(10) })).toMatch(/AttestationMismatch/);
    expect(await mk({ signedTo: dest() })).toMatch(/AttestationMismatch/);
    simControl.clockSkewSec = 400; // the attestation (5 minutes) is now in the past
    expect(await mk({ expiry: Math.floor(Date.now() / 1000) + 5 })).toMatch(/AttestationExpired/);
    simControl.clockSkewSec = 0;
    expect(await recvBal(to)).toBe(0n);
    expect(await mk({})).toBeNull(); // the same builder with honest inputs is accepted
    expect(await recvBal(to)).toBe(raw(10));
  });

  it('a paused program rejects, the request escalates to manual review after repeated failures, and nothing is paid or refunded', async () => {
    process.env.WITHDRAWAL_PROGRAM_ENABLED = '1';
    const u = await fundedUser('Prog Pause', '3000');
    const w = await request(u, 1000);
    const bal = balanceOf(db(), u.id);
    simProgram.paused = true;
    for (let i = 1; i <= MAX_PROGRAM_ATTEMPTS; i++) {
      const r = await settle(w.id);
      expect(r[0].ok).toBe(false);
      expect(row(w.id).status).toBe('processing'); // signed and committed, never landed
      simControl.clockSkewSec += 200; // past the blockhash lifetime
      await reconcileProcessing(db(), chain());
      simControl.clockSkewSec = 0;
      expect(row(w.id).status).toBe(i < MAX_PROGRAM_ATTEMPTS ? 'pending' : 'manual_review');
    }
    expect(row(w.id).review_reason).toMatch(/program path failed/);
    expect(await recvBal(w.destination)).toBe(0n);
    expect(balanceOf(db(), u.id)).toBe(bal); // still reserved, not refunded
    expect((await settle(w.id))[0].ok).toBe(false); // manual_review is not settleable
    // admin approves after unpausing, then it pays once
    simProgram.paused = false;
    expect((await t.call('POST', `/api/admin/wallet/withdrawals/${w.id}/approve`, {}, admin)).body.status).toBe('pending');
    expect((await settle(w.id))[0].ok).toBe(true);
    expect(await recvBal(w.destination)).toBe(raw(1000));
  });

  it('the program cap rejects on chain, and the off chain cap mirror sends oversized requests to manual review', async () => {
    process.env.WITHDRAWAL_PROGRAM_ENABLED = '1';
    const u = await fundedUser('Prog Cap', '5000');
    const w = await request(u, 2000);
    simProgram.maxPerTxRaw = raw(1500);
    const r = await settle(w.id);
    expect(r[0].ok).toBe(false);
    expect(await recvBal(w.destination)).toBe(0n);
    simProgram.maxPerTxRaw = null;
    simControl.clockSkewSec = 200;
    await reconcileProcessing(db(), chain());
    simControl.clockSkewSec = 0;
    expect(row(w.id).status).toBe('pending');
    process.env.WITHDRAWAL_MAX_PER_TX_AC = '1500';
    const r2 = await settle(w.id);
    expect(r2[0]).toMatchObject({ ok: false, status: 'manual_review' });
    expect(row(w.id).review_reason).toMatch(/cap/);
  });

  it('an expired attestation is never reused: the same bytes cannot land, a fresh attestation does, and it pays once', async () => {
    process.env.WITHDRAWAL_PROGRAM_ENABLED = '1';
    process.env.WITHDRAWAL_ATTESTATION_TTL_SECS = '30';
    const u = await fundedUser('Prog Expiry', '3000');
    const w = await request(u, 1000);
    simControl.dropBroadcasts = true;
    expect((await settle(w.id))[0].status).toBe('processing');
    simControl.dropBroadcasts = false;
    const sig1 = row(w.id).tx_signature as string;
    simControl.clockSkewSec = 45; // attestation (30s) expired, transaction (150s) still within its blockhash life
    await reconcileProcessing(db(), chain()); // rebroadcast of the same bytes is refused by the program
    expect(row(w.id).status).toBe('processing');
    expect(await recvBal(w.destination)).toBe(0n);
    simControl.clockSkewSec = 200;
    await reconcileProcessing(db(), chain());
    expect(row(w.id).status).toBe('pending');
    simControl.clockSkewSec = 0;
    expect((await settle(w.id))[0].ok).toBe(true);
    expect(row(w.id).attestation_expiry).toBeGreaterThan(Math.floor(Date.now() / 1000));
    void sig1;
    expect(await recvBal(w.destination)).toBe(raw(1000));
  });

  it('RPC timeout after submission: the bytes landed, the answer was lost, and the payout is recognised, not repeated', async () => {
    process.env.WITHDRAWAL_PROGRAM_ENABLED = '1';
    const u = await fundedUser('Prog Timeout', '3000');
    const w = await request(u, 1100);
    simControl.landThenTimeout = true;
    const r = await settle(w.id);
    simControl.landThenTimeout = false;
    expect(r[0]).toMatchObject({ ok: true, status: 'completed' });
    expect(await recvBal(w.destination)).toBe(raw(1100));
    expect((await settle(w.id))[0].ok).toBe(false);
    expect(await recvBal(w.destination)).toBe(raw(1100));
  });

  it('chain outage after submission: stays processing, never re signed, completes once when the chain answers', async () => {
    process.env.WITHDRAWAL_PROGRAM_ENABLED = '1';
    const u = await fundedUser('Prog Outage', '3000');
    const w = await request(u, 1300);
    simControl.stateCheckDown = true;
    const failClosed = await settle(w.id); // cannot check the nonce: nothing is signed or sent
    expect(failClosed[0].ok).toBe(false);
    expect(row(w.id)).toMatchObject({ status: 'pending', tx_signature: null });
    simControl.stateCheckDown = false;
    simControl.dropBroadcasts = true;
    expect((await settle(w.id))[0].status).toBe('processing');
    simControl.dropBroadcasts = false;
    simControl.stateCheckDown = true;
    const sig = row(w.id).tx_signature;
    await reconcileProcessing(db(), chain()); // still down
    expect(row(w.id)).toMatchObject({ status: 'processing', tx_signature: sig, reconcile_attempts: 1 });
    expect((await settle(w.id))[0].ok).toBe(false); // processing is not settleable
    simControl.stateCheckDown = false;
    await reconcileProcessing(db(), chain());
    expect(row(w.id)).toMatchObject({ status: 'completed', tx_signature: sig, reconcile_attempts: 0 });
    expect(await recvBal(w.destination)).toBe(raw(1300));
    expect(db().prepare('SELECT COUNT(*) n FROM withdrawals WHERE tx_signature = ?').get(sig)).toMatchObject({ n: 1 });
  });

  it('a long outage becomes reconciliation_required (funds stay reserved) until an admin resolves it', async () => {
    process.env.WITHDRAWAL_PROGRAM_ENABLED = '1';
    const u = await fundedUser('Prog Recon', '3000');
    const w = await request(u, 1000);
    const bal = balanceOf(db(), u.id);
    simControl.dropBroadcasts = true;
    await settle(w.id);
    simControl.dropBroadcasts = false;
    simControl.stateCheckDown = true;
    for (let i = 0; i < MAX_RECONCILE_ERRORS; i++) await reconcileProcessing(db(), chain());
    simControl.stateCheckDown = false;
    expect(row(w.id).status).toBe('reconciliation_required');
    expect(balanceOf(db(), u.id)).toBe(bal);
    expect((await settle(w.id))[0].ok).toBe(false);
    expect((await t.call('POST', `/api/admin/wallet/withdrawals/${w.id}/reject`, {}, admin)).status).toBe(409); // never refunded blindly
    expect((await t.call('POST', `/api/admin/wallet/withdrawals/${w.id}/resolve`, { outcome: 'paid' }, admin)).status).toBe(400); // note required
    const res = await t.call('POST', `/api/admin/wallet/withdrawals/${w.id}/resolve`, { outcome: 'paid', note: 'seen on explorer' }, admin);
    expect(res.body.status).toBe('completed');
    expect(row(w.id).status).toBe('completed');
  });

  it('checks the chain before resubmitting: an existing nonce parks the request instead of signing again', async () => {
    process.env.WITHDRAWAL_PROGRAM_ENABLED = '1';
    const u = await fundedUser('Prog Ghost', '3000');
    const w = await request(u, 1000);
    const prog = withdrawalProgramConfig();
    db().prepare('INSERT INTO sim_withdrawal_nonces (config, request_id, amount, recipient, signature) VALUES (?, ?, ?, ?, ?)').run(prog.config!.toBase58(), requestIdFromUuid(w.id).toString('hex'), raw(1000).toString(), w.destination, 'ghost');
    const before = await treasuryIdle();
    const r = await settle(w.id);
    expect(r[0]).toMatchObject({ ok: false, status: 'reconciliation_required' });
    expect(row(w.id).tx_signature).toBeNull();
    expect(await treasuryIdle()).toBe(before);
    const res = await t.call('POST', `/api/admin/wallet/withdrawals/${w.id}/resolve`, { outcome: 'not_paid', note: 'ghost row removed in test' }, admin);
    expect(res.body.status).toBe('pending');
  });

  it('refuses another path while an earlier attestation is still valid', async () => {
    process.env.WITHDRAWAL_PROGRAM_ENABLED = '1';
    const u = await fundedUser('Prog Switch', '3000');
    const w = await request(u, 1000);
    simControl.dropBroadcasts = true;
    await settle(w.id);
    simControl.dropBroadcasts = false;
    simControl.clockSkewSec = 200;
    await reconcileProcessing(db(), chain()); // back to pending, attestation (600s) still valid
    simControl.clockSkewSec = 0;
    expect(row(w.id).status).toBe('pending');
    delete process.env.WITHDRAWAL_PROGRAM_ENABLED; // flag switched off meanwhile
    const r = await settle(w.id);
    expect(r[0].ok).toBe(false);
    expect(r[0].error).toMatch(/attestation/i);
    expect(await recvBal(w.destination)).toBe(0n);
  });

  it('the authority seed never reaches the database or the withdrawal rows', async () => {
    const seed = crypto.randomBytes(32).toString('hex');
    process.env.WITHDRAWAL_AUTHORITY_SEED = seed;
    process.env.WITHDRAWAL_PROGRAM_ENABLED = '1';
    try {
      // the env seed is only ever used for signing; it is never written anywhere
      const u = await fundedUser('Prog Seed', '3000');
      const w = await request(u, 1000);
      const r = await settle(w.id);
      expect(r[0].ok).toBe(true);
      for (const tbl of ['withdrawals', 'sim_txs', 'wallet_issues', 'audit_log']) {
        expect(JSON.stringify(db().prepare(`SELECT * FROM ${tbl}`).all())).not.toContain(seed);
      }
    } finally {
      delete process.env.WITHDRAWAL_AUTHORITY_SEED;
    }
  });
});

describe('withdrawal lifecycle: review, reconciliation hold, promo floor', () => {
  it('manual review holds funds, blocks settlement, and can be approved or rejected with a single refund', async () => {
    const u = await fundedUser('Review', '5000');
    const a = await request(u, 1000);
    const b = await request(u, 1000);
    const bal = balanceOf(db(), u.id);
    expect((await t.call('POST', `/api/admin/wallet/withdrawals/${a.id}/review`, { reason: 'unusual pattern' }, admin)).body.status).toBe('manual_review');
    expect((await settle(a.id))[0].ok).toBe(false);
    expect(balanceOf(db(), u.id)).toBe(bal);
    expect((await t.call('POST', `/api/admin/wallet/withdrawals/${a.id}/reject`, { reason: 'risk' }, admin)).body.status).toBe('rejected');
    expect(balanceOf(db(), u.id)).toBe(bal + 1000);
    expect((await t.call('POST', `/api/admin/wallet/withdrawals/${a.id}/reject`, {}, admin)).status).toBe(409);
    expect(balanceOf(db(), u.id)).toBe(bal + 1000);
    // cannot hold or reject a payout in flight or finished
    expect((await settle(b.id))[0].ok).toBe(true);
    expect((await t.call('POST', `/api/admin/wallet/withdrawals/${b.id}/review`, { reason: 'x' }, admin)).status).toBe(409);
    expect((await t.call('POST', `/api/admin/wallet/withdrawals/${b.id}/reject`, {}, admin)).status).toBe(409);
    // the wallet reconcile counts rejected like failed
    expect((await t.call('GET', '/api/admin/wallet/reconcile', undefined, admin)).body.withdrawalsMatch).toBe(true);
  });

  it('a reconciliation hold blocks settlement and auto payouts, but in flight payouts still reconcile', async () => {
    const u = await fundedUser('Hold', '4000');
    const inflight = await request(u, 1000);
    simControl.dropBroadcasts = true;
    await settle(inflight.id);
    simControl.dropBroadcasts = false;
    const w = await request(u, 1000);
    db().prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('finance.settlement_hold', ?)").run(JSON.stringify({ reason: 'test hold', runId: null, at: '' }));
    try {
      await expect(settle(w.id)).rejects.toMatchObject({ status: 423 });
      expect(row(w.id).status).toBe('pending');
      expect(row(inflight.id).status).toBe('completed'); // reconcileProcessing ran first and found the same bytes landed
      expect(await recvBal(inflight.destination)).toBe(raw(1000));
      await t.call('PUT', '/api/admin/wallet/policy', { autoWithdrawals: true, autoWithdrawalMaxAc: 5000 }, admin);
      await t.ctx.wallet.tick();
      expect(row(w.id).status).toBe('pending');
    } finally {
      await t.call('PUT', '/api/admin/wallet/policy', { autoWithdrawals: false }, admin);
      db().prepare("DELETE FROM settings WHERE key = 'finance.settlement_hold'").run();
    }
    expect((await settle(w.id))[0].ok).toBe(true);
  });

  it('promotional only balance is never withdrawable, even with every policy switch off', async () => {
    await t.call('PUT', '/api/admin/wallet/policy', { withdrawalRequiresDeposit: false, bonusWageringRequired: false, minWithdrawalAc: 1 }, admin);
    try {
      const u = await plainSignup(t, 'Promo Only');
      addAgent(u.id, 'Promo Agent');
      expect(balanceOf(db(), u.id)).toBe(5000);
      const r = await t.call('POST', '/api/wallet/withdraw', { amountAc: 1000, destination: dest() }, u.token);
      expect(r.status).toBe(400);
      expect(r.body.code).toBe('BONUS_LOCKED');
      expect(balanceOf(db(), u.id)).toBe(5000);
      expect(db().prepare('SELECT COUNT(*) n FROM withdrawals WHERE user_id = ?').get(u.id)).toMatchObject({ n: 0 });
      // earned IDLE on top of promo is withdrawable, promo is not
      const s = await t.call('POST', '/api/wallet/dev/send', { asset: 'IDLE', amount: '2000' }, u.token);
      await t.call('POST', '/api/wallet/deposit/verify', { signature: s.body.signature }, u.token);
      expect((await t.call('POST', '/api/wallet/withdraw', { amountAc: 2001, destination: dest() }, u.token)).body.code).toBe('BONUS_LOCKED');
      expect((await t.call('POST', '/api/wallet/withdraw', { amountAc: 2000, destination: dest() }, u.token)).status).toBe(201);
    } finally {
      await t.call('PUT', '/api/admin/wallet/policy', { withdrawalRequiresDeposit: true, bonusWageringRequired: true, minWithdrawalAc: 1000 }, admin);
    }
  });

  it('finance reconciliation still agrees after all of the above', () => {
    expect(reconcile(db()).ok).toBe(true);
  });
});

describe('withdrawals table migration', () => {
  const OLD = `CREATE TABLE withdrawals (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, amount_ac INTEGER NOT NULL CHECK (amount_ac > 0), amount_raw TEXT NOT NULL, destination TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending','processing','completed','failed')),
    tx_signature TEXT, payout_lvbh INTEGER, payout_tx_b64 TEXT, payout_source TEXT, attempts INTEGER NOT NULL DEFAULT 0, note TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), completed_at TEXT)`;
  it('rebuilds an old table keeping every row, then accepts the new statuses, and is idempotent', () => {
    const d = new DatabaseSync(':memory:');
    d.exec('CREATE TABLE users (id INTEGER PRIMARY KEY)');
    d.exec('INSERT INTO users (id) VALUES (1)');
    d.exec(OLD);
    d.exec('CREATE INDEX idx_withdrawals_user ON withdrawals(user_id, created_at)');
    d.exec('CREATE UNIQUE INDEX uq_withdrawals_sig ON withdrawals(tx_signature) WHERE tx_signature IS NOT NULL');
    const ins = d.prepare("INSERT INTO withdrawals (id, user_id, amount_ac, amount_raw, destination, status, tx_signature, attempts, note) VALUES (?, 1, ?, ?, 'dest', ?, ?, 2, 'n')");
    ins.run('a', 100, '100000000000', 'pending', null);
    ins.run('b', 200, '200000000000', 'processing', 'sigB');
    ins.run('c', 300, '300000000000', 'completed', 'sigC');
    ins.run('d', 400, '400000000000', 'failed', null);
    expect(() => d.prepare("UPDATE withdrawals SET status = 'manual_review' WHERE id = 'a'").run()).toThrow();
    expect(migrateWithdrawalsTable(d as any)).toBe(true);
    const rows = d.prepare('SELECT * FROM withdrawals ORDER BY id').all() as any[];
    expect(rows.map((r) => [r.id, r.status, r.amount_ac, r.tx_signature, r.attempts, r.note, r.method])).toEqual([
      ['a', 'pending', 100, null, 2, 'n', 'transfer'], ['b', 'processing', 200, 'sigB', 2, 'n', 'transfer'], ['c', 'completed', 300, 'sigC', 2, 'n', 'transfer'], ['d', 'failed', 400, null, 2, 'n', 'transfer'],
    ]);
    for (const s of ['manual_review', 'reconciliation_required', 'rejected']) expect(() => d.prepare('UPDATE withdrawals SET status = ? WHERE id = ?').run(s, 'a')).not.toThrow();
    expect(() => d.prepare("UPDATE withdrawals SET status = 'bogus' WHERE id = 'a'").run()).toThrow();
    expect(() => d.prepare("INSERT INTO withdrawals (id, user_id, amount_ac, amount_raw, destination, status, tx_signature) VALUES ('z', 1, 1, '1', 'd', 'pending', 'sigB')").run()).toThrow(); // unique signature survived
    expect(migrateWithdrawalsTable(d as any)).toBe(false);
    expect((d.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'withdrawals_old_v1'").get() as any).n).toBe(0);
    d.close();
  });
});

describe('real RPC transaction layout (no network)', () => {
  it('builds [compute budget, create ata, ed25519, withdraw] with the ed25519 instruction right before withdraw', async () => {
    const { Ed25519Program, SYSVAR_INSTRUCTIONS_PUBKEY } = await import('@solana/web3.js');
    process.env.WITHDRAWAL_PROGRAM_ENABLED = '1';
    const prog = withdrawalProgramConfig();
    const signer = attestationSigner();
    const rid = crypto.randomBytes(16);
    const to = dest();
    const expiry = Math.floor(Date.now() / 1000) + 300;
    const att = await signAttestation(signer, { programId: prog.programId!, config: prog.config!, mint: prog.mint!, recipient: new PublicKey(to), amount: raw(5), requestId: rid, expiry });
    const rpc = new RpcChain('devnet', 'http://127.0.0.1:1');
    (rpc as any).checked = true;
    (rpc as any).conn = { getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 4242 }), getAccountInfo: async () => ({ lamports: 1 }) };
    const signed = await rpc.buildProgramWithdrawal({
      programId: prog.programId!.toBase58(), configAdmin: prog.configAdmin!.toBase58(), config: prog.config!.toBase58(), vault: prog.vault!, mint: idleMint(), decimals: prog.decimals,
      to, amountRaw: raw(5), requestId: rid, expiry, authority: signer.publicKey.toBase58(), message: att.message, signature: att.signature,
    });
    expect(signed.lastValidBlockHeight).toBe(4242);
    const tx = Transaction.from(Buffer.from(signed.rawB64, 'base64'));
    const ids = tx.instructions.map((i) => i.programId.toBase58());
    const wi = ids.indexOf(prog.programId!.toBase58());
    expect(wi).toBe(ids.length - 1);
    expect(ids[wi - 1]).toBe(Ed25519Program.programId.toBase58());
    const w = tx.instructions[wi];
    expect(w.keys).toHaveLength(11);
    expect(w.keys[8].pubkey.equals(SYSVAR_INSTRUCTIONS_PUBKEY)).toBe(true);
    expect(w.data.subarray(0, 8).toString('hex')).toBe(crypto.createHash('sha256').update('global:withdraw').digest().subarray(0, 8).toString('hex'));
    expect(w.data.subarray(8, 24).equals(rid)).toBe(true);
    expect(w.data.readBigUInt64LE(24)).toBe(raw(5));
    expect(w.data.readBigInt64LE(32)).toBe(BigInt(expiry));
    expect(tx.instructions[wi - 1].data.includes(att.message)).toBe(true);
    expect(tx.verifySignatures()).toBe(true);
    expect(await rpc.withdrawalNonceUsed({ programId: prog.programId!.toBase58(), config: prog.config!.toBase58(), requestId: rid })).toBe(true);
  });
});
