/**
 * Storm Isle event reactions: particles and pooled effects, crowd cues (gasps on collapses and big eliminations,
 * cheers on supply drops and bounty claims, tension as the storm closes, the ovation on the win) and the "action"
 * the camera director may cut to. Shots are scheduled across the half second they were aggregated over.
 */
import * as THREE from 'three';
import type { GameEvent } from '@vortrix/sim';
import type { ParticlesHandle } from '../common/particles';
import type { CrowdBus } from '../common/stadium';
import { crowdAudio } from '../common/stadium/audio';
import type { Fx } from './fx';

export interface Particles2 { sparks: ParticlesHandle | null; dust: ParticlesHandle | null }
export interface Action { kind: 'fight' | 'elim' | 'collapse' | 'supply' | 'vault' | 'bounty' | 'win' | 'drop'; board: number; x: number; y: number; z: number; slot: number; t: number; weight: number }
export interface Shot { t: number; a: number; b: number; w: number; dmg: number; board: number }

export interface ReactCtx {
  fx: Fx; parts: Particles2; bus: CrowdBus; colors: string[]; muted: boolean; t: number;
  /** scene x offset of a board */
  off(board: number): number;
  /** is the board on screen */
  shown(board: number): boolean;
  pos(slot: number, out: THREE.Vector3): boolean;
  act(a: Action): void;
  shoot(s: Shot): void;
  shake(x: number): void;
  elims: number;
}

const GOLD = new THREE.Color('#FFB23F'), BLUE = new THREE.Color('#3FA9FF'), WHITE = new THREE.Color('#f4f8ff'), RED = new THREE.Color('#ff4d6d'), CYAN = new THREE.Color('#5cf2ff');
const DUST = new THREE.Color('#9a8a78');
const V = new THREE.Vector3();
const AGENT_C = new THREE.Color();

