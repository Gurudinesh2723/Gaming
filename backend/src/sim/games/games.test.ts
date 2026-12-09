import { SC_FRAME_STRIDE, SC_GLOBAL_FIELDS } from './survivalcrown';
import { CG_FRAME_STRIDE, CG_GLOBAL_FIELDS } from './chaosgames';
import { describe, expect, it } from 'vitest';
import { EP_FRAME_STRIDE, EP_GLOBAL_FIELDS } from './escapeprotocol';
import { GAMES, GAME_IDS } from './index';
import type { GameId } from './types';
import { houseLineup, play } from './test-helpers';
import { FRAME_STRIDE } from '../types';
import { SMASH_FRAME_STRIDE } from './smash/types';
import { KNOCKOUT_FRAME_STRIDE, KNOCKOUT_GLOBAL_FIELDS } from './knockout/types';
import { STACKDOWN_FRAME_STRIDE, STACKDOWN_GLOBAL_FIELDS } from './stackdown/types';
import type { GameMatch } from './types';
import { TURBO_FRAME_STRIDE } from './turbodrift/types';
import { TANKRIOT_FRAME_STRIDE, TANKRIOT_GLOBAL_FIELDS } from './tankriot/types';
import { CHESS_FRAME_STRIDE, CHESS_GLOBAL_FIELDS } from './chess/types';
import { DOTS_FRAME_STRIDE, DOTS_SIZES, dotsFrameLength } from './dotsboxes/types';
import { CRICKET_FRAME_STRIDE, CRICKET_GLOBAL_FIELDS } from './cricket/types';
import { POKER_FRAME_STRIDE, POKER_GLOBAL_FIELDS } from './poker/types';
import { QUADDROP_FRAME_STRIDE, QUADDROP_GLOBAL_FIELDS, QD_BOARDS } from './quaddrop/types';
import { FLEETSTRIKE_FRAME_STRIDE, FLEETSTRIKE_GLOBAL_FIELDS } from './fleetstrike/types';
import { CHAINBURST_FRAME_STRIDE, CHAINBURST_GLOBAL_FIELDS, chainburstGridFor } from './chainburst/types';
import { CHAOSRUN_FRAME_STRIDE, CHAOSRUN_GLOBAL_FIELDS } from './chaosrun/types';
import { CORERUN_FRAME_STRIDE, CORERUN_HEADER } from './corerun/types';
import { KR_FRAME_STRIDE, KR_GLOBAL_FIELDS, KR_PROJ_FIELDS, KR_PROJ_SLOTS } from './kartriot/types';
import { SR_FRAME_STRIDE, SR_GLOBAL_FIELDS } from './spirerings/types';
import { PC_FRAME_STRIDE, PC_GLOBAL_FIELDS } from './prismcircuit/types';
import { SI_FRAME_STRIDE, SI_GLOBAL_FIELDS } from './stormisle/types';
import { RELICRUSH_FRAME_STRIDE, RELICRUSH_GLOBAL_FIELDS } from './relicrush/types';
import { FL_FRAME_STRIDE, FL_GLOBAL_FIELDS } from './freezeline/types';
/** games whose sample policy plays the engine's legal example (cricket depends on the role, poker is turn based) */
const LEGAL_POLICY = new Set<string>(['relicrush', 'prismcircuit', 'spirerings', 'corerun', 'chainburst', 'quaddrop', 'fleetstrike', 'chess', 'dotsboxes', 'stackdown', 'cricket', 'poker', 'tankriot']);
/** turn based games: only some windows belong to slot 0 (chaosrun: eliminated runners stop planning) */
const TURN_BASED = new Set<string>(['relicrush', 'freezeline', 'stormisle', 'prismcircuit', 'spirerings', 'chaosgames', 'escapeprotocol', 'survivalcrown', 'corerun', 'chaosrun', 'chainburst', 'quaddrop', 'fleetstrike', 'chess', 'dotsboxes', 'stackdown', 'poker', 'tankriot']);
/** stackdown is turn based: the sample policy plays the engine's legal example when it is the slot's turn */
const policyFor = (id: GameId) => (s: number, w: number, m: GameMatch) => (id === 'stackdown' || LEGAL_POLICY.has(id) ? (m.legalActions(s).example ?? undefined) : SAMPLE_ACTION[id](s, w));
const mine = (id: GameId, ws: { actions: Record<number, unknown> }[]) => (id === 'stackdown' || TURN_BASED.has(id) ? ws.filter((w) => 0 in w.actions) : ws);

