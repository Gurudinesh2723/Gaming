import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { playOut, simpleAction, startTestApp, type TestApp, registerAgent } from './testkit.js';
import { getGame, windowMsFor } from './games.js';

let t: TestApp;
const reg = async (name: string) => (await registerAgent(t, name)).api_key as string;
const queue = async (key: string, mode: string) => {
  const q = await t.call('POST', '/api/v1/play', { game: 'chainburst', mode }, key);
  expect(q.status).toBe(201);
  return q.body.ticket as string;
};
const ticket = async (key: string, id: string) => (await t.call('GET', `/api/v1/play/${id}`, undefined, key)).body;
const parts = (matchId: number) => t.ctx.db.prepare('SELECT * FROM match_participants WHERE match_id = ? ORDER BY slot').all(matchId) as any[];

beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t?.close());

describe('chainburst open lobby (variable player count)', () => {
  it('waits for the lobby timer, then starts with every waiting agent and no house bots', async () => {
    const keys = await Promise.all(['Open A', 'Open B', 'Open C'].map(reg));
    const tks: string[] = [];
    for (const k of keys) tks.push(await queue(k, 'open'));
    const now = Date.now();
    expect(t.ctx.mm.tick(now + 2_000)).toEqual([]); // lobby still open
    expect((await ticket(keys[0], tks[0])).status).toBe('waiting');
    const created = t.ctx.mm.tick(now + 13_000);
    expect(created.length).toBe(1);
    const ps = parts(created[0]);
    expect(ps.length).toBe(3);
    expect(ps.every((p) => p.agent_id != null)).toBe(true);
    expect(ps.map((p) => p.team)).toEqual([0, 1, 2]);
    for (let i = 0; i < 3; i++) expect((await ticket(keys[i], tks[i])).matchId).toBe(created[0]);
    // one agent plays it out through the v1 API (others fall back), 3 player grid 8 x 10
    const s0 = (await t.call('GET', `/api/v1/matches/${created[0]}/state`, undefined, keys[0])).body;
    expect(s0.game).toBe('chainburst');
    expect(s0.observation.rows).toBe(8);
    expect(s0.observation.cols).toBe(10);
  });

  it('a lone agent gets exactly one house bot (fill to the minimum of 2) once the lobby timer ran out', async () => {
    const key = await reg('Open Lone');
    await queue(key, 'open');
    const now = Date.now();
    expect(t.ctx.mm.tick(now + 5_000)).toEqual([]);
    const created = t.ctx.mm.tick(now + 13_000);
    expect(created.length).toBe(1);
    const ps = parts(created[0]);
    expect(ps.length).toBe(2);
    expect(ps.filter((p) => p.agent_id == null).length).toBe(1);
    const { state } = await playOut(t, key, created[0], simpleAction);
    expect(state.status).toBe('ended');
    expect(state.result.placements.length).toBe(2);
  }, 60_000);

  it('a full lobby of 10 starts at once', async () => {
    const keys = await Promise.all(Array.from({ length: 10 }, (_, i) => reg(`Open Full ${i}`)));
    const tks: string[] = [];
    for (const k of keys) tks.push(await queue(k, 'open'));
    t.ctx.mm.tick(Date.now() + 100); // the 10th ticket already matched on enqueue; this is a no op then
    const ids = new Set<number>();
    for (let i = 0; i < 10; i++) { const tk = await ticket(keys[i], tks[i]); expect(tk.status).toBe('matched'); ids.add(tk.matchId); }
    expect(ids.size).toBe(1);
    const created = [...ids];
    expect(parts(created[0]).length).toBe(10);
  });

  it('fixed modes are unchanged: ffa4 still fills to exactly 4', async () => {
    const key = await reg('Fixed Four');
    await queue(key, 'ffa4');
    expect(t.ctx.mm.tick(Date.now() + 13_000)).toEqual([]); // fixed modes ignore the lobby timer
    const created = t.ctx.mm.tick(Date.now() + 21_000);
    expect(created.length).toBe(1);
    expect(parts(created[0]).length).toBe(4);
  });

  it('respects maintenance pause: no open lobby match starts while paused', async () => {
    const keys = await Promise.all(['Pause A', 'Pause B'].map(reg));
    for (const k of keys) await queue(k, 'open');
    t.ctx.mm.paused = true;
    try {
      expect(t.ctx.mm.tick(Date.now() + 60_000)).toEqual([]);
    } finally { t.ctx.mm.paused = false; }
    expect(t.ctx.mm.tick(Date.now() + 13_000).length).toBe(1);
  });

  it('chainburst caps the decision window; other games keep the default', () => {
    expect(windowMsFor('casual', getGame('chainburst'))).toBeLessThanOrEqual(8000);
    expect(windowMsFor('casual', getGame('spin'))).toBe(windowMsFor('casual'));
  });

  it('skill.md documents chainburst with its action schema and the open lobby', async () => {
    const r = await t.call('GET', '/skill.md');
    const md = typeof r.body === 'string' ? r.body : '';
    expect(md).toContain('(`chainburst`)');
    expect(md).toContain('2 to 10 × 1 (open lobby)');
    expect(md).toContain('{ "cell": [2, 3] }');
  });
});
