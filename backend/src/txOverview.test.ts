/**
 * Admin financial overview: period totals with the previous period, per game segments, wallet segment, bucketed series,
 * the IDLE price and the feed direction and game filters.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

process.env.DEPOSIT_VERIFY_WAIT_SECONDS = '0';
vi.setConfig({ testTimeout: 60_000 });
import { Keypair } from '@solana/web3.js';
import { signup as plainSignup, login, mkAdmin, startTestApp, type TestApp } from './testkit.js';
import { agentParticipant, loadAgentRow } from './agents.js';
import { setCommissionPct } from './credits.js';
import { getGame } from './games.js';
import { finalizeMatch, insertMatch, storeResult, type SlotSpec } from './matches.js';
import { idlePrice, parsePeriod, PRICE_TTL_MS, refreshIdlePrice, resetIdlePriceCache, transactionsOverviewData } from './txOverview.js';

let t: TestApp;
let admin: string;
const addAgent = (userId: number, name: string) => Number(t.ctx.db.prepare("INSERT INTO agents (owner_id, name, kind) VALUES (?, ?, 'builtin')").run(userId, name).lastInsertRowid);
async function signup(name: string) {
  const u = await plainSignup(t, name);
  return { ...u, agentId: addAgent(u.id, `${name} Agent`) };
}
function lineup(agents: number[]): SlotSpec[] {
  const g = getGame('smash');
  return agents.map((id, i) => {
    const a = loadAgentRow(t.ctx.db, id);
    return { p: agentParticipant(t.ctx.db, a, g, i), agentId: id, ownerId: a.owner_id ?? null };
  });
}
function play(agents: number[], placements: number[]) {
  const id = insertMatch(t.ctx.db, { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 7, slots: lineup(agents) }, 'instant', 0);
  storeResult(t.ctx.db, id, { result: { winnerTeam: 0, placements, teamScores: [], reason: 'test', duration: 1, stats: [], checksum: 'x' } } as any);
  expect(finalizeMatch(t.ctx.db, id).applied).toBe(true);
  return id;
}

let a: Awaited<ReturnType<typeof signup>>;
let b: Awaited<ReturnType<typeof signup>>;
let matchId: number;

beforeAll(async () => {
  t = await startTestApp();
  mkAdmin(t);
  admin = await login(t, 'admin@t.local');
  expect((await t.call('POST', '/api/wallet/dev/fund-platform', {}, admin)).status).toBe(200);
  a = await signup('Ovw A');
  b = await signup('Ovw B');
  setCommissionPct(t.ctx.db, 30);
  matchId = play([a.agentId, b.agentId], [1, 2]); // pot 100: commission 30, winner 70
  setCommissionPct(t.ctx.db, 0);
  const sig = (await t.call('POST', '/api/wallet/dev/send', { asset: 'IDLE', amount: '2000' }, a.token)).body.signature as string;
  expect((await t.call('POST', '/api/wallet/deposit/verify', { signature: sig }, a.token)).body.deposits[0].status).toBe('credited');
  const wr = await t.call("POST", "/api/wallet/withdraw", { amountAc: 1000, destination: Keypair.generate().publicKey.toBase58() }, a.token);
  expect(wr.status).toBe(201);
});
afterAll(() => t.close());

describe('admin transactions overview', () => {
  it('is admin only', async () => {
    expect((await t.call('GET', '/api/admin/transactions/overview')).status).toBe(401);
    expect((await t.call('GET', '/api/admin/transactions/overview', undefined, a.token)).status).toBe(403);
  });

  it('parses the period with a weekly default', () => {
    expect(parsePeriod('day')).toBe('day');
    expect(parsePeriod('all')).toBe('all');
    expect(parsePeriod('nope')).toBe('week');
    expect(parsePeriod(undefined)).toBe('week');
  });

  it('returns totals, previous period, segments, wallet, series and price', async () => {
    const r = await t.call('GET', '/api/admin/transactions/overview?period=day', undefined, admin);
    expect(r.status).toBe(200);
    const o = r.body;
    expect(o.period).toBe('day');
    expect(o.cluster).toBe('sim');
    const c = o.totals.current;
    expect(c).toMatchObject({ gamesPlayed: 1, agentsPlayed: 2, paidIn: 100, paidOut: 70, revenue: 30, deposits: 2000, depositCount: 1, withdrawals: 0 });
    expect(c.netWalletFlow).toBe(c.deposits - c.withdrawals);
    expect(c.volume).toBe(c.paidIn + c.paidOut + c.deposits + c.withdrawals);
    // the previous window holds nothing yet
    expect(o.totals.previous).toMatchObject({ gamesPlayed: 0, paidIn: 0, revenue: 0, volume: 0 });
    // ledger conserves: what players paid in equals prizes plus commission for a won match
    expect(c.paidIn).toBe(c.paidOut + c.revenue);
    const smash = o.games.find((g: any) => g.game === 'smash');
    expect(smash).toMatchObject({ gamesPlayed: 1, agentsPlayed: 2, paidIn: 100, paidOut: 70, revenue: 30, volume: 170 });
    expect(smash.agentsActiveNow).toBe(2); // the match finished seconds ago
    expect(o.games[0].game).toBe('smash'); // biggest volume first
    expect(o.games.filter((g: any) => g.game !== 'smash').every((g: any) => g.volume === 0)).toBe(true);
    expect(o.live).toMatchObject({ agentsActiveNow: 2, agentsEverPlayed: 2, activeWindowMinutes: 15 });
    expect(o.wallet).toMatchObject({ deposits: 2000, depositCount: 1, withdrawals: 0, net: 2000, pendingWithdrawals: 1, pendingWithdrawalAc: 1000 });
    expect(o.tournaments).toMatchObject({ entries: 0, paidIn: 0, volume: 0 });
    // hourly buckets ending now, and they add up to the period totals
    expect(o.series.unit).toBe('hour');
    expect(o.series.points).toHaveLength(24);
    const sum = (k: string) => o.series.points.reduce((s: number, p: any) => s + p[k], 0);
    expect(sum('paidIn')).toBe(c.paidIn);
    expect(sum('revenue')).toBe(c.revenue);
    expect(sum('deposits')).toBe(c.deposits);
    expect(sum('volume')).toBe(c.volume);
    expect(o.series.points.at(-1).volume).toBe(c.volume);
    // the price never blocks the response: the first call may answer before any quote landed (null), later calls read the cache
    expect(o.price).toHaveProperty('usd');
    await refreshIdlePrice();
    const again = (await t.call('GET', '/api/admin/transactions/overview?period=day', undefined, admin)).body;
    // test networks quote the configured fixed IDLE price
    expect(again.price.usd).toBeGreaterThan(0);
    expect(again.price.source).toBe('test-fixed');
  });

  it('IDLE price: answers immediately from a 60 s cache and refreshes in the background when stale', async () => {
    resetIdlePriceCache();
    const first = idlePrice();
    expect(first.usd).toBeNull(); // nothing cached yet, and no waiting on the network
    const landed = await refreshIdlePrice(); // the background refresh the first call started
    expect(landed.usd).toBeGreaterThan(0);
    const t0 = Date.now();
    expect(idlePrice(t0).usd).toBe(landed.usd);
    // stale: still served at once (stale while revalidate), and a refresh is kicked off
    expect(idlePrice(t0 + PRICE_TTL_MS + 1).usd).toBe(landed.usd);
    expect((await refreshIdlePrice()).usd).toBe(landed.usd);
  });

  it('completed withdrawals count; the all time view has no previous period', async () => {
    t.ctx.db.prepare("UPDATE withdrawals SET status = 'completed', completed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id = ?").run(a.id);
    const o = (await t.call('GET', '/api/admin/transactions/overview?period=all', undefined, admin)).body;
    expect(o.totals.previous).toBeNull();
    expect(o.range.from).toBeNull();
    expect(o.totals.current).toMatchObject({ withdrawals: 1000, withdrawalCount: 1, netWalletFlow: 1000 });
    expect(o.wallet.pendingWithdrawals).toBe(0);
    expect(o.series.unit).toBe('day');
    expect(o.series.points.reduce((s: number, p: any) => s + p.volume, 0)).toBe(o.totals.current.volume);
  });

  it('moves activity into the previous period and excludes demo accounts', () => {
    const later = Date.now() + 2 * 86_400_000;
    const w = transactionsOverviewData(t.ctx.db, 'day', later);
    expect(w.totals.current.paidIn).toBe(0);
    expect(w.totals.previous).toMatchObject({ paidIn: 0 }); // 2 days later, the match is older than both windows
    const wk = transactionsOverviewData(t.ctx.db, 'week', later);
    expect(wk.totals.current.paidIn).toBe(100);
    t.ctx.db.prepare('UPDATE users SET is_demo = 1 WHERE id IN (?, ?)').run(a.id, b.id);
    t.ctx.db.prepare('UPDATE agents SET is_demo = 1 WHERE id IN (?, ?)').run(a.agentId, b.agentId);
    t.ctx.db.prepare('UPDATE matches SET is_demo = 1 WHERE id = ?').run(matchId);
    const d = transactionsOverviewData(t.ctx.db, 'day');
    expect(d.totals.current).toMatchObject({ gamesPlayed: 0, agentsPlayed: 0, paidIn: 0, revenue: 0, deposits: 0, volume: 0 });
    expect(d.live.agentsActiveNow).toBe(0);
    t.ctx.db.prepare('UPDATE users SET is_demo = 0 WHERE id IN (?, ?)').run(a.id, b.id);
    t.ctx.db.prepare('UPDATE agents SET is_demo = 0 WHERE id IN (?, ?)').run(a.agentId, b.agentId);
    t.ctx.db.prepare('UPDATE matches SET is_demo = 0 WHERE id = ?').run(matchId);
  });
});

describe('admin feed direction and game filters', () => {
  it('pay-ins are entries and deposits, pay-outs are prizes, refunds and withdrawals', async () => {
    const i = (await t.call('GET', '/api/admin/transactions?dir=in&limit=200', undefined, admin)).body;
    expect(i.items.length).toBeGreaterThan(0);
    expect(i.items.every((x: any) => ['match_entry', 'deposit', 'chain_deposit'].includes(x.kind))).toBe(true);
    expect(i.items.some((x: any) => x.kind === 'chain_deposit')).toBe(true);
    expect(i.summary.counts.all).toBe(i.items.length);
    const o = (await t.call('GET', '/api/admin/transactions?dir=out&limit=200', undefined, admin)).body;
    expect(o.items.every((x: any) => ['match_payout', 'withdrawal', 'chain_withdrawal'].includes(x.kind))).toBe(true);
    expect(o.items.some((x: any) => x.kind === 'chain_withdrawal')).toBe(true);
    // a kind outside the direction yields nothing
    expect((await t.call('GET', '/api/admin/transactions?dir=in&kind=match_payout', undefined, admin)).body.items).toEqual([]);
  });

  it('filters by game across player and house rows and carries avatars', async () => {
    const g = (await t.call('GET', '/api/admin/transactions?game=smash&limit=200', undefined, admin)).body;
    expect(g.items.length).toBeGreaterThan(0);
    expect(g.items.every((x: any) => x.game === 'smash')).toBe(true);
    // house rows are not in the main feed: they have their own (scope=house)
    expect(g.items.some((x: any) => x.source === 'house')).toBe(false);
    const h = (await t.call('GET', '/api/admin/transactions?game=smash&limit=200&scope=house', undefined, admin)).body;
    expect(h.items.every((x: any) => x.source === 'house' && x.game === 'smash')).toBe(true);
    expect(h.items.some((x: any) => x.kind === 'house_commission' && x.matchId === matchId)).toBe(true);
    const entry = g.items.find((x: any) => x.kind === 'match_entry' && x.agentId === a.agentId);
    expect(entry).toBeTruthy();
    expect('agentAvatar' in entry).toBe(true);
    expect((await t.call('GET', '/api/admin/transactions?game=chess', undefined, admin)).body.items).toEqual([]);
  });
});
