/**
 * On chain payments (deposits, sweeps, withdrawals) end to end against the simulated chain. The simulated chain speaks the
 * same Chain interface and produces the same normalised transactions as the Solana RPC, so every state machine and every
 * money safety rule below is the production code path.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DEPOSIT_VERIFY_WAIT_SECONDS = '0'; // a lost broadcast must not make the tests wait for the real confirmation window
import { Keypair } from '@solana/web3.js';
import { login, mkAdmin, signup as plainSignup, startTestApp, type TestApp } from './testkit.js';
import { walletConfig } from './wallet/config.js';
import { getChain } from './wallet/chain.js';
import { simControl, SimChain } from './wallet/sim.js';
import { getTreasuryKeypair } from './wallet/keys.js';
import { advanceDeposit, resumeOpenDeposits, scanWallets } from './wallet/deposits.js';
import { reconcileProcessing } from './wallet/withdrawals.js';
import { reconcileTransfers } from './wallet/transfers.js';
import { ensureWallet, platformControlled } from './wallet/wallets.js';
import { balanceOf } from './credits.js';

let t: TestApp;
let admin: string;

/** A new player who owns one agent (every agent has its own deposit wallet). Inserted directly so no welcome bonus shifts balances. */
const addAgent = (userId: number, name: string) => Number(t.ctx.db.prepare("INSERT INTO agents (owner_id, name, kind) VALUES (?, ?, 'builtin')").run(userId, name).lastInsertRowid);
async function signup(tt: TestApp, name: string) {
  const u = await plainSignup(tt, name);
  return { ...u, agentId: addAgent(u.id, `${name} Agent`) };
}
const walletsOf = async (token: string) => (await t.call('GET', '/api/wallet', undefined, token)).body.wallets as { agentId: number; name: string; address: string }[];
const addressOf = async (token: string) => (await walletsOf(token))[0].address;
const chain = () => getChain(t.ctx.db) as SimChain;
const IDLE_DEC = 9n;
const idle = (n: number) => BigInt(n) * 10n ** IDLE_DEC;

beforeAll(async () => {
  simControl.dropBroadcasts = false;
  simControl.clockSkewSec = 0;
  t = await startTestApp();
  mkAdmin(t);
  admin = await login(t, 'admin@t.local');
  expect((await t.call('POST', '/api/wallet/dev/fund-platform', {}, admin)).status).toBe(200);
});
afterAll(() => t.close());

/** An outside wallet sends `amount` of `asset` to the user's deposit address; returns the signature. */
async function send(token: string, asset: string, amount: string) {
  const r = await t.call('POST', '/api/wallet/dev/send', { asset, amount }, token);
  expect(r.status).toBe(200);
  return r.body.signature as string;
}
const verify = (token: string, signature: string) => t.call('POST', '/api/wallet/deposit/verify', { signature }, token);
async function fundedUser(name: string, idleAmount: string) {
  const u = await signup(t, name);
  const sig = await send(u.token, 'IDLE', idleAmount);
  const v = await verify(u.token, sig);
  expect(v.body.deposits[0].status).toBe('credited');
  return { ...u, sig };
}

describe('wallet: addresses and rates', () => {
  it('requires a session, and gives every agent its own stable wallet', async () => {
    expect((await t.call('GET', '/api/wallet')).status).toBe(401);
    const a = await signup(t, 'Addr A');
    const second = addAgent(a.id, 'Addr A Second');
    const b = await signup(t, 'Addr B');
    const wa = (await t.call('GET', '/api/wallet', undefined, a.token)).body;
    const wa2 = (await t.call('GET', '/api/wallet', undefined, a.token)).body;
    const wb = (await t.call('GET', '/api/wallet', undefined, b.token)).body;
    expect(wa.wallets).toHaveLength(2);
    expect(wa.wallets.map((w: any) => w.agentId)).toEqual([a.agentId, second]);
    for (const w of wa.wallets) expect(w.address).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    expect(wa.wallets[0].address).not.toBe(wa.wallets[1].address); // one wallet per agent, not per owner
    expect(wa2.wallets).toEqual(wa.wallets); // stable
    expect(new Set([...wa.wallets, ...wb.wallets].map((w: any) => w.address)).size).toBe(3);
    expect(wa.enabled).toBe(true);
    expect(wa.assets.find((x: any) => x.asset === 'IDLE').acPerUnit).toBe('1');
    expect(wa.assets.find((x: any) => x.asset === 'USDC').acPerUnit).toBe('100'); // $1 at $0.01 per IDLE
    expect(wa.assets.find((x: any) => x.asset === 'SOL').acPerUnit).toBe('15000');
  });

  it('derives deposit keys deterministically from the master seed and never stores them', () => {
    const rows = t.ctx.db.prepare("SELECT sql FROM sqlite_master WHERE name IN ('wallets','chain_deposits','withdrawals','payout_addresses','platform_transfers')").all() as any[];
    for (const r of rows) expect(String(r.sql)).not.toMatch(/secret|private|seed|mnemonic/i);
  });
});

