/**
 * Storm Isle camera framing: the shortest camera distance along a view direction so that a set of key points (the
 * standing islands inside the play area, the safe circle rim, the agents still alive) all project inside a screen box.
 * Allocation free: the director calls it every frame.
 */
import * as THREE from 'three';

const MAXP = 512;
const PTS = new Float32Array(MAXP * 3);
let np = 0;
const F = new THREE.Vector3(), Rt = new THREE.Vector3(), U = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

export function fitReset() { np = 0; }
export function fitCount() { return np; }
export function fitPoint(x: number, y: number, z: number) {
  if (np >= MAXP) return;
  PTS[np * 3] = x; PTS[np * 3 + 1] = y; PTS[np * 3 + 2] = z; np++;
}
/** k points round a circle at height y */
export function fitCircle(x: number, y: number, z: number, r: number, k = 8) {
  for (let i = 0; i < k; i++) { const a = (i / k) * Math.PI * 2; fitPoint(x + Math.cos(a) * r, y, z + Math.sin(a) * r); }
}
/** centre of the fit points' bounding box (x, z) and their mean height */
export function fitCentre(out: THREE.Vector3) {
  if (!np) return out.set(0, 0, 0);
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y = 0;
  for (let i = 0; i < np; i++) { const x = PTS[i * 3], z = PTS[i * 3 + 2]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); y += PTS[i * 3 + 1]; }
  return out.set((x0 + x1) / 2, y / np, (z0 + z1) / 2);
}

/**
 * Distance d so camera = look + dir * d sees every point within |x| < mx and yLo < y < yHi (fractions of the half
 * view; yLo negative). dir: unit vector from the look target towards the camera.
 */
export function fitDistance(look: THREE.Vector3, dir: THREE.Vector3, fovDeg: number, aspect: number, mx = 0.92, yLo = -0.8, yHi = 0.72, lo = 10, hi = 4000) {
  const t0 = Math.tan((fovDeg * Math.PI) / 360), tLo = t0 * yLo, tHi = t0 * yHi, tx = t0 * aspect * mx;
  F.copy(dir).multiplyScalar(-1);
  Rt.crossVectors(F, UP); if (Rt.lengthSq() < 1e-6) Rt.set(1, 0, 0); Rt.normalize();
  U.crossVectors(Rt, F);
  const ok = (d: number) => {
    const cx = look.x + dir.x * d, cy = look.y + dir.y * d, cz = look.z + dir.z * d;
    for (let i = 0; i < np; i++) {
      const vx = PTS[i * 3] - cx, vy = PTS[i * 3 + 1] - cy, vz = PTS[i * 3 + 2] - cz;
      const z = vx * F.x + vy * F.y + vz * F.z;
      if (z <= 1) return false;
      const x = vx * Rt.x + vy * Rt.y + vz * Rt.z, y = vx * U.x + vy * U.y + vz * U.z;
      if (Math.abs(x) > tx * z || y > tHi * z || y < tLo * z) return false;
    }
    return true;
  };
  if (ok(lo)) return lo;
  for (let it = 0; it < 16; it++) { const m = (lo + hi) / 2; if (ok(m)) hi = m; else lo = m; }
  return hi;
}

/** unit direction from an orbit angle and an elevation angle (radians) */
export function orbitDir(out: THREE.Vector3, ang: number, elev: number) {
  const c = Math.cos(elev);
  return out.set(Math.sin(ang) * c, Math.sin(elev), Math.cos(ang) * c);
}
