/**
 * Player insights: every figure reconciles with the ledger and the match records.
 * net P/L = sum of play ledger rows; per game, per agent and per day nets sum to it; W/L/D come from finished matches.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000 });
import { signup as plainSignup, startTestApp, type TestApp } from './testkit.js';
import { agentParticipant, loadAgentRow } from './agents.js';
import { getGame } from './games.js';
import { finalizeMatch, insertMatch, storeResult, type SlotSpec } from './matches.js';
import { PLAY_KINDS, playerInsights } from './playerInsights.js';

let t: TestApp;
const addAgent = (userId: number, name: string) => Number(t.ctx.db.prepare("INSERT INTO agents (owner_id, name, kind) VALUES (?, ?, 'builtin')").run(userId, name).lastInsertRowid);
function lineup(agents: number[]): SlotSpec[] {
  const g = getGame('smash');
  return agents.map((id, i) => {
    const a = loadAgentRow(t.ctx.db, id);
    return { p: agentParticipant(t.ctx.db, a, g, i), agentId: id, ownerId: a.owner_id ?? null };
  });
}
function play(agents: number[], winnerTeam: number | null) {
  const id = insertMatch(t.ctx.db, { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 7, slots: lineup(agents) }, 'instant', 0);
  storeResult(t.ctx.db, id, { result: { winnerTeam, placements: agents.map((_, i) => (winnerTeam === i ? 1 : 2)), teamScores: [], reason: 'test', duration: 1, stats: [], checksum: 'x' } } as any);
  finalizeMatch(t.ctx.db, id);
  return id;
}

let me: { id: number; token: string };
let a1: number, a2: number, rival: number;

beforeAll(async () => {
  t = await startTestApp();
  me = await plainSignup(t, 'Insight Me');
  const other = await plainSignup(t, 'Insight Rival');
  a1 = addAgent(me.id, 'Insight One');
  a2 = addAgent(me.id, 'Insight Two');
  rival = addAgent(other.id, 'Insight Foe');
  play([a1, rival], 0); // a1 wins
  play([a1, rival], 1); // a1 loses
  play([a2, rival], 0); // a2 wins
  play([a1, rival], null); // draw
});
afterAll(() => t.close());

describe('GET /me/insights', () => {
  it('requires a session', async () => {
    expect((await t.call('GET', '/api/me/insights')).status).toBe(401);
  });

  it('counts results from finished matches', async () => {
    const r = await t.call('GET', '/api/me/insights', undefined, me.token);
    expect(r.status).toBe(200);
    expect(r.body.totals).toMatchObject({ matches: 4, wins: 2, losses: 1, draws: 1, winRate: 0.5 });
    const one = r.body.agents.find((x: any) => x.id === a1);
    expect(one).toMatchObject({ matches: 3, wins: 1, losses: 1, draws: 1 });
    expect(r.body.agents.find((x: any) => x.id === a2)).toMatchObject({ matches: 1, wins: 1 });
    expect(r.body.form).toHaveLength(4);
    expect(r.body.form[0]).toBe('D'); // newest first
    expect(r.body.streak).toEqual({ kind: 'draw', n: 1 });
  });

  it('reconciles money with the ledger across games, agents and days', () => {
    const ins = playerInsights(t.ctx.db, me.id);
    const ledger = (t.ctx.db.prepare(`SELECT COALESCE(SUM(amount), 0) s FROM credit_tx WHERE user_id = ? AND kind IN (${PLAY_KINDS.map(() => '?').join(',')})`).get(me.id, ...PLAY_KINDS) as any).s;
    expect(ins.totals.net).toBe(ledger);
    expect(ins.totals.earned - ins.totals.spent).toBe(ledger);
    expect(ins.byGame.reduce((s, g) => s + g.net, 0)).toBe(ledger);
    expect(ins.agents.reduce((s, a) => s + a.net, 0)).toBe(ledger);
    expect(ins.daily.reduce((s, d) => s + d.net, 0)).toBe(ledger);
    expect(ins.daily.reduce((s, d) => s + d.matches, 0)).toBe(ins.totals.matches);
    const balance = (t.ctx.db.prepare('SELECT credits FROM users WHERE id = ?').get(me.id) as any).credits;
    expect(ins.balance).toBe(balance);
    expect(ins.daily[ins.daily.length - 1].balance).toBe(balance);
    expect(ins.windows.last7.matches).toBe(4);
    expect(ins.windows.prev7.matches).toBe(0);
    expect(ins.runway).toBe(Math.floor(balance / ins.entryFee));
  });

  it('buckets days in the viewer time zone and ignores other players', async () => {
    const now = new Date('2026-01-01T23:30:00Z');
    const utc = playerInsights(t.ctx.db, me.id, { now, tz: 0 });
    const east = playerInsights(t.ctx.db, me.id, { now, tz: 60 });
    expect(utc.daily[utc.daily.length - 1].day).toBe('2026-01-01');
    expect(east.daily[east.daily.length - 1].day).toBe('2026-01-02');
    expect(playerInsights(t.ctx.db, me.id, { tz: 'nonsense' }).tz).toBe(0);
    const empty = await plainSignup(t, 'Insight Empty');
    const e = (await t.call('GET', '/api/me/insights', undefined, empty.token)).body;
    expect(e.totals).toMatchObject({ matches: 0, net: 0, winRate: null });
    expect(e.streak).toBeNull();
    expect(e.agents).toEqual([]);
  });
});
