/**
 * Storm Isle through the real agent API: realtime royales for every mode (20, 50 and 100 seats, the two lobby
 * championship) with external agents and house bots, a silent agent (plan TTL then fallback), invalid plans, an aborted
 * match with full refunds, settlement (top 3 paid, ledger sums to zero) and the recurring championship cup.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.setConfig({ testTimeout: 300_000 });
import { balanceOf, matchLedgerSum } from './credits.js';
import { getGame, isChampionshipGame } from './games.js';
import { login, mkAdmin, registerAgent, signup, simpleAction, startTestApp, type TestApp } from './testkit.js';
import { recurringPlan } from './tournaments.js';

process.env.REALTIME_WINDOW_MS = '20';

let t: TestApp;
let admin = '';
const db = () => t.ctx.db;
const one = (sql: string, ...a: any[]) => db().prepare(sql).get(...a) as any;
const state = async (key: string, id: number, wait = 5) => (await t.call('GET', `/api/v1/matches/${id}/state?wait=${wait}`, undefined, key)).body;
const act = (key: string, id: number, window: number | undefined, action: unknown) => t.call('POST', `/api/v1/matches/${id}/actions`, { window, action }, key);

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
async function queue(key: string, mode: string) {
  const q = await t.call('POST', '/api/v1/play', { game: 'stormisle', mode }, key);
  expect(q.status).toBe(201);
  return q.body.ticket as string;
}
async function matched(key: string, ticket: string) {
  const p = await t.call('GET', `/api/v1/play/${ticket}`, undefined, key);
  expect(p.body.status).toBe('matched');
  return p.body.matchId as number;
}
async function queueAndMatch(key: string, mode: string) {
  const tk = await queue(key, mode);
  t.ctx.mm.tick(Date.now() + 61_000); // house bots fill every other seat
  return matched(key, tk);
}

/** A small real agent: land a little off the suggestion, heal when hurt, fight what it sees, else head for the circle. */
function stormer(s: any): unknown {
  const o = s.observation;
  const you = o?.you;
  if (!you) return simpleAction(s);
  if (o.phase === 'airship' || o.phase === 'intro') return { land: [o.drop.suggested[0] + 5, o.drop.suggested[1] - 5], stance: 'loot' };
  const has = (k: string) => (you.items ?? []).some((i: any) => i.kind === k);
  if (you.hp < 50 && has('medkit') && !you.healing) return { use: 'medkit', stance: 'hide' };
  if (you.route_blocked && has('grapple')) return { use: 'grapple', stance: 'flee' };
  const e = (o.enemies ?? [])[0];
  if (e && you.weapon !== 'none') return { stance: 'fight', target: e.slot };
  if (!o.zone.inside || o.zone.distance_to_edge < 15) return { goto: [o.zone.next_x, o.zone.next_z], stance: 'loot' };
  return { stance: 'loot' };
}

/** long poll each tick, send a plan every other tick (or never), until the match ends */
async function playRealtime(key: string, id: number, choose: ((s: any) => unknown) | null) {
  let plans = 0, ticks = 0, rejected = 0;
  let last = -1;
  for (let i = 0; i < 30000; i++) {
    const s = await state(key, id, 5);
    if (s.status === 'ended') return { s, plans, ticks, rejected };
    if (s.status !== 'your_turn' || s.window.index === last) continue;
    last = s.window.index;
    ticks++;
    if (!choose || ticks % 2) continue;
    const r = await act(key, id, s.window.index, choose(s));
    if (r.status === 200) plans++;
    else { rejected++; expect(['ELIMINATED', 'WINDOW_CLOSED', 'NOT_YOUR_TURN', 'INVALID_ACTION'], JSON.stringify(r.body)).toContain(r.body.code); }
  }
  throw new Error('match did not end');
}

function checkSettled(id: number, n: number) {
  expect(one('SELECT status FROM matches WHERE id = ?', id).status).toBe('done');
  expect(matchLedgerSum(db(), id)).toBe(0);
  const ref = `match:${id}`;
  const payouts = Number(one("SELECT COUNT(*) n FROM credit_tx WHERE ref = ? AND kind = 'match_payout' AND amount > 0", ref).n) + Number(one("SELECT COUNT(*) n FROM house_ledger WHERE ref = ? AND kind = 'house_payout' AND amount > 0", ref).n);
  expect(payouts).toBe(3);
  expect(Number(one('SELECT COUNT(*) n FROM match_participants WHERE match_id = ?', id).n)).toBe(n);
}

