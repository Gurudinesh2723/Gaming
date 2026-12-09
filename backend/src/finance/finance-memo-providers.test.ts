/**
 * Memo outbox (evidence only, MIDEARTH reference formats) and payment provider event handling, against the simulated chain and the mock provider.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { signup, startTestApp, type TestApp } from '../testkit.js';
import { getChain } from '../wallet/chain.js';
import { simControl, SimChain } from '../wallet/sim.js';
import { balanceOf } from '../credits.js';
import { ensureMemoSchema } from './memo/schema.js';
import { buildBatchMemo, buildSingleMemo, parseBatchMemo, parseSingleMemo, settlementIdFor } from './memo/builder.js';
import { enqueueMemo, memoClock, memoRow, memoStats, reconcileMemos, requeueFailedMemos, runMemoCycle, settleUnit, startUnit, MEMO_MAX_ATTEMPTS } from './memo/outbox.js';
import { decodeCall, DEFAULT_MIDEARTH_PROGRAM_ID, settlementNonce } from '../wallet/midearthCore.js';
import { walletConfig } from '../wallet/config.js';
import { treasuryAddress } from '../wallet/keys.js';
import { Keypair } from '@solana/web3.js';

/** Puts real (simulated) IDLE in the treasury, as swept deposits would. */
const fundTreasury = (whole: number) => {
  const c = walletConfig();
  (getChain(db()) as SimChain).externalSend({ from: Keypair.generate().publicKey.toBase58(), to: treasuryAddress(), mint: c.mints.IDLE.mint!, decimals: c.mints.IDLE.decimals, amount: BigInt(whole) * 10n ** BigInt(c.mints.IDLE.decimals) });
};
import { MockProvider } from './providers/mock.js';
import { CoinflowProvider } from './providers/coinflow.js';
import { applyProviderEvent, handleWebhook, providerDeposit, startDeposit } from './providers/deposits.js';
import { ProviderError } from './providers/types.js';

let t: TestApp;
const db = () => t.ctx.db;
const chain = () => getChain(db()) as SimChain;
const simTxCount = () => Number((db().prepare('SELECT COUNT(*) n FROM sim_txs').get() as any).n);
let n = 0;
const W = (k: number) => `${'ABCDEFGH'[k % 8]}7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU`.slice(0, 44);
const queue = (o: Partial<Parameters<typeof enqueueMemo>[1]> = {}) => {
  const k = ++n;
  return enqueueMemo(db(), { kind: 'entry_fee', sourceType: 'turn_match', sourceId: `m${k}abcdefgh`, agentId: k, wallet: W(k), amount: 50, ...o }).eventId;
};
const rowId = (eventId: string) => memoRow(db(), eventId)!.id;

beforeAll(async () => {
  t = await startTestApp();
  ensureMemoSchema(t.ctx.db);
});
afterAll(() => t.close());
beforeEach(() => {
  simControl.dropBroadcasts = false;
  simControl.rejectBroadcasts = null;
  simControl.clockSkewSec = 0;
  memoClock.skewSec = 0;
  db().exec('DELETE FROM onchain_memo_events');
});

