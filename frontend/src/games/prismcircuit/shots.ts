/**
 * Prism Circuit camera shots for the director: chase cam behind a racer, low flyover along a track, the photo finish
 * hold across the line and a tight action framing. Each writes a camera position, look target, fov and smoothing into
 * a reusable Cam; nothing allocates.
 */
import * as THREE from 'three';
import { PFL } from './frames';
import type { PrismArena } from './PrismStage';
import type { TrackView } from './trackKit';

export interface Cam { p: THREE.Vector3; l: THREE.Vector3; fov: number; k: number }
const a = new THREE.Vector3(), b = new THREE.Vector3();

/** racer forward yaw in world space */
export function racerYaw(A: PrismArena, s: number): number {
  const P = A.model.poses[s], V = A.cur?.views[Math.max(0, P.board)];
  if (!V) return 0;
  const lane = P.k > 0.5 ? P.laneB : P.laneA;
  return V.kit.shape.heading(lane, P.flags & PFL.Finished ? 0.9 : P.s) + V.root.rotation.y;
}

/** low chase camera behind a racer, looking past it down the track */
export function chase(A: PrismArena, s: number, out: Cam, portrait: boolean, wall: number) {
  const w = A.pos[s], P = A.model.poses[s], V = A.cur?.views[Math.max(0, P.board)];
  const sc = V?.root.scale.x ?? 1;
  const yaw = racerYaw(A, s) + Math.sin(wall * 0.4) * 0.12;
  const d = (portrait ? 6.2 : 4.6) * sc, h = (portrait ? 2.6 : 1.7) * sc;
  out.p.set(w.x - Math.sin(yaw) * d, w.y + h, w.z - Math.cos(yaw) * d);
  out.l.set(w.x + Math.sin(yaw) * 3.2 * sc, w.y + 0.25 * sc, w.z + Math.cos(yaw) * 3.2 * sc);
  out.fov = portrait ? 58 : 50; out.k = 3.2;
}

/** sweeping low pass along the outside of a track, looking ahead along the lanes */
export function flyover(V: TrackView, s0: number, el: number, out: Cam, portrait: boolean) {
  const sh = V.kit.shape, sc = V.root.scale.x, lap = sh.lap;
  const s = (s0 + el * 1.15) % lap;
  if (sh.kind === 'triple') sh.pos(4.6, s, a, 0); else sh.pos(8.2, s, a);
  a.y += (sh.kind === 'triple' ? 3.2 : 2.3) * (portrait ? 1.4 : 1);
  a.applyMatrix4(V.root.matrixWorld);
  if (sh.kind === 'triple') sh.pos(2.5, s + 5, b, 1); else sh.pos(2.5, s + 4.5, b);
  b.applyMatrix4(V.root.matrixWorld);
  out.p.copy(a); out.l.copy(b);
  out.fov = portrait ? 62 : 52; out.k = 4;
  void sc;
}

/** photo finish: beside the line at deck height, looking across the lanes, slow push in while holding */
export function photo(V: TrackView, el: number, out: Cam, portrait: boolean) {
  const sh = V.kit.shape, sc = V.root.scale.x;
  const lv = sh.kind === 'triple' ? 0 : -1;
  const side = sh.kind === 'triple' ? 5.2 : 15;
  const push = Math.min(1, el / 3) * 2.2;
  sh.pos(side - push, -2.2, a, lv); a.y += 2.2;
  a.applyMatrix4(V.root.matrixWorld);
  sh.pos(sh.kind === 'triple' ? 0.5 : 2.5, 0.25, b, lv); b.y += 0.45;
  b.applyMatrix4(V.root.matrixWorld);
  out.p.copy(a); out.l.copy(b);
  out.fov = (portrait ? 44 : 28) - Math.min(1, el / 3) * 3; out.k = 5;
  void sc;
}

/** tight framing on a moment (bump, unlock, overcharge) */
export function action(A: PrismArena, s: number, ang: number, out: Cam, portrait: boolean) {
  const w = A.pos[s], P = A.model.poses[s], V = A.cur?.views[Math.max(0, P.board)];
  const sc = V?.root.scale.x ?? 1;
  const d = (portrait ? 13 : 9.5) * sc;
  out.l.set(w.x, w.y, w.z);
  out.p.set(w.x + Math.sin(ang) * d * 0.7, w.y + d * 0.72, w.z + Math.cos(ang) * d * 0.7);
  out.fov = portrait ? 52 : 42; out.k = 2.4;
}

/** champion orbit after the final */
export function champion(A: PrismArena, orbit: number, out: Cam, portrait: boolean) {
  const w = A.pos[A.winner], P = A.model.poses[A.winner], V = A.cur?.views[Math.max(0, P.board)];
  const d = 6.8 * (V?.root.scale.x ?? 1) * (portrait ? 1.7 : 1);
  // stay on the outside of the track (the winner parks beside the gate) and sway around that side
  const o = V ? V.root.position : w, out0 = Math.atan2(w.x - o.x, w.z - o.z), ang = out0 + Math.sin(orbit * 0.5) * 0.85;
  out.l.set(w.x, w.y + 0.3, w.z);
  out.p.set(w.x + Math.sin(ang) * d, w.y + d * 0.5, w.z + Math.cos(ang) * d);
  out.fov = portrait ? 50 : 40; out.k = 1.6;
}