describe('stormisle: registry and docs', () => {
  it('is a realtime championship game with four modes up to 100 seats and a skill section', async () => {
    const g = getGame('stormisle');
    expect(isChampionshipGame('stormisle')).toBe(true);
    expect(g.realtimeWindows).toBe(true);
    expect(g.winnerTakesAll).toBeFalsy();
    expect(g.modes.map((m) => [m.id, m.teams])).toEqual([['ffa50', 50], ['ffa100', 100], ['cup100', 100], ['ffa20', 20]]);
    const games = (await t.call('GET', '/api/games')).body;
    const row = (games.games ?? games).find((x: any) => x.id === 'stormisle');
    expect(row.venues.map((v: any) => v.id)).toEqual(['sky-archipelago', 'desert-mesa', 'frozen-citadel']);
    const skill = (await t.call('GET', '/skill.md')).body as string;
    expect(skill).toContain('Storm Isle');
    expect(skill).toContain('"stormisle"');
    const a = await agent('Storm Reader');
    const rules = await t.call('GET', '/api/v1/games/stormisle/rules', undefined, a.key);
    expect(rules.status).toBe(200);
    expect(JSON.stringify(rules.body)).toContain('Island collapse');
    const plan = recurringPlan(g)!;
    expect(plan).toMatchObject({ key: 'stormisle-cup', format: 'round-robin', max: 100, mode: { id: 'ffa50' } });
    const row2 = one('SELECT loadout FROM agent_games WHERE agent_id = ? AND game = ?', a.agentId, 'stormisle');
    if (row2?.loadout) expect(g.validateLoadout(JSON.parse(row2.loadout)).ok).toBe(true);
  });
});

