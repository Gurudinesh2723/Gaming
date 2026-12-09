/**
 * ESCAPE PROTOCOL GameMatch. Real time windows (GameDef.realtimeWindows): a decision tick every EP_TICK_SEC, the server
 * never waits, a submitted plan stays in effect until replaced (or EP_PLAN_TTL passes), every tick records the plan each
 * operative used, so a replay reproduces the match exactly.
 */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r2, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { EP_LAYOUT_VERSION, cellCenter, cellOf, idx, laserOn, laserToggleIn, moverClosed, moverToggleIn, Tile } from './layout';
import { epDrive } from './ai';
import { toEscapeLoadout, toEscapeStrategy } from './catalog';
import {
  EP_CAP, EP_CELL, EP_FRAME_STRIDE, EP_HACK_SEC, EP_PLAN_TTL, EP_REACH, EP_REPLAY_HZ, EP_RULES_VERSION, EP_SIGHT, EP_SIM_HZ, EP_STAGE_GOAL, EP_STAGE_LABEL, EP_TICK_SEC,
  EpPhase, EpState, type EpPlan, type EpStrategy,
} from './types';
import { EscapeWorld, NEUTRAL_PLAN, type Op } from './world';

const STEPS_PER_TICK = Math.round(EP_TICK_SEC * EP_SIM_HZ);
const FRAME_EVERY = EP_SIM_HZ / EP_REPLAY_HZ;
const PHASE = ['intro', 'countdown', 'play', 'results', 'ended'];
const KEYS = ['move', 'goto', 'interact'];
export const EP_EXAMPLE_PLAN = { goto: [2.5, -5], interact: false };

export function parseEscapePlan(raw: unknown): { ok: true; plan: EpPlan } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object (a plan) like {"goto":[2.5,-5],"interact":false}' };
  const uk = unknownKeys(raw, KEYS);
  if (uk) return { ok: false, error: uk };
  if (!KEYS.some((k) => k in raw)) return { ok: false, error: 'a plan needs at least one of move, goto, interact (for example {"goto":[2.5,-5]} or {"interact":true})' };
  const pair = (k: string, lim: number): [number, number] | null | string => {
    const v = raw[k];
    if (v === undefined || v === null) return null;
    if (!Array.isArray(v) || v.length !== 2 || v.some((x) => typeof x !== 'number' || !Number.isFinite(x) || Math.abs(x) > lim)) return `${k} must be [x, z] with numbers in -${lim}..${lim}`;
    return [r3(v[0] as number), r3(v[1] as number)];
  };
  const move = pair('move', 1), go = pair('goto', 40);
  for (const p of [move, go]) if (typeof p === 'string') return { ok: false, error: p };
  if (raw.interact !== undefined && typeof raw.interact !== 'boolean') return { ok: false, error: 'interact must be a boolean' };
  return { ok: true, plan: { move: move as [number, number] | null, goto: go as [number, number] | null, interact: raw.interact === true } };
}
const wire = (p: EpPlan) => ({ ...(p.move ? { move: p.move } : {}), ...(p.goto ? { goto: p.goto } : {}), interact: p.interact });

