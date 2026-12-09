/**
 * Frame sources for every game renderer. The client only *presents* server data: positions come from server frames
 * (interpolated), events from the server event list, results from the server. No three.js imports (HUD-safe).
 */
import type { GameEvent, GameId, GameReplay } from '@vortrix/sim';

export type GameParticipant = GameReplay['participants'][number];
export type GameResult = GameReplay['result'];

/** Interpolates two raw frames into `out`. Each game supplies one that knows its angle / discrete fields. */
export type FrameLerp = (a: number[], b: number[], u: number, out: number[]) => void;

export interface LiveWindow {
  index: number;
  /** performance.now() at which the server's decision deadline expires (approx.) */
  deadlineAt: number | null;
  /** game time at which the window opened */
  t: number;
}

export interface GameSource {
  readonly game: GameId;
  readonly participants: GameParticipant[];
  readonly modeId: string;
  readonly venue?: string;
  /** current presentation time (game seconds) */
  readonly t: number;
  /** effective playback rate (0 when paused; < 1 during slow motion) */
  readonly rate: number;
  /** known duration (replay) or latest received time (live) */
  readonly duration: number;
  readonly live: boolean;
  /** advance the internal clock by real dt seconds */
  update(dt: number): void;
  /** interpolated frame at the current time written into out; false if no data yet */
  sample(out: number[]): boolean;
  /** events whose time passed since the last drain (in order); big jumps (seeks) are skipped */
  drainEvents(): GameEvent[];
  /** every event up to the current time (for HUD feeds) — returns a shared array, do not mutate */
  eventsUntilNow(): readonly GameEvent[];
  /** ask for a brief slow-motion (replay only; ignored live). factor < 1, hold = real seconds */
  slowmo(factor: number, hold: number): void;
  /** live only: open decision window (sim paused server-side) */
  readonly window: LiveWindow | null;
  /** extra replay fields (e.g. smash obstacles) */
  readonly extra: Record<string, unknown>;
  /** final result once known (replay: always; live: after `end`) */
  readonly result: GameResult | null;
}

export const defaultLerp: FrameLerp = (a, b, u, out) => {
  const n = a.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = a[i] + (b[i] - a[i]) * u;
};

