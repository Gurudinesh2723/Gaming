/**
 * Prism Circuit event effects by presentation time: every hop landing flares its tile and sends a ripple over the deck,
 * collected colours fly as glowing orbs from the tile into the racer's tray ring, bumps blast shockwave rings and an
 * impact glow, finish opens throw a gold ring, pads and boosts wrap the racer in speed streaks, and finishes flash
 * rings out of the gate. All of it is recomputed from the recent events each frame (seek safe, allocation free).
 */
import * as THREE from 'three';
import type { GameEvent } from '@vortrix/sim';
import { BEAT, COLOUR_HEX, GOLD, PT, type Pose } from './frames';
import type { FxLayer } from './fxLayer';
import type { TrackView } from './trackKit';

const COLS = COLOUR_HEX.map((h) => new THREE.Color(h));
const WHITE = new THREE.Color('#f4f8ff'), GOLDC = new THREE.Color(GOLD), CYANC = new THREE.Color('#5ff4ff'), AMBER = new THREE.Color('#ffb020'), DIM = new THREE.Color('#8aa0ff');
const v = new THREE.Vector3(), w = new THREE.Vector3(), c = new THREE.Color();
const easeIO = (u: number) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);

export interface FxCtx {
  t: number; wall: number; stageT: number; evs: readonly GameEvent[];
  views: TrackView[]; tracks: (number[][] | null)[]; poses: Pose[]; pos: THREE.Vector3[]; shown: boolean[]; colors: THREE.Color[];
  multi: boolean; focus: number; low: boolean;
}

function tileColour(track: number[][] | null, lane: number, i: number): THREE.Color {
  const code = track?.[lane]?.[i] ?? PT.Plain;
  if (code <= 5) return COLS[code];
  if (code === PT.Prism) return WHITE;
  if (code === PT.Pad) return CYANC;
  if (code === PT.RampUp || code === PT.RampDown) return GOLDC;
  return DIM;
}
function tileWorld(V: TrackView, lane: number, i: number, out: THREE.Vector3) {
  return V.kit.shape.pos(lane, i, out).applyMatrix4(V.root.matrixWorld);
}

