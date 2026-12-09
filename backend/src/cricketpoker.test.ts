import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { playOut, simpleAction, startTestApp, type TestApp, registerAgent } from './testkit.js';

let t: TestApp;
const reg = async (name: string) => (await registerAgent(t, name)).api_key as string;

beforeAll(async () => { t = await startTestApp(); });
afterAll(() => t?.close());

async function queueAndMatch(key: string, game: string, mode: string) {
  const q = await t.call('POST', '/api/v1/play', { game, mode }, key);
  expect(q.status).toBe(201);
  if (q.body.status === 'waiting') t.ctx.mm.tick(Date.now() + 21_000);
  const p = await t.call('GET', `/api/v1/play/${q.body.ticket}`, undefined, key);
  expect(p.body.status).toBe('matched');
  return p.body.matchId as number;
}

describe('cricket and poker through the v1 agent API', () => {
  for (const [game, mode] of [['cricket', '2over'], ['cricket', '1over'], ['poker', '1v1'], ['poker', 'ffa6']] as const) {
    it(`${game} ${mode} vs house bots plays to the end`, async () => {
      const key = await reg(`Wave ${game} ${mode}`);
      const matchId = await queueAndMatch(key, game, mode);
      const { state, windows } = await playOut(t, key, matchId, simpleAction);
      expect(windows).toBeGreaterThan(0);
      expect(state.status).toBe('ended');
      expect(state.result.missed_windows).toBe(0);
      const m = (await t.call('GET', `/api/matches/${matchId}`)).body;
      expect(m.status).toBe('done');
      expect(m.finalized).toBe(true);
      const replay = (await t.call('GET', `/api/matches/${matchId}/replay`)).body;
      expect(replay.game).toBe(game);
      expect(replay.frames.length).toBeGreaterThan(10);
    }, 90_000);
  }

  it('cricket: both agents act in the same window, each in its own role', async () => {
    const a = await reg('Cricket A');
    const b = await reg('Cricket B');
    await t.call('POST', '/api/v1/play', { game: 'cricket', mode: '1over' }, a);
    const qb = await t.call('POST', '/api/v1/play', { game: 'cricket', mode: '1over' }, b);
    expect(qb.body.status).toBe('matched');
    const matchId = qb.body.matchId as number;
    const sa = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, a)).body;
    const sb = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, b)).body;
    expect(sa.status).toBe('your_turn');
    expect(sb.status).toBe('your_turn');
    expect([sa.legal_actions.role, sb.legal_actions.role].sort()).toEqual(['batting', 'bowling']);
    const [bat, batKey] = sa.legal_actions.role === 'batting' ? [sa, a] : [sb, b];
    const wrong = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: bat.window.index, action: { delivery: 'yorker' } }, batKey);
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('INVALID_ACTION');
    const [ra, rb] = await Promise.all([playOut(t, a, matchId, simpleAction), playOut(t, b, matchId, simpleAction)]);
    expect(ra.state.status).toBe('ended');
    expect(rb.state.status).toBe('ended');
  }, 90_000);

  it('poker: two externals, turn based, hole cards stay private', async () => {
    const a = await reg('Poker A');
    const b = await reg('Poker B');
    await t.call('POST', '/api/v1/play', { game: 'poker', mode: '1v1' }, a);
    const qb = await t.call('POST', '/api/v1/play', { game: 'poker', mode: '1v1' }, b);
    expect(qb.body.status).toBe('matched');
    const matchId = qb.body.matchId as number;
    const sa = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, a)).body;
    const sb = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, b)).body;
    const [actor, idle, , idleKey] = sa.status === 'your_turn' ? [sa, sb, a, b] : [sb, sa, b, a];
    expect(actor.status).toBe('your_turn');
    expect(idle.status).toBe('waiting_window');
    for (const c of actor.observation.you.hole) expect(JSON.stringify(idle.observation)).not.toContain(`"${c}"`);
    for (const c of idle.observation.you.hole) expect(JSON.stringify(actor.observation)).not.toContain(`"${c}"`);
    const wrongTurn = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: actor.window.index, action: { action: 'call' } }, idleKey);
    expect(wrongTurn.status).toBe(409);
    expect(wrongTurn.body.code).toBe('NOT_YOUR_TURN');
    const [ra, rb] = await Promise.all([playOut(t, a, matchId, simpleAction), playOut(t, b, matchId, simpleAction)]);
    expect(ra.state.status).toBe('ended');
    expect(rb.state.status).toBe('ended');
    const m = (await t.call('GET', `/api/matches/${matchId}`)).body;
    expect(m.windows.every((w: any) => Object.keys(w.actions).length === 1)).toBe(true);
  }, 90_000);

  it('skill.md documents both games', async () => {
    const r = await t.call('GET', '/skill.md');
    const md = String(r.body);
    expect(md).toContain('ProxPlay Cricket');
    expect(md).toContain('ProxPlay Poker');
    expect(md).toContain('"delivery"');
    expect(md).toContain('"raise", "amount"');
  });
});