/** Shortest-arc lerp for an angle. */
export function lerpAngle(a: number, b: number, u: number) {
  let d = b - a;
  d = ((d + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return a + d * u;
}

function sampleFrames(frames: number[][], hz: number, t: number, out: number[], lerp: FrameLerp) {
  if (!frames.length) return false;
  const f = Math.max(0, t * hz);
  const i = Math.min(frames.length - 1, Math.floor(f));
  const j = Math.min(frames.length - 1, i + 1);
  lerp(frames[i], frames[j], i === j ? 1 : f - i, out);
  return true;
}

/** Slow-motion envelope shared by both sources: quick ease-in, hold, ease back to 1. */
class Slowmo {
  factor = 1;
  private target = 1;
  private hold = 0;
  request(f: number, hold: number) {
    if (f < this.target || this.hold <= 0) this.target = Math.min(this.target, f);
    this.hold = Math.max(this.hold, hold);
  }
  reset() { this.factor = 1; this.target = 1; this.hold = 0; }
  step(dt: number) {
    if (this.hold > 0) {
      this.hold -= dt;
      this.factor += (this.target - this.factor) * Math.min(1, dt * 10);
      if (this.hold <= 0) this.target = 1;
    } else {
      this.factor += (1 - this.factor) * Math.min(1, dt * 3);
      if (this.factor > 0.995) this.factor = 1;
      this.target = 1;
    }
  }
}

/** Replay playback with seek / speed / pause / auto slow-motion. */
export class GameReplayPlayer implements GameSource {
  t = 0;
  speed = 1;
  playing = true;
  /** set false to disable automatic slow-motion requests (reduced motion / user choice) */
  allowSlowmo = true;
  readonly duration: number;
  readonly live = false;
  readonly window = null;
  readonly extra: Record<string, unknown>;
  private lastDrain = 0;
  private evIdx = 0;
  private sm = new Slowmo();
  private past: GameEvent[] = [];
  private pastT = -1;
  constructor(public replay: GameReplay, private lerp: FrameLerp = defaultLerp) {
    this.duration = Math.max(replay.result?.duration ?? 0, (replay.frames.length - 1) / (replay.hz || 30));
    const { game: _g, participants: _p, frames: _f, events: _e, ...rest } = replay as GameReplay & Record<string, unknown>;
    this.extra = rest;
  }
  get game() { return this.replay.game; }
  get participants() { return this.replay.participants; }
  get modeId() { return this.replay.modeId; }
  get venue() { return this.replay.venue; }
  get result() { return this.replay.result; }
  get rate() { return this.playing ? this.speed * (this.ir ? this.ir.rate : this.sm.factor) : 0; }
  /** true while an automatic instant replay (e.g. a knockdown in slow motion) is playing */
  get replaying() { return !!this.ir; }
  private ir: { resume: number; end: number; rate: number } | null = null;
  private replayed = new Set<number>();
  update(dt: number) {
    if (!this.playing) return;
    if (this.ir) {
      this.t += dt * this.speed * this.ir.rate;
      if (this.t >= this.ir.end) { const r = this.ir.resume; this.ir = null; this.jump(r); }
      return;
    }
    this.sm.step(dt);
    this.t = Math.min(this.duration, this.t + dt * this.speed * this.sm.factor);
    if (this.t >= this.duration) { this.playing = false; this.sm.reset(); }
  }
  slowmo(factor: number, hold: number) { if (this.allowSlowmo && this.playing && this.speed <= 1 && !this.ir) this.sm.request(factor, hold); }
  /** Rewind to `from`, play to `to` at `rate`, then jump back to where we were. Once per `key`. */
  instantReplay(key: number, from: number, to: number, rate = 0.35) {
    if (!this.allowSlowmo || this.ir || this.replayed.has(key) || !this.playing || this.speed > 1) return false;
    this.replayed.add(key);
    this.ir = { resume: this.t, end: to, rate };
    this.jump(from);
    return true;
  }
  seek(t: number) { this.ir = null; this.jump(t); }
  private jump(t: number) {
    this.t = Math.max(0, Math.min(this.duration, t));
    this.lastDrain = this.t;
    this.sm.reset();
    const evs = this.replay.events;
    let lo = 0, hi = evs.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (evs[m].t <= this.t) lo = m + 1; else hi = m; }
    this.evIdx = lo;
  }
  sample(out: number[]) { return sampleFrames(this.replay.frames, this.replay.hz || 30, this.t, out, this.lerp); }
  drainEvents() {
    const evs = this.replay.events;
    if (this.t < this.lastDrain) { this.jump(this.t); return EMPTY; }
    const big = this.t - this.lastDrain > 0.5;
    let res: GameEvent[] = EMPTY;
    while (this.evIdx < evs.length && evs[this.evIdx].t <= this.t) {
      if (!big) { if (res === EMPTY) res = []; res.push(evs[this.evIdx]); }
      this.evIdx++;
    }
    this.lastDrain = this.t;
    return res;
  }
  eventsUntilNow() {
    if (this.pastT !== this.t) {
      const evs = this.replay.events;
      let lo = 0, hi = evs.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (evs[m].t <= this.t) lo = m + 1; else hi = m; }
      if (this.past.length !== lo) this.past = evs.slice(0, lo);
      this.pastT = this.t;
    }
    return this.past;
  }
}
const EMPTY: GameEvent[] = [];

export interface LiveInit {
  game: GameId;
  participants: GameParticipant[];
  modeId: string;
  venue?: string;
  hz?: number;
  extra?: Record<string, unknown>;
}

/**
 * Live SSE feed with a jitter buffer. While a decision window is open the server sim is paused, so presentation
 * time simply catches up to the last frame and holds there (never extrapolates, never decides anything).
 */