/** one character per cell of the operative's own memory: what it has seen so far this stage */
export function knownMap(w: EscapeWorld, o: Op): string[] {
  const L = w.L, n = L.n, rt = w.rt;
  const rows: string[] = [];
  for (let r = 0; r < n; r++) {
    let s = '';
    for (let c = 0; c < n; c++) {
      const t = L.tiles[idx(n, c, r)];
      // blueprint: structure is known from the start, contents (items, lasers, moving walls) only once seen
      // blueprint: structure is known from the start (walls, blast doors, wall mounted switches, terminals, gates);
      // contents (items, lasers, moving walls) only once seen
      if (!o.seen[idx(n, c, r)]) {
        const fixed = L.objs.find((b) => (b.kind === 'terminal' || b.kind === 'switch') && b.c === c && b.r === r);
        s += t === Tile.Wall ? '#' : t === Tile.Door ? (w.doorOpen(o, c, r) ? 'O' : 'D') : t === Tile.PlateDoor ? (rt < o.plateUntil ? 'g' : 'G') : t === Tile.Exit ? (w.exitOpen(o) ? (L.type === 'final' ? 'H' : 'E') : 'X') : fixed ? (fixed.kind === 'switch' ? 'S' : o.hacked.has(fixed.id) ? 't' : 'T') : ',';
        continue;
      }
      const obj = L.objs.find((b) => b.c === c && b.r === r);
      let ch = '.';
      if (t === Tile.Wall) ch = '#';
      else if (t === Tile.Door) ch = w.doorOpen(o, c, r) ? 'O' : 'D';
      else if (t === Tile.PlateDoor) ch = rt < o.plateUntil ? 'g' : 'G';
      else if (t === Tile.Exit) ch = w.exitOpen(o) ? (L.type === 'final' ? 'H' : 'E') : 'X';
      else if (t === Tile.Mover) ch = 'M';
      else if (obj) ch = obj.kind === 'switch' ? 'S' : obj.kind === 'keycard' ? (o.key ? '.' : 'K') : obj.kind === 'terminal' ? (o.hacked.has(obj.id) ? 't' : 'T') : obj.kind === 'cell' ? (o.cells.has(obj.id) ? '.' : 'C') : 'p';
      else if (L.lasers.some((l) => l.c === c && l.r === r)) ch = 'L';
      s += ch;
    }
    rows.push(s);
  }
  return rows;
}

