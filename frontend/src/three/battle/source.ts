/**
 * Frame sources for the battle stage. The client only *presents* server data:
 * positions come from server frames (interpolated), events from the server event list.
 */
import { FRAME_STRIDE, FrameField, type MatchResult, type Replay, type ReplayAgentMeta, type SimEvent } from '@vortrix/sim';

export type KOEvent = Extract<SimEvent, { type: 'ko' }>;

export interface BattleSource {
  readonly agents: ReplayAgentMeta[];
  /** advance internal clock by real dt seconds */
  update(dt: number): void;
  /** current presentation time (match seconds) */
  readonly t: number;
  /** interpolated frame at current time written into out; returns false if no data yet */
  sample(out: number[]): boolean;
  /** events whose time passed since the last drain (in order) */
  drainEvents(): SimEvent[];
  /** KO event for agent if it has happened at or before current time */
  koFor(agent: number): KOEvent | null;
  /** effective playback rate (for slow-mo audio/fx) */
  readonly rate: number;
}

function lerpFrame(a: number[], b: number[], u: number, out: number[]) {
  const n = a.length;
  out.length = n;
  for (let i = 0; i < n; i++) {
    const f = i % FRAME_STRIDE;
    if (f === FrameField.Alive) out[i] = u < 1 ? a[i] : b[i];
    else if (f === FrameField.SpinAngle) {
      let d = b[i] - a[i];
      d = ((d + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      out[i] = a[i] + d * u;
    } else out[i] = a[i] + (b[i] - a[i]) * u;
  }
  return out;
}

export function sampleFrames(frames: number[][], hz: number, t: number, out: number[]) {
  if (!frames.length) return false;
  const f = Math.max(0, t * hz);
  const i = Math.min(frames.length - 1, Math.floor(f));
  const j = Math.min(frames.length - 1, i + 1);
  lerpFrame(frames[i], frames[j], i === j ? 1 : f - i, out);
  return true;
}

/** Replay playback with seek / speed / pause. */
export class ReplayPlayer implements BattleSource {
  t = 0;
  speed = 1;
  playing = true;
  readonly duration: number;
  private lastDrain = 0;
  private evIdx = 0;
  private kos = new Map<number, KOEvent>();
  constructor(public replay: Replay) {
    this.duration = Math.max(replay.result?.duration ?? 0, (replay.frames.length - 1) / (replay.hz || 30));
    for (const e of replay.events) if (e.type === 'ko' && !this.kos.has(e.a)) this.kos.set(e.a, e);
  }
  get agents() { return this.replay.agents; }
  get rate() { return this.playing ? this.speed : 0; }
  update(dt: number) {
    if (!this.playing) return;
    this.t = Math.min(this.duration, this.t + dt * this.speed);
    if (this.t >= this.duration) this.playing = false;
  }
  seek(t: number) {
    this.t = Math.max(0, Math.min(this.duration, t));
    this.lastDrain = this.t;
    this.evIdx = this.replay.events.findIndex((e) => e.t > this.t);
    if (this.evIdx < 0) this.evIdx = this.replay.events.length;
  }
  sample(out: number[]) { return sampleFrames(this.replay.frames, this.replay.hz || 30, this.t, out); }
  drainEvents() {
    const evs = this.replay.events;
    if (this.t < this.lastDrain) { this.seek(this.t); return []; }
    const res: SimEvent[] = [];
    // skip big jumps (seek) silently
    const big = this.t - this.lastDrain > 0.5;
    while (this.evIdx < evs.length && evs[this.evIdx].t <= this.t) {
      if (!big) res.push(evs[this.evIdx]);
      this.evIdx++;
    }
    this.lastDrain = this.t;
    return res;
  }
  koFor(a: number) {
    const k = this.kos.get(a);
    return k && k.t <= this.t ? k : null;
  }
}

/** Live SSE feed with a ~150ms jitter buffer. */
export class LiveFeed implements BattleSource {
  t = 0;
  agents: ReplayAgentMeta[] = [];
  result: MatchResult | null = null;
  private buf: { t: number; frame: number[] }[] = [];
  private pending: SimEvent[] = [];
  private kos = new Map<number, KOEvent>();
  private started = false;
  readonly delay = 0.15;
  rate = 1;
  setAgents(a: ReplayAgentMeta[]) { this.agents = a; }
  push(t: number, frame: number[], events: SimEvent[]) {
    this.buf.push({ t, frame });
    if (this.buf.length > 240) this.buf.splice(0, this.buf.length - 240);
    for (const e of events) {
      this.pending.push(e);
      if (e.type === 'ko' && !this.kos.has(e.a)) this.kos.set(e.a, e);
    }
    if (!this.started) { this.started = true; this.t = t - this.delay; }
  }
  get latest() { return this.buf.length ? this.buf[this.buf.length - 1].t : 0; }
  update(dt: number) {
    if (!this.started) return;
    this.t += dt;
    const goal = this.latest - this.delay;
    // gently correct drift; snap if way off
    const err = goal - this.t;
    if (Math.abs(err) > 1) this.t = goal;
    else this.t += err * Math.min(1, dt * 2);
    this.rate = 1;
  }
  sample(out: number[]) {
    const b = this.buf;
    if (!b.length) return false;
    if (this.t <= b[0].t) { lerpFrame(b[0].frame, b[0].frame, 1, out); return true; }
    for (let i = b.length - 1; i >= 0; i--) {
      if (b[i].t <= this.t) {
        const n = b[i + 1];
        if (!n) { lerpFrame(b[i].frame, b[i].frame, 1, out); return true; }
        lerpFrame(b[i].frame, n.frame, (this.t - b[i].t) / Math.max(1e-6, n.t - b[i].t), out);
        return true;
      }
    }
    return false;
  }
  drainEvents() {
    const out: SimEvent[] = [];
    while (this.pending.length && this.pending[0].t <= this.t) out.push(this.pending.shift()!);
    return out;
  }
  koFor(a: number) {
    const k = this.kos.get(a);
    return k && k.t <= this.t ? k : null;
  }
  /** KO events released so far (for feeds). */
  allKOs() { return [...this.kos.values()].filter((k) => k.t <= this.t).sort((x, y) => x.t - y.t); }
}
