import { describe, expect, it, vi } from 'vitest';
vi.setConfig({ testTimeout: 180_000 });
import { ESCAPEPROTOCOL as g, epLayout, epLayoutFor, epStagePlan, epSolvable, parseEscapePlan, epSolveClues, EP_FRAME_STRIDE, EP_GLOBAL_FIELDS, EpGlobal, EpTile, epBfs, epIdx } from './escapeprotocol';
import type { GameMatch, GameReplay, Participant } from './types';

const lineup = (n: number, seed: number): Participant[] => Array.from({ length: n }, (_, i) => g.houseParticipants('ffa16', i, seed)[0]);
const play = (m: GameMatch): GameReplay => { let k = 0; while (!m.done && k++ < 50000) { m.advance(); if (m.window) m.closeWindow(); } return m.finish(); };
const run = (n: number, seed: number) => play(g.createMatch({ seed, modeId: n === 8 ? 'ffa8' : 'ffa16', participants: lineup(n, seed) }));

describe('escapeprotocol: definition and layouts', () => {
  it('exposes modes, presets, venues and dash free rules', () => {
    expect(g.id).toBe('escapeprotocol');
    expect(g.modes.map((m) => m.id)).toEqual(['ffa8', 'ffa16', 'open']);
    expect(g.realtimeWindows).toBe(true);
    expect(g.rulesMarkdown).toMatch(/## Observation/); expect(g.rulesMarkdown).toMatch(/## Action/);
    expect(g.rulesMarkdown).not.toMatch(/[–—]|\S - /);
    expect(g.validateLoadout(g.defaultLoadout()).ok).toBe(true);
  });
  it('stage plan cuts 16 > 12 > 8 > 4 > 1 and 8 > 6 > 4 > 2 > 1', () => {
    expect(epStagePlan(16).map((p) => p.keep)).toEqual([12, 8, 4, 1]);
    expect(epStagePlan(8).map((p) => p.keep)).toEqual([6, 4, 2, 1]);
    expect(epStagePlan(16).map((p) => p.type)).toEqual(['lockdown', 'maze', 'override', 'final']);
  });
  it('every stage layout is solvable from every gate for 30 seeds, deterministic, and moving walls never block the only way out', () => {
    for (let seed = 1; seed <= 30; seed++) for (let round = 0; round < 4; round++) {
      const L = epLayout(seed * 97, round);
      expect(epSolvable(L)).toBe(true);
      expect(JSON.stringify(epLayout(seed * 97, round))).toBe(JSON.stringify(L));
      // all moving walls closed: an exit is still reachable from every gate (doors and gates treated open)
      for (const s of L.starts) {
        const d = epBfs(L.n, s, (c, r) => { const t = L.tiles[epIdx(L.n, c, r)]; return t !== EpTile.Wall && t !== EpTile.Mover; });
        expect(L.exits.some((e) => d[epIdx(L.n, e[0], e[1])] > 0)).toBe(true);
      }
    }
  });
  it('several entry gates and more than one way out on every stage, with balanced best routes', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const [lock, maze, over, fin] = [0, 1, 2, 3].map((r) => epLayout(seed * 31 + 7, r));
      for (const L of [lock, maze, over, fin]) {
        expect(L.version).toBe(2);
        expect(L.starts.length).toBeGreaterThanOrEqual(2);
        expect(new Set(L.starts.map((s) => s.join(','))).size).toBe(L.starts.length);
        expect(L.routeLen).toHaveLength(L.starts.length);
        const lo = Math.min(...L.routeLen), hi = Math.max(...L.routeLen);
        expect(hi - lo).toBeLessThanOrEqual(Math.max(3, Math.round(lo * 0.12)));
      }
      expect(lock.starts.length).toBeGreaterThanOrEqual(3);
      expect(lock.doors).toHaveLength(4);
      expect(lock.objs.filter((o) => o.kind === 'switch').map((o) => o.door).sort()).toEqual([0, 1, 2, 3]);
      expect(lock.exits).toHaveLength(2);
      expect(maze.exits).toHaveLength(2);
      expect(maze.starts.length).toBeGreaterThanOrEqual(3);
      expect(over.exits).toHaveLength(2);
      for (const s of ['AZURE', 'EMBER', 'JADE']) expect(over.objs.filter((o) => o.kind === 'terminal' && o.sym === s)).toHaveLength(2);
      expect(over.objs.filter((o) => o.kind === 'plate')).toHaveLength(2);
      expect(fin.objs.filter((o) => o.kind === 'cell')).toHaveLength(4);
      expect(fin.objs.filter((o) => o.kind === 'terminal')).toHaveLength(2);
    }
  });
  it('lockdown: the keycard sits behind the blast doors from every gate; override clues solve to the sequence', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const L = epLayout(seed, 0);
      const kc = L.objs.find((o) => o.kind === 'keycard')!;
      for (const s of L.starts) {
        const d = epBfs(L.n, s, (c, r) => { const t = L.tiles[epIdx(L.n, c, r)]; return t !== EpTile.Wall && t !== EpTile.Door; });
        expect(d[epIdx(L.n, kc.c, kc.r)]).toBe(-1);
      }
      const O = epLayout(seed, 2);
      expect(epSolveClues(O.clues, [])).toEqual(O.sequence);
    }
  });
  it('legacy replays (layout version 1) rebuild the old single entry facility', () => {
    const L = epLayoutFor(5, 0, 1);
    expect(L.version).toBe(1);
    expect(L.starts).toHaveLength(1);
    expect(L.exits).toHaveLength(1);
    expect(epLayoutFor(5, 0, 2)).toEqual(epLayout(5, 0));
  });
});