describe('wallet: deposits', () => {
  it('credits an IDLE deposit once, sweeps it to the platform wallet and records the ledger entry', async () => {
    const u = await signup(t, 'Dep One');
    const before = balanceOf(t.ctx.db, u.id);
    const w = { address: await addressOf(u.token) };
    const treasuryBefore = (await chain().platformBalances(walletConfig().mints.IDLE.mint!)).idle;
    const sig = await send(u.token, 'IDLE', '250');
    const v = await verify(u.token, sig);
    expect(v.status).toBe(200);
    expect(v.body.deposits).toHaveLength(1);
    expect(v.body.deposits[0]).toMatchObject({ asset: 'IDLE', amount: '250', status: 'credited', ac: 250 });
    expect(balanceOf(t.ctx.db, u.id)).toBe(before + 250);
    // funds left the agent wallet and reached the treasury
    expect(await chain().getTokenAccountBalance(chain().ata(w.address, walletConfig().mints.IDLE.mint!))).toBe(0n);
    expect((await chain().platformBalances(walletConfig().mints.IDLE.mint!)).idle - treasuryBefore).toBe(idle(250));
    // the deposit remembers which agent's wallet received it
    expect(t.ctx.db.prepare("SELECT agent_id, user_id FROM chain_deposits WHERE tx_signature = ?").get(sig)).toMatchObject({ agent_id: u.agentId, user_id: u.id });
    const row = t.ctx.db.prepare("SELECT * FROM credit_tx WHERE user_id = ? AND kind = 'deposit'").all(u.id) as any[];
    expect(row).toHaveLength(1);
    expect(row[0].amount).toBe(250);
  });

  it('is replay safe: verifying the same signature again never credits twice', async () => {
    const u = await signup(t, 'Replay');
    const sig = await send(u.token, 'IDLE', '100');
    const before = balanceOf(t.ctx.db, u.id);
    await Promise.all([verify(u.token, sig), verify(u.token, sig), verify(u.token, sig)]);
    await verify(u.token, sig);
    expect(balanceOf(t.ctx.db, u.id)).toBe(before + 100);
    expect((t.ctx.db.prepare("SELECT COUNT(*) n FROM chain_deposits WHERE tx_signature = ?").get(sig) as any).n).toBe(1);
    expect((t.ctx.db.prepare("SELECT COUNT(*) n FROM credit_tx WHERE user_id = ? AND kind = 'deposit'").get(u.id) as any).n).toBe(1);
  });

  it("cannot claim someone else's deposit", async () => {
    const a = await signup(t, 'Owner');
    const b = await signup(t, 'Thief');
    const sig = await send(a.token, 'IDLE', '500');
    const r = await verify(b.token, sig);
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('NOT_A_DEPOSIT');
    expect(balanceOf(t.ctx.db, b.id)).toBe(5000);
  });

  it('converts USDC, USDT and SOL at the configured prices (floor, never in the depositor favour)', async () => {
    const u = await signup(t, 'Convert');
    const start = balanceOf(t.ctx.db, u.id);
    const usdc = (await verify(u.token, await send(u.token, 'USDC', '12.5'))).body.deposits[0];
    const usdt = (await verify(u.token, await send(u.token, 'USDT', '1.019'))).body.deposits[0];
    const sol = (await verify(u.token, await send(u.token, 'SOL', '0.5'))).body.deposits[0];
    expect(usdc).toMatchObject({ asset: 'USDC', status: 'credited', ac: 1250 });
    expect(usdt).toMatchObject({ asset: 'USDT', status: 'credited', ac: 101 }); // 101.9 floors to 101
    expect(sol).toMatchObject({ asset: 'SOL', status: 'credited', ac: 7500 });
    expect(balanceOf(t.ctx.db, u.id)).toBe(start + 1250 + 101 + 7500);
    const d = t.ctx.db.prepare("SELECT * FROM chain_deposits WHERE id = ?").get(sol.id) as any;
    expect(d.asset_usd_price).toBe('150');
    expect(d.idle_usd_price).toBe('0.01');
    expect(d.priced_at).toBeTruthy();
  });

  it('rejects dust and transfers from platform controlled wallets (no free credits)', async () => {
    const u = await signup(t, 'Dust');
    const v = await verify(u.token, await send(u.token, 'IDLE', '0.4'));
    expect(v.body.deposits[0]).toMatchObject({ status: 'rejected', reason: 'below_minimum' });
    // another user's deposit wallet (platform controlled) sends to this user's wallet: internal, never credited
    const other = await signup(t, 'Other');
    const ow = await addressOf(other.token);
    const uw = await addressOf(u.token);
    const m = walletConfig().mints.IDLE;
    chain().faucet(ow, m.mint!, idle(1000));
    const internalSig = chain().externalSend({ from: ow, to: uw, mint: m.mint, decimals: m.decimals, amount: idle(1000) });
    const bal = balanceOf(t.ctx.db, u.id);
    const r = await verify(u.token, internalSig);
    expect(r.body.deposits[0]).toMatchObject({ status: 'rejected', reason: 'internal_transfer' });
    // the treasury sending to an agent wallet is internal as well
    const treasury = getTreasuryKeypair().publicKey.toBase58();
    const midSig = chain().externalSend({ from: treasury, to: uw, mint: m.mint, decimals: m.decimals, amount: idle(50) });
    expect((await verify(u.token, midSig)).body.deposits[0].reason).toBe('internal_transfer');
    expect(balanceOf(t.ctx.db, u.id)).toBe(bal);
  });

  it('rejects malformed and unknown signatures', async () => {
    const u = await signup(t, 'Bad Sig');
    expect((await verify(u.token, 'x'.repeat(70))).status).toBe(400);
    const unknown = Keypair.generate().secretKey; // 64 bytes, valid base58 shape, not a real transaction
    const sig = (await import('./wallet/keys.js')).base58Encode(unknown);
    const r = await verify(u.token, sig);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('DEPOSIT_NOT_READY');
  });

  it('the background scanner finds a deposit nobody verified', async () => {
    const u = await signup(t, 'Scanned');
    await t.call('GET', '/api/wallet', undefined, u.token);
    await send(u.token, 'IDLE', '321');
    const before = balanceOf(t.ctx.db, u.id);
    await scanWallets(t.ctx.db, chain());
    expect(balanceOf(t.ctx.db, u.id)).toBe(before + 321);
    await scanWallets(t.ctx.db, chain()); // idempotent
    expect(balanceOf(t.ctx.db, u.id)).toBe(before + 321);
  });
});

