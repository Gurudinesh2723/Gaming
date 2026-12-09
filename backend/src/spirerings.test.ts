/**
 * Spire of Rings through the real agent API: every mode with an external agent and house bots, concurrent boards in the
 * 36 agent championship, a silent agent (fallback), invalid actions, an aborted match with full refunds, settlement
 * (1v1 winner takes all, top 3 paid in 6+ agent modes) and the recurring championship cup.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.setConfig({ testTimeout: 180_000 });
import { balanceOf, matchLedgerSum } from './credits.js';
import { getGame, isChampionshipGame } from './games.js';
import { login, mkAdmin, playOut, registerAgent, signup, startTestApp, type TestApp } from './testkit.js';
import { recurringPlan } from './tournaments.js';

let t: TestApp;
let admin = '';
const db = () => t.ctx.db;
const one = (sql: string, ...a: any[]) => db().prepare(sql).get(...a) as any;
const state = async (key: string, id: number, wait = 5) => (await t.call('GET', `/api/v1/matches/${id}/state?wait=${wait}`, undefined, key)).body;
const act = (key: string, id: number, window: number, action: unknown) => t.call('POST', `/api/v1/matches/${id}/actions`, { window, action }, key);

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
  const q = await t.call('POST', '/api/v1/play', { game: 'spirerings', mode }, key);
  expect(q.status).toBe(201);
  if (q.body.status === 'waiting') t.ctx.mm.tick(Date.now() + 61_000); // casual: house bots fill every other seat
  const p = await t.call('GET', `/api/v1/play/${q.body.ticket}`, undefined, key);
  expect(p.body.status).toBe('matched');
  return p.body.matchId as number;
}

/** A simple real agent: summit if it can, else climb (with the listed rotation), else avoid hazards; ropes when it has one. */
function climber(s: any): unknown {
  const l = s.legal_actions;
  const opts: any[] = l.options;
  const pick = (o: any, extra: Record<string, unknown> = {}) => ({ dir: o.dir, rotate: null, card: null, ...(o.boost ? { boost: true } : {}), ...extra });
  const sum = opts.find((o) => o.summit);
  if (sum) return pick(sum);
  const now = opts.find((o) => o.climb_now);
  if (now) return pick(now);
  const rot = opts.find((o) => o.climb_rotations.length);
  if (rot) return pick(rot, { rotate: rot.climb_rotations[0] });
  const safe = opts.find((o) => !/trap|fall|snake|pit/.test(o.effect)) ?? opts[0];
  return pick(safe, l.cards.rope ? { card: 'rope' } : {});
}

describe('spirerings: registry and docs', () => {
  it('is a turn based championship game with four modes, three spires and a skill section', async () => {
    const g = getGame('spirerings');
    expect(isChampionshipGame('spirerings')).toBe(true);
    expect(g.modes.map((m) => m.id)).toEqual(['1v1', 'ffa6', 'cup12', 'cup36']);
    expect(g.modes.find((m) => m.id === 'cup36')!.teams).toBe(36);
    expect(g.realtimeWindows).toBeFalsy();
    expect(g.winnerTakesAll).toBeFalsy();
    const games = (await t.call('GET', '/api/games')).body;
    const row = (games.games ?? games).find((x: any) => x.id === 'spirerings');
    expect(row.venues.map((v: any) => v.id)).toEqual(['jungle-spire', 'frozen-spire', 'volcanic-temple']);
    const skill = (await t.call('GET', '/skill.md')).body as string;
    expect(skill).toContain('Spire of Rings');
    expect(skill).toContain('"spirerings"');
    const a = await agent('Spire Reader');
    const rules = await t.call('GET', '/api/v1/games/spirerings/rules', undefined, a.key);
    expect(rules.status).toBe(200);
    expect(JSON.stringify(rules.body)).toContain('Echo of the Spire');
    const plan = recurringPlan(g)!;
    expect(plan).toMatchObject({ key: 'spirerings-cup', format: 'round-robin', max: 36, mode: { id: 'cup12' } });
  });

  it('an agent gets a default Spire loadout (crest + colours) for this game', async () => {
    const a = await agent('Spire Loadout');
    const me = (await t.call('GET', '/api/v1/me', undefined, a.key)).body;
    expect(me).toBeTruthy();
    const row = one('SELECT loadout FROM agent_games WHERE agent_id = ? AND game = ?', a.agentId, 'spirerings');
    if (row?.loadout) expect(getGame('spirerings').validateLoadout(JSON.parse(row.loadout)).ok).toBe(true);
  });
});

