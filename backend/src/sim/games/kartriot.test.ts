import { describe, expect, it, vi } from 'vitest';
vi.setConfig({ testTimeout: 180_000 });
import { KARTRIOT as g, KR_MAPS, KR_FRAME_STRIDE, KR_GLOBAL_FIELDS, KR_PROJ_SLOTS, KR_PROJ_FIELDS, KrGlobal, krClearance, krStagePlan, parseKartPlan } from './kartriot';
import type { GameMatch, GameReplay, Participant } from './types';

const lineup = (mode: string, n: number, seed: number): Participant[] => {
  if (mode.startsWith('ctf')) { const per = n / 2; return [0, 1].flatMap((t) => g.houseParticipants(mode, t, seed).slice(0, per)); }
  return Array.from({ length: n }, (_, i) => g.houseParticipants(mode, i, seed)[0]);
};
const play = (m: GameMatch): GameReplay => { let k = 0; while (!m.done && k++ < 80000) { m.advance(); if (m.window) m.closeWindow(); } return m.finish(); };
const run = (mode: string, n: number, seed: number, venue?: string) => play(g.createMatch({ seed, modeId: mode, venue, participants: lineup(mode, n, seed) }));
const frameLen = (n: number) => n * KR_FRAME_STRIDE + KR_GLOBAL_FIELDS + KR_PROJ_SLOTS * KR_PROJ_FIELDS;

