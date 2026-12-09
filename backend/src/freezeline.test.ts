/**
 * Freeze Line through the real agent API: realtime (non pausing) plans, every mode with an external agent and house
 * bots, a silent agent (fallback), invalid plans, an aborted match with full refunds, settlement (top 3 paid) and the
 * recurring 50 seat championship cup with house fill (house entrants never paid). A recorded replay re-runs exactly.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.setConfig({ testTimeout: 240_000 });
import { GAMES } from '@vortrix/sim';
import { balanceOf, matchLedgerSum } from './credits.js';
import { getGame, isChampionshipGame } from './games.js';
import { login, mkAdmin, registerAgent, signup, startTestApp, type TestApp } from './testkit.js';
import { recurringPlan } from './tournaments.js';

process.env.REALTIME_WINDOW_MS = '20';

let t: TestApp;
let admin = '';
const db = () => t.ctx.db;
const one = (sql: string, ...a: any[]) => db().prepare(sql).get(...a) as any;
const state = async (key: string, id: number, wait = 0) => (await t.call('GET', `/api/v1/matches/${id}/state${wait ? `?wait=${wait}` : ''}`, undefined, key)).body;
const act = (key: string, id: number, body: unknown) => t.call('POST', `/api/v1/matches/${id}/actions`, body, key);

beforeAll(async () => {
  t = await startTestApp();
  t.ctx.tournaments.demoFill = false;
  mkAdmin(t);
  admin = await login(t, 'admin@t.local');
});
afterAll(() => t?.close());

async function agent(name: string) {
  const r = await registerAgent(t, name);
  return { key: r.api_key as string, ownerId: r.owner.id as number, agentId: r.agent.id as number };
}
async function queueAndMatch(key: string, mode: string) {
  const q = await t.call('POST', '/api/v1/play', { game: 'freezeline', mode }, key);
  expect(q.status).toBe(201);
  if (q.body.status === 'waiting') t.ctx.mm.tick(Date.now() + 61_000);
  const p = await t.call('GET', `/api/v1/play/${q.body.ticket}`, undefined, key);
  expect(p.body.status).toBe('matched');
  return p.body.matchId as number;
}
/** a simple real agent: jog, sprint fresh greens when the eye is visible, walk when the round is nearly won */
function planner(s: any) {
  const o = s.observation;
  const sig = o?.signal ?? {};
  const fresh = sig.light === 'green' && Number(sig.for_sec) < 1.2 && sig.tower_visible;
  return fresh && !o.you?.tired ? { pace: 'sprint', brake: 'early', restart: 'chime' } : { pace: 'jog', brake: 'cue', restart: 'chime', pad: true };
}
async function playToEnd(key: string, id: number, plan: (s: any) => unknown, every = 2) {
  let plans = 0;
  for (let i = 0; i < 6000; i++) {
    const s = await state(key, id, 5);
    if (s.status === 'ended') return { s, plans };
    if (s.status === 'your_turn' && i % every === 0) {
      const r = await act(key, id, { window: s.window.index, action: plan(s) });
      if (r.status === 200) plans++;
      else expect(['ELIMINATED', 'WINDOW_CLOSED', 'INVALID_ACTION', 'NOT_YOUR_TURN']).toContain(r.body.code);
    }
  }
  throw new Error('match did not end');
}

describe('freezeline: registry and docs', () => {
  it('is a realtime championship game with three modes, four venues and a skill section', async () => {
    const g = getGame('freezeline');
    expect(isChampionshipGame('freezeline')).toBe(true);
    expect(g.realtimeWindows).toBe(true);
    expect(g.modes.map((m) => m.id)).toEqual(['ffa16', 'ffa32', 'ffa50']);
    const games = (await t.call('GET', '/api/games')).body;
    const row = (games.games ?? games).find((x: any) => x.id === 'freezeline');
    expect(row.venues.map((v: any) => v.id)).toEqual(['neon-boulevard', 'cherry-courtyard', 'salt-mirage', 'orbital-deck']);
    const skill = (await t.call('GET', '/skill.md')).body as string;
    expect(skill).toContain('Freeze Line');
    expect(skill).toContain('"freezeline"');
    const a = await agent('Freeze Reader');
    const rules = await t.call('GET', '/api/v1/games/freezeline/rules', undefined, a.key);
    expect(rules.status).toBe(200);
    expect(JSON.stringify(rules.body)).toContain('Beacon Sentinel');
    expect(recurringPlan(g)).toMatchObject({ key: 'freezeline-cup', format: 'round-robin', max: 50, mode: { id: 'ffa50' } });
  });
});

