/** Prism Circuit engine: rules, stages, concurrency, validation and a fairness sweep over many seeds. */
import { describe, expect, it } from 'vitest';
import { GAMES } from './index';
import { houseLineup, play } from './test-helpers';
import type { GameMatch, GameReplay, Participant } from './types';
import {
  PC_FRAME_STRIDE, PC_GLOBAL_FIELDS, PRISM_PRESET_IDS, PcFlag, PcGlobal, PcTile, prismFrameLength, trayCount,
  type PrismKind,
} from './prismcircuit';
import { PRISM_KIND_DEFS } from './prismcircuit/catalog';
import { parsePrismAction } from './prismcircuit/match';
import { cloneBoard, legalChoices, prismTrack, recolourTrack, resolveTurn, type PcBoard, type PrismLayout, type TurnIO } from './prismcircuit/track';

const g = GAMES.prismcircuit;
const SIZE: Record<string, number> = { '1v1': 2, ffa6: 6, cup12: 12, cup36: 36 };
const lineup = (mode: string, seed: number, presets?: (i: number) => string): Participant[] =>
  houseLineup(g, mode, seed).map((p, i) => (presets ? { ...p, strategy: { preset: presets(i) } } : p));
const run = (mode: string, seed: number, parts = lineup(mode, seed), venue?: string) => play(g.createMatch({ seed, modeId: mode, venue, participants: parts }));
const evs = (r: GameReplay, type: string) => r.events.filter((e) => e.type === type) as any[];

// ------------------------------------------------------------------ crafted boards for the tile rules
function mkLayout(kind: PrismKind, edit: (track: number[][]) => void = () => {}, lap = 20): PrismLayout {
  const track = Array.from({ length: 6 }, () => [PcTile.Line as number, ...new Array(lap - 1).fill(PcTile.Plain)]);
  edit(track);
  const partner = new Array(lap).fill(-1), cross: number[] = [];
  if (kind === 'eight') { partner[4] = 14; partner[14] = 4; partner[5] = 15; partner[15] = 5; cross.push(4, 5, 14, 15); }
  const def = PRISM_KIND_DEFS[kind];
  return { kind, lap, lanes: 6, levels: def.levels, roundCap: 20, need: def.need, recolourEvery: def.recolourEvery, track, cross, partner };
}
function mkBoard(L: PrismLayout, pos: [number, number][], move = 3, colour = 0): PcBoard {
  return {
    id: 0, L, track: L.track.map((r) => r.slice()), epoch: 0,
    agents: pos.map(([lane, index], i) => ({ slot: i, lane, index, tray: [0, 0, 0, 0, 0, 0], home: lane, finished: 0, unlocked: false, bumped: 0, bumps: 0, streak: 0, overUsed: false, dist: 0 })),
    order: pos.map((_, i) => i), turnIdx: 0, round: 1, finishedCount: 0, need: 1, done: false, endReason: null, actor: 0, move, colour,
  };
}
function rec() {
  const events: any[] = [];
  const io: TurnIO = { ev: (e) => events.push(e), mark() {}, stat() {} };
  return { io, events, types: () => events.map((e) => e.type) };
}

