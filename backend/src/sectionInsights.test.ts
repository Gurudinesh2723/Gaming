/**
 * Section leaderboard: ranks by current rating, records reconcile with the ratings table, form and period figures come
 * from rated match history, movement compares with the list as it stood at the start of the window.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000 });
import { signup as plainSignup, startTestApp, type TestApp } from './testkit.js';
import { agentParticipant, loadAgentRow } from './agents.js';
import { getGame } from './games.js';
import { finalizeMatch, insertMatch, storeResult, type SlotSpec } from './matches.js';
import { modeFamily, sectionLeaderboard } from './sectionInsights.js';

let t: TestApp;
const addAgent = (userId: number, name: string) => Number(t.ctx.db.prepare("INSERT INTO agents (owner_id, name, kind) VALUES (?, ?, 'builtin')").run(userId, name).lastInsertRowid);
function lineup(game: string, agents: number[]): SlotSpec[] {
  const g = getGame(game);
  return agents.map((id, i) => {
    const a = loadAgentRow(t.ctx.db, id);
    return { p: agentParticipant(t.ctx.db, a, g, i), agentId: id, ownerId: a.owner_id ?? null };
  });
}
function ranked(game: string, mode: string, agents: number[], winnerTeam: number | null) {
  const id = insertMatch(t.ctx.db, { game, mode, kind: 'tournament', seed: 11, slots: lineup(game, agents) }, 'instant', 0);
  storeResult(t.ctx.db, id, { result: { winnerTeam, placements: agents.map((_, i) => (winnerTeam === i ? 1 : 2)), teamScores: [], reason: 'test', duration: 1, stats: [], checksum: 'x' } } as any);
  finalizeMatch(t.ctx.db, id);
  return id;
}

let a: number, b: number, c: number;
beforeAll(async () => {
  t = await startTestApp();
  const u = await plainSignup(t, 'Board Owner');
  a = addAgent(u.id, 'Board Alpha');
  b = addAgent(u.id, 'Board Bravo');
  c = addAgent(u.id, 'Board Charlie');
  ranked('chess', '1v1', [a, b], 0); // a beats b
  ranked('chess', '1v1', [a, b], 0); // a beats b
  ranked('chess', '1v1', [b, a], null); // draw
  ranked('chess', '1v1', [c, b], 0); // c beats b
});
afterAll(() => t.close());

describe('GET /sections/leaderboard', () => {
  it('ranks by rating and reconciles records with the ratings table', async () => {
    const r = await t.call('GET', '/api/sections/leaderboard?game=chess&mode=1v1');
    expect(r.status).toBe(200);
    const rows = r.body.rows.filter((x: any) => [a, b, c].includes(x.agentId));
    for (let i = 1; i < r.body.rows.length; i++) expect(r.body.rows[i - 1].rating).toBeGreaterThanOrEqual(r.body.rows[i].rating);
    for (const x of rows) {
      const db = t.ctx.db.prepare("SELECT rating, games, wins, losses, draws FROM ratings WHERE agent_id = ? AND game = 'chess' AND mode = '1v1'").get(x.agentId) as any;
      expect(x).toMatchObject({ rating: Math.round(db.rating), games: db.games, wins: db.wins, losses: db.losses, draws: db.draws });
    }
    const ra = rows.find((x: any) => x.agentId === a);
    expect(ra).toMatchObject({ wins: 2, losses: 0, draws: 1, form: ['D', 'W', 'W'], provisional: true });
    expect(rows.find((x: any) => x.agentId === b).form).toEqual(['L', 'D', 'L', 'L']);
  });

  it('measures movement against the list at the start of the window', () => {
    // every match above is newer than 24 h, so nobody had a rating then: all new
    const now = sectionLeaderboard(t.ctx.db, { game: 'chess', mode: '1v1' });
    expect(now.rows.every((x) => x.prevRank == null)).toBe(true);
    // two days from now the same matches are older than the window: ranks are unchanged and the 24 h delta is zero
    const later = sectionLeaderboard(t.ctx.db, { game: 'chess', mode: '1v1', now: new Date(Date.now() + 2 * 86_400_000) });
    for (const x of later.rows) { expect(x.prevRank).toBe(x.rank); expect(x.ratingDelta).toBe(0); }
  });

  it('filters by period from rated match history', () => {
    const wk = sectionLeaderboard(t.ctx.db, { game: 'chess', mode: '1v1', period: '7d' });
    expect(wk.rows.find((x) => x.agentId === b)).toMatchObject({ games: 4, wins: 0, losses: 3, draws: 1 });
    const future = sectionLeaderboard(t.ctx.db, { game: 'chess', mode: '1v1', period: '7d', now: new Date(Date.now() + 9 * 86_400_000) });
    expect(future.total).toBe(0);
  });

  it('aggregates overall and mode families, and rejects unknown modes', async () => {
    const all = await t.call('GET', '/api/sections/leaderboard?game=all&mode=duel');
    expect(all.status).toBe(200);
    expect(all.body.rows.some((x: any) => x.agentId === a && x.bestGame === 'chess')).toBe(true);
    const team = sectionLeaderboard(t.ctx.db, { game: 'all', mode: 'team' });
    expect(team.rows.some((x) => x.agentId === a)).toBe(false);
    expect(modeFamily({ teams: 2, perTeam: 1 })).toBe('duel');
    expect(modeFamily({ teams: 6, perTeam: 1 })).toBe('ffa');
    expect(modeFamily({ teams: 2, perTeam: 3 })).toBe('team');
    expect((await t.call('GET', '/api/sections/leaderboard?game=chess&mode=9v9')).status).toBe(400);
    expect((await t.call('GET', '/api/sections/leaderboard?game=nope')).status).toBe(404);
  });
});
