/**
 * Crowd bus: the game stage tells the audience what is happening (cue / tension); the <Stadium> listens and turns it
 * into robot body language + crowd sound. Plain object, no React, no three.js: safe to create anywhere and to call
 * from useFrame (it never allocates per call).
 */
export type CrowdCue = 'idle' | 'tension' | 'cheer' | 'gasp' | 'applause' | 'victory';

export interface CrowdBus {
  /** One shot reaction. intensity 0..1 (default 0.7); side = team index the reaction favours (optional). */
  cue(c: CrowdCue, intensity?: number, side?: number): void;
  /** Sustained excitement 0..1 (lean in, louder murmur). Call as often as you like. */
  setTension(x: number): void;
}

export interface CueMsg { cue: CrowdCue; intensity: number; side: number; at: number }
type Listener = (m: CueMsg) => void;

const STATE = Symbol('crowdBusState');

export interface BusState {
  tension: number;
  listeners: Set<Listener>;
  /** cues fired while no stadium was listening (bounded); replayed to the first listener */
  backlog: CueMsg[];
  /** last victory, so a stadium mounted after the final whistle still celebrates */
  victory: CueMsg | null;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
const clamp01 = (x: number) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);

export function createCrowdBus(): CrowdBus {
  const st: BusState = { tension: 0, listeners: new Set(), backlog: [], victory: null };
  const bus: CrowdBus & { [STATE]: BusState } = {
    [STATE]: st,
    cue(c, intensity = 0.7, side) {
      const m: CueMsg = { cue: c, intensity: clamp01(intensity), side: typeof side === 'number' && side >= 0 ? Math.floor(side) : -1, at: now() };
      if (c === 'victory') st.victory = m;
      else if (c === 'idle') { st.victory = null; st.tension = 0; }
      if (st.listeners.size === 0) {
        st.backlog.push(m);
        if (st.backlog.length > 6) st.backlog.shift();
        return;
      }
      st.listeners.forEach((l) => l(m));
    },
    setTension(x) { st.tension = clamp01(x); },
  };
  return bus;
}

/** Internal: the stadium subscribes here. Works only with buses made by createCrowdBus. */
export function busState(bus: CrowdBus): BusState | null {
  return (bus as unknown as { [STATE]?: BusState })[STATE] ?? null;
}

export function listen(bus: CrowdBus, fn: Listener): () => void {
  const st = busState(bus);
  if (!st) return () => {};
  st.listeners.add(fn);
  const t = now();
  // replay recent cues (only fresh ones) so nothing important is lost during mount
  for (const m of st.backlog.splice(0)) if (t - m.at < 3) fn(m);
  return () => { st.listeners.delete(fn); };
}
