/** PROXPLAY TURBO DRIFT · GameMatch: a window every 2.5 s, 20 Hz replay frames, placements, points & stats. */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r2, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { TURBO_START_T, TURBO_TIME_LIMIT, TURBO_VENUE_IDS, TURBO_WINDOW_SEC, toKart, toTurboStrategy } from './catalog';
import { DEFAULT_ACTION, TurboSim, createWorld, laneOf, strategyAction, type Kart } from './engine';
import { LANE_W, cornersAhead } from './track';
import { TURBO_FRAME_STRIDE, TURBO_REPLAY_HZ, TURBO_RULES_VERSION } from './types';
import type { TurboAction, TurboLane, TurboVenueId } from './types';

export const TURBO_LANES: TurboLane[] = [-1, 0, 1, 'inside', 'outside', 'draft', 'block', 'hold'];
const STEPS_PER_WINDOW = Math.round(TURBO_WINDOW_SEC * 60);
const FRAME_EVERY = 60 / TURBO_REPLAY_HZ;

export function validateTurboAction(raw: unknown, ctx: { charges: number }): { ok: true; action: TurboAction } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object like {"lane":"inside","throttle":1,"boost":false,"drift":true,"hazard":false}' };
  const uk = unknownKeys(raw, ['lane', 'throttle', 'boost', 'drift', 'hazard']);
  if (uk) return { ok: false, error: uk };
  if (raw.lane === undefined) return { ok: false, error: 'lane is required: -1|0|1 (left, centre, right) or "inside"|"outside"|"draft"|"block"|"hold"' };
  if (!(TURBO_LANES as unknown[]).includes(raw.lane)) return { ok: false, error: `lane must be one of ${TURBO_LANES.map((l) => JSON.stringify(l)).join('|')}` };
  let throttle = 1;
  if (raw.throttle !== undefined) {
    if (typeof raw.throttle !== 'number' || !Number.isFinite(raw.throttle) || raw.throttle < 0 || raw.throttle > 1) return { ok: false, error: 'throttle must be a number in 0..1' };
    throttle = raw.throttle;
  }
  for (const k of ['boost', 'drift', 'hazard'] as const) if (raw[k] !== undefined && typeof raw[k] !== 'boolean') return { ok: false, error: `${k} must be a boolean` };
  if (raw.hazard === true && ctx.charges <= 0) return { ok: false, error: 'hazard: no ion mine charges left (set hazard false)' };
  return { ok: true, action: { lane: raw.lane as TurboLane, throttle, boost: raw.boost === true, drift: raw.drift !== false, hazard: raw.hazard === true } };
}

