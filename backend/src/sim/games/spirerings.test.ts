/** Spire of Rings engine: rules, stages, concurrency, validation and a fairness sweep over many seeds. */
import { describe, expect, it } from 'vitest';
import { GAMES } from './index';
import { houseLineup, play } from './test-helpers';
import type { GameMatch, GameReplay, Participant } from './types';
import {
  SPIRE_PRESET_IDS, SR_FRAME_STRIDE, SR_GLOBAL_FIELDS, SpireGlobal, SpireTile, spireFrameLength,
  type SpireCard, type SpireKind,
} from './spirerings';
import { SPIRE_KIND_DEFS } from './spirerings/catalog';
import { parseSpireAction } from './spirerings/match';
import { alignedGate, climbRotations, cloneBoard, resolveAfter, resolveMove, spireLayout, spireStarts, type SpBoard, type SpireLayout, type TurnIO } from './spirerings/spire';

const g = GAMES.spirerings;
const SIZE: Record<string, number> = { '1v1': 2, ffa6: 6, cup12: 12, cup36: 36 };
const lineup = (mode: string, seed: number, presets?: (i: number) => string): Participant[] =>
  houseLineup(g, mode, seed).map((p, i) => (presets ? { ...p, strategy: { preset: presets(i) } } : p));
const run = (mode: string, seed: number, parts = lineup(mode, seed), venue?: string) => play(g.createMatch({ seed, modeId: mode, venue, participants: parts }));
const evs = (r: GameReplay, type: string) => r.events.filter((e) => e.type === type) as any[];

// ------------------------------------------------------------------ crafted boards for the tile rules
function mkLayout(rings: number, edit: (tiles: number[][]) => void, extra: Partial<SpireLayout> = {}): SpireLayout {
  const tiles = Array.from({ length: rings }, () => new Array(12).fill(SpireTile.Plain));
  const gates: number[][] = [[]];
  for (let r = 1; r < rings; r++) { gates.push([0, 6]); tiles[r][0] = SpireTile.Gate; tiles[r][6] = SpireTile.Gate; }
  const door = 9;
  tiles[rings - 1][door] = SpireTile.Door;
  edit(tiles);
  const feet = tiles.map((row) => row.map((t, k) => (t === SpireTile.Ladder ? k : -1)).filter((k) => k >= 0));
  return { kind: 'jungle', rings, roundCap: 16, tiles, feet, gates, door, deck: { rope: 1, shield: 1, key: 1 }, autorotate: false, wind: false, autoDir: new Array(rings).fill(1), ...extra };
}
function mkBoard(L: SpireLayout, pos: [number, number][], cards: SpireCard[][] = []): SpBoard {
  return {
    id: 0, L, off: new Array(L.rings).fill(0), lock: new Array(L.rings).fill(-1), spent: new Array(L.rings).fill(0), relicBack: new Array(L.rings * 12).fill(0),
    agents: pos.map(([ring, tile], i) => ({ slot: i, ring, tile, cards: (cards[i] ?? []).slice(), skip: false, summit: 0, noClimb: 0, skipped: 0 })),
    order: pos.map((_, i) => i), turnIdx: 0, round: 1, summits: 0, need: 1, done: false, endReason: null, actor: 0, die: 3, echo: false,
  };
}
function rec(card: SpireCard = 'rope') {
  const events: any[] = [];
  const io: TurnIO = { ev: (e) => events.push(e), mark() {}, draw: () => card, stat() {} };
  return { io, events, types: () => events.map((e) => e.type) };
}
const NO = { rotate: null, card: null } as const;

