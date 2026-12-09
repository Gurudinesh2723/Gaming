/**
 * MidEarth core program integration (programs/midearth_core_reference, the MIDEARTH reference program), against the simulated chain:
 *  - instruction bytes identical to the reference backend encoders and the program IDL;
 *  - entry fee / prize proofs through transfer_settlement with the agent wallet in the transaction;
 *  - the platform fee as a REAL treasury -> admin transfer per match, paid once (never again by the batched revenue settlement);
 *  - withdrawal decisions recorded with admin_approve_withdrawal / admin_reject_withdrawal, the approval landing before the payout;
 *  - the outbox table migration keeps old rows; proofs on an agent wallet never become deposits.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Keypair } from '@solana/web3.js';
import { createRequire } from 'node:module';
import { login, mkAdmin, signup as plainSignup, startTestApp, type TestApp } from '../testkit.js';
import { getChain } from '../wallet/chain.js';
import { simControl, SimChain } from '../wallet/sim.js';
import { walletConfig } from '../wallet/config.js';
import { treasuryAddress } from '../wallet/keys.js';
import {
  DEFAULT_MIDEARTH_PROGRAM_ID, batchTransferSettlementCall, decodeCall, discriminator, encodeApproveWithdrawal, encodeBatchTransferSettlement,
  encodeRejectWithdrawal, encodeTransferSettlement, midearthProgramId, programAmount, settlementNonce, transferSettlementCall,
} from '../wallet/midearthCore.js';
import { ensureMemoSchema, memoSchema } from './memo/schema.js';
import { enqueueMemo, memoClock, memoRow, reconcileMemos, runMemoCycle } from './memo/outbox.js';
import { settleRevenue } from './revenue.js';
import { platformPosition } from '../wallet/transfers.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

// ------------------------------------------------------------------ reference fixtures
// Produced by running the reference functions make_midearth_transfer_instruction / make_midearth_batch_transfer_instruction
// (MIDEARTH backend/app/modules/wallet/solana_client.py) verbatim on these inputs.
const PROG = '3Y7souYVc9SKccWu1vucraYPnXahYJdJHqP99SdxA3cv';
const T = '3LrcYW1En2AQFcVXTspP6zEmX9LkbfdE4s4EZ693Jden';
const A1 = 'B7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAs';
const A2 = 'C7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAs';
const MINT = 'So11111111111111111111111111111111111111112';
const REF_SINGLE = 'b27e23f682181af2965ce77392e06d329df671a76fe34132939719c01613ab0dce8edf593520bc0822cd81b13ca0439b8f254cc5d24ec3f774183cc914aa2788da44cef7ef987fa700743ba40b000000069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f00000000001080000006d617463683a343209000000454e5452595f46454579df0d8648700000';
const REF_BATCH = '3f3904111057f3ad0200000022cd81b13ca0439b8f254cc5d24ec3f774183cc914aa2788da44cef7ef987fa7965ce77392e06d329df671a76fe34132939719c01613ab0dce8edf593520bc080078a69820000000069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f000000000010c0000005052495a455f5041594f5554070000000000000022cd81b13ca0439b8f254cc5d24ec3f774183cc914aa2788da44cef7ef987fa7a538974dfaaaa44b2ae8f40ac70244ec04ff93a4c2dd702279f607593520bc080100000000000000069b8857feab8184fb687f634618c035dac439dc1aeb3b5598a0f000000000010c0000005052495a455f5041594f5554ffffffffffffff7f0c000000746f75726e616d656e743a39';

describe('midearth_core encoding (reference parity)', () => {
  it('transfer_settlement bytes and accounts equal the reference encoder', () => {
    const t = { from: A1, to: T, amountRaw: 50_000_000_000n, mint: MINT, settlementType: 'ENTRY_FEE' as const, nonce: 123456789012345n, poolId: 'match:42' };
    expect(encodeTransferSettlement(t).toString('hex')).toBe(REF_SINGLE);
    expect(transferSettlementCall(PROG, T, t).readonly).toEqual([A1]); // reference accounts: [authority, beneficiary]
    expect(decodeCall(Buffer.from(REF_SINGLE, 'hex'))).toEqual({ ix: 'transfer_settlement', poolId: 'match:42', transfers: [{ from: A1, to: T, amountRaw: 50_000_000_000n, mint: MINT, settlementType: 'ENTRY_FEE', nonce: 123456789012345n }] });
  });
  it('batch_transfer_settlement bytes and accounts equal the reference encoder', () => {
    const transfers = [
      { from: T, to: A1, amountRaw: 140_000_000_000n, mint: MINT, settlementType: 'PRIZE_PAYOUT' as const, nonce: 7n },
      { from: T, to: A2, amountRaw: 1n, mint: MINT, settlementType: 'PRIZE_PAYOUT' as const, nonce: (1n << 63n) - 1n },
    ];
    expect(encodeBatchTransferSettlement(transfers, 'tournament:9').toString('hex')).toBe(REF_BATCH);
    expect(batchTransferSettlementCall(PROG, T, transfers, 'tournament:9').readonly).toEqual([A1, A2]);
    expect((decodeCall(Buffer.from(REF_BATCH, 'hex')) as any).transfers).toEqual(transfers);
  });
  it('withdrawal instructions follow the program IDL (discriminator, requester, amount u64, string)', () => {
    // Discriminators from the compiled program IDL (solana/target/idl/midearth_core.json).
    expect(discriminator('transfer_settlement').toString('hex')).toBe('b27e23f682181af2');
    expect(discriminator('batch_transfer_settlement').toString('hex')).toBe('3f3904111057f3ad');
    expect(discriminator('admin_approve_withdrawal').toString('hex')).toBe('39b175ec814915cf');
    expect(discriminator('admin_reject_withdrawal').toString('hex')).toBe('708f332f0a3a23ea');
    const ap = encodeApproveWithdrawal({ requester: A1, amountRaw: 1000n, ticketId: 'w-1' });
    expect(ap.length).toBe(8 + 32 + 8 + 4 + 3);
    expect(decodeCall(ap)).toEqual({ ix: 'admin_approve_withdrawal', requester: A1, amountRaw: 1000n, ticketId: 'w-1' });
    expect(decodeCall(encodeRejectWithdrawal({ requester: A2, amountRaw: 5n, reason: 'rejected by admin' }))).toEqual({ ix: 'admin_reject_withdrawal', requester: A2, amountRaw: 5n, reason: 'rejected by admin' });
  });
  it('validates like the program: positive amounts, pool id 1..64, batch 1..16; nonce is the settlement id mod 2^63', () => {
    const base = { from: A1, to: T, amountRaw: 1n, mint: MINT, settlementType: 'ENTRY_FEE' as const, nonce: 1n };
    expect(() => encodeTransferSettlement({ ...base, amountRaw: 0n, poolId: 'p' })).toThrow();
    expect(() => encodeTransferSettlement({ ...base, poolId: '' })).toThrow();
    expect(() => encodeTransferSettlement({ ...base, poolId: 'x'.repeat(65) })).toThrow();
    expect(() => encodeBatchTransferSettlement([], 'p')).toThrow();
    expect(() => encodeBatchTransferSettlement(Array(17).fill(base), 'p')).toThrow();
    expect(settlementNonce('ffffffffffffffffffffffffffffffff')).toBe(((1n << 128n) - 1n) % (1n << 63n));
    expect(decodeCall(Buffer.from('00'.repeat(16), 'hex'))).toBeNull();
  });
  it('proof amounts use the program 9 decimal units (it prints amount / 1e9 as IDLE), whatever the mint decimals', () => {
    expect(programAmount(50)).toBe(50_000_000_000n);
    expect(programAmount(1)).toBe(1_000_000_000n);
  });
  it('program id: reference default, overridable, "off" falls back to the Memo program, malformed ids are refused', () => {
    expect(midearthProgramId({})).toBe(DEFAULT_MIDEARTH_PROGRAM_ID);
    expect(midearthProgramId({ MIDEARTH_PROGRAM_ID: A1 })).toBe(A1);
    expect(midearthProgramId({ MIDEARTH_PROGRAM_ID: 'off' })).toBeNull();
    expect(() => midearthProgramId({ MIDEARTH_PROGRAM_ID: 'not a key' })).toThrow();
  });
});

// ------------------------------------------------------------------ flows on the simulated chain
let t: TestApp;
let admin: string;
const db = () => t.ctx.db;
const chain = () => getChain(db()) as SimChain;
const dec = () => BigInt(walletConfig().mints.IDLE.decimals);
const idle = (n: number) => BigInt(n) * 10n ** dec();
const fundTreasury = (whole: number) =>
  chain().externalSend({ from: Keypair.generate().publicKey.toBase58(), to: treasuryAddress(), mint: walletConfig().mints.IDLE.mint!, decimals: Number(dec()), amount: idle(whole) });
const adminIdle = async () => (await chain().getTokenAccountBalance(chain().ata(walletConfig().adminAddress!, walletConfig().mints.IDLE.mint!))) ?? 0n;
let poolSeq = 900_000;
/** A settled pool's commission allocation, as finance/pool.ts writes it. */
const allocation = (amount: number) => {
  const matchId = ++poolSeq;
  db().prepare('INSERT INTO commission_allocations (pool_ref, match_id, game, amount, commission_bps, gross_pot) VALUES (?, ?, ?, ?, 3000, ?)').run(`match:${matchId}`, matchId, 'smash', amount, Math.round(amount / 0.3));
  return matchId;
};
const feeRow = (matchId: number, amount: number) => enqueueMemo(db(), { kind: 'platform_fee', sourceType: 'match', sourceId: matchId, wallet: treasuryAddress(), amount }).eventId;
const allocRow = (matchId: number) => db().prepare('SELECT * FROM commission_allocations WHERE pool_ref = ?').get(`match:${matchId}`) as any;

