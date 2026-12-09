/**
 * Freeze Line event reactions: particles, crowd cues (gasp on zaps, cheers on crossings, claps on the win), the
 * signal sounds and the "last action" the camera director cuts to. Kept apart from the scene controller.
 */
import * as THREE from 'three';
import type { GameEvent } from '@vortrix/sim';
import type { ParticlesHandle } from '../common/particles';
import type { CrowdBus } from '../common/stadium';
import { crowdAudio } from '../common/stadium/audio';
import type { Effects } from './effects';

export interface Fx { sparks: ParticlesHandle | null; debris: ParticlesHandle | null }
export interface Action { slot: number; t: number; kind: 'zap' | 'near' | 'photo' | 'cross' | 'pad' | 'bump' }

export interface EventCtx {
  fx: Fx; bus: CrowdBus; effects: Effects; colors: string[]; wall: number; muted: boolean;
  /** world position of a slot right now, or null */
  pos(slot: number): THREE.Vector3 | null;
  act(a: Action): void;
  shake(x: number): void;
}

const CYAN = new THREE.Color('#9ff6ff'), GOLD = new THREE.Color('#ffd25a'), TEAL = new THREE.Color('#3df5c8');

export function reactTo(e: GameEvent, c: EventCtx) {
  const sfx = (k: 'beat' | 'chime' | 'stop' | 'zap') => { if (!c.muted) crowdAudio.sfx(k); };
  switch (e.type) {
    case 'cue': sfx('beat'); c.bus.setTension(0.8); break;
    case 'chime': sfx('chime'); c.bus.cue('cheer', 0.35); break;
    case 'red': sfx('stop'); if (e.double) c.bus.cue('gasp', 0.6); break;
    case 'zap': {
      const s = e.slot as number;
      sfx('zap');
      const p = c.pos(s);
      if (p) {
        c.fx.sparks?.emit({ n: 70, x: p.x, y: 1, z: p.z, jitter: 0.4, jitterY: 0.7, spread: 4.5, up: 3, life: 0.8, size: 0.07, gravity: 3, color: CYAN });
        c.fx.sparks?.emit({ n: 30, x: p.x, y: 0.2, z: p.z, jitter: 0.7, spread: 1.5, up: 7, life: 1.2, size: 0.05, gravity: -2, color: new THREE.Color(c.colors[s] ?? '#ffffff') });
        c.effects.beam(p.x, p.z, c.wall);
      }
      c.act({ slot: s, t: e.t, kind: e.cause === 'push' ? 'bump' : 'zap' });
      c.bus.cue('gasp', 0.75);
      c.shake(0.25);
      break;
    }
    case 'near_miss': c.act({ slot: e.slot as number, t: e.t, kind: 'near' }); c.bus.cue('gasp', 0.4); break;
    case 'pad_save': {
      const p = c.pos(e.slot as number);
      if (p) c.fx.sparks?.emit({ n: 40, x: p.x, y: 0.3, z: p.z, jitter: 0.8, spread: 2, up: 2.5, life: 0.9, size: 0.06, gravity: 1, color: TEAL });
      if (e.saved) { c.act({ slot: e.slot as number, t: e.t, kind: 'pad' }); c.bus.cue('cheer', 0.5); }
      break;
    }
    case 'cross': {
      const s = e.slot as number;
      const p = c.pos(s);
      const big = !!e.last || (!!e.final && Number(e.order) <= 3);
      if (p) c.fx.sparks?.emit({ n: big ? 140 : 50, x: p.x, y: 1.4, z: p.z, jitter: 1.2, jitterY: 1, spread: 5, up: 5, life: 1.3, size: 0.09, gravity: 6, color: big ? GOLD : new THREE.Color(c.colors[s] ?? '#ffffff') });
      c.bus.cue('cheer', big ? 0.95 : 0.4);
      if (big) c.act({ slot: s, t: e.t, kind: 'cross' });
      break;
    }
    case 'photo_finish': c.act({ slot: e.slot as number, t: e.t, kind: 'photo' }); c.bus.cue('gasp', 0.9); break;
    case 'bump': if (e.red) c.bus.cue('gasp', 0.5); break;
    case 'go': c.bus.cue('cheer', 0.7); break;
    case 'countdown': c.bus.cue('tension', 0.6); break;
    case 'round': c.bus.cue('applause', 0.5); break;
    case 'round_end': c.bus.cue('applause', 0.8); break;
    case 'winner': c.bus.cue('victory', 1); break;
  }
}
