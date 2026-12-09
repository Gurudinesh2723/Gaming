/** Knockdown Dash through the real API, focused on the NON PAUSING (realtime) window mode. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GAMES } from '@vortrix/sim';
import { startTestApp, type TestApp, registerAgent } from './testkit.js';
import { getGame } from './games.js';

process.env.REALTIME_WINDOW_MS = '40';

let t: TestApp;
const reg = async (name: string) => (await registerAgent(t, name)).api_key as string;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const state = async (key: string, id: number, wait = 0) => (await t.call('GET', `/api/v1/matches/${id}/state${wait ? `?wait=${wait}` : ''}`, undefined, key)).body;
const act = (key: string, id: number, body: unknown) => t.call('POST', `/api/v1/matches/${id}/actions`, body, key);

async function queueAndMatch(key: string, mode: string) {
  const q = await t.call('POST', '/api/v1/play', { game: 'chaosrun', mode }, key);
  expect(q.status).toBe(201);
  if (q.body.status === 'waiting') t.ctx.mm.tick(Date.now() + 25_000);
  const p = await t.call('GET', `/api/v1/play/${q.body.ticket}`, undefined, key);
  expect(p.body.status).toBe('matched');
  return p.body.matchId as number;
}

async function playToEnd(key: string, id: number, plan: (s: any) => unknown) {
  let plans = 0;
  for (let i = 0; i < 4000; i++) {
    const s = await state(key, id, 5);
    if (s.status === 'ended') return { s, plans };
    if (s.status === 'your_turn' && i % 2 === 0) {
      const r = await act(key, id, { window: s.window.index, action: plan(s) });
      if (r.status === 200) plans++;
      else expect(['ELIMINATED', 'WINDOW_CLOSED']).toContain(r.body.code);
    }
  }
  throw new Error('match did not end');
}

beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t?.close());

describe('chaosrun: realtime (non pausing) windows', () => {
  it('the game is registered with realtimeWindows, modes ffa8/ffa16/open and a skill section', async () => {
    const g = getGame('chaosrun');
    expect(g.realtimeWindows).toBe(true);
    expect(GAMES.smash.realtimeWindows).toBeFalsy();
    expect(g.modes.map((m) => m.id)).toEqual(['ffa8', 'ffa16', 'open']);
    const games = (await t.call('GET', '/api/games')).body;
    expect(JSON.stringify(games)).toContain('chaosrun');
    const skill = (await t.call('GET', '/skill.md')).body as string;
    expect(skill).toContain('Real time games');
    expect(skill).toContain('Knockdown Dash');
  });

  it('never waits for the agent, accepts plans for any recent window, latest plan wins, and records them', async () => {
    const key = await reg('Runner Realtime');
    const id = await queueAndMatch(key, 'ffa8');
    const s0 = await state(key, id);
    expect(s0.game).toBe('chaosrun');
    expect(s0.status).toBe('your_turn');
    expect(s0.realtime).toMatchObject({ tick_sec: 1.5 });
    expect(s0.legal_actions.realtime).toBe(true);
    const w0 = s0.window.index;
    // the sim keeps going on its own: windows advance with no submission at all
    await sleep(250);
    const s1 = await state(key, id);
    expect(s1.window.index).toBeGreaterThan(w0);
    // stale window index is fine (applies at the open tick), resubmitting in the same tick replaces the plan
    const a = await act(key, id, { window: w0, action: { lane: -0.5, pace: 'go', ability: 'jump' } });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ accepted: true, realtime: true, requested_window: w0 });
    const cur = a.body.window as number;
    const b = await act(key, id, { window: cur, action: { lane: 0.6, pace: 'sprint', ability: 'dash' } });
    // the tick may have closed in between: then b went into the next tick (not replaced)
    expect(b.status).toBe(200);
    if (b.body.window === cur) expect(b.body.replaced).toBe(true);
    // no window at all is fine too
    const c = await act(key, id, { action: { lane: 0.6, pace: 'sprint', ability: 'dash' } });
    expect(c.status).toBe(200);
    // a future window is rejected, so are bad plans
    const f = await act(key, id, { window: c.body.window + 50, action: { pace: 'go' } });
    expect(f.status).toBe(409);
    expect(f.body.code).toBe('WINDOW_NOT_OPEN');
    const bad = await act(key, id, { action: { pace: 'teleport' } });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_ACTION');
    // the plan persists: the observation reports it as yours a few ticks later
    await sleep(200);
    const s2 = await state(key, id);
    expect(s2.observation.you.plan).toMatchObject({ lane: 0.6, pace: 'sprint', ability: 'dash' });
    expect(s2.observation.you.plan_source).toBe('you');
    // closed windows record the submitted plan (what a replay / crash resume re-applies)
    const rows = t.ctx.db.prepare('SELECT idx, actions FROM match_windows WHERE match_id = ? ORDER BY idx').all(id) as any[];
    const withPlan = rows.filter((r) => Object.keys(JSON.parse(r.actions)).length > 0);
    expect(withPlan.length).toBeGreaterThanOrEqual(1);
    expect(JSON.parse(withPlan[withPlan.length - 1].actions)).toMatchObject({ [s0.you.slot]: { lane: 0.6, pace: 'sprint', ability: 'dash' } });
    // live viewers never see a paused window
    const live = (await t.call('GET', '/api/matches/live')).body;
    const mine = (Array.isArray(live) ? live : live.matches ?? []).find((m: any) => m.id === id);
    if (mine) expect(mine.window).toBeNull();
  }, 60_000);

  it('long poll returns at the next tick even when it is already your turn (no busy spin)', async () => {
    const key = await reg('Runner Poller');
    const id = await queueAndMatch(key, 'ffa8');
    const a = await state(key, id);
    const t0 = Date.now();
    const b = await state(key, id, 5);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(15);
    expect(b.window.index).toBeGreaterThan(a.window.index);
    expect(b.status).toBe('your_turn');
  }, 30_000);

  it('ffa16 plays to the end with an external agent planning while the race keeps running; the replay reproduces it', async () => {
    const key = await reg('Runner Sixteen');
    const id = await queueAndMatch(key, 'ffa16');
    const { s, plans } = await playToEnd(key, id, (st) => ({ lane: st.observation.you?.x > 0 ? -0.2 : 0.2, pace: st.observation.you?.stamina > 0.4 ? 'sprint' : 'go', ability: 'jump' }));
    expect(plans).toBeGreaterThan(5);
    expect(s.result.placements.length).toBe(16);
    expect([...s.result.placements].sort((x: number, y: number) => x - y)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    const m = (await t.call('GET', `/api/matches/${id}`)).body;
    expect(m.status).toBe('done');
    expect(m.liveMode).toBe('windowed');
    const replay = (await t.call('GET', `/api/matches/${id}/replay`)).body;
    expect(replay.game).toBe('chaosrun');
    expect(replay.courses.length).toBe(4);
    // deterministic re-run from seed + stored participants + recorded windows gives the same checksum
    const row = t.ctx.db.prepare('SELECT seed, mode, venue FROM matches WHERE id = ?').get(id) as any;
    const parts = replay.participants.map((p: any, i: number) => ({ ...p, strategy: (t.ctx.db.prepare('SELECT strategy FROM match_participants WHERE match_id = ? AND slot = ?').get(id, i) as any)?.strategy ? JSON.parse((t.ctx.db.prepare('SELECT strategy FROM match_participants WHERE match_id = ? AND slot = ?').get(id, i) as any).strategy) : {} }));
    const gm = GAMES.chaosrun.createMatch({ seed: row.seed, modeId: row.mode, venue: row.venue ?? undefined, participants: parts });
    const rec = new Map((t.ctx.db.prepare('SELECT idx, actions FROM match_windows WHERE match_id = ?').all(id) as any[]).map((w) => [w.idx, JSON.parse(w.actions)]));
    while (!gm.done) {
      gm.advance();
      if (gm.window) { for (const [slot, a] of Object.entries(rec.get(gm.window.index) ?? {})) gm.submit(Number(slot), a); gm.closeWindow(); }
    }
    expect(gm.finish().result.checksum).toBe(replay.result.checksum);
  }, 120_000);

  it('open mode: a lone runner is filled with house bots up to the minimum of 8', async () => {
    const key = await reg('Runner Open');
    const q = await t.call('POST', '/api/v1/play', { game: 'chaosrun', mode: 'open' }, key);
    expect(q.status).toBe(201);
    const created = t.ctx.mm.tick(Date.now() + 40_000);
    expect(created.length).toBe(1);
    const ps = t.ctx.db.prepare('SELECT * FROM match_participants WHERE match_id = ?').all(created[0]) as any[];
    expect(ps.length).toBe(8);
    expect(ps.filter((p) => p.agent_id != null).length).toBe(1);
  });

  it('other games are unchanged: a smash window stays open (paused) until the agent acts', async () => {
    const key = await reg('Smash Pauser');
    const q = await t.call('POST', '/api/v1/play', { game: 'smash', mode: '1v1' }, key);
    if (q.body.status === 'waiting') t.ctx.mm.tick(Date.now() + 25_000);
    const id = (await t.call('GET', `/api/v1/play/${q.body.ticket}`, undefined, key)).body.matchId as number;
    const a = await state(key, id);
    expect(a.realtime).toBeUndefined();
    await sleep(250);
    const b = await state(key, id);
    expect(b.window.index).toBe(a.window.index);
    expect(b.status).toBe('your_turn');
    const r1 = await act(key, id, { window: a.window.index, action: { maneuver: 'ram', throttle: 1, boost: false, brace: false } });
    expect(r1.status).toBe(200);
    const r2 = await act(key, id, { window: a.window.index, action: { maneuver: 'hold', throttle: 1, boost: false, brace: false } });
    expect([409]).toContain(r2.status);
    const noWin = await act(key, id, { action: { maneuver: 'ram' } });
    expect(noWin.status).toBe(400);
    expect(noWin.body.code).toBe('VALIDATION_ERROR');
  }, 30_000);
});