describe('wallet: crash safety of the sweep', () => {
  it('a sweep that never lands stays signed; resuming settles THAT signature and credits exactly once', async () => {
    const u = await signup(t, 'Crash');
    const sig = await send(u.token, 'IDLE', '700');
    simControl.dropBroadcasts = true; // the network swallows the sweep
    const v = await verify(u.token, sig).finally(() => {});
    simControl.dropBroadcasts = false;
    const d = v.body.deposits?.[0] ?? (t.ctx.db.prepare('SELECT * FROM chain_deposits WHERE tx_signature = ?').get(sig) as any);
    const row = t.ctx.db.prepare('SELECT * FROM chain_deposits WHERE tx_signature = ?').get(sig) as any;
    expect(row.status).toBe('sweeping');
    expect(row.sweep_signature).toBeTruthy();
    expect(balanceOf(t.ctx.db, u.id)).toBe(5000); // nothing credited before the sweep is confirmed
    expect(d).toBeTruthy();
    const signedBefore = row.sweep_signature;
    await resumeOpenDeposits(t.ctx.db, chain()); // re-broadcasts the SAME bytes, then settles
    await advanceDeposit(t.ctx.db, chain(), row.id, 0);
    const after = t.ctx.db.prepare('SELECT * FROM chain_deposits WHERE id = ?').get(row.id) as any;
    expect(after.status).toBe('credited');
    expect(after.sweep_signature).toBe(signedBefore);
    expect(balanceOf(t.ctx.db, u.id)).toBe(5700);
    await resumeOpenDeposits(t.ctx.db, chain());
    expect(balanceOf(t.ctx.db, u.id)).toBe(5700);
  });

  it('a sweep that can never land (blockhash expired) is re-signed fresh and still credits once', async () => {
    const u = await signup(t, 'Expired');
    const sig = await send(u.token, 'IDLE', '900');
    simControl.dropBroadcasts = true;
    await verify(u.token, sig);
    const stuck = t.ctx.db.prepare('SELECT * FROM chain_deposits WHERE tx_signature = ?').get(sig) as any;
    expect(stuck.status).toBe('sweeping');
    simControl.clockSkewSec = 10_000; // far past the last valid block height
    simControl.dropBroadcasts = false;
    await advanceDeposit(t.ctx.db, chain(), stuck.id, 0); // expired → back to verified
    expect((t.ctx.db.prepare('SELECT status FROM chain_deposits WHERE id = ?').get(stuck.id) as any).status).toBe('verified');
    await advanceDeposit(t.ctx.db, chain(), stuck.id, 0); // fresh signature, lands, credited
    simControl.clockSkewSec = 0;
    const done = t.ctx.db.prepare('SELECT * FROM chain_deposits WHERE id = ?').get(stuck.id) as any;
    expect(done.status).toBe('credited');
    expect(done.sweep_signature).not.toBe(stuck.sweep_signature);
    expect(balanceOf(t.ctx.db, u.id)).toBe(5900);
    expect((t.ctx.db.prepare("SELECT COUNT(*) n FROM credit_tx WHERE user_id = ? AND kind = 'deposit'").get(u.id) as any).n).toBe(1);
  });
});