describe('spirerings: tiles, cards and the turn order', () => {
  it('moves exactly the roll in the chosen direction, both ways round the ring', () => {
    const b = mkBoard(mkLayout(4, () => {}), [[0, 10]]);
    const { io, events } = rec();
    expect(resolveMove(b, 0, 4, 1, false, false, io)).toBe(false);
    expect(b.agents[0].tile).toBe(2);
    expect(events[0]).toMatchObject({ type: 'move', path: [11, 0, 1, 2], from: 10, to: 2, dir: 1 });
    resolveMove(b, 0, 5, -1, false, false, rec().io);
    expect(b.agents[0].tile).toBe(9);
  });

  it('shove: landing on a rival pushes it one tile onward; the shoved agent triggers nothing', () => {
    const b = mkBoard(mkLayout(4, (t) => { t[0][6] = SpireTile.Pit; }), [[0, 2], [0, 5]]);
    const r = rec();
    resolveMove(b, 0, 3, 1, false, false, r.io);
    expect(b.agents[0].tile).toBe(5);
    expect(b.agents[1].tile).toBe(6);
    expect(b.agents[1].skip).toBe(false); // the pit under the shoved agent did not trigger
    expect(r.events.find((e) => e.type === 'shove')).toMatchObject({ victims: [1], to: [6] });
  });

  it('skull: drops one ring at the same absolute slot; on the base ring it costs the next turn', () => {
    const L = mkLayout(4, (t) => { t[1][4] = SpireTile.Skull; t[0][4] = SpireTile.Skull; t[0][2] = SpireTile.Snake; });
    const b = mkBoard(L, [[1, 1]]);
    b.off[1] = 3; b.off[0] = 5; // abs of (1,4) = 7 → base tile 2 (a snake that must NOT trigger)
    const r = rec();
    resolveMove(b, 0, 3, 1, false, false, r.io);
    expect([b.agents[0].ring, b.agents[0].tile]).toEqual([0, 2]);
    expect(r.types()).toEqual(['move', 'trap', 'drop']);
    const b0 = mkBoard(L, [[0, 1]]);
    resolveMove(b0, 0, 3, 1, false, false, rec().io);
    expect([b0.agents[0].ring, b0.agents[0].tile, b0.agents[0].skip]).toEqual([0, 4, true]);
  });

  it('snake: slides back 4 tiles against the move; the destination does not trigger', () => {
    const b = mkBoard(mkLayout(4, (t) => { t[0][8] = SpireTile.Snake; t[0][4] = SpireTile.Pit; }), [[0, 5]]);
    const r = rec();
    resolveMove(b, 0, 3, 1, false, false, r.io);
    expect(b.agents[0].tile).toBe(4);
    expect(b.agents[0].skip).toBe(false);
    expect(r.events.find((e) => e.type === 'snake')).toMatchObject({ from: 8, to: 4, path: [7, 6, 5, 4] });
  });

  it('pit: skip the next turn', () => {
    const b = mkBoard(mkLayout(4, (t) => { t[2][3] = SpireTile.Pit; }), [[2, 1]]);
    resolveMove(b, 0, 2, 1, false, false, rec().io);
    expect(b.agents[0].skip).toBe(true);
  });

  it('relic: gains a card, empties the tile for 3 rounds; a full hand wastes it', () => {
    const b = mkBoard(mkLayout(4, (t) => { t[1][5] = SpireTile.Relic; t[1][7] = SpireTile.Relic; }), [[1, 2], [1, 4]], [[], ['key', 'shield']]);
    b.round = 4;
    const r = rec('shield');
    resolveMove(b, 0, 3, 1, false, false, r.io);
    expect(b.agents[0].cards).toEqual(['shield']);
    expect((b.spent[1] >> 5) & 1).toBe(1);
    expect(b.relicBack[12 + 5]).toBe(7);
    // an empty relic gives nothing
    const b2 = cloneBoard(b); b2.agents[0].tile = 2;
    resolveMove(b2, 0, 3, 1, false, false, rec().io);
    expect(b2.agents[0].cards).toEqual(['shield']);
    const full = rec('rope');
    resolveMove(b, 1, 3, 1, false, false, full.io);
    expect(b.agents[1].cards).toEqual(['key', 'shield']);
    expect(full.events.find((e) => e.type === 'relic')).toMatchObject({ card: null });
  });

  it('shield blocks a skull, a snake, a pit and a hole (and is used up)', () => {
    for (const tile of [SpireTile.Skull, SpireTile.Snake, SpireTile.Pit]) {
      const b = mkBoard(mkLayout(4, (t) => { t[2][5] = tile; }), [[2, 2]], [['shield']]);
      const r = rec();
      resolveMove(b, 0, 3, 1, false, false, r.io);
      expect([b.agents[0].ring, b.agents[0].tile, b.agents[0].skip, b.agents[0].cards.length]).toEqual([2, 5, false, 0]);
      expect(r.types()).toContain('shield');
    }
  });

  it('lava crumbles under the first agent (safe) and drops the next one through the hole', () => {
    const b = mkBoard(mkLayout(6, (t) => { t[3][5] = SpireTile.Lava; }, { kind: 'volcanic' }), [[3, 2], [3, 1]], [[], []]);
    const r = rec();
    resolveMove(b, 0, 3, 1, false, false, r.io);
    expect([b.agents[0].ring, b.agents[0].tile]).toEqual([3, 5]);
    expect(r.types()).toContain('crumble');
    b.agents[0].tile = 11; // step away
    const r2 = rec();
    resolveMove(b, 1, 4, 1, false, false, r2.io);
    expect(b.agents[1].ring).toBe(2);
    expect(r2.types()).toEqual(['move', 'fall', 'drop']);
    const b3 = cloneBoard(b); b3.agents[1] = { ...b3.agents[1], ring: 3, tile: 1, cards: ['shield'] };
    resolveMove(b3, 1, 4, 1, false, false, rec().io);
    expect(b3.agents[1].ring).toBe(3);
  });

  it('ice slides one extra tile in the same direction', () => {
    const b = mkBoard(mkLayout(5, (t) => { t[1][5] = SpireTile.Ice; }, { kind: 'frozen' }), [[1, 2]]);
    const r = rec();
    resolveMove(b, 0, 3, 1, false, false, r.io);
    expect(b.agents[0].tile).toBe(6);
    expect(r.events[0]).toMatchObject({ slide: true, path: [3, 4, 5, 6] });
  });

  it('summit needs an exact roll onto the door; overshooting walks past it', () => {
    const L = mkLayout(4, () => {});
    const b = mkBoard(L, [[3, 5]]);
    expect(resolveMove(cloneBoard(b), 0, 5, 1, false, false, rec().io)).toBe(false); // 5 → 10, past the door at 9
    const r = rec();
    expect(resolveMove(b, 0, 4, 1, false, false, r.io)).toBe(true);
    expect(b.agents[0].summit).toBe(1);
    expect(r.types()).toEqual(['move', 'summit']);
  });

  it('rotation carries riders; ladder climbs only when aligned; climb_rotations are exact', () => {
    const L = mkLayout(4, (t) => { t[0][4] = SpireTile.Ladder; });
    const b = mkBoard(L, [[0, 4], [0, 8], [1, 2]]);
    expect(alignedGate(L, b.off, 0, 4)).toBe(-1); // foot abs 4, gates abs 0 and 6
    const cr = climbRotations(L, b.off, b.lock, 0, 4);
    expect(cr.now).toBe(false);
    expect(cr.rotations).toEqual([{ ring: 0, steps: 2 }, { ring: 1, steps: -2 }]);
    for (const rot of cr.rotations) {
      const c = cloneBoard(b);
      expect(resolveAfter(c, 0, { rotate: rot, card: null }, rec().io)).toBe(true);
      expect(c.agents[0].ring).toBe(1);
    }
    const c = cloneBoard(b);
    const r = rec();
    resolveAfter(c, 0, { rotate: { ring: 0, steps: 2 }, card: null }, r.io);
    expect(c.off[0]).toBe(2);
    expect(c.agents[1]).toMatchObject({ ring: 0, tile: 8 }); // rode the ring: same k, new absolute slot
    expect(r.types()).toEqual(['rotate', 'climb']);
    expect(c.agents[0]).toMatchObject({ ring: 1, tile: 6, noClimb: 0 });
    // no rotation, not aligned: no climb and the echo counter grows
    const d = cloneBoard(b);
    expect(resolveAfter(d, 0, NO, rec().io)).toBe(false);
    expect(d.agents[0].noClimb).toBe(1);
  });

  it('rope climbs one ring at the same absolute slot but never into the summit chamber', () => {
    const L = mkLayout(4, () => {});
    const b = mkBoard(L, [[1, 4]], [['rope']]);
    b.off[1] = 2; b.off[2] = 5;
    expect(resolveAfter(b, 0, { rotate: null, card: 'rope' }, rec().io)).toBe(true);
    expect([b.agents[0].ring, b.agents[0].tile, b.agents[0].cards.length]).toEqual([2, 1, 0]);
    const top = mkBoard(L, [[2, 9]], [['rope']]);
    resolveAfter(top, 0, { rotate: null, card: 'rope' }, rec().io);
    expect([top.agents[0].ring, top.agents[0].tile]).toEqual([3, 10]); // the door tile 9 is skipped
    expect(top.agents[0].summit).toBe(0);
  });

  it('key locks a ring for everyone until the owner’s next turn; locked rings reject rotations', () => {
    const L = mkLayout(4, () => {});
    const b = mkBoard(L, [[0, 2], [0, 6]], [['key'], []]);
    resolveAfter(b, 0, { rotate: null, card: 'key', key_ring: 1 }, rec().io);
    expect(b.lock[1]).toBe(0);
    b.actor = 1; b.die = 2;
    const v = parseSpireAction({ dir: 'cw', rotate: { ring: 1, steps: 1 }, card: null }, b, 1);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.error).toMatch(/locked/);
    resolveAfter(b, 1, { rotate: { ring: 1, steps: 1 }, card: null }, rec().io);
    expect(b.off[1]).toBe(0); // ignored even if it got through
  });

  it('validates actions with clear errors', () => {
    const L = mkLayout(4, () => {});
    const b = mkBoard(L, [[3, 2], [0, 0]], [['key']]);
    const bad: [unknown, RegExp][] = [
      [null, /object/], ['cw', /object/], [{}, /dir/], [{ dir: 'up' }, /dir/], [{ dir: 'cw', jump: 1 }, /unknown field/],
      [{ dir: 'cw', rotate: { ring: 9, steps: 1 } }, /rotate.ring/], [{ dir: 'cw', rotate: { ring: 1, steps: 3 } }, /steps/],
      [{ dir: 'cw', rotate: 'ring1' }, /rotate/], [{ dir: 'cw', card: 'rope' }, /no rope/], [{ dir: 'cw', card: 'shield' }, /passive/],
      [{ dir: 'cw', card: 'key' }, /key_ring/], [{ dir: 'cw', key_ring: 1 }, /only used with/], [{ dir: 'cw', boost: true }, /Echo/],
      [{ dir: 'cw', boost: 'yes' }, /boost/],
    ];
    for (const [raw, re] of bad) {
      const v = parseSpireAction(raw, b, 0);
      expect(v.ok, JSON.stringify(raw)).toBe(false);
      if (!v.ok) expect(v.error).toMatch(re);
    }
    b.agents[0].cards = ['rope'];
    const top = parseSpireAction({ dir: 'cw', card: 'rope' }, b, 0);
    expect(top.ok).toBe(false);
    if (!top.ok) expect(top.error).toMatch(/top ring/);
    b.agents[0].noClimb = 3;
    expect(parseSpireAction({ dir: 'ccw', rotate: { ring: 2, steps: -2 }, card: null, boost: true }, b, 0)).toMatchObject({ ok: true, action: { dir: 'ccw', boost: true } });
  });

  it('echo of the spire: after 3 turns without a climb the agent may move roll + 1', () => {
    const m = g.createMatch({ seed: 21, modeId: '1v1', participants: lineup('1v1', 21) }) as GameMatch & { boards: SpBoard[] };
    m.advance();
    const b = m.boards[0], a = b.agents[b.actor];
    a.noClimb = 3;
    const legal = m.legalActions(a.slot) as any;
    expect(legal.boost).toEqual([false, true]);
    expect((legal.options as any[]).filter((o) => o.boost).length).toBe(2);
    expect(m.submit(a.slot, { dir: 'cw', boost: true })).toEqual({ ok: true });
    m.closeWindow();
    const mv = m.drainEvents().find((e) => e.type === 'move') as any;
    expect(mv.steps).toBe((m.finish().events.find((e) => e.type === 'roll') as any).die + 1);
  });
});