const SAMPLE_ACTION: Record<GameId, (slot: number, win: number) => unknown> = {
  relicrush: (_s, w) => ({ lane: (['left', 'center', 'right'] as const)[w % 3] }),
  corerun: () => ({ tile: 0 }),
  spirerings: (_s, w) => ({ dir: w % 2 ? 'cw' : 'ccw', rotate: null, card: null }),
  prismcircuit: () => ({ choice: 'move' }),
  freezeline: (_s, w) => ({ pace: (['walk', 'jog', 'sprint'] as const)[w % 3], brake: (['cue', 'early', 'late'] as const)[w % 3], restart: w % 2 ? 'chime' : 'light' }),
  stormisle: (_s, w) => ({ goto: [(w % 5) * 8 - 16, (w % 3) * 8 - 8], stance: (['fight', 'loot', 'hide', 'flee'] as const)[w % 4], target: null, use: 'none' }),
  kartriot: (_s, w) => ({ goto: [(w % 5) * 6 - 12, (w % 3) * 6 - 6], throttle: 1, fire: w % 2 === 0 ? 'auto' : 'hold' }),
  chaosgames: (_s, w) => ({ goto: [(w % 5) - 2, 10 + w], auto_jump: true, jump: w % 4 === 0, dive: w % 9 === 0, push: false }),
  escapeprotocol: (_s, w) => ({ move: ([[1, 0], [0, 1], [-1, 0], [0, -1]] as [number, number][])[w % 4], interact: w % 3 === 0 }),
  survivalcrown: (_s, w) => ({ goto: [(w % 5) * 3 - 6, (w % 3) * 4 - 4], aim: null, fire: w % 2 === 0, use: w % 7 === 0 ? 'dash' : 'none' }),
  quaddrop: (_s, w) => ({ type: 'drop', column: w % 7 }),
  chainburst: (_s, w) => ({ cell: [w % 6, 0] }),
  chaosrun: (_s, w) => ({ lane: ([-0.8, 0.5, 0, 0.9] as const)[w % 4], pace: w % 3 ? 'sprint' : 'go', ability: (['dash', 'jump', 'shield'] as const)[w % 3] }),
  fleetstrike: (_s, w) => ({ type: 'fire', x: w % 10, y: Math.floor(w / 10) % 10 }),
  turbodrift: (_s, w) => ({ lane: ([-1, 'inside', 'draft', 1, 'block'] as const)[w % 5], throttle: 0.95, boost: w % 3 === 0, drift: w % 2 === 0 }),
  tankriot: (_s, w) => ({ move: 0, weapon: 'shell', angle: 40 + (w % 5) * 10, power: 70 }),
  chess: () => ({ move: 'e2e4' }),
  dotsboxes: (_s, w) => ({ line: `h-0-${w % 5}` }),
  spin: (_s, w) => ({ stance: (['attack', 'defend', 'conserve', 'evade', 'ring-control'] as const)[w % 5] }),
  smash: (_s, w) => ({ maneuver: (['ram', 'circle', 'evade', 'defend', 'ram'] as const)[w % 5], throttle: 0.9, boost: w % 2 === 0, brace: w % 3 === 0 }),
  stackdown: (_s, w) => (w % 2 ? { type: 'draw' } : { type: 'pass' }),
  cricket: (_s, w) => ({ shot: (['drive', 'loft', 'slog'] as const)[w % 3] }),
  poker: () => ({ action: 'call' }),
  knockout: (_s, w) => ({ move: (['jab', 'cross', 'block', 'hook', 'dodge', 'uppercut', 'clinch', 'recover'] as const)[w % 8], target: w % 3 ? 'head' : 'body' }),
};

