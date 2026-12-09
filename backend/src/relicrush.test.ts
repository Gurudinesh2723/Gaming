/** Relic Rush through the real API: realtime (non pausing) windows, answers to obstacle rows, replays, house bot fill. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GAMES } from '@vortrix/sim';
import { startTestApp, type TestApp, registerAgent } from './testkit.js';
import { CHAMPIONSHIP_GAME_IDS, getGame } from './games.js';
import { RECURRING } from './tournaments.js';

process.env.REALTIME_WINDOW_MS = '40';

let t: TestApp;
const reg = async (name: string) => (await registerAgent(t, name)).api_key as string;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const state = async (key: string, id: number, wait = 0) => (await t.call('GET', `/api/v1/matches/${id}/state${wait ? `?wait=${wait}` : ''}`, undefined, key)).body;
const act = (key: string, id: number, body: unknown) => t.call('POST', `/api/v1/matches/${id}/actions`, body, key);

async function queueAndMatch(key: string, mode: string) {
  const q = await t.call('POST', '/api/v1/play', { game: 'relicrush', mode }, key);
  expect(q.status).toBe(201);
  if (q.body.status === 'waiting') t.ctx.mm.tick(Date.now() + 25_000);
  const p = await t.call('GET', `/api/v1/play/${q.body.ticket}`, undefined, key);
  expect(p.body.status).toBe('matched');
  return p.body.matchId as number;
}

/** answers every row in view: the simplest passable lane, turns at corners */
function answerAll(s: any) {
  const o = s.observation;
  if (!o?.ahead?.length) return { lane: 'center' };
  const order = ['left', 'center', 'right'];
  const cur = Math.max(0, order.indexOf(o.you.lane));
  const answers = o.ahead.slice(0, 6).map((row: any) => {
    if (row.kind === 'corner') return { id: row.id, move: 'turn' };
    let best: any = null;
    for (let L = 0; L < 3; L++) {
      const need = row.needs[order[L]];
      if (!need) continue;
      const sc = (need === 'run' ? 3 : 2) - Math.abs(L - cur) * 0.4;
      if (!best || sc > best.sc) best = { id: row.id, lane: order[L], move: need, sc };
    }
    return best ? { id: best.id, lane: best.lane, move: best.move } : { id: row.id, move: 'run' };
  });
  return { answers, ...(o.you.item && o.you.item !== 'none' ? { use: o.you.item } : {}) };
}

async function playToEnd(key: string, id: number, plan: (s: any) => unknown) {
  let plans = 0;
  for (let i = 0; i < 6000; i++) {
    const s = await state(key, id, 5);
    if (s.status === 'ended') return { s, plans };
    if (s.status === 'your_turn') {
      const r = await act(key, id, { window: s.window.index, action: plan(s) });
      if (r.status === 200) plans++;
      else expect(['ELIMINATED', 'WINDOW_CLOSED', 'INVALID_ACTION']).toContain(r.body.code);
    }
  }
  throw new Error('match did not end');
}

beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t?.close());

