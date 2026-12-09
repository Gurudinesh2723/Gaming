/**
 * Spire of Rings camera framing: finds the shortest camera distance along a view direction so that a set of key
 * points (spire foundations, ring rims and summit crowns) all project inside a safe screen box. Allocation free so the
 * director can call it every frame.
 */
import * as THREE from 'three';
import type { SpireSite } from './venueView';

const MAXP = 96;
const PTS = new Float32Array(MAXP * 3);
let np = 0;
const F = new THREE.Vector3(), Rt = new THREE.Vector3(), U = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

export function fitReset() { np = 0; }
export function fitPoint(x: number, y: number, z: number) {
  if (np >= MAXP) return;
  PTS[np * 3] = x; PTS[np * 3 + 1] = y; PTS[np * 3 + 2] = z; np++;
}
/** eight rim points at the foundation and a crown point for each spire (rim radius r * scale, crown height top) */
export function fitSites(sites: SpireSite[], top: (i: number) => number, rimTopFrac = 0.35) {
  sites.forEach((s, i) => {
    const rr = s.r * s.scale, h = top(i);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      fitPoint(s.x + Math.cos(a) * rr, 0, s.z + Math.sin(a) * rr);
      if (k % 2 === 0) fitPoint(s.x + Math.cos(a) * rr * 0.75, h * rimTopFrac, s.z + Math.sin(a) * rr * 0.75);
    }
    fitPoint(s.x, h, s.z);
  });
}

/**
 * Distance d so that camera = look + dir * d sees every fit point within |x| < mx and yLo < y < yHi (NDC fractions,
 * yLo negative: the band can be lopsided to keep clear of HUD panels).
 * dir: unit vector from the look target towards the camera.
 */
export function fitDistance(look: THREE.Vector3, dir: THREE.Vector3, fovDeg: number, aspect: number, mx = 0.9, yLo = -0.84, yHi = 0.84, lo = 3, hi = 900) {
  const t0 = Math.tan((fovDeg * Math.PI) / 360), tLo = t0 * yLo, tHi = t0 * yHi, tx = Math.tan((fovDeg * Math.PI) / 360) * aspect * mx;
  F.copy(dir).multiplyScalar(-1);
  Rt.crossVectors(F, UP); if (Rt.lengthSq() < 1e-6) Rt.set(1, 0, 0); Rt.normalize();
  U.crossVectors(Rt, F);
  const ok = (d: number) => {
    const cx = look.x + dir.x * d, cy = look.y + dir.y * d, cz = look.z + dir.z * d;
    for (let i = 0; i < np; i++) {
      const vx = PTS[i * 3] - cx, vy = PTS[i * 3 + 1] - cy, vz = PTS[i * 3 + 2] - cz;
      const z = vx * F.x + vy * F.y + vz * F.z;
      if (z <= 0.5) return false;
      const x = vx * Rt.x + vy * Rt.y + vz * Rt.z, y = vx * U.x + vy * U.y + vz * U.z;
      if (Math.abs(x) > tx * z || y > tHi * z || y < tLo * z) return false;
    }
    return true;
  };
  if (ok(lo)) return lo;
  for (let it = 0; it < 14; it++) { const m = (lo + hi) / 2; if (ok(m)) hi = m; else lo = m; }
  return hi;
}

/** unit direction from an orbit angle and an elevation angle (radians) */
export function orbitDir(out: THREE.Vector3, ang: number, elev: number) {
  const c = Math.cos(elev);
  return out.set(Math.sin(ang) * c, Math.sin(elev), Math.cos(ang) * c);
}