describe('escapeprotocol: full matches', () => {
  it('16 operatives play four stages to exactly one champion, deterministic per seed', () => {
    const r = run(16, 21), r2 = run(16, 21), r3 = run(16, 22);
    expect(r.result.checksum).toBe(r2.result.checksum);
    expect(r.result.checksum).not.toBe(r3.result.checksum);
    expect([...r.result.placements].sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    const ends = r.events.filter((e) => e.type === 'round_end');
    expect(ends.map((e) => (e.survivors as number[]).length)).toEqual([12, 8, 4, 1]);
    expect(r.events.filter((e) => e.type === 'winner')).toHaveLength(1);
    expect(r.events.filter((e) => e.type === 'escape').length).toBeGreaterThan(8);
    for (const f of r.frames) { expect(f.length).toBe(16 * EP_FRAME_STRIDE + EP_GLOBAL_FIELDS); expect(f.every(Number.isFinite)).toBe(true); }
    expect(r.frames.at(-1)![16 * EP_FRAME_STRIDE + EpGlobal.Round]).toBe(3);
  });
  it('the field is dealt across the gates and fans out over different doors, exits and nodes', () => {
    const r = run(16, 21);
    const rounds = r.events.filter((e) => e.type === 'round');
    expect((r as unknown as { layoutVersion: number }).layoutVersion).toBe(2);
    for (const e of rounds) {
      const gates = (e.gates as number[]).filter((g) => g >= 0);
      expect(gates).toHaveLength(Number(e.entrants));
      const per = Array.from({ length: Number(e.entries) }, (_, k) => gates.filter((g) => g === k).length);
      expect(Math.max(...per) - Math.min(...per)).toBeLessThanOrEqual(1);
    }
    // lockdown: more than one blast door gets opened by the field
    const lockEnd = r.events.find((e) => e.type === 'round_end' && e.round === 0)!.t;
    const doors = new Set(r.events.filter((e) => e.type === 'door' && e.kind === 'blast' && e.t <= lockEnd).map((e) => e.door));
    expect(doors.size).toBeGreaterThanOrEqual(2);
    // across the match operatives escape through more than one exit
    const exits = new Set(r.events.filter((e) => e.type === 'escape').map((e) => `${e.round}:${e.exit}`));
    expect(exits.size).toBeGreaterThan(r.events.filter((e) => e.type === 'round_end').length);
  });
  it('8 operatives advance 6, 4, 2, 1', () => {
    const r = run(8, 5);
    expect(r.events.filter((e) => e.type === 'round_end').map((e) => (e.survivors as number[]).length)).toEqual([6, 4, 2, 1]);
  });
});

describe('escapeprotocol: actions and observation', () => {
  it('validates plans strictly with reasons', () => {
    const p = (x: unknown) => { const r = parseEscapePlan(x); return r.ok ? '' : r.error; };
    expect(p({ goto: [1, 2], interact: false })).toBe('');
    expect(p({ interact: true })).toBe('');
    expect(p({})).toMatch(/at least one/);
    expect(p({ goto: [1] })).toMatch(/goto/);
    expect(p({ move: [3, 0] })).toMatch(/move/);
    expect(p({ interact: 'yes' })).toMatch(/interact/);
    expect(p({ fly: true })).toMatch(/unknown field/);
  });
  it('an external plan drives the operative, and the map only shows what it has seen', () => {
    const parts = lineup(8, 3).map((p, i) => (i === 0 ? { ...p, kind: 'external' as const } : p));
    const m = g.createMatch({ seed: 3, modeId: 'ffa8', participants: parts });
    let guard = 0;
    while (m.time < 8.5 && guard++ < 1000) { m.advance(); if (m.window) m.closeWindow(); }
    const o0 = m.observe(0) as any;
    // blueprint: walls known everywhere, contents of unseen floor hidden
    expect(o0.known_map.join('')).toContain(',');
    expect(o0.known_map.join('')).not.toMatch(/\?/);
    // walk toward any open neighbour for a few ticks: the position changes
    const [c, r] = o0.you.cell;
    const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const dir = dirs.find(([dc, dr]) => o0.known_map[r + dr][c + dc] !== '#')!;
    for (let k = 0; k < 4; k++) { m.advance(); if (m.window) { m.submit(0, { move: dir }); m.closeWindow(); } }
    const o1 = m.observe(0) as any;
    expect(Math.hypot(o1.you.x - o0.you.x, o1.you.z - o0.you.z)).toBeGreaterThan(1.5);
    // other operatives are not visible (isolated instances): no rival positions in the observation
    expect(JSON.stringify(o1)).not.toMatch(/"enemies"/);
  });
});