export class GameLiveFeed implements GameSource {
  t = 0;
  game: GameId;
  participants: GameParticipant[];
  modeId: string;
  venue?: string;
  extra: Record<string, unknown>;
  result: GameResult | null = null;
  window: LiveWindow | null = null;
  readonly live = true;
  rate = 1;
  private buf: { t: number; frame: number[] }[] = [];
  private pending: GameEvent[] = [];
  private past: GameEvent[] = [];
  private all: GameEvent[] = [];
  private pastCursor = 0;
  private started = false;
  readonly delay = 0.2;
  private sm = new Slowmo();
  private scratchA: number[] = [];
  constructor(init: LiveInit, private lerp: FrameLerp = defaultLerp) {
    this.game = init.game;
    this.participants = init.participants;
    this.modeId = init.modeId;
    this.venue = init.venue;
    this.extra = init.extra ?? {};
  }
  get duration() { return this.latest; }
  get latest() { return this.buf.length ? this.buf[this.buf.length - 1].t : 0; }
  push(t: number, frame: number[], events: GameEvent[] = []) {
    const last = this.buf[this.buf.length - 1];
    if (last && t < last.t) return; // out of order — ignore
    this.buf.push({ t, frame });
    if (this.buf.length > 300) this.buf.splice(0, this.buf.length - 300);
    for (const e of events) { this.pending.push(e); this.all.push(e); }
    if (!this.started) { this.started = true; this.t = t - this.delay; }
    if (this.window && t > this.window.t + 0.05) this.window = null; // sim resumed
  }
  openWindow(index: number, remainingMs: number | null, t?: number) {
    this.window = { index, deadlineAt: remainingMs != null ? performance.now() + remainingMs : null, t: t ?? this.latest };
  }
  closeWindow() { this.window = null; }
  end(result: GameResult) { this.result = result; this.window = null; }
  slowmo(factor: number, hold: number) { this.sm.request(Math.max(0.5, factor), Math.min(hold, 0.6)); }
  update(dt: number) {
    if (!this.started) return;
    this.sm.step(dt);
    const goal = this.latest - (this.window || this.result ? 0 : this.delay);
    const err = goal - this.t;
    if (Math.abs(err) > 1.5) { this.t = goal; this.rate = 1; return; }
    // advance at real time (slow-mo is "paid back" by the drift correction afterwards)
    let next = this.t + dt * this.sm.factor;
    next += (goal - next) * Math.min(1, dt * (this.sm.factor < 1 ? 0.2 : 1.5));
    if (next > this.latest) next = this.latest;
    this.rate = dt > 0 ? Math.max(0, (next - this.t) / dt) : 0;
    this.t = Math.max(this.t, next);
  }
  sample(out: number[]) {
    const b = this.buf;
    if (!b.length) return false;
    if (this.t <= b[0].t) { this.lerp(b[0].frame, b[0].frame, 1, out); return true; }
    for (let i = b.length - 1; i >= 0; i--) {
      if (b[i].t <= this.t) {
        const n = b[i + 1];
        if (!n) { this.lerp(b[i].frame, b[i].frame, 1, out); return true; }
        this.lerp(b[i].frame, n.frame, (this.t - b[i].t) / Math.max(1e-6, n.t - b[i].t), out);
        return true;
      }
    }
    return false;
  }
  drainEvents() {
    if (!this.pending.length || this.pending[0].t > this.t) return EMPTY;
    const out: GameEvent[] = [];
    while (this.pending.length && this.pending[0].t <= this.t) out.push(this.pending.shift()!);
    return out;
  }
  /** independent of drainEvents (the HUD may run while the 3D stage is still on its poster) */
  eventsUntilNow() {
    while (this.pastCursor < this.all.length && this.all[this.pastCursor].t <= this.t) this.past.push(this.all[this.pastCursor++]);
    return this.past;
  }
  /** keeps scratch usage explicit for callers that want the raw latest frame */
  latestFrame() { const l = this.buf[this.buf.length - 1]; if (!l) return null; this.scratchA.length = 0; this.scratchA.push(...l.frame); return this.scratchA; }
}