describe('wallet: withdrawals', () => {
  const dest = () => Keypair.generate().publicKey.toBase58();

  it('requires a deposit, then only releases non bonus credits, and needs a payout address', async () => {
    const u = await signup(t, 'WD Rules');
    const d = dest();
    let r = await t.call('POST', '/api/wallet/withdraw', { amountAc: 1000, destination: d }, u.token);
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('DEPOSIT_REQUIRED');
    const sig = await send(u.token, 'IDLE', '3000');
    await verify(u.token, sig);
    // balance 8000: 5000 welcome bonus is locked until it has been spent on entries
    const w = (await t.call('GET', '/api/wallet', undefined, u.token)).body;
    expect(w).toMatchObject({ balance: 8000, lockedBonus: 5000, withdrawable: 3000, lifetimeDeposited: 3000 });
    r = await t.call('POST', '/api/wallet/withdraw', { amountAc: 3500, destination: d }, u.token);
    expect(r.body.code).toBe('BONUS_LOCKED');
    r = await t.call('POST', '/api/wallet/withdraw', { amountAc: 500, destination: d }, u.token);
    expect(r.body.code).toBe('BELOW_MINIMUM');
    r = await t.call('POST', '/api/wallet/withdraw', { amountAc: 1000 }, u.token);
    expect(r.body.code).toBe('NO_PAYOUT_ADDRESS');
    r = await t.call('POST', '/api/wallet/withdraw', { amountAc: 1000, destination: 'not-an-address' }, u.token);
    expect(r.status).toBe(400);
    expect(balanceOf(t.ctx.db, u.id)).toBe(8000); // every refusal left the balance untouched
  });

  it('reserves credits at request time, pays the registered address from the treasury, and completes exactly once', async () => {
    const u = await fundedUser('WD Pay', '4000'); // balance 9000, withdrawable 4000
    const d = dest();
    const r = await t.call('POST', '/api/wallet/withdraw', { amountAc: 2500, destination: d }, u.token);
    expect(r.status).toBe(201);
    expect(r.body.withdrawal).toMatchObject({ amountAc: 2500, idle: '2500', destination: d, status: 'pending' });
    expect(balanceOf(t.ctx.db, u.id)).toBe(6500); // reserved
    const id = r.body.withdrawal.id as string;

    const s = await t.call('POST', '/api/admin/wallet/withdrawals/settle', { ids: [id] }, admin);
    expect(s.status).toBe(200);
    expect(s.body.results[0]).toMatchObject({ id, ok: true, status: 'completed' });
    expect(await chain().getTokenAccountBalance(chain().ata(d, walletConfig().mints.IDLE.mint!))).toBe(idle(2500));
    // settling again can never pay twice
    const again = await t.call('POST', '/api/admin/wallet/withdrawals/settle', { ids: [id] }, admin);
    expect(again.body.results[0].ok).toBe(false);
    expect(await chain().getTokenAccountBalance(chain().ata(d, walletConfig().mints.IDLE.mint!))).toBe(idle(2500));
    expect(balanceOf(t.ctx.db, u.id)).toBe(6500);
    const mine = (await t.call('GET', '/api/wallet', undefined, u.token)).body;
    expect(mine.withdrawals[0]).toMatchObject({ status: 'completed' });
    expect(mine.withdrawals[0].signature).toBeTruthy();
  });

  it('a payout whose broadcast was lost stays processing and is reconciled with the same bytes, paying once', async () => {
    const u = await fundedUser('WD Crash', '2000');
    const d = dest();
    const id = (await t.call('POST', '/api/wallet/withdraw', { amountAc: 1500, destination: d }, u.token)).body.withdrawal.id as string;
    simControl.dropBroadcasts = true;
    const s = await t.call('POST', '/api/admin/wallet/withdrawals/settle', { ids: [id] }, admin).finally(() => {});
    simControl.dropBroadcasts = false;
    expect(s.body.results[0].status).toBe('processing');
    const sigBefore = (t.ctx.db.prepare('SELECT tx_signature FROM withdrawals WHERE id = ?').get(id) as any).tx_signature;
    // a second settle while processing must not sign another payout
    const dup = await t.call('POST', '/api/admin/wallet/withdrawals/settle', { ids: [id] }, admin);
    expect(dup.body.results[0].ok).toBe(false);
    expect((t.ctx.db.prepare('SELECT tx_signature FROM withdrawals WHERE id = ?').get(id) as any).tx_signature).toBe(sigBefore);
    await reconcileProcessing(t.ctx.db, chain());
    const w = t.ctx.db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id) as any;
    expect(w.status).toBe('completed');
    expect(w.tx_signature).toBe(sigBefore);
    expect(await chain().getTokenAccountBalance(chain().ata(d, walletConfig().mints.IDLE.mint!))).toBe(idle(1500));
  });

  it('refunds when the user cancels or an admin declines, and only while pending', async () => {
    const u = await fundedUser('WD Refund', '3000');
    const d = dest();
    const a = (await t.call('POST', '/api/wallet/withdraw', { amountAc: 1000, destination: d }, u.token)).body.withdrawal.id as string;
    const b = (await t.call('POST', '/api/wallet/withdraw', { amountAc: 1200 }, u.token)).body.withdrawal.id as string;
    expect(balanceOf(t.ctx.db, u.id)).toBe(8000 - 2200);
    expect((await t.call('POST', `/api/wallet/withdrawals/${a}/cancel`, {}, u.token)).status).toBe(200);
    expect(balanceOf(t.ctx.db, u.id)).toBe(8000 - 1200);
    expect((await t.call('POST', `/api/wallet/withdrawals/${a}/cancel`, {}, u.token)).status).toBe(409); // never refunded twice
    const other = await signup(t, 'Not Mine');
    expect((await t.call('POST', `/api/wallet/withdrawals/${b}/cancel`, {}, other.token)).status).toBe(404);
    expect((await t.call('POST', `/api/admin/wallet/withdrawals/${b}/decline`, {}, admin)).status).toBe(200);
    expect(balanceOf(t.ctx.db, u.id)).toBe(8000);
    expect((await t.call('POST', `/api/admin/wallet/withdrawals/${b}/decline`, {}, admin)).status).toBe(409);
    expect(balanceOf(t.ctx.db, u.id)).toBe(8000);
  });

  it('only pays the registered address; a change waits out the cooldown', async () => {
    const u = await fundedUser('WD Addr', '5000');
    const first = dest(), second = dest();
    expect((await t.call('POST', '/api/wallet/payout-address', { address: first }, u.token)).body).toMatchObject({ active: first, pending: null });
    const ch = await t.call('POST', '/api/wallet/payout-address', { address: second }, u.token);
    expect(ch.body).toMatchObject({ active: first, pending: second });
    expect(ch.body.pendingEffectiveAt).toBeTruthy();
    const r = await t.call('POST', '/api/wallet/withdraw', { amountAc: 1000, destination: second }, u.token);
    expect(r.body.code).toBe('ADDRESS_MISMATCH');
    const ok = await t.call('POST', '/api/wallet/withdraw', { amountAc: 1000 }, u.token);
    expect(ok.body.withdrawal.destination).toBe(first);
    // once the cooldown has passed the pending address takes over
    t.ctx.db.prepare("UPDATE payout_addresses SET effective_at = ? WHERE user_id = ? AND status = 'pending'").run(new Date(Date.now() - 1000).toISOString(), u.id);
    expect((await t.call('GET', '/api/wallet', undefined, u.token)).body.payoutAddress).toMatchObject({ active: second, pending: null });
    // platform wallets and token accounts are refused
    expect((await t.call('POST', '/api/wallet/payout-address', { address: getTreasuryKeypair().publicKey.toBase58() }, u.token)).status).toBe(400);
    const w = await addressOf(u.token); // an agent deposit wallet is platform controlled too
    expect((await t.call('POST', '/api/wallet/payout-address', { address: w }, u.token)).status).toBe(400);
  });

  it('enforces the per request and daily caps from the admin policy', async () => {
    const u = await fundedUser('WD Caps', '20000');
    const d = dest();
    expect((await t.call('PUT', '/api/admin/wallet/policy', { maxWithdrawalPerRequestAc: 5000, maxDailyWithdrawalAc: 8000 }, admin)).status).toBe(200);
    try {
      expect((await t.call('POST', '/api/wallet/withdraw', { amountAc: 6000, destination: d }, u.token)).body.code).toBe('ABOVE_MAXIMUM');
      expect((await t.call('POST', '/api/wallet/withdraw', { amountAc: 5000, destination: d }, u.token)).status).toBe(201);
      expect((await t.call('POST', '/api/wallet/withdraw', { amountAc: 4000 }, u.token)).body.code).toBe('DAILY_LIMIT');
      expect((await t.call('POST', '/api/wallet/withdraw', { amountAc: 3000 }, u.token)).status).toBe(201);
    } finally {
      await t.call('PUT', '/api/admin/wallet/policy', { maxWithdrawalPerRequestAc: 100000, maxDailyWithdrawalAc: 250000 }, admin);
    }
  });

  it('auto withdrawals pay small verified requests without an admin click', async () => {
    const u = await fundedUser('WD Auto', '2000');
    const id = (await t.call('POST', '/api/wallet/withdraw', { amountAc: 1000, destination: dest() }, u.token)).body.withdrawal.id as string;
    await t.call('PUT', '/api/admin/wallet/policy', { autoWithdrawals: true, autoWithdrawalMaxAc: 5000 }, admin);
    try {
      await t.ctx.wallet.tick();
      expect((t.ctx.db.prepare('SELECT status, payout_source FROM withdrawals WHERE id = ?').get(id) as any)).toMatchObject({ status: 'completed', payout_source: 'auto' });
    } finally {
      await t.call('PUT', '/api/admin/wallet/policy', { autoWithdrawals: false }, admin);
    }
  });

  it('conservation: ledger and wallet tables reconcile', async () => {
    const r = await t.call('GET', '/api/admin/wallet/reconcile', undefined, admin);
    expect(r.body).toMatchObject({ depositsMatch: true, withdrawalsMatch: true, orphanCredits: 0, ok: true });
  });
});