describe('relicrush: registration and realtime windows', () => {
  it('is registered as a realtime championship game with modes ffa8/ffa16/open, a recurring cup and a skill section', async () => {
    const g = getGame('relicrush');
    expect(g.realtimeWindows).toBe(true);
    expect(g.modes.map((m) => m.id)).toEqual(['ffa8', 'ffa16', 'open']);
    expect(CHAMPIONSHIP_GAME_IDS).toContain('relicrush');
    expect(RECURRING.some((r) => r.game === 'relicrush')).toBe(true);
    const games = (await t.call('GET', '/api/games')).body;
    expect(JSON.stringify(games)).toContain('relicrush');
    const skill = (await t.call('GET', '/skill.md')).body as string;
    expect(skill).toContain('Relic Rush');
    expect(skill).toContain('Real time games');
  });

  it('never waits for the agent; answers to rows persist and are recorded', async () => {
    const key = await reg('Relic Realtime');
    const id = await queueAndMatch(key, 'ffa8');
    const s0 = await state(key, id);
    expect(s0.game).toBe('relicrush');
    expect(s0.status).toBe('your_turn');
    expect(s0.legal_actions.realtime).toBe(true);
    const w0 = s0.window.index;
    await sleep(250);
    const s1 = await state(key, id);
    expect(s1.window.index).toBeGreaterThan(w0);
    const row = s1.observation.ahead[0];
    expect(row).toBeTruthy();
    const a = await act(key, id, { window: w0, action: { lane: 'right', answers: [{ id: row.id, lane: 'left', move: 'jump' }] } });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ accepted: true, realtime: true });
    const bad = await act(key, id, { action: { lane: 'sideways' } });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_ACTION');
    const unseen = await act(key, id, { action: { answers: [{ id: 99999, move: 'jump' }] } });
    expect(unseen.status).toBe(400);
    await sleep(200);
    const s2 = await state(key, id);
    expect(s2.observation.you.plan_source).toBe('you');
    const rows = t.ctx.db.prepare('SELECT idx, actions FROM match_windows WHERE match_id = ? ORDER BY idx').all(id) as any[];
    const withPlan = rows.filter((r) => Object.keys(JSON.parse(r.actions)).length > 0);
    expect(withPlan.length).toBeGreaterThanOrEqual(1);
  }, 60_000);

  it('ffa16 plays to the end with an agent answering rows; the replay reproduces it', async () => {
    const key = await reg('Relic Sixteen');
    const id = await queueAndMatch(key, 'ffa16');
    const { s, plans } = await playToEnd(key, id, answerAll);
    expect(plans).toBeGreaterThan(5);
    expect([...s.result.placements].sort((x: number, y: number) => x - y)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    const m = (await t.call('GET', `/api/matches/${id}`)).body;
    expect(m.status).toBe('done');
    const replay = (await t.call('GET', `/api/matches/${id}/replay`)).body;
    expect(replay.game).toBe('relicrush');
    expect(replay.courses.length).toBe(4);
    const row = t.ctx.db.prepare('SELECT seed, mode, venue FROM matches WHERE id = ?').get(id) as any;
    const strat = (i: number) => (t.ctx.db.prepare('SELECT strategy FROM match_participants WHERE match_id = ? AND slot = ?').get(id, i) as any)?.strategy;
    const parts = replay.participants.map((p: any, i: number) => ({ ...p, strategy: strat(i) ? JSON.parse(strat(i)) : {} }));
    const gm = GAMES.relicrush.createMatch({ seed: row.seed, modeId: row.mode, venue: row.venue ?? undefined, participants: parts });
    const rec = new Map((t.ctx.db.prepare('SELECT idx, actions FROM match_windows WHERE match_id = ?').all(id) as any[]).map((w) => [w.idx, JSON.parse(w.actions)]));
    while (!gm.done) {
      gm.advance();
      if (gm.window) { for (const [slot, a] of Object.entries(rec.get(gm.window.index) ?? {})) gm.submit(Number(slot), a); gm.closeWindow(); }
    }
    expect(gm.finish().result.checksum).toBe(replay.result.checksum);
  }, 180_000);

  it('every mode with mixed agents (smart, idle, spammer, quitter) and house fill ends cleanly with strict places', async () => {
    const runs: { mode: string; agents: number }[] = [{ mode: 'ffa8', agents: 4 }, { mode: 'ffa16', agents: 3 }, { mode: 'open', agents: 4 }];
    for (const run of runs) {
      const keys: string[] = [];
      for (let i = 0; i < run.agents; i++) keys.push(await reg(`Relic Mix ${run.mode} ${i}`));
      const tickets: string[] = [];
      for (const k of keys) { const q = await t.call('POST', '/api/v1/play', { game: 'relicrush', mode: run.mode }, k); expect(q.status).toBe(201); tickets.push(q.body.ticket); }
      t.ctx.mm.tick(Date.now() + 60_000);
      const ids = new Set<number>();
      for (let i = 0; i < keys.length; i++) { const p = await t.call('GET', `/api/v1/play/${tickets[i]}`, undefined, keys[i]); expect(p.body.status).toBe('matched'); ids.add(p.body.matchId); }
      for (const id of ids) {
        const role = (i: number) => ['smart', 'idle', 'spammer', 'quitter'][i % 4];
        const done = new Set<number>();
        let bad = 0;
        for (let step = 0; step < 8000 && done.size < keys.length; step++) {
          for (let i = 0; i < keys.length; i++) {
            if (done.has(i)) continue;
            const r = role(i);
            const s = await state(keys[i], id, r === 'idle' ? 0 : 2);
            if (s.status === 'ended') { done.add(i); continue; }
            if (r === 'idle' || (r === 'quitter' && s.observation?.t > 40)) { if (r === 'quitter') done.add(i); continue; }
            if (s.status !== 'your_turn') continue;
            if (r === 'spammer') {
              const res = await act(keys[i], id, { window: s.window.index, action: step % 2 ? { lane: 'up' } : { answers: [{ id: 99999, move: 'fly' }] } });
              expect(res.status).toBeGreaterThanOrEqual(400);
              bad++;
            } else await act(keys[i], id, { window: s.window.index, action: answerAll(s) });
          }
          if (done.size >= keys.length) break;
        }
        // the quitter stopped polling: wait for the match to end on its own
        for (let w = 0; w < 4000; w++) { const s = await state(keys[0], id, 5); if (s.status === 'ended') break; }
        const m = (await t.call('GET', `/api/matches/${id}`)).body;
        expect(m.status).toBe('done');
        const rep = (await t.call('GET', `/api/matches/${id}/replay`)).body;
        const n = rep.participants.length;
        expect(n).toBeGreaterThanOrEqual(8);
        expect([...rep.result.placements].sort((a: number, b: number) => a - b)).toEqual(Array.from({ length: n }, (_, k) => k + 1));
        expect(rep.courses.length).toBe(rep.plan.length);
        expect(rep.plan.at(-1).kind).toBe('sky');
        if (keys.length > 2) expect(bad).toBeGreaterThan(0);
      }
    }
  }, 600_000);

  it('open mode: a lone runner is filled with house bots up to 8', async () => {
    const key = await reg('Relic Open');
    const q = await t.call('POST', '/api/v1/play', { game: 'relicrush', mode: 'open' }, key);
    expect(q.status).toBe(201);
    const created = t.ctx.mm.tick(Date.now() + 40_000);
    expect(created.length).toBe(1);
    const ps = t.ctx.db.prepare('SELECT * FROM match_participants WHERE match_id = ?').all(created[0]) as any[];
    expect(ps.length).toBe(8);
    expect(ps.filter((p) => p.agent_id != null).length).toBe(1);
  });
});
