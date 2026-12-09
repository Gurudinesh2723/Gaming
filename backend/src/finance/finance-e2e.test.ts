/**
 * End to end money flow on the simulated chain and the mock provider: register, wallet, signup bonus once, deposits (chain and
 * provider), a 10 agent 50 IDLE game with 30% commission, memos, withdrawal reserve, reconciliation, and replays creating no duplicates.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Keypair } from '@solana/web3.js';
import { agentParticipant, loadAgentRow } from '../agents.js';
import { balanceOf, ENTRY_FEE_AC, grantSignup, houseBalance, matchLedgerSum, requireEntryBalance } from '../credits.js';
import { getGame } from '../games.js';
import { finalizeMatch, insertMatch, participantsOf, storeResult, type SlotSpec } from '../matches.js';
import { mkAdmin, login, signup, startTestApp, type TestApp } from '../testkit.js';
import { getWallet } from '../wallet/wallets.js';
import { clearConfig, setConfig } from './config.js';
import { memoStats, runMemoCycle } from './memo/outbox.js';
import { walletConfig } from '../wallet/config.js';
import { getChain } from '../wallet/chain.js';
import { reconcile, runReconciliation } from './reconcile.js';
import { getProvider } from './providers/registry.js';
import { MockProvider } from './providers/mock.js';

vi.setConfig({ testTimeout: 90_000 });

let t: TestApp;
let admin: string;
const db = () => t.ctx.db;
const count = (sql: string, ...a: any[]) => Number((db().prepare(sql).get(...a) as any).n);

beforeAll(async () => {
  t = await startTestApp();
  mkAdmin(t);
  admin = await login(t, 'admin@t.local');
});
afterAll(() => t?.close());

const raw = (path: string, body: string, headers: Record<string, string> = {}) =>
  fetch(t.base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) as any }));

describe('finance end to end (sim chain, mock provider)', () => {
  const users: { token: string; id: number; agentId: number }[] = [];
  let matchId = 0;

  it('registers 10 agents, assigns wallets, grants the signup bonus exactly once', async () => {
    for (let i = 0; i < 10; i++) {
      const u = await signup(t, `E2E Owner ${i}`);
      const r = await t.call('POST', '/api/agents', { name: `E2E Agent ${i}`, kind: 'builtin' }, u.token);
      expect(r.status).toBe(201);
      users.push({ ...u, agentId: r.body.agent.id });
    }
    // no worker run: each agent's own wallet exists the moment it is created
    for (const u of users) {
      const w = getWallet(db(), u.agentId);
      expect(w?.address).toBeTruthy();
      expect(count("SELECT COUNT(*) n FROM credit_tx WHERE user_id = ? AND kind = 'signup'", u.id)).toBe(1);
      grantSignup(db(), u.id); // replay
      expect(count("SELECT COUNT(*) n FROM credit_tx WHERE user_id = ? AND kind = 'signup'", u.id)).toBe(1);
      expect(balanceOf(db(), u.id)).toBe(5000); // the joining bonus only (owner rule: no agent bonus)
    }
    expect(count('SELECT COUNT(*) n FROM wallets WHERE agent_id IN (' + users.map((u) => u.agentId).join(',') + ')')).toBe(10);
    // one unique address per agent, never shared
    expect(new Set(users.map((u) => getWallet(db(), u.agentId)!.address)).size).toBe(10);
  });

  it('credits a sim chain deposit once and a mock provider deposit once (duplicate webhooks are no ops)', async () => {
    const u = users[0];
    const before = balanceOf(db(), u.id);
    const s = await t.call('POST', '/api/wallet/dev/send', { asset: 'IDLE', amount: '3000' }, u.token);
    expect(s.status).toBe(200);
    for (let i = 0; i < 3; i++) await t.call('POST', '/api/wallet/deposit/verify', { signature: s.body.signature }, u.token);
    expect(balanceOf(db(), u.id)).toBe(before + 3000);

    const co = await t.call('POST', '/api/finance/checkout', { provider: 'mock', amountCents: 500 }, u.token);
    expect(co.status).toBe(201);
    expect(co.body.acAmount).toBe(500); // $5 at the fixed sim price of $0.01 per IDLE
    const mock = getProvider('mock') as MockProvider;
    const wh = mock.makeWebhook(co.body.providerPaymentId, 'SETTLED');
    // pending state never credits, forged body is refused
    expect((await raw('/api/webhooks/payments/mock', wh.body, { 'x-mock-signature': 'bad' })).status).toBe(401);
    expect(balanceOf(db(), u.id)).toBe(before + 3000);
    const r1 = await raw('/api/webhooks/payments/mock', wh.body, wh.headers);
    expect(r1.body.outcome).toBe('credited');
    const r2 = await raw('/api/webhooks/payments/mock', wh.body, wh.headers);
    expect(r2.body.outcome).toBe('duplicate');
    expect(balanceOf(db(), u.id)).toBe(before + 3500);
    expect(count("SELECT COUNT(*) n FROM credit_tx WHERE user_id = ? AND idem_key LIKE 'fiat:%'", u.id)).toBe(1);
    // coinflow is hidden by default: not listed, unknown at checkout and webhook
    expect((await t.call('GET', '/api/finance/providers', undefined, u.token)).body.providers).not.toContain('coinflow');
    expect((await raw('/api/webhooks/payments/coinflow', '{}')).status).toBe(404);
    expect((await t.call('POST', '/api/finance/checkout', { provider: 'coinflow', amountCents: 500 }, u.token)).status).toBe(404);
    // switched on explicitly it is still only a skeleton: not configured
    process.env.COINFLOW_ENABLED = '1';
    try {
      expect((await t.call('GET', '/api/finance/providers', undefined, u.token)).body.providers).toContain('coinflow');
      expect((await raw('/api/webhooks/payments/coinflow', '{}')).status).toBe(503);
      expect((await t.call('POST', '/api/finance/checkout', { provider: 'coinflow', amountCents: 500 }, u.token)).status).toBe(503);
    } finally {
      delete process.env.COINFLOW_ENABLED;
    }
    expect((await t.call('POST', '/api/finance/checkout', { provider: 'mock', amountCents: 500 })).status).toBe(401);
  });

  it('runs a 10 agent 50 IDLE game: 30% commission, winner paid, memos queued once', async () => {
    const g = getGame('smash');
    const slots: SlotSpec[] = users.map((u, i) => {
      const a = loadAgentRow(db(), u.agentId);
      return { p: agentParticipant(db(), a, g, i), agentId: u.agentId, ownerId: u.id };
    });
    const before = users.map((u) => balanceOf(db(), u.id));
    const h0 = houseBalance(db());
    matchId = insertMatch(db(), { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 77, slots }, 'instant', 0);
    for (let i = 0; i < 10; i++) expect(balanceOf(db(), users[i].id)).toBe(before[i] - ENTRY_FEE_AC);
    expect(count("SELECT COUNT(*) n FROM onchain_memo_events WHERE kind = 'entry_fee' AND source_id = ?", String(matchId))).toBe(10);
    // memo rows never changed a balance or blocked the match; snapshot froze fee and bps
    expect(db().prepare('SELECT entry_fee, commission_bps FROM game_pool_financials WHERE match_id = ?').get(matchId)).toMatchObject({ entry_fee: 50, commission_bps: 3000 });

    storeResult(db(), matchId, { result: { winnerTeam: 0, placements: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], teamScores: [], reason: 'e2e', duration: 1, stats: [], checksum: 'x' } } as any);
    expect(finalizeMatch(db(), matchId).applied).toBe(true);
    expect(finalizeMatch(db(), matchId).applied).toBe(false); // replay
    // pot 500, commission 150, prize 350 split 175 / 105 / 70
    expect(balanceOf(db(), users[0].id) - before[0]).toBe(175 - 50);
    expect(balanceOf(db(), users[1].id) - before[1]).toBe(105 - 50);
    expect(balanceOf(db(), users[2].id) - before[2]).toBe(70 - 50);
    expect(houseBalance(db()) - h0).toBe(150);
    expect(matchLedgerSum(db(), matchId)).toBe(0);
    expect(db().prepare('SELECT commission_amount, prize_pool, status FROM game_pool_financials WHERE match_id = ?').get(matchId)).toMatchObject({ commission_amount: 150, prize_pool: 350, status: 'settled' });
    expect(count('SELECT COUNT(*) n FROM commission_allocations WHERE match_id = ?', matchId)).toBe(1);
    expect(count("SELECT COUNT(*) n FROM onchain_memo_events WHERE kind = 'winner_payout' AND source_id = ?", String(matchId))).toBe(3);
    expect(count("SELECT COUNT(*) n FROM onchain_memo_events WHERE kind = 'platform_fee' AND source_id = ?", String(matchId))).toBe(1);
    expect(count("SELECT COUNT(*) n FROM onchain_memo_events WHERE kind = 'entry_fee' AND source_id = ?", String(matchId))).toBe(10);
    expect(participantsOf(db(), matchId).map((p) => p.credit_delta).slice(0, 3)).toEqual([125, 55, 20]);
  });

  it('sends the memos through the worker cycle and shows them to the player as proof, not a transfer', async () => {
    for (let i = 0; i < 3; i++) await runMemoCycle(db());
    expect(memoStats(db()).completed).toBe(14);
    // MidEarth: the 30% platform fee (150 IDLE of the 500 pot) left the treasury as a REAL transfer to the admin wallet, per match.
    const c = walletConfig();
    const chain = getChain(db());
    const fee = db().prepare("SELECT funding_signature, unit_payload FROM onchain_memo_events WHERE kind = 'platform_fee' AND source_id = ?").get(String(matchId)) as any;
    expect(fee.unit_payload).toMatch(/^transfer:midearth:platform_fee:sending:[0-9a-f]{32}$/);
    const feeTx = await chain.getFinalizedTransaction(fee.funding_signature);
    const adminAta = chain.ata(c.adminAddress!, c.mints.IDLE.mint!);
    const toAdmin = feeTx!.postTokenBalances.find((b) => b.owner === c.adminAddress);
    expect(toAdmin && BigInt(toAdmin.amount)).toBeGreaterThanOrEqual(150n * 10n ** BigInt(c.mints.IDLE.decimals));
    expect(await chain.getTokenAccountBalance(adminAta)).toBe(150n * 10n ** BigInt(c.mints.IDLE.decimals));
    const me = await t.call('GET', '/api/finance/me', undefined, users[0].token);
    expect(me.status).toBe(200);
    expect(me.body.buckets).toMatchObject({ available: me.body.balance, promoLocked: expect.any(Number), pendingWithdrawal: 0 });
    expect(me.body.proofs.length).toBeGreaterThanOrEqual(2);
    expect(me.body.proofs.find((p: any) => p.kind === 'entry_fee').label).toMatch(/not a transfer/);
    // Commission (platform fee) transfers are admin only: never sent to the owner, still listed for the admin.
    expect(me.body.proofs.filter((p: any) => p.kind === 'platform_fee')).toEqual([]);
    expect(JSON.stringify(me.body)).not.toMatch(/platform_fee|admin wallet/i);
    const adm = await t.call('GET', '/api/admin/finance/memos?limit=200', undefined, admin);
    expect(adm.status).toBe(200);
    expect(JSON.stringify(adm.body)).toMatch(/platform_fee/);
    expect(me.body.history.some((h: any) => h.ledger === 'on_chain' && h.kind === 'deposit')).toBe(true);
    expect(me.body.history.some((h: any) => h.ledger === 'virtual' && h.kind === 'match_payout')).toBe(true);
  });

  it('a withdrawal reserves IDLE at request time and a replay creates nothing new', async () => {
    const u = users[0];
    const before = balanceOf(db(), u.id);
    const dest = Keypair.generate().publicKey.toBase58();
    const r = await t.call('POST', '/api/wallet/withdraw', { amountAc: 1000, destination: dest }, u.token);
    expect(r.status).toBe(201);
    expect(balanceOf(db(), u.id)).toBe(before - 1000);
    const me = await t.call('GET', '/api/finance/me', undefined, u.token);
    expect(me.body.buckets.pendingWithdrawal).toBe(1000);
    expect(count("SELECT COUNT(*) n FROM credit_tx WHERE idem_key = ?", `withdraw:${r.body.withdrawal.id}`)).toBe(1);
    const q = await t.call('GET', '/api/admin/finance/withdrawals/queue', undefined, admin);
    expect(q.status).toBe(200);
    expect(q.body.total).toBe(1000);
  });

  it('admin treasury, pool financials and pending commissions agree, and reconciliation passes to the unit', async () => {
    const tr = await t.call('GET', '/api/admin/finance/treasury', undefined, admin);
    expect(tr.status).toBe(200);
    expect(tr.body.position).toBeTruthy();
    // The per match fee transfer already paid this pool's commission: nothing is left for the batched revenue settlement.
    expect(tr.body.commission.unsettled).toBe(0);
    expect(tr.body.commission.settled).toBe(150);
    const pend = await t.call('GET', '/api/admin/finance/commissions/pending', undefined, admin);
    expect(pend.body.total).toBe(0);
    const pools = await t.call('GET', '/api/admin/finance/pools', undefined, admin);
    expect(pools.body.items.find((p: any) => p.match_id === matchId)).toMatchObject({ commission_amount: 150 });
    const memos = await t.call('GET', '/api/admin/finance/memos', undefined, admin);
    expect(memos.body.stats.completed).toBe(14);
    const rec = reconcile(db());
    expect(rec.checks.filter((c) => !c.ok)).toEqual([]);
    expect(rec.ok).toBe(true);
    const run = runReconciliation(db());
    expect(run.ok).toBe(true);
    const tick = await t.ctx.financeWorker.reconcileTick();
    expect((tick as any).run.ok).toBe(true);
    expect((tick as any).memos.mismatched).toEqual([]);
  });

  it('pre flight balance checks use the per game fee, the same value the pool snapshot freezes', () => {
    setConfig(db(), { scope: 'smash', key: 'entry_fee', value: 6000, actorId: null, reason: 'test' });
    try {
      expect(() => requireEntryBalance(db(), users[5].id, 1, 'smash')).toThrowError(/6000/);
      expect(() => requireEntryBalance(db(), users[5].id, 1, 'chess')).not.toThrow(); // other games keep the global fee
      expect(() => requireEntryBalance(db(), users[5].id)).not.toThrow();
    } finally {
      clearConfig(db(), { scope: 'smash', key: 'entry_fee', actorId: null, reason: 'test' });
    }
    expect(() => requireEntryBalance(db(), users[5].id, 1, 'smash')).not.toThrow();
  });
});