describe('kartriot: definition and maps', () => {
  it('exposes modes, presets, venues and dash free rules', () => {
    expect(g.id).toBe('kartriot');
    expect(g.modes.map((m) => m.id)).toEqual(['ffa8', 'ffa4', 'ctf4v4', 'ctf2v2', 'gp8', 'gp16']);
    expect(g.realtimeWindows).toBe(true);
    expect(g.venues?.length).toBe(4);
    expect(g.rulesMarkdown).toMatch(/## Observation/); expect(g.rulesMarkdown).toMatch(/## Action/);
    expect(g.rulesMarkdown).not.toMatch(/[–—]|\S - /);
    expect(g.validateLoadout(g.defaultLoadout()).ok).toBe(true);
    expect(g.validateLoadout({ ...(g.defaultLoadout() as object), power: 9 }).ok).toBe(false);
  });
  it('every map keeps spawns, team spawns, crates and bases clear of cover', () => {
    for (const m of Object.values(KR_MAPS)) {
      for (const s of [...m.spawns, ...m.teamSpawns[0], ...m.teamSpawns[1]]) expect(krClearance(m, s.x, s.z), `${m.id} spawn ${s.x},${s.z}`).toBeGreaterThan(1.3);
      for (const c of m.crates) expect(krClearance(m, c.x, c.z), `${m.id} crate ${c.x},${c.z}`).toBeGreaterThan(1.2);
      for (const b of m.bases) expect(krClearance(m, b.x, b.z), `${m.id} base`).toBeGreaterThan(2.5);
      for (const p of m.pads) expect(krClearance(m, p.x, p.z), `${m.id} pad ${p.x},${p.z}`).toBeGreaterThan(p.r);
      expect(krClearance(m, 0, 0)).toBeGreaterThan(2.5);
      expect(m.spawns).toHaveLength(16);
    }
  });
  it('grand prix cuts 16 > 12 > 8 > 4 > 1 and 8 > 6 > 4 > 2 > 1', () => {
    expect(krStagePlan('gp16', 16, 'docks').map((p) => p.keep)).toEqual([12, 8, 4, 1]);
    expect(krStagePlan('gp8', 8, 'docks').map((p) => p.keep)).toEqual([6, 4, 2, 1]);
    expect(krStagePlan('gp16', 16, 'docks').map((p) => p.type)).toEqual(['brawl', 'flag', 'crown', 'final']);
  });
});

describe('kartriot: full matches', () => {
  it('riot 8: deterministic, everyone placed, wrecks and items happen', () => {
    const r = run('ffa8', 8, 11), r2 = run('ffa8', 8, 11), r3 = run('ffa8', 8, 12);
    expect(r.result.checksum).toBe(r2.result.checksum);
    expect(r.result.checksum).not.toBe(r3.result.checksum);
    expect([...r.result.placements].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const st = r.result.stats as any[];
    const kills = st.reduce((a, s) => a + s.kills, 0);
    expect(kills).toBeGreaterThan(12);
    expect(st.reduce((a, s) => a + s.items, 0)).toBeGreaterThan(30);
    const best = st.find((s) => s.place === 1);
    expect(best.kills).toBe(Math.max(...st.map((s) => s.kills)));
    for (const f of r.frames) { expect(f.length).toBe(frameLen(8)); expect(f.every(Number.isFinite)).toBe(true); }
    const uses = new Set(r.events.filter((e) => e.type === 'use').map((e) => e.item));
    expect(uses.size).toBeGreaterThanOrEqual(7);
  });
  it('flag raid 4v4 produces captures and a team result', () => {
    let caps = 0;
    for (const seed of [3, 4, 5]) {
      const r = run('ctf4v4', 8, seed, 'dune-quarry');
      caps += r.events.filter((e) => e.type === 'capture').length;
      const p = r.result.placements;
      if (r.result.winnerTeam !== null) {
        expect(p.filter((x) => x === 1)).toHaveLength(4);
        expect(r.result.teamScores[r.result.winnerTeam]).toBeGreaterThanOrEqual(r.result.teamScores[1 - r.result.winnerTeam]);
      }
    }
    expect(caps).toBeGreaterThan(2);
  });
  it('grand prix 16: four stages to exactly one champion', () => {
    const r = run('gp16', 16, 21);
    const ends = r.events.filter((e) => e.type === 'stage_end');
    expect(ends).toHaveLength(4);
    expect(ends.map((e) => (e.survivors as number[]).length)).toEqual([12, 8, 4, 1]);
    expect(r.events.filter((e) => e.type === 'winner')).toHaveLength(1);
    expect([...r.result.placements].sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(r.events.some((e) => e.type === 'crown_take')).toBe(true);
    expect(r.frames.at(-1)![16 * KR_FRAME_STRIDE + KrGlobal.Stage]).toBe(3);
    for (const f of r.frames) expect(f.length).toBe(frameLen(16));
    // a cut kart never acts again
    const out = new Map<number, number>();
    for (const e of r.events) if (e.type === 'cut' || (e.type === 'out')) out.set(e.slot as number, e.t);
    for (const e of r.events) if (e.type === 'use' && out.has(e.slot as number)) expect(e.t).toBeLessThanOrEqual(out.get(e.slot as number)!);
  });
  it('grand prix 8 runs 6, 4, 2, 1', () => {
    const r = run('gp8', 8, 5);
    expect(r.events.filter((e) => e.type === 'stage_end').map((e) => (e.survivors as number[]).length)).toEqual([6, 4, 2, 1]);
  });
});

describe('kartriot: actions', () => {
  it('validates plans strictly with reasons', () => {
    const p = (x: unknown) => { const r = parseKartPlan(x, { slots: 8 }); return r.ok ? '' : r.error; };
    expect(p({ goto: [1, 2], fire: 'now' })).toBe('');
    expect(p({ chase: 3 })).toBe('');
    expect(p({ goto: [1] })).toMatch(/goto/);
    expect(p({ chase: 9 })).toMatch(/chase/);
    expect(p({ throttle: 2 })).toMatch(/throttle/);
    expect(p({ fire: 'yes' })).toMatch(/fire/);
    expect(p({ teleport: true })).toMatch(/unknown field/);
    expect(p(null)).toMatch(/JSON object/);
  });
  it('an external kart that sends plans drives them', () => {
    const parts = lineup('ffa4', 4, 9);
    parts[0] = { ...parts[0], kind: 'external' };
    const m = g.createMatch({ seed: 9, modeId: 'ffa4', participants: parts });
    let n = 0;
    while (!m.done && n++ < 400) {
      m.advance();
      if (m.window) { expect(m.submit(0, { goto: [20, 10], fire: 'hold' })).toEqual({ ok: true }); m.closeWindow(); }
    }
    const o = m.observe(0) as any;
    expect(Math.hypot(o.you.x - 20, o.you.z - 10)).toBeLessThan(8);
  });
});
