/**
 * Spectator hubs: the live board reconciles with the orchestrator's live list and marks the player's own matches; the
 * championship hub reads events, places and prizes straight from the tournament tables.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000 });
import { signup, startTestApp, type TestApp } from './testkit.js';
import { agentParticipant, loadAgentRow } from './agents.js';
import { CHAMPIONSHIP_GAME_IDS, getGame } from './games.js';
import { finalizeMatch, insertMatch, storeResult, type SlotSpec } from './matches.js';
import { championshipHub, watchBoard } from './watchInsights.js';

let t: TestApp;
let owner: { id: number; token: string };
let other: { id: number; token: string };
let a: number, b: number;
const addAgent = (userId: number, name: string) => Number(t.ctx.db.prepare("INSERT INTO agents (owner_id, name, kind) VALUES (?, ?, 'builtin')").run(userId, name).lastInsertRowid);
function lineup(game: string, agents: number[]): SlotSpec[] {
  const g = getGame(game);
  return agents.map((id, i) => { const x = loadAgentRow(t.ctx.db, id); return { p: agentParticipant(t.ctx.db, x, g, i), agentId: id, ownerId: x.owner_id ?? null }; });
}
function played(game: string, mode: string, agents: number[], duration: number, tournamentId?: number) {
  const id = insertMatch(t.ctx.db, { game, mode, kind: 'casual', seed: 3, slots: lineup(game, agents) }, 'instant', 0);
  storeResult(t.ctx.db, id, { result: { winnerTeam: 0, placements: agents.map((_, i) => i + 1), teamScores: [], reason: 'test', duration, stats: [], checksum: 'x' } } as any);
  finalizeMatch(t.ctx.db, id);
  if (tournamentId) t.ctx.db.prepare('UPDATE matches SET tournament_id = ? WHERE id = ?').run(tournamentId, id);
  return id;
}

let tid: number;
beforeAll(async () => {
  t = await startTestApp();
  owner = await signup(t, 'Hub Owner');
  other = await signup(t, 'Hub Other');
  a = addAgent(owner.id, 'Hub Alpha');
  b = addAgent(other.id, 'Hub Bravo');
  tid = Number(t.ctx.db.prepare(`INSERT INTO tournaments (game, mode, name, format, status, signup_opens_at, starts_at, completed_at, prize_pool, payouts)
      VALUES ('survivalcrown', 'ffa8', 'Survival Crown Test Cup', 'round-robin', 'completed', '2026-01-01T00:00:00Z', '2026-01-01T00:30:00Z', '2026-01-01T01:00:00Z', 300, '[0.5,0.3,0.2]')`).run().lastInsertRowid);
  t.ctx.db.prepare("INSERT INTO tournament_entries (tournament_id, agent_id, name, owner_id, place, prize, points) VALUES (?, ?, 'Hub Alpha', ?, 1, 150, 9)").run(tid, a, owner.id);
  t.ctx.db.prepare("INSERT INTO tournament_entries (tournament_id, agent_id, name, owner_id, place, prize, points) VALUES (?, ?, 'Hub Bravo', ?, 2, 90, 6)").run(tid, b, other.id);
  played('chess', '1v1', [a, b], 120, tid);
  played('chess', '1v1', [b, a], 140);
});
afterAll(() => t.close());

describe('GET /watch/board', () => {
  it('reconciles totals with the live list and lists recent finished matches', async () => {
    const live = [
      { id: 999001, game: 'chess', mode: '1v1', tournamentId: tid, viewers: 3, participants: [{ agentId: a }, { agentId: b }] },
      { id: 999002, game: 'poker', mode: 'ffa6', tournamentId: null, viewers: 2, participants: [{ agentId: b }, { agentId: null }] },
    ] as any[];
    const r = watchBoard(t.ctx.db, { list: () => live }, { userId: owner.id, recent: 10 });
    expect(r.totals).toMatchObject({ matches: 2, agents: 2, houseSeats: 1, spectators: 5, games: 2 });
    expect(r.live[0]).toMatchObject({ tournamentName: 'Survival Crown Test Cup', expectedSec: 130, status: 'live' });
    expect(r.live[1].expectedSec).toBeNull();
    expect(r.recent.length).toBe(2);
    expect(r.recent.every((m: any) => m.mine)).toBe(true);
    expect(r.recent.find((m: any) => m.tournamentId === tid)?.tournamentName).toBe('Survival Crown Test Cup');
    expect(r.last24h.finished).toBeGreaterThanOrEqual(2);
  });

  it('is public and marks nothing as mine for visitors', async () => {
    const r = await t.call('GET', '/api/watch/board?recent=5');
    expect(r.status).toBe(200);
    expect(r.body.recent.some((m: any) => m.mine)).toBe(false);
    const me = await t.call('GET', '/api/watch/board?recent=5', undefined, owner.token);
    expect(me.body.recent.filter((m: any) => m.mine).length).toBe(2);
  });
});

describe('GET /championships/hub', () => {
  it('reports champions, titles and prizes from the tournament tables', async () => {
    const r = championshipHub(t.ctx.db, t.ctx.tournaments, { list: () => [] }, { userId: owner.id });
    const sc = r.formats.find((f) => f.game === 'survivalcrown')!;
    expect(sc.completed).toBe(1);
    expect(sc.prizePaid).toBe(240);
    expect(sc.champions[0]).toMatchObject({ tournamentId: tid, name: 'Hub Alpha', ownerName: 'Hub Owner', prize: 150 });
    expect(sc.mostTitles[0]).toMatchObject({ agentId: a, titles: 1 });
    expect(r.formats.map((f) => f.game)).toEqual([...CHAMPIONSHIP_GAME_IDS]);
    expect(r.formats.map((f) => f.game)).toEqual(expect.arrayContaining(['survivalcrown', 'chaosgames', 'escapeprotocol', 'kartriot', 'spirerings']));
    expect(r.mine?.entries).toEqual([expect.objectContaining({ tournamentId: tid, agentName: 'Hub Alpha', place: 1, prize: 150 })]);
  });

  it('is public and has no personal entries for visitors', async () => {
    const created = await t.call('GET', '/api/championships/hub');
    expect(created.status).toBe(200);
    expect(created.body.mine).toBeNull();
  });
});
