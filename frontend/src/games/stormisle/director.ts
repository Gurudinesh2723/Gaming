/**
 * Storm Isle camera director (pure maths, called from useFrame): tracks the airship in the drop, swoops over the
 * gliders, then during the royale cuts between the hottest fight (most agents firing close together), eliminations of
 * note, supply drops, the vault and collapses, with a wide overview every so often and an orbit of the final circle
 * late on. cup100 alternates between the two qualifier lobbies; the end orbits the champion.
 */
import * as THREE from 'three';
import type { GameSource } from '../common/source';
import { SB, SF, SFL, SP, ST, sBoard, sField } from './frames';
import { fitCentre, fitCircle, fitCount, fitDistance, fitReset, orbitDir } from './fit';
import type { World } from './scene';

export interface Cam { p: THREE.Vector3; l: THREE.Vector3; init: boolean; shot: string; until: number; lastCut: number; seen: number; slot: number; board: number; orbit: number; hotT: number; hot: number; wideAt: number; fx: number; fy: number; fz: number }
export const newCam = (): Cam => ({ p: new THREE.Vector3(0, 300, 400), l: new THREE.Vector3(), init: false, shot: '', until: 0, lastCut: 0, seen: -1, slot: -1, board: 0, orbit: 0, hotT: -9, hot: -1, wideAt: 0, fx: 0, fy: 0, fz: 0 });

const TP = new THREE.Vector3(), TL = new THREE.Vector3(), V = new THREE.Vector3(), W = new THREE.Vector3(), LK = new THREE.Vector3(), DIR = new THREE.Vector3();

/** fit points: the standing islands inside (or touching) the safe circle of each board on screen, plus its rim */
function fitPlay(world: World, boards: number[], circleOnly: boolean) {
  const sc = world.scene!, f = world.frame, n = sc.n, set = sc.set;
  fitReset();
  for (const b of boards) {
    const info = set.boards[b];
    if (!info) continue;
    const ox = set.offset[b] ?? 0, T = sc.track.boards[b];
    const on = sBoard(f, n, b, SB.Active) === 1 && sBoard(f, n, b, SB.StormPhase) > 0;
    const zx = on ? sBoard(f, n, b, SB.ZoneX) : 0, zz = on ? sBoard(f, n, b, SB.ZoneZ) : 0, zr = on ? Math.min(info.map.R, sBoard(f, n, b, SB.ZoneR)) : info.map.R;
    if (circleOnly || (on && zr < info.map.R * 0.9)) fitCircle(ox + zx, 4, zz, Math.max(18, zr), 12);
    if (circleOnly) continue;
    for (const isl of info.map.islands) {
      if (T?.collapsed.has(isl.id)) continue;
      if (Math.hypot(isl.x - zx, isl.z - zz) > zr + isl.r * 0.6) continue;
      fitCircle(ox + isl.x, isl.y, isl.z, isl.r * 0.85, 6);
    }
  }
  if (!fitCount()) for (const b of boards) fitCircle(set.offset[b] ?? 0, 0, 0, set.boards[b]?.map.R ?? 250, 12);
}


/** the agent with the most firing agents near it (a fight), on a shown board */
function hottest(world: World, n: number): number {
  const sc = world.scene!, f = world.frame;
  let best = -1, bestScore = 0;
  for (let s = 0; s < n; s++) {
    if (!(sField(f, s, SF.Flags) & SFL.Firing) || !sc.pos(s, V)) continue;
    let score = 1;
    for (let o = 0; o < n; o++) if (o !== s && sField(f, o, SF.Flags) & SFL.Firing && sc.pos(o, W) && W.distanceToSquared(V) < 55 * 55) score++;
    score += sField(f, s, SF.Kills) * 0.3;
    if (score > bestScore) { bestScore = score; best = s; }
  }
  return best;
}

