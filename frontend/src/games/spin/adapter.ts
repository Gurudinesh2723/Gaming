/** GameSource → classic Spin BattleSource / Replay adapter (the Spin renderer is reused as-is). */
import { FRAME_STRIDE, FrameField, computeStats, defaultTop, type ReplayAgentMeta, type SimEvent, type TopConfig } from '@vortrix/sim';
import type { BattleSource, KOEvent } from '../../three/battle/source';
import { lerpAngle, type FrameLerp, type GameSource } from '../common/source';

export const spinLerp: FrameLerp = (a, b, u, out) => {
  const n = a.length;
  out.length = n;
  for (let i = 0; i < n; i++) {
    const f = i % FRAME_STRIDE;
    if (f === FrameField.Alive) out[i] = u < 1 ? a[i] : b[i];
    else if (f === FrameField.SpinAngle) out[i] = lerpAngle(a[i], b[i], u);
    else out[i] = a[i] + (b[i] - a[i]) * u;
  }
};

export function spinAgents(source: GameSource): ReplayAgentMeta[] {
  const classic = (source.extra.agents as ReplayAgentMeta[] | undefined);
  if (Array.isArray(classic) && classic.length === source.participants.length) return classic;
  return source.participants.map((p) => {
    const top = (p.loadout && typeof p.loadout === 'object' ? p.loadout : defaultTop('balance')) as TopConfig;
    let stats; try { stats = computeStats(top); } catch { stats = computeStats(defaultTop('balance')); }
    return { id: p.id, name: p.name, ownerName: p.ownerName, team: p.team, top, preset: 'balanced-tactician', stats };
  });
}

export class SpinBattleSource implements BattleSource {
  readonly agents: ReplayAgentMeta[];
  private kos = new Map<number, KOEvent>();
  private seen = -1;
  constructor(private s: GameSource) { this.agents = spinAgents(s); }
  get t() { return this.s.t; }
  get rate() { return this.s.rate; }
  update(dt: number) { this.s.update(dt); }
  sample(out: number[]) { return this.s.sample(out); }
  drainEvents() { return this.s.drainEvents() as unknown as SimEvent[]; }
  koFor(a: number) {
    const evs = this.s.eventsUntilNow();
    if (evs.length !== this.seen) {
      this.kos.clear();
      for (const e of evs) if (e.type === 'ko' && !this.kos.has(e.a as number)) this.kos.set(e.a as number, e as unknown as KOEvent);
      this.seen = evs.length;
    }
    return this.kos.get(a) ?? null;
  }
}
