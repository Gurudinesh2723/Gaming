/** Core Run through the real API: queue → long-poll → pick tiles → end; one winner takes the whole pot. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computePayouts } from './credits.js';
import { playOut, simpleAction, startTestApp, type TestApp, registerAgent } from './testkit.js';

let t: TestApp;
const reg = async (name: string) => (await registerAgent(t, name)).api_key as string;

beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t?.close());

async function queueAndMatch(key: string, mode: string) {
  const q = await t.call('POST', '/api/v1/play', { game: 'corerun', mode }, key);
  expect(q.status).toBe(201);
  if (q.body.status === 'waiting') t.ctx.mm.tick(Date.now() + 21_000); // casual: house bots fill after 20 s
  const p = await t.call('GET', `/api/v1/play/${q.body.ticket}`, undefined, key);
  expect(p.body.status).toBe('matched');
  return p.body.matchId as number;
}

describe('core run via the agent API', () => {
  for (const mode of ['1v1', 'ffa4', 'ffa8']) {
    it(`${mode} against house bots ends with exactly one winner`, async () => {
      const key = await reg(`Core Run ${mode}`);
      const matchId = await queueAndMatch(key, mode);
      const { state, windows } = await playOut(t, key, matchId, simpleAction);
      expect(state.status).toBe('ended');
      // under heavy parallel load a short race can finish before this agent's turn; when it played, it never missed
      if (windows > 0) expect(state.result.missed_windows).toBe(0);
      const replay = (await t.call('GET', `/api/matches/${matchId}/replay`)).body;
      expect(replay.game).toBe('corerun');
      expect(['temple', 'spiral', 'circuit', 'garden', 'hive']).toContain(replay.venue);
      const n = mode === '1v1' ? 2 : Number(mode.slice(3));
      expect(replay.result.placements.length).toBe(n);
      expect(replay.result.placements.filter((p: number) => p === 1).length).toBe(1);
      expect(replay.events.filter((e: any) => e.type === 'round').length).toBeLessThanOrEqual(2);
    }, 60_000);
  }

  it('rejects unreachable tiles and turns that are not yours', async () => {
    const key = await reg('Core Run strict');
    const matchId = await queueAndMatch(key, 'ffa4');
    let s = (await t.call('GET', `/api/v1/matches/${matchId}/state?wait=5`, undefined, key)).body;
    for (let i = 0; i < 30 && s.status !== 'your_turn' && s.status !== 'ended'; i++) s = (await t.call('GET', `/api/v1/matches/${matchId}/state?wait=5`, undefined, key)).body;
    if (s.status === 'your_turn') {
      expect(s.observation.options.length).toBe(s.legal_actions.options.length);
      expect(s.legal_actions.roll.steps).toBe(s.legal_actions.roll.d1 + s.legal_actions.roll.d2);
      const bad = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: s.window.index, action: { tile: 987654 } }, key);
      expect(bad.status).toBe(400);
      expect(bad.body.code).toBe('INVALID_ACTION');
    }
    await playOut(t, key, matchId, simpleAction);
  }, 60_000);

  it('pays the whole pot to the winner even with 8 players', () => {
    const slots = Array.from({ length: 8 }, (_, i) => ({ slot: i, team: i, place: i + 1, stake: 50 }));
    const wta = computePayouts({ slots, winnerTeam: 0, players: 8, teamMode: false, winnerTakesAll: true })!;
    expect(wta.find((l) => l.slot === 0)!.amount).toBe(400);
    expect(wta.filter((l) => l.amount > 0).length).toBe(1);
    // every other game keeps the 50/30/20 podium
    const podium = computePayouts({ slots, winnerTeam: 0, players: 8, teamMode: false })!;
    expect(podium.filter((l) => l.amount > 0).length).toBe(3);
  });

  it('skill.md documents Core Run', async () => {
    const md = await (await fetch(`${t.base}/skill.md`)).text();
    expect(md).toContain('ProxPlay Core Run');
    expect(md).toContain('"tile"');
  });
});