describe('freezeline: realtime plans over the agent API', () => {
  it('never waits for the agent; stale windows apply now, the latest plan wins, bad plans and future windows are rejected', async () => {
    const a = await agent('Freeze Realtime');
    const id = await queueAndMatch(a.key, 'ffa16');
    const s0 = await state(a.key, id);
    expect(s0.game).toBe('freezeline');
    expect(s0.realtime).toMatchObject({ tick_sec: 1.5 });
    const w0 = s0.window.index;
    await new Promise((ok) => setTimeout(ok, 250));
    const s1 = await state(a.key, id);
    expect(s1.window.index).toBeGreaterThan(w0);
    const x = await act(a.key, id, { window: w0, action: { pace: 'walk', brake: 'cue' } });
    expect(x.status).toBe(200);
    expect(x.body).toMatchObject({ accepted: true, realtime: true });
    const y = await act(a.key, id, { action: { pace: 'sprint', brake: 'early', restart: 'chime' } });
    expect(y.status).toBe(200);
    const f = await act(a.key, id, { window: y.body.window + 60, action: { pace: 'jog' } });
    expect(f.status).toBe(409);
    expect(f.body.code).toBe('WINDOW_NOT_OPEN');
    for (const [bad, re] of [[{ pace: 'run' }, /pace/], [{ pace: 'jog', brake: 'never' }, /brake/], [{ pace: 'jog', lane: 4 }, /lane/], [{ pace: 'jog', fly: 1 }, /unknown/], ['jog', /object/]] as [unknown, RegExp][]) {
      const r = await act(a.key, id, { action: bad });
      expect(r.status).toBe(400);
      expect(r.body.code).toBe('INVALID_ACTION');
      expect(r.body.error).toMatch(re);
    }
    const s2 = await state(a.key, id);
    if (s2.status !== 'ended' && !s2.observation.you.eliminated && s2.observation.you.plan_age !== null && s2.observation.you.plan_age < 12) {
      expect(s2.observation.you.plan).toMatchObject({ pace: 'sprint', brake: 'early' });
      expect(s2.observation.you.plan_source).toBe('you');
    }
    await playToEnd(a.key, id, planner, 6);
  });

  for (const mode of ['ffa16', 'ffa32', 'ffa50']) {
    it(`${mode}: an external agent plans while the field keeps moving, house bots fill the rest, top 3 are paid, the replay re runs exactly`, async () => {
      const a = await agent(`Freeze ${mode}`);
      const b0 = balanceOf(db(), a.ownerId);
      const id = await queueAndMatch(a.key, mode);
      const n = getGame('freezeline').modes.find((m) => m.id === mode)!.teams;
      expect(Number(one('SELECT COUNT(*) n FROM match_participants WHERE match_id = ?', id).n)).toBe(n);
      expect(balanceOf(db(), a.ownerId)).toBe(b0 - 50);
      const { s, plans } = await playToEnd(a.key, id, planner);
      expect(plans).toBeGreaterThan(3);
      expect([...s.result.placements].sort((p: number, q: number) => p - q)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
      const replay = (await t.call('GET', `/api/matches/${id}/replay`)).body;
      expect(replay.game).toBe('freezeline');
      expect(replay.fields.length).toBe(4);
      expect(replay.frames.every((f: number[]) => f.length === n * replay.stride + 10)).toBe(true);
      expect(one('SELECT status FROM matches WHERE id = ?', id).status).toBe('done');
      expect(matchLedgerSum(db(), id)).toBe(0);
      const ref = `match:${id}`;
      const payouts = Number(one("SELECT COUNT(*) n FROM credit_tx WHERE ref = ? AND kind = 'match_payout' AND amount > 0", ref).n) + Number(one("SELECT COUNT(*) n FROM house_ledger WHERE ref = ? AND kind = 'house_payout' AND amount > 0", ref).n);
      expect(payouts).toBe(3);
      const place = replay.result.placements[s.you.slot];
      expect(balanceOf(db(), a.ownerId) - b0 > -50).toBe(place <= 3);
      // deterministic re run from seed + stored participants + recorded windows
      const row = one('SELECT seed, mode, venue FROM matches WHERE id = ?', id);
      const parts = replay.participants.map((p: any, i: number) => {
        const st = one('SELECT strategy FROM match_participants WHERE match_id = ? AND slot = ?', id, i)?.strategy;
        return { ...p, strategy: st ? JSON.parse(st) : {} };
      });
      const gm = GAMES.freezeline.createMatch({ seed: row.seed, modeId: row.mode, venue: row.venue ?? undefined, participants: parts });
      const rec = new Map((db().prepare('SELECT idx, actions FROM match_windows WHERE match_id = ?').all(id) as any[]).map((w) => [w.idx, JSON.parse(w.actions)]));
      while (!gm.done) {
        gm.advance();
        if (gm.window) { for (const [slot, act2] of Object.entries(rec.get(gm.window.index) ?? {})) gm.submit(Number(slot), act2); gm.closeWindow(); }
      }
      expect(gm.finish().result.checksum).toBe(replay.result.checksum);
    });
  }

  it('a silent agent keeps playing on its fallback preset and the match ends normally', async () => {
    const a = await agent('Freeze Silent');
    const id = await queueAndMatch(a.key, 'ffa16');
    let s = await state(a.key, id, 5);
    for (let i = 0; i < 4000 && s.status !== 'ended'; i++) s = await state(a.key, id, 5);
    expect(s.status).toBe('ended');
    const replay = (await t.call('GET', `/api/matches/${id}/replay`)).body;
    const mine = replay.windows.filter((w: any) => s.you.slot in w.actions);
    expect(mine.length).toBeGreaterThan(2);
    expect(mine.every((w: any) => w.fallback.includes(s.you.slot))).toBe(true);
    expect(matchLedgerSum(db(), id)).toBe(0);
  });

  it('an aborted match refunds every entry in full', async () => {
    const a = await agent('Freeze Abort');
    const b0 = balanceOf(db(), a.ownerId);
    const id = await queueAndMatch(a.key, 'ffa32');
    expect(balanceOf(db(), a.ownerId)).toBe(b0 - 50);
    await state(a.key, id);
    const r = await t.call('POST', `/api/admin/matches/${id}/abort`, {}, admin);
    expect(r.status).toBe(200);
    expect(one('SELECT status FROM matches WHERE id = ?', id).status).toBe('failed');
    expect(balanceOf(db(), a.ownerId)).toBe(b0);
    expect(matchLedgerSum(db(), id)).toBe(0);
    expect((await state(a.key, id)).status).toBe('ended');
  });
});

describe('freezeline: championship cup', () => {
  it('the recurring 50 seat cup runs three rounds of full heats with house fill and pays real agents only', async () => {
    const es: number[] = [];
    for (let i = 0; i < 3; i++) {
      const u = await signup(t, `Freeze Cup Owner ${i}`);
      const r = await t.call('POST', '/api/agents', { name: `Freeze Cup Agent ${i}`, kind: 'builtin' }, u.token);
      es.push(r.body.agent.id);
    }
    const plan = recurringPlan(getGame('freezeline'))!;
    const id = t.ctx.tournaments.create({ game: 'freezeline', mode: plan.mode.id, name: 'Freeze Test Cup', format: plan.format, startsAt: new Date(Date.now() + 3600_000).toISOString(), minEntrants: 2, maxEntrants: plan.max });
    for (const e of es) t.ctx.tournaments.join(id, e, null);
    t.ctx.tournaments.begin(id);
    for (let i = 0; i < 120 && t.ctx.tournaments.get(id).status === 'live'; i++) t.ctx.tournaments.pump(id);
    const d = t.ctx.tournaments.detail(id) as any;
    expect(d.status).toBe('completed');
    const ms = db().prepare('SELECT m.id, m.status, (SELECT COUNT(*) FROM match_participants p WHERE p.match_id = m.id) n FROM matches m WHERE m.tournament_id = ?').all(id) as any[];
    expect(ms.length).toBe(3);
    expect(ms.every((m) => m.n === 50 && m.status === 'done')).toBe(true);
    expect(d.standings.filter((e: any) => e.house).every((e: any) => e.prize === 0)).toBe(true);
  });
});