describe('spirerings: rounds, auto rotation, wind and relic recharge', () => {
  it('frozen spire: every unlocked ring turns one slot at the end of each round (alternating), locked rings stay', () => {
    const m = g.createMatch({ seed: 5, modeId: '1v1', venue: 'frozen-spire', participants: lineup('1v1', 5) }) as any;
    const r = play(m);
    const autos = evs(r, 'autorotate');
    expect(autos.length).toBeGreaterThan(2);
    for (const e of autos) {
      for (let i = 1; i < e.steps.length; i++) if (e.steps[i] && e.steps[i - 1]) expect(e.steps[i]).toBe(-e.steps[i - 1]);
      expect(e.steps.every((s: number) => s === 0 || Math.abs(s) === 1)).toBe(true);
    }
    expect(evs(r, 'wind').length).toBe(0);
    // locked rings do not auto rotate
    const m2 = g.createMatch({ seed: 5, modeId: '1v1', venue: 'frozen-spire', participants: lineup('1v1', 5) }) as any;
    const b: SpBoard = m2.boards[0];
    b.lock[2] = 99;
    const before = b.off.slice();
    m2.advanceTurn(b, rec().io); m2.advanceTurn(b, rec().io);
    expect(b.off[2]).toBe(before[2]);
    expect(b.off[1]).not.toBe(before[1]);
  });

  it('volcanic temple: wind gusts spin unlocked rings by -2..2 in about 30% of round ends', () => {
    let rounds = 0, gusts = 0;
    for (let s = 1; s <= 30; s++) {
      const r = run('1v1', s, lineup('1v1', s), 'volcanic-temple');
      rounds += evs(r, 'round').length - 1;
      for (const e of evs(r, 'wind')) { gusts++; expect(e.steps.every((x: number) => Number.isInteger(x) && x >= -2 && x <= 2)).toBe(true); }
      expect(evs(r, 'autorotate').length).toBe(0);
    }
    expect(gusts / rounds).toBeGreaterThan(0.18);
    expect(gusts / rounds).toBeLessThan(0.42);
  });

  it('relics recharge 3 rounds after they are taken; keys unlock at the owner’s next turn', () => {
    const m = g.createMatch({ seed: 8, modeId: '1v1', venue: 'jungle-spire', participants: lineup('1v1', 8) }) as any;
    const b: SpBoard = m.boards[0];
    b.spent[1] |= 1 << 3; b.relicBack[12 + 3] = b.round + 3;
    b.lock[2] = b.agents[b.order[1]].slot;
    const io = rec();
    for (let i = 0; i < 2 * 2; i++) m.advanceTurn(b, io.io);
    expect((b.spent[1] >> 3) & 1).toBe(1);
    m.advanceTurn(b, io.io); m.advanceTurn(b, io.io);
    expect((b.spent[1] >> 3) & 1).toBe(0);
    expect(io.events.find((e) => e.type === 'relic_ready')).toMatchObject({ ring: 1, tile: 3 });
    b.turnIdx = 1; b.done = false;
    m.startTurn(b, io.io);
    expect(b.lock[2]).toBe(-1);
    expect(io.events.find((e) => e.type === 'unlock')).toMatchObject({ ring: 2 });
  });
});