export function react(e: GameEvent, c: ReactCtx) {
  const b = Number(e.board ?? 0);
  const ox = c.off(b), on = c.shown(b);
  const sfx = (k: 'beat' | 'chime' | 'stop' | 'zap') => { if (!c.muted && on) crowdAudio.sfx(k); };
  switch (e.type) {
    case 'shots': {
      const list = (e.s as number[][]) ?? [];
      const step = 0.5 / Math.max(1, list.length);
      for (let k = 0; k < list.length && k < 80; k++) { const s = list[k]; c.shoot({ t: e.t + k * step, a: s[0], b: s[1], w: s[2], dmg: s[3], board: b }); }
      break;
    }
    case 'land': {
      if (!on) break;
      const x = ox + (e.x as number), y = e.y as number, z = e.z as number;
      c.fx.ringAt(x, y + 0.15, z, 3.2, 0.6, WHITE, c.t);
      c.parts.dust?.emit({ n: 14, x, y: y + 0.2, z, jitter: 0.8, spread: 2.5, up: 1.2, life: 0.9, size: 0.5, size1: 1.1, gravity: 1, color: DUST, alpha: 0.5 });
      break;
    }
    case 'jump': if (on) c.act({ kind: 'drop', board: b, x: ox + (e.x as number), y: 80, z: e.z as number, slot: e.slot as number, t: e.t, weight: 0.2 }); break;
    case 'grapple': {
      const to = e.to as number[];
      if (on && to) c.fx.grapple(e.slot as number, ox + to[0], to[2] ?? 0, to[1], (e.dur as number) ?? 1, c.t);
      break;
    }
    case 'scanner': if (on && c.pos(e.slot as number, V)) c.fx.ringAt(V.x, V.y + 1, V.z, (e.r as number) ?? 60, 1.4, CYAN, c.t); break;
    case 'heal': if (on && c.pos(e.slot as number, V)) c.parts.sparks?.emit({ n: 18, x: V.x, y: V.y + 1, z: V.z, jitter: 0.6, jitterY: 1, spread: 0.6, up: 2, life: 0.9, size: 0.08, gravity: -1, color: e.kind === 'shield' ? BLUE : new THREE.Color('#5cf2a0') }); break;
    case 'loot': if (on && c.pos(e.slot as number, V)) {
      const gold = e.kind === 'vault' || e.kind === 'supply';
      c.parts.sparks?.emit({ n: gold ? 60 : 16, x: V.x, y: V.y + 1, z: V.z, jitter: 0.5, spread: gold ? 4 : 2, up: 3, life: 0.9, size: 0.07, gravity: 4, color: gold ? GOLD : WHITE });
      if (gold) { c.bus.cue('cheer', 0.6); c.act({ kind: 'supply', board: b, x: V.x, y: V.y, z: V.z, slot: e.slot as number, t: e.t, weight: 0.6 }); }
      break;
    }
    case 'down': {
      const s = e.slot as number;
      c.elims++;
      const x = ox + (e.x as number), y = (e.y as number) ?? 0, z = e.z as number;
      if (on) {
        AGENT_C.set(c.colors[s] ?? '#ffffff');
        c.fx.pillar(x, y, z, AGENT_C, c.t);
        c.fx.ringAt(x, y + 0.3, z, 7, 0.9, AGENT_C, c.t);
        c.parts.sparks?.emit({ n: 70, x, y: y + 1.4, z, jitter: 0.5, jitterY: 0.8, spread: 6, up: 4, life: 1.1, size: 0.1, gravity: 5, color: AGENT_C });
        c.parts.sparks?.emit({ n: 30, x, y: y + 1.4, z, jitter: 0.3, spread: 3, up: 6, life: 0.7, size: 0.08, gravity: 2, color: WHITE });
      }
      const left = Number(e.left ?? 99);
      const big = !!e.bounty || c.elims === 1 || left <= 3;
      if (on) c.bus.cue(big ? 'gasp' : 'cheer', big ? 0.85 : 0.25);
      if (big) sfx('zap');
      c.act({ kind: 'elim', board: b, x, y, z, slot: (e.by as number) >= 0 ? (e.by as number) : s, t: e.t, weight: big ? 1 : 0.45 });
      break;
    }
    case 'bounty': if (on) { c.bus.cue('tension', 0.6); c.act({ kind: 'bounty', board: b, x: 0, y: 0, z: 0, slot: e.slot as number, t: e.t, weight: 0.7 }); } break;
    case 'bounty_claim': if (on) { c.bus.cue('cheer', 0.9); sfx('chime'); } break;
    case 'storm': if (on) { c.bus.setTension(e.closing ? 0.5 + Number(e.phase) * 0.07 : 0.3); if (e.closing) sfx('beat'); } break;
    case 'supply': if (on) { c.bus.cue('cheer', 0.55); sfx('chime'); c.act({ kind: 'supply', board: b, x: ox + (e.x as number), y: e.y as number, z: e.z as number, slot: -1, t: e.t, weight: 0.9 }); } break;
    case 'supply_land': if (on) {
      const x = ox + (e.x as number), y = e.y as number, z = e.z as number;
      c.fx.ringAt(x, y + 0.2, z, 12, 1, GOLD, c.t);
      c.parts.dust?.emit({ n: 40, x, y: y + 0.3, z, jitter: 1.5, spread: 5, up: 2, life: 1.4, size: 0.8, size1: 2.2, gravity: 0.5, color: DUST, alpha: 0.5 });
      c.bus.cue('cheer', 0.5);
      c.act({ kind: 'supply', board: b, x, y, z, slot: -1, t: e.t, weight: 0.9 });
      break;
    }
    case 'vault': if (on) {
      const x = ox + (e.x as number), y = e.y as number, z = e.z as number;
      c.fx.ringAt(x, y + 0.5, z, 30, 1.6, GOLD, c.t);
      c.parts.sparks?.emit({ n: 120, x, y: y + 2, z, jitter: 3, spread: 6, up: 9, life: 1.6, size: 0.12, gravity: 5, color: GOLD });
      c.bus.cue('cheer', 0.85);
      c.act({ kind: 'vault', board: b, x, y, z, slot: -1, t: e.t, weight: 0.85 });
      break;
    }
    case 'island_collapse': if (on) {
      c.bus.cue('gasp', 0.8);
      c.shake(0.5);
      c.act({ kind: 'collapse', board: b, x: ox, y: 0, z: 0, slot: e.island as number, t: e.t, weight: 0.55 });
      break;
    }
    case 'cut': c.bus.cue('applause', 0.9); break;
    case 'interlude': c.bus.cue('applause', 0.7); break;
    case 'stage': c.bus.cue('cheer', 0.8); break;
    case 'airship': if (on) c.bus.cue('cheer', 0.6); break;
    case 'win': {
      c.bus.cue('victory', 1);
      if (c.pos(e.slot as number, V)) c.parts.sparks?.emit({ n: 200, x: V.x, y: V.y + 2, z: V.z, jitter: 1.5, jitterY: 1, spread: 8, up: 10, life: 2.2, size: 0.13, gravity: 6, color: GOLD });
      c.act({ kind: 'win', board: b, x: V.x, y: V.y, z: V.z, slot: e.slot as number, t: e.t, weight: 2 });
      break;
    }
  }
  void RED;
}
