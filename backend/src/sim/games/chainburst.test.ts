import { describe, expect, it } from 'vitest';
import { GAMES } from './index';
import {
  CB_PALETTE, CHAINBURST_FRAME_STRIDE, CHAINBURST_GLOBAL_FIELDS, CHAINBURST_GRID, CHAINBURST_WAVE_CAP, ChainburstBoard, ChainburstMatch,
  chainburstCascade, chainburstColorDistance, chainburstColors, chainburstGridFor,
} from './chainburst';
import { houseLineup, play } from './test-helpers';
import type { Participant } from './types';

const G = GAMES.chainburst;
const PRESETS = ['fortress', 'hunter', 'lookahead', 'sentinel', 'balanced'];
function lineup(n: number, presets: string[] = [], ext: number[] = []): Participant[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`, name: `P${i}`, ownerName: 'o', team: i, kind: ext.includes(i) ? 'external' : 'builtin',
    loadout: G.defaultLoadout(), strategy: G.defaultStrategy(presets[i] ?? PRESETS[i % PRESETS.length]),
  }));
}
const houseN = (n: number, seed: number) => Array.from({ length: n }, (_, t) => G.houseParticipants('open', t, seed * 7 + t)[0]);
/** a match with a hand made board; slot 0 acts */
function rig(n: number, cells: [number, number, number, number][], opts: { moves?: number; round?: number } = {}) {
  const m = new ChainburstMatch({ seed: 1, modeId: 'open', participants: lineup(n, [], [...Array(n).keys()]) });
  const a = m as any;
  const b: ChainburstBoard = a.board;
  b.owner.fill(-1); b.orbs.fill(0); b.orbsOf.fill(0);
  for (const [r, c, o, k] of cells) b.place(o, r * b.cols + c, k);
  a.moves = opts.moves ?? n; a.round = opts.round ?? 2; a.actor = 0;
  m.advance();
  return { m, a, b };
}
const act = (m: ChainburstMatch, slot: number, cell: [number, number]) => { const r = m.submit(slot, { cell }); if (!r.ok) throw new Error(r.error); m.closeWindow(); if (!m.done) m.advance(); };

describe('chainburst grid table', () => {
  it('scales the grid from small to big with the player count', () => {
    expect([2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => { const g = chainburstGridFor(n); return `${g.rows}x${g.cols}`; }))
      .toEqual(['6x9', '8x10', '8x10', '10x12', '10x12', '12x14', '12x14', '12x16', '12x16']);
    let prev = 0;
    for (let n = 2; n <= 10; n++) {
      const g = CHAINBURST_GRID[n];
      expect(g.rows * g.cols).toBeGreaterThanOrEqual(prev);
      prev = g.rows * g.cols;
      expect(g.overchargeFrom).toBeLessThan(g.roundCap);
    }
    expect(G.rulesMarkdown).toContain('| 10 | 12 × 16 | 192 |');
  });
  it('critical mass is 2 / 3 / 4 for corner / edge / inner', () => {
    const b = new ChainburstBoard(6, 9, 2);
    expect(b.crit[0]).toBe(2); expect(b.crit[8]).toBe(2); expect(b.crit[53]).toBe(2);
    expect(b.crit[4]).toBe(3); expect(b.crit[9]).toBe(3);
    expect(b.crit[10]).toBe(4);
  });
});

describe('chainburst cascades', () => {
  it('a corner bursts at 2 and converts the neighbours (with their orbs)', () => {
    const { m, b } = rig(2, [[0, 0, 0, 1], [0, 1, 1, 2], [1, 0, 1, 1], [5, 8, 1, 1]]);
    act(m, 0, [0, 0]);
    // corner burst: (0,1) had 2 → 3 = edge critical → bursts too
    expect(b.owner[0 * 9 + 1] === 0 || b.orbs[1] === 0).toBe(true);
    expect(b.owner[9]).toBe(0);
    const ev = m.drainEvents();
    const chain = ev.find((e) => e.type === 'chain')!;
    expect(chain.waves).toBeGreaterThanOrEqual(2);
    expect(chain.captured).toBeGreaterThanOrEqual(2);
    expect(ev.filter((e) => e.type === 'wave').length).toBe(chain.waves);
    // orb conservation: 1 + 2 + 1 + 1 + placed 1
    expect(b.orbsOf[0] + b.orbsOf[1]).toBe(6);
  });
  it('stops as soon as a single colour remains and eliminates', () => {
    const { m, a } = rig(2, [[0, 0, 0, 1], [0, 1, 1, 1]]);
    act(m, 0, [0, 0]);
    expect(m.done).toBe(true);
    expect(a.alive).toEqual([true, false]);
    const r = m.finish();
    expect(r.result.winnerTeam).toBe(0);
    expect(r.result.reason).toBe('last_colour_standing');
    expect(r.result.placements).toEqual([1, 2]);
  });
  it('terminates even when the board is over capacity (wave cap)', () => {
    const b = new ChainburstBoard(6, 9, 2);
    for (let i = 0; i < b.size - 1; i++) b.place(0, i, b.crit[i] - 1);
    b.place(1, 53, 1); // an opponent cell; stopWhenAlone is off so the over capacity board can only stop at the cap
    b.place(0, 0, 1);
    const res = chainburstCascade(b, 0, 0, false, CHAINBURST_WAVE_CAP);
    expect(res.waves).toBeLessThanOrEqual(CHAINBURST_WAVE_CAP);
    for (let i = 0; i < b.size; i++) expect(b.orbs[i]).toBeLessThan(b.crit[i]);
  });
  it('long cascades are compressed into a bounded number of animation ticks', () => {
    const cells: [number, number, number, number][] = [];
    for (let r = 0; r < 6; r++) for (let c = 0; c < 9; c++) {
      const crit = (r === 0 || r === 5 ? 1 : 0) + (c === 0 || c === 8 ? 1 : 0);
      if (r === 5 && c === 8) cells.push([r, c, 1, 1]); else cells.push([r, c, 0, 3 - crit]);
    }
    const { m } = rig(2, cells);
    act(m, 0, [0, 0]);
    const ev = m.drainEvents();
    const chain = ev.find((e) => e.type === 'chain')!;
    expect(chain.waves).toBeGreaterThan(8);
    const ticks = new Set(ev.filter((e) => e.type === 'wave').map((e) => e.t)).size;
    expect(ticks).toBeLessThanOrEqual(24);
  });
});

describe('chainburst matches', () => {
  it('is deterministic', () => {
    const a = play(G.createMatch({ seed: 42, modeId: 'ffa4', participants: houseLineup(G, 'ffa4', 42) }));
    const b = play(G.createMatch({ seed: 42, modeId: 'ffa4', participants: houseLineup(G, 'ffa4', 42) }));
    expect(a.result.checksum).toBe(b.result.checksum);
    expect(a.frames).toEqual(b.frames);
    const c = play(G.createMatch({ seed: 43, modeId: 'ffa4', participants: houseLineup(G, 'ffa4', 42) }));
    expect(c.result.checksum).not.toBe(a.result.checksum);
  });
  it('every player count 2..10 completes with finite frames, a sane result and a bounded duration', () => {
    for (let n = 2; n <= 10; n++) for (const seed of [1, 2]) {
      const ps = houseN(n, seed);
      const r = play(G.createMatch({ seed, modeId: n === 2 ? '1v1' : 'open', participants: ps }));
      const g = chainburstGridFor(n);
      const len = n * CHAINBURST_FRAME_STRIDE + CHAINBURST_GLOBAL_FIELDS + g.rows * g.cols;
      expect(r.frames.length).toBeGreaterThan(30);
      expect(r.frames.every((f) => f.length === len && f.every((v) => Number.isFinite(v)))).toBe(true);
      expect(r.result.placements.length).toBe(n);
      expect(r.result.placements.every((p) => p >= 1 && p <= n)).toBe(true);
      if (r.result.winnerTeam !== null) expect(r.result.placements.filter((p) => p === 1).length).toBe(1);
      expect(r.result.duration).toBeLessThan(420);
      for (const s of r.result.stats) for (const v of Object.values(s)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
      expect(new Set((r as any).colors).size).toBe(n);
      expect(JSON.parse(JSON.stringify(r)).result.checksum).toBe(r.result.checksum);
    }
  });
  it('every mode runs with house lineups', () => {
    for (const mode of G.modes) {
      const ps = houseLineup(G, mode.id, 3);
      expect(ps.length).toBe(mode.teams * mode.perTeam);
      const r = play(G.createMatch({ seed: 5, modeId: mode.id, participants: ps }));
      expect(r.result.placements.length).toBe(ps.length);
    }
  });
  it('placements follow elimination order (later is better; same move shares a place)', () => {
    for (const seed of [1, 2, 3, 4]) {
      const r = play(G.createMatch({ seed, modeId: 'ffa6', participants: houseN(6, seed) }));
      const elim = r.events.filter((e) => e.type === 'eliminated');
      for (const e of elim) expect(r.result.placements[e.player as number]).toBe(e.place);
      for (let i = 1; i < elim.length; i++) expect(elim[i].place as number).toBeLessThanOrEqual(elim[i - 1].place as number);
      const survivors = r.result.placements.filter((_, s) => !elim.some((e) => e.player === s));
      for (const p of survivors) expect(p).toBeLessThanOrEqual(6 - elim.length);
    }
  });
  it('strategies genuinely differ', () => {
    const sums = new Set<string>();
    const firstMoves = new Set<string>();
    for (const p of PRESETS) {
      const r = play(G.createMatch({ seed: 9, modeId: '1v1', participants: lineup(2, [p, 'balanced']) }));
      sums.add(r.result.checksum);
      firstMoves.add(JSON.stringify(r.windows.filter((w) => 0 in w.actions).slice(0, 6).map((w) => w.actions[0])));
    }
    expect(sums.size).toBeGreaterThanOrEqual(4);
    expect(firstMoves.size).toBeGreaterThanOrEqual(4);
  });
  it('missed turns fall back to the builtin strategy (identical to an all builtin run)', () => {
    const parts = houseN(4, 8);
    const ext = parts.map((p, i) => (i === 0 ? { ...p, kind: 'external' as const } : p));
    const a = play(G.createMatch({ seed: 4242, modeId: 'ffa4', participants: ext }));
    const b = play(G.createMatch({ seed: 4242, modeId: 'ffa4', participants: parts }));
    expect(a.result.checksum).toBe(b.result.checksum);
    const mine = a.windows.filter((w) => 0 in w.actions);
    expect(mine.every((w) => w.fallback.includes(0))).toBe(true);
    expect(a.result.stats[0].fallbackWindows).toBe(mine.length);
    const c = play(G.createMatch({ seed: 4242, modeId: 'ffa4', participants: ext }), (s, _w, m) => m.legalActions(s).example ?? undefined, [0]);
    expect(c.windows.filter((w) => 0 in w.actions).every((w) => !w.fallback.includes(0))).toBe(true);
    expect(c.result.checksum).not.toBe(a.result.checksum);
  });
  it('validates actions strictly and only the acting slot may play', () => {
    const { m } = rig(3, [[0, 0, 1, 1], [2, 2, 0, 1]], { moves: 0, round: 1 });
    expect(m.actingSlots()).toEqual([0]);
    expect(m.submit(1, { cell: [3, 3] })).toMatchObject({ ok: false, error: expect.stringContaining('not your turn') });
    expect(m.submit(0, { cell: [0, 0] })).toMatchObject({ ok: false, error: expect.stringContaining('belongs to') });
    for (const bad of [null, 42, 'x', {}, { cell: [1] }, { cell: [99, 0] }, { cell: [-1, 2] }, { cell: [1.5, 2] }, { cell: 9999 }, { cell: [1, 1], extra: 1 }, { row: 1 }]) {
      const r = m.submit(0, bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(8);
    }
    expect(m.submit(0, { cell: [2, 2] })).toEqual({ ok: true });
    expect(m.submit(0, { cell: 3 })).toEqual({ ok: true });
    expect(m.submit(0, { row: 4, col: 5 })).toEqual({ ok: true });
    const legal = m.legalActions(0);
    expect(legal.your_turn).toBe(true);
    expect((legal.cells as number[][]).some(([r, c]) => r === 0 && c === 0)).toBe(false);
    expect(m.legalActions(1)).toMatchObject({ your_turn: false });
    const obs = m.observe(1);
    expect(obs.your_turn).toBe(false);
    expect((obs.grid as number[][][])[0][0]).toEqual([1, 1]);
    expect((obs.critical_mass as number[][])[0][0]).toBe(2);
    expect(JSON.parse(JSON.stringify(obs))).toEqual(obs);
  });
  it('nobody is eliminated before everyone has had a first turn; overcharge adds 2 orbs', () => {
    const m = G.createMatch({ seed: 2, modeId: 'ffa4', participants: houseN(4, 2) }) as ChainburstMatch;
    for (let k = 0; k < 4; k++) { m.advance(); m.closeWindow(); }
    expect(m.drainEvents().some((e) => e.type === 'eliminated')).toBe(false);
    const { m: m2, b } = rig(2, [[2, 2, 0, 1], [4, 4, 1, 1]], { round: CHAINBURST_GRID[2].overchargeFrom });
    act(m2, 0, [1, 1]);
    expect(b.orbs[1 * 9 + 1]).toBe(2);
  });
  it('round cap ends the match and ranks survivors by orbs', () => {
    const { m, a } = rig(3, [[2, 2, 0, 3], [3, 3, 0, 3], [4, 4, 1, 1], [0, 8, 2, 1]], { round: CHAINBURST_GRID[3].roundCap });
    a.actor = 2; // last player of the round acts → round wraps at the cap
    (m as any).win = null; m.advance();
    act(m, 2, [5, 5]);
    expect(m.done).toBe(true);
    const r = m.finish();
    expect(r.result.reason).toBe('round_cap');
    expect(r.result.winnerTeam).toBe(0);
    expect(r.result.placements).toEqual([1, 3, 2]);
  });
  it('guarantees distinct readable colours', () => {
    const same = chainburstColors(Array(10).fill('#2478FF'));
    expect(new Set(same).size).toBe(10);
    for (let i = 0; i < 10; i++) for (let j = i + 1; j < 10; j++) expect(chainburstColorDistance(same[i], same[j])).toBeGreaterThanOrEqual(30);
    expect(chainburstColors(['#000000', '#2478FF'])[0]).not.toBe('#000000');
    expect(chainburstColors(['#123456'.replace('123456', 'FF00AA'), '#00FF00'])).toEqual(['#FF00AA', '#00FF00']);
    expect(CB_PALETTE.length).toBe(10);
    const [, b] = chainburstColors(['#3FB6A8', '#3FE0FF']); // teal vs cyan: too close, the second one moves
    expect(b).not.toBe('#3FE0FF');
  });
  it('highlights a mega chain and emits frames for each wave', () => {
    let found = false;
    for (let seed = 1; seed <= 6 && !found; seed++) {
      const r = play(G.createMatch({ seed, modeId: 'ffa4', participants: houseN(4, seed) }));
      found = r.highlights.some((h) => h.label.startsWith('Mega chain'));
    }
    expect(found).toBe(true);
  });
  it('drained frames equal the replay frames', () => {
    const m = G.createMatch({ seed: 31, modeId: 'ffa6', participants: houseN(6, 31) });
    const got: number[][] = [];
    while (!m.done) { m.advance(); got.push(...m.drainFrames()); if (m.window) m.closeWindow(); }
    const r = m.finish();
    got.push(...m.drainFrames());
    expect(got).toEqual(r.frames);
  });
});