describe('spirerings: layouts', () => {
  it('generates balanced stage layouts: counts, ladders, gates, door and starts', () => {
    for (const kind of ['jungle', 'frozen', 'volcanic'] as SpireKind[]) {
      const def = SPIRE_KIND_DEFS[kind];
      for (let s = 0; s < 60; s++) {
        const L = spireLayout(kind, s * 977);
        expect(L.rings).toBe(def.rings);
        expect(L.tiles.every((r) => r.length === 12)).toBe(true);
        for (let r = 0; r < L.rings - 1; r++) expect(L.feet[r].length).toBe(def.feet[r]);
        for (let r = 1; r < L.rings; r++) expect(L.gates[r].length).toBe(2);
        expect(L.tiles[L.rings - 1].filter((t) => t === SpireTile.Door).length).toBe(1);
        expect(L.tiles[L.rings - 1][L.door]).toBe(SpireTile.Door);
        for (const k of spireStarts(6)) expect(L.tiles[0][k]).toBe(SpireTile.Plain);
        const hz = new Set<number>([SpireTile.Skull, SpireTile.Snake, SpireTile.Pit, SpireTile.Lava]);
        for (let r = 0; r < L.rings - 1; r++) for (const f of L.feet[r]) expect(hz.has(L.tiles[r][(f + 11) % 12]) && hz.has(L.tiles[r][(f + 1) % 12])).toBe(false);
        // same counts on every seed
        const count = (t: number) => L.tiles.flat().filter((x) => x === t).length;
        expect(count(SpireTile.Relic)).toBe([def.baseSpecials, ...new Array(def.rings - 2).fill(def.midSpecials), def.topSpecials].flat().filter((x) => x === SpireTile.Relic).length);
      }
    }
    expect(spireStarts(2)).toEqual([0, 6]);
    expect(spireStarts(6)).toEqual([0, 2, 4, 6, 8, 10]);
  });
});