const STRIDE: Record<GameId, number> = { relicrush: RELICRUSH_FRAME_STRIDE, freezeline: FL_FRAME_STRIDE, stormisle: SI_FRAME_STRIDE, prismcircuit: PC_FRAME_STRIDE, spirerings: SR_FRAME_STRIDE, kartriot: KR_FRAME_STRIDE, chaosgames: CG_FRAME_STRIDE, escapeprotocol: EP_FRAME_STRIDE, survivalcrown: SC_FRAME_STRIDE, corerun: CORERUN_FRAME_STRIDE, chaosrun: CHAOSRUN_FRAME_STRIDE, chainburst: CHAINBURST_FRAME_STRIDE, quaddrop: QUADDROP_FRAME_STRIDE, fleetstrike: FLEETSTRIKE_FRAME_STRIDE, turbodrift: TURBO_FRAME_STRIDE, tankriot: TANKRIOT_FRAME_STRIDE, chess: CHESS_FRAME_STRIDE, dotsboxes: DOTS_FRAME_STRIDE, spin: FRAME_STRIDE, smash: SMASH_FRAME_STRIDE, knockout: KNOCKOUT_FRAME_STRIDE, stackdown: STACKDOWN_FRAME_STRIDE, cricket: CRICKET_FRAME_STRIDE, poker: POKER_FRAME_STRIDE };

