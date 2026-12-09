/** Quad Drop + Fleet Strike through the real agent API: turn based windows, private fleet deployment, no leaks. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { playOut, simpleAction, startTestApp, type TestApp, registerAgent } from './testkit.js';

let t: TestApp;
const reg = async (name: string) => (await registerAgent(t, name)).api_key as string;

beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t?.close());

async function pair(game: string, mode: string, a: string, b: string) {
  await t.call('POST', '/api/v1/play', { game, mode }, a);
  const qb = await t.call('POST', '/api/v1/play', { game, mode }, b);
  expect(qb.body.status).toBe('matched');
  return qb.body.matchId as number;
}

describe('quaddrop v1 loop', () => {
  it('two externals: one window per turn for the actor; illegal drops rejected; plays to the end', async () => {
    const a = await reg('Drop A');
    const b = await reg('Drop B');
    const matchId = await pair('quaddrop', '1v1', a, b);
    const sa = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, a)).body;
    const sb = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, b)).body;
    const [actor, idle, actorKey, idleKey] = sa.status === 'your_turn' ? [sa, sb, a, b] : [sb, sa, b, a];
    expect(actor.status).toBe('your_turn');
    expect(idle.status).toBe('waiting_window');
    expect(actor.observation.board.cols).toBe(7);
    expect(actor.observation.board.rows_top_down.length).toBe(6);
    expect(actor.legal_actions.drop_columns.length).toBeGreaterThan(0);
    const wrong = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: actor.window.index, action: { type: 'drop', column: 3 } }, idleKey);
    expect(wrong.status).toBe(409);
    const bad = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: actor.window.index, action: { type: 'drop', column: 99 } }, actorKey);
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_ACTION');
    const [ra, rb] = await Promise.all([playOut(t, a, matchId, simpleAction), playOut(t, b, matchId, simpleAction)]);
    expect(ra.state.status).toBe('ended');
    expect(rb.state.status).toBe('ended');
    expect(ra.state.result.missed_windows).toBe(0);
    const replay = (await t.call('GET', `/api/matches/${matchId}/replay`)).body;
    expect(replay.game).toBe('quaddrop');
    expect(replay.board.cols).toBe(7);
  }, 60_000);
});

describe('fleetstrike v1 loop', () => {
  it('private deploy window for both, then salvos; positions never leak to the rival or the public match API', async () => {
    const a = await reg('Fleet A');
    const b = await reg('Fleet B');
    const matchId = await pair('fleetstrike', '1v1', a, b);
    const sa = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, a)).body;
    const sb = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, b)).body;
    // window 0: both deploy at once
    expect(sa.status).toBe('your_turn');
    expect(sb.status).toBe('your_turn');
    expect(sa.legal_actions.phase).toBe('deploy');
    const fleet = [
      { ship: 'titan', x: 0, y: 0, dir: 'h' }, { ship: 'lancer', x: 9, y: 2, dir: 'v' }, { ship: 'warden', x: 3, y: 5, dir: 'h' },
      { ship: 'shade', x: 1, y: 8, dir: 'h' }, { ship: 'skiff', x: 6, y: 9, dir: 'h' },
    ];
    const overlap = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: 0, action: { type: 'deploy', fleet: [...fleet.slice(1), { ship: 'titan', x: 3, y: 5, dir: 'h' }] } }, a);
    expect(overlap.status).toBe(400);
    expect((await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: 0, action: { type: 'deploy', fleet } }, a)).status).toBe(200);
    // while live: the public match endpoint shows neither the seed nor submitted actions
    const live = (await t.call('GET', `/api/matches/${matchId}`)).body;
    expect(live.seed).toBeNull();
    expect(JSON.stringify(live)).not.toContain('"titan"');
    expect((await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: 0, action: { type: 'deploy', formation: 'edges' } }, b)).status).toBe(200);
    // battle: the rival sees only unknown cells of A's grid
    const s2 = (await t.call('GET', `/api/v1/matches/${matchId}/state?wait=5`, undefined, b)).body;
    const s2a = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, a)).body;
    const ob = s2.observation;
    expect(ob.phase).toBe('battle');
    const aGrid = ob.targets.find((x: any) => x.name === 'Fleet A');
    expect(aGrid.board_rows.join('')).toMatch(/^[?]+$/);
    expect(JSON.stringify(ob.targets)).not.toMatch(/"fleet"|"x":0,"y":0,"dir"/); // B's own fleet may sit anywhere; rival data must carry no placements
    expect(s2a.observation.you.fleet.find((x: any) => x.ship === 'titan')).toMatchObject({ x: 0, y: 0, dir: 'h' });
    const [ra, rb] = await Promise.all([playOut(t, a, matchId, simpleAction), playOut(t, b, matchId, simpleAction)]);
    expect(ra.state.status).toBe('ended');
    expect(rb.state.status).toBe('ended');
    const done = (await t.call('GET', `/api/matches/${matchId}`)).body;
    expect(done.seed).not.toBeNull();
    const replay = (await t.call('GET', `/api/matches/${matchId}/replay`)).body;
    expect(replay.game).toBe('fleetstrike');
    const reveal = replay.events.find((e: any) => e.type === 'reveal');
    expect(reveal.fleets.length).toBe(2);
  }, 90_000);
});
