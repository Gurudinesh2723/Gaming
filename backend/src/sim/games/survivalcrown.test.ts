import { describe, expect, it, vi } from 'vitest';
vi.setConfig({ testTimeout: 120_000 });
import { SURVIVALCROWN as g, scArena, scRoundPlan, parseSurvivalPlan, SC_FRAME_STRIDE, SC_GLOBAL_FIELDS, ScGlobal } from './survivalcrown';
import type { GameMatch, GameReplay, Participant } from './types';

const lineup = (n: number, seed: number): Participant[] => Array.from({ length: n }, (_, i) => g.houseParticipants('ffa16', i, seed)[0]);
const play = (m: GameMatch): GameReplay => { let k = 0; while (!m.done && k++ < 50000) { m.advance(); if (m.window) m.closeWindow(); } return m.finish(); };
const run = (n: number, seed: number) => play(g.createMatch({ seed, modeId: n === 8 ? 'ffa8' : 'ffa16', participants: lineup(n, seed) }));

describe('survivalcrown: definition and arenas', () => {
  it('exposes modes, presets, venues and dash free rules', () => {
    expect(g.id).toBe('survivalcrown');
    expect(g.modes.map((m) => m.id)).toEqual(['ffa8', 'ffa16', 'open']);
    expect(g.realtimeWindows).toBe(true);
    expect(g.rulesMarkdown).toMatch(/## Observation/); expect(g.rulesMarkdown).toMatch(/## Action/);
    expect(g.rulesMarkdown).not.toMatch(/[–—]|\S - /);
    expect(g.validateLoadout(g.defaultLoadout()).ok).toBe(true);
    expect(g.validateLoadout({ ...(g.defaultLoadout() as object), power: 9 }).ok).toBe(false);
  });
  it('round plan cuts 16 > 12 > 8 > 4 > 1 and 8 > 6 > 4 > 2 > 1', () => {
    expect(scRoundPlan(16).map((p) => p.keep)).toEqual([12, 8, 4, 1]);
    expect(scRoundPlan(8).map((p) => p.keep)).toEqual([6, 4, 2, 1]);
    expect(scRoundPlan(16).map((p) => p.type)).toEqual(['drop', 'hunt', 'shrink', 'crown']);
  });
  it('arenas are deterministic and rotationally balanced', () => {
    const a = scArena(5, 0, 16), b = scArena(5, 0, 16), c = scArena(6, 0, 16);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(c));
    // spawns all at the same distance from the centre
    const d = a.spawns.map((s) => Math.hypot(s.x, s.z));
    expect(Math.max(...d) - Math.min(...d)).toBeLessThan(1e-9);
    // gear count is a multiple of the symmetry order
    expect(a.pickups.length % 6).toBe(0);
    expect(a.meteors.length).toBeGreaterThan(5);
  });
});

describe('survivalcrown: full matches', () => {
  it('16 agents play four stages to exactly one champion, deterministic per seed', () => {
    const r = run(16, 21), r2 = run(16, 21), r3 = run(16, 22);
    expect(r.result.checksum).toBe(r2.result.checksum);
    expect(r.result.checksum).not.toBe(r3.result.checksum);
    expect([...r.result.placements].sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    const ends = r.events.filter((e) => e.type === 'round_end');
    expect(ends).toHaveLength(4);
    expect(ends.map((e) => (e.survivors as number[]).length)).toEqual([12, 8, 4, 1]);
    expect(r.events.filter((e) => e.type === 'winner')).toHaveLength(1);
    const st = r.result.stats as any[];
    expect(st.reduce((a, s) => a + s.kills, 0)).toBeGreaterThan(4);
    expect(st.reduce((a, s) => a + s.pickups, 0)).toBeGreaterThan(10);
    expect(r.result.duration).toBeGreaterThan(80);
    expect(r.result.duration).toBeLessThan(330);
    // frames: stride and no NaN
    const n = 16;
    for (const f of r.frames) { expect(f.length).toBe(n * SC_FRAME_STRIDE + SC_GLOBAL_FIELDS); expect(f.every(Number.isFinite)).toBe(true); }
    expect(r.frames.at(-1)![n * SC_FRAME_STRIDE + ScGlobal.Round]).toBe(3);
  });
  it('8 agents run 6, 4, 2, 1', () => {
    const r = run(8, 5);
    expect(r.events.filter((e) => e.type === 'round_end').map((e) => (e.survivors as number[]).length)).toEqual([6, 4, 2, 1]);
  });
  it('an eliminated agent never acts again and never reappears', () => {
    const r = run(16, 9);
    const out = new Map<number, number>();
    for (const e of r.events) if (e.type === 'down' || e.type === 'cut') out.set(e.slot as number, e.t);
    for (const e of r.events) if (e.type === 'shot' && out.has(e.slot as number)) expect(e.t).toBeLessThanOrEqual(out.get(e.slot as number)!);
  });
});

describe('survivalcrown: actions', () => {
  it('validates plans strictly with reasons', () => {
    const p = (x: unknown) => { const r = parseSurvivalPlan(x, { slots: 8 }); return r.ok ? '' : r.error; };
    expect(p({ goto: [1, 2], aim: 3, fire: true, use: 'dash' })).toBe('');
    expect(p({ goto: [1] })).toMatch(/goto/);
    expect(p({ move: [2, 0] })).toMatch(/move/);
    expect(p({ aim: 9 })).toMatch(/aim/);
    expect(p({ fire: 'yes' })).toMatch(/fire/);
    expect(p({ use: 'nuke' })).toMatch(/use/);
    expect(p({ teleport: true })).toMatch(/unknown field/);
    expect(p(null)).toMatch(/JSON object/);
  });
  it('an external plan really drives the agent', () => {
    const parts = lineup(8, 3).map((p, i) => (i === 0 ? { ...p, kind: 'external' as const } : p));
    const m = g.createMatch({ seed: 3, modeId: 'ffa8', participants: parts });
    // skip intro, countdown and the pod drop
    let guard = 0;
    while (m.time < 13 && guard++ < 1000) { m.advance(); if (m.window) { m.submit(0, { move: [1, 0], fire: false }); m.closeWindow(); } }
    const o0 = m.observe(0) as any;
    for (let k = 0; k < 8; k++) { m.advance(); if (m.window) { m.submit(0, { move: [-1, 0] }); m.closeWindow(); } }
    const o1 = m.observe(0) as any;
    expect(o1.you.x).toBeLessThan(o0.you.x - 2);
    expect(o1.enemies.every((e: any) => e.distance <= 34)).toBe(true);
  });
});
