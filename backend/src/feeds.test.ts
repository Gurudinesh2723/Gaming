/**
 * Transaction feeds, admin agent directory, avatars, per agent aggregates and the match commission.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

process.env.DEPOSIT_VERIFY_WAIT_SECONDS = '0';
vi.setConfig({ testTimeout: 60_000 });
import { Keypair } from '@solana/web3.js';
import { signup as plainSignup, login, mkAdmin, startTestApp, type TestApp } from './testkit.js';
import { agentParticipant, avatarOf, AVATAR_IDS, loadAgentRow } from './agents.js';
import { commissionOfPct as commissionOf, commissionPct, houseBalance, matchLedgerSum, setCommissionPct } from './credits.js';
import { getGame, houseFor } from './games.js';
import { finalizeMatch, insertMatch, storeResult, type SlotSpec } from './matches.js';

let t: TestApp;
let admin: string;

const addAgent = (userId: number, name: string) => Number(t.ctx.db.prepare("INSERT INTO agents (owner_id, name, kind) VALUES (?, ?, 'builtin')").run(userId, name).lastInsertRowid);
async function signup(name: string) {
  const u = await plainSignup(t, name);
  return { ...u, agentId: addAgent(u.id, `${name} Agent`) };
}
const send = async (token: string, amount: string) => (await t.call('POST', '/api/wallet/dev/send', { asset: 'IDLE', amount }, token)).body.signature as string;

beforeAll(async () => {
  t = await startTestApp();
  mkAdmin(t);
  admin = await login(t, 'admin@t.local');
  expect((await t.call('POST', '/api/wallet/dev/fund-platform', {}, admin)).status).toBe(200);
});
afterAll(() => t.close());

let funded: Awaited<ReturnType<typeof signup>>;
let other: Awaited<ReturnType<typeof signup>>;

describe('chain transactions and activity feeds', () => {
  beforeAll(async () => {
    funded = await signup('Feed Funded');
    other = await signup('Feed Other');
    const sig = await send(funded.token, '3000');
    const v = await t.call('POST', '/api/wallet/deposit/verify', { signature: sig }, funded.token);
    expect(v.body.deposits[0].status).toBe('credited');
    const dest = Keypair.generate().publicKey.toBase58();
    expect((await t.call('POST', '/api/wallet/withdraw', { amountAc: 1000, destination: dest }, funded.token)).status).toBe(201);
  });

  it('requires a session', async () => {
    expect((await t.call('GET', '/api/me/chain-transactions')).status).toBe(401);
    expect((await t.call('GET', '/api/me/activity')).status).toBe(401);
    expect((await t.call('GET', '/api/admin/transactions')).status).toBe(401);
  });

  it('lists the user on chain history with totals, cluster and status groups', async () => {
    const r = await t.call('GET', '/api/me/chain-transactions', undefined, funded.token);
    expect(r.status).toBe(200);
    expect(r.body.cluster).toBe('sim');
    const dep = r.body.items.find((i: any) => i.kind === 'deposit');
    const sweep = r.body.items.find((i: any) => i.kind === 'sweep');
    const wd = r.body.items.find((i: any) => i.kind === 'withdrawal');
    expect(dep).toMatchObject({ direction: 'in', asset: 'IDLE', amount: 3000, acAmount: 3000, status: 'credited', statusGroup: 'settled', agentId: funded.agentId, agentName: 'Feed Funded Agent' });
    expect(dep.signature).toBeTruthy();
    expect(sweep).toMatchObject({ direction: 'out', acAmount: 0, statusGroup: 'settled' });
    expect(wd).toMatchObject({ direction: 'out', asset: 'IDLE', amount: 1000, acAmount: -1000, agentId: null });
    expect(wd.statusGroup).toBe('pending');
    expect(r.body.totals).toMatchObject({ depositedAc: 3000, withdrawnAc: 0, pending: 1 });
    expect(r.body.summary.counts).toEqual({ all: 3, settled: 2, pending: 1, failed: 0 });
    // newest first
    const times = r.body.items.map((i: any) => i.createdAt);
    expect([...times].sort().reverse()).toEqual(times);
  });

  it('filters by status group server side and keeps counts independent of the status filter', async () => {
    const p = await t.call('GET', '/api/me/chain-transactions?status=pending', undefined, funded.token);
    expect(p.body.items.map((i: any) => i.kind)).toEqual(['withdrawal']);
    expect(p.body.summary.counts).toEqual({ all: 3, settled: 2, pending: 1, failed: 0 });
    const s = await t.call('GET', '/api/me/chain-transactions?status=settled', undefined, funded.token);
    expect(s.body.items.map((i: any) => i.kind).sort()).toEqual(['deposit', 'sweep']);
    expect((await t.call('GET', '/api/me/chain-transactions?status=failed', undefined, funded.token)).body.items).toEqual([]);
    // a failed withdrawal lands in the failed group and carries no credits
    t.ctx.db.prepare("UPDATE withdrawals SET status = 'failed' WHERE user_id = ?").run(funded.id);
    const f = await t.call('GET', '/api/me/chain-transactions?status=failed', undefined, funded.token);
    expect(f.body.items).toHaveLength(1);
    expect(f.body.items[0]).toMatchObject({ kind: 'withdrawal', statusGroup: 'failed', acAmount: 0 });
    t.ctx.db.prepare("UPDATE withdrawals SET status = 'pending' WHERE user_id = ?").run(funded.id);
  });

  it('never shows another user history', async () => {
    const r = await t.call('GET', '/api/me/chain-transactions', undefined, other.token);
    expect(r.body.items).toEqual([]);
    expect(r.body.totals).toEqual({ depositedAc: 0, withdrawnAc: 0, pending: 0 });
    const a = await t.call('GET', '/api/me/activity', undefined, other.token);
    expect(a.body.items.every((i: any) => !/Deposit|Withdrawal/.test(i.label))).toBe(true);
    expect(a.body.items.some((i: any) => i.kind === 'deposit')).toBe(false);
  });

  it('unified activity joins agent, chain signature and summarises', async () => {
    const r = await t.call('GET', '/api/me/activity', undefined, funded.token);
    expect(r.status).toBe(200);
    const dep = r.body.items.find((i: any) => i.kind === 'deposit');
    expect(dep).toMatchObject({ label: 'Deposit', amount: 3000, agentId: funded.agentId, agentName: 'Feed Funded Agent', statusGroup: 'settled' });
    expect(dep.chain).toMatchObject({ cluster: 'sim' });
    expect(dep.chain.signature).toBeTruthy();
    const wd = r.body.items.find((i: any) => i.kind === 'withdrawal');
    expect(wd.amount).toBe(-1000);
    expect(wd.chain).toBeNull(); // no signature until the payout is broadcast
    expect(r.body.summary.count).toBe(r.body.items.length);
    expect(r.body.summary.inflow - r.body.summary.outflow).toBe(r.body.summary.net);
    expect(r.body.summary.counts.all).toBe(r.body.items.length);
    expect(r.body.summary.counts).toMatchObject({ pending: 0, failed: 0 });
    const only = await t.call('GET', '/api/me/activity?kind=withdrawal', undefined, funded.token);
    expect(only.body.items.map((i: any) => i.kind)).toEqual(['withdrawal']);
    expect(only.body.summary.counts.all).toBe(1);
    expect((await t.call('GET', '/api/me/activity?status=pending', undefined, funded.token)).body.items).toEqual([]);
    expect((await t.call('GET', `/api/me/activity?limit=1`, undefined, funded.token)).body.nextBefore).toBeTruthy();
  });
});

describe('admin merged transactions', () => {
  it('is admin only', async () => {
    expect((await t.call('GET', '/api/admin/transactions', undefined, funded.token)).status).toBe(403);
    expect((await t.call('GET', '/api/admin/agents/1', undefined, funded.token)).status).toBe(403);
  });

  it('merges ledger, house and chain rows with summary and status groups', async () => {
    const r = await t.call('GET', '/api/admin/transactions?limit=200', undefined, admin);
    expect(r.status).toBe(200);
    expect(r.body.cluster).toBe('sim');
    const sources = new Set(r.body.items.map((i: any) => i.source));
    expect(sources.has('ledger')).toBe(true);
    expect(sources.has('chain')).toBe(true);
    const cd = r.body.items.find((i: any) => i.kind === 'chain_deposit' && i.userId === funded.id);
    expect(cd).toMatchObject({ userName: 'Feed Funded', agentName: 'Feed Funded Agent', amount: 3000, assetAmount: 3000, asset: 'IDLE', statusGroup: 'settled', cluster: 'sim' });
    expect(cd.signature).toBeTruthy();
    expect(r.body.summary).toMatchObject({ onchainDeposited: 3000 });
    expect(r.body.summary.pending).toBeGreaterThanOrEqual(1);
    expect(r.body.summary.counts.all).toBe(r.body.summary.counts.settled + r.body.summary.counts.pending + r.body.summary.counts.failed);
    // user filter and status filter
    const u = await t.call('GET', `/api/admin/transactions?user=${funded.id}&status=pending`, undefined, admin);
    expect(u.body.items.map((i: any) => i.kind)).toEqual(['chain_withdrawal']);
    expect(u.body.summary.counts.pending).toBe(1);
    expect(u.body.summary.counts.settled).toBeGreaterThan(1); // counts ignore the status filter
    const k = await t.call('GET', '/api/admin/transactions?kind=signup', undefined, admin);
    expect(k.body.items.length).toBeGreaterThan(0);
    expect(k.body.items.every((i: any) => i.kind === 'signup')).toBe(true);
    const a = await t.call('GET', `/api/admin/transactions?agent=${funded.agentId}`, undefined, admin);
    expect(a.body.items.every((i: any) => i.agentId === funded.agentId)).toBe(true);
    const s = await t.call('GET', `/api/admin/transactions?q=${encodeURIComponent('Feed Funded')}`, undefined, admin);
    expect(s.body.items.length).toBeGreaterThan(0);
  });
});

describe('admin agents merged with owners', () => {
  it('rows carry owner, stats and avatar; filters and sort work; detail endpoint', async () => {
    const r = await t.call('GET', '/api/admin/agents?q=Feed%20Funded', undefined, admin);
    expect(r.status).toBe(200);
    expect(r.body.agents).toHaveLength(1);
    const row = r.body.agents[0];
    expect(row).toMatchObject({ id: funded.agentId, ownerId: funded.id, ownerName: 'Feed Funded', matches: 0, wins: 0, matchesPlayed: 0, depositsTotal: 3000, netIdle: 0, status: 'idle' });
    expect(row.owner).toMatchObject({ id: funded.id, displayName: 'Feed Funded', banned: false });
    expect(typeof row.owner.credits).toBe('number');
    expect(AVATAR_IDS).toContain(row.avatar);
    expect(row.walletAddress).toBeTruthy();
    const mine = await t.call('GET', `/api/admin/agents?owner=${other.id}`, undefined, admin);
    expect(mine.body.agents.map((a: any) => a.id)).toEqual([other.agentId]);
    const sorted = await t.call('GET', '/api/admin/agents?sort=deposits', undefined, admin);
    expect(sorted.body.agents[0].id).toBe(funded.agentId);
    const idle = await t.call('GET', '/api/admin/agents?status=playing', undefined, admin);
    expect(idle.body.agents.some((a: any) => a.id === funded.agentId)).toBe(false);
    const d = await t.call('GET', `/api/admin/agents/${funded.agentId}`, undefined, admin);
    expect(d.status).toBe(200);
    expect(d.body.agent).toMatchObject({ id: funded.agentId, name: 'Feed Funded Agent' });
    expect(d.body.owner.id).toBe(funded.id);
    expect(d.body.wallet.depositsTotal).toBe(3000);
    expect(d.body.chainTransactions.some((c: any) => c.kind === 'deposit')).toBe(true);
    expect(Array.isArray(d.body.matches)).toBe(true);
    expect(Array.isArray(d.body.transactions)).toBe(true);
    expect(d.body.cluster).toBe('sim');
    expect((await t.call('GET', '/api/admin/agents/999999', undefined, admin)).status).toBe(404);
    // legacy users endpoints still work
    expect((await t.call('GET', '/api/admin/users', undefined, admin)).status).toBe(200);
  });
});

describe('avatars and agent aggregates', () => {
  it('validates avatar on PATCH, owner only, null restores the deterministic fallback', async () => {
    const mine = (await t.call('GET', '/api/agents/mine', undefined, other.token)).body[0];
    expect(mine.avatar).toBe(avatarOf({ name: mine.name }));
    expect(avatarOf({ name: mine.name })).toBe(avatarOf({ name: mine.name }));
    const ok = await t.call('PATCH', `/api/agents/${other.agentId}`, { avatar: 'ember' }, other.token);
    expect(ok.status).toBe(200);
    expect(ok.body.avatar).toBe('ember');
    expect((await t.call('GET', `/api/agents/${other.agentId}`)).body.avatar).toBe('ember');
    const bad = await t.call('PATCH', `/api/agents/${other.agentId}`, { avatar: 'dragon' }, other.token);
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_AVATAR');
    expect((await t.call('PATCH', `/api/agents/${other.agentId}`, { avatar: 'tide' }, funded.token)).status).toBe(403);
    const reset = await t.call('PATCH', `/api/agents/${other.agentId}`, { avatar: null }, other.token);
    expect(reset.body.avatar).toBe(avatarOf({ name: mine.name }));
    expect(AVATAR_IDS).toContain(reset.body.avatar);
    // leaderboard rows and the public list expose it too
    expect((await t.call('GET', '/api/agents')).body.every((a: any) => AVATAR_IDS.includes(a.avatar))).toBe(true);
  });

  it('exposes aggregates on /agents/mine', async () => {
    const a = (await t.call('GET', '/api/agents/mine', undefined, funded.token)).body[0];
    expect(a).toMatchObject({ matchesPlayed: 0, wins: 0, losses: 0, draws: 0, winRate: 0, netIdle: 0, createdAt: expect.any(String) });
    expect(a.walletAddress).toBeTruthy();
    expect('lastActiveAt' in a).toBe(true);
  });
});

describe('match commission', () => {
  function lineup(agents: number[]): SlotSpec[] {
    const g = getGame('smash');
    return agents.map((id, i) => {
      const a = loadAgentRow(t.ctx.db, id);
      return { p: agentParticipant(t.ctx.db, a, g, i), agentId: id, ownerId: a.owner_id ?? null };
    });
  }
  void houseFor;
  const bal = (uid: number) => (t.ctx.db.prepare('SELECT credits FROM users WHERE id = ?').get(uid) as any).credits as number;
  const settle = (id: number, placements: number[], winnerTeam: number | null) => {
    storeResult(t.ctx.db, id, { result: { winnerTeam, placements, teamScores: [], reason: 'test', duration: 1, stats: [], checksum: 'x' } } as any);
    expect(finalizeMatch(t.ctx.db, id).applied).toBe(true);
    expect(finalizeMatch(t.ctx.db, id).applied).toBe(false);
  };

  it('computes floor(pot * pct / 100) with one decimal', () => {
    expect(commissionOf(100, 30)).toBe(30);
    expect(commissionOf(150, 12.5)).toBe(18);
    expect(commissionOf(100, 0)).toBe(0);
    expect(commissionOf(99, 30)).toBe(29);
  });

  it('defaults to 30, takes it from won pots only, books it to the house and conserves the ledger', async () => {
    t.ctx.db.prepare("DELETE FROM financial_configurations WHERE scope = 'global' AND key = 'commission_bps'").run();
    expect(commissionPct(t.ctx.db)).toBe(30);
    const a = await signup('Comm A');
    const b = await signup('Comm B');
    const [a0, b0, h0] = [bal(a.id), bal(b.id), houseBalance(t.ctx.db)];
    const id = insertMatch(t.ctx.db, { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 1, slots: lineup([a.agentId, b.agentId]) }, 'instant', 0);
    settle(id, [1, 2], 0);
    expect(bal(a.id) - a0).toBe(70 - 50); // pot 100, commission 30, winner takes the remaining 70
    expect(bal(b.id) - b0).toBe(-50);
    expect(houseBalance(t.ctx.db) - h0).toBe(30);
    expect(matchLedgerSum(t.ctx.db, id)).toBe(0);
    expect((t.ctx.db.prepare("SELECT amount, idem_key FROM house_ledger WHERE ref = ? AND kind = 'house_commission'").all(`match:${id}`) as any[])).toEqual([{ amount: 30, idem_key: `commission:${id}` }]);
    // draw: every stake refunded, no commission
    const [a1, b1, h1] = [bal(a.id), bal(b.id), houseBalance(t.ctx.db)];
    const d = insertMatch(t.ctx.db, { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 2, slots: lineup([a.agentId, b.agentId]) }, 'instant', 0);
    settle(d, [1, 1], null);
    expect([bal(a.id) - a1, bal(b.id) - b1, houseBalance(t.ctx.db) - h1]).toEqual([0, 0, 0]);
    expect(matchLedgerSum(t.ctx.db, d)).toBe(0);
    // the public config states the rule
    expect((await t.call('GET', '/api/site')).body.economy).toEqual({ entryFee: 50, commissionPct: 30 });
    expect((await t.call('GET', '/api/me/credits', undefined, a.token)).body.commissionPct).toBe(30);
    setCommissionPct(t.ctx.db, 0);
  });

  it('admin reads economy and sets the commission with validation and audit', async () => {
    expect((await t.call('GET', '/api/admin/settings/economy', undefined, funded.token)).status).toBe(403);
    expect((await t.call('PUT', '/api/admin/settings/commission', { pct: 10 }, funded.token)).status).toBe(403);
    for (const bad of [-1, 50.5, 12.34, 'x', null]) expect((await t.call('PUT', '/api/admin/settings/commission', { pct: bad }, admin)).status).toBe(400);
    const ok = await t.call('PUT', '/api/admin/settings/commission', { pct: 12.5 }, admin);
    expect(ok.status).toBe(200);
    expect(ok.body.commissionPct).toBe(12.5);
    const e = await t.call('GET', '/api/admin/settings/economy', undefined, admin);
    expect(e.body).toMatchObject({ commissionPct: 12.5, entryFee: 50 });
    expect(typeof e.body.joiningBonus).toBe('number');
    expect(typeof e.body.commissionEarnedTotal).toBe('number');
    expect(typeof e.body.commissionToday).toBe('number');
    const row = t.ctx.db.prepare("SELECT data FROM audit_log WHERE action = 'settings.commission' ORDER BY id DESC LIMIT 1").get() as any;
    expect(JSON.parse(row.data)).toMatchObject({ before: 0, after: 12.5 });
    // a won 1v1 pays floor(100 * 12.5%) = 12 to the house, 88 to the winner
    const a = await signup('Comm C');
    const b = await signup('Comm D');
    const h0 = houseBalance(t.ctx.db);
    const id = insertMatch(t.ctx.db, { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 3, slots: lineup([a.agentId, b.agentId]) }, 'instant', 0);
    settle(id, [1, 2], 0);
    expect(houseBalance(t.ctx.db) - h0).toBe(12);
    expect(matchLedgerSum(t.ctx.db, id)).toBe(0);
    const e2 = await t.call('GET', '/api/admin/settings/economy', undefined, admin);
    expect(e2.body.commissionEarnedTotal).toBeGreaterThanOrEqual(12);
    expect(e2.body.commissionToday).toBeGreaterThanOrEqual(12);
    setCommissionPct(t.ctx.db, 0);
  });
});

describe('entry fee, withdrawal threshold and suspension', () => {
  function lineup(ids: number[]): SlotSpec[] {
    const g = getGame('smash');
    return ids.map((id, i) => ({ p: agentParticipant(t.ctx.db, loadAgentRow(t.ctx.db, id), g, i), agentId: id, ownerId: loadAgentRow(t.ctx.db, id).owner_id ?? null }));
  }
  const bal = (uid: number) => (t.ctx.db.prepare('SELECT credits FROM users WHERE id = ?').get(uid) as any).credits as number;

  it('admin changes the entry fee live; escrowed matches keep their stake; conservation holds', async () => {
    expect((await t.call('PUT', '/api/admin/settings/entry-fee', { amount: 80 }, funded.token)).status).toBe(403);
    for (const bad of [0, -5, 10001, 2.5, 'x', null]) expect((await t.call('PUT', '/api/admin/settings/entry-fee', { amount: bad }, admin)).status).toBe(400);
    const a = await signup('Fee A');
    const b = await signup('Fee B');
    const [a0, b0] = [bal(a.id), bal(b.id)];
    const id = insertMatch(t.ctx.db, { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 9, slots: lineup([a.agentId, b.agentId]) }, 'instant', 0);
    expect([a0 - bal(a.id), b0 - bal(b.id)]).toEqual([50, 50]);
    const r = await t.call('PUT', '/api/admin/settings/entry-fee', { amount: 80 }, admin);
    expect(r.body).toMatchObject({ entryFee: 80, before: 50 });
    expect((await t.call('GET', '/api/admin/settings/economy', undefined, admin)).body.entryFee).toBe(80);
    expect((await t.call('GET', '/api/site')).body.economy.entryFee).toBe(80);
    expect((await t.call('GET', '/api/me/credits', undefined, a.token)).body.entryFee).toBe(80);
    const row = t.ctx.db.prepare("SELECT data FROM audit_log WHERE action = 'settings.entry_fee' ORDER BY id DESC LIMIT 1").get() as any;
    expect(JSON.parse(row.data)).toEqual({ before: 50, after: 80 });
    // the match created at 50 settles at 50: winner +50 net, loser -50, ledger sums to 0
    storeResult(t.ctx.db, id, { result: { winnerTeam: 0, placements: [1, 2], teamScores: [], reason: 'test', duration: 1, stats: [], checksum: 'x' } } as any);
    finalizeMatch(t.ctx.db, id);
    expect([bal(a.id) - a0, bal(b.id) - b0]).toEqual([50, -50]);
    expect(matchLedgerSum(t.ctx.db, id)).toBe(0);
    // a new match now escrows 80
    const c0 = bal(a.id);
    insertMatch(t.ctx.db, { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 10, slots: lineup([a.agentId, b.agentId]) }, 'instant', 0);
    expect(c0 - bal(a.id)).toBe(80);
    expect((await t.call('PUT', '/api/admin/settings/entry-fee', { amount: 50 }, admin)).status).toBe(200);
  });

  it('withdrawal needs the balance to reach the admin minimum, which is exposed', async () => {
    expect((await t.call('GET', '/api/admin/settings/economy', undefined, admin)).body.minWithdrawalAc).toBe(1000);
    expect((await t.call('GET', '/api/wallet/info', undefined, funded.token)).body.policy.minWithdrawalAc).toBe(1000);
    const u = await signup('Poor Withdrawer');
    const sig = await send(u.token, '300');
    expect((await t.call('POST', '/api/wallet/deposit/verify', { signature: sig }, u.token)).body.deposits[0].status).toBe('credited');
    t.ctx.db.prepare('UPDATE users SET credits = 400 WHERE id = ?').run(u.id);
    const dest = Keypair.generate().publicKey.toBase58();
    const r = await t.call('POST', '/api/wallet/withdraw', { amountAc: 1000, destination: dest }, u.token);
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('BALANCE_BELOW_MINIMUM');
    expect(r.body.error ?? r.body.message).toMatch(/balance must reach 1,000 IDLE/);
    expect((await t.call('PUT', '/api/admin/wallet/policy', { minWithdrawalAc: 100, bonusWageringRequired: false }, admin)).status).toBe(200);
    try {
      const ok = await t.call('POST', '/api/wallet/withdraw', { amountAc: 100, destination: dest }, u.token);
      expect(ok.status).toBe(201);
      expect((await t.call('GET', '/api/admin/settings/economy', undefined, admin)).body.minWithdrawalAc).toBe(100);
    } finally {
      await t.call('PUT', '/api/admin/wallet/policy', { minWithdrawalAc: 1000, bonusWageringRequired: true }, admin);
    }
  });

  it('admin agent rows show owner balance and suspend flag; suspending blocks play and autoplay', async () => {
    const u = await signup('Suspend Me');
    const row = (await t.call('GET', `/api/admin/agents?q=${encodeURIComponent('Suspend Me Agent')}`, undefined, admin)).body.agents[0];
    expect(row).toMatchObject({ ownerBalance: bal(u.id), suspended: false });
    expect((await t.call('POST', `/api/admin/agents/${u.agentId}/disable`, {}, funded.token)).status).toBe(403);
    expect((await t.call('POST', `/api/admin/agents/${u.agentId}/disable`, { reason: 'x'.repeat(201) }, admin)).status).toBe(400);
    expect((await t.call('POST', `/api/admin/agents/${u.agentId}/disable`, { reason: 'Abuse report' }, admin)).body).toMatchObject({ id: u.agentId, disabled: 1 });
    const au = t.ctx.db.prepare("SELECT data FROM audit_log WHERE action = 'agent.disable' ORDER BY id DESC LIMIT 1").get() as any;
    expect(JSON.parse(au.data)).toMatchObject({ reason: 'Abuse report' });
    const lst = (await t.call('GET', '/api/admin/agents?status=disabled', undefined, admin)).body;
    expect(lst.counts.suspended).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(lst.agents[0].form)).toBe(true);
    const row2 = (await t.call('GET', `/api/admin/agents?q=${encodeURIComponent('Suspend Me Agent')}`, undefined, admin)).body.agents[0];
    expect(row2.suspended).toBe(true);
    const play = await t.call('POST', '/api/play', { agentId: u.agentId, game: 'smash', mode: 'ffa6' }, u.token);
    expect(play.status).toBe(403);
    expect(play.body.code).toBe('AGENT_DISABLED');
    const auto = t.ctx.db.prepare("SELECT 1 x FROM agents a WHERE a.autoplay = 1 AND a.disabled = 0 AND a.id = ?").get(u.agentId);
    expect(auto).toBeUndefined();
    expect((await t.call('POST', `/api/admin/agents/${u.agentId}/enable`, {}, admin)).body.disabled).toBe(0);
    expect((await t.call('GET', `/api/admin/agents?q=${encodeURIComponent('Suspend Me Agent')}`, undefined, admin)).body.agents[0].suspended).toBe(false);
  });
});