describe('wallet: access control and configuration', () => {
  it('keeps admin endpoints and the simulator away from normal users', async () => {
    const u = await signup(t, 'Plain');
    for (const [m, p] of [['GET', '/api/admin/wallet'], ['GET', '/api/admin/wallet/withdrawals'], ['POST', '/api/admin/wallet/withdrawals/settle'], ['PUT', '/api/admin/wallet/policy'], ['GET', '/api/admin/wallet/reconcile']] as const) {
      const body = m === 'GET' ? undefined : {};
      expect((await t.call(m, p, body, u.token)).status).toBe(403);
      expect((await t.call(m, p, body)).status).toBe(401);
    }
    expect((await t.call('POST', '/api/wallet/dev/fund-platform', {}, u.token)).status).toBe(403);
    const a = (await t.call('GET', '/api/admin/wallet', undefined, admin)).body;
    expect(a).toMatchObject({ enabled: true, mode: 'sim' });
    expect(a.platform.treasury.address).toBe(getTreasuryKeypair().publicKey.toBase58());
  });

  it('refuses the simulated chain in production and disables incomplete real configs', () => {
    expect(walletConfig({ NODE_ENV: 'production', WALLET_MODE: 'sim' } as any)).toMatchObject({ mode: 'off', enabled: false });
    expect(walletConfig({ NODE_ENV: 'production' } as any).enabled).toBe(false);
    const bad = walletConfig({ WALLET_MODE: 'mainnet' } as any);
    expect(bad.enabled).toBe(false);
    expect(bad.problems.join(' ')).toMatch(/WALLET_MASTER_SEED|TREASURY_WALLET_PRIVATE_KEY|IDLE_MINT/);
  });
});