describe('spirerings: matches, stages and cuts', () => {
  for (const mode of ['1v1', 'ffa6', 'cup12', 'cup36']) {
    it(`${mode}: completes deterministically with strict placements and constant frame layout`, () => {
      const a = run(mode, 4242), b = run(mode, 4242), c = run(mode, 4243);
      expect(a.result.checksum).toBe(b.result.checksum);
      expect(a.frames).toEqual(b.frames);
      expect(c.result.checksum).not.toBe(a.result.checksum);
      const n = SIZE[mode];
      expect([...a.result.placements].sort((x, y) => x - y)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
      expect(a.frames.every((f) => f.length === spireFrameLength(n) && f.every(Number.isFinite))).toBe(true);
      expect(a.stride).toBe(SR_FRAME_STRIDE);
      expect(a.hz).toBe(n > 6 ? 2 : 4);
      const w = a.result.placements.indexOf(1);
      expect(evs(a, 'win')[0].player).toBe(w);
      expect(a.result.winnerTeam).toBe(a.participants[w].team);
      for (let i = 1; i < a.events.length; i++) expect(a.events[i].t).toBeGreaterThanOrEqual(a.events[i - 1].t);
      expect(JSON.parse(JSON.stringify(a))).toEqual(a);
      expect((a as any).spire.stages.length).toBe(mode === 'cup36' ? 3 : mode === 'cup12' ? 2 : 1);
    }, 60_000);
  }

  it('cup36: 36 → 12 → 6, heat winners spread over the semis, places by elimination stage', () => {
    for (const seed of [1, 2, 3]) {
      const r = run('cup36', seed);
      const stages = evs(r, 'stage');
      expect(stages.map((s) => s.kind)).toEqual(['jungle', 'frozen', 'volcanic']);
      expect(stages.map((s) => s.boards.length)).toEqual([6, 2, 1]);
      expect(stages.every((s) => s.boards.every((b: number[]) => b.length === 6))).toBe(true);
      expect(new Set(stages[0].boards.flat()).size).toBe(36);
      const heatQ = evs(r, 'qualify').filter((e) => e.stage === 0);
      expect(heatQ.length).toBe(12);
      expect(heatQ.every((e) => e.board_place <= 2)).toBe(true);
      expect(new Set(stages[1].boards.flat())).toEqual(new Set(heatQ.map((e) => e.player)));
      const heatWinners = heatQ.filter((e) => e.board_place === 1).map((e) => e.player);
      for (const semi of stages[1].boards) expect(semi.filter((s: number) => heatWinners.includes(s)).length).toBe(3);
      const semiQ = evs(r, 'qualify').filter((e) => e.stage === 1);
      expect(semiQ.length).toBe(6);
      expect(new Set(stages[2].boards.flat())).toEqual(new Set(semiQ.map((e) => e.player)));
      const p = r.result.placements;
      for (const s of stages[2].boards[0]) expect(p[s]).toBeLessThanOrEqual(6);
      for (const e of evs(r, 'eliminated')) {
        expect(p[e.player]).toBe(e.place);
        if (e.stage === 1) expect(e.place).toBeGreaterThanOrEqual(7), expect(e.place).toBeLessThanOrEqual(12);
        if (e.stage === 0) expect(e.place).toBeGreaterThanOrEqual(13);
      }
      // heat eliminations: every 3rd place ranks above every 4th place, etc.
      const heatOut = evs(r, 'eliminated').filter((e) => e.stage === 0).sort((x, y) => x.place - y.place);
      for (let i = 1; i < heatOut.length; i++) expect(heatOut[i].board_place).toBeGreaterThanOrEqual(heatOut[i - 1].board_place);
      // the final decides 1..6 in its board order
      const fin = evs(r, 'board_end').filter((e) => e.t >= stages[2].t);
      expect(fin.length).toBe(1);
      fin[0].ranking.forEach((s: number, i: number) => expect(p[s]).toBe(i + 1));
      // eliminated agents leave the field (frames: board -1 with the eliminated flag)
      const last = r.frames[r.frames.length - 1];
      for (const e of evs(r, 'eliminated')) expect(last[e.player * SR_FRAME_STRIDE]).toBe(-1);
    }
  }, 60_000);

  it('cup12: two frozen semis (top 3) then the volcanic final', () => {
    const r = run('cup12', 77);
    const stages = evs(r, 'stage');
    expect(stages.map((s) => `${s.kind}:${s.boards.length}`)).toEqual(['frozen:2', 'volcanic:1']);
    expect(evs(r, 'qualify').length).toBe(6);
    const out = evs(r, 'eliminated');
    expect(out.length).toBe(6);
    expect(out.map((e) => e.place).sort((a, b) => a - b)).toEqual([7, 8, 9, 10, 11, 12]);
  });

  it('concurrent boards: one window holds one acting agent per racing board and they resolve together', () => {
    const m = g.createMatch({ seed: 3, modeId: 'cup36', participants: lineup('cup36', 3) }) as GameMatch & { actingSlots(): number[] };
    m.advance();
    const acting = m.actingSlots();
    expect(acting.length).toBe(6);
    const obs = acting.map((s) => m.observe(s) as any);
    expect(new Set(obs.map((o) => o.board)).size).toBe(6);
    expect(obs.every((o) => o.your_turn && o.roll >= 1 && o.roll <= 6)).toBe(true);
    const idle = Array.from({ length: 36 }, (_, i) => i).find((s) => !acting.includes(s))!;
    expect((m.observe(idle) as any).your_turn).toBe(false);
    expect(m.submit(idle, { dir: 'cw' })).toMatchObject({ ok: false, error: expect.stringMatching(/not your turn/) });
    for (const s of acting.slice(0, 3)) expect(m.submit(s, { dir: 'ccw', rotate: null, card: null })).toEqual({ ok: true });
    m.closeWindow();
    const evs0 = m.drainEvents();
    const moves = evs0.filter((e) => e.type === 'move') as any[];
    expect(new Set(moves.map((e) => e.board)).size).toBe(6);
    expect(moves.filter((e) => e.fallback).length).toBe(3);
    const t0 = Math.min(...moves.map((e) => e.t));
    expect(moves.every((e) => e.t === t0)).toBe(true); // all boards start together
    const r = m.finish();
    expect(r.windows[0].fallback.length).toBe(3);
    expect(Object.keys(r.windows[0].actions).length).toBe(6);
    expect(r.windows.some((w) => Object.keys(w.actions).length >= 4)).toBe(true);
    // header: per board acting slot and die in the window frames
    const roll = r.frames.find((f) => f[36 * SR_FRAME_STRIDE + SpireGlobal.Phase] === 1)!;
    for (let b = 0; b < 6; b++) expect(roll[36 * SR_FRAME_STRIDE + SpireGlobal.Die + b]).toBeGreaterThan(0);
  });

  it('a silent external agent falls back to its preset every window', () => {
    const parts = lineup('ffa6', 9);
    const ext = parts.map((p, i) => (i === 2 ? { ...p, kind: 'external' as const } : p));
    const a = run('ffa6', 9, ext), b = run('ffa6', 9, parts);
    expect(a.result.checksum).toBe(b.result.checksum);
    const mine = a.windows.filter((w) => 2 in w.actions);
    expect(mine.length).toBeGreaterThan(3);
    expect(mine.every((w) => w.fallback.includes(2))).toBe(true);
    expect(a.result.stats[2].fallbackWindows).toBe(mine.length);
  });

  it('observation and legal actions describe the turn; every option is a valid action', () => {
    const m = g.createMatch({ seed: 12, modeId: 'ffa6', participants: lineup('ffa6', 12) }) as GameMatch & { actingSlots(): number[] };
    for (let i = 0; i < 25 && !m.done; i++) {
      m.advance();
      const [s] = m.actingSlots();
      const o = m.observe(s) as any, l = m.legalActions(s) as any;
      expect(o.your_turn).toBe(true);
      expect(o.rings.length).toBe(o.stage.rings);
      expect(o.rings.every((r: any) => r.tiles.length === 12)).toBe(true);
      expect(o.players.length).toBe(6);
      expect(o.options.length).toBe(l.options.length);
      expect(l.example).toBeTruthy();
      for (const opt of l.options) {
        expect(opt.steps).toBe(l.roll + (opt.boost ? 1 : 0));
        for (const rot of opt.climb_rotations) expect(l.rotate.rings).toContain(rot.ring);
      }
      expect(m.submit(s, l.example)).toEqual({ ok: true });
      m.closeWindow();
    }
    const r = m.finish();
    expect(r.result.placements.length).toBe(6);
  });
});

describe('spirerings: simulation sweep (fairness, length, no stuck states)', () => {
  const sweep = (mode: string, count: number) => {
    const n = SIZE[mode];
    const seatWins = new Array(n).fill(0), presetWins: Record<string, number> = {}, presetSeats: Record<string, number> = {};
    let dur = 0, maxDur = 0, windows = 0, caps = 0;
    for (let s = 1; s <= count; s++) {
      const parts = lineup(mode, s, (i) => SPIRE_PRESET_IDS[(i + s) % 4]);
      const m = g.createMatch({ seed: s * 2654435761 >>> 0, modeId: mode, participants: parts });
      const r = play(m);
      expect(m.done).toBe(true);
      expect([...r.result.placements].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
      expect(Number.isFinite(r.result.duration)).toBe(true);
      if (s % 10 === 1) expect(r.frames.every((f) => f.length === n * SR_FRAME_STRIDE + SR_GLOBAL_FIELDS && f.every(Number.isFinite))).toBe(true);
      const w = r.result.placements.indexOf(1);
      seatWins[w]++;
      presetWins[SPIRE_PRESET_IDS[(w + s) % 4]] = (presetWins[SPIRE_PRESET_IDS[(w + s) % 4]] ?? 0) + 1;
      parts.forEach((_, i) => (presetSeats[SPIRE_PRESET_IDS[(i + s) % 4]] = (presetSeats[SPIRE_PRESET_IDS[(i + s) % 4]] ?? 0) + 1));
      dur += r.result.duration; maxDur = Math.max(maxDur, r.result.duration); windows += r.windows.length;
      if (r.result.reason === 'cap') caps++;
    }
    const share = (x: number) => Math.round((1000 * x) / count) / 10;
    const presetShare = Object.fromEntries(SPIRE_PRESET_IDS.map((p) => [p, Math.round((1000 * (presetWins[p] ?? 0)) / count) / 10]));
    // per preset: win share relative to its share of the seats (1 = fair)
    const presetRatio = Object.fromEntries(SPIRE_PRESET_IDS.map((p) => [p, Math.round(100 * ((presetWins[p] ?? 0) / count) / ((presetSeats[p] ?? 1) / (count * n))) / 100]));
    console.log(`[spirerings ${mode}] ${count} matches: avg ${Math.round(dur / count)} s (max ${Math.round(maxDur)} s), ${Math.round(windows / count)} windows, cap endings ${share(caps)}%; seat win % ${JSON.stringify(seatWins.map(share))}; preset win % ${JSON.stringify(presetShare)}; preset win vs seat share ${JSON.stringify(presetRatio)}`);
    return { seatWins, presetWins, presetRatio, avg: dur / count, maxDur, caps };
  };

  it('ffa6 x 300: fair seats and presets, 4 to 6 minutes', () => {
    const r = sweep('ffa6', 300);
    for (const w of r.seatWins) expect(w / 300).toBeLessThan(0.3);
    for (const p of SPIRE_PRESET_IDS) { expect(r.presetRatio[p]).toBeGreaterThan(0.6); expect(r.presetRatio[p]).toBeLessThan(1.5); }
    expect(r.avg).toBeGreaterThan(200);
    expect(r.avg).toBeLessThan(400);
    expect(r.maxDur).toBeLessThan(900);
    expect(r.caps / 300).toBeLessThan(0.15);
  }, 240_000);

  it('1v1 x 200: neither seat dominates, 2 to 4 minutes', () => {
    const r = sweep('1v1', 200);
    for (const w of r.seatWins) expect(w / 200).toBeLessThan(0.62);
    for (const p of SPIRE_PRESET_IDS) { expect(r.presetRatio[p]).toBeGreaterThan(0.55); expect(r.presetRatio[p]).toBeLessThan(1.5); }
    expect(r.avg).toBeGreaterThan(90);
    expect(r.avg).toBeLessThan(260);
  }, 240_000);

  it('cup36 x 40: always completes in a bounded time, no seat or preset dominates', () => {
    const r = sweep('cup36', 40);
    for (const w of r.seatWins) expect(w).toBeLessThanOrEqual(6);
    for (const p of SPIRE_PRESET_IDS) expect((r.presetWins[p] ?? 0) / 40).toBeLessThan(0.55);
    expect(r.avg).toBeGreaterThan(480);
    expect(r.avg).toBeLessThan(1100);
    expect(r.maxDur).toBeLessThan(1600);
  }, 240_000);
});
