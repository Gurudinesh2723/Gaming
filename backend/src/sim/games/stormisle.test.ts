/**
 * STORM ISLE engine tests: maps, every mode to the end, strict placements, the championship cuts, storm and extra rules,
 * plan validation, plan TTL and fallback, determinism, fairness and landing spread over seeded sweeps.
 * The long sweeps (20 x ffa100, 40 x ffa50, 10 x cup100, 80 x ffa20) run with SI_SWEEP=1; the default run keeps a short one.
 */
import { describe, expect, it, vi } from 'vitest';
vi.setConfig({ testTimeout: 600_000 });
import {
  STORMISLE as g, StormMatch, parseStormPlan, siMap, siMapRadius, SiGeo, siLobbyKeep, STORM_PLANS, STORM_PRESET_IDS,
  SI_FRAME_STRIDE, SI_GLOBAL_FIELDS, SI_BOARD_FIELDS, SI_MAP_KINDS, SI_PLAN_TTL, SI_STORM_DPS, SiField, SiGlobal, SiBoardField, SiState, SiFlag,
} from './stormisle';
import type { GameReplay, Participant } from './types';

const PRE = STORM_PRESET_IDS;
const teamsOf = (mode: string) => g.modes.find((m) => m.id === mode)!.teams;
/** house lineup with presets assigned round robin (offset per run) for fair preset comparisons */
function lineup(mode: string, seed: number, rr = true): Participant[] {
  const out: Participant[] = [];
  for (let t = 0; t < teamsOf(mode); t++) {
    const p = g.houseParticipants(mode, t, seed * 7 + t)[0];
    out.push(rr ? { ...p, strategy: { preset: PRE[(t + seed) % PRE.length], skill: 0.85 } } : p);
  }
  return out;
}
const mk = (mode: string, seed: number, parts = lineup(mode, seed), venue?: string) => g.createMatch({ seed, modeId: mode, venue, participants: parts }) as StormMatch;
const run = (mode: string, seed: number, venue?: string): GameReplay => mk(mode, seed, lineup(mode, seed), venue).finish();
const strict = (pl: number[]) => [...pl].sort((a, b) => a - b).every((v, i) => v === i + 1);
const evs = (r: GameReplay, type: string) => r.events.filter((e) => e.type === type) as any[];

