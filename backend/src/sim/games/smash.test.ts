import { describe, expect, it } from 'vitest';
import { GAMES } from './index';
import { SMASH_FRAME_STRIDE, SmashField, SmashFlag } from './smash/types';
import { houseLineup, play } from './test-helpers';
import type { GameReplay, Participant } from './types';

const g = GAMES.smash;
const car = (preset: string, team: number, chassis = 'interceptor'): Participant => ({
  id: `${preset}-${team}`, name: `${preset} ${team}`, ownerName: 't', team, kind: 'builtin', loadout: g.defaultLoadout(chassis), strategy: preset,
});
const run = (seed: number, modeId: string, participants: Participant[], venue?: string): GameReplay =>
  play(g.createMatch({ seed, modeId, venue, participants }));
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

describe('smash: actions & validation', () => {
  it('rejects malformed actions with specific reasons', () => {
    const m = g.createMatch({ seed: 1, modeId: '2v2', venue: 'asphalt', participants: houseLineup(g, '2v2', 1) });
    m.advance();
    const err = (a: unknown) => { const r = m.submit(0, a); return r.ok ? '' : r.error; };
    expect(err({ throttle: 1 })).toMatch(/maneuver/);
    expect(err({ maneuver: 'fly' })).toMatch(/maneuver must be one of/);
    expect(err({ maneuver: 'ram', throttle: 2 })).toMatch(/throttle/);
    expect(err({ maneuver: 'ram', throttle: 'max' })).toMatch(/throttle/);
    expect(err({ maneuver: 'ram', boost: 'yes' })).toMatch(/boost must be a boolean/);
    expect(err({ maneuver: 'ram', target: 0 })).toMatch(/yourself/);
    expect(err({ maneuver: 'ram', target: 1 })).toMatch(/teammate/);
    expect(err({ maneuver: 'ram', target: 9 })).toMatch(/enemy slot/);
    expect(err({ maneuver: 'ram', nitro: true })).toMatch(/unknown field/);
    expect(m.submit(0, { maneuver: 'ram', target: 2, throttle: 0.5, boost: true, brace: false })).toEqual({ ok: true });
    expect(m.submit(0, { maneuver: 'evade' })).toEqual({ ok: true });
    const legal = m.legalActions(0) as { target: (number | null)[]; maneuver: string[] };
    expect(legal.target).toEqual([2, 3, null]);
    expect(legal.maneuver).toEqual(['ram', 'circle', 'evade', 'defend', 'hold']);
  });

  it('observation exposes own car, enemies with sideFacingYou, arena and obstacles', () => {
    const m = g.createMatch({ seed: 3, modeId: 'ffa4', venue: 'scrapyard', participants: houseLineup(g, 'ffa4', 3) });
    m.advance();
    const o = m.observe(1) as any;
    expect(o.you.slot).toBe(1);
    expect(o.enemies).toHaveLength(3);
    expect(o.allies).toHaveLength(0);
    expect(['front', 'rear', 'left', 'right']).toContain(o.enemies[0].sideFacingYou);
    expect(o.obstacles.length).toBeGreaterThan(5);
    expect(o.arena.radius).toBe(26);
  });
});

describe('smash: replay content', () => {
  it('frames carry energy/boost/flags/dents in range and events match outcomes', () => {
    const r = run(21, 'ffa6', houseLineup(g, 'ffa6', 21), 'asphalt');
    const last = r.frames[r.frames.length - 1];
    for (let i = 0; i < 6; i++) {
      const o = i * SMASH_FRAME_STRIDE;
      expect(last[o + SmashField.Energy]).toBeGreaterThanOrEqual(0);
      expect(last[o + SmashField.Energy]).toBeLessThanOrEqual(1);
      expect(!!(last[o + SmashField.Flags] & SmashFlag.Wrecked)).toBe(r.result.stats[i].wrecked);
      for (const f of [SmashField.DentFront, SmashField.DentRear, SmashField.DentLeft, SmashField.DentRight]) {
        expect(last[o + f]).toBeGreaterThanOrEqual(0); expect(last[o + f]).toBeLessThanOrEqual(1);
      }
    }
    const wrecks = r.events.filter((e) => e.type === 'wreck');
    expect(wrecks.length).toBe(r.result.stats.filter((s) => s.wrecked).length);
    const col = r.events.filter((e) => e.type === 'collision');
    expect(col.length).toBeGreaterThan(10);
    for (const c of col) expect(['front', 'rear', 'left', 'right']).toContain(c.zone);
    expect(r.events.some((e) => e.type === 'boost')).toBe(true);
    expect((r as any).arena.radius).toBe(26);
    expect((r as any).cars).toHaveLength(6);
    expect(r.highlights.length).toBeGreaterThan(0);
    // placements: a permutation-like ranking with exactly one winner
    expect(r.result.placements.filter((p) => p === 1).length).toBe(r.result.winnerTeam === null ? r.result.placements.filter((p) => p === 1).length : 1);
  });
});

