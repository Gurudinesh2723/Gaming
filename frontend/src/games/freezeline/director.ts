/**
 * Freeze Line camera director (pure maths, called from useFrame): establishing crane up the Sentinel, flyover to the
 * start, backs of the robots on the line, then during the race a side tracking shot on green, the Sentinel's own
 * view over its shoulder on the warning and STOP, close cuts with slow motion on zaps, near misses and photo
 * finishes, the finish line when the cut is nearly full, and an orbit of the podium at the end.
 */
import * as THREE from 'three';
import type { GameSource } from '../common/source';
import type { World } from './arena';
import { FF, FG, FP, FST, LIGHT, flField, flGlobal, FS } from './frames';

export interface Cam { p: THREE.Vector3; l: THREE.Vector3; init: boolean; shot: string; until: number; lastCut: number; seen: number; key: string; orbit: number; greenShot: number }
export const newCam = (): Cam => ({ p: new THREE.Vector3(-40, 18, 30), l: new THREE.Vector3(), init: false, shot: 'pack', until: 0, lastCut: 0, seen: -1, key: '', orbit: 0, greenShot: 0 });

const TP = new THREE.Vector3(), TL = new THREE.Vector3();

export function direct(c: Cam, camera: THREE.PerspectiveCamera, mode: string, follow: number | null, world: World, source: GameSource, wall: number, dt: number, portrait: boolean) {
  const f = world.frame, n = source.participants.length, set = world.set;
  if (!set) return;
  const ok = f.length >= n * FS;
  const L = set.f.length, W = set.f.width, mid = set.mid;
  const X = (s: number) => flField(f, s, FF.Z) - mid, Z = (s: number) => flField(f, s, FF.X);
  const st = (s: number) => flField(f, s, FF.State);
  const racing = (s: number) => { const v = st(s); return v === FST.Move || v === FST.Brake || v === FST.Frozen || v === FST.Wobble || v === FST.Idle; };
  const towerX = L / 2 + 9;
  const far = portrait ? 1.45 : 1;
  const key = `${world.round}:${world.phase}`;
  if (key !== c.key) { c.key = key; c.init = false; c.shot = 'pack'; c.orbit = 0; }
  // front of the field: centroid of the eight most advanced racers
  const order: number[] = [];
  if (ok) for (let s = 0; s < n; s++) if (racing(s)) order.push(s);
  order.sort((a, b) => X(b) - X(a));
  const top = order.slice(0, 8);
  let cx = -mid, cz = 0;
  if (top.length) { cx = 0; for (const s of top) { cx += X(s); cz += Z(s); } cx /= top.length; cz /= top.length; }
  const lead = order[0] ?? -1;
  let px = -40, py = 18, pz = 30, lx = 0, ly = 0, lz = 0, k = 2.2;
  const chase = (s: number) => { lx = X(s) + 4; ly = 1; lz = Z(s) * 0.8; px = X(s) - 8 * far; py = 4.4; pz = Z(s) + 4.5 * far; k = 4; };
  if (!ok) { px = -mid - 20; py = 16; pz = 26; }
  else if (mode === 'overview') { lx = 0; px = -mid * 0.3; py = (L * 0.4 + 6) * far; pz = (W * 0.7 + 7) * far; k = 1.6; }
  else if (mode === 'tower') { lx = cx - 4; lz = cz * 0.5; px = towerX + 5; py = 19; pz = 9; k = 2.5; }
  else if (mode === 'follow' || mode === 'leader') {
    const s = mode === 'follow' && follow != null && follow >= 0 && follow < n && racing(follow) ? follow : lead;
    if (s >= 0) chase(s); else { lx = 0; px = -mid; py = 14; pz = 20; }
  } else {
    const ph = world.phase, pt = world.pt;
    const act = world.lastAction;
    if (ph === FP.Intro) {
      if (pt < 3) { const u = pt / 3, e = u * u * (3 - 2 * u); lx = towerX; ly = 6 + e * 13; lz = 0; px = towerX - 14 - e * 6; py = 1.5 + e * 9; pz = (portrait ? 14 : 10) - e * 3; k = 3.5; }
      else { const u = Math.min(1, (pt - 3) / 3); const xx = towerX - 6 - u * (L + 6); lx = xx - 10; ly = 0; px = xx + 4; py = 10 - u * 4; pz = (portrait ? 12 : 9) + Math.sin(u * 3) * 3; k = 3; }
    } else if (ph === FP.Countdown) {
      lx = towerX * 0.4; ly = 2.5; lz = 0; px = -mid - 7 * far; py = 2.2; pz = 3; k = 3;
    } else if (ph === FP.Results) {
      c.orbit += dt * 0.25;
      const sw = Math.sin(c.orbit * 0.7) * 1.1; lx = mid + 3; ly = 1; px = mid + 3 - Math.cos(sw) * 10 * far; py = 4.5; pz = Math.sin(sw) * 10 * far; k = 2.5;
    } else if (ph === FP.Ended) {
      let w = -1;
      for (let s = 0; s < n; s++) if (st(s) === FST.Crossed && flField(f, s, FF.Order) === 1) w = s;
      c.orbit += dt * 0.3;
      const wx = w >= 0 ? X(w) : mid + 3, wz = w >= 0 ? Z(w) : 0;
      const sw = Math.sin(c.orbit * 0.7) * 1.1; lx = wx; ly = 1.6; lz = wz; px = wx - Math.cos(sw) * 7 * far; py = 2.6; pz = wz + Math.sin(sw) * 7 * far; k = 3;
    } else {
      if (act && act.t !== c.seen && source.t - act.t < 0.6 && source.t >= act.t && wall - c.lastCut > 2.6) {
        c.seen = act.t; c.lastCut = wall; c.init = false; c.shot = 'action'; c.until = wall + (act.kind === 'photo' ? 3 : 2.4);
        c.greenShot = act.slot;
        if (act.kind === 'photo' || (act.kind === 'near' && act.slot === lead) || act.kind === 'cross') source.slowmo(0.3, 1.3);
        else if (act.kind === 'zap' || act.kind === 'bump') source.slowmo(0.55, 0.8);
      }
      const quota = flGlobal(f, n, FG.Quota), through = flGlobal(f, n, FG.Crossed);
      const finishCam = quota - through <= 2 && lead >= 0 && mid - X(lead) < 9;
      const warn = world.light === LIGHT.Cue || world.light === LIGHT.Red || world.light === LIGHT.Charge;
      if (c.shot === 'action' && wall < c.until) {
        const s = c.greenShot;
        const sx = X(s), sz = Z(s), side = sz > 0 ? -1 : 1;
        lx = sx + 0.5; ly = 1.1; lz = sz; px = sx - 4.4 * far; py = 3; pz = sz + side * 5.6 * far; k = 5;
      } else if (finishCam) {
        if (c.shot !== 'finish') { c.shot = 'finish'; c.init = false; }
        lx = X(lead) - 2; ly = 1; lz = Z(lead) * 0.5; px = mid + 5; py = 2.4; pz = Z(lead) * 0.5 + (portrait ? 5 : 7.5); k = 2.6;
      } else if (warn) {
        if (c.shot !== 'tower') { c.shot = 'tower'; c.init = wall - c.lastCut > 1.2 ? false : c.init; c.lastCut = wall; }
        lx = cx - 4; ly = 0; lz = cz * 0.6; px = towerX + 5; py = 19; pz = 9; k = 3.5;
      } else {
        if (c.shot !== 'pack') { c.shot = 'pack'; c.init = false; }
        const spread = top.length ? Math.max(5, X(top[0]) - X(top[top.length - 1])) : 8;
        const back = Math.min(15, 7 + spread * 0.4) * far;
        lx = cx + 2.5; ly = 1.2; lz = cz * 0.4; px = cx - back * 0.55; py = 3.2 + back * 0.3; pz = cz * 0.4 + back * 0.8; k = 2;
      }
    }
  }
  const P = TP.set(px, py, pz), Lk = TL.set(lx, ly, lz);
  if (!c.init) { c.p.copy(P); c.l.copy(Lk); c.init = true; }
  c.p.lerp(P, 1 - Math.exp(-dt * k));
  c.l.lerp(Lk, 1 - Math.exp(-dt * k * 1.4));
  camera.position.copy(c.p);
  if (world.shake > 0.01) { const t = wall * 41; camera.position.x += Math.sin(t) * world.shake * 0.2; camera.position.y += Math.cos(t * 1.3) * world.shake * 0.16; }
  camera.lookAt(c.l);
}