export function direct(c: Cam, camera: THREE.PerspectiveCamera, mode: string, follow: number | null, world: World, source: GameSource, wall: number, dt: number, portrait: boolean) {
  const sc = world.scene;
  if (!sc || !world.ready) return;
  const f = world.frame, n = sc.n, set = sc.set;
  const far = portrait ? 1.6 : 1;
  const show = set.show[world.stage] ?? [0];
  const R = Math.max(...show.map((b) => set.boards[b]?.map.R ?? 250));
  const cx = show.reduce((a, b) => a + (set.offset[b] ?? 0), 0) / show.length;
  const alive = (s: number) => { const st = sField(f, s, SF.State); return st !== ST.Out && st !== ST.Down && st !== ST.Airship && sc.pos(s, V); };
  let px = cx, py = R * 1.1, pz = R * 1.5, lx = cx, ly = 0, lz = 0, k = 1.5;
  const fitShot = (boards: number[], circleOnly: boolean, elev: number, spin: number) => {
    fitPlay(world, boards, circleOnly);
    fitCentre(LK);
    c.orbit += dt * spin;
    orbitDir(DIR, c.orbit, portrait ? Math.min(1.25, elev + 0.25) : elev);
    const d = fitDistance(LK, DIR, camera.fov, camera.aspect, 0.94, portrait ? -0.62 : -0.8, portrait ? 0.5 : 0.74);
    lx = LK.x; ly = LK.y; lz = LK.z; px = LK.x + DIR.x * d; py = LK.y + DIR.y * d; pz = LK.z + DIR.z * d; k = 1.4;
  };
  const wide = () => fitShot(show, false, show.length > 1 ? 0.62 : 0.5, 0.03);
  void R; void cx;
  const chase = (s: number, d = 16) => {
    if (!sc.pos(s, V)) return false;
    const yaw = (sField(f, s, SF.Yaw) * Math.PI) / 180;
    const st = sField(f, s, SF.State);
    const dd = (st === ST.Glide ? d * 1.6 : d) * far;
    lx = V.x; ly = V.y + 1.6; lz = V.z;
    px = V.x - Math.cos(yaw) * dd * 0.85 + Math.sin(yaw) * dd * 0.4; py = V.y + 3 + dd * (portrait ? 0.42 : 0.62); pz = V.z - Math.sin(yaw) * dd * 0.85 - Math.cos(yaw) * dd * 0.4; k = 2.6;
    return true;
  };
  const orbitAt = (x: number, y: number, z: number, r: number, h: number) => { c.orbit += dt * 0.12; lx = x; ly = y; lz = z; px = x + Math.cos(c.orbit) * r * far; py = y + h * far; pz = z + Math.sin(c.orbit) * r * far; k = 2; };
  const cut = (shot: string, hold: number) => { if (c.shot !== shot) { c.shot = shot; c.init = false; c.lastCut = wall; } c.until = wall + hold; };
  if (mode === 'overview') wide();
  else if (mode === 'follow' || mode === 'leader') {
    let s = mode === 'follow' && follow != null && follow >= 0 && follow < n && alive(follow) ? follow : -1;
    if (s < 0) { let bk = -1; for (let o = 0; o < n; o++) if (alive(o) && sField(f, o, SF.Kills) > bk) { bk = sField(f, o, SF.Kills); s = o; } }
    if (s < 0 || !chase(s)) wide();
  } else if (mode === 'circle') {
    const b = show[Math.floor(wall / 12) % show.length];
    const ox = set.offset[b] ?? 0, zr = Math.max(20, sBoard(f, n, b, SB.ZoneR));
    void ox; void zr; fitShot([b], true, 0.6, 0.08);
  } else {
    const ph = world.phase;
    const b0 = show[c.board % show.length] ?? show[0];
    const air = sBoard(f, n, b0, SB.Airship);
    let gl = -1, gn = 0;
    for (let s = 0; s < n; s++) if (sField(f, s, SF.State) === ST.Glide && sField(f, s, SF.Board) === b0 && sc.pos(s, V)) { gn++; if (gl < 0 || (s * 7 + Math.floor(wall / 4)) % 5 === 0) gl = s; }
    const act = world.action;
    const fresh = act && act.t !== c.seen && source.t >= act.t && source.t - act.t < 1.5 && (wall - c.lastCut > 3 || act.weight >= 1);
    if (ph === SP.Ended || sc.track.winner >= 0) {
      const w = sc.track.winner;
      if (w >= 0 && sc.pos(w, V)) { cut('win', 99); orbitAt(V.x, V.y + 1.6, V.z, 14, 6.5); } else wide();
    } else if (ph === SP.Interlude) { cut('wide', 3); wide(); }
    else if ((ph === SP.Intro || ph === SP.Flight || (air >= 0 && air <= 1 && gn < 3)) && air >= -0.5) {
      const bi = set.boards[b0];
      if (air >= 0 && air <= 1 && bi) {
        const a = bi.airship, ox = set.offset[b0] ?? 0, hx = a.to[0] - a.from[0], hz = a.to[1] - a.from[1], L = Math.hypot(hx, hz) || 1;
        const x = ox + a.from[0] + hx * air, z = a.from[1] + hz * air;
        cut('airship', 1);
        // look ahead of and below the ship at the islands and the jumpers; the ship stays small near the top of the frame
        lx = x + (hx / L) * 25; ly = a.y * 0.35; lz = z + (hz / L) * 25;
        px = x - (hx / L) * 55 * far - (hz / L) * 120 * far; py = a.y + 22; pz = z - (hz / L) * 55 * far + (hx / L) * 120 * far; k = 2;
      } else wide();
    } else if (gn >= 3 && gl >= 0) { cut('glide', 2); if (!chase(gl, 22)) wide(); }
    else {
      const holdSupply = (c.shot === 'supply' || c.shot === 'vault') && wall < c.until;
      if (fresh && act && !(holdSupply && act.kind === 'collapse')) {
        c.seen = act.t;
        if (act.kind === 'elim' || act.kind === 'win') { cut('action', act.weight >= 1 ? 5 : 3.5); c.slot = act.slot; c.fx = act.x; c.fy = act.y; c.fz = act.z; if (act.weight >= 1) source.slowmo(0.4, 1.2); }
        else if (act.kind !== 'drop' && act.kind !== 'fight' && act.kind !== 'bounty') { cut(act.kind, act.kind === 'collapse' ? 3 : act.kind === 'supply' ? 5.5 : 4.5); c.fx = act.x; c.fy = act.y; c.fz = act.z; c.slot = act.kind === 'collapse' ? act.slot : -1; c.board = act.board; }
      }
      const late = sBoard(f, n, b0, SB.StormPhase) >= 5;
      if (wall < c.until && c.shot === 'action') { if (!(c.slot >= 0 && alive(c.slot) && chase(c.slot, 13))) orbitAt(c.fx, c.fy + 1, c.fz, 18, 8); }
      else if (wall < c.until && (c.shot === 'supply' || c.shot === 'vault')) orbitAt(c.fx, c.fy + (c.shot === 'supply' ? 14 : 3), c.fz, 42, 20);
      else if (wall < c.until && c.shot === 'collapse') {
        const isl = set.boards[c.board]?.map.islands.find((i) => i.id === c.slot), ox = set.offset[c.board] ?? 0;
        if (isl) orbitAt(ox + isl.x, isl.y - 10, isl.z, isl.r * 2.6 + 40, isl.r + 30); else wide();
      } else if (wall > c.wideAt && wall < c.wideAt + 6) { cut('wide', 0.5); wide(); }
      else if (late && (Math.floor(wall / 9) % 3 === 0)) {
        const ox = set.offset[b0] ?? 0, zr = Math.max(15, sBoard(f, n, b0, SB.ZoneR));
        cut('circle', 1); void ox; void zr; fitShot([b0], true, 0.55, 0.08);
      } else {
        if (wall - c.hotT > 4 || !alive(c.hot)) { c.hotT = wall; const h = hottest(world, n); if (h !== c.hot && h >= 0) { c.hot = h; } }
        if (wall > c.wideAt + 34) { c.wideAt = wall; c.board++; }
        if (c.hot >= 0 && alive(c.hot)) { cut('fight' + c.hot, 1); chase(c.hot, 18); } else { cut('wide', 1); wide(); }
      }
    }
  }
  const P = TP.set(px, py, pz), Lk = TL.set(lx, ly, lz);
  if (!c.init) { c.p.copy(P); c.l.copy(Lk); c.init = true; }
  c.p.lerp(P, 1 - Math.exp(-dt * k));
  c.l.lerp(Lk, 1 - Math.exp(-dt * k * 1.5));
  camera.position.copy(c.p);
  if (world.shake > 0.01) { const t = wall * 41; camera.position.x += Math.sin(t) * world.shake * 1.2; camera.position.y += Math.cos(t * 1.3) * world.shake; }
  camera.lookAt(c.l);
}