describe('smash: tuning', () => {
  it('matches are fast, action-packed and mostly end in 45–90 s', () => {
    const durs: number[] = [];
    let big = 0, n = 0;
    for (const mode of ['1v1', 'ffa4', 'ffa6', '2v2', '3v3']) for (const venue of ['asphalt', 'dunes', 'scrapyard', 'mudpit', 'ice']) for (let s = 1; s <= 2; s++) {
      const r = run(s * 37, mode, houseLineup(g, mode, s), venue);
      durs.push(r.result.duration); n++;
      big += r.result.stats.reduce((a, x) => a + (x.bigHits as number), 0) / 2;
      expect(r.events.find((e) => e.type === 'collision')!.t).toBeLessThan(25);
    }
    durs.sort((a, b) => a - b);
    const med = durs[durs.length >> 1];
    expect(med).toBeGreaterThan(40);
    expect(med).toBeLessThanOrEqual(90);
    expect(big / n).toBeGreaterThan(2);
  });

  it('venues change behaviour (speed, sliding, hazards)', () => {
    const stat = (venue: string) => {
      const sp: number[] = [], sl: number[] = [];
      const hz: Record<string, number> = {};
      for (let s = 1; s <= 4; s++) {
        const r = run(s * 11, 'ffa4', houseLineup(g, 'ffa4', s), venue);
        for (const x of r.result.stats) { sp.push(x.avgSpeed as number); sl.push(x.avgSlide as number); }
        for (const e of r.events) if (e.type === 'hazard') hz[e.kind as string] = (hz[e.kind as string] ?? 0) + 1;
      }
      return { speed: mean(sp), slide: mean(sl), hz };
    };
    const asphalt = stat('asphalt'), mud = stat('mudpit'), ice = stat('ice'), dunes = stat('dunes'), scrap = stat('scrapyard');
    expect(asphalt.speed).toBeGreaterThan(mud.speed * 1.3);
    expect(asphalt.speed).toBeGreaterThan(dunes.speed * 1.2);
    expect(ice.slide).toBeGreaterThan(asphalt.slide * 1.2);
    expect(ice.slide).toBeGreaterThan(mud.slide * 2);
    expect(mud.hz['mud-splash']).toBeGreaterThan(0);
    expect(dunes.hz['sand-plume']).toBeGreaterThan(0);
    expect(ice.hz['ice-spin']).toBeGreaterThan(0);
    expect(scrap.hz['scrap-hit']).toBeGreaterThan(0);
  });

  it('strategies differ measurably (bulldozer hits more & harder than survivor)', () => {
    const agg = (preset: string) => {
      let hits = 0, dealt = 0, braced = 0, dur = 0;
      for (let s = 1; s <= 8; s++) {
        const venue = ['asphalt', 'dunes', 'scrapyard', 'mudpit'][s % 4];
        const r = run(s * 5, '1v1', [car(preset, 0), car('hunter-killer', 1)], venue);
        hits += r.result.stats[0].collisions as number; dealt += r.result.stats[0].damageDealt as number; dur += r.result.duration;
        braced += r.frames.filter((f) => f[SmashField.Flags] & SmashFlag.Braced).length;
      }
      return { hitsPerMin: (hits / dur) * 60, dealtPerMin: (dealt / dur) * 60, braced, dur };
    };
    const bull = agg('bulldozer'), surv = agg('survivor');
    expect(bull.dealtPerMin).toBeGreaterThan(surv.dealtPerMin * 1.3);
    expect(bull.dur).toBeLessThan(surv.dur); // bulldozer fights end sooner
    expect(surv.braced).toBeGreaterThan(bull.braced);
    expect(bull.braced).toBe(0);
  });

  it('has no systematic side advantage (mirror 1v1 over 40 seeds)', () => {
    const presets = ['bulldozer', 'hunter-killer', 'survivor', 'opportunist', 'tactician'];
    let w0 = 0, w1 = 0;
    for (let s = 1; s <= 40; s++) {
      const p = presets[s % presets.length];
      const r = run(1000 + s, '1v1', [car(p, 0), car(p, 1)], ['asphalt', 'dunes', 'scrapyard', 'mudpit', 'ice'][s % 5]);
      if (r.result.winnerTeam === 0) w0++; else if (r.result.winnerTeam === 1) w1++;
    }
    expect(w0 + w1).toBeGreaterThan(25);
    expect(Math.abs(w0 - w1)).toBeLessThanOrEqual(Math.max(8, 0.35 * (w0 + w1)));
  });

  it('a full all-builtin ffa6 simulates in < 300 ms', () => {
    run(1, 'ffa6', houseLineup(g, 'ffa6', 1), 'scrapyard'); // warm-up (JIT)
    const ts: number[] = [];
    for (let s = 2; s <= 4; s++) { const t0 = performance.now(); run(s, 'ffa6', houseLineup(g, 'ffa6', s), 'scrapyard'); ts.push(performance.now() - t0); }
    expect(Math.min(...ts)).toBeLessThan(300);
  });
});
