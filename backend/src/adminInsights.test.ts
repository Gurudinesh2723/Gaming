/** Admin console insights: period view reconciles with the transactions overview, agent facets, agent performance, economy analytics. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000 });
import { signup as plainSignup, login, mkAdmin, startTestApp, type TestApp } from './testkit.js';
import { agentAggregates, agentParticipant, loadAgentRow } from './agents.js';
import { setCommissionPct } from './credits.js';
import { getGame } from './games.js';
import { finalizeMatch, insertMatch, storeResult, type SlotSpec } from './matches.js';
import { transactionsOverviewData } from './txOverview.js';
import { agentFacets, agentIdsFor, parseInsightPeriod } from './adminInsights.js';

let t: TestApp;
let admin: string;
const addAgent = (userId: number, name: string) => Number(t.ctx.db.prepare("INSERT INTO agents (owner_id, name, kind) VALUES (?, ?, 'builtin')").run(userId, name).lastInsertRowid);
async function signup(name: string) {
  const u = await plainSignup(t, name);
  return { ...u, agentId: addAgent(u.id, `${name} Agent`) };
}
function play(agents: number[], placements: number[]) {
  const g = getGame('smash');
  const slots: SlotSpec[] = agents.map((id, i) => { const a = loadAgentRow(t.ctx.db, id); return { p: agentParticipant(t.ctx.db, a, g, i), agentId: id, ownerId: a.owner_id ?? null }; });
  const id = insertMatch(t.ctx.db, { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 7, slots }, 'instant', 0);
  storeResult(t.ctx.db, id, { result: { winnerTeam: 0, placements, teamScores: [], reason: 'test', duration: 1, stats: [], checksum: 'x' } } as any);
  expect(finalizeMatch(t.ctx.db, id).applied).toBe(true);
  return id;
}

let a: Awaited<ReturnType<typeof signup>>;
let b: Awaited<ReturnType<typeof signup>>;

beforeAll(async () => {
  t = await startTestApp();
  mkAdmin(t);
  admin = await login(t, 'admin@t.local');
  a = await signup('Ins A');
  b = await signup('Ins B');
  setCommissionPct(t.ctx.db, 30);
  play([a.agentId, b.agentId], [1, 2]); // pot 100: commission 30, winner 70
  play([a.agentId, b.agentId], [1, 2]);
});
afterAll(() => t.close());

describe('admin insights', () => {
  it('is admin only', async () => {
    for (const p of ['/api/admin/insights/overview', '/api/admin/insights/economy', '/api/admin/insights/agents/facets']) {
      expect((await t.call('GET', p)).status).toBe(401);
      expect((await t.call('GET', p, undefined, a.token)).status).toBe(403);
    }
  });

  it('parses the period with a 7 day default', () => {
    expect(parseInsightPeriod('24h')).toBe('24h');
    expect(parseInsightPeriod('90d')).toBe('90d');
    expect(parseInsightPeriod('x')).toBe('7d');
  });

  it('overview totals reconcile with the transactions overview and the series', async () => {
    const r = await t.call('GET', '/api/admin/insights/overview?period=24h', undefined, admin);
    expect(r.status).toBe(200);
    const c = r.body.current;
    const tx = transactionsOverviewData(t.ctx.db, 'day').totals.current;
    expect(c.revenue).toBe(60);
    expect(c.revenue).toBe(tx.revenue);
    expect(c.paidIn).toBe(tx.paidIn);
    expect(c.paidOut).toBe(tx.paidOut);
    expect(c).toMatchObject({ matches: 2, activePlayers: 2, activeAgents: 2, signups: 2, entries: 4 });
    expect(r.body.series).toHaveLength(24);
    const sum = (k: string) => r.body.series.reduce((s: number, p: any) => s + p[k], 0);
    expect(sum('revenue')).toBe(c.revenue);
    expect(sum('paidIn')).toBe(c.paidIn);
    expect(sum('matches')).toBe(c.matches);
    expect(r.body.previous.revenue).toBe(0);
    // admins never count as players
    expect(r.body.players.total).toBe(2);
  });

  it('agent facets and id filters', () => {
    t.ctx.db.prepare('UPDATE agents SET autoplay = 0 WHERE id = ?').run(b.agentId);
    t.ctx.db.prepare("UPDATE users SET banned_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(a.id);
    const f = agentFacets(t.ctx.db);
    expect(f.nocode).toBeGreaterThanOrEqual(2);
    expect(f.autoplayOff).toBe(1);
    expect(f.ownerBanned).toBe(1);
    expect(agentIdsFor(t.ctx.db, 'autoplayOff')).toEqual([b.agentId]);
    expect(agentIdsFor(t.ctx.db, 'ownerBanned')).toEqual([a.agentId]);
    t.ctx.db.prepare('UPDATE users SET banned_at = NULL WHERE id = ?').run(a.id);
  });

  it('agent performance matches the aggregates', async () => {
    const r = await t.call('GET', `/api/admin/insights/agents/${a.agentId}`, undefined, admin);
    expect(r.status).toBe(200);
    const agg = agentAggregates(t.ctx.db, [a.agentId]).get(a.agentId)!;
    const days = r.body.days as any[];
    expect(days).toHaveLength(30);
    expect(days.reduce((s, d) => s + d.matches, 0)).toBe(agg.matchesPlayed);
    expect(days.reduce((s, d) => s + d.wins, 0)).toBe(agg.wins);
    expect(days.reduce((s, d) => s + d.net, 0)).toBe(agg.netIdle);
    expect((await t.call('GET', '/api/admin/insights/agents/999999', undefined, admin)).status).toBe(404);
  });

  it('agent net IDLE comes from the ledger: an entry charged on a match that never settled (null credit_delta) still counts', async () => {
    // A finished match whose entries were escrowed but never settled: credit_delta stays NULL on both slots (live DB match #837).
    const g = getGame('smash');
    const slots: SlotSpec[] = [a.agentId, b.agentId].map((id, i) => { const x = loadAgentRow(t.ctx.db, id); return { p: agentParticipant(t.ctx.db, x, g, i), agentId: id, ownerId: x.owner_id ?? null }; });
    const mid = insertMatch(t.ctx.db, { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 9, slots }, 'instant', 0);
    storeResult(t.ctx.db, mid, { result: { winnerTeam: 0, placements: [1, 2], teamScores: [], reason: 'test', duration: 1, stats: [], checksum: 'x' } } as any);
    expect((t.ctx.db.prepare('SELECT credit_delta d FROM match_participants WHERE match_id = ? AND agent_id = ?').get(mid, a.agentId) as any).d).toBeNull();
    expect((t.ctx.db.prepare("SELECT amount FROM credit_tx WHERE ref = ? AND kind = 'match_entry' AND user_id = ?").get(`match:${mid}`, a.id) as any).amount).toBe(-50);

    const ledger = (t.ctx.db.prepare(`SELECT COALESCE(SUM(amount), 0) s FROM credit_tx WHERE user_id = ? AND kind IN ('match_entry','match_payout','match_refund','tournament_entry','tournament_prize','tournament_refund')`).get(a.id) as any).s as number;
    const deltas = (t.ctx.db.prepare('SELECT COALESCE(SUM(credit_delta), 0) s FROM match_participants WHERE agent_id = ?').get(a.agentId) as any).s as number;
    expect(ledger).toBe(deltas - 50); // the unsettled entry is only in the ledger
    const agg = agentAggregates(t.ctx.db, [a.agentId]).get(a.agentId)!;
    expect(agg.netIdle).toBe(ledger);
    expect(agg.matchesPlayed).toBe(3);
    expect(agg.wins).toBe(3);
    // every surface agrees: the full scan path, the player's agents, the dashboard insights, the admin directory, detail and performance
    expect(agentAggregates(t.ctx.db).get(a.agentId)!.netIdle).toBe(ledger);
    const mine = await t.call('GET', '/api/agents/mine', undefined, a.token);
    expect(mine.body.find((x: any) => x.id === a.agentId).netIdle).toBe(ledger);
    const ins = await t.call('GET', '/api/me/insights', undefined, a.token);
    expect(ins.body.agents.find((x: any) => x.id === a.agentId).net).toBe(ledger);
    const dir = await t.call('GET', '/api/admin/agents?limit=200', undefined, admin);
    expect(dir.body.agents.find((x: any) => x.id === a.agentId).netIdle).toBe(ledger);
    const sorted = await t.call('GET', '/api/admin/agents?sort=netIdle&limit=200', undefined, admin);
    expect(sorted.body.agents.find((x: any) => x.id === a.agentId).netIdle).toBe(ledger);
    const det = await t.call('GET', `/api/admin/agents/${a.agentId}`, undefined, admin);
    expect(det.body.agent.netIdle).toBe(ledger);
    const perf = await t.call('GET', `/api/admin/insights/agents/${a.agentId}`, undefined, admin);
    expect(perf.body.days.reduce((s: number, d: any) => s + d.net, 0)).toBe(ledger);
    expect(perf.body.byGame.reduce((s: number, x: any) => s + x.net, 0)).toBe(ledger);
    // the directory form strip reads the stored winner (newest first)
    expect(dir.body.agents.find((x: any) => x.id === a.agentId).form).toEqual(['W', 'W', 'W']);
    expect(dir.body.agents.find((x: any) => x.id === b.agentId).form).toEqual(['L', 'L', 'L']);
  });

  it('matches.winner_team follows the stored result (draws are NULL)', () => {
    const g = getGame('smash');
    const slots: SlotSpec[] = [a.agentId, b.agentId].map((id, i) => { const x = loadAgentRow(t.ctx.db, id); return { p: agentParticipant(t.ctx.db, x, g, i), agentId: id, ownerId: x.owner_id ?? null }; });
    const mid = insertMatch(t.ctx.db, { game: 'smash', mode: 'ffa6', kind: 'benchmark', seed: 3, slots }, 'instant', 0);
    const w = () => (t.ctx.db.prepare('SELECT winner_team w FROM matches WHERE id = ?').get(mid) as any).w;
    expect(w()).toBeNull();
    storeResult(t.ctx.db, mid, { result: { winnerTeam: 1, placements: [2, 1], teamScores: [], reason: 'test', duration: 1, stats: [], checksum: 'x' } } as any);
    expect(w()).toBe(1);
    storeResult(t.ctx.db, mid, { result: { winnerTeam: null, placements: [1, 1], teamScores: [], reason: 'test', duration: 1, stats: [], checksum: 'x' } } as any);
    expect(w()).toBeNull();
  });

  it('real accounts feed drops demo users and pages correctly', async () => {
    const all = await t.call('GET', '/api/admin/transactions?limit=100', undefined, admin);
    expect(all.body.items.some((x: any) => x.userId === b.id)).toBe(true);
    t.ctx.db.prepare('UPDATE users SET is_demo = 1 WHERE id = ?').run(b.id);
    try {
      const r = await t.call('GET', '/api/admin/insights/transactions?limit=100', undefined, admin);
      expect(r.status).toBe(200);
      expect(r.body.realOnly).toBe(true);
      expect(r.body.items.length).toBeGreaterThan(0);
      expect(r.body.items.some((x: any) => x.userId === b.id)).toBe(false);
      expect(r.body.items.some((x: any) => x.userId === a.id)).toBe(true);
      const p1 = await t.call('GET', '/api/admin/insights/transactions?limit=2', undefined, admin);
      expect(p1.body.items).toHaveLength(2);
      const p2 = await t.call('GET', `/api/admin/insights/transactions?limit=2&before=${encodeURIComponent(p1.body.nextBefore)}`, undefined, admin);
      for (const x of p2.body.items) expect(x.createdAt <= p1.body.items[1].createdAt).toBe(true);

      // the console's filter runs in SQL on the main feed: status counts stay and match the real rows exactly
      const real = await t.call('GET', '/api/admin/transactions?limit=200&real=1', undefined, admin);
      expect(real.status).toBe(200);
      expect(real.body.realOnly).toBe(true);
      expect(real.body.items.some((x: any) => x.userId === b.id)).toBe(false);
      expect(real.body.summary.counts.all).toBe(real.body.items.length);
      expect(real.body.summary.counts.all).toBeLessThan(all.body.summary.counts.all);
      const everyReal = real.body.items.map((x: any) => x.id);
      const pages: string[] = [];
      let before: string | null = null;
      for (let i = 0; i < 50; i++) {
        const r: any = await t.call('GET', `/api/admin/transactions?limit=3&real=1${before ? `&before=${encodeURIComponent(before)}` : ''}`, undefined, admin);
        expect(r.body.summary.counts.all).toBe(real.body.summary.counts.all);
        pages.push(...r.body.items.map((x: any) => x.id));
        before = r.body.nextBefore;
        if (!before) break;
      }
      expect(new Set(pages).size).toBe(pages.length);
      expect(pages.length).toBeGreaterThan(0);
      for (const id of pages) expect(everyReal).toContain(id);
    } finally {
      t.ctx.db.prepare('UPDATE users SET is_demo = 0 WHERE id = ?').run(b.id);
    }
  });

  it('economy: circulation reconciles with balances and settings changes are listed', async () => {
    expect((await t.call('PUT', '/api/admin/settings/commission', { pct: 25 }, admin)).status).toBe(200);
    const r = await t.call('GET', '/api/admin/insights/economy', undefined, admin);
    expect(r.status).toBe(200);
    const e = r.body;
    const held = (t.ctx.db.prepare("SELECT SUM(credits) s FROM users WHERE is_demo = 0 AND role != 'admin'").get() as any).s;
    expect(e.players.circulation).toBe(held);
    expect(e.days.at(-1).circulation).toBe(held);
    expect(e.house.commissionTotal).toBe(90); // two settled matches + the one still open: commission is the platform's from the start
    expect(e.settings.commissionPct).toBe(25);
    expect(e.history[0]).toMatchObject({ action: 'settings.commission', before: 30, after: 25 });
  });
});