beforeAll(async () => {
  t = await startTestApp();
  mkAdmin(t, 'me@t.local');
  admin = await login(t, 'me@t.local');
  ensureMemoSchema(db());
});
afterAll(() => t.close());
beforeEach(() => {
  simControl.dropBroadcasts = false;
  simControl.rejectBroadcasts = null;
  memoClock.skewSec = 0;
  db().exec('DELETE FROM onchain_memo_events');
});

describe('platform fee: a real treasury -> admin transfer per match', () => {
  it('moves exactly the commission once, marks the pool settled, and the batched settlement never pays it again', async () => {
    const m = allocation(30);
    const id = feeRow(m, 30);
    fundTreasury(30);
    const before = await adminIdle();
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    const r = memoRow(db(), id)!;
    expect(r.status).toBe('completed');
    expect(await adminIdle()).toBe(before + idle(30));
    const tx = await chain().getFinalizedTransaction(r.funding_signature!);
    expect(tx!.postTokenBalances.some((b) => b.owner === walletConfig().adminAddress)).toBe(true);
    const a = allocRow(m);
    expect(a.settlement_id).not.toBeNull();
    expect(db().prepare('SELECT * FROM revenue_settlements WHERE id = ?').get(a.settlement_id)).toMatchObject({ amount: 30, status: 'completed', transfer_id: r.funding_signature, idem_key: `fee:match:${m}` });
    // Replays: the cycle and the batched settlement find nothing more to pay for this pool.
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    const res: any = await settleRevenue(db(), chain()).catch((e) => ({ error: e.code }));
    expect(res.settlementId ? db().prepare('SELECT COUNT(*) n FROM commission_allocations WHERE settlement_id = ? AND pool_ref = ?').get(res.settlementId, `match:${m}`) : { n: 0 }).toMatchObject({ n: 0 });
    expect(await adminIdle()).toBe(before + idle(30) + (res.settled ? idle(res.settled) : 0n));
    expect((await reconcileMemos(db(), chain())).mismatched).toEqual([]);
  });

  it('while a pool has an open fee transfer the batched settlement skips it, and the open fee counts as owed in the treasury position', async () => {
    const m = allocation(45);
    feeRow(m, 45);
    const pos = await platformPosition(db(), chain());
    expect(pos.transfersOut).toBeGreaterThanOrEqual(45);
    fundTreasury(5_000_000);
    const res: any = await settleRevenue(db(), chain());
    if (res.settlementId) expect(db().prepare('SELECT COUNT(*) n FROM commission_allocations WHERE settlement_id = ? AND pool_ref = ?').get(res.settlementId, `match:${m}`)).toMatchObject({ n: 0 });
    expect(allocRow(m).settlement_id).toBeNull();
  });

  it('a pool already settled by the batched settlement is completed without sending anything', async () => {
    const m = allocation(12);
    db().prepare("INSERT INTO revenue_settlements (idem_key, amount, status) VALUES (?, 12, 'completed')").run(`manual:${m}`);
    const sid = Number((db().prepare('SELECT last_insert_rowid() id').get() as any).id);
    db().prepare('UPDATE commission_allocations SET settlement_id = ? WHERE pool_ref = ?').run(sid, `match:${m}`);
    const id = feeRow(m, 12);
    const before = await adminIdle();
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    expect(memoRow(db(), id)).toMatchObject({ status: 'completed', funding_signature: null, last_error: 'commission already settled by a revenue settlement' });
    expect(await adminIdle()).toBe(before);
  });

  it('an empty treasury makes the fee wait (no attempt used, nothing signed) until IDLE arrives', async () => {
    const m = allocation(7);
    const id = feeRow(m, 7);
    const held = (await chain().platformBalances(walletConfig().mints.IDLE.mint!)).idle;
    // Drain the treasury view for this check by asking for more than it holds.
    db().prepare('UPDATE onchain_memo_events SET amount = ? WHERE event_id = ?').run(Number(held / 10n ** dec()) + 1_000_000, id);
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    const r = memoRow(db(), id)!;
    expect(r).toMatchObject({ status: 'pending', attempt_count: 0, funding_signature: null });
    expect(r.last_error).toMatch(/treasury does not hold enough IDLE/);
  });
});

