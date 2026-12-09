import { describe, expect, it } from 'vitest';
import { FLEETSTRIKE, FleetStrikeMatch, FLEETSTRIKE_FRAME_STRIDE, FLEETSTRIKE_GLOBAL_FIELDS, autoPlacement, checkPlacement, FS_FORMATIONS } from './fleetstrike';
import { houseLineup, play } from './test-helpers';
import type { Participant } from './types';
import { mulberry32 } from '../rng';

const G = FLEETSTRIKE;
function lineup(n: number, presets: string[] = [], ext: number[] = [], teams?: number[]): Participant[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`, name: `P${i}`, ownerName: 'o', team: teams?.[i] ?? i, kind: ext.includes(i) ? 'external' : 'builtin',
    loadout: G.defaultLoadout(), strategy: G.defaultStrategy(presets[i] ?? 'parity'),
  }));
}
const FLEET_A = [
  { ship: 'titan', x: 0, y: 0, dir: 'h' }, { ship: 'lancer', x: 9, y: 2, dir: 'v' }, { ship: 'warden', x: 3, y: 5, dir: 'h' },
  { ship: 'shade', x: 1, y: 8, dir: 'h' }, { ship: 'skiff', x: 6, y: 9, dir: 'h' },
];
/** 1v1 with slot 0's fleet fixed (FLEET_A), deploy closed, slot 0 or 1 to act first */
function deployed(first = 0) {
  const m = new FleetStrikeMatch({ seed: 3, modeId: '1v1', participants: lineup(2, [], [0, 1]) });
  (m as any).order = first === 0 ? [0, 1] : [1, 0];
  m.advance();
  expect(m.submit(0, { type: 'deploy', fleet: FLEET_A }).ok).toBe(true);
  m.closeWindow();
  m.advance();
  return m;
}

describe('fleetstrike matches', () => {
  it('is deterministic', () => {
    for (const mode of ['1v1', 'ffa4']) {
      const a = play(G.createMatch({ seed: 42, modeId: mode, participants: houseLineup(G, mode, 42) }));
      const b = play(G.createMatch({ seed: 42, modeId: mode, participants: houseLineup(G, mode, 42) }));
      expect(a.result.checksum).toBe(b.result.checksum);
      expect(a.frames.length).toBe(b.frames.length);
    }
  });
  it('all modes complete with a winner, finite frames and a final reveal', () => {
    for (const mode of G.modes) for (let s = 1; s <= 8; s++) {
      const ps = houseLineup(G, mode.id, s);
      expect(ps.length).toBe(mode.teams * mode.perTeam);
      const r = play(G.createMatch({ seed: s, modeId: mode.id, participants: ps }));
      expect(r.result.winnerTeam).not.toBeNull();
      expect(r.result.reason).toBe('fleet_destroyed');
      expect(r.result.placements.length).toBe(ps.length);
      expect(r.frames.every((f) => f.length === ps.length * FLEETSTRIKE_FRAME_STRIDE + FLEETSTRIKE_GLOBAL_FIELDS && f.every((x) => Number.isFinite(x)))).toBe(true);
      const reveal = r.events.find((e) => e.type === 'reveal') as any;
      expect(reveal.fleets.length).toBe(ps.length);
      expect(r.events.findIndex((e) => e.type === 'reveal')).toBeGreaterThan(r.events.map((e) => e.type).lastIndexOf('shot'));
      for (const p of r.result.placements) expect(p).toBeGreaterThanOrEqual(1);
      expect(r.result.placements.filter((p, i) => p === 1 && ps[i].team === r.result.winnerTeam).length).toBe(mode.perTeam);
    }
  });
  it('strategies differ and smart hunting beats random hunting', () => {
    const sums = new Set<string>();
    for (const p of G.strategyPresets.map((x) => x.id)) sums.add(play(G.createMatch({ seed: 9, modeId: '1v1', participants: lineup(2, [p, 'hunter']) })).result.checksum);
    expect(sums.size).toBeGreaterThanOrEqual(3);
    let w = 0;
    for (let s = 1; s <= 16; s++) if (play(G.createMatch({ seed: s, modeId: '1v1', participants: lineup(2, ['density', 'hunter']) })).result.winnerTeam === 0) w++;
    expect(w).toBeGreaterThanOrEqual(10);
  });
  it('timeouts fall back to the builtin strategy (deploy and fire)', () => {
    const r = play(G.createMatch({ seed: 5, modeId: '1v1', participants: lineup(2, [], [0, 1]) }));
    expect(r.windows[0].fallback).toEqual([0, 1]);
    expect(r.windows.length).toBeGreaterThan(10);
    expect(r.windows.every((w) => w.fallback.length >= 1)).toBe(true);
  });
});

describe('fleetstrike hidden information', () => {
  it('never puts ship positions in frames, live events or rival observations before the end', () => {
    const m = G.createMatch({ seed: 11, modeId: 'ffa4', participants: lineup(4, [], [0, 1, 2, 3]) }) as FleetStrikeMatch;
    m.advance();
    expect(m.actingSlots()).toEqual([0, 1, 2, 3]);
    m.closeWindow();
    m.advance();
    const fleet0 = ((m.observe(0).you as any).fleet as any[]).map((s) => s.cells.map((c: number[]) => c.join(',')));
    const o1 = m.observe(1) as any;
    expect(o1.partners).toEqual([]);
    expect(JSON.stringify(o1.targets)).not.toMatch(/"fleet"|"cells":\[\[/);
    expect(o1.targets.find((t: any) => t.slot === 0).board_rows.join('')).toMatch(/^[?]+$/);
    expect(fleet0.length).toBe(4);
    // events streamed before the end: deploy events carry no positions; shots carry only the fired cell; sunk only the sunk ship
    let guard = 0;
    while (!m.done && guard++ < 2000) {
      for (const e of m.drainEvents()) {
        if (e.type === 'reveal') expect(m.done).toBe(true);
        if (e.type === 'deploy') expect(Object.keys(e).sort()).toEqual(['custom', 'player', 'ships', 't', 'type']);
        if (e.type === 'shot' && e.result !== 'sunk') expect(e.cells).toBeUndefined();
      }
      m.advance(); if (m.window) m.closeWindow();
    }
    expect(m.drainEvents().some((e) => e.type === 'reveal')).toBe(true);
  });
  it('2v2 partners see each other fleets, rivals do not', () => {
    const m = G.createMatch({ seed: 4, modeId: '2v2', participants: lineup(4, [], [0, 1, 2, 3], [0, 1, 0, 1]) });
    m.advance(); m.closeWindow(); m.advance();
    const o0 = m.observe(0) as any;
    expect(o0.partners.map((p: any) => p.slot)).toEqual([2]);
    expect(o0.partners[0].fleet.length).toBe(4);
    expect(o0.targets.map((t: any) => t.slot).sort()).toEqual([1, 3]);
  });
});

describe('fleetstrike rules', () => {
  it('validates deploy strictly', () => {
    const m = new FleetStrikeMatch({ seed: 3, modeId: '1v1', participants: lineup(2, [], [0, 1]) });
    m.advance();
    expect(m.submit(0, { type: 'fire', x: 1, y: 1 }).ok).toBe(false);
    expect(m.submit(0, { type: 'deploy', fleet: FLEET_A.slice(1) })).toMatchObject({ ok: false, error: expect.stringContaining('exactly 5') });
    expect(m.submit(0, { type: 'deploy', fleet: [...FLEET_A.slice(1), { ship: 'titan', x: 6, y: 0, dir: 'h' }] })).toMatchObject({ ok: false, error: expect.stringContaining('leaves') });
    expect(m.submit(0, { type: 'deploy', fleet: [...FLEET_A.slice(1), { ship: 'titan', x: 2, y: 5, dir: 'h' }] })).toMatchObject({ ok: false, error: expect.stringContaining('overlaps') });
    expect(m.submit(0, { type: 'deploy', fleet: [...FLEET_A.slice(1), { ship: 'skiff', x: 0, y: 0, dir: 'h' }] })).toMatchObject({ ok: false, error: expect.stringContaining('twice') });
    expect(m.submit(0, { type: 'deploy', fleet: FLEET_A.map((p) => ({ ...p, dir: 'x' })) })).toMatchObject({ ok: false });
    expect(m.submit(0, { type: 'deploy', formation: 'zigzag' })).toMatchObject({ ok: false });
    expect(m.submit(0, { type: 'deploy', formation: 'edges', fleet: FLEET_A })).toMatchObject({ ok: false });
    expect(m.submit(0, { type: 'deploy', formation: 'edges' })).toEqual({ ok: true });
    expect(m.submit(1, { type: 'deploy', fleet: FLEET_A })).toEqual({ ok: true });
  });
  it('validates fire strictly', () => {
    const m = deployed(1);
    expect(m.actingSlots()).toEqual([1]);
    expect(m.submit(0, { type: 'fire', x: 0, y: 0 })).toMatchObject({ ok: false, error: expect.stringContaining('not your turn') });
    expect(m.submit(1, { type: 'fire', shots: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }] })).toMatchObject({ ok: false, error: expect.stringContaining('salvo') });
    expect(m.submit(1, { type: 'fire', x: 10, y: 0 })).toMatchObject({ ok: false, error: expect.stringContaining('off the') });
    expect(m.submit(1, { type: 'fire', shots: [{ x: 1, y: 1 }, { x: 1, y: 1 }] })).toMatchObject({ ok: false, error: expect.stringContaining('duplicate') });
    expect(m.submit(1, { type: 'fire', target: 1, x: 1, y: 1 })).toMatchObject({ ok: false });
    expect(m.submit(1, { type: 'fire', x: 1.5, y: 1 })).toMatchObject({ ok: false });
    expect(m.submit(1, { type: 'fire', shots: [], extra: 1 })).toMatchObject({ ok: false });
    expect(m.submit(1, { type: 'deploy', formation: 'random' })).toMatchObject({ ok: false });
    expect(m.submit(1, { type: 'fire', shots: [{ target: 0, x: 0, y: 0 }, { x: 1, y: 0 }, { x: 9, y: 9 }] })).toEqual({ ok: true });
    m.closeWindow();
    const evs = m.drainEvents().filter((e) => e.type === 'shot');
    expect(evs.map((e) => e.result)).toEqual(['hit', 'hit', 'miss']);
    m.advance();
    // slot 0 now; then slot 1 cannot re-fire at known cells
    m.closeWindow(); m.advance();
    expect(m.submit(1, { type: 'fire', x: 0, y: 0 })).toMatchObject({ ok: false, error: expect.stringContaining('already') });
    const o = m.observe(1) as any;
    expect(o.targets[0].board_rows[0].slice(0, 2)).toBe('XX');
    expect(o.targets[0].open_hits).toEqual([[0, 0], [1, 0]]);
  });
  it('sinking reveals the ship, shrinks the salvo and destroying the fleet wins', () => {
    const m = deployed(1);
    const a = m as any;
    // skiff at (6,9),(7,9)
    expect(m.submit(1, { type: 'fire', shots: [{ x: 6, y: 9 }, { x: 7, y: 9 }] }).ok).toBe(true);
    m.closeWindow();
    const sunk = m.drainEvents().find((e) => e.type === 'shot' && e.result === 'sunk') as any;
    expect(sunk).toMatchObject({ ship: 'skiff', cells: [[6, 9], [7, 9]] });
    expect(a.salvo(0)).toBe(3);
    // sink everything but one cell
    for (const sh of a.ships[0]) sh.cells.forEach((c: number, k: number) => { if (sh.id !== 'titan' || c !== 4) { sh.hit[k] = true; a.known[0][c] = 2; } });
    for (const sh of a.ships[0]) if (sh.id !== 'titan') sh.sunk = true;
    expect(a.salvo(0)).toBe(1);
    a.seat = a.order.indexOf(1);
    m.advance();
    expect(m.submit(1, { type: 'fire', x: 4, y: 0 }).ok).toBe(true);
    m.closeWindow();
    expect(m.done).toBe(true);
    const r = m.finish();
    expect(r.result).toMatchObject({ winnerTeam: 1, reason: 'fleet_destroyed', placements: [2, 1] });
  });
  it('placement presets are valid and differ', () => {
    for (const f of FS_FORMATIONS) for (let s = 1; s < 20; s++) {
      for (const [size, fleet] of [[10, ['titan', 'lancer', 'warden', 'shade', 'skiff']], [8, ['lancer', 'warden', 'shade', 'skiff']]] as const) {
        const p = autoPlacement(f, [...fleet], size, mulberry32(s));
        expect(checkPlacement(p, [...fleet], size)).toBeNull();
      }
    }
    const a = JSON.stringify(autoPlacement('edges', ['titan', 'lancer', 'warden', 'shade', 'skiff'], 10, mulberry32(1)));
    const b = JSON.stringify(autoPlacement('cluster', ['titan', 'lancer', 'warden', 'shade', 'skiff'], 10, mulberry32(1)));
    expect(a).not.toBe(b);
  });
  it('validates loadouts', () => {
    expect(G.validateLoadout(G.defaultLoadout()).ok).toBe(true);
    expect(G.validateLoadout({ color: '#ffffff', hull: 'stealth', formation: 'random', fleet: [] }).ok).toBe(false);
    expect(G.validateLoadout({ color: '#ffffff', hull: 'boat', formation: 'random' }).ok).toBe(false);
    expect(G.validateLoadout({ color: '#ffffff', hull: 'ivory', formation: 'diagonal' }).ok).toBe(false);
  });
});