describe('memo formats (MIDEARTH reference)', () => {
  const sid = settlementIdFor('winner_payout', 'turn_match', 'abcdef123456', '7');
  const item = { kind: 'winner_payout' as const, sourceType: 'turn_match', sourceId: 'abcdef123456', wallet: W(1), amount: 90, settlementId: sid };
  it('single proof: ME_STATELESS:<label>:<source_type>:<source8>:<wallet12>:<amount>IDLE:<id12>', () => {
    const m = buildSingleMemo(item);
    expect(m).toBe(`ME_STATELESS:PRIZE_PAYOUT:turn_match:abcdef12:${W(1).slice(0, 12)}:90.000000IDLE:${sid.slice(0, 12)}`);
    expect(m).toBe(buildSingleMemo(item));
    expect(buildSingleMemo({ ...item, kind: 'entry_fee' })).toContain('ME_STATELESS:ENTRY_FEE:');
    expect(parseSingleMemo(m)).toMatchObject({ label: 'PRIZE_PAYOUT', amount: 90, id12: sid.slice(0, 12) });
  });
  it('batch proof: ME_BATCH:<ENTRY|PAYOUT>:<source8>:<wallet6>:<amount>:<id6>|...', () => {
    const items = [1, 2].map((k) => ({ ...item, kind: 'entry_fee' as const, wallet: W(k), amount: 50, settlementId: settlementIdFor('entry_fee', 'turn_match', 'abcdef123456', String(k)) }));
    const m = buildBatchMemo(items);
    expect(m).toBe(`ME_BATCH:ENTRY:abcdef12:${W(1).slice(0, 6)}:50:${items[0].settlementId.slice(0, 6)}|${W(2).slice(0, 6)}:50:${items[1].settlementId.slice(0, 6)}`);
    expect(parseBatchMemo(m)?.entries).toHaveLength(2);
    expect(() => buildBatchMemo([items[0], { ...items[1], kind: 'winner_payout' }])).toThrow();
    expect(() => buildBatchMemo([{ ...items[0], kind: 'platform_fee' }])).toThrow();
    expect(() => buildBatchMemo(Array(17).fill(items[0]))).toThrow();
  });
  it('rejects bad input and carries no personal data', () => {
    expect(() => buildSingleMemo({ ...item, wallet: 'me@x.com' })).toThrow();
    expect(() => buildSingleMemo({ ...item, amount: 0 })).toThrow();
    expect(() => buildSingleMemo({ ...item, sourceType: 'a|b' })).toThrow();
    expect(buildSingleMemo(item)).not.toMatch(/@/);
  });
});