describe('prismcircuit: a turn, tiles and bumps', () => {
  it('move: advances the move die in the lane; passing over a colour does not collect it', () => {
    const b = mkBoard(mkLayout('oval', (t) => { t[2][2] = PcTile.Ruby; t[2][4] = PcTile.Amber; }), [[2, 1]], 3);
    const r = rec();
    resolveTurn(b, 0, { choice: 'move' }, false, r.io);
    expect(b.agents[0]).toMatchObject({ lane: 2, index: 4, dist: 3 });
    expect(r.events[0]).toMatchObject({ type: 'move', choice: 'move', lane: 2, from: 1, to: 4, path: [[2, 2], [2, 3], [2, 4]], steps: 3 });
    expect(b.agents[0].tray).toEqual([0, 1, 0, 0, 0, 0]); // amber collected by stopping; the ruby passed over is not
    expect(r.types()).toEqual(['move', 'collect']);
  });

  it('switch: one sideways step costs a step; a 1 only changes lane and the tile there counts', () => {
    const L = mkLayout('oval', (t) => { t[3][7] = PcTile.Lime; t[1][5] = PcTile.Cyan; });
    const b = mkBoard(L, [[2, 5]], 3);
    const r = rec();
    resolveTurn(b, 0, { choice: 'switch', side: 'out' }, false, r.io);
    expect(b.agents[0]).toMatchObject({ lane: 3, index: 7 });
    expect(r.events[0]).toMatchObject({ type: 'switch', from_lane: 2, to_lane: 3, index: 5 });
    expect(r.events[1]).toMatchObject({ type: 'move', path: [[3, 6], [3, 7]], steps: 2 });
    expect(b.agents[0].tray[2]).toBe(1);
    const one = mkBoard(L, [[2, 5]], 1);
    const r1 = rec();
    resolveTurn(one, 0, { choice: 'switch', side: 'in' }, false, r1.io);
    expect(one.agents[0]).toMatchObject({ lane: 1, index: 5 });
    expect(r1.types()).toEqual(['switch', 'collect']);
    expect(one.agents[0].tray[3]).toBe(1);
  });

  it('switch is only legal toward an existing lane (and inside the level in the Triple Ring)', () => {
    const b = mkBoard(mkLayout('oval'), [[0, 3]], 4, 3);
    expect(legalChoices(b, 0)).toEqual([{ choice: 'move' }, { choice: 'switch', side: 'out' }]);
    expect(parsePrismAction({ choice: 'switch', side: 'in' }, b, 0)).toMatchObject({ ok: false, error: expect.stringMatching(/no lane/) });
    const t = mkBoard(mkLayout('triple'), [[3, 3]], 4, 1);
    expect(legalChoices(t, 0)).toEqual([{ choice: 'move' }, { choice: 'switch', side: 'in' }]);
    expect(parsePrismAction({ choice: 'switch', side: 'out' }, t, 0)).toMatchObject({ ok: false, error: expect.stringMatching(/ramps/) });
    const t2 = mkBoard(mkLayout('triple'), [[4, 3]], 4, 1);
    expect(legalChoices(t2, 0)).toEqual([{ choice: 'move' }, { choice: 'switch', side: 'out' }]);
  });

  it('boost: only when the colour die shows the home colour; doubles the move die', () => {
    const L = mkLayout('oval');
    const no = mkBoard(L, [[2, 0]], 4, 3);
    expect(legalChoices(no, 0).some((c) => c.choice === 'boost')).toBe(false);
    expect(parsePrismAction({ choice: 'boost' }, no, 0)).toMatchObject({ ok: false, error: expect.stringMatching(/home colour lime/) });
    const yes = mkBoard(L, [[2, 0]], 4, 2);
    expect(legalChoices(yes, 0).some((c) => c.choice === 'boost')).toBe(true);
    const r = rec();
    resolveTurn(yes, 0, { choice: 'boost' }, false, r.io);
    expect(yes.agents[0].index).toBe(8);
    expect(r.events[0]).toMatchObject({ type: 'boost', steps: 8 });
  });

  it('prism shard: fills the colour die slot when still needed, else nothing', () => {
    const L = mkLayout('oval', (t) => { t[2][3] = PcTile.Prism; });
    const b = mkBoard(L, [[2, 0]], 3, 4);
    const r = rec();
    resolveTurn(b, 0, { choice: 'move' }, false, r.io);
    expect(b.agents[0].tray[4]).toBe(1);
    expect(r.events.find((e) => e.type === 'prism')).toMatchObject({ colour: 4, filled: true });
    const full = mkBoard(L, [[2, 0]], 3, 4);
    full.agents[0].tray[4] = 1;
    const r2 = rec();
    resolveTurn(full, 0, { choice: 'move' }, false, r2.io);
    expect(full.agents[0].tray[4]).toBe(1);
    expect(r2.events.find((e) => e.type === 'prism')).toMatchObject({ filled: false });
  });

  it('a colour already in the tray is not collected again (one per colour, two in the final)', () => {
    const L = mkLayout('oval', (t) => { t[2][3] = PcTile.Ruby; });
    const b = mkBoard(L, [[2, 0]], 3);
    b.agents[0].tray[0] = 1;
    const r = rec();
    resolveTurn(b, 0, { choice: 'move' }, false, r.io);
    expect(r.types()).toEqual(['move']);
    const T = mkLayout('triple', (t) => { t[2][3] = PcTile.Ruby; });
    const f = mkBoard(T, [[2, 0]], 3);
    f.agents[0].tray[0] = 1;
    resolveTurn(f, 0, { choice: 'move' }, false, rec().io);
    expect(f.agents[0].tray[0]).toBe(2);
  });

  it('bump: ending on a rival (same lane, same index) sends it back 3; its new tile does nothing', () => {
    const L = mkLayout('oval', (t) => { t[2][3] = PcTile.Violet; });
    const b = mkBoard(L, [[2, 3], [2, 6], [3, 6]], 3);
    b.actor = 0;
    const r = rec();
    resolveTurn(b, 0, { choice: 'move' }, false, r.io);
    expect(b.agents[0].index).toBe(6);
    expect(b.agents[1]).toMatchObject({ lane: 2, index: 3, bumped: 1 });
    expect(b.agents[1].tray[5]).toBe(0);
    expect(b.agents[2]).toMatchObject({ lane: 3, index: 6, bumped: 0 }); // another lane: no bump on the oval
    expect(r.events.find((e) => e.type === 'bump')).toMatchObject({ victims: [1], from: [[2, 6]], to: [[2, 3]], cross: false });
    // bumped back over the line wraps to the end of the lap
    const w = mkBoard(L, [[2, 18], [2, 1]], 3);
    resolveTurn(w, 0, { choice: 'move' }, false, rec().io);
    expect(w.agents[1].index).toBe(18);
  });

  it('finish: a full tray unlocks the finish; the next reach or cross of the line finishes and stops there', () => {
    const L = mkLayout('oval', (t) => { t[2][17] = PcTile.Azure; });
    const b = mkBoard(L, [[2, 14]], 3);
    b.agents[0].tray = [1, 1, 1, 1, 0, 1];
    const r = rec();
    resolveTurn(b, 0, { choice: 'move' }, false, r.io);
    expect(r.types()).toEqual(['move', 'collect', 'unlock']);
    expect(b.agents[0].unlocked).toBe(true);
    b.move = 6;
    const r2 = rec();
    const res = resolveTurn(b, 0, { choice: 'move' }, false, r2.io);
    expect(res.finished).toBe(true);
    expect(r2.events[0]).toMatchObject({ type: 'move', path: [[2, 18], [2, 19], [2, 0]], steps: 3 });
    expect(r2.types()).toEqual(['move', 'finish']);
    expect(b.agents[0]).toMatchObject({ finished: 1, index: 0 });
    // an incomplete tray just laps over the line
    const lap = mkBoard(L, [[2, 18]], 4);
    expect(resolveTurn(lap, 0, { choice: 'move' }, false, rec().io).finished).toBe(false);
    expect(lap.agents[0].index).toBe(2);
  });

  it('figure eight: landing on a crossover bumps rivals on that spot in any lane, also on the partner index', () => {
    const L = mkLayout('eight');
    const b = mkBoard(L, [[1, 1], [4, 4], [5, 14], [2, 15], [1, 9]], 3);
    const r = rec();
    resolveTurn(b, 0, { choice: 'move' }, false, r.io);
    const bump = r.events.find((e) => e.type === 'bump');
    expect(bump).toMatchObject({ victims: [1, 2], cross: true });
    expect(b.agents[1].index).toBe(1);
    expect(b.agents[2].index).toBe(11);
    expect(b.agents[3].index).toBe(15); // partner of 5, not of 4
    expect(b.agents[4].index).toBe(9);
  });

  it('speed pad: +3 tiles in the lane, then that tile counts (pads do not chain)', () => {
    const L = mkLayout('eight', (t) => { t[2][9] = PcTile.Pad; t[2][12] = PcTile.Amber; t[3][10] = PcTile.Pad; t[3][13] = PcTile.Pad; });
    const b = mkBoard(L, [[2, 7]], 2);
    const r = rec();
    resolveTurn(b, 0, { choice: 'move' }, false, r.io);
    expect(r.types()).toEqual(['move', 'pad', 'collect']);
    expect(r.events[1]).toMatchObject({ from: 9, to: 12, path: [[2, 10], [2, 11], [2, 12]] });
    expect(b.agents[0]).toMatchObject({ index: 12, dist: 5 });
    expect(b.agents[0].tray[1]).toBe(1);
    const c = mkBoard(L, [[3, 7]], 3);
    const r2 = rec();
    resolveTurn(c, 0, { choice: 'move' }, false, r2.io);
    expect(c.agents[0].index).toBe(13);
    expect(r2.types()).toEqual(['move', 'pad']);
  });

  it('ramps: ending on a ramp moves one level up or down to the matching lane for free, then that tile counts', () => {
    const L = mkLayout('triple', (t) => { t[1][4] = PcTile.RampUp; t[3][4] = PcTile.Cyan; t[4][6] = PcTile.RampDown; t[2][6] = PcTile.Lime; });
    const b = mkBoard(L, [[1, 1], [4, 3]], 3);
    const r = rec();
    resolveTurn(b, 0, { choice: 'move' }, false, r.io);
    expect(r.types()).toEqual(['move', 'ramp', 'collect']);
    expect(r.events[1]).toMatchObject({ from_lane: 1, to_lane: 3, from_level: 0, to_level: 1, index: 4 });
    expect(b.agents[0]).toMatchObject({ lane: 3, index: 4 });
    b.actor = 1;
    const r2 = rec();
    resolveTurn(b, 1, { choice: 'move' }, false, r2.io);
    expect(b.agents[1]).toMatchObject({ lane: 2, index: 6 });
    expect(r2.events[1]).toMatchObject({ type: 'ramp', to_level: 1 });
  });

  it('overcharge: filling a slot on 3 turns in a row gives one extra roll, once per race', () => {
    const L = mkLayout('oval', (t) => { t[2][2] = 0; t[2][4] = 1; t[2][6] = 2; t[2][8] = 3; t[2][10] = 4; t[2][12] = 5; });
    const b = mkBoard(L, [[2, 0]], 2);
    const res = [0, 1, 2, 3, 4, 5].map(() => resolveTurn(b, 0, { choice: 'move' }, false, rec().io));
    expect(res.map((x) => x.extra)).toEqual([false, false, true, false, false, false]);
    expect(b.agents[0].overUsed).toBe(true);
  });

  it('validates actions with clear errors', () => {
    const b = mkBoard(mkLayout('oval'), [[0, 3]], 4, 3);
    const bad: [unknown, RegExp][] = [
      [null, /object/], ['move', /object/], [{}, /choice/], [{ choice: 'jump' }, /choice/], [{ choice: 'move', turbo: 1 }, /unknown field/],
      [{ choice: 'move', side: 'in' }, /only used with/], [{ choice: 'switch' }, /side/], [{ choice: 'switch', side: 'left' }, /side/],
      [{ choice: 'switch', side: 'in' }, /cannot switch in/], [{ choice: 'boost' }, /home colour/],
    ];
    for (const [raw, re] of bad) {
      const v = parsePrismAction(raw, b, 0);
      expect(v.ok, JSON.stringify(raw)).toBe(false);
      if (!v.ok) expect(v.error).toMatch(re);
    }
    expect(parsePrismAction({ choice: 'switch', side: 'out' }, b, 0)).toEqual({ ok: true, action: { choice: 'switch', side: 'out' } });
    expect(parsePrismAction({ choice: 'move', side: null }, b, 0)).toEqual({ ok: true, action: { choice: 'move' } });
  });
});