describe('GAMES registry & contract', () => {
  it('exposes spin, smash, knockout with complete GameDefs', () => {
    expect(GAME_IDS).toEqual(expect.arrayContaining(['turbodrift', 'chess', 'dotsboxes', 'spin', 'smash', 'knockout', 'stackdown', 'cricket', 'poker']));
    for (const id of GAME_IDS) {
      const g = GAMES[id];
      expect(g.id).toBe(id);
      expect(g.modes.length).toBeGreaterThan(0);
      expect(g.strategyPresets.length).toBeGreaterThanOrEqual(4);
      expect(g.rulesMarkdown.length).toBeGreaterThan(800);
      expect(g.rulesMarkdown).toMatch(/## Action/);
      expect(g.rulesMarkdown).toMatch(/## Observation/);
      expect(g.validateLoadout(g.defaultLoadout()).ok).toBe(true);
      expect(g.validateLoadout({ nope: 1 }).ok).toBe(false);
      expect(g.validateLoadout(null).errors.length).toBeGreaterThan(0);
      for (const p of g.strategyPresets) expect(g.defaultStrategy(p.id)).toBeTruthy();
    }
    expect(GAMES.smash.venues!.map((v) => v.id).sort()).toEqual(['asphalt', 'dunes', 'ice', 'mudpit', 'scrapyard']);
    expect(GAMES.smash.modes.map((m) => m.id)).toEqual(['1v1', 'ffa4', 'ffa6', '2v2', '3v3']);
    expect(GAMES.spin.modes.map((m) => m.id)).toEqual(['1v1', '2v2', '4v4', '5v5']);
    expect(GAMES.knockout.modes.map((m) => m.id)).toEqual(['1v1']);
  });

  it('house participants are deterministic and sized to the mode', () => {
    for (const id of GAME_IDS) {
      const g = GAMES[id];
      for (const m of g.modes) {
        const a = g.houseParticipants(m.id, 1, 99), b = g.houseParticipants(m.id, 1, 99);
        expect(a).toEqual(b);
        expect(a.length).toBe(m.perTeam);
        for (const p of a) { expect(p.team).toBe(1); expect(p.kind).toBe('house'); expect(g.validateLoadout(p.loadout).ok).toBe(true); }
      }
    }
  });

  for (const id of GAME_IDS) {
    describe(id, () => {
      const g = GAMES[id];
      it('every mode completes with finite frames, consistent stride and sane result', () => {
        for (const mode of g.modes) {
          const parts = houseLineup(g, mode.id, 3);
          const r = play(g.createMatch({ seed: 1234, modeId: mode.id, participants: parts }));
          expect(r.game).toBe(id);
          expect(r.stride).toBe(STRIDE[id]);
          expect(r.frames.length).toBeGreaterThan(30);
          const len = id === 'relicrush' ? parts.length * r.stride + RELICRUSH_GLOBAL_FIELDS : id === 'freezeline' ? parts.length * r.stride + FL_GLOBAL_FIELDS : id === 'stormisle' ? parts.length * r.stride + SI_GLOBAL_FIELDS : id === 'prismcircuit' ? parts.length * r.stride + PC_GLOBAL_FIELDS : id === 'spirerings' ? parts.length * r.stride + SR_GLOBAL_FIELDS : id === 'kartriot' ? parts.length * r.stride + KR_GLOBAL_FIELDS + KR_PROJ_SLOTS * KR_PROJ_FIELDS : id === 'chaosgames' ? parts.length * r.stride + CG_GLOBAL_FIELDS : id === 'escapeprotocol' ? parts.length * r.stride + EP_GLOBAL_FIELDS : id === 'survivalcrown' ? parts.length * r.stride + SC_GLOBAL_FIELDS : id === 'corerun' ? parts.length * r.stride + CORERUN_HEADER : id === 'chaosrun' ? parts.length * r.stride + CHAOSRUN_GLOBAL_FIELDS : id === 'chainburst' ? parts.length * r.stride + CHAINBURST_GLOBAL_FIELDS + chainburstGridFor(parts.length).rows * chainburstGridFor(parts.length).cols : id === 'quaddrop' ? parts.length * r.stride + QUADDROP_GLOBAL_FIELDS + QD_BOARDS[mode.id].cols * QD_BOARDS[mode.id].rows : id === 'fleetstrike' ? parts.length * r.stride + FLEETSTRIKE_GLOBAL_FIELDS : id === 'tankriot' ? parts.length * r.stride + TANKRIOT_GLOBAL_FIELDS : id === 'chess' ? 2 * CHESS_FRAME_STRIDE + CHESS_GLOBAL_FIELDS : id === 'dotsboxes' ? dotsFrameLength(parts.length, DOTS_SIZES[mode.id].rows, DOTS_SIZES[mode.id].cols) : id === 'cricket' ? 2 * CRICKET_FRAME_STRIDE + CRICKET_GLOBAL_FIELDS : id === 'poker' ? parts.length * r.stride + POKER_GLOBAL_FIELDS : id === 'knockout' ? 2 * KNOCKOUT_FRAME_STRIDE + KNOCKOUT_GLOBAL_FIELDS : id === 'stackdown' ? parts.length * r.stride + STACKDOWN_GLOBAL_FIELDS : parts.length * r.stride;
          expect(r.frames.every((f) => f.length === len && f.every((v) => Number.isFinite(v)))).toBe(true);
          expect(r.result.placements.length).toBe(parts.length);
          expect(r.result.stats.length).toBe(parts.length);
          expect(r.result.duration).toBeGreaterThan(0);
          expect(r.participants.length).toBe(parts.length);
          expect(r.windows.length).toBeGreaterThan(0);
          for (const s of r.result.stats) for (const v of Object.values(s)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
          expect(JSON.parse(JSON.stringify(r)).result.checksum).toBe(r.result.checksum);
        }
      });

      it('is deterministic: same seed + same actions ⇒ same checksum, frames and windows', () => {
        const mode = g.modes[0].id;
        const run = () => {
          const parts = houseLineup(g, mode, 5);
          parts[0] = { ...parts[0], kind: 'external' };
          return play(g.createMatch({ seed: 777, modeId: mode, participants: parts }), policyFor(id), [0]);
        };
        const a = run(), b = run();
        expect(a.result.checksum).toBe(b.result.checksum);
        expect(a.frames).toEqual(b.frames);
        expect(a.windows).toEqual(b.windows);
        expect(a.events.length).toBe(b.events.length);
        const c = play(g.createMatch({ seed: 778, modeId: mode, participants: houseLineup(g, mode, 5) }));
        expect(c.result.checksum).not.toBe(a.result.checksum);
      });

      it('missing submissions fall back to the builtin strategy (identical to an all-builtin run)', () => {
        const mode = g.modes[0].id;
        const parts = houseLineup(g, mode, 8);
        const ext = parts.map((p, i) => (i === 0 ? { ...p, kind: 'external' as const } : p));
        const a = play(g.createMatch({ seed: 4242, modeId: mode, participants: ext }));
        const b = play(g.createMatch({ seed: 4242, modeId: mode, participants: parts }));
        // poker: a missed external window checks when free, else folds (owner rule), so it differs from the preset
        if (id !== 'poker') expect(a.result.checksum).toBe(b.result.checksum);
        expect(mine(id, a.windows).every((w) => (w as any).fallback.includes(0))).toBe(true);
        expect(a.result.stats[0].fallbackWindows).toBe(mine(id, a.windows).length);
        // and submitting actions changes the outcome / is recorded as non-fallback
        const c = play(g.createMatch({ seed: 4242, modeId: mode, participants: ext }), policyFor(id), [0]);
        expect(mine(id, c.windows).every((w) => !(w as any).fallback.includes(0))).toBe(true);
        expect(c.result.checksum).not.toBe(a.result.checksum);
      });

      it('submit/legalActions/observe behave and reject bad actions with useful errors', () => {
        const mode = g.modes[0].id;
        const m = g.createMatch({ seed: 9, modeId: mode, participants: houseLineup(g, mode, 1) });
        expect(m.submit(0, SAMPLE_ACTION[id](0, 0))).toMatchObject({ ok: false }); // no window yet
        m.advance();
        expect(m.window).not.toBeNull();
        expect(m.window!.index).toBe(0);
        const obs = m.observe(0);
        expect(obs.game).toBe(id);
        expect(JSON.parse(JSON.stringify(obs))).toEqual(obs);
        // turn based engines (actingSlots) may open the first window for another slot (e.g. chess: colours by seed)
        const me = (m as { actingSlots?: () => number[] }).actingSlots?.()[0] ?? 0;
        const legal = m.legalActions(me);
        expect(legal.example).toBeTruthy();
        expect(m.submit(me, legal.example)).toEqual({ ok: true });
        for (const bad of [null, 42, 'garbage', {}, { foo: 1 }]) {
          const r = m.submit(me, bad);
          expect(r.ok).toBe(false);
          if (!r.ok) expect(r.error.length).toBeGreaterThan(8);
        }
        expect(m.submit(99, legal.example).ok).toBe(false);
        m.closeWindow();
        expect(m.window).toBeNull();
        expect(m.submit(me, legal.example).ok).toBe(false);
        const before = m.drainFrames().length;
        m.advance();
        expect(m.drainFrames().length + before).toBeGreaterThan(id === 'stormisle' ? 2 : id === 'chaosgames' || id === 'survivalcrown' || id === 'escapeprotocol' || id === 'kartriot' ? 4 : 10); // survivalcrown ticks every 0.5 s
        expect(m.drainEvents().length).toBeGreaterThan(0);
        expect(m.frame().length).toBeGreaterThan(0);
        // finish() auto-plays the rest with fallbacks
        const r = m.finish();
        expect(m.done).toBe(true);
        expect(r.result.checksum).toMatch(/^[0-9a-f]{8}$/);
        expect(m.finish()).toBe(r);
      });

      it('drained frames equal the replay frames', () => {
        const mode = g.modes[0].id;
        const m = g.createMatch({ seed: 31, modeId: mode, participants: houseLineup(g, mode, 2) });
        const got: number[][] = [];
        while (!m.done) { m.advance(); got.push(...m.drainFrames()); if (m.window) m.closeWindow(); }
        const r = m.finish();
        got.push(...m.drainFrames());
        expect(got.length).toBe(r.frames.length);
        expect(got).toEqual(r.frames);
      });
    });
  }
});

describe('window cadence', () => {
  const times = (id: GameId, mode: string) => {
    const g = GAMES[id];
    const m = g.createMatch({ seed: 11, modeId: mode, participants: houseLineup(g, mode, 4) });
    const ts: number[] = [];
    while (!m.done) { m.advance(); if (m.window) { ts.push(m.window.gameTime); expect(m.window.index).toBe(ts.length - 1); m.closeWindow(); } }
    return { ts, r: m.finish() };
  };
  it('spin opens a window every 3 s of game time', () => {
    const { ts } = times('spin', '1v1');
    expect(ts[0]).toBe(0);
    ts.forEach((t, i) => expect(t).toBeCloseTo(i * 3, 6));
  });
  it('smash opens a window every 2 s of game time', () => {
    const { ts, r } = times('smash', 'ffa4');
    ts.forEach((t, i) => expect(t).toBeCloseTo(i * 2, 6));
    expect(ts.length).toBe(Math.ceil(r.result.duration / 2 - 1e-9));
  });
  it('knockout opens one window per exchange', () => {
    const { ts, r } = times('knockout', '1v1');
    const ex = r.events.filter((e) => e.type === 'exchange');
    expect(ts.length).toBe(ex.length);
    ex.forEach((e, i) => expect(e.t).toBeCloseTo(ts[i], 6));
    for (let i = 1; i < ts.length; i++) expect(ts[i] - ts[i - 1]).toBeGreaterThanOrEqual(2 - 1e-6);
  });
});