describe('memo outbox', () => {
  it('enqueue is idempotent per (kind, source, agent), skips non positive amounts, and never touches the chain', () => {
    const before = simTxCount();
    const e = enqueueMemo(db(), { kind: 'winner_payout', sourceType: 'turn_match', sourceId: 'x1', agentId: 1, wallet: W(1), amount: 90 });
    expect(e.created).toBe(true);
    expect(enqueueMemo(db(), { kind: 'winner_payout', sourceType: 'turn_match', sourceId: 'x1', agentId: 1, wallet: W(1), amount: 90 }).created).toBe(false);
    expect(enqueueMemo(db(), { kind: 'winner_payout', sourceType: 'turn_match', sourceId: 'x1', agentId: 2, wallet: W(2), amount: 0 }).created).toBe(false);
    expect(enqueueMemo(db(), { kind: 'platform_fee', sourceType: 'turn_match', sourceId: 'x1', wallet: W(3), amount: 10 }).created).toBe(true);
    expect(enqueueMemo(db(), { kind: 'platform_fee', sourceType: 'turn_match', sourceId: 'x1', wallet: W(3), amount: 10 }).created).toBe(false);
    expect(memoRow(db(), e.eventId)!.status).toBe('pending');
    expect(simTxCount()).toBe(before);
  });

  it('proves an entry with midearth_core transfer_settlement: agent wallet to treasury, treasury signs alone, moves no funds', async () => {
    const id = queue();
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    const done = memoRow(db(), id)!;
    expect(done.status).toBe('completed');
    expect(done.funding_signature).toBeTruthy();
    expect(done.pending_signature).toBeNull();
    const tx = await chain().getFinalizedTransaction(done.funding_signature!);
    const treasury = treasuryAddress();
    expect(tx?.memos).toEqual([]); // like the reference: the program instruction replaces the Memo instruction
    expect(tx?.programCalls).toHaveLength(1);
    expect(tx!.programCalls![0]).toMatchObject({ programId: DEFAULT_MIDEARTH_PROGRAM_ID, accounts: [treasury, done.wallet] });
    expect(tx!.accountKeys).toContain(done.wallet); // indexed on the agent wallet's own explorer page
    expect(done.unit_payload).toBe(`program:${tx!.programCalls![0].data}`);
    const d = decodeCall(Buffer.from(tx!.programCalls![0].data, 'base64'));
    expect(d).toMatchObject({ ix: 'transfer_settlement', poolId: `turn_match:${done.source_id}` });
    expect((d as any).transfers[0]).toMatchObject({
      from: done.wallet, to: treasury, settlementType: 'ENTRY_FEE', mint: walletConfig().mints.IDLE.mint,
      amountRaw: 50n * 10n ** BigInt(walletConfig().mints.IDLE.decimals), nonce: settlementNonce(done.settlement_id),
    });
    expect(tx?.postTokenBalances).toEqual([]);
    expect(done.attempt_count).toBe(1);
  });

  it('falls back to a plain Memo proof when MIDEARTH_PROGRAM_ID is off', async () => {
    const prev = process.env.MIDEARTH_PROGRAM_ID;
    process.env.MIDEARTH_PROGRAM_ID = 'off';
    try {
      const id = queue();
      await runMemoCycle(db(), chain(), { batchSize: 1 });
      const done = memoRow(db(), id)!;
      expect(done.status).toBe('completed');
      const tx = await chain().getFinalizedTransaction(done.funding_signature!);
      expect(tx?.memos).toEqual([done.payload]);
      expect(tx?.programCalls).toEqual([]);
      expect(tx!.accountKeys).toContain(done.wallet);
      expect((await reconcileMemos(db(), chain())).mismatched).toEqual([]);
    } finally {
      if (prev === undefined) delete process.env.MIDEARTH_PROGRAM_ID;
      else process.env.MIDEARTH_PROGRAM_ID = prev;
    }
  });

  it('batches up to the batch size per source and kind in one transaction; platform_fee stays single', async () => {
    const src = 'poolabcdefgh';
    const ids = [1, 2, 3].map((k) => enqueueMemo(db(), { kind: 'entry_fee', sourceType: 'contest', sourceId: src, agentId: 100 + k, wallet: W(k), amount: 50 }).eventId);
    const pay = enqueueMemo(db(), { kind: 'winner_payout', sourceType: 'contest', sourceId: src, agentId: 101, wallet: W(1), amount: 140 }).eventId;
    const fee = enqueueMemo(db(), { kind: 'platform_fee', sourceType: 'contest', sourceId: src, wallet: W(4), amount: 10 }).eventId;
    fundTreasury(10);
    const base = simTxCount();
    await runMemoCycle(db(), chain(), { batchSize: 2 });
    // entries: chunks of 2 and 1 -> 2 txs; payout 1 tx (batch format); fee 1 tx (single format)
    expect(simTxCount()).toBe(base + 4);
    const sigs = ids.map((i) => memoRow(db(), i)!.funding_signature);
    expect(sigs[0]).toBe(sigs[1]);
    expect(sigs[2]).not.toBe(sigs[0]);
    const decoded = (eventId: string) => decodeCall(Buffer.from(memoRow(db(), eventId)!.unit_payload!.replace(/^program:/, ''), 'base64')) as any;
    expect(decoded(ids[0])).toMatchObject({ ix: 'batch_transfer_settlement', poolId: `contest:${src}` });
    expect(decoded(ids[0]).transfers.map((x: any) => x.from)).toEqual([W(1), W(2)]);
    expect(decoded(ids[2]).transfers).toHaveLength(1);
    expect(decoded(pay).transfers[0]).toMatchObject({ to: W(1), settlementType: 'PRIZE_PAYOUT' });
    // The platform fee is a real token transfer treasury -> admin, never batched.
    expect(memoRow(db(), fee)!.unit_payload).toMatch(/^transfer:midearth:platform_fee:sending:/);
    const feeTx = await chain().getFinalizedTransaction(memoRow(db(), fee)!.funding_signature!);
    expect(feeTx!.postTokenBalances.some((b) => b.owner === walletConfig().adminAddress)).toBe(true);
    expect(memoStats(db()).completed).toBe(5);
    expect((await reconcileMemos(db(), chain())).mismatched).toEqual([]);
  });

  it('retries after a timeout with the same bytes and never double submits', async () => {
    const id = queue();
    simControl.dropBroadcasts = true; // the network swallows the send (a timeout)
    const base = simTxCount();
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    const first = memoRow(db(), id)!;
    expect(first.status).toBe('funding');
    expect(first.pending_signature && first.pending_tx_b64).toBeTruthy();
    expect(simTxCount()).toBe(base);
    await runMemoCycle(db(), chain(), { batchSize: 1 }); // backoff: not due yet, nothing happens
    expect(memoRow(db(), id)!.attempt_count).toBe(1);
    memoClock.skewSec = 3600;
    simControl.dropBroadcasts = false;
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    const done = memoRow(db(), id)!;
    expect(done.status).toBe('completed');
    expect(done.funding_signature).toBe(first.funding_signature); // same transaction, not a second one
    expect(done.attempt_count).toBe(1);
    expect(simTxCount()).toBe(base + 1);
  });

  it('asks the chain before resending: a tx that landed late is completed, not sent again', async () => {
    const id = queue();
    simControl.dropBroadcasts = true;
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    const row = memoRow(db(), id)!;
    simControl.dropBroadcasts = false;
    await chain().broadcast(row.pending_tx_b64!); // it actually landed after the timeout
    const base = simTxCount();
    memoClock.skewSec = 3600;
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    expect(memoRow(db(), id)!.status).toBe('completed');
    expect(simTxCount()).toBe(base);
  });

  it('signs a new transaction only once the old one is provably expired', async () => {
    const id = queue();
    simControl.dropBroadcasts = true;
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    const first = memoRow(db(), id)!;
    simControl.dropBroadcasts = false;
    memoClock.skewSec = 3600;
    simControl.clockSkewSec = 1000; // past the 150 block validity of the first tx
    try {
      await runMemoCycle(db(), chain(), { batchSize: 1 }); // settles: expired, back to pending
      expect(memoRow(db(), id)!.status).toBe('pending');
      expect(memoRow(db(), id)!.funding_signature).toBeNull();
      memoClock.skewSec = 7200;
      await runMemoCycle(db(), chain(), { batchSize: 1 }); // signs fresh
    } finally {
      simControl.clockSkewSec = 0;
    }
    const done = memoRow(db(), id)!;
    expect(done.status).toBe('completed');
    expect(done.funding_signature).not.toBe(first.funding_signature);
    expect(done.attempt_count).toBe(2);
  });

  it('fails a memo after the attempt budget, and a failed memo can be requeued', async () => {
    const id = queue();
    db().prepare('UPDATE onchain_memo_events SET attempt_count = ? WHERE event_id = ?').run(MEMO_MAX_ATTEMPTS, id);
    await startUnit(db(), chain(), [rowId(id)], false);
    expect(memoRow(db(), id)!.status).toBe('failed');
    expect(requeueFailedMemos(db())).toBe(1);
    expect(memoRow(db(), id)!.status).toBe('pending');
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    expect(memoRow(db(), id)!.status).toBe('completed');
  });

  it('reconciler completes in flight memos found on chain', async () => {
    const id = queue();
    simControl.dropBroadcasts = true;
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    simControl.dropBroadcasts = false;
    await chain().broadcast(memoRow(db(), id)!.pending_tx_b64!);
    const r = await reconcileMemos(db(), chain());
    expect(r.completed).toBe(1);
    expect(memoStats(db()).completed).toBe(1);
  });

  it('a dead chain never affects money: memos just wait', async () => {
    const id = queue();
    const before = balanceOf(db(), 1);
    await runMemoCycle(db(), { getState: async () => { throw new Error('x'); }, buildProof: async () => { throw new Error('rpc down'); } } as any, { batchSize: 1 });
    expect(memoRow(db(), id)!.status).toBe('pending');
    expect(memoRow(db(), id)!.last_error).toMatch(/rpc down/);
    expect(balanceOf(db(), 1)).toBe(before);
  });

  it('a state check outage keeps the row in flight without consuming an attempt', async () => {
    const id = queue();
    simControl.dropBroadcasts = true;
    await runMemoCycle(db(), chain(), { batchSize: 1 });
    memoClock.skewSec = 3600;
    expect(await settleUnit(db(), { getState: async () => { throw new Error('x'); } } as any, memoRow(db(), id)!.pending_signature!)).toBe('funding');
    expect(memoRow(db(), id)!.attempt_count).toBe(1);
    expect(memoRow(db(), id)!.status).toBe('funding');
  });
});

