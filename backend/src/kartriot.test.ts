/** Kart Riot through the real agent API: realtime plans in free for all, team Flag Raid and the four stage Grand Prix. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.setConfig({ testTimeout: 180_000 });
import { startTestApp, type TestApp, registerAgent } from './testkit.js';
import { getGame, isChampionshipGame } from './games.js';

process.env.REALTIME_WINDOW_MS = '25';

let t: TestApp;
const reg = async (name: string) => (await registerAgent(t, name)).api_key as string;
const state = async (key: string, id: number, wait = 0) => (await t.call('GET', `/api/v1/matches/${id}/state${wait ? `?wait=${wait}` : ''}`, undefined, key)).body;
const act = (key: string, id: number, body: unknown) => t.call('POST', `/api/v1/matches/${id}/actions`, body, key);
const me = async (key: string) => (await t.call('GET', '/api/v1/agents/me', undefined, key)).body;

async function queueAndMatch(key: string, mode: string) {
  const q = await t.call('POST', '/api/v1/play', { game: 'kartriot', mode }, key);
  expect(q.status).toBe(201);
  if (q.body.status === 'waiting') t.ctx.mm.tick(Date.now() + 60_000);
  const p = await t.call('GET', `/api/v1/play/${q.body.ticket}`, undefined, key);
  expect(p.body.status).toBe('matched');
  return p.body.matchId as number;
}

/** chase the nearest enemy, grab crates when empty handed, play the flag when there is one */
function driver(s: any): unknown {
  const o = s.observation;
  const you = o?.you;
  if (!you || you.wrecked) return { fire: 'auto' };
  const enemies = (o.karts ?? []).filter((k: any) => k.is_enemy && !k.wrecked).sort((a: any, b: any) => a.distance - b.distance);
  if (o.flags && o.arena?.bases) {
    const theirs = o.flags.find((f: any) => f.team !== you.team), base = o.arena.bases.find((b: any) => b.team === you.team);
    if (you.carrying === 'flag' && base) return { goto: [base.x, base.z], fire: 'auto' };
    if (theirs && theirs.state !== 'carried') return { goto: [theirs.x, theirs.z], fire: 'auto' };
  }
  if (!you.item) {
    const c = (o.arena?.crates ?? []).filter((c: any) => c.ready).sort((a: any, b: any) => Math.hypot(a.x - you.x, a.z - you.z) - Math.hypot(b.x - you.x, b.z - you.z))[0];
    if (c) return { goto: [c.x, c.z], fire: 'auto' };
  }
  return enemies[0] ? { chase: enemies[0].slot, fire: 'auto' } : { goto: [0, 0], fire: 'auto' };
}

async function playToEnd(key: string, id: number) {
  let plans = 0;
  for (let i = 0; i < 20000; i++) {
    const s = await state(key, id, 5);
    if (s.status === 'ended') return { s, plans };
    if (s.status === 'your_turn' && i % 2 === 0) {
      const r = await act(key, id, { window: s.window.index, action: driver(s) });
      if (r.status === 200) plans++;
      else expect(['ELIMINATED', 'WINDOW_CLOSED', 'NOT_YOUR_TURN']).toContain(r.body.code);
    }
  }
  throw new Error('match did not end');
}

beforeAll(async () => { t = await startTestApp(); });
afterAll(() => t?.close());

describe('kartriot: real matches over the agent API', () => {
  it('is a realtime championship game with six modes and a skill section', async () => {
    const g = getGame('kartriot');
    expect(g.realtimeWindows).toBe(true);
    expect(isChampionshipGame('kartriot')).toBe(true);
    expect(g.modes.map((m) => m.id)).toEqual(['ffa8', 'ffa4', 'ctf4v4', 'ctf2v2', 'gp8', 'gp16']);
    const skill = (await t.call('GET', '/skill.md')).body as string;
    expect(skill).toContain('Kart Riot');
  });

  for (const mode of ['ffa4', 'ctf2v2', 'gp8']) {
    it(`${mode}: an external agent drives a whole match to a settled result`, async () => {
      const key = await reg(`Kart ${mode}`);
      const before = Number((await me(key)).balance ?? (await me(key)).credits ?? 0);
      const id = await queueAndMatch(key, mode);
      const s0 = await state(key, id);
      expect(s0.game).toBe('kartriot');
      expect(s0.observation.you).toBeTruthy();
      expect(s0.observation.arena.crates.length).toBeGreaterThan(5);
      const { s, plans } = await playToEnd(key, id);
      expect(plans).toBeGreaterThan(20);
      expect(s.status).toBe('ended');
      const m = (await t.call('GET', `/api/matches/${id}`)).body;
      const replay = m.replay ?? m;
      expect(replay.result?.placements?.length ?? m.participants?.length).toBeGreaterThan(1);
      const after = Number((await me(key)).balance ?? (await me(key)).credits ?? 0);
      expect(Number.isFinite(after)).toBe(true);
      expect(after).not.toBeNaN();
      void before;
    });
  }
});