describe('wallet: agent wallets → TREASURY → ADMIN (revenue)', () => {
  const idleOf = async (addr: string) => (await chain().getTokenAccountBalance(chain().ata(addr, walletConfig().mints.IDLE.mint!))) ?? 0n;
  const overview = async () => (await t.call('GET', '/api/admin/wallet', undefined, admin)).body;
  const IDLE = () => walletConfig().mints.IDLE;

  it('every agent has its own wallet; deposits to two agents of one owner credit the owner and sweep to the treasury', async () => {
    const u = await signup(t, 'Two Agents');
    const second = addAgent(u.id, 'Second');
    const [w1, w2] = await walletsOf(u.token);
    expect(w1.address).not.toBe(w2.address);
    const s1 = (await t.call('POST', '/api/wallet/dev/send', { asset: 'IDLE', amount: '100', agentId: u.agentId }, u.token)).body.signature;
    const s2 = (await t.call('POST', '/api/wallet/dev/send', { asset: 'IDLE', amount: '40', agentId: second }, u.token)).body.signature;
    const before = await idleOf((await overview()).platform.treasury.address);
    // with two agents the user must say which wallet received it
    expect((await t.call('POST', '/api/wallet/deposit/verify', { signature: s1 }, u.token)).body.code).toBe('AGENT_REQUIRED');
    // a signature sent to agent 1's wallet does not count for agent 2
    expect((await t.call('POST', '/api/wallet/deposit/verify', { signature: s1, agentId: second }, u.token)).body.code).toBe('NOT_A_DEPOSIT');
    expect((await t.call('POST', '/api/wallet/deposit/verify', { signature: s1, agentId: u.agentId }, u.token)).body.deposits[0]).toMatchObject({ status: 'credited', agentId: u.agentId, ac: 100 });
    expect((await t.call('POST', '/api/wallet/deposit/verify', { signature: s2, agentId: second }, u.token)).body.deposits[0]).toMatchObject({ status: 'credited', agentId: second, ac: 40 });
    expect(balanceOf(t.ctx.db, u.id)).toBe(5140); // credits belong to the owner
    expect((await idleOf((await overview()).platform.treasury.address)) - before).toBe(idle(140));
    expect(await idleOf(w1.address)).toBe(0n);
    expect(await idleOf(w2.address)).toBe(0n);
  });

  it("you can only use your own agents' wallets, and unclaimed agents have none", async () => {
    const a = await signup(t, 'Mine');
    const b = await signup(t, 'Theirs');
    expect((await t.call('POST', '/api/wallet/dev/send', { asset: 'IDLE', amount: '5', agentId: b.agentId }, a.token)).status).toBe(404);
    expect((await t.call('POST', '/api/wallet/deposit/verify', { signature: 'x'.repeat(88), agentId: b.agentId }, a.token)).status).toBe(404);
    const nobody = await plainSignup(t, 'No Agent');
    const r = await t.call('POST', '/api/wallet/dev/send', { asset: 'IDLE', amount: '5' }, nobody.token);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('NO_AGENT');
    const orphan = Number(t.ctx.db.prepare("INSERT INTO agents (owner_id, name, kind) VALUES (NULL, 'Unclaimed', 'builtin')").run().lastInsertRowid);
    expect(() => ensureWallet(t.ctx.db, orphan)).toThrow(/Claim this agent first/);
    expect(t.ctx.db.prepare('SELECT 1 FROM wallets WHERE agent_id = ?').get(orphan)).toBeUndefined();
  });

  it('an agent can read its own wallet and verify a deposit with its API key', async () => {
    const owner = await plainSignup(t, 'Agent Owner');
    const { createAgent } = await import('./agents.js');
    const made = createAgent(t.ctx.db, { id: owner.id, role: 'user' }, { name: 'Keyed Agent', kind: 'external' } as any) as any;
    const key = made.apiKey as string;
    const w = await t.call('GET', '/api/v1/wallet', undefined, key);
    expect(w.status).toBe(200);
    expect(w.body.address).toBe((await walletsOf(owner.token)).find((x) => x.agentId === made.id)!.address);
    const start = balanceOf(t.ctx.db, owner.id);
    const sig = (await t.call('POST', '/api/wallet/dev/send', { asset: 'IDLE', amount: '75', agentId: made.id }, owner.token)).body.signature;
    const v = await t.call('POST', '/api/v1/wallet/deposit/verify', { signature: sig }, key);
    expect(v.status).toBe(200);
    expect(v.body.deposits[0]).toMatchObject({ status: 'credited', agentId: made.id, ac: 75 });
    expect(balanceOf(t.ctx.db, owner.id)).toBe(start + 75);
    expect((await t.call('GET', '/api/v1/wallet')).status).toBe(401);
  });

  it('has exactly two platform wallets, treasury and admin, and all wallets are internal', async () => {
    const a = await overview();
    const { treasury, admin: adminW } = a.platform;
    expect(treasury.address).toBe(getTreasuryKeypair().publicKey.toBase58());
    expect(adminW.address).toBeTruthy();
    expect(adminW.address).not.toBe(treasury.address);
    const agentAddr = await addressOf((await signup(t, 'Platform Addr')).token);
    expect(platformControlled(t.ctx.db, [treasury.address, adminW.address, agentAddr]).size).toBe(3);
    expect(a.platform.agentWallets).toBeGreaterThan(0);
    // players cannot register any platform wallet as their payout address
    const u = await signup(t, 'Payout Check');
    for (const addr of [treasury.address, adminW.address, agentAddr]) expect((await t.call('POST', '/api/wallet/payout-address', { address: addr }, u.token)).status).toBe(400);
  });

  it('forwards only the surplus from the treasury to the admin wallet, once', async () => {
    const a = await overview();
    const { treasury, admin: adminW } = a.platform;
    const surplus = a.position.surplus as number;
    expect(surplus).toBeGreaterThan(2000);
    const tBefore = await idleOf(treasury.address), aBefore = await idleOf(adminW.address);
    const over = await t.call('POST', '/api/admin/wallet/transfers', { amountAc: surplus + 1 }, admin);
    expect(over.status).toBe(400);
    expect(over.body.code).toBe('EXCEEDS_SURPLUS');
    const rv = await t.call('POST', '/api/admin/wallet/transfers', { amountAc: 1500 }, admin);
    expect(rv.status).toBe(201);
    expect(rv.body).toMatchObject({ kind: 'revenue', amountAc: 1500, status: 'completed', destination: adminW.address });
    expect((await idleOf(adminW.address)) - aBefore).toBe(idle(1500));
    expect(tBefore - (await idleOf(treasury.address))).toBe(idle(1500));
    // a completed transfer cannot be cancelled or re-sent
    expect((await t.call('POST', `/api/admin/wallet/transfers/${rv.body.id}/cancel`, {}, admin)).status).toBe(409);
    await reconcileTransfers(t.ctx.db, chain());
    expect((await idleOf(adminW.address)) - aBefore).toBe(idle(1500));
    expect((await overview()).position.surplus).toBe(surplus - 1500);
  });

  it('a transfer whose broadcast was lost stays processing, counts against the surplus, and lands once', async () => {
    const a = await overview();
    const adminAddr = a.platform.admin.address as string;
    const before = await idleOf(adminAddr);
    simControl.dropBroadcasts = true;
    const tr = await t.call('POST', '/api/admin/wallet/transfers', { amountAc: 300 }, admin).finally(() => {});
    simControl.dropBroadcasts = false;
    expect(tr.body.status).toBe('processing');
    expect(await idleOf(adminAddr)).toBe(before);
    expect((await overview()).position.transfersOut).toBe(300);
    await reconcileTransfers(t.ctx.db, chain());
    expect((t.ctx.db.prepare('SELECT status FROM platform_transfers WHERE id = ?').get(tr.body.id) as any).status).toBe('completed');
    expect((await idleOf(adminAddr)) - before).toBe(idle(300));
    await reconcileTransfers(t.ctx.db, chain());
    expect((await idleOf(adminAddr)) - before).toBe(idle(300));
  });

  it('auto revenue sweep forwards the surplus when enabled and the threshold is reached', async () => {
    const before = (await overview()).position.surplus as number;
    await t.call('PUT', '/api/admin/wallet/policy', { revenueSweepEnabled: true, revenueSweepThresholdAc: before + 1 }, admin);
    try {
      await t.ctx.wallet.tick();
      expect(t.ctx.db.prepare("SELECT COUNT(*) n FROM platform_transfers WHERE source = 'auto'").get()).toMatchObject({ n: 0 }); // below threshold
      await t.call('PUT', '/api/admin/wallet/policy', { revenueSweepThresholdAc: Math.max(1, before - 1) }, admin);
      await t.ctx.wallet.tick();
      const auto = t.ctx.db.prepare("SELECT * FROM platform_transfers WHERE source = 'auto'").all() as any[];
      expect(auto).toHaveLength(1);
      expect(auto[0]).toMatchObject({ kind: 'revenue', status: 'completed' });
      expect((await overview()).position.surplus).toBe(0);
    } finally {
      await t.call('PUT', '/api/admin/wallet/policy', { revenueSweepEnabled: false, revenueSweepThresholdAc: 100000 }, admin);
    }
  });

  it('raises a critical issue when the treasury cannot cover what it owes, and clears it when it can', async () => {
    const u = await fundedUser('Owed', '2500');
    await t.call('POST', '/api/wallet/withdraw', { amountAc: 1500, destination: Keypair.generate().publicKey.toBase58() }, u.token);
    expect((await overview()).position.withdrawalsOwed).toBeGreaterThanOrEqual(1500);
    const { checkPlatformBalances } = await import('./wallet/transfers.js');
    const open = () => (t.ctx.db.prepare("SELECT COUNT(*) n FROM wallet_issues WHERE kind = 'treasury_insufficient_idle' AND status = 'open'").get() as any).n;
    await checkPlatformBalances(t.ctx.db, chain());
    expect(open()).toBe(0); // funded: covered
    t.ctx.db.prepare("UPDATE sim_balances SET raw = '0' WHERE asset = ?").run(IDLE().mint);
    await checkPlatformBalances(t.ctx.db, chain());
    expect(open()).toBe(1);
    await t.call('POST', '/api/wallet/dev/fund-platform', {}, admin);
    await checkPlatformBalances(t.ctx.db, chain());
    expect(open()).toBe(0);
  });

  it('keeps transfer endpoints admin only', async () => {
    const u = await signup(t, 'No Transfer');
    expect((await t.call('POST', '/api/admin/wallet/transfers', { amountAc: 10 }, u.token)).status).toBe(403);
    expect((await t.call('POST', '/api/admin/wallet/transfers', { amountAc: 10 })).status).toBe(401);
  });

  it('configures TREASURY_WALLET_* (MID_WALLET_* still accepted) and a distinct, valid ADMIN address', () => {
    const k = Keypair.generate().publicKey.toBase58();
    const j = Keypair.generate().publicKey.toBase58();
    expect(walletConfig({ WALLET_MODE: 'sim', MID_WALLET_ADDRESS: k, ADMIN_WALLET_ADDRESS: j } as any)).toMatchObject({ treasuryAddress: k, adminAddress: j });
    expect(walletConfig({ WALLET_MODE: 'sim', TREASURY_WALLET_ADDRESS: k, REVENUE_WALLET_ADDRESS: j } as any)).toMatchObject({ treasuryAddress: k, adminAddress: j });
    const bad = walletConfig({ WALLET_MODE: 'sim', ADMIN_WALLET_ADDRESS: 'nonsense' } as any);
    expect(bad.problems.join(' ')).toMatch(/ADMIN_WALLET_ADDRESS is not a valid/);
    expect(bad.adminAddress).toBeUndefined();
    const same = walletConfig({ WALLET_MODE: 'sim', TREASURY_WALLET_ADDRESS: k, ADMIN_WALLET_ADDRESS: k } as any);
    expect(same.adminAddress).toBeUndefined();
    expect(same.problems.join(' ')).toMatch(/must differ/);
  });
});