describe('payment provider', () => {
  const provider = new MockProvider();
  let userId: number;
  beforeAll(async () => {
    userId = (await signup(t, 'Payer')).id;
  });
  const open = async (cents = 1000, ac = 1000) => {
    const co = await startDeposit(db(), provider, { userId, amountCents: cents, currency: 'USD', acAmount: ac, reference: `ref${++n}` });
    return co.providerPaymentId;
  };

  it('credits only after verified final settlement, and only once for a duplicate webhook', async () => {
    const pid = await open();
    const b0 = balanceOf(db(), userId);
    const pending = provider.makeWebhook(pid, 'PENDING');
    expect(handleWebhook(db(), provider, pending.body, pending.headers).outcome).toBe('noted');
    const auth = provider.makeWebhook(pid, 'AUTHORIZED');
    expect(handleWebhook(db(), provider, auth.body, auth.headers).outcome).toBe('noted');
    expect(balanceOf(db(), userId)).toBe(b0); // unfinalized: nothing credited
    const settled = provider.makeWebhook(pid, 'SETTLED');
    expect(handleWebhook(db(), provider, settled.body, settled.headers).outcome).toBe('credited');
    expect(balanceOf(db(), userId)).toBe(b0 + 1000);
    expect(handleWebhook(db(), provider, settled.body, settled.headers).outcome).toBe('duplicate');
    // a different event id for the same settlement still cannot double credit
    const again = provider.makeWebhook(pid, 'SETTLED', { eventId: 'evt_other' });
    expect(handleWebhook(db(), provider, again.body, again.headers).outcome).toBe('already_credited');
    expect(balanceOf(db(), userId)).toBe(b0 + 1000);
    expect(providerDeposit(db(), 'mock', pid)!.status).toBe('credited');
  });

  it('rejects a forged signature and a tampered body', async () => {
    const pid = await open();
    const b0 = balanceOf(db(), userId);
    const w = provider.makeWebhook(pid, 'SETTLED');
    expect(() => handleWebhook(db(), provider, w.body, { 'x-mock-signature': 'deadbeef' })).toThrow(ProviderError);
    expect(() => handleWebhook(db(), provider, w.body, {})).toThrow(/signature/);
    expect(() => handleWebhook(db(), provider, w.body.replace('1000', '9999'), w.headers)).toThrow(/signature/);
    const forged = new MockProvider('attacker-secret');
    const f = forged.makeWebhook((await forged.createCheckout({ reference: 'x', amountCents: 1000, currency: 'USD' })).providerPaymentId, 'SETTLED');
    expect(() => handleWebhook(db(), provider, f.body, f.headers)).toThrow(ProviderError);
    expect(balanceOf(db(), userId)).toBe(b0);
    expect(providerDeposit(db(), 'mock', pid)!.status).toBe('pending');
  });

  it('does not credit a settlement whose amount differs from the quote', async () => {
    const pid = await open(1000, 1000);
    const b0 = balanceOf(db(), userId);
    const w = provider.makeWebhook(pid, 'SETTLED', { amountCents: 1 });
    expect(handleWebhook(db(), provider, w.body, w.headers).outcome).toBe('review_required');
    expect(balanceOf(db(), userId)).toBe(b0);
  });

  it('chargeback after credit claws back; REVERSED beats a late SETTLED', async () => {
    const pid = await open(500, 500);
    const b0 = balanceOf(db(), userId);
    let w = provider.makeWebhook(pid, 'SETTLED');
    handleWebhook(db(), provider, w.body, w.headers);
    expect(balanceOf(db(), userId)).toBe(b0 + 500);
    w = provider.makeWebhook(pid, 'REVERSED');
    expect(handleWebhook(db(), provider, w.body, w.headers).outcome).toBe('reversal_clawed_back');
    expect(balanceOf(db(), userId)).toBe(b0);
    expect(providerDeposit(db(), 'mock', pid)!.status).toBe('reversed');
    w = provider.makeWebhook(pid, 'SETTLED', { eventId: 'late' });
    expect(handleWebhook(db(), provider, w.body, w.headers).outcome).toBe('ignored_after_reversal');
    expect(balanceOf(db(), userId)).toBe(b0);
  });

  it('chargeback after the funds were spent parks the deposit for review instead of going negative', async () => {
    const u = (await signup(t, 'Spender')).id;
    const co = await startDeposit(db(), provider, { userId: u, amountCents: 100, currency: 'USD', acAmount: 100, reference: `sp${++n}` });
    const w = provider.makeWebhook(co.providerPaymentId, 'SETTLED');
    handleWebhook(db(), provider, w.body, w.headers);
    db().prepare('UPDATE users SET credits = 0 WHERE id = ?').run(u);
    const r = provider.makeWebhook(co.providerPaymentId, 'REVERSED');
    expect(handleWebhook(db(), provider, r.body, r.headers).outcome).toBe('review_required');
    expect(balanceOf(db(), u)).toBe(0);
    expect(providerDeposit(db(), 'mock', co.providerPaymentId)!.status).toBe('review_required');
  });

  it('REVIEW_REQUIRED and FAILED never credit; unknown payments are recorded only', async () => {
    const pid = await open();
    const b0 = balanceOf(db(), userId);
    let w = provider.makeWebhook(pid, 'REVIEW_REQUIRED');
    expect(handleWebhook(db(), provider, w.body, w.headers).outcome).toBe('review_required');
    w = provider.makeWebhook(pid, 'FAILED');
    handleWebhook(db(), provider, w.body, w.headers);
    expect(balanceOf(db(), userId)).toBe(b0);
    expect(applyProviderEvent(db(), { provider: 'mock', eventId: 'ghost', type: 't', providerPaymentId: 'nope', status: 'SETTLED', amountCents: 1, currency: 'USD' }).outcome).toBe('unknown_payment');
  });

  it('Coinflow skeleton throws NOT_CONFIGURED without credentials and never invents behaviour with them', async () => {
    const off = new CoinflowProvider({});
    await expect(off.createCheckout({ reference: 'r', amountCents: 1, currency: 'USD' })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    expect(() => off.verifyWebhook('{}', {})).toThrow(/not configured/);
    await expect(off.getPayment('x')).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    const on = new CoinflowProvider({ COINFLOW_API_KEY: 'k', COINFLOW_MERCHANT_ID: 'm', COINFLOW_WEBHOOK_SECRET: 's' });
    await expect(on.getPayment('x')).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED' });
  });
});

describe('a rejected broadcast is recorded, never swallowed', () => {
  it('keeps the rejection reason on the row and sends nothing twice once the chain accepts again', async () => {
    const id = queue();
    const txBefore = simTxCount();
    simControl.rejectBroadcasts = 'Transaction simulation failed: ProgramFailedToComplete';
    await runMemoCycle(db(), chain());
    expect(memoRow(db(), id)!.last_error).toMatch(/ProgramFailedToComplete/);
    expect(simTxCount()).toBe(txBefore); // nothing landed
    simControl.rejectBroadcasts = null;
    memoClock.skewSec = 7200; // past the retry backoff
    for (let i = 0; i < 4; i++) await runMemoCycle(db(), chain());
    expect(memoRow(db(), id)!.status).toBe('completed');
    expect(memoRow(db(), id)!.last_error).toBeNull();
  });
});

describe('demo traffic never goes on chain', () => {
  it('skips memos for demo agents and demo owned agents, keeps them for real players', async () => {
    const { isDemoAgent } = await import('./memoHooks.js');
    const u = await signup(t, 'Real Memo Owner');
    const real = (await t.call('POST', '/api/agents', { name: `Real ${Date.now() % 100000}`, kind: 'builtin' }, u.token)).body.agent.id;
    expect(isDemoAgent(db(), real)).toBe(false);
    db().prepare('UPDATE agents SET is_demo = 1 WHERE id = ?').run(real);
    expect(isDemoAgent(db(), real)).toBe(true);
    db().prepare('UPDATE agents SET is_demo = 0 WHERE id = ?').run(real);
    db().prepare('UPDATE users SET is_demo = 1 WHERE id = ?').run(u.id);
    expect(isDemoAgent(db(), real)).toBe(true);
  });
});