describe('withdrawal decisions on chain (admin_approve_withdrawal / admin_reject_withdrawal)', () => {
  async function fundedUser(name: string, amount: string) {
    const u = await plainSignup(t, name);
    db().prepare("INSERT INTO agents (owner_id, name, kind) VALUES (?, ?, 'builtin')").run(u.id, `${name} Agent`);
    const s = await t.call('POST', '/api/wallet/dev/send', { asset: 'IDLE', amount }, u.token);
    const v = await t.call('POST', '/api/wallet/deposit/verify', { signature: s.body.signature }, u.token);
    expect(v.body.deposits[0].status).toBe('credited');
    return u;
  }

  it('the approval is recorded on chain before the payout lands, and names the ticket, the payout wallet and the amount', async () => {
    expect((await t.call('POST', '/api/wallet/dev/fund-platform', {}, admin)).status).toBe(200);
    const u = await fundedUser('MidEarth WD', '3000');
    const dest = Keypair.generate().publicKey.toBase58();
    const w = (await t.call('POST', '/api/wallet/withdraw', { amountAc: 1500, destination: dest }, u.token)).body.withdrawal;
    const s = await t.call('POST', '/api/admin/wallet/withdrawals/settle', { ids: [w.id] }, admin);
    expect(s.body.results[0]).toMatchObject({ ok: true, status: 'completed' });
    const ap = memoRow(db(), `withdrawal_approved:withdrawal:${w.id}:-`)!;
    expect(ap.status).toBe('completed');
    const tx = await chain().getFinalizedTransaction(ap.funding_signature!);
    expect(tx!.programCalls![0].programId).toBe(DEFAULT_MIDEARTH_PROGRAM_ID);
    expect(tx!.programCalls![0].accounts).toEqual([treasuryAddress()]); // program accounts: the authority only (IDL)
    expect(tx!.accountKeys).toContain(dest); // still indexed on the requester's page (compute budget read only account)
    expect(decodeCall(Buffer.from(tx!.programCalls![0].data, 'base64'))).toEqual({ ix: 'admin_approve_withdrawal', requester: dest, amountRaw: idle(1500), ticketId: w.id });
    // Order on chain: approval first, then the payout.
    // position in insertion order (works on SQLite and PostgreSQL alike)
    const order = (sig: string) => (db().prepare('SELECT signature FROM sim_txs ORDER BY rowid').all() as any[]).findIndex((r) => r.signature === sig);
    const payoutSig = (db().prepare('SELECT tx_signature s FROM withdrawals WHERE id = ?').get(w.id) as any).s;
    expect(order(ap.funding_signature!)).toBeLessThan(order(payoutSig));
    expect((await reconcileMemos(db(), chain())).mismatched).toEqual([]);
  });

  it('an admin rejection is recorded on chain; a user cancelling records nothing', async () => {
    const u = await fundedUser('MidEarth WR', '3000');
    const dest = Keypair.generate().publicKey.toBase58();
    const a = (await t.call('POST', '/api/wallet/withdraw', { amountAc: 1000, destination: dest }, u.token)).body.withdrawal;
    const b = (await t.call('POST', '/api/wallet/withdraw', { amountAc: 1100 }, u.token)).body.withdrawal;
    expect((await t.call('POST', `/api/admin/wallet/withdrawals/${a.id}/reject`, { reason: 'private note about the user' }, admin)).status).toBe(200);
    expect((await t.call('POST', `/api/wallet/withdrawals/${b.id}/cancel`, {}, u.token)).status).toBe(200);
    expect(memoRow(db(), `withdrawal_rejected:withdrawal:${b.id}:-`)).toBeUndefined();
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    const rj = memoRow(db(), `withdrawal_rejected:withdrawal:${a.id}:-`)!;
    expect(rj.status).toBe('completed');
    const tx = await chain().getFinalizedTransaction(rj.funding_signature!);
    // The admin's free text reason never goes on chain: a fixed reason does.
    expect(decodeCall(Buffer.from(tx!.programCalls![0].data, 'base64'))).toEqual({ ix: 'admin_reject_withdrawal', requester: dest, amountRaw: idle(1000), reason: 'rejected by admin' });
  });
});