describe('prismcircuit: tracks', () => {
  it('every lane carries the same tiles in a different order; line at 0; specials per kind', () => {
    for (const kind of ['oval', 'eight', 'triple'] as PrismKind[]) {
      const def = PRISM_KIND_DEFS[kind];
      for (let s = 0; s < 80; s++) {
        const L = prismTrack(kind, s * 977 + 3);
        expect(L.track.length).toBe(6);
        const sig = (row: number[]) => row.map((t) => (t === PcTile.RampDown ? PcTile.RampUp : t)).sort((a, b) => a - b).join(',');
        for (const row of L.track) {
          expect(row.length).toBe(def.lap);
          expect(row[0]).toBe(PcTile.Line);
          expect(row.filter((t) => t === PcTile.Line).length).toBe(1);
          expect(sig(row)).toBe(sig(L.track[0]));
          for (let c = 0; c < 6; c++) expect(row.filter((t) => t === c).length).toBe(def.copies);
          expect(row.filter((t) => t === PcTile.Prism).length).toBe(def.prisms);
          expect(row.filter((t) => t === PcTile.Pad).length).toBe(def.pads);
          expect(row.filter((t) => t === PcTile.RampUp || t === PcTile.RampDown).length).toBe(def.ramps);
        }
        expect(new Set(L.track.map((r) => r.join(','))).size).toBe(6);
        if (kind === 'triple') {
          for (const lane of [0, 1]) expect(L.track[lane].includes(PcTile.RampDown)).toBe(false);
          for (const lane of [4, 5]) expect(L.track[lane].includes(PcTile.RampUp)).toBe(false);
          for (const lane of [2, 3]) expect(L.track[lane].includes(PcTile.RampUp) && L.track[lane].includes(PcTile.RampDown)).toBe(true);
        }
        if (kind === 'eight') {
          expect(L.cross.length).toBe(4);
          for (const i of L.cross) expect(L.partner[L.partner[i]]).toBe(i);
        } else expect(L.cross).toEqual([]);
      }
    }
  });

  it('recolour keeps the colour tile places and the multiset of every lane', () => {
    const L = prismTrack('triple', 42);
    const t2 = recolourTrack(L.track, 5);
    for (let lane = 0; lane < 6; lane++) {
      expect(t2[lane].map((t) => t <= 5)).toEqual(L.track[lane].map((t) => t <= 5));
      expect(t2[lane].slice().sort().join()).toBe(L.track[lane].slice().sort().join());
      expect(t2[lane].join()).not.toBe(L.track[lane].join());
    }
  });
});

