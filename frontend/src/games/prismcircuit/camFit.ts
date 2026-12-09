/**
 * Prism Circuit camera framing fit: every board keeps a cached
 * ring of world points along its outer lane edges (and the ring tops of the final), so the director can find the
 * closest camera distance that keeps whole tracks inside a HUD safe screen box (same fit as Spire of Rings, with room
 * for six boards). Allocation free per frame.
 */
import * as THREE from 'three';
import type { TrackView } from './trackKit';

const MAXP = 256;
const PTS = new Float32Array(MAXP * 3);
let np = 0;
const F = new THREE.Vector3(), Rt = new THREE.Vector3(), U = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
function fitReset() { np = 0; }
function fitPoint(x: number, y: number, z: number) { if (np >= MAXP) return; PTS[np * 3] = x; PTS[np * 3 + 1] = y; PTS[np * 3 + 2] = z; np++; }
export function orbitDir(out: THREE.Vector3, ang: number, elev: number) { const c = Math.cos(elev); return out.set(Math.sin(ang) * c, Math.sin(elev), Math.cos(ang) * c); }
/** shortest distance along dir (look to camera) that keeps every loaded point inside |x| < mx, yLo < y < yHi (NDC) */
export function fitDistance(look: THREE.Vector3, dir: THREE.Vector3, fovDeg: number, aspect: number, mx: number, yLo: number, yHi: number, lo = 3, hi = 1200) {
  const t0 = Math.tan((fovDeg * Math.PI) / 360), tLo = t0 * yLo, tHi = t0 * yHi, tx = t0 * aspect * mx;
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
  for (let it = 0; it < 16; it++) { const m = (lo + hi) / 2; if (ok(m)) hi = m; else lo = m; }
  return hi;
}

const CACHE = new WeakMap<TrackView, Float32Array>();
const v = new THREE.Vector3();

/** world points on the outer edges of one board (computed once, the boards never move) */
export function outlineOf(V: TrackView): Float32Array {
  let a = CACHE.get(V);
  if (a) return a;
  const sh = V.kit.shape, lap = sh.lap, K = 12;
  const edges: [number, number][] = sh.kind === 'triple' ? [[1.7, 0], [5.6, 2]] : [[-0.6, 0], [5.6, 0]];
  const out: number[] = [];
  V.root.updateMatrixWorld(true);
  for (const [lane, lv] of edges) for (let k = 0; k < K; k++) {
    sh.pos(lane, (k / K) * lap, v, sh.kind === 'triple' ? lv : -1).applyMatrix4(V.root.matrixWorld);
    out.push(v.x, v.y, v.z);
  }
  // headroom over the deck (racers, trays, the gate)
  v.set(0, sh.top * 0.75, 0).applyMatrix4(V.root.matrixWorld); out.push(v.x, v.y, v.z);
  a = new Float32Array(out);
  CACHE.set(V, a);
  return a;
}

/** loads the fit points of the given boards (all when list is null) and returns their centre in out */
export function fitBoards(views: TrackView[], list: number[] | null, out: THREE.Vector3): THREE.Vector3 {
  fitReset();
  let n = 0; out.set(0, 0, 0);
  const one = (V: TrackView) => {
    const a = outlineOf(V);
    for (let i = 0; i < a.length; i += 3) { fitPoint(a[i], a[i + 1], a[i + 2]); if (i < a.length - 3) { out.x += a[i]; out.y += a[i + 1]; out.z += a[i + 2]; n++; } }
  };
  if (list) for (const b of list) { const V = views[b]; if (V) one(V); }
  else for (const V of views) one(V);
  if (n) out.multiplyScalar(1 / n);
  return out;
}

/** camera distance along orbit (ang, elev) from look so the loaded points fit the safe box */
export function fitAlong(look: THREE.Vector3, dir: THREE.Vector3, ang: number, elev: number, fov: number, aspect: number, portrait: boolean, tight = false) {
  orbitDir(dir, ang, elev);
  const mx = tight ? 0.96 : 0.92;
  const yLo = portrait ? -0.5 : -0.74, yHi = portrait ? 0.42 : 0.78;
  let d = fitDistance(look, dir, fov, aspect, mx, yLo, yHi);
  // recentre: slide the look point so the framed points sit in the middle of the safe box, then fit again
  const t0 = Math.tan((fov * Math.PI) / 360);
  for (let it = 0; it < 2; it++) {
    const cx = look.x + dir.x * d, cy = look.y + dir.y * d, cz = look.z + dir.z * d;
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (let i = 0; i < np; i++) {
      const vx = PTS[i * 3] - cx, vy = PTS[i * 3 + 1] - cy, vz = PTS[i * 3 + 2] - cz;
      const z = Math.max(0.5, vx * F.x + vy * F.y + vz * F.z);
      const x = (vx * Rt.x + vy * Rt.y + vz * Rt.z) / (z * t0 * aspect), y = (vx * U.x + vy * U.y + vz * U.z) / (z * t0);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const dx = (x0 + x1) / 2, dy = (y0 + y1) / 2 - (yLo + yHi) / 2;
    look.addScaledVector(Rt, dx * t0 * aspect * d * 0.9).addScaledVector(U, dy * t0 * d * 0.9);
    d = fitDistance(look, dir, fov, aspect, mx, yLo, yHi);
  }
  return d;
}