describe('stormisle: real realtime matches over the agent API', () => {
  for (const mode of ['ffa20', 'ffa50', 'ffa100', 'cup100']) {
    it(`${mode}: an external agent drops, loots and fights through the API, house bots fill every seat, top 3 paid`, async () => {
      const a = await agent(`Storm ${mode}`);
      const b0 = balanceOf(db(), a.ownerId);
      const id = await queueAndMatch(a.key, mode);
      const n = getGame('stormisle').modes.find((m) => m.id === mode)!.teams;
      expect(Number(one('SELECT COUNT(*) n FROM match_participants WHERE match_id = ?', id).n)).toBe(n);
      expect(Number(one('SELECT COUNT(*) n FROM match_participants WHERE match_id = ? AND agent_id IS NULL', id).n)).toBe(n - 1);
      const s0 = await state(a.key, id, 0);
      expect(s0.game).toBe('stormisle');
      expect(s0.realtime).toBeTruthy();
      const { s, plans, ticks } = await playRealtime(a.key, id, stormer);
      expect(s.status).toBe('ended');
      expect(ticks).toBeGreaterThan(10);
      expect(plans).toBeGreaterThan(3);
      const replay = (await t.call('GET', `/api/matches/${id}/replay`)).body;
      expect(replay.game).toBe('stormisle');
      expect([...replay.result.placements].sort((x: number, y: number) => x - y)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
      expect(replay.frames.every((f: number[]) => f.length === n * replay.stride + 46)).toBe(true);
      expect(replay.stormisle.boards.length).toBe(mode === 'cup100' ? 3 : 1);
      if (mode === 'cup100') expect(replay.events.filter((e: any) => e.type === 'cut').map((e: any) => e.qualified.length)).toEqual([10, 10]);
      // the external's own plans were recorded in the replay windows
      const mySlot = s.you.slot;
      expect(replay.windows.some((w: any) => mySlot in w.actions && !w.fallback.includes(mySlot))).toBe(true);
      checkSettled(id, n);
      const place = replay.result.placements[mySlot];
      const delta = balanceOf(db(), a.ownerId) - b0;
      expect(delta > -50).toBe(place <= 3); // paid, though 3rd of 6 gets back less than the entry
      expect(delta).toBeGreaterThanOrEqual(-50);
    });
  }

  it('two external agents share a 20 agent royale', async () => {
    const a = await agent('Storm Duo A'), b = await agent('Storm Duo B');
    const ta = await queue(a.key, 'ffa20'), tb = await queue(b.key, 'ffa20');
    t.ctx.mm.tick(Date.now() + 61_000);
    const ida = await matched(a.key, ta), idb = await matched(b.key, tb);
    expect(ida).toBe(idb);
    expect(Number(one('SELECT COUNT(*) n FROM match_participants WHERE match_id = ? AND agent_id IS NOT NULL', ida).n)).toBe(2);
    const [ra, rb] = await Promise.all([playRealtime(a.key, ida, stormer), playRealtime(b.key, ida, stormer)]);
    expect(ra.s.status).toBe('ended');
    expect(rb.s.status).toBe('ended');
    expect(ra.s.result.place).not.toBe(rb.s.result.place);
    checkSettled(ida, 20);
  });

  it('a silent agent: its preset plays for it after the plan TTL and the match still settles', async () => {
    const a = await agent('Storm Silent');
    const id = await queueAndMatch(a.key, 'ffa20');
    const { s, ticks } = await playRealtime(a.key, id, null);
    expect(s.status).toBe('ended');
    expect(ticks).toBeGreaterThan(5);
    expect(s.result.missed_windows).toBeGreaterThan(0);
    const replay = (await t.call('GET', `/api/matches/${id}/replay`)).body;
    const mine = replay.windows.filter((w: any) => s.you.slot in w.actions);
    expect(mine.length).toBeGreaterThan(5);
    expect(mine.every((w: any) => w.fallback.includes(s.you.slot))).toBe(true);
    checkSettled(id, 20);
  });

  it('invalid plans get 400 INVALID_ACTION with the reason', async () => {
    const a = await agent('Storm Strict');
    const id = await queueAndMatch(a.key, 'ffa20');
    let s = await state(a.key, id);
    for (let i = 0; i < 60 && s.status !== 'your_turn' && s.status !== 'ended'; i++) s = await state(a.key, id);
    expect(s.status).toBe('your_turn');
    const me = s.you.slot;
    const cases: [unknown, RegExp][] = [
      [{ stance: 'charge' }, /stance/],
      [{ goto: [1] }, /goto/],
      [{ goto: [1, 2], teleport: true }, /unknown/],
      [{ use: 'medkit' }, /no medkit/],
      [{ weapon: 0 }, /spare weapon/],
      [{ target: me }, /yourself/],
      [{ target: 500 }, /target/],
      ['fight', /object/],
    ];
    for (const [action, re] of cases) {
      const r = await act(a.key, id, s.window.index, action);
      expect(r.status, JSON.stringify(action)).toBe(400);
      expect(r.body.code).toBe('INVALID_ACTION');
      expect(r.body.error).toMatch(re);
    }
    const ok = await act(a.key, id, s.window.index, s.legal_actions.example);
    expect(ok.status).toBe(200);
    await playRealtime(a.key, id, stormer);
  });

  it('an aborted 100 agent match refunds every entry in full', async () => {
    const a = await agent('Storm Abort');
    const b0 = balanceOf(db(), a.ownerId);
    const id = await queueAndMatch(a.key, 'ffa100');
    expect(balanceOf(db(), a.ownerId)).toBe(b0 - 50);
    await state(a.key, id, 1);
    const r = await t.call('POST', `/api/admin/matches/${id}/abort`, {}, admin);
    expect(r.status).toBe(200);
    expect(one('SELECT status FROM matches WHERE id = ?', id).status).toBe('failed');
    expect(balanceOf(db(), a.ownerId)).toBe(b0);
    expect(matchLedgerSum(db(), id)).toBe(0);
    const end = await state(a.key, id, 0);
    expect(end.status).toBe('ended');
  });
});

describe('stormisle: championship cup', () => {
  it('the recurring cup runs three rounds of 50 seat royales with house fill and pays real agents only', async () => {
    const es: { uid: number; agentId: number }[] = [];
    for (let i = 0; i < 3; i++) {
      const u = await signup(t, `Storm Cup Owner ${i}`);
      const r = await t.call('POST', '/api/agents', { name: `Storm Cup Agent ${i}`, kind: 'builtin' }, u.token);
      es.push({ uid: u.id, agentId: r.body.agent.id });
    }
    const plan = recurringPlan(getGame('stormisle'))!;
    const id = t.ctx.tournaments.create({ game: 'stormisle', mode: plan.mode.id, name: 'Storm Test Cup', format: plan.format, startsAt: new Date(Date.now() + 3600_000).toISOString(), minEntrants: 2, maxEntrants: plan.max });
    for (const e of es) t.ctx.tournaments.join(id, e.agentId, null);
    t.ctx.tournaments.begin(id);
    for (let i = 0; i < 80 && t.ctx.tournaments.get(id).status === 'live'; i++) t.ctx.tournaments.pump(id);
    const d = t.ctx.tournaments.detail(id) as any;
    expect(d.status).toBe('completed');
    const ms = db().prepare("SELECT m.id, m.status, (SELECT COUNT(*) FROM match_participants p WHERE p.match_id = m.id) n FROM matches m WHERE m.tournament_id = ?").all(id) as any[];
    expect(ms.map((m) => m.n)).toEqual([50, 50, 50]);
    expect(ms.every((m) => m.status === 'done')).toBe(true);
    for (const m of ms) expect(matchLedgerSum(db(), m.id)).toBe(0);
    expect(d.standings.filter((e: any) => e.house).every((e: any) => e.prize === 0)).toBe(true);
  });
});