export function driveFx(fx: FxLayer, x: FxCtx) {
  const { t, evs, views } = x;
  for (const V of views) V.beginHits();
  for (let i = evs.length - 1, seen = 0; i >= 0 && seen < 60; i--) {
    const e = evs[i];
    const age = t - e.t;
    if (age < 0) continue;
    if (age > 1.6 || (x.stageT >= 0 && e.t < x.stageT - 1e-6)) break;
    seen++;
    const b = Number(e.board), V = views[b];
    if (!V) continue;
    const sc = V.root.scale.x, far = x.multi && b !== x.focus;
    const p = Number(e.player);
    switch (e.type) {
      case 'move': case 'pad': {
        const path = (e.path as number[][]) ?? [], beat = e.type === 'move' ? BEAT.HOP : BEAT.PAD;
        for (let j = 0; j < path.length; j++) {
          const la = age - (j + 1) * beat;
          if (la < 0 || la > 0.9) continue;
          const last = j === path.length - 1;
          V.hit(path[j][0], path[j][1], la, last ? 1.1 : 0.5, tileColour(x.tracks[b], path[j][0], path[j][1]));
        }
        break;
      }
      case 'collect': case 'prism': {
        if (e.type === 'prism' && !e.filled) break;
        const col = e.type === 'prism' ? WHITE : COLS[Number(e.colour)] ?? WHITE;
        V.hit(Number(e.lane), Number(e.index), age, 1.4, col);
        if (far || !x.shown[p] || age > 1.0) break;
        tileWorld(V, Number(e.lane), Number(e.index), v);
        const R = x.pos[p], ty = R.y + 0.78 * 1.42 * sc;
        const n = x.low ? 4 : 7;
        for (let k = 0; k < n; k++) {
          const u = Math.min(1, Math.max(0, (age - k * 0.035) / 0.6));
          if (u <= 0 || u >= 1) continue;
          const e2 = easeIO(u), sp = k * 0.9 + u * 7, rr = (1 - u) * 0.6 * sc;
          w.set(v.x + (R.x - v.x) * e2 + Math.sin(sp) * rr, v.y + 0.2 + (ty - v.y - 0.2) * e2 + Math.sin(u * Math.PI) * 1.6 * sc, v.z + (R.z - v.z) * e2 + Math.cos(sp) * rr);
          fx.glow(w.x, w.y, w.z, (0.5 + 0.35 * Math.sin(u * Math.PI)) * sc, col, 1.4);
          fx.glow(w.x, w.y, w.z, 0.18 * sc, WHITE, 1.2);
        }
        if (age > 0.55) { const k2 = (age - 0.55) / 0.45; fx.glow(R.x, ty, R.z, (1.2 + k2 * 1.6) * sc, col, (1 - k2) * 1.6); fx.ring(R.x, ty, R.z, (0.5 + k2 * 1.3) * sc, col, (1 - k2) * 1.3); }
        else if (age < 0.3) fx.ring(v.x, v.y + 0.05, v.z, (0.3 + age * 4) * sc, col, (1 - age / 0.3) * 1.4);
        break;
      }
      case 'bump': {
        const vic = (e.victims as number[]) ?? [], to = (e.to as number[][]) ?? [], fr = (e.from as number[][]) ?? [];
        const col = e.cross ? AMBER : WHITE;
        if (fr[0]) {
          V.hit(fr[0][0], fr[0][1], age, 1.8, col);
          if (age < 1.0 && !far) {
            tileWorld(V, fr[0][0], fr[0][1], v); v.y += 0.06;
            for (let k = 0; k < 3; k++) { const a2 = age - k * 0.1; if (a2 > 0 && a2 < 0.8) fx.ring(v.x, v.y, v.z, (0.4 + a2 * 7) * sc, col, (1 - a2 / 0.8) * (1.6 - k * 0.4)); }
            if (age < 0.35) fx.glow(v.x, v.y + 0.6 * sc, v.z, (2.5 + age * 8) * sc, col, (1 - age / 0.35) * 1.8);
          }
        }
        for (let k = 0; k < vic.length; k++) if (to[k]) V.hit(to[k][0], to[k][1], Math.max(0, age - BEAT.BUMP), age > BEAT.BUMP ? 1 : 0, x.colors[vic[k]] ?? WHITE);
        break;
      }
      case 'unlock': {
        if (far || !x.shown[p] || age > 1.2) break;
        const R = x.pos[p];
        for (let k = 0; k < 2; k++) { const a2 = age - k * 0.15; if (a2 > 0 && a2 < 1) fx.ring(R.x, R.y - 0.3 * sc, R.z, (0.5 + a2 * 5) * sc, GOLDC, (1 - a2) * 1.8); }
        if (age < 0.5) fx.glow(R.x, R.y + 0.4 * sc, R.z, (2 + age * 5) * sc, GOLDC, (1 - age / 0.5) * 1.6);
        break;
      }
      case 'finish': {
        if (age > 1.6) break;
        const sh = V.kit.shape, lv = sh.kind === 'triple' ? sh.levelOf(Number(e.lane)) : -1;
        sh.pos(lv >= 0 ? 2 * lv + 0.5 : 2.5, 0, v, lv).applyMatrix4(V.root.matrixWorld);
        for (let k = 0; k < 3; k++) { const a2 = age - 0.3 - k * 0.18; if (a2 > 0 && a2 < 1.1) fx.ring(v.x, v.y + 0.1, v.z, (1 + a2 * 9) * sc, k ? x.colors[p] ?? GOLDC : GOLDC, (1 - a2 / 1.1) * 1.6); }
        if (age > 0.25 && age < 0.9) fx.glow(v.x, v.y + 2.5 * sc, v.z, (5 + (age - 0.25) * 10) * sc, GOLDC, (1 - (age - 0.25) / 0.65) * 1.3);
        break;
      }
      default: break;
    }
  }
  for (const V of views) V.endHits();
  // speed streaks around racers riding a pad or a boosted move
  if (!x.low || Math.floor(x.wall * 30) % 2 === 0) for (let s = 0; s < x.poses.length; s++) {
    const P = x.poses[s];
    if (!x.shown[s] || !(P.act === 'pad' || P.act === 'boost' || (P.act === 'hop' && P.boosted))) continue;
    if (x.multi && P.board !== x.focus) continue;
    const V = views[P.board]; if (!V) continue;
    const sc = V.root.scale.x, R = x.pos[s];
    const yaw = V.kit.shape.heading(P.laneA, P.s) + V.root.rotation.y;
    const col = P.act === 'pad' ? CYANC : c.copy(x.colors[s] ?? WHITE).lerp(WHITE, 0.4);
    for (let k = 0; k < 7; k++) {
      const ph = (x.wall * 3.2 + k * 0.37) % 1, side = ((k * 0.61) % 1 - 0.5) * 1.5 * sc, up = (((k * 0.37) % 1) - 0.3) * 0.7 * sc;
      const back = ph * 2.6 * sc;
      fx.streak(R.x + Math.cos(yaw) * side - Math.sin(yaw) * back, R.y + up, R.z - Math.sin(yaw) * side - Math.cos(yaw) * back, yaw, (1.4 + k % 3 * 0.5) * sc, 0.06 * sc, col, Math.sin(ph * Math.PI) * 1.5);
    }
  }
}