describe('admin on chain view', () => {
  it('lists every record with filters, totals over the whole table, the program and the platform accounts', async () => {
    const m = allocation(30);
    feeRow(m, 30);
    fundTreasury(30);
    const e = enqueueMemo(db(), { kind: 'entry_fee', sourceType: 'match', sourceId: m, agentId: 1, wallet: A1, amount: 50 }).eventId;
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    expect(memoRow(db(), e)!.status).toBe('completed');
    const all = await t.call('GET', '/api/admin/finance/memos?limit=50', undefined, admin);
    expect(all.status).toBe(200);
    expect(all.body).toMatchObject({ programId: DEFAULT_MIDEARTH_PROGRAM_ID, treasury: treasuryAddress(), revenueWallet: walletConfig().adminAddress, cluster: 'sim' });
    expect(all.body.totals.platform_fee).toMatchObject({ completed: 1, completedAmount: 30 });
    expect(all.body.totals.entry_fee).toMatchObject({ completed: 1, completedAmount: 50 });
    const fees = await t.call('GET', '/api/admin/finance/memos?kind=platform_fee', undefined, admin);
    expect(fees.body.items.map((x: any) => x.kind)).toEqual(['platform_fee']);
    expect(fees.body.items[0]).toMatchObject({ amount: 30, status: 'completed', source_id: String(m) });
    const byMatch = await t.call('GET', `/api/admin/finance/memos?q=${m}`, undefined, admin);
    expect(byMatch.body.items.map((x: any) => x.kind).sort()).toEqual(['entry_fee', 'platform_fee']);
    expect((await t.call('GET', '/api/admin/finance/memos?status=failed', undefined, admin)).body.items).toEqual([]);
    const u = await plainSignup(t, 'Not An Admin');
    expect((await t.call('GET', '/api/admin/finance/memos', undefined, u.token)).status).toBe(403);
  });
});

