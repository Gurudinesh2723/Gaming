import { describe, expect, it, vi } from 'vitest';
vi.setConfig({ testTimeout: 120_000 });
import { CHAOSGAMES as g, cgCourse, cgRoundPlan, parseChaosGamesPlan, CG_FRAME_STRIDE, CG_GLOBAL_FIELDS } from './chaosgames';
import type { GameMatch, GameReplay, Participant } from './types';

const lineup = (n: number, seed: number): Participant[] => Array.from({ length: n }, (_, i) => g.houseParticipants('ffa16', i, seed)[0]);
const play = (m: GameMatch): GameReplay => { let k = 0; while (!m.done && k++ < 50000) { m.advance(); if (m.window) m.closeWindow(); } return m.finish(); };
const run = (n: number, seed: number) => play(g.createMatch({ seed, modeId: n === 8 ? 'ffa8' : 'ffa16', participants: lineup(n, seed) }));

describe('chaosgames: definition and courses', () => {
  it('exposes modes, presets, venues and dash free rules', () => {
    expect(g.id).toBe('chaosgames');
    expect(g.modes.map((m) => m.id)).toEqual(['ffa8', 'ffa16', 'open']);
    expect(g.rulesMarkdown).toMatch(/## Observation/); expect(g.rulesMarkdown).toMatch(/## Action/);
    expect(g.rulesMarkdown).not.toMatch(/[–—]|\S - /);
    expect(g.validateLoadout(g.defaultLoadout()).ok).toBe(true);
  });
  it('stage plan cuts 16 > 12 > 8 > 4 > 1', () => {
    expect(cgRoundPlan(16).map((p) => p.keep)).toEqual([12, 8, 4, 1]);
    expect(cgRoundPlan(16).map((p) => p.type)).toEqual(['dash', 'tower', 'arena', 'grand']);
  });
  it('courses are deterministic per seed, with every arena mini game once', () => {
    expect(JSON.stringify(cgCourse(5, 0, 16))).toBe(JSON.stringify(cgCourse(5, 0, 16)));
    expect(JSON.stringify(cgCourse(5, 0, 16))).not.toBe(JSON.stringify(cgCourse(6, 0, 16)));
    for (const s of [1, 2, 3, 4, 5]) expect([...cgCourse(s, 2, 8).minis].sort()).toEqual(['clash', 'lava', 'tiles']);
  });
});

describe('chaosgames: full matches', () => {
  it.each([3, 11, 21])('seed %i: four stages, 12 / 8 / 4 / 1 survivors, one champion, deterministic', (seed) => {
    const r = run(16, seed), r2 = run(16, seed);
    expect(r.result.checksum).toBe(r2.result.checksum);
    expect(r.events.filter((e) => e.type === 'round_end').map((e) => (e.survivors as number[]).length)).toEqual([12, 8, 4, 1]);
    expect(r.events.filter((e) => e.type === 'winner')).toHaveLength(1);
    expect(r.events.filter((e) => e.type === 'mini')).toHaveLength(3);
    expect([...r.result.placements].sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    for (const f of r.frames) { expect(f.length).toBe(16 * CG_FRAME_STRIDE + CG_GLOBAL_FIELDS); expect(f.every(Number.isFinite)).toBe(true); }
    expect(r.events.filter((e) => e.type === 'qualify').length).toBeGreaterThanOrEqual(8);
  });
  it('8 runners: 6 / 4 / 2 / 1', () => {
    expect(run(8, 7).events.filter((e) => e.type === 'round_end').map((e) => (e.survivors as number[]).length)).toEqual([6, 4, 2, 1]);
  });
});

describe('chaosgames: actions', () => {
  it('validates plans with reasons', () => {
    const p = (x: unknown) => { const r = parseChaosGamesPlan(x); return r.ok ? '' : r.error; };
    expect(p({ goto: [0, 10], auto_jump: true })).toBe('');
    expect(p({})).toMatch(/at least one/);
    expect(p({ move: [3, 0] })).toMatch(/move/);
    expect(p({ jump: 'yes' })).toMatch(/jump/);
    expect(p({ fly: true })).toMatch(/unknown field/);
  });
  it('an external plan drives the runner', () => {
    const parts = lineup(8, 4).map((q, i) => (i === 0 ? { ...q, kind: 'external' as const } : q));
    const m = g.createMatch({ seed: 4, modeId: 'ffa8', participants: parts });
    let guard = 0;
    while (m.time < 9 && guard++ < 1000) { m.advance(); if (m.window) m.closeWindow(); }
    const z0 = (m.observe(0) as any).you.z;
    for (let k = 0; k < 4; k++) { m.advance(); if (m.window) { m.submit(0, { move: [0, -1] }); m.closeWindow(); } }
    expect((m.observe(0) as any).you.z).toBeLessThan(z0 - 3);
  });
});