describe('prismcircuit: matches, stages and cuts', () => {
  for (const mode of ['1v1', 'ffa6', 'cup12', 'cup36']) {
    it(`${mode}: completes deterministically with strict placements and constant frame layout`, () => {
      const a = run(mode, 4242), b = run(mode, 4242), c = run(mode, 4243);
      expect(a.result.checksum).toBe(b.result.checksum);
      expect(a.frames).toEqual(b.frames);
      expect(c.result.checksum).not.toBe(a.result.checksum);
      const n = SIZE[mode];
      expect([...a.result.placements].sort((x, y) => x - y)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
      expect(a.frames.every((f) => f.length === prismFrameLength(n) && f.every(Number.isFinite))).toBe(true);
      expect(a.stride).toBe(PC_FRAME_STRIDE);
      expect(a.hz).toBe(n > 6 ? 2 : 4);
      const w = a.result.placements.indexOf(1);
      expect(evs(a, 'win')[0].player).toBe(w);
      expect(a.result.winnerTeam).toBe(a.participants[w].team);
      for (let i = 1; i < a.events.length; i++) expect(a.events[i].t).toBeGreaterThanOrEqual(a.events[i - 1].t);
      expect(JSON.parse(JSON.stringify(a))).toEqual(a);
      expect((a as any).prism.stages.length).toBe(mode === 'cup36' ? 3 : mode === 'cup12' ? 2 : 1);
      // the winner of a single race crossed the line with a full tray
      if (n <= 6 && a.result.reason === 'finish') expect(evs(a, 'finish')[0].player).toBe(w);
    }, 60_000);
  }

  it('1v1 and ffa6: the venue picks the track; a duel uses the two middle lanes', () => {
    for (const [venue, kind] of [['neon-oval', 'oval'], ['neon-interchange', 'eight'], ['holo-megadome', 'triple']]) {
      const r = run('1v1', 11, lineup('1v1', 11), venue);
      const st = evs(r, 'stage')[0];
      expect(st.kind).toBe(kind);
      expect([...st.lanes_of[0]].sort()).toEqual([2, 3]);
      expect(st.home[0]).toEqual(st.lanes_of[0]);
      const f = run('ffa6', 11, lineup('ffa6', 11), venue);
      expect([...evs(f, 'stage')[0].lanes_of[0]].sort()).toEqual([0, 1, 2, 3, 4, 5]);
    }
  });

  it('cup36: 36 to 12 to 6, heat winners spread over the semis, places by elimination stage', () => {
    for (const seed of [1, 2, 3]) {
      const r = run('cup36', seed);
      const stages = evs(r, 'stage');
      expect(stages.map((s) => s.kind)).toEqual(['oval', 'eight', 'triple']);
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
      const heatOut = evs(r, 'eliminated').filter((e) => e.stage === 0).sort((x, y) => x.place - y.place);
      for (let i = 1; i < heatOut.length; i++) expect(heatOut[i].board_place).toBeGreaterThanOrEqual(heatOut[i - 1].board_place);
      const fin = evs(r, 'board_end').filter((e) => e.t >= stages[2].t);
      expect(fin.length).toBe(1);
      fin[0].ranking.forEach((s: number, i: number) => expect(p[s]).toBe(i + 1));
      const last = r.frames[r.frames.length - 1];
      for (const e of evs(r, 'eliminated')) {
        expect(last[e.player * PC_FRAME_STRIDE]).toBe(-1);
        expect(last[e.player * PC_FRAME_STRIDE + 4] & PcFlag.Eliminated).toBeTruthy();
      }
    }
  }, 60_000);

  it('cup12: two figure eight semis (top 3) then the triple ring final', () => {
    const r = run('cup12', 77);
    const stages = evs(r, 'stage');
    expect(stages.map((s) => `${s.kind}:${s.boards.length}`)).toEqual(['eight:2', 'triple:1']);
    expect(evs(r, 'qualify').length).toBe(6);
    const out = evs(r, 'eliminated');
    expect(out.length).toBe(6);
    expect(out.map((e) => e.place).sort((a, b) => a - b)).toEqual([7, 8, 9, 10, 11, 12]);
  });

  it('the final: two of each colour, colours shift every 3 rounds, ramps and level changes happen', () => {
    let ramps = 0, recolours = 0, unlocks = 0;
    for (const seed of [5, 6, 7, 8]) {
      const r = run('ffa6', seed, lineup('ffa6', seed), 'holo-megadome');
      const st = evs(r, 'stage')[0];
      expect(st.need).toBe(2);
      for (const e of evs(r, 'recolour')) {
        expect((e.round - 1) % 3).toBe(0);
        expect(e.track.length).toBe(6);
        recolours++;
      }
      const rounds = Math.max(...evs(r, 'round').map((e) => e.round));
      expect(evs(r, 'recolour').length).toBe(Math.floor((rounds - 1) / 3));
      ramps += evs(r, 'ramp').length;
      for (const e of evs(r, 'collect')) expect(e.count).toBeLessThanOrEqual(2);
      for (const e of evs(r, 'unlock')) {
        unlocks++;
        const last = [...evs(r, 'collect'), ...evs(r, 'prism')].filter((x) => x.player === e.player && x.t <= e.t).sort((x, y) => x.t - y.t).pop();
        for (let c = 0; c < 6; c++) expect(trayCount(last.tray, c)).toBe(2);
      }
      for (const e of evs(r, 'finish')) expect(evs(r, 'unlock').some((u) => u.player === e.player && u.t <= e.t)).toBe(true);
      // frame header carries the recolour epoch
      const lastF = r.frames[r.frames.length - 1];
      expect(lastF[6 * PC_FRAME_STRIDE + PcGlobal.Epoch]).toBe(evs(r, 'recolour').length);
    }
    expect(ramps).toBeGreaterThan(4);
    expect(recolours).toBeGreaterThan(4);
    expect(unlocks).toBeGreaterThan(4);
  });

  it('the figure eight: crossover collisions and speed pads occur in real races', () => {
    let cross = 0, pads = 0;
    for (const seed of [1, 2, 3, 4]) {
      const r = run('ffa6', seed, lineup('ffa6', seed), 'neon-interchange');
      cross += evs(r, 'bump').filter((e) => e.cross).length;
      pads += evs(r, 'pad').length;
      expect(evs(r, 'ramp').length + evs(r, 'recolour').length).toBe(0);
    }
    expect(cross).toBeGreaterThan(0);
    expect(pads).toBeGreaterThan(4);
  });

  it('overcharge extra rolls: the same agent takes another turn at once', () => {
    let seen = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const r = run('ffa6', seed);
      for (const o of evs(r, 'overcharge')) {
        const next = evs(r, 'turn').find((e) => e.t > o.t && e.board === o.board);
        if (!next) continue;
        expect(next).toMatchObject({ player: o.player, extra: true });
        seen++;
      }
      const per = new Map<number, number>();
      for (const o of evs(r, 'overcharge')) per.set(o.player, (per.get(o.player) ?? 0) + 1);
      for (const v of per.values()) expect(v).toBe(1);
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('concurrent boards: one window holds one acting agent per racing board and they resolve together', () => {
    const m = g.createMatch({ seed: 3, modeId: 'cup36', participants: lineup('cup36', 3) }) as GameMatch & { actingSlots(): number[] };
    m.advance();
    const acting = m.actingSlots();
    expect(acting.length).toBe(6);
    const obs = acting.map((s) => m.observe(s) as any);
    expect(new Set(obs.map((o) => o.board)).size).toBe(6);
    expect(obs.every((o) => o.your_turn && o.dice.move >= 1 && o.dice.move <= 6)).toBe(true);
    const idle = Array.from({ length: 36 }, (_, i) => i).find((s) => !acting.includes(s))!;
    expect((m.observe(idle) as any).your_turn).toBe(false);
    expect(m.submit(idle, { choice: 'move' })).toMatchObject({ ok: false, error: expect.stringMatching(/not your turn/) });
    for (const s of acting.slice(0, 3)) expect(m.submit(s, { choice: 'move' })).toEqual({ ok: true });
    m.closeWindow();
    const evs0 = m.drainEvents();
    const moves = evs0.filter((e) => e.type === 'move') as any[];
    expect(new Set(moves.map((e) => e.board)).size).toBeGreaterThanOrEqual(5);
    expect(moves.filter((e) => !e.fallback).length).toBe(3);
    const r = m.finish();
    expect(r.windows[0].fallback.length).toBe(3);
    expect(Object.keys(r.windows[0].actions).length).toBe(6);
    expect(r.windows.some((w) => Object.keys(w.actions).length >= 4)).toBe(true);
    const roll = r.frames.find((f) => f[36 * PC_FRAME_STRIDE + PcGlobal.Phase] === 1)!;
    for (let b = 0; b < 6; b++) {
      expect(roll[36 * PC_FRAME_STRIDE + PcGlobal.Move + b]).toBeGreaterThan(0);
      expect(roll[36 * PC_FRAME_STRIDE + PcGlobal.Colour + b]).toBeGreaterThanOrEqual(0);
      expect(roll[36 * PC_FRAME_STRIDE + PcGlobal.Actor + b]).toBeGreaterThanOrEqual(0);
    }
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

  it('observation and legal actions describe the turn; every option previews the real result', () => {
    const m = g.createMatch({ seed: 12, modeId: 'ffa6', participants: lineup('ffa6', 12) }) as GameMatch & { actingSlots(): number[]; boards: PcBoard[] };
    for (let i = 0; i < 40 && !m.done; i++) {
      m.advance();
      const [s] = m.actingSlots();
      const o = m.observe(s) as any, l = m.legalActions(s) as any;
      expect(o.your_turn).toBe(true);
      expect(o.track.lanes.length).toBe(6);
      expect(o.track.lanes.every((x: any) => x.tiles.length === o.stage.lap)).toBe(true);
      expect(o.players.length).toBe(6);
      expect(o.options.length).toBe(l.options.length);
      expect(l.choices.length).toBe(l.options.length);
      expect(o.you.need.length).toBe(Object.values(o.you.tray).filter((x) => x === 0).length);
      for (const opt of l.options) {
        const act = opt.side ? { choice: opt.choice, side: opt.side } : { choice: opt.choice };
        expect(parsePrismAction(act, m.boards[o.board], m.boards[o.board].actor).ok).toBe(true);
      }
      const pick = l.options[i % l.options.length];
      const act = pick.side ? { choice: pick.choice, side: pick.side } : { choice: pick.choice };
      expect(m.submit(s, act)).toEqual({ ok: true });
      m.closeWindow();
      const me = m.boards[o.board].agents.find((a) => a.slot === s)!;
      if (!me.finished) expect([me.lane, me.index]).toEqual([pick.ends.lane, pick.ends.index]);
      else expect(pick.finishes).toBe(true);
    }
    const r = m.finish();
    expect(r.result.placements.length).toBe(6);
  });
});

describe('prismcircuit: simulation sweep (fairness, length, no stuck states)', () => {
  const sweep = (mode: string, count: number) => {
    const n = SIZE[mode];
    const seatWins = new Array(n).fill(0), laneWins = new Array(6).fill(0), presetWins: Record<string, number> = {}, presetSeats: Record<string, number> = {};
    let dur = 0, maxDur = 0, windows = 0, maxWindows = 0, caps = 0;
    for (let s = 1; s <= count; s++) {
      const parts = lineup(mode, s, (i) => PRISM_PRESET_IDS[(i + s) % 4]);
      const m = g.createMatch({ seed: s * 2654435761 >>> 0, modeId: mode, participants: parts });
      const r = play(m);
      expect(m.done).toBe(true);
      expect([...r.result.placements].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
      expect(Number.isFinite(r.result.duration)).toBe(true);
      if (s % 10 === 1) expect(r.frames.every((f) => f.length === n * PC_FRAME_STRIDE + PC_GLOBAL_FIELDS && f.every(Number.isFinite))).toBe(true);
      const w = r.result.placements.indexOf(1);
      seatWins[w]++;
      if (n <= 6) { const st = (r as any).prism.stages[0]; laneWins[st.lanes_of[0][st.boards[0].indexOf(w)]]++; }
      presetWins[PRISM_PRESET_IDS[(w + s) % 4]] = (presetWins[PRISM_PRESET_IDS[(w + s) % 4]] ?? 0) + 1;
      parts.forEach((_, i) => (presetSeats[PRISM_PRESET_IDS[(i + s) % 4]] = (presetSeats[PRISM_PRESET_IDS[(i + s) % 4]] ?? 0) + 1));
      dur += r.result.duration; maxDur = Math.max(maxDur, r.result.duration);
      windows += r.windows.length; maxWindows = Math.max(maxWindows, r.windows.length);
      if (r.result.reason === 'cap') caps++;
    }
    const share = (x: number) => Math.round((1000 * x) / count) / 10;
    const presetShare = Object.fromEntries(PRISM_PRESET_IDS.map((p) => [p, share(presetWins[p] ?? 0)]));
    const presetRatio = Object.fromEntries(PRISM_PRESET_IDS.map((p) => [p, Math.round(100 * ((presetWins[p] ?? 0) / count) / ((presetSeats[p] ?? 1) / (count * n))) / 100]));
    console.log(`[prismcircuit ${mode}] ${count} matches: avg ${Math.round(dur / count)} s (max ${Math.round(maxDur)} s), ${Math.round(windows / count)} windows (max ${maxWindows}), cap endings ${share(caps)}%; seat win % ${JSON.stringify(seatWins.map(share))}; lane win % ${JSON.stringify(laneWins.map(share))}; preset win % ${JSON.stringify(presetShare)}; preset win vs seat share ${JSON.stringify(presetRatio)}`);
    return { seatWins, laneWins, presetWins, presetRatio, avg: dur / count, maxDur, caps, maxWindows };
  };

  it('ffa6 x 300: fair seats, lanes and presets, 4 to 6 minutes', () => {
    const r = sweep('ffa6', 300);
    for (const w of r.seatWins) expect(w / 300).toBeLessThan(0.27);
    for (const w of r.laneWins) { expect(w / 300).toBeLessThan(0.27); expect(w / 300).toBeGreaterThan(0.08); }
    for (const p of PRISM_PRESET_IDS) { expect(r.presetRatio[p]).toBeGreaterThan(0.6); expect(r.presetRatio[p]).toBeLessThan(1.5); }
    expect(r.avg).toBeGreaterThan(220);
    expect(r.avg).toBeLessThan(380);
    expect(r.maxDur).toBeLessThan(900);
    expect(r.maxWindows).toBeLessThan(200);
    expect(r.caps / 300).toBeLessThan(0.1);
  }, 240_000);

  it('1v1 x 200: neither seat nor lane dominates, 2 to 4 minutes', () => {
    const r = sweep('1v1', 200);
    for (const w of r.seatWins) expect(w / 200).toBeLessThan(0.62);
    for (const lane of [2, 3]) expect(r.laneWins[lane] / 200).toBeLessThan(0.62);
    for (const p of PRISM_PRESET_IDS) { expect(r.presetRatio[p]).toBeGreaterThan(0.55); expect(r.presetRatio[p]).toBeLessThan(1.5); }
    expect(r.avg).toBeGreaterThan(110);
    expect(r.avg).toBeLessThan(240);
    expect(r.caps / 200).toBeLessThan(0.1);
  }, 240_000);

  it('cup36 x 120: always completes in a bounded time, no seat or preset dominates', () => {
    const r = sweep('cup36', 120);
    for (const w of r.seatWins) expect(w).toBeLessThanOrEqual(12);
    for (const p of PRISM_PRESET_IDS) expect((r.presetWins[p] ?? 0) / 120).toBeLessThan(0.45);
    expect(r.avg).toBeGreaterThan(540);
    expect(r.avg).toBeLessThan(960);
    expect(r.maxDur).toBeLessThan(1400);
  }, 300_000);
});
