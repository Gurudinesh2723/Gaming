import { describe, expect, it } from 'vitest';
import { QUADDROP, QuadDropMatch, QdBoard, quadDropDecide, QD_BLOCKER, QD_EMPTY, QUADDROP_FRAME_STRIDE, QUADDROP_GLOBAL_FIELDS } from './quaddrop';
import { houseLineup, play } from './test-helpers';
import type { GameMatch, Participant } from './types';
import { mulberry32 } from '../rng';

const G = QUADDROP;
function lineup(n: number, presets: string[] = [], ext: number[] = [], teams?: number[]): Participant[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`, name: `P${i}`, ownerName: 'o', team: teams?.[i] ?? i, kind: ext.includes(i) ? 'external' : 'builtin',
    loadout: G.defaultLoadout(), strategy: G.defaultStrategy(presets[i] ?? 'center'),
  }));
}
/** a 1v1 match with an empty board (no blockers), slot 0 to move */
function rig(cells?: (string | null)[]) {
  const m = new QuadDropMatch({ seed: 1, modeId: '1v1', participants: lineup(2, [], [0, 1]) });
  const a = m as any;
  a.board.cells.fill(QD_EMPTY);
  if (cells) cells.forEach((row, r) => row && [...row].forEach((ch, c) => { a.board.cells[r * 7 + c] = ch === 'A' ? 0 : ch === 'B' ? 1 : ch === '#' ? QD_BLOCKER : QD_EMPTY; }));
  a.order = [0, 1]; a.seat = 0; a.threats = new Map();
  m.advance();
  return { m, a };
}
const act = (m: GameMatch, slot: number, action: unknown) => { const r = m.submit(slot, action); if (!r.ok) throw new Error(r.error); m.closeWindow(); m.advance(); };

describe('quaddrop matches', () => {
  it('is deterministic', () => {
    for (const mode of ['1v1', 'ffa4']) {
      const a = play(G.createMatch({ seed: 42, modeId: mode, participants: houseLineup(G, mode, 42) }));
      const b = play(G.createMatch({ seed: 42, modeId: mode, participants: houseLineup(G, mode, 42) }));
      expect(a.result.checksum).toBe(b.result.checksum);
      expect(a.frames.length).toBe(b.frames.length);
    }
  });
  it('all modes complete with finite frames and sane results', () => {
    for (const mode of G.modes) for (let s = 1; s <= 8; s++) {
      const ps = houseLineup(G, mode.id, s);
      expect(ps.length).toBe(mode.teams * mode.perTeam);
      const r = play(G.createMatch({ seed: s, modeId: mode.id, participants: ps }));
      expect(r.result.placements.length).toBe(ps.length);
      expect(r.frames.length).toBeGreaterThan(10);
      const cells = (r as any).board.cols * (r as any).board.rows;
      expect(r.frames.every((f) => f.length === ps.length * QUADDROP_FRAME_STRIDE + QUADDROP_GLOBAL_FIELDS + cells && f.every((x) => Number.isFinite(x)))).toBe(true);
      expect(r.events.some((e) => e.type === 'end')).toBe(true);
      if (r.result.winnerTeam !== null) expect(r.result.placements.filter((p, i) => p === 1 && ps[i].team === r.result.winnerTeam).length).toBeGreaterThan(0);
      if (mode.id === '2v2') expect((r as any).seats.map((x: number) => ps[x].team % 2)).toEqual((r as any).seats.map((_: number, k: number) => (ps[(r as any).seats[0]].team + k) % 2));
    }
  });
  it('usually ends with four in a row', () => {
    let lines = 0;
    for (let s = 1; s <= 10; s++) if (play(G.createMatch({ seed: s, modeId: '1v1', participants: houseLineup(G, '1v1', s) })).result.reason === 'four_in_a_row') lines++;
    expect(lines).toBeGreaterThanOrEqual(6);
  });
  it('strategies differ', () => {
    const sums = new Set<string>();
    for (const p of G.strategyPresets.map((x) => x.id)) sums.add(play(G.createMatch({ seed: 9, modeId: '1v1', participants: lineup(2, [p, 'center']) })).result.checksum);
    expect(sums.size).toBeGreaterThanOrEqual(3);
  });
  it('deep search beats centre control more often than not', () => {
    let w = 0, l = 0;
    for (let s = 1; s <= 12; s++) {
      const r = play(G.createMatch({ seed: s, modeId: '1v1', participants: lineup(2, ['minimax', 'center']) }));
      if (r.result.winnerTeam === 0) w++; else if (r.result.winnerTeam === 1) l++;
    }
    expect(w).toBeGreaterThan(l);
  });
  it('timeouts fall back to the builtin strategy; only the acting slot has a window', () => {
    const m = G.createMatch({ seed: 5, modeId: '1v1', participants: lineup(2, [], [0, 1]) }) as QuadDropMatch;
    m.advance();
    const acting = m.actingSlots();
    expect(acting.length).toBe(1);
    expect(m.submit(1 - acting[0], { type: 'drop', column: 3 }).ok).toBe(false);
    expect(m.legalActions(1 - acting[0]).your_turn).toBe(false);
    m.closeWindow();
    const r = play(m);
    expect(r.windows.length).toBeGreaterThan(5);
    expect(r.windows.every((w) => w.fallback.length === 1)).toBe(true);
  });
});

describe('quaddrop rules', () => {
  it('validates actions strictly', () => {
    const { m } = rig(['B......', 'B......', 'B......', 'B......', 'B......', 'B......']);
    expect(m.submit(0, { type: 'drop', column: 0 })).toMatchObject({ ok: false, error: expect.stringContaining('full') });
    expect(m.submit(0, { type: 'drop', column: 7 })).toMatchObject({ ok: false });
    expect(m.submit(0, { type: 'drop', column: 2.5 })).toMatchObject({ ok: false });
    expect(m.submit(0, { type: 'jump', column: 1 })).toMatchObject({ ok: false });
    expect(m.submit(0, { type: 'drop', column: 1, extra: 1 })).toMatchObject({ ok: false });
    expect(m.submit(0, { type: 'pop', column: 0 })).toMatchObject({ ok: false, error: expect.stringContaining('not yours') });
    expect(m.submit(0, { type: 'pop', column: 3 })).toMatchObject({ ok: false, error: expect.stringContaining('empty') });
    expect(m.submit(0, 'drop')).toMatchObject({ ok: false });
    expect(m.submit(0, { type: 'drop', column: 3 })).toEqual({ ok: true });
    expect(m.submit(0, { column: 4 })).toEqual({ ok: true });
    expect(m.submit(0, 5)).toEqual({ ok: true });
    expect(m.legalActions(0).drop_columns).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it('blocker shards cannot be popped', () => {
    const { m } = rig(['#A.....']);
    expect(m.submit(0, { type: 'pop', column: 0 })).toMatchObject({ ok: false, error: expect.stringContaining('blocker') });
    expect(m.submit(0, { type: 'pop', column: 1 })).toEqual({ ok: true });
  });
  it('four in a row wins (horizontal, vertical, diagonal)', () => {
    const h = rig(['AAA.BB.', 'BB.....']);
    act(h.m, 0, { type: 'drop', column: 3 });
    expect(h.m.done).toBe(true);
    const r = h.m.finish();
    expect(r.result).toMatchObject({ winnerTeam: 0, reason: 'four_in_a_row', placements: [1, 2] });
    expect((r.events.find((e) => e.type === 'win') as any).line).toEqual([[0, 0], [1, 0], [2, 0], [3, 0]]);
    const v = rig(['A.B....', 'A.B....', 'A.B....']);
    act(v.m, 0, { type: 'drop', column: 0 });
    expect(v.m.finish().result.winnerTeam).toBe(0);
    const d = rig(['ABBA...', '.ABB...', '..AB...', '.......']);
    act(d.m, 0, { type: 'drop', column: 3 });
    expect(d.m.finish().result.winnerTeam).toBe(0);
  });
  it('pop drops the column by one row; the mover wins when both sides complete a line', () => {
    // floor: B B B A ; row 1: A A A B ; row 2: col 3 A. Popping column 3 → floor B B B B and row 1 A A A A
    const { m, a } = rig(['BBBA...', 'AAAB...', '...A...']);
    act(m, 0, { type: 'pop', column: 3 });
    expect(a.board.cells[3]).toBe(1);
    expect(a.board.cells[7 + 3]).toBe(0);
    expect(a.board.cells[14 + 3]).toBe(QD_EMPTY);
    expect(a.pops[0]).toBe(2);
    expect(m.done).toBe(true);
    expect(m.finish().result).toMatchObject({ winnerTeam: 0, reason: 'four_in_a_row' });
  });
  it('a pop that only completes the opponent line gifts them the win', () => {
    const { m } = rig(['BBBA...', 'BBBA...', '...B...']);
    act(m, 0, { type: 'pop', column: 3 });
    expect(m.done).toBe(true);
    expect(m.finish().result).toMatchObject({ winnerTeam: 1, reason: 'gifted_line' });
  });
  it('builtins take a win and block the opponent', () => {
    const b = new QdBoard(7, 6, [0, 1]);
    [0, 1, 2].forEach((c) => (b.cells[c] = 0));
    [0, 1, 2].forEach((c) => (b.cells[7 + c] = 1));
    for (const p of ['center', 'aggressor', 'guardian', 'minimax'] as const) {
      expect(quadDropDecide(p, { board: b, slot: 0, order: [0, 1], seat: 0, pops: [3, 3] }, mulberry32(1))).toEqual({ type: 'drop', column: 3 });
    }
    const c = new QdBoard(7, 6, [0, 1]);
    c.cells[0] = 0; c.cells[6] = 0; [3, 4, 5].forEach((x) => (c.cells[x] = 1));
    for (const p of ['center', 'aggressor', 'guardian', 'minimax'] as const) {
      expect(quadDropDecide(p, { board: c, slot: 0, order: [0, 1], seat: 0, pops: [0, 0] }, mulberry32(2))).toEqual({ type: 'drop', column: 2 });
    }
  });
  it('observation shows the board, threats and never anything hidden', () => {
    const { m } = rig(['AAA....', 'BB.....']);
    const o = m.observe(1) as any;
    expect(o.board.rows_top_down.at(-1)).toBe('AAA....');
    expect(o.opponent_threats).toEqual([{ team: 0, columns: [3] }]);
    expect(o.your_turn).toBe(false);
    expect((m.observe(0) as any).winning_drops).toEqual([3]);
    expect(m.legalActions(0).example).toEqual({ type: 'drop', column: 3 });
  });
  it('validates loadouts', () => {
    expect(G.validateLoadout(G.defaultLoadout()).ok).toBe(true);
    expect(G.validateLoadout({ color: 'red', style: 'prism' }).ok).toBe(false);
    expect(G.validateLoadout({ color: '#ffffff', style: 'nope' }).ok).toBe(false);
    expect(G.validateLoadout({ color: '#ffffff', style: 'ring', x: 1 }).ok).toBe(false);
  });
});