export class EscapeMatch implements GameMatch {
  readonly hz = EP_REPLAY_HZ;
  readonly stride = EP_FRAME_STRIDE;
  readonly realtime = true;
  readonly w: EscapeWorld;
  private strats: EpStrategy[];
  private rngs: Rng[];
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private nextWindowStep = 0;
  private pending = new Map<number, EpPlan>();
  private windows: GameReplay['windows'] = [];
  private extra = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private replay: GameReplay | null = null;
  private fallbackCount: number[];
  private venue: string;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    if (cfg.participants.length < 2) throw new Error('escapeprotocol requires at least 2 operatives');
    if (cfg.participants.length > 16) throw new Error('escapeprotocol supports at most 16 operatives');
    const seed = cfg.seed >>> 0;
    this.w = new EscapeWorld(seed, cfg.participants.map((p) => p.name));
    cfg.participants.forEach((p, i) => { this.w.ops[i].external = p.kind === 'external'; });
    this.strats = cfg.participants.map((p) => (p.kind === 'external' ? { preset: 'methodical', skill: 0.7 } : toEscapeStrategy(p.strategy)));
    this.rngs = cfg.participants.map((_, i) => mulberry32((seed * 2654435761 + (i + 1) * 0x9e3779b9 + 0x77) >>> 0));
    this.fallbackCount = cfg.participants.map(() => 0);
    const VENUES = ['blacksite', 'neon-vault', 'skyline-dusk'];
    this.venue = VENUES.includes(cfg.venue ?? '') ? (cfg.venue as string) : VENUES[seed % VENUES.length];
    this.frames.push(this.w.frame());
  }

  get done() { return this.w.ended !== null; }
  get time() { return r3(this.w.t); }
  get window() { return this.win; }

  advance(): void {
    if (this.win || this.done) return;
    const w = this.w;
    while (!this.done && w.step < this.nextWindowStep) {
      w.tick();
      if (w.step % FRAME_EVERY === 0 || this.done) this.frames.push(w.frame());
    }
    if (this.done) return;
    this.win = { index: this.winIndex, gameTime: r3(w.t) };
    this.pending.clear();
  }

  actingSlots(): number[] { return this.win ? this.w.ops.filter((o) => o.inMatch).map((o) => o.idx) : []; }
  liveExtra(): Record<string, unknown> { const w = this.w; return { plan: w.plan, goTimes: w.goTimes, round: w.round, seed: w.seed, layoutVersion: EP_LAYOUT_VERSION, tickSec: EP_TICK_SEC, realtime: true }; }

  observe(slot: number): Record<string, unknown> {
    const w = this.w;
    const o = w.ops[slot];
    if (!o) return { error: 'unknown slot' };
    const L = w.L, n = L.n, rt = Math.max(0, w.rt);
    const playing = w.phase === EpPhase.Play;
    const [c, r] = cellOf(n, o.x, o.z);
    const near = (cc: number, rr: number) => o.seen[idx(n, cc, rr)] === 1 && (cc - c) ** 2 + (rr - r) ** 2 <= EP_SIGHT * EP_SIGHT;
    const cap = EP_CAP[L.type];
    const remaining: string[] = [];
    if (L.type === 'lockdown') { if (!o.doors) remaining.push('press any switch: each one opens its own blast door into the vault'); if (!o.key) remaining.push('take the keycard inside the vault'); remaining.push('reach either exit gate'); }
    else if (L.type === 'override') { if (o.term < 3) remaining.push(`hack terminal ${o.term + 1} of 3 in the order the clues give (every symbol has two nodes, either one counts)`); remaining.push('reach either exit gate'); }
    else if (L.type === 'final') { if (o.cells.size < 2) remaining.push(`collect any two energy cells (${o.cells.size} of 2)`); if (o.term < 1) remaining.push('hack either uplink mast'); remaining.push('reach the helipad'); }
    else remaining.push('reach either exit');
    const doorsOpen = L.doors.filter((d) => (o.doors >> d.id) & 1).map((d) => d.id);
    return {
      game: 'escapeprotocol', mode: this.cfg.modeId, venue: this.venue, t: r3(w.t), window: this.win?.index ?? null, tick_sec: EP_TICK_SEC, realtime: true,
      stage: { index: w.round, of: 4, type: L.type, label: EP_STAGE_LABEL[L.type], goal: EP_STAGE_GOAL[L.type], phase: PHASE[w.phase], time_left: playing ? r2(Math.max(0, cap - rt)) : cap, keep: w.rplan.keep, escaped: w.escapedCount, entrants: w.rplan.entrants },
      grid: { size: n, cell: EP_CELL, note: 'cell (c, r) has its centre at x = (c - (size - 1) / 2) * cell, z = (r - (size - 1) / 2) * cell', legend: '# wall, . floor (seen), , floor not seen yet (contents unknown), D blast door shut, O open, X exit locked, E exit open, H helipad open, M moving wall, L laser, S switch, K keycard, T terminal, t hacked, C energy cell, p plate, G plate gate shut, g open' },
      you: {
        slot, name: o.name, x: r2(o.x), z: r2(o.z), cell: [c, r], yaw: r3(o.yaw), state: EpState[o.state].toLowerCase(), stunned_for: r2(o.stunT), lockout_for: r2(o.lockT),
        keycard: o.key, switch_pressed: o.doors !== 0, doors_open: doorsOpen, entry: o.entry, plate_open_for: r2(Math.max(0, o.plateUntil - rt)), override_progress: o.term, energy_cells: o.cells.size, uplink_hacked: L.type === 'final' && o.term >= 1,
        exit_open: w.exitOpen(o), escaped: o.escRt >= 0, hack_progress: r3(Math.min(1, o.hackT / EP_HACK_SEC)), in_match: o.inMatch, reach: EP_REACH, current_plan: wire(o.plan),
      },
      objectives: remaining,
      start_cell: L.starts[o.entry] ?? L.start,
      facility: {
        entries: L.starts, your_entry: o.entry, exits: L.exits,
        doors: L.doors.map((d) => ({ id: d.id, c: d.c, r: d.r, open: ((o.doors >> d.id) & 1) === 1 })),
        switches: L.objs.filter((b) => b.kind === 'switch').map((b) => ({ c: b.c, r: b.r, door: b.door ?? 0, pressed: ((o.doors >> (b.door ?? 0)) & 1) === 1 })),
        vault: L.vault,
      },
      known_map: knownMap(w, o),
      visible: {
        lasers: L.lasers.filter((l) => near(l.c, l.r)).map((l) => ({ c: l.c, r: l.r, on: playing && laserOn(l, rt), toggle_in: r2(laserToggleIn(l, rt)) })),
        movers: L.movers.filter((m) => near(m.c, m.r)).map((m) => ({ c: m.c, r: m.r, closed: playing && moverClosed(m, rt), toggle_in: r2(moverToggleIn(m, rt)) })),
        terminals: L.objs.filter((b) => b.kind === 'terminal' && o.seen[idx(n, b.c, b.r)]).map((b) => ({ c: b.c, r: b.r, symbol: b.sym, hacked: o.hacked.has(b.id) })),
      },
      clues: L.clues,
      scoreboard: w.ops.filter((x) => x.escRt >= 0 && x.active).map((x) => ({ slot: x.idx, time: r2(x.escRt) })).sort((a, b) => a.time - b.time),
    };
  }

  legalActions(_slot: number): Record<string, unknown> {
    return {
      move: '[dx, dz] world direction, -1..1 each (optional)', goto: '[x, z] world point to walk straight toward (walls stop you, plan around them)',
      interact: [true, false], example: EP_EXAMPLE_PLAN,
    };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    const o = this.w.ops[slot];
    if (!o) return { ok: false, error: 'unknown slot' };
    if (!this.win) return { ok: false, error: 'no decision tick is open right now: send your plan at the next tick' };
    if (!o.inMatch) return { ok: false, error: 'you are eliminated: your plans no longer count' };
    const v = parseEscapePlan(raw);
    if (!v.ok) return v;
    this.pending.set(slot, v.plan);
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win) return;
    const w = this.w;
    const actions: Record<number, unknown> = {};
    const fallback: number[] = [];
    for (const o of w.ops) {
      if (!o.inMatch) { o.plan = { ...NEUTRAL_PLAN }; continue; }
      const auto = epDrive(this.observe(o.idx) as never, this.strats[o.idx], this.rngs[o.idx]);
      const sub = this.pending.get(o.idx);
      if (sub) { o.plan = sub; o.planAt = w.t; }
      else if (o.external && w.t - o.planAt <= EP_PLAN_TTL) { /* keep the last plan */ }
      else { o.plan = auto; fallback.push(o.idx); this.fallbackCount[o.idx]++; }
      actions[o.idx] = wire(o.plan);
    }
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions, fallback });
    this.win = null;
    this.winIndex++;
    this.nextWindowStep = w.step + STEPS_PER_TICK;
    this.pending.clear();
  }

  frame(): number[] { return this.w.frame(); }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] {
    const a = this.w.pending as GameEvent[];
    this.w.pending = [];
    return [...a, ...this.extra.drain()].sort((x, y) => x.t - y.t);
  }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.done && guard++ < 20000) { this.advance(); if (this.win) this.closeWindow(); }
    const w = this.w;
    const order = w.finalOrder();
    const n = w.ops.length;
    const placements = new Array<number>(n);
    order.forEach((s, i) => { placements[s] = i + 1; w.ops[s].stats.place = i + 1; });
    const stats = w.ops.map((o, i) => ({
      place: placements[i], stagesCleared: o.stats.stagesCleared, escapes: o.stats.escapes, bestTime: r2(o.stats.bestTime), hacks: o.stats.hacks, items: o.stats.items, doors: o.stats.doors,
      zaps: o.stats.zaps, crushes: o.stats.crushes, lockouts: o.stats.lockouts, distance: Math.round(o.stats.distance), eliminatedRound: o.inMatch ? -1 : o.elimRound + 1, fallbackWindows: this.fallbackCount[i],
    }));
    const stateStr = [r3(w.t), w.ended, w.winner, order.join(','), ...w.ops.map((o) => `${r3(o.x)},${r3(o.z)},${o.elimRound},${o.elimKey},${r3(o.escRt)}`), w.events.length].join('|');
    const events = [...(w.events as GameEvent[]), ...this.extra.all].sort((x, y) => x.t - y.t);
    this.replay = {
      game: 'escapeprotocol', rulesVersion: EP_RULES_VERSION, modeId: this.cfg.modeId, venue: this.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: p.team | 0, kind: p.kind, loadout: toEscapeLoadout(p.loadout, i) })),
      hz: EP_REPLAY_HZ, stride: EP_FRAME_STRIDE, frames: this.frames.all, events,
      highlights: w.highlights.slice().sort((x, y) => x.t - y.t), windows: this.windows,
      result: { winnerTeam: w.winner >= 0 ? (this.cfg.participants[w.winner].team | 0) : null, reason: w.ended ?? 'complete', placements, teamScores: placements.map((p) => n - p + 1), duration: r3(w.t), stats, checksum: fnv1a(stateStr) },
    };
    Object.assign(this.replay, { plan: w.plan, goTimes: w.goTimes, seed: w.seed, layoutVersion: EP_LAYOUT_VERSION, tickSec: EP_TICK_SEC, realtime: true });
    return this.replay;
  }
}
export { cellCenter };
