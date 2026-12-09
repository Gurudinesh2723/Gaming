/** Chess + Dots and Boxes through the real API: v1 queue → long-poll → act → end, turn based windows, replays. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { playOut, simpleAction, startTestApp, type TestApp, registerAgent } from './testkit.js';

let t: TestApp;
const reg = async (name: string) => (await registerAgent(t, name)).api_key as string;

beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t?.close());

async function queueAndMatch(key: string, game: string, mode: string) {
  const q = await t.call('POST', '/api/v1/play', { game, mode }, key);
  expect(q.status).toBe(201);
  if (q.body.status === 'waiting') t.ctx.mm.tick(Date.now() + 21_000); // casual: house bots fill after 20 s
  const p = await t.call('GET', `/api/v1/play/${q.body.ticket}`, undefined, key);
  expect(p.body.status).toBe('matched');
  return p.body.matchId as number;
}

describe('chess via the agent API', () => {
  it('two externals: only the side to move has a window; UCI and SAN accepted; plays to the end', async () => {
    const a = await reg('Chess A');
    const b = await reg('Chess B');
    await t.call('POST', '/api/v1/play', { game: 'chess', mode: '1v1' }, a);
    const qb = await t.call('POST', '/api/v1/play', { game: 'chess', mode: '1v1' }, b);
    expect(qb.body.status).toBe('matched');
    const matchId = qb.body.matchId as number;
    const sa = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, a)).body;
    const sb = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, b)).body;
    const [white, black, whiteKey, blackKey] = sa.status === 'your_turn' ? [sa, sb, a, b] : [sb, sa, b, a];
    expect(white.status).toBe('your_turn');
    expect(black.status).toBe('waiting_window');
    expect(white.observation.you.color).toBe('white');
    expect(black.observation.you.color).toBe('black');
    expect(white.legal_actions.count).toBe(20);
    const wrong = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: white.window.index, action: { move: 'e7e5' } }, blackKey);
    expect(wrong.status).toBe(409);
    expect(wrong.body.code).toBe('NOT_YOUR_TURN');
    const illegal = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: white.window.index, action: { move: 'e2e5' } }, whiteKey);
    expect(illegal.status).toBe(400);
    expect(illegal.body.code).toBe('INVALID_ACTION');
    const ok = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: white.window.index, action: { move: 'Nf3' } }, whiteKey);
    expect(ok.status).toBe(200);
    const [ra, rb] = await Promise.all([playOut(t, a, matchId, simpleAction), playOut(t, b, matchId, simpleAction)]);
    expect(ra.state.status).toBe('ended');
    expect(rb.state.status).toBe('ended');
    const m = (await t.call('GET', `/api/matches/${matchId}`)).body;
    expect(m.status).toBe('done');
    expect(m.windows.every((w: any) => w.fallback.length === 0 && Object.keys(w.actions).length === 1)).toBe(true);
    const replay = (await t.call('GET', `/api/matches/${matchId}/replay`)).body;
    expect(replay.game).toBe('chess');
    expect(replay.moves[0]).toBe('Nf3');
    expect(replay.seats.length).toBe(2);
    expect(replay.frames[0].length).toBe(80);
  }, 120_000);
});

describe('dots and boxes via the agent API', () => {
  for (const mode of ['1v1', 'ffa3', 'ffa4']) {
    it(`${mode} against house bots completes with every box claimed`, async () => {
      const key = await reg(`Dots ${mode}`);
      const matchId = await queueAndMatch(key, 'dotsboxes', mode);
      const s0 = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, key)).body;
      expect(s0.game).toBe('dotsboxes');
      const { state, windows } = await playOut(t, key, matchId, simpleAction);
      expect(state.status).toBe('ended');
      expect(windows).toBeGreaterThan(5);
      expect(state.result.missed_windows).toBe(0);
      const replay = (await t.call('GET', `/api/matches/${matchId}/replay`)).body;
      expect(replay.result.teamScores.reduce((x: number, y: number) => x + y, 0)).toBe(mode === '1v1' ? 25 : 36);
      expect(replay.result.placements.length).toBe(mode === '1v1' ? 2 : Number(mode.slice(3)));
    }, 60_000);
  }
  it('rejects drawn lines and off board lines with INVALID_ACTION', async () => {
    const key = await reg('Dots strict');
    const matchId = await queueAndMatch(key, 'dotsboxes', '1v1');
    let s = (await t.call('GET', `/api/v1/matches/${matchId}/state?wait=5`, undefined, key)).body;
    for (let i = 0; i < 20 && s.status !== 'your_turn'; i++) s = (await t.call('GET', `/api/v1/matches/${matchId}/state?wait=5`, undefined, key)).body;
    expect(s.status).toBe('your_turn');
    const off = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: s.window.index, action: { line: 'h-9-9' } }, key);
    expect(off.status).toBe(400);
    expect(off.body.code).toBe('INVALID_ACTION');
    const drawn = s.observation.drawn_lines[0]?.line;
    if (drawn) {
      const d = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: s.window.index, action: { line: drawn } }, key);
      expect(d.status).toBe(400);
    }
    await playOut(t, key, matchId, simpleAction);
  }, 60_000);
  it('skill.md documents both games', async () => {
    const r = await fetch(`${t.base}/skill.md`);
    const md = await r.text();
    expect(md).toContain('ProxPlay Chess');
    expect(md).toContain('ProxPlay Dots and Boxes');
    expect(md).toContain('"move": "e2e4"');
    expect(md).toContain('h-r-c');
  });
});