describe('outbox table and deposits', () => {
  it('migrates a table created with the old kinds, keeping every row', () => {
    const d = new DatabaseSync(':memory:');
    d.exec(`CREATE TABLE onchain_memo_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL UNIQUE, settlement_id TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('entry_fee','winner_payout','platform_fee')), source_type TEXT NOT NULL, source_id TEXT NOT NULL, agent_id INTEGER,
      wallet TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), payload TEXT NOT NULL, unit_payload TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','funding','completed','failed')), funding_signature TEXT, pending_signature TEXT,
      pending_tx_b64 TEXT, pending_last_valid_block_height INTEGER, attempt_count INTEGER NOT NULL DEFAULT 0, last_error TEXT, next_attempt_at INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), completed_at TEXT)`);
    d.prepare("INSERT INTO onchain_memo_events (event_id, settlement_id, kind, source_type, source_id, wallet, amount, payload, status) VALUES ('e1','s1','entry_fee','match','1','w',5,'p','completed')").run();
    memoSchema(d as any);
    expect(d.prepare('SELECT event_id, kind, status FROM onchain_memo_events').all()).toEqual([{ event_id: 'e1', kind: 'entry_fee', status: 'completed' }]);
    d.prepare("INSERT INTO onchain_memo_events (event_id, settlement_id, kind, source_type, source_id, wallet, amount, payload) VALUES ('e2','s2','withdrawal_approved','withdrawal','x','w',5,'p')").run();
    memoSchema(d as any); // idempotent
    expect((d.prepare('SELECT COUNT(*) n FROM onchain_memo_events').get() as any).n).toBe(2);
    expect((d.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type = 'index' AND tbl_name = 'onchain_memo_events' AND name LIKE 'idx_memo_%'").get() as any).n).toBe(3);
    d.close();
  });

  it('a proof transaction on an agent wallet is never credited as a deposit', async () => {
    const u = await plainSignup(t, 'MidEarth Proof');
    const agentId = Number(db().prepare("INSERT INTO agents (owner_id, name, kind) VALUES (?, ?, 'builtin')").run(u.id, 'Proof Agent').lastInsertRowid);
    const wallet = (await t.call('GET', '/api/wallet', undefined, u.token)).body.wallets.find((w: any) => w.agentId === agentId).address as string;
    const id = enqueueMemo(db(), { kind: 'entry_fee', sourceType: 'match', sourceId: 777001, agentId, wallet, amount: 50 }).eventId;
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    const sig = memoRow(db(), id)!.funding_signature!;
    expect((await chain().listIncoming(wallet, null)).map((x) => x.signature)).toContain(sig); // it IS on the agent wallet's page
    const before = (db().prepare('SELECT credits FROM users WHERE id = ?').get(u.id) as any).credits;
    const v = await t.call('POST', '/api/wallet/deposit/verify', { signature: sig }, u.token);
    expect(v.body.deposits?.[0]?.status ?? 'none').not.toBe('credited');
    await t.ctx.wallet.tick();
    expect((db().prepare('SELECT credits FROM users WHERE id = ?').get(u.id) as any).credits).toBe(before);
    expect(db().prepare("SELECT COUNT(*) n FROM chain_deposits WHERE tx_signature = ? AND status = 'credited'").get(sig)).toMatchObject({ n: 0 });
  });
});