describe('stormisle: definition', () => {
  it('exposes four modes, three venues, a realtime contract and dash free rules', () => {
    expect(g.id).toBe('stormisle');
    expect(g.modes.map((m) => [m.id, m.teams])).toEqual([['ffa50', 50], ['ffa100', 100], ['cup100', 100], ['ffa20', 20]]);
    expect(g.realtimeWindows).toBe(true);
    expect(g.winnerTakesAll).toBeFalsy();
    expect(g.windowEveryGameSec).toBe(1);
    expect(g.venues!.map((v) => v.id)).toEqual(SI_MAP_KINDS);
    expect(g.rulesMarkdown).toMatch(/## Observation/);
    expect(g.rulesMarkdown).toMatch(/## Action/);
    for (const txt of [g.rulesMarkdown, g.tagline, ...g.venues!.map((v) => v.label + v.description), ...g.strategyPresets.map((p) => p.label + p.description), ...g.modes.map((m) => m.label)]) expect(txt).not.toMatch(/[–—]|\S - /);
    expect(g.validateLoadout(g.defaultLoadout()).ok).toBe(true);
    expect(g.validateLoadout({ ...(g.defaultLoadout() as object), armor: 9 }).ok).toBe(false);
    expect(g.validateLoadout({ ...(g.defaultLoadout() as object), frame: 'tank' }).ok).toBe(false);
    expect(STORM_PLANS.cup100.map((b) => b.kind)).toEqual(['sky-archipelago', 'desert-mesa', 'frozen-citadel']);
    expect(siLobbyKeep(50)).toBe(10);
    expect(SI_STORM_DPS.slice(1, 7)).toEqual([1, 2, 4, 6, 9, 14]);
  });
});

describe('stormisle: maps', () => {
  it('are deterministic, varied and well formed for every kind and field size', () => {
    for (const kind of SI_MAP_KINDS) for (const n of [20, 50, 100]) {
      const m = siMap(42, kind, n), m2 = siMap(42, kind, n), m3 = siMap(43, kind, n);
      expect(JSON.stringify(m)).toBe(JSON.stringify(m2));
      expect(JSON.stringify(m)).not.toBe(JSON.stringify(m3));
      expect(m.R).toBe(siMapRadius(n));
      expect(m.islands[0].role).toBe('core');
      expect(m.islands.filter((s) => s.role === 'vault')).toHaveLength(1);
      // islands never overlap and stay inside the map
      for (const a of m.islands) {
        expect(Math.hypot(a.x, a.z) + a.r).toBeLessThanOrEqual(m.R + 1);
        for (const b of m.islands) if (a.id < b.id) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(a.r + b.r);
      }
      // land per agent: room to spread out (never packed)
      const land = m.islands.reduce((s, i) => s + Math.PI * i.r * i.r, 0);
      expect(land / n).toBeGreaterThan(700);
      // bridges connect every island (one walkable archipelago at the start)
      const geo = new SiGeo(m);
      for (const s of m.islands) expect(geo.dist[0 * m.islands.length + s.id]).toBeLessThan(Infinity);
      // chests, towers and cover sit on their islands
      for (const c of m.chests) expect(Math.hypot(c.x - m.islands[c.island].x, c.z - m.islands[c.island].z)).toBeLessThanOrEqual(m.islands[c.island].r);
      expect(m.chests.length).toBeGreaterThan(n);
      expect(m.towers.length).toBeGreaterThan(2);
      expect(m.cover.length).toBeGreaterThan(n);
      for (const p of m.spots) expect(geo.walkable(p.x, p.z) || geo.walkable(...geo.snap(p.x, p.z))).toBe(true);
    }
  });

  it('line of sight: cover blocks, height sees over it, higher islands hide their surface, smoke blocks', () => {
    const m = siMap(7, 'desert-mesa', 50);
    const geo = new SiGeo(m);
    const wall = m.cover.find((c) => c.kind === 'wall' && c.h === 3)!;
    // a sight line straight through the wall at eye height is blocked, from far above it is clear
    const nx = -Math.sin(wall.rot), nz = Math.cos(wall.rot);
    const a = [wall.x + nx * 4, wall.z + nz * 4], b = [wall.x - nx * 4, wall.z - nz * 4];
    expect(geo.los(a[0], a[1], wall.y + 1.6, b[0], b[1], wall.y + 1.2, [])).toBe(false);
    expect(geo.los(a[0], a[1], wall.y + 30, b[0], b[1], wall.y + 1.2, [])).toBe(true);
    expect(geo.los(a[0] + nx * 40, a[1] + nz * 40, wall.y + 1.6, a[0] + nx * 10, a[1] + nz * 10, wall.y + 1.6, [{ x: a[0] + nx * 25, z: a[1] + nz * 25, r: 8 }])).toBe(false);
    // terrain: from below a higher island, its centre is hidden; from above it is visible
    const lo = m.islands.slice().sort((p, q) => p.y - q.y)[0];
    const hi = m.islands.filter((s) => s.y > lo.y + 6).sort((p, q) => Math.hypot(p.x - lo.x, p.z - lo.z) - Math.hypot(q.x - lo.x, q.z - lo.z))[0];
    if (hi) {
      expect(geo.los(lo.x, lo.z, lo.y + 1.6, hi.x, hi.z, hi.y + 1.2, [])).toBe(false);
      expect(geo.los(lo.x, lo.z, hi.y + 60, hi.x, hi.z, hi.y + 1.2, [])).toBe(true);
    }
  });

  it('routes over bridges and reports islands cut off by a collapse', () => {
    const m = siMap(11, 'sky-archipelago', 50);
    const geo = new SiGeo(m);
    const far = m.islands.slice().sort((p, q) => Math.hypot(q.x, q.z) - Math.hypot(p.x, p.z))[0];
    const r = geo.route(m.islands[0].x, m.islands[0].z, far.x, far.z)!;
    expect(r.length).toBeGreaterThan(1);
    for (const w of r) expect(geo.walkable(w[0], w[1])).toBe(true);
    geo.collapse(far.id);
    expect(geo.walkable(far.x, far.z)).toBe(false);
    expect(geo.route(m.islands[0].x, m.islands[0].z, far.x, far.z)).toBe(null);
  });
});

describe('stormisle: full matches', () => {
  for (const mode of ['ffa20', 'ffa50', 'ffa100', 'cup100']) {
    it(`${mode}: plays to one champion with strict placements, sane frames and the storm rules`, () => {
      const t0 = Date.now();
      const r = run(mode, 31);
      const ms = Date.now() - t0;
      const n = teamsOf(mode);
      expect(r.game).toBe('stormisle');
      expect(r.result.placements).toHaveLength(n);
      expect(strict(r.result.placements)).toBe(true);
      expect(r.result.stats).toHaveLength(n);
      expect(r.stride).toBe(SI_FRAME_STRIDE);
      expect(r.hz).toBe(n <= 24 ? 5 : 2);
      for (const f of r.frames) { expect(f.length).toBe(n * SI_FRAME_STRIDE + SI_GLOBAL_FIELDS); expect(f.every(Number.isFinite)).toBe(true); }
      // exactly one winner, the champion is placement 1 and the last one down
      const win = evs(r, 'win');
      expect(win).toHaveLength(1);
      expect(r.result.placements[win[0].slot]).toBe(1);
      const downs = evs(r, 'down');
      expect(downs.length).toBe(n - 1);
      expect(new Set(downs.map((d) => d.slot)).size).toBe(n - 1);
      // storm phases, supply drops, the vault and island collapses happened (6 phases reach at least phase 3)
      expect(Math.max(...evs(r, 'storm').map((e) => e.phase))).toBeGreaterThanOrEqual(3);
      expect(evs(r, 'supply').length).toBeGreaterThanOrEqual(1);
      expect(evs(r, 'island_collapse').length).toBeGreaterThanOrEqual(1);
      expect(evs(r, 'land').length).toBe(mode === 'cup100' ? 120 : n);
      // target lengths (game seconds) and engine speed
      const [lo, hi] = ({ ffa20: [170, 380], ffa50: [250, 560], ffa100: [330, 700], cup100: [620, 1200] } as Record<string, number[]>)[mode];
      expect(r.result.duration).toBeGreaterThan(lo);
      expect(r.result.duration).toBeLessThan(hi);
      expect(ms).toBeLessThan(mode === 'ffa20' ? 6000 : 20000);
      // compact replay
      expect(JSON.stringify(r).length).toBeLessThan(mode === 'cup100' ? 7.5e6 : 5e6);
      const extra = (r as any).stormisle;
      expect(extra.boards).toHaveLength(mode === 'cup100' ? 3 : 1);
      for (const b of extra.boards) { expect(b.map.islands.length).toBeGreaterThan(5); expect(b.zone.keys.length).toBeGreaterThan(10); expect(b.zone.phases).toHaveLength(7); }
      // the header: alive counts down, the board block carries the zone
      const last = r.frames.at(-1)!, H = n * SI_FRAME_STRIDE;
      expect(last[H + SiGlobal.Alive]).toBe(1);
      expect(last[H + SiGlobal.Boards]).toBe(mode === 'cup100' ? 3 : 1);
      const fb = mode === 'cup100' ? 2 : 0, B = H + 4 + fb * SI_BOARD_FIELDS;
      expect(last[B + SiBoardField.Active]).toBe(2);
      expect(last[B + SiBoardField.Alive]).toBe(1);
      expect(last[win[0].slot * SI_FRAME_STRIDE + SiField.State]).toBe(SiState.Victory);
    });
  }

  it('is deterministic per seed and differs between seeds; venues pick the map', () => {
    const a = run('ffa20', 5), b = run('ffa20', 5), c = run('ffa20', 6);
    expect(a.result.checksum).toBe(b.result.checksum);
    expect(JSON.stringify(a.frames)).toBe(JSON.stringify(b.frames));
    expect(a.result.checksum).not.toBe(c.result.checksum);
    expect(run('ffa50', 3, 'desert-mesa').venue).toBe('desert-mesa');
    expect(run('ffa50', 3, 'sky-archipelago').venue).toBe('sky-archipelago');
    expect(a.venue).toBe('frozen-citadel');
  });

  it('cup100: two lobbies of 50 at once, 10 + 10 qualify into a 20 agent final, placements interleave by lobby place', () => {
    const r = run('cup100', 12);
    const stages = evs(r, 'stage');
    expect(stages.map((s) => s.boards.length)).toEqual([2, 1]);
    expect(stages[0].boards.map((b: any) => b.slots.length)).toEqual([50, 50]);
    expect(stages[0].boards[0].t0).toBe(stages[0].boards[1].t0);
    const cuts = evs(r, 'cut');
    expect(cuts).toHaveLength(2);
    expect(cuts.map((c) => c.qualified.length)).toEqual([10, 10]);
    const finalists = [...cuts[0].qualified, ...cuts[1].qualified].sort((p: number, q: number) => p - q);
    expect([...stages[1].boards[0].slots].sort((p: number, q: number) => p - q)).toEqual(finalists);
    // the final decides 1 to 20; lobby eliminations take 21 and up, the 11th of each lobby take 21 and 22
    const pl = r.result.placements;
    expect(finalists.map((s: number) => pl[s]).sort((p: number, q: number) => p - q)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    const st = r.result.stats as any[];
    const eleventh = st.map((s, i) => ({ s, i })).filter((x) => !x.s.finalist && [21, 22].includes(pl[x.i]));
    expect(eleventh).toHaveLength(2);
    expect(new Set(eleventh.map((x) => x.s.lobby)).size).toBe(2);
    // no lobby agent ever acts in the final; qualifiers start the final fresh (full health, no gear)
    const t1 = stages[1].t;
    const nonFinal = new Set(st.map((s, i) => (s.finalist ? -1 : i)).filter((i) => i >= 0));
    for (const e of evs(r, 'shots')) if (e.t > t1) for (const s of e.s) expect(nonFinal.has(s[0])).toBe(false);
    const f1 = r.frames.find((f, k) => k / r.hz >= t1 + 1)!;
    for (const s of finalists) { expect(f1[s * SI_FRAME_STRIDE + SiField.Hp]).toBe(100); expect(f1[s * SI_FRAME_STRIDE + SiField.Weapon]).toBe(0); expect(f1[s * SI_FRAME_STRIDE + SiField.Board]).toBe(2); }
    expect(evs(r, 'airship').length).toBe(3);
  });
});

/** a match advanced (no plans from anyone) until every agent has landed */
function landed(mode = 'ffa20', seed = 9) {
  const m = mk(mode, seed);
  while (!m.done && m.w.t < 40) { m.advance(); if (m.window) m.closeWindow(); }
  return m;
}
const plan = (p: Record<string, unknown>) => ({ goto: null, stance: 'loot', target: null, use: 'none', use_at: null, weapon: null, land: null, ...p }) as any;

describe('stormisle: rules', () => {
  it('same tick eliminations rank by health before the tick, then eliminations, then damage dealt', () => {
    const m = landed();
    const w = m.w, b = w.boards[0];
    const al = b.slots.filter((s) => w.agents[s].alive).slice(0, 4).map((s) => w.agents[s]);
    al[0].hpBefore = 30; al[1].hpBefore = 10; al[2].hpBefore = 20; al[3].hpBefore = 20;
    al[2].kills = 0; al[3].kills = 2;
    w.batchDeaths(b, al.map((a) => ({ a, by: -1, cause: 'storm' })));
    expect(al.every((a) => !a.alive)).toBe(true);
    // eliminated worst first: 10 hp, then 20 hp with 0 kills, then 20 hp with 2 kills, then 30 hp
    expect([al[1], al[2], al[3], al[0]].map((a) => a.elimSeq)).toEqual([...[al[1], al[2], al[3], al[0]].map((a) => a.elimSeq)].sort((p, q) => p - q));
    const r = m.finish();
    expect(strict(r.result.placements)).toBe(true);
    const pl = r.result.placements;
    expect(pl[al[0].idx]).toBeLessThan(pl[al[3].idx]);
    expect(pl[al[3].idx]).toBeLessThan(pl[al[2].idx]);
    expect(pl[al[2].idx]).toBeLessThan(pl[al[1].idx]);
  });

  it('when every remaining agent falls in the same tick, the best one survives with 1 health and wins', () => {
    const m = landed('ffa20', 4);
    const w = m.w, b = w.boards[0];
    const al = b.slots.filter((s) => w.agents[s].alive).map((s) => w.agents[s]);
    al.forEach((a, i) => { a.hpBefore = 10 + i; a.hp = -1; });
    w.batchDeaths(b, al.map((a) => ({ a, by: -1, cause: 'storm' })));
    const best = al[al.length - 1];
    expect(best.alive).toBe(true);
    expect(best.hp).toBe(1);
    expect(w.winner).toBe(best.idx);
    const r = m.finish();
    expect(r.result.placements[best.idx]).toBe(1);
    expect(strict(r.result.placements)).toBe(true);
  });

  it('an island collapse drops the agents still on it; a grapple flies an agent to another island', () => {
    const m = landed('ffa20', 8);
    const w = m.w, b = w.boards[0];
    const isl = b.map.islands.filter((s) => s.id !== b.map.finalIsland && b.geo.islandAlive[s.id]).sort((p, q) => q.r - p.r)[0];
    const [v, f] = b.slots.filter((s) => w.agents[s].alive).slice(0, 2).map((s) => w.agents[s]);
    // v stands still in the middle of the doomed island
    Object.assign(v, { x: isl.x, z: isl.z, y: isl.y, route: [], routeI: 0, plan: plan({ goto: [isl.x, isl.z] }), grapple: null });
    b.warned.set(isl.id, w.t);
    for (let k = 0; k < 12 && v.alive; k++) w.tick();
    expect(v.alive).toBe(false);
    expect(v.cause).toBe('fall');
    const col = w.events.find((e) => e.type === 'island_collapse' && e.island === isl.id) as any;
    expect(col.fallen).toContain(v.idx);
    expect(b.geo.islandAlive[isl.id]).toBe(false);
    // f grapples across the void from one island rim to a neighbour within 35 m
    const alive = b.map.islands.filter((s) => b.geo.islandAlive[s.id]);
    let pair: [typeof isl, typeof isl] | null = null;
    for (const A of alive) for (const B of alive) if (!pair && A.id !== B.id && Math.hypot(A.x - B.x, A.z - B.z) - A.r - B.r < 24) pair = [A, B];
    expect(pair).not.toBe(null);
    const [A, B] = pair!;
    const d = Math.hypot(B.x - A.x, B.z - A.z), ux = (B.x - A.x) / d, uz = (B.z - A.z) / d;
    Object.assign(f, { x: A.x + ux * (A.r - 1.5), z: A.z + uz * (A.r - 1.5), y: A.y, route: [], routeI: 0, grapple: null, healT: 0, cellT: 0 });
    f.items[0] = { k: 4, n: 1 };
    const tx = B.x - ux * (B.r - 3), tz = B.z - uz * (B.r - 3);
    f.plan = plan({ goto: [tx, tz], use: 'grapple', use_at: [tx, tz] }); f.useDone = false;
    w.tick();
    expect(f.lastUse).toEqual({ use: 'grapple', ok: true });
    expect(f.grapple).not.toBe(null);
    expect(w.events.some((e) => e.type === 'grapple' && e.slot === f.idx)).toBe(true);
    for (let k = 0; k < 60 && f.grapple && f.alive; k++) w.tick();
    if (f.alive) expect(b.geo.islandAt(f.x, f.z)).toBe(B.id);
    expect(f.items[0].k).toBe(0);
    const r = m.finish();
    expect(strict(r.result.placements)).toBe(true);
  });

  it('storm phases follow the schedule; supply drops land 15 s after the call; the vault opens in phase 4; the bounty starts in phase 3', () => {
    const r = run('ffa100', 21);
    const b = (r as any).stormisle.boards[0];
    const t0 = b.t0;
    const storms = evs(r, 'storm');
    for (const e of storms) {
      const p = b.zone.phases[e.phase - 1];
      expect(e.t).toBeCloseTo(t0 + (e.closing ? p.close : p.wait), 0);
      expect(e.dps).toBe(SI_STORM_DPS[e.phase]);
    }
    const sup = evs(r, 'supply'), land = evs(r, 'supply_land');
    expect(sup.length).toBeGreaterThanOrEqual(2);
    expect(sup.length).toBeLessThanOrEqual(3);
    for (const l of land) expect(l.t - sup.find((s) => s.id === l.id).t).toBeCloseTo(15, 0);
    const vault = evs(r, 'vault');
    if (r.result.duration > t0 + b.zone.phases[3].wait + 1) expect(vault[0].t).toBeCloseTo(t0 + b.zone.phases[3].wait, 0);
    for (const e of evs(r, 'bounty')) expect(e.t).toBeGreaterThanOrEqual(t0 + b.zone.phases[2].wait - 0.05);
    // the safe circle only shrinks and the final circles drift
    const keys: number[][] = b.zone.keys;
    for (let i = 1; i < keys.length; i++) expect(keys[i][3]).toBeLessThanOrEqual(keys[i - 1][3] + 1e-6);
    const late = keys.filter((k) => k[0] >= b.zone.phases[5].wait);
    expect(new Set(late.map((k) => `${k[1]},${k[2]}`)).size).toBeGreaterThan(3);
    // frames flag agents in the storm and the bounty
    const any = (flag: number) => r.frames.some((f) => { for (let s = 0; s < 100; s++) if (f[s * SI_FRAME_STRIDE + SiField.Flags] & flag) return true; return false; });
    expect(any(SiFlag.InStorm)).toBe(true);
    if (evs(r, 'bounty').length) expect(any(SiFlag.Bounty)).toBe(true);
  });
});

describe('stormisle: plans, observation, fallback', () => {
  it('validates plans strictly with reasons', () => {
    const p = (x: unknown) => { const r = parseStormPlan(x, { slots: 20, self: 3 }); return r.ok ? '' : r.error; };
    expect(p({ goto: [1, 2], stance: 'fight', target: 5, use: 'none' })).toBe('');
    expect(p({ land: [10, -20] })).toBe('');
    expect(p({ stance: 'hide', use: 'smoke', use_at: [3, 4], weapon: 1 })).toBe('');
    expect(p({ goto: [1] })).toMatch(/goto/);
    expect(p({ goto: [1, 'a'] })).toMatch(/goto/);
    expect(p({ goto: [9999, 0] })).toMatch(/goto/);
    expect(p({ use_at: [1, 2, 3] })).toMatch(/use_at/);
    expect(p({ stance: 'charge' })).toMatch(/stance/);
    expect(p({ target: 20 })).toMatch(/target/);
    expect(p({ target: 3 })).toMatch(/yourself/);
    expect(p({ target: 1.5 })).toMatch(/target/);
    expect(p({ use: 'nuke' })).toMatch(/use/);
    expect(p({ weapon: 3 })).toMatch(/weapon/);
    expect(p({ fly: true })).toMatch(/unknown/);
    expect(p({})).toMatch(/at least one/);
    expect(p(null)).toMatch(/JSON object/);
    expect(p('fight')).toMatch(/JSON object/);
  });

  it('submit checks the window, the items carried, spare weapons and elimination', () => {
    const parts = lineup('ffa20', 3); parts[0] = { ...parts[0], kind: 'external' };
    const m = mk('ffa20', 3, parts);
    expect(m.submit(0, plan({ stance: 'fight' })).ok).toBe(false); // no window yet
    m.advance();
    expect(m.window).not.toBe(null);
    expect(m.actingSlots()).toHaveLength(20);
    const ex = m.legalActions(0).example as any;
    expect(ex.land).toHaveLength(2);
    expect(m.submit(0, ex).ok).toBe(true);
    const r1 = m.submit(0, { use: 'medkit' }); expect(r1.ok).toBe(false); if (!r1.ok) expect(r1.error).toMatch(/no medkit/);
    const r2 = m.submit(0, { weapon: 1 }); expect(r2.ok).toBe(false); if (!r2.ok) expect(r2.error).toMatch(/spare weapon/);
    expect(m.submit(99, { stance: 'fight' }).ok).toBe(false);
    m.closeWindow();
    // an eliminated agent can no longer plan
    while (!m.done && m.w.t < 60) { m.advance(); if (m.window) m.closeWindow(); }
    m.advance();
    const out = m.w.agents.find((a) => !a.inMatch);
    if (out && m.window) { const r = m.submit(out.idx, { stance: 'fight' }); expect(r.ok).toBe(false); }
    m.finish();
  });

  it('a plan stays in effect for the plan TTL, then the preset drives; externals land where they asked', () => {
    const parts = lineup('ffa20', 14); parts[2] = { ...parts[2], kind: 'external' };
    const m = mk('ffa20', 14, parts);
    m.advance();
    const want = m.observe(2).drop as any;
    const target: [number, number] = [want.suggested[0] + 6, want.suggested[1] - 4];
    expect(m.submit(2, { land: target, stance: 'loot' }).ok).toBe(true);
    const clamp = m.w.boards[0].clampLand(target[0], target[1]);
    m.closeWindow();
    const r = m.finish();
    const mine = r.windows.filter((w) => 2 in w.actions);
    const fb = mine.filter((w) => w.fallback.includes(2));
    // the windows right after the plan keep it (no fallback), from about t = 8 s later the preset drives
    expect(mine[0].fallback.includes(2)).toBe(false);
    expect(mine.slice(1, 8).every((w) => !w.fallback.includes(2))).toBe(true);
    expect(fb.length).toBeGreaterThan(5);
    expect(fb[0].t - mine[0].t).toBeGreaterThan(SI_PLAN_TTL - 0.01);
    const ld = evs(r, 'land').find((e) => e.slot === 2);
    expect(Math.hypot(ld.x - clamp[0], ld.z - clamp[1])).toBeLessThan(0.5);
    expect((r.result.stats as any[])[2].fallbackWindows).toBe(fb.length);
  });

  it('observations are fog of war, compact, and match the docs; liveExtra carries the maps', () => {
    const m = landed('ffa100', 2);
    for (let k = 0; k < 40; k++) { m.advance(); if (m.window) m.closeWindow(); }
    m.advance();
    const w = m.w;
    const al = w.agents.filter((a) => a.alive);
    let size = 0;
    for (const a of al) {
      const o = m.observe(a.idx) as any;
      size = Math.max(size, JSON.stringify(o).length);
      expect(o.phase).toMatch(/play|grapple/);
      for (const k of ['you', 'zone', 'enemies', 'loot', 'cover', 'warnings', 'islands', 'alive', 'board_alive', 'bounty', 'grapple_points', 'stage']) expect(k in o).toBe(true);
      expect(o.enemies.length).toBeLessThanOrEqual(12);
      expect(o.loot.length).toBeLessThanOrEqual(14);
      // only what you can see: every listed enemy is alive and within sight unless scanned
      for (const e of o.enemies) { expect(w.agents[e.slot].alive).toBe(true); if (!e.scanned) expect(e.distance).toBeLessThanOrEqual(100); }
      expect(o.enemies.length).toBeLessThan(al.length - 1);
    }
    expect(size).toBeLessThan(6000);
    const ex = m.liveExtra() as any;
    expect(ex.stormisle.boards[0].map.islands.length).toBeGreaterThan(5);
    expect(ex.stormisle.boards[0].map.chests[0].contents).toBeUndefined();
    expect(JSON.stringify(ex).length).toBeLessThan(400_000);
    const eliminated = w.agents.find((a) => !a.inMatch);
    if (eliminated) { const o = m.observe(eliminated.idx) as any; expect(o.phase).toBe('eliminated'); expect(o.you.placement).toBeGreaterThan(1); }
    m.finish();
  });

  it('finish() is idempotent and completes from any state', () => {
    const m = mk('cup100', 77);
    for (let k = 0; k < 30; k++) { m.advance(); if (m.window) m.closeWindow(); }
    m.advance(); // leave a window open
    const r = m.finish();
    expect(m.finish()).toBe(r);
    expect(strict(r.result.placements)).toBe(true);
  });
});

/* ------------------------------------------------------------------------ sweeps */
interface SweepOut { durs: number[]; wins: number[]; presetWins: Record<string, number>; nn: number[]; cluster: number[] }
function sweep(mode: string, count: number, base: number): SweepOut {
  const n = teamsOf(mode);
  const out: SweepOut = { durs: [], wins: new Array(n).fill(0), presetWins: {}, nn: [], cluster: [] };
  for (let i = 0; i < count; i++) {
    const seed = base + i * 101;
    const parts = lineup(mode, seed);
    const r = mk(mode, seed, parts).finish();
    expect(strict(r.result.placements)).toBe(true);
    for (const f of r.frames) expect(f.every(Number.isFinite)).toBe(true);
    out.durs.push(r.result.duration);
    const w = r.result.placements.indexOf(1);
    out.wins[w]++;
    const pre = (parts[w].strategy as any).preset as string;
    out.presetWins[pre] = (out.presetWins[pre] ?? 0) + 1;
    const byBoard: Record<number, [number, number][]> = {};
    for (const e of evs(r, 'land')) (byBoard[e.board] ??= []).push([e.x, e.z]);
    for (const L of Object.values(byBoard)) {
      let sum = 0, mx = 0;
      for (const p of L) { let nn = 1e9, c = 1; for (const q of L) if (q !== p) { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); nn = Math.min(nn, d); if (d < 10) c++; } sum += nn; mx = Math.max(mx, c); }
      out.nn.push(sum / L.length); out.cluster.push(mx);
    }
  }
  return out;
}
function fair(o: SweepOut, count: number, mode: string) {
  const [lo, hi] = ({ ffa20: [150, 400], ffa50: [230, 600], ffa100: [300, 720], cup100: [560, 1300] } as Record<string, number[]>)[mode];
  expect(Math.min(...o.durs)).toBeGreaterThan(lo);
  expect(Math.max(...o.durs)).toBeLessThan(hi);
  // no seat dominates, no preset dominates
  expect(Math.max(...o.wins)).toBeLessThanOrEqual(Math.max(3, Math.ceil(count * 0.15)));
  for (const v of Object.values(o.presetWins)) expect(v).toBeLessThanOrEqual(Math.max(2, Math.ceil(count * 0.5)));
  if (count >= 30) expect(Object.keys(o.presetWins).length).toBeGreaterThanOrEqual(4);
  // landing spread: never herding (mean nearest neighbour distance, at most 3 agents within 10 m of one point)
  expect(Math.min(...o.nn)).toBeGreaterThan(mode === 'ffa100' ? 12 : 15);
  expect(Math.max(...o.cluster)).toBeLessThanOrEqual(3);
}

describe('stormisle: seeded sweeps', () => {
  it('a short sweep of ffa20 skirmishes: no crash, bounded length, fair seats and presets, spread landings', () => {
    fair(sweep('ffa20', 12, 900), 12, 'ffa20');
  });
  const full = !!process.env.SI_SWEEP;
  it.skipIf(!full)('SI_SWEEP: 80 x ffa20', () => fair(sweep('ffa20', 80, 5000), 80, 'ffa20'));
  it.skipIf(!full)('SI_SWEEP: 40 x ffa50', () => fair(sweep('ffa50', 40, 6000), 40, 'ffa50'));
  it.skipIf(!full)('SI_SWEEP: 20 x ffa100', () => fair(sweep('ffa100', 20, 7000), 20, 'ffa100'));
  it.skipIf(!full)('SI_SWEEP: 10 x cup100', () => fair(sweep('cup100', 10, 8000), 10, 'cup100'));
});
