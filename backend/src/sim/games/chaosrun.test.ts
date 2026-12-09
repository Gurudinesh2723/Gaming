import { describe, expect, it } from 'vitest';
import { CHAOSRUN, ChaosRunMatch, crGenerateCourse, crRoundPlan, parseChaosRunPlan, CHAOSRUN_FRAME_STRIDE, CHAOSRUN_GLOBAL_FIELDS, CR_PLAN_TTL, CR_TICK_SEC } from './chaosrun';
import { houseLineup, play } from './test-helpers';
import type { GameReplay, Participant } from './types';

const G = CHAOSRUN;
const PRESETS = ['steady', 'sprinter', 'saver', 'reader'];
function lineup(n: number, presets: string[] = [], ext: number[] = []): Participant[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`, name: `P${i}`, ownerName: 'o', team: i, kind: ext.includes(i) ? 'external' : 'builtin',
    loadout: G.defaultLoadout(['strider', 'bolt', 'anvil', 'spring'][i % 4]), strategy: G.defaultStrategy(presets[i] ?? PRESETS[i % 4]),
  }));
}
const evs = (r: GameReplay, type: string) => r.events.filter((e) => e.type === type);

describe('chaosrun engine', () => {
  it('round plans: 16 → 10 → 6 → final of 4, 8 → 6 → 4 → final of 3, every size 2..16 shrinks to one winner', () => {
    expect(crRoundPlan(16, 1).map((p) => p.quota)).toEqual([10, 6, 4, 1]);
    expect(crRoundPlan(8, 1).map((p) => p.quota)).toEqual([6, 4, 3, 1]);
    for (let n = 2; n <= 16; n++) {
      const p = crRoundPlan(n, n);
      expect(p[p.length - 1].type).toBe('final');
      let prev = n;
      for (const r of p) { expect(r.entrants).toBe(prev); expect(r.quota).toBeLessThan(r.entrants); prev = r.quota; }
      expect(new Set(p.slice(0, -1).map((r) => r.type)).size).toBe(p.length - 1); // race types never repeat
    }
  });

  it('courses are procedurally generated from the seed (different seeds give different courses, same seed the same)', () => {
    const plan = crRoundPlan(16, 5)[0];
    const a = crGenerateCourse(5, plan), b = crGenerateCourse(5, plan), c = crGenerateCourse(6, plan);
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(c));
    const types = new Set<string>();
    const lengths = new Set<number>();
    for (let s = 1; s <= 20; s++) {
      const p = crRoundPlan(16, s);
      types.add(p.slice(0, 3).map((x) => x.type).join(','));
      for (const rp of p.slice(0, 3)) {
        const cc = crGenerateCourse(s, rp);
        lengths.add(cc.length);
        expect(cc.segments.length).toBeGreaterThan(8);
        // contiguous segments from the start pad to the finish pad
        for (let i = 1; i < cc.segments.length; i++) expect(cc.segments[i].z0).toBeCloseTo(cc.segments[i - 1].z1, 5);
        // the round's theme is present
        const has = {
          hammer: cc.pendulums.length + cc.rotors.length, floor: cc.grids.length, laser: cc.lasers.length, bridge: cc.bridges.length,
          conveyor: cc.belts?.length ?? 0, wind: cc.fans?.length ?? 0, tide: cc.tides?.length ?? 0,
        }[rp.type as 'hammer'];
        expect(has).toBeGreaterThan(0);
      }
    }
    expect(types.size).toBeGreaterThan(6);
    expect(lengths.size).toBeGreaterThan(20);
  });

  it('is deterministic and every mode completes in 4 to 8 minutes with finite frames', () => {
    const r1 = play(G.createMatch({ seed: 42, modeId: 'ffa16', participants: houseLineup(G, 'ffa16', 42) }));
    const r2 = play(G.createMatch({ seed: 42, modeId: 'ffa16', participants: houseLineup(G, 'ffa16', 42) }));
    expect(r1.result.checksum).toBe(r2.result.checksum);
    expect(r1.frames).toEqual(r2.frames);
    const durs: number[] = [];
    for (const mode of G.modes) for (let s = 1; s <= 4; s++) {
      const ps = houseLineup(G, mode.id, s);
      const r = play(G.createMatch({ seed: s, modeId: mode.id, participants: ps }));
      durs.push(r.result.duration);
      expect(r.result.duration).toBeGreaterThan(200);
      expect(r.result.duration).toBeLessThan(480);
      expect(r.frames.every((f) => f.length === ps.length * CHAOSRUN_FRAME_STRIDE + CHAOSRUN_GLOBAL_FIELDS && f.every((x) => Number.isFinite(x)))).toBe(true);
      for (const st of r.result.stats) for (const v of Object.values(st)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
      expect(['last_robot_standing', 'final_time_cap']).toContain(r.result.reason);
      expect(r.highlights.length).toBeGreaterThan(2);
      expect(r.highlights.some((h) => h.label === 'Final showdown')).toBe(true);
      // every race round is between 30 s and its cap
      const gos = evs(r, 'go'), ends = [...evs(r, 'round_end'), ...evs(r, 'winner')];
      gos.forEach((g, i) => { expect(ends[i].t - g.t).toBeGreaterThan(20); expect(ends[i].t - g.t).toBeLessThan(121); });
    }
    const avg = durs.reduce((a, b) => a + b, 0) / durs.length;
    expect(avg).toBeGreaterThan(300);
  });

  it('placements: winner 1st, final in reverse falling order, then earlier rounds by round and progress, no ties', () => {
    for (const [mode, seed] of [['ffa8', 3], ['ffa16', 4], ['ffa16', 9]] as const) {
      const ps = houseLineup(G, mode, seed);
      const m = G.createMatch({ seed, modeId: mode, participants: ps }) as ChaosRunMatch;
      const r = play(m);
      const pl = r.result.placements;
      expect([...pl].sort((a, b) => a - b)).toEqual(ps.map((_, i) => i + 1));
      const win = evs(r, 'winner')[0];
      expect(pl[win.slot as number]).toBe(1);
      expect(r.result.winnerTeam).toBe(ps[win.slot as number].team);
      // knocked out in an earlier round ⇒ worse than everyone knocked out later
      const outRound = new Map<number, number>();
      for (const e of evs(r, 'knockout')) outRound.set(e.slot as number, e.round as number);
      for (const [a, ra] of outRound) for (const [b, rb] of outRound) if (ra < rb) expect(pl[a]).toBeGreaterThan(pl[b]);
      // within a race round: knockout rank order
      const ko = evs(r, 'knockout').filter((e) => e.round === 0);
      for (let i = 1; i < ko.length; i++) expect(pl[ko[i].slot as number]).toBeGreaterThan(pl[ko[i - 1].slot as number]);
      // qualifiers of round 0 all beat its knockouts
      const q0 = evs(r, 'qualify').filter((e) => e.round === 0).map((e) => e.slot as number);
      expect(q0.length).toBe((r as any).plan[0].quota);
      for (const q of q0) for (const k of ko) expect(pl[q]).toBeLessThan(pl[k.slot as number]);
      expect(r.result.stats[win.slot as number].place).toBe(1);
    }
  });

  it('presets genuinely differ (behaviour and outcome)', () => {
    const tally: Record<string, { sprint: number; wait: number; dashes: number; shields: number; place: number }> = {};
    for (let s = 1; s <= 6; s++) {
      const ps = lineup(16, Array.from({ length: 16 }, (_, i) => PRESETS[(i + s) % 4]));
      const r = play(G.createMatch({ seed: s, modeId: 'ffa16', participants: ps }));
      ps.forEach((p, i) => {
        const k = (p.strategy as { preset: string }).preset;
        const st = r.result.stats[i] as Record<string, number>;
        const tt = (tally[k] ??= { sprint: 0, wait: 0, dashes: 0, shields: 0, place: 0 });
        tt.sprint += st.sprintTime; tt.wait += st.waitTime; tt.dashes += st.dashes; tt.shields += st.shields; tt.place += st.place;
      });
    }
    expect(tally.sprinter.sprint).toBeGreaterThan(tally.steady.sprint * 2);
    expect(tally.steady.wait).toBeGreaterThan(tally.sprinter.wait * 2);
    expect(tally.sprinter.dashes).toBeGreaterThan(tally.saver.dashes);
    expect(tally.reader.place).toBeLessThan(tally.saver.place);
    const sums = new Set<string>();
    for (const p of PRESETS) sums.add(play(G.createMatch({ seed: 9, modeId: 'ffa8', participants: lineup(8, [p, p, p, p, 'steady', 'steady', 'steady', 'steady']) })).result.checksum);
    expect(sums.size).toBe(4);
  });

  it('validates plans with clear reasons', () => {
    expect(parseChaosRunPlan({ lane: 0.2, pace: 'go', ability: 'jump' })).toMatchObject({ ok: true });
    expect(parseChaosRunPlan({ pace: 'careful' })).toMatchObject({ ok: true, plan: { lane: 0, ability: 'none', waitAt: null } });
    expect(parseChaosRunPlan({ pace: 'go', wait_at: 40.5, depth: -1 })).toMatchObject({ ok: true, plan: { waitAt: 40.5, depth: -1 } });
    for (const bad of [{ lane: 2, pace: 'go' }, { pace: 'run' }, { lane: 0 }, { pace: 'go', ability: 'fly' }, { pace: 'go', steer: 1 }, { pace: 'go', lane: 'left' }, { pace: 'go', wait_at: 'x' }]) {
      const r = parseChaosRunPlan(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(10);
    }
  });

  it('observation carries own state, nearby runners, hazards with timing, round info and is JSON safe', () => {
    const m = G.createMatch({ seed: 7, modeId: 'ffa16', participants: houseLineup(G, 'ffa16', 7) }) as ChaosRunMatch;
    for (let i = 0; i < 12; i++) { m.advance(); m.closeWindow(); }
    m.advance();
    const o = m.observe(3) as any;
    expect(JSON.parse(JSON.stringify(o))).toEqual(o);
    expect(o.phase).toBe('race');
    expect(o.round).toMatchObject({ index: 0, quota: 10, entrants: 16 });
    expect(o.you.slot).toBe(3);
    expect(o.you.abilities.dash.charges).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(o.nearby)).toBe(true);
    expect(o.hazards.length + (o.falling_floor?.length ?? 0)).toBeGreaterThan(0);
    expect(o.tick_sec).toBe(CR_TICK_SEC);
    const legal = m.legalActions(3) as any;
    expect(legal.realtime).toBe(true);
    expect(m.submit(3, legal.example)).toEqual({ ok: true });
  });

  it('real time plans: a plan persists across ticks, the latest submission in a tick wins, it expires after the TTL', () => {
    const ps = lineup(8, [], [0]);
    const m = G.createMatch({ seed: 21, modeId: 'ffa8', participants: ps }) as ChaosRunMatch;
    m.advance();
    expect(m.submit(0, { lane: -1, pace: 'go', ability: 'none' })).toEqual({ ok: true });
    expect(m.submit(0, { lane: 0.5, pace: 'sprint', ability: 'dash' })).toEqual({ ok: true }); // replaces
    m.closeWindow();
    const ttlTicks = Math.floor(CR_PLAN_TTL / CR_TICK_SEC);
    for (let i = 0; i < ttlTicks; i++) {
      m.advance();
      expect((m.observe(0) as any).you.plan).toMatchObject({ lane: 0.5, pace: 'sprint', ability: 'dash' });
      expect((m.observe(0) as any).you.plan_source).toBe('you');
      m.closeWindow();
    }
    for (let i = 0; i < 3; i++) { m.advance(); m.closeWindow(); }
    const r = m.finish();
    const w = r.windows;
    expect(w[0].actions[0]).toEqual({ lane: 0.5, pace: 'sprint', ability: 'dash' });
    expect(w[0].fallback).not.toContain(0);
    for (let i = 1; i <= ttlTicks - 1; i++) { expect(w[i].fallback).not.toContain(0); expect(w[i].actions[0]).toEqual(w[0].actions[0]); }
    expect(w[ttlTicks + 2].fallback).toContain(0); // expired → preset took over
    // the windows record reproduces the run: replaying exactly the submitted plans gives the same checksum
    const again = G.createMatch({ seed: 21, modeId: 'ffa8', participants: ps }) as ChaosRunMatch;
    again.advance(); again.submit(0, { lane: 0.5, pace: 'sprint', ability: 'dash' }); again.closeWindow();
    expect(again.finish().result.checksum).toBe(r.result.checksum);
  });

  it('an eliminated runner cannot plan and is no longer an acting slot', () => {
    const m = G.createMatch({ seed: 5, modeId: 'ffa8', participants: lineup(8, [], [0, 1, 2, 3, 4, 5, 6, 7]) }) as ChaosRunMatch;
    let out = -1;
    while (!m.done && out < 0) {
      m.advance();
      if (m.window) {
        const o = m.w.runners.find((r) => r.out);
        if (o) out = o.idx;
        else m.closeWindow();
      }
    }
    expect(out).toBeGreaterThanOrEqual(0);
    expect(m.actingSlots()).not.toContain(out);
    const s = m.submit(out, { pace: 'go' });
    expect(s.ok).toBe(false);
    expect((m.observe(out) as any).you.eliminated).toBe(true);
  });

  it('open mode runs any lineup from 8 to 16 runners; rejects more than 16', () => {
    for (const n of [8, 9, 12, 13, 16]) {
      const r = play(G.createMatch({ seed: n, modeId: 'open', participants: lineup(n) }));
      expect(r.result.placements.length).toBe(n);
      expect(r.frames[0].length).toBe(n * CHAOSRUN_FRAME_STRIDE + CHAOSRUN_GLOBAL_FIELDS);
    }
    expect(() => G.createMatch({ seed: 1, modeId: 'open', participants: lineup(17) })).toThrow();
    expect(G.modes.find((m) => m.id === 'open')).toMatchObject({ minPlayers: 8, maxPlayers: 16 });
    expect(G.realtimeWindows).toBe(true);
  });

  it('new round types (conveyor, wind, tide) generate cleanly, run to completion and do what they say; later rounds are harder levels', () => {
    for (const type of ['conveyor', 'wind', 'tide'] as const) {
      for (let s = 1; s <= 6; s++) {
        const c = crGenerateCourse(s, { round: 0, type, entrants: 16, quota: 10, level: 1 });
        expect(c.type).toBe(type);
        expect(JSON.stringify(c)).not.toMatch(/NaN|Infinity/);
        for (let i = 1; i < c.segments.length; i++) expect(c.segments[i].z0).toBeCloseTo(c.segments[i - 1].z1, 5);
        const n = { conveyor: c.belts!.length, wind: c.fans!.length, tide: c.tides!.length }[type];
        expect(n).toBeGreaterThan(5);
      }
    }
    // level progression: the same section type runs faster at level 3 than at level 1
    const meanPeriod = (level: number) => {
      let sum = 0, k = 0;
      for (let s = 1; s <= 8; s++) for (const f of crGenerateCourse(s, { round: level - 1, type: 'wind', entrants: 16, quota: 10, level }).fans!) { sum += f.period; k++; }
      return sum / k;
    };
    expect(meanPeriod(3)).toBeLessThan(meanPeriod(1) * 0.9);
    expect(crRoundPlan(16, 3).map((p) => p.level)).toEqual([1, 2, 3, 4]);
    // play matches whose plan contains each new type: rounds finish in time, wind and tide knock runners off
    const causes: Record<string, number> = {};
    for (const type of ['conveyor', 'wind', 'tide']) {
      let seed = 1;
      while (!crRoundPlan(16, seed).some((p) => p.type === type)) seed++;
      const r = play(G.createMatch({ seed, modeId: 'ffa16', participants: houseLineup(G, 'ffa16', seed) }));
      const plan = (r as any).plan as { type: string }[];
      const k = plan.findIndex((p) => p.type === type);
      const go = evs(r, 'go').find((e) => e.round === k)!, end = evs(r, 'round_end').find((e) => e.round === k)!;
      expect(end.t - go.t).toBeGreaterThan(20);
      expect(end.t - go.t).toBeLessThan(121);
      for (const e of evs(r, 'fall')) causes[e.cause as string] = (causes[e.cause as string] ?? 0) + 1;
      expect(r.frames.every((f) => f.every((x) => Number.isFinite(x)))).toBe(true);
    }
    expect(causes.wind).toBeGreaterThan(0);
    expect(causes.tide).toBeGreaterThan(0);
  });

  it('observation exposes conveyor, wind and tide phases with formulas; venues list six themed worlds', () => {
    for (const type of ['conveyor', 'wind', 'tide']) {
      let seed = 1;
      while (crRoundPlan(16, seed)[0].type !== type) seed++;
      const m = G.createMatch({ seed, modeId: 'ffa16', participants: houseLineup(G, 'ffa16', seed) }) as ChaosRunMatch;
      m.advance();
      const c = m.w.course;
      const z = (type === 'conveyor' ? c.belts![0].z0 : type === 'wind' ? c.fans![0].z0 : c.tides![0].z0);
      m.w.runners[2].z = z - 3;
      const o = m.observe(2) as any;
      const kind = ({ conveyor: 'conveyor_belt', wind: 'wind_gust', tide: 'tide_basin' } as Record<string, string>)[type];
      const h = o.hazards.find((x: any) => x.type === kind);
      expect(h, kind).toBeTruthy();
      expect(o.formulas[kind]).toContain('t');
      expect(o.round.level).toBe(1);
      if (kind !== 'conveyor_belt') expect(h.next_toggle_in).toBeGreaterThanOrEqual(0);
      else expect(Math.abs(h.speed_now)).toBeLessThanOrEqual(h.max_speed + 1e-9);
    }
    expect(G.venues!.map((v) => v.id)).toEqual(['sky-arena', 'volcano-gauntlet', 'neon-night', 'glacier-fortress', 'jungle-temple', 'orbital-station']);
    expect(G.name).toBe('ProxPlay Knockdown Dash');
    expect(G.rulesMarkdown).toContain('Conveyor Chaos');
  });

  it('obstacles do things: hammer hits, laser zaps, tile cracks, falls and respawns all happen', () => {
    const counts: Record<string, number> = {};
    for (let s = 1; s <= 6; s++) {
      const r = play(G.createMatch({ seed: s, modeId: 'ffa16', participants: houseLineup(G, 'ffa16', s) }));
      for (const k of ['hit', 'zap', 'tile', 'fall', 'respawn', 'qualify', 'knockout', 'ring', 'dash', 'shield', 'block', 'push']) counts[k] = (counts[k] ?? 0) + evs(r, k).length;
    }
    for (const k of ['hit', 'zap', 'tile', 'fall', 'respawn', 'qualify', 'knockout', 'ring', 'dash', 'shield']) expect(counts[k], k).toBeGreaterThan(0);
  });
});
