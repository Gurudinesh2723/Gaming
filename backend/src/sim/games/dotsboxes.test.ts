import { describe, expect, it } from 'vitest';
import { GAMES } from './index';
import { DotsGrid, DotsMatch, dotsDecide } from './dotsboxes';
import { dotsFrameLength } from './dotsboxes/types';
import { houseLineup, play } from './test-helpers';
import { mulberry32 } from '../rng';
import type { Participant } from './types';

const G = GAMES.dotsboxes;
function lineup(n: number, presets: string[] = [], ext: number[] = []): Participant[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`, name: `P${i}`, ownerName: 'o', team: i, kind: ext.includes(i) ? 'external' : 'builtin',
    loadout: G.defaultLoadout(), strategy: G.defaultStrategy(presets[i] ?? 'cautious'),
  }));
}
/** all-external match where tests draw lines by id */
function rig(n = 2, pre: string[] = []) {
  const m = new DotsMatch({ seed: 4, modeId: n === 2 ? '1v1' : `ffa${n}`, participants: lineup(n, [], [...Array(n).keys()]) });
  const a = m as any;
  for (const id of pre) a.g.draw(a.g.parseLine(id), 9 as never);
  for (const id of pre) a.g.lines[a.g.parseLine(id)] = 0;
  m.advance();
  const go = (id: string) => { const s = a.actor; const r = m.submit(s, { line: id }); if (!r.ok) throw new Error(r.error); m.closeWindow(); if (!m.done) m.advance(); };
  return { m, a, go };
}

describe('dots and boxes grid', () => {
  it('has the right geometry and line ids round trip', () => {
    const g = new DotsGrid(5, 5);
    expect([g.L, g.B]).toEqual([60, 25]);
    const g6 = new DotsGrid(6, 6);
    expect([g6.L, g6.B]).toEqual([84, 36]);
    for (let i = 0; i < g.L; i++) expect(g.parseLine(g.lineId(i))).toBe(i);
    expect(g.parseLine('h-6-0')).toBe(-1);
    expect(g.parseLine('v-0-6')).toBe(-1);
    expect(g.parseLine('x-1-1')).toBe(-1);
    // box (1, 2) sides
    const b = 1 * 5 + 2;
    expect([0, 1, 2, 3].map((k) => g.lineId(g.boxLines[b * 4 + k]))).toEqual(['h-1-2', 'h-2-2', 'v-1-2', 'v-1-3']);
    expect(dotsFrameLength(2, 5, 5)).toBe(2 * 4 + 6 + 60 + 25);
  });
});

describe('dots and boxes rules', () => {
  it('completing a box scores and gives another turn; a plain line passes the turn', () => {
    const { m, a, go } = rig(2, ['h-0-0', 'h-1-0', 'v-0-0']);
    expect(a.actor).toBe(0);
    go('v-0-1'); // completes box (0,0)
    expect(a.score).toEqual([1, 0]);
    expect(a.actor).toBe(0);
    expect(m.drainEvents().some((e) => e.type === 'box' && e.player === 0 && e.r === 0 && e.c === 0)).toBe(true);
    go('h-5-4');
    expect(a.actor).toBe(1);
  });
  it('one line can close two boxes (double box)', () => {
    const { a, go, m } = rig(2, ['h-0-0', 'h-1-0', 'v-0-0', 'h-0-1', 'h-1-1', 'v-0-2']);
    go('v-0-1');
    expect(a.score).toEqual([2, 0]);
    expect(m.drainEvents().some((e) => e.type === 'double')).toBe(true);
  });
  it('validates actions strictly', () => {
    const { m, a } = rig(2, ['h-0-0']);
    expect(m.submit(1, { line: 'h-0-1' })).toMatchObject({ ok: false, error: expect.stringContaining('not your turn') });
    expect(m.submit(0, { line: 'h-0-0' })).toMatchObject({ ok: false, error: expect.stringContaining('already drawn') });
    expect(m.submit(0, { line: 'h-9-0' })).toMatchObject({ ok: false, error: expect.stringContaining('not a line') });
    expect(m.submit(0, { line: 'h-0-1', x: 1 })).toMatchObject({ ok: false, error: expect.stringContaining('unknown field') });
    expect(m.submit(0, { line: 3 })).toMatchObject({ ok: false });
    expect(m.submit(0, 'v-2-5')).toEqual({ ok: true });
    expect(m.submit(0, { line: 'V-2-5' })).toEqual({ ok: true });
    const legal = m.legalActions(0);
    expect(legal.count).toBe(59);
    expect(m.legalActions(1).your_turn).toBe(false);
    const obs = m.observe(0) as any;
    expect(obs.open_lines.length).toBe(59);
    expect(obs.boxes.length).toBe(5);
    expect(obs.box_sides[0][0]).toBe(1);
    expect(a.g.L).toBe(60);
  });
  it('observation lists safe lines and box completing lines', () => {
    const { m } = rig(2, ['h-0-0', 'h-1-0', 'v-0-0']);
    const obs = m.observe(0) as any;
    expect(obs.completes_box).toEqual(['v-0-1']);
    expect(obs.safe_lines).toContain('h-0-2');
    expect(obs.safe_lines).toContain('h-0-1');
    expect(obs.safe_lines).not.toContain('v-0-1');
  });
});

describe('dots and boxes strategies', () => {
  it('every preset takes a free box and avoids handing out boxes while safe lines exist', () => {
    for (const p of ['greedy', 'cautious', 'chainmaster', 'parity'] as const) {
      const g = new DotsGrid(5, 5);
      for (const id of ['h-0-0', 'h-1-0', 'v-0-0']) g.draw(g.parseLine(id), 1);
      expect(g.lineId(dotsDecide(p, g, mulberry32(1), 2))).toBe('v-0-1');
      const h = new DotsGrid(5, 5);
      for (const id of ['h-0-0', 'h-1-0']) h.draw(h.parseLine(id), 1);
      for (let s = 0; s < 10; s++) {
        const l = dotsDecide(p, h, mulberry32(s), 2);
        expect(h.isSafe(l)).toBe(true);
      }
    }
  });
  it('chain master double deals at the end of a long chain; cautious takes everything', () => {
    // 2 x 5 board: every horizontal line drawn, so both rows are 5 box chains and no safe line is left
    const g = new DotsGrid(2, 5);
    for (let r = 0; r <= 2; r++) for (let c = 0; c < 5; c++) g.draw(g.parseLine(`h-${r}-${c}`), 1);
    expect(g.safe()).toEqual([]);
    g.draw(g.parseLine('v-0-0'), 1); // the opponent opens the top chain at its left end
    const run = (preset: 'chainmaster' | 'cautious') => {
      const h = g.clone();
      const seq: string[] = [];
      for (let k = 0; k < 8; k++) {
        const l = dotsDecide(preset, h, mulberry32(k), 2);
        seq.push(h.lineId(l));
        if (!h.draw(l, 0).length) break;
      }
      return seq;
    };
    expect(run('chainmaster')).toEqual(['v-0-1', 'v-0-2', 'v-0-3', 'v-0-5']);
    expect(run('cautious').slice(0, 5)).toEqual(['v-0-1', 'v-0-2', 'v-0-3', 'v-0-4', 'v-0-5']);
  });
  it('stronger presets beat greedy over a series', () => {
    let wins = 0;
    for (let s = 1; s <= 16; s++) {
      const ps = s % 2 ? lineup(2, ['chainmaster', 'greedy']) : lineup(2, ['greedy', 'chainmaster']);
      const r = play(G.createMatch({ seed: s, modeId: '1v1', participants: ps }));
      if (r.result.placements[s % 2 ? 0 : 1] === 1) wins++;
    }
    expect(wins).toBeGreaterThanOrEqual(11);
  });
  it('strategies play differently', () => {
    const sums = new Set<string>();
    for (const p of ['greedy', 'cautious', 'chainmaster', 'parity']) sums.add(play(G.createMatch({ seed: 9, modeId: '1v1', participants: lineup(2, [p, 'cautious']) })).result.checksum);
    expect(sums.size).toBeGreaterThanOrEqual(3);
  });
});

describe('dots and boxes matches', () => {
  it('all modes complete: every line drawn, scores add up, finite frames, deterministic', () => {
    for (const mode of G.modes) for (let s = 1; s <= 6; s++) {
      const ps = houseLineup(G, mode.id, s);
      const a = play(G.createMatch({ seed: s, modeId: mode.id, participants: ps }));
      const b = play(G.createMatch({ seed: s, modeId: mode.id, participants: ps }));
      expect(a.result.checksum).toBe(b.result.checksum);
      const boxes = mode.id === '1v1' ? 25 : 36, lines = mode.id === '1v1' ? 60 : 84;
      expect(a.result.teamScores.reduce((x, y) => x + y, 0)).toBe(boxes);
      expect(a.events.filter((e) => e.type === 'line').length).toBe(lines);
      expect(a.windows.length).toBe(lines);
      expect(a.frames.every((f) => f.length === dotsFrameLength(ps.length, mode.id === '1v1' ? 5 : 6, mode.id === '1v1' ? 5 : 6) && f.every((x) => Number.isFinite(x)))).toBe(true);
      const best = Math.max(...a.result.teamScores);
      if (a.result.teamScores.filter((x) => x === best).length === 1) expect(a.result.winnerTeam).toBe(a.result.teamScores.indexOf(best));
      else expect(a.result.winnerTeam).toBeNull();
      if (mode.id === '1v1') expect(a.result.winnerTeam).not.toBeNull();
      expect(a.result.placements.length).toBe(ps.length);
    }
  });
  it('timeouts fall back to the builtin strategy', () => {
    const r = play(G.createMatch({ seed: 5, modeId: '1v1', participants: lineup(2, [], [0, 1]) }));
    expect(r.windows.length).toBe(60);
    expect(r.windows.every((w) => w.fallback.length === 1)).toBe(true);
    const same = play(G.createMatch({ seed: 5, modeId: '1v1', participants: lineup(2) }));
    expect(same.result.checksum).toBe(r.result.checksum);
  });
  it('only the acting slot has a window in free for all', () => {
    const m = G.createMatch({ seed: 3, modeId: 'ffa4', participants: lineup(4, [], [0, 1, 2, 3]) }) as DotsMatch;
    m.advance();
    expect(m.actingSlots()).toEqual([0]);
    expect(m.submit(2, { line: 'h-0-0' }).ok).toBe(false);
    expect((m.observe(2) as any).your_turn).toBe(false);
  });
});