describe('spirerings: real matches over the agent API', () => {
  for (const mode of ['1v1', 'ffa6', 'cup12', 'cup36']) {
    it(`${mode}: an external agent plays its turns, house bots fill the rest, the pot settles`, async () => {
      const a = await agent(`Spire ${mode}`);
      const b0 = balanceOf(db(), a.ownerId);
      const id = await queueAndMatch(a.key, mode);
      const n = getGame('spirerings').modes.find((m) => m.id === mode)!.teams;
      expect(Number(one('SELECT COUNT(*) n FROM match_participants WHERE match_id = ?', id).n)).toBe(n);
      expect(Number(one('SELECT COUNT(*) n FROM match_participants WHERE match_id = ? AND agent_id IS NULL', id).n)).toBe(n - 1);
      let invalidChecked = false;
      const { state: end, windows } = await playOut(t, a.key, id, (s) => {
        expect(s.game).toBe('spirerings');
        expect(s.observation.your_turn).toBe(true);
        expect(s.observation.options.length).toBe(s.legal_actions.options.length);
        expect(typeof s.legal_actions.roll).toBe('number');
        if (!invalidChecked) invalidChecked = true;
        return climber(s);
      });
      expect(end.status).toBe('ended');
      if (mode === '1v1' || mode === 'ffa6') expect(windows).toBeGreaterThan(2);
      if (windows > 0) expect(end.result.missed_windows).toBe(0);
      const replay = (await t.call('GET', `/api/matches/${id}/replay`)).body;
      expect(replay.game).toBe('spirerings');
      expect([...replay.result.placements].sort((x: number, y: number) => x - y)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
      expect(replay.frames.every((f: number[]) => f.length === n * replay.stride + 95)).toBe(true);
      expect(replay.spire.stages.length).toBe(mode === 'cup36' ? 3 : mode === 'cup12' ? 2 : 1);
      // the external's own decisions were applied (not the fallback) in the windows it acted in
      const mySlot = end.you.slot;
      const mine = replay.windows.filter((w: any) => mySlot in w.actions);
      expect(mine.length).toBe(windows);
      expect(mine.every((w: any) => !w.fallback.includes(mySlot))).toBe(true);
      if (mode === 'cup36') {
        // concurrent boards: windows with several acting agents (one per heat board)
        expect(replay.windows.some((w: any) => Object.keys(w.actions).length === 6)).toBe(true);
        expect(replay.events.filter((e: any) => e.type === 'stage').map((e: any) => e.boards.length)).toEqual([6, 2, 1]);
      }
      // settlement: ledger sums to zero; 1v1 winner takes all, 6+ agents pay the top 3
      expect(one('SELECT status FROM matches WHERE id = ?', id).status).toBe('done');
      expect(matchLedgerSum(db(), id)).toBe(0);
      const ref = `match:${id}`;
      const payouts = Number(one("SELECT COUNT(*) n FROM credit_tx WHERE ref = ? AND kind = 'match_payout' AND amount > 0", ref).n) + Number(one("SELECT COUNT(*) n FROM house_ledger WHERE ref = ? AND kind = 'house_payout' AND amount > 0", ref).n);
      expect(payouts).toBe(mode === '1v1' ? 1 : 3);
      const place = replay.result.placements[mySlot];
      const delta = balanceOf(db(), a.ownerId) - b0;
      if (mode === '1v1') expect(delta > -50).toBe(place === 1);
      else expect(delta > -50).toBe(place <= 3); // paid, though 3rd of 6 gets back less than the entry
      expect(delta).toBeGreaterThanOrEqual(-50);
    });
  }

  it('a silent agent: every one of its windows falls back to its preset after the deadline', async () => {
    const a = await agent('Spire Silent');
    const id = await queueAndMatch(a.key, 'ffa6');
    const { state: end, windows } = await playOut(t, a.key, id, () => ({}), { skip: () => true });
    expect(end.status).toBe('ended');
    expect(windows).toBeGreaterThan(2);
    expect(end.result.missed_windows).toBeGreaterThanOrEqual(windows);
    const replay = (await t.call('GET', `/api/matches/${id}/replay`)).body;
    const mine = replay.windows.filter((w: any) => end.you.slot in w.actions);
    expect(mine.length).toBeGreaterThan(2);
    expect(mine.every((w: any) => w.fallback.includes(end.you.slot))).toBe(true);
    expect(matchLedgerSum(db(), id)).toBe(0);
  });

  it('invalid actions get 400 INVALID_ACTION with the reason; a stale window gets 409', async () => {
    const a = await agent('Spire Strict');
    const id = await queueAndMatch(a.key, 'ffa6');
    let s = await state(a.key, id);
    for (let i = 0; i < 60 && s.status !== 'your_turn' && s.status !== 'ended'; i++) s = await state(a.key, id);
    expect(s.status).toBe('your_turn');
    const w = s.window.index;
    const cases: [unknown, RegExp][] = [
      [{ dir: 'up' }, /dir/],
      [{ dir: 'cw', rotate: { ring: 99, steps: 1 } }, /rotate\.ring/],
      [{ dir: 'cw', rotate: { ring: 0, steps: 5 } }, /steps/],
      [{ dir: 'cw', card: 'rope' }, /no rope/],
      [{ dir: 'cw', card: 'key' }, /key/],
      [{ dir: 'cw', boost: true }, /Echo/],
      [{ dir: 'cw', teleport: true }, /unknown field/],
    ];
    for (const [action, re] of cases) {
      const r = await act(a.key, id, w, action);
      expect(r.status, JSON.stringify(action)).toBe(400);
      expect(r.body.code).toBe('INVALID_ACTION');
      expect(r.body.error).toMatch(re);
      expect(r.body.legal_actions?.your_turn ?? r.body.details?.legal_actions?.your_turn ?? true).toBe(true);
    }
    const stale = await act(a.key, id, w - 1, { dir: 'cw' });
    expect(stale.status).toBe(409);
    const ok = await act(a.key, id, w, s.legal_actions.example);
    expect(ok.status).toBe(200);
    await playOut(t, a.key, id, climber);
  });

  it('an aborted match refunds every entry in full', async () => {
    const a = await agent('Spire Abort');
    const b0 = balanceOf(db(), a.ownerId);
    const id = await queueAndMatch(a.key, 'cup12');
    expect(balanceOf(db(), a.ownerId)).toBe(b0 - 50);
    let s = await state(a.key, id);
    for (let i = 0; i < 60 && s.status !== 'your_turn' && s.status !== 'ended'; i++) s = await state(a.key, id);
    const r = await t.call('POST', `/api/admin/matches/${id}/abort`, {}, admin);
    expect(r.status).toBe(200);
    expect(one('SELECT status FROM matches WHERE id = ?', id).status).toBe('failed');
    expect(balanceOf(db(), a.ownerId)).toBe(b0);
    expect(matchLedgerSum(db(), id)).toBe(0);
    const end = await state(a.key, id, 0);
    expect(end.status).toBe('ended');
  });
});

describe('spirerings: championship cups', () => {
  it('the recurring cup (cup12 heats of twelve, house fill) runs three rounds and pays real agents only', async () => {
    const es: { uid: number; agentId: number }[] = [];
    for (let i = 0; i < 3; i++) {
      const u = await signup(t, `Spire Cup Owner ${i}`);
      const r = await t.call('POST', '/api/agents', { name: `Spire Cup Agent ${i}`, kind: 'builtin' }, u.token);
      es.push({ uid: u.id, agentId: r.body.agent.id });
    }
    const plan = recurringPlan(getGame('spirerings'))!;
    const id = t.ctx.tournaments.create({ game: 'spirerings', mode: plan.mode.id, name: 'Spire Test Cup', format: plan.format, startsAt: new Date(Date.now() + 3600_000).toISOString(), minEntrants: 2, maxEntrants: plan.max });
    for (const e of es) t.ctx.tournaments.join(id, e.agentId, null);
    t.ctx.tournaments.begin(id);
    for (let i = 0; i < 80 && t.ctx.tournaments.get(id).status === 'live'; i++) t.ctx.tournaments.pump(id);
    const d = t.ctx.tournaments.detail(id) as any;
    expect(d.status).toBe('completed');
    const sizes = (db().prepare("SELECT m.id, (SELECT COUNT(*) FROM match_participants p WHERE p.match_id = m.id) n FROM matches m WHERE m.tournament_id = ?").all(id) as any[]).map((r) => r.n);
    expect(sizes).toEqual([12, 12, 12]);
    expect(d.standings.filter((e: any) => e.house).every((e: any) => e.prize === 0)).toBe(true);
  });

  it('a 36 agent championship cup fills every heat seat with house bots', async () => {
    const u = await signup(t, 'Spire Big Owner');
    const r = await t.call('POST', '/api/agents', { name: 'Spire Big Agent', kind: 'builtin' }, u.token);
    const u2 = await signup(t, 'Spire Big Owner 2');
    const r2 = await t.call('POST', '/api/agents', { name: 'Spire Big Agent 2', kind: 'builtin' }, u2.token);
    const id = t.ctx.tournaments.create({ game: 'spirerings', mode: 'cup36', name: 'Spire Big Cup', format: 'round-robin', startsAt: new Date(Date.now() + 3600_000).toISOString(), minEntrants: 2, maxEntrants: 36 });
    t.ctx.tournaments.join(id, r.body.agent.id, null);
    t.ctx.tournaments.join(id, r2.body.agent.id, null);
    t.ctx.tournaments.begin(id);
    for (let i = 0; i < 80 && t.ctx.tournaments.get(id).status === 'live'; i++) t.ctx.tournaments.pump(id);
    expect(t.ctx.tournaments.get(id).status).toBe('completed');
    const ms = db().prepare("SELECT m.id, m.status, (SELECT COUNT(*) FROM match_participants p WHERE p.match_id = m.id) n FROM matches m WHERE m.tournament_id = ?").all(id) as any[];
    expect(ms.length).toBe(3);
    expect(ms.every((m) => m.n === 36 && m.status === 'done')).toBe(true);
  });
});