export class TurboMatch implements GameMatch {
  readonly hz = TURBO_REPLAY_HZ;
  readonly stride = TURBO_FRAME_STRIDE;
  private sim: TurboSim;
  private venue: TurboVenueId;
  private drng: Rng[];
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private nextWindowStep = 0;
  private pending = new Map<number, TurboAction>();
  private windows: GameReplay['windows'] = [];
  private extra = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private replay: GameReplay | null = null;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    if (cfg.participants.length < 2) throw new Error('turbodrift requires at least 2 participants');
    if (cfg.participants.length > 8) throw new Error('turbodrift supports at most 8 karts');
    const seed = cfg.seed >>> 0;
    this.venue = (TURBO_VENUE_IDS.includes(cfg.venue as TurboVenueId) ? cfg.venue : TURBO_VENUE_IDS[seed % TURBO_VENUE_IDS.length]) as TurboVenueId;
    const w = createWorld(seed, this.venue, cfg.participants.map((p) => ({ name: p.name, team: p.team | 0, cfg: toKart(p.loadout), strat: toTurboStrategy(p.strategy) })));
    this.sim = new TurboSim(w);
    this.drng = cfg.participants.map((_, i) => mulberry32((seed * 2654435761 + (i + 1) * 0x9e3779b9 + 0x7d) >>> 0));
    this.frames.push(this.sim.frame());
  }

  get done() { return this.sim.ended !== null; }
  get time() { return r3(this.sim.w.t); }
  get window() { return this.win; }

  advance(): void {
    if (this.win || this.done) return;
    const w = this.sim.w;
    while (!this.done && w.step < this.nextWindowStep) {
      this.sim.step();
      if (w.step % FRAME_EVERY === 0 || this.done) this.frames.push(this.sim.frame());
    }
    if (this.done) return;
    this.win = { index: this.winIndex, gameTime: r3(w.t) };
    this.pending.clear();
    this.extra.push({ t: r3(w.t), type: 'window', index: this.winIndex });
  }

  private pub(me: Kart, c: Kart) {
    const w = this.sim.w;
    return {
      slot: c.idx, name: c.name, team: c.team, chassis: c.cfg.chassis, position: this.sim.posOf(c.idx),
      lap: Math.min(w.track.laps, c.lapsDone + 1), finished: c.finished,
      distDelta: r2(c.dist - me.dist), gapSec: r2(this.sim.gapOf(c) - this.sim.gapOf(me)),
      lane: laneOf(c.d), d: r2(c.d), speed: r2(c.v), boost: r2(c.boost), boosting: c.boosting, drafting: c.drafting,
      spun: c.spinT > 0, hazards: c.charges,
    };
  }

  observe(slot: number): Record<string, unknown> {
    const w = this.sim.w;
    const me = w.karts[slot];
    if (!me) return { error: 'unknown slot' };
    const tr = w.track;
    const L = tr.length;
    const lapDist = ((me.dist % L) + L) % L;
    const others = w.karts.filter((k) => k !== me);
    const ahead = others.filter((k) => !k.finished && k.dist > me.dist).sort((a, b) => a.dist - b.dist)[0];
    const behind = others.filter((k) => !k.finished && k.dist < me.dist).sort((a, b) => b.dist - a.dist)[0];
    const upcoming = cornersAhead(tr, me.dist, 400, 3).map((c) => ({
      in: r2(c.in), direction: c.corner.dir > 0 ? 'right' : 'left', insideLane: c.corner.dir, minRadius: c.corner.minRadius,
      angleDeg: Math.round((c.corner.angle * 180) / Math.PI), length: ((c.corner.end - c.corner.start + L) % L),
    }));
    const hazards = w.hazards.map((hz) => {
      const rel = ((hz.dist - me.dist) % L + L) % L;
      const ahead2 = rel > L / 2 ? rel - L : rel;
      return { id: hz.id, distAhead: r2(ahead2), lane: laneOf(hz.d), d: r2(hz.d), owner: hz.owner, expiresIn: r2(Math.max(0, 25 - (w.t - hz.t))) };
    }).filter((h) => Math.abs(h.distAhead) < 200);
    return {
      game: 'turbodrift', mode: this.cfg.modeId, venue: this.venue, t: r3(w.t), window: this.win?.index ?? null, windowSec: TURBO_WINDOW_SEC,
      phase: !w.started ? 'grid' : me.finished ? 'finished' : 'racing', startAt: TURBO_START_T, timeLimit: TURBO_TIME_LIMIT,
      track: { id: tr.id, label: tr.label, length: L, laps: tr.laps, laneWidth: LANE_W, lanes: [-1, 0, 1] },
      you: {
        slot, name: me.name, team: me.team, chassis: me.cfg.chassis, position: this.sim.posOf(slot), of: w.karts.length,
        lap: Math.min(tr.laps, me.lapsDone + 1), lapsTotal: tr.laps, finalLap: me.lapsDone >= tr.laps - 1,
        dist: r2(me.dist), lapDist: r2(lapDist), raceRemaining: r2(Math.max(0, tr.laps * L - me.dist)),
        lane: laneOf(me.d), d: r2(me.d), speed: r2(me.v), topSpeed: me.st.vmax, boost: r3(me.boost),
        boosting: me.boosting, drifting: me.drifting, drafting: me.drafting, spun: me.spinT > 0, hazards: me.charges,
        gapToLeader: r2(this.sim.gapOf(me)), lastLap: me.lastLap > 0 ? r3(me.lastLap) : null, bestLap: me.bestLap > 0 ? r3(me.bestLap) : null,
        finished: me.finished, eliminated: me.finished, currentAction: me.act, preset: me.strat.preset,
      },
      ahead: ahead ? this.pub(me, ahead) : null,
      behind: behind ? this.pub(me, behind) : null,
      rivals: others.map((k) => this.pub(me, k)),
      upcoming,
      hazards,
      standings: [...w.order],
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    const me = this.sim.w.karts[slot];
    const charges = me?.charges ?? 0;
    return {
      lane: [...TURBO_LANES], throttle: { min: 0, max: 1 }, boost: [true, false], drift: [true, false], hazard: charges > 0 ? [true, false] : [false],
      hazardCharges: charges,
      example: { lane: 'inside', throttle: 1, boost: (me?.boost ?? 0) > 0.3, drift: true, hazard: false },
    };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision window is open' };
    const w = this.sim.w;
    if (!Number.isInteger(slot) || slot < 0 || slot >= w.karts.length) return { ok: false, error: 'unknown slot' };
    if (w.karts[slot].finished) return { ok: false, error: 'you already finished the race' };
    const v = validateTurboAction(raw, { charges: w.karts[slot].charges });
    if (!v.ok) return v;
    this.pending.set(slot, v.action);
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win) return;
    const w = this.sim.w;
    const actions: Record<number, unknown> = {};
    const fallback: number[] = [];
    for (const k of w.karts) {
      // builtin decision always computed (fixed rng consumption → submissions never shift other streams)
      const auto = strategyAction(w, k, this.drng[k.idx]);
      if (k.finished) { k.act = { ...DEFAULT_ACTION, drift: false }; continue; }
      const sub = this.pending.get(k.idx);
      if (sub) k.act = sub; else { k.act = auto; fallback.push(k.idx); }
      k.holdD = laneOf(k.d) * LANE_W;
      actions[k.idx] = k.act;
      if (k.act.hazard) this.sim.dropMine(k);
    }
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions, fallback });
    this.win = null;
    this.winIndex++;
    this.nextWindowStep = w.step + STEPS_PER_WINDOW;
    this.pending.clear();
  }

  frame(): number[] { return this.sim.frame(); }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] {
    const a = this.sim.pending as GameEvent[];
    this.sim.pending = [];
    return [...a, ...this.extra.drain()].sort((x, y) => x.t - y.t);
  }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.done && guard++ < 10000) { this.advance(); if (this.win) this.closeWindow(); }
    const w = this.sim.w;
    const ks = w.karts;
    const n = ks.length;
    const tr = w.track;
    // placements: finishers by time, then by distance covered (ties share a place)
    const score = ks.map((k) => (k.finished ? 1e7 - k.finishT : k.dist));
    const placements = ks.map((_, i) => 1 + score.filter((s) => s > score[i] + 1e-9).length);
    const points = placements.map((p) => n - p + 1);
    const nTeams = Math.max(...ks.map((k) => k.team)) + 1;
    const teamScores = Array.from({ length: nTeams }, (_, t) => ks.filter((k) => k.team === t).reduce((a, k) => a + points[k.idx], 0));
    const teamMode = w.teams < n;
    let winnerTeam: number | null = null;
    if (teamMode) {
      const best = Math.max(...teamScores);
      const top = teamScores.map((s, t) => (s === best ? t : -1)).filter((t) => t >= 0);
      winnerTeam = top.length === 1 ? top[0] : ks[ks.findIndex((_, i) => placements[i] === 1)].team;
    } else {
      const firsts = ks.filter((_, i) => placements[i] === 1);
      winnerTeam = firsts.length === 1 ? firsts[0].team : null;
    }
    const teamPlace = teamMode ? teamScores.map((s) => 1 + teamScores.filter((o) => o > s).length) : null;
    const finalPlacements = teamMode ? ks.map((k) => teamPlace![k.team]) : placements;
    const reason = winnerTeam === null ? 'draw' : this.sim.ended ?? 'race-complete';
    const stats = ks.map((k, i) => ({
      chassis: k.cfg.chassis, place: placements[i], points: points[i], finished: k.finished,
      raceTime: k.finished ? r3(k.finishT - TURBO_START_T) : -1, bestLap: k.bestLap > 0 ? r3(k.bestLap) : -1,
      laps: Math.min(tr.laps, k.lapsDone), distance: r2(Math.max(0, k.dist)), overtakes: k.overtakes, timesPassed: k.passed,
      boostUsed: r2(k.boostUsed), boostTime: r2(k.boostTime), boostFinalLap: r2(k.boostFinalLap), boostAtFinalLap: r3(Math.max(0, k.boostAtFinalLap)),
      driftTime: r2(k.driftTime), draftTime: r2(k.draftTime), bumps: k.bumps, spins: k.spins,
      minesDropped: k.hazardsDropped, minesHit: k.hazardsHit, minesLanded: k.hazardsLanded,
      laneChanges: k.laneChanges, leadTime: r2(k.leadLaps), topSpeed: r2(k.topSpeed), avgSpeed: r3(k.steps ? k.speedSum / k.steps : 0),
      fallbackWindows: this.windows.filter((wd) => wd.fallback.includes(i)).length,
    }));
    const stateStr = [r3(w.t), reason, winnerTeam, ...ks.map((k) => `${r3(k.dist)},${r3(k.d)},${r3(k.v)},${r3(k.finishT)},${k.charges}`), this.sim.events.length].join('|');
    const events = [...(this.sim.events as GameEvent[]), ...this.extra.all].sort((a, b) => a.t - b.t);
    this.replay = {
      game: 'turbodrift', rulesVersion: TURBO_RULES_VERSION, modeId: this.cfg.modeId, venue: this.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: ks[i].team, kind: p.kind, loadout: ks[i].cfg })),
      hz: TURBO_REPLAY_HZ, stride: TURBO_FRAME_STRIDE, frames: this.frames.all, events,
      highlights: this.sim.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam, reason, placements: finalPlacements, teamScores, duration: r3(w.t), stats, checksum: fnv1a(stateStr) },
    };
    Object.assign(this.replay, { track: { id: tr.id, length: tr.length, laps: tr.laps, startAt: TURBO_START_T }, racePlacements: placements });
    return this.replay;
  }
}
