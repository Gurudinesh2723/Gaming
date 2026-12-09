/**
 * Procedural humanoid robot boxers (original designs), sculpted from smooth lathe / ellipsoid armor shells.
 * Real THREE.Skeleton: every armor piece is rigid-skinned (weight 1) to its bone, so poses never stretch.
 * One SkinnedMesh per material slot (paint / trim / chrome / glow) → 4 draw calls per robot, shared geometry per frame type.
 * Silhouettes: slugger (massive chest & gloves), outboxer (tall, long-limbed, lean), swarmer (compact, thick legs),
 * counterpuncher (sleek, angular crest, shielded forearms).
 * Bone-local frame: +X forward, +Y up, robot's LEFT = -Z; limbs hang along -Y from their joint.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BoxerFrame } from '@vortrix/sim';
import { CH, HIP_X, HIP_Y, HIP_Z, J, JOINTS } from './anim';

export interface Dims {
  hipH: number; spine: number; chest: number; neck: number; shY: number; shW: number; ua: number; fa: number; hipW: number; th: number; sh: number;
  chestW: number; depth: number; waist: number; arm: number; glove: number; thigh: number; head: number;
}
const DIMS: Record<BoxerFrame, Dims> = {
  slugger: { hipH: 0.97, spine: 0.13, chest: 0.2, neck: 0.31, shY: 0.27, shW: 0.24, ua: 0.31, fa: 0.28, hipW: 0.11, th: 0.45, sh: 0.44, chestW: 0.58, depth: 0.64, waist: 0.36, arm: 1.2, glove: 1.15, thigh: 1.14, head: 0.97 },
  outboxer: { hipH: 1.04, spine: 0.14, chest: 0.21, neck: 0.32, shY: 0.28, shW: 0.215, ua: 0.34, fa: 0.31, hipW: 0.1, th: 0.49, sh: 0.48, chestW: 0.5, depth: 0.6, waist: 0.28, arm: 0.92, glove: 0.98, thigh: 0.93, head: 0.95 },
  swarmer: { hipH: 0.91, spine: 0.12, chest: 0.19, neck: 0.29, shY: 0.25, shW: 0.23, ua: 0.29, fa: 0.27, hipW: 0.11, th: 0.42, sh: 0.41, chestW: 0.57, depth: 0.66, waist: 0.34, arm: 1.1, glove: 1.08, thigh: 1.22, head: 0.95 },
  counterpuncher: { hipH: 0.99, spine: 0.13, chest: 0.2, neck: 0.31, shY: 0.27, shW: 0.225, ua: 0.32, fa: 0.29, hipW: 0.105, th: 0.46, sh: 0.45, chestW: 0.54, depth: 0.62, waist: 0.3, arm: 1.0, glove: 1.03, thigh: 1.02, head: 0.97 },
};

const PARENT = [-1, J.hips, J.spine, J.chest, J.neck, J.chest, J.shL, J.elL, J.chest, J.shR, J.elR, J.hips, J.hipL, J.kneeL, J.hips, J.hipR, J.kneeR];

function restOffsets(d: Dims): THREE.Vector3[] {
  const o: THREE.Vector3[] = [];
  o[J.hips] = new THREE.Vector3(0, d.hipH, 0);
  o[J.spine] = new THREE.Vector3(0, d.spine, 0);
  o[J.chest] = new THREE.Vector3(0, d.chest, 0);
  o[J.neck] = new THREE.Vector3(-0.01, d.neck, 0);
  o[J.head] = new THREE.Vector3(0.01, 0.09, 0);
  o[J.shL] = new THREE.Vector3(-0.01, d.shY, -d.shW); o[J.elL] = new THREE.Vector3(0, -d.ua, 0); o[J.wrL] = new THREE.Vector3(0, -d.fa, 0);
  o[J.shR] = new THREE.Vector3(-0.01, d.shY, d.shW); o[J.elR] = new THREE.Vector3(0, -d.ua, 0); o[J.wrR] = new THREE.Vector3(0, -d.fa, 0);
  o[J.hipL] = new THREE.Vector3(0, -0.07, -d.hipW); o[J.kneeL] = new THREE.Vector3(0, -d.th, 0); o[J.ankleL] = new THREE.Vector3(0, -d.sh, 0);
  o[J.hipR] = new THREE.Vector3(0, -0.07, d.hipW); o[J.kneeR] = new THREE.Vector3(0, -d.th, 0); o[J.ankleR] = new THREE.Vector3(0, -d.sh, 0);
  return o;
}

/* ---------------------------------------------------------------- sculpting helpers (bone-local, all indexed, smooth normals) */
type Part = { g: THREE.BufferGeometry; bone: number };
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), SC = new THREE.Vector3(), P = new THREE.Vector3();
function place(g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  M.compose(P.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), SC.set(sx, sy, sz));
  g.applyMatrix4(M);
  return g;
}
/** Smooth surface of revolution through [y, r] control points (any order; ends should close to r≈0). x = depth scale, z = width scale. */
function lathe(pts: [number, number][], seg = 20, sx = 1, sz = 1, n = 20) {
  const s = [...pts].sort((a, b) => a[0] - b[0]);
  const curve = new THREE.SplineCurve(s.map(([y, r]) => new THREE.Vector2(r, y)));
  const pp = curve.getPoints(n).map((v) => new THREE.Vector2(Math.max(0.0015, v.x), v.y));
  pp[0].x = 0.0015; pp[pp.length - 1].x = 0.0015;
  const g = new THREE.LatheGeometry(pp, seg);
  g.scale(sx, 1, sz);
  return g;
}
/** muscular limb shell hanging from the joint: radius top → belly (at fraction m) → bottom over length len */
function limb(len: number, rTop: number, rBelly: number, rBot: number, m = 0.35, seg = 18, sx = 1, sz = 1) {
  return lathe([
    [0.03, rTop * 0.35], [0.0, rTop * 0.92], [-len * 0.12, rTop], [-len * m, rBelly], [-len * 0.82, rBot * 1.05], [-len, rBot * 0.85], [-len - 0.025, rBot * 0.3],
  ], seg, sx, sz, 22);
}
const ell = (rx: number, ry: number, rz: number, ws = 18, hs = 12) => new THREE.SphereGeometry(1, ws, hs).scale(rx, ry, rz);
const ball = (r: number) => new THREE.SphereGeometry(r, 16, 12);
/** glowing accent arc (thin torus segment) */
const arc = (R: number, tube: number, ang = Math.PI * 2, seg = 28) => new THREE.TorusGeometry(R, tube, 5, seg, ang);
/** slice of a (scaled) sphere facing +X: horizontal span w (rad) around the front, polar band [t0, t0+h] */
const band = (r: number, w: number, t0: number, h: number) => new THREE.SphereGeometry(r, 24, 4, Math.PI - w / 2, w, t0, h);
/** thin glowing strip (capsule) between two points in bone space */
function strip(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r = 0.006) {
  const len = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
  const g = new THREE.CapsuleGeometry(r, Math.max(0.001, len), 2, 5);
  const dir = new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0).normalize();
  Q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  M.compose(P.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), Q, SC.set(1, 1, 1));
  return g.applyMatrix4(M);
}

interface Built { paint: Part[]; trim: Part[]; mech: Part[]; glow: Part[] }

function buildParts(frame: BoxerFrame, d: Dims): Built {
  const paint: Part[] = [], trim: Part[] = [], mech: Part[] = [], glow: Part[] = [];
  const A = (g: THREE.BufferGeometry, bone: number) => paint.push({ g, bone });
  const T = (g: THREE.BufferGeometry, bone: number) => trim.push({ g, bone });
  const Mc = (g: THREE.BufferGeometry, bone: number) => mech.push({ g, bone });
  const G = (g: THREE.BufferGeometry, bone: number) => glow.push({ g, bone });
  const slug = frame === 'slugger', out = frame === 'outboxer', swarm = frame === 'swarmer', cp = frame === 'counterpuncher';
  const W = d.chestW / 2, D = d.depth, wa = d.waist / 2;

  /* ---- pelvis: chrome core + armored trunks plate + glowing belt */
  Mc(place(ell(0.13, 0.12, wa * 0.95), 0, -0.04, 0), J.hips);
  T(place(lathe([[-0.19, 0.02], [-0.17, wa * 0.85], [-0.07, wa * 1.15], [0.04, wa * 1.1], [0.1, wa * 1.0], [0.12, 0.02]], 26, 0.74, 1), 0, 0, 0), J.hips);
  G(place(arc(wa * 1.07, 0.008), 0, 0.07, 0, Math.PI / 2, 0, 0, 0.75, 1, 1), J.hips);
  A(place(ell(0.05, 0.085, 0.085), wa * 0.7, -0.09, 0, 0, 0, -0.15), J.hips); // front cup plate
  for (const s of [-1, 1]) Mc(place(ell(0.05, 0.06, 0.03), 0, -0.07, s * wa * 1.0), J.hips); // hip-joint housings

  /* ---- spine: tapered chrome waist + sculpted abs + obliques */
  Mc(place(lathe([[-0.07, 0.02], [-0.05, wa * 0.98], [d.spine * 0.5, wa * 0.9], [d.spine + 0.06, wa * 1.0], [d.spine + 0.1, 0.02]], 22, 0.78, 1), 0, 0, 0), J.spine);
  A(place(ell(0.06, (d.spine + 0.12) * 0.62, wa * 0.62, 22, 16), wa * 0.42, d.spine * 0.42, 0, 0, 0, -0.08), J.spine); // abdominal plate
  for (let row = 0; row < 2; row++) Mc(strip(wa * 0.47 + 0.035, -0.0 + (row + 1) * (d.spine + 0.06) / 3, -wa * 0.5, wa * 0.47 + 0.035, (row + 1) * (d.spine + 0.06) / 3, wa * 0.5, 0.007), J.spine); // ab grooves
  Mc(strip(wa * 0.47 + 0.045, -0.05, 0, wa * 0.47 + 0.035, d.spine + 0.04, 0, 0.007), J.spine); // linea alba groove
  for (const s of [-1, 1]) A(place(ell(0.06, (d.spine + 0.1) * 0.55, 0.04), 0, d.spine * 0.45, s * wa * 0.78, s * 0.15, 0, 0), J.spine); // obliques

  /* ---- chest: V-taper ribcage shell, pecs, traps, back plates, reactor core */
  const cTop = d.shY + 0.06;
  A(lathe([[-0.12, 0.03], [-0.1, wa * 0.85], [0.0, W * 0.78], [cTop * 0.45, W * 0.95], [cTop * 0.72, W], [cTop * 0.9, W * 0.9], [cTop, W * 0.62], [cTop + 0.03, 0.03]], 30, D, 1, 30), J.chest);
  for (const s of [-1, 1]) {
    // pec plates (slightly proud of the shell, tilted downward/outward)
    A(place(ell(0.06, 0.1 * (slug ? 1.1 : 1), W * 0.42, 22, 14), W * D * 0.86, cTop * 0.66, s * W * 0.42, s * 0.12, s * 0.18, -0.22), J.chest);
    G(strip(W * D * 0.96, cTop * 0.48, s * W * 0.12, W * D * 0.82, cTop * 0.44, s * W * 0.72, 0.006), J.chest); // under-pec light line
    G(strip(W * D * 0.2, cTop * 0.18, s * W * 0.93, -W * D * 0.3, cTop * 0.62, s * W * 0.93, 0.006), J.chest); // flank light line
    // traps: slope from neck to shoulder
    A(place(ell(0.08, 0.055, W * 0.36), -0.02, cTop * 0.96, s * W * 0.36, s * 0.42, 0, 0), J.chest);
    // lats / back plate wings
    A(place(ell(0.07, cTop * 0.42, W * 0.32), -W * D * 0.7, cTop * 0.55, s * W * 0.5, s * 0.1, -s * 0.3, 0.05), J.chest);
  }
  Mc(place(new THREE.CylinderGeometry(0.06, 0.07, 0.04, 24), W * D * 0.96, cTop * 0.36, 0, 0, 0, -Math.PI / 2), J.chest); // reactor housing
  G(place(new THREE.CylinderGeometry(0.042, 0.042, 0.044, 24), W * D * 0.97, cTop * 0.36, 0, 0, 0, -Math.PI / 2), J.chest); // reactor core
  G(place(arc(0.072, 0.006), W * D * 0.985, cTop * 0.36, 0, 0, Math.PI / 2, 0), J.chest);
  if (!out) for (const s of [-1, 1]) Mc(place(new THREE.CylinderGeometry(0.028, 0.036, 0.18, 12), -W * D * 0.9, cTop * 0.7, s * W * 0.22, 0, 0, 0.35), J.chest); // back exhausts
  Mc(place(new THREE.TorusGeometry(0.07, 0.022, 10, 22), 0, cTop + 0.005, 0, Math.PI / 2, 0, 0), J.chest); // collar ring

  /* ---- shoulders: deltoid caps (paint) over chrome ball joints */
  for (const [bone, s] of [[J.shL, -1], [J.shR, 1]] as const) {
    const a = d.arm;
    Mc(ball(0.075 * a), bone);
    A(place(lathe([[-0.15, 0.03], [-0.11, 0.062], [-0.04, 0.082], [0.025, 0.078], [0.07, 0.035], [0.082, 0.01]], 22, 1.08, 1.0), 0, -0.01, s * 0.015, s * 0.28, 0, 0, a, a, a), bone);
    G(place(arc(0.081 * a, 0.006, Math.PI * 0.9), 0, -0.035 * a, s * 0.02, Math.PI / 2 + s * 0.28, 0, Math.PI * 0.05, 1.05, 1, 1), bone); // deltoid rim light
    if (slug || cp) T(place(ell(0.07, 0.025, 0.06), 0, 0.075 * a, s * 0.03, s * 0.35, 0, 0), bone); // shoulder crown plate
  }

  /* ---- neck & head: helmet shell, glossy black visor, glowing eye slit, jaw guard, frame crest */
  Mc(place(lathe([[-0.04, 0.02], [-0.02, 0.06], [0.06, 0.05], [0.12, 0.055], [0.14, 0.02]], 16), 0, 0, 0), J.neck);
  for (const s of [-1, 1]) Mc(place(new THREE.CylinderGeometry(0.014, 0.014, 0.13, 6), 0.025, 0.06, s * 0.05, s * 0.18, 0, 0), J.neck); // neck pistons
  const h = d.head * 1.1;
  const hy = (y: number) => y * h;
  // helmet: egg profile, deeper front-to-back, narrower side-to-side
  A(place(lathe([[hy(-0.02), 0.02], [hy(0.0), 0.075], [hy(0.06), 0.1], [hy(0.13), 0.112], [hy(0.19), 0.104], [hy(0.235), 0.072], [hy(0.258), 0.02]], 28, 1.12, 0.93), 0, 0, 0, 0, 0, 0, h, 1, h), J.head);
  // face: dark glossy visor bowl + jaw guard
  Mc(place(band(0.118, 2.3, Math.PI / 2 - 0.42, 0.62), -0.005, hy(0.12), 0, 0, 0, 0, 1.12 * h, 1.05 * h, 0.95 * h), J.head);
  G(place(band(0.121, cp ? 1.7 : 2.1, Math.PI / 2 - 0.2, 0.11), -0.005, hy(0.12), 0, 0, 0, 0, 1.12 * h, 1.05 * h, 0.95 * h), J.head); // eye slit
  A(place(ell(0.045, 0.045, 0.08), 0.07 * h, hy(0.035), 0, 0, 0, -0.3), J.head); // jaw guard
  G(strip(0.113 * h, hy(0.035), -0.03, 0.113 * h, hy(0.035), 0.03, 0.004), J.head); // mouth grille light
  for (const s of [-1, 1]) {
    Mc(place(new THREE.CylinderGeometry(0.036, 0.036, 0.03, 18), -0.005, hy(0.12), s * 0.104 * h, Math.PI / 2, 0, 0), J.head); // ear pods
  }
  // crest per frame
  if (out) T(place(lathe([[-0.16, 0.003], [-0.1, 0.018], [0.05, 0.016], [0.11, 0.003]], 10, 1, 0.5), -0.02, hy(0.235), 0, 0, 0, Math.PI / 2 - 0.25), J.head); // aero fin
  if (cp) { T(place(ell(0.14, 0.03, 0.022), -0.02, hy(0.24), 0, 0, 0, -0.2), J.head); for (const s of [-1, 1]) G(strip(0.1 * h, hy(0.2), s * 0.06, -0.06, hy(0.245), s * 0.075, 0.004), J.head); }
  if (swarm) T(place(ell(0.06, 0.03, 0.1 * h), 0.085 * h, hy(0.19), 0, 0, 0, -0.35), J.head); // heavy brow
  if (slug) for (const s of [-1, 1]) T(place(ell(0.055, 0.06, 0.03), 0.03, hy(0.07), s * 0.1 * h, s * 0.1, 0, 0), J.head); // cheek guards
  G(strip(0.02, hy(0.255), 0, -0.12, hy(0.19), 0, 0.005), J.head); // crown light line

  /* ---- arms: chrome joints, muscular paint shells, padded gloves */
  for (const [sh, el, wr, s] of [[J.shL, J.elL, J.wrL, -1], [J.shR, J.elR, J.wrR, 1]] as const) {
    const a = d.arm;
    Mc(place(new THREE.CylinderGeometry(0.04 * a, 0.04 * a, d.ua, 12), 0, -d.ua / 2, 0), sh);
    A(place(limb(d.ua * 0.86, 0.072 * a, 0.083 * a, 0.058 * a, 0.42, 20, 1.08, 0.98), 0, -0.05, 0), sh); // bicep / tricep
    G(strip(0.07 * a, -d.ua * 0.25, 0, 0.068 * a, -d.ua * 0.72, 0, 0.005), sh);
    Mc(ball(0.054 * a), el);
    A(place(limb(d.fa * 0.82, 0.066 * a, 0.072 * a, 0.054 * a, 0.28, 20, 1.0, 1.0), 0, -0.03, 0), el); // forearm
    if (cp) T(place(ell(0.035, d.fa * 0.4, 0.075 * a), -0.06 * a, -d.fa * 0.48, 0, 0, 0, 0.06), el); // shield vane
    T(place(new THREE.CylinderGeometry(0.06 * a, 0.062 * a, 0.035, 22), 0, -d.fa * 0.8, 0), el); // wrist band
    G(place(arc(0.0625 * a, 0.005), 0, -d.fa * 0.8 - 0.02, 0, Math.PI / 2, 0, 0), el);
    // glove: cuff → padded fist (knuckle roll along -Y), thumb
    const gl = d.glove;
    A(place(lathe([[0.03, 0.03], [0.02, 0.065], [-0.04, 0.085], [-0.1, 0.112], [-0.17, 0.118], [-0.225, 0.1], [-0.255, 0.05], [-0.262, 0.01]], 24, 0.9, 1.0, 28), 0.008, 0, 0, 0, 0, 0, gl, gl, gl), wr);
    A(place(ell(0.034, 0.075, 0.036, 14, 10), 0.075 * gl, -0.1 * gl, -s * 0.06 * gl, s * 0.2, 0, 0.25), wr); // thumb
    G(place(arc(0.074 * gl, 0.006), 0, -0.012, 0, Math.PI / 2, 0, 0, 1, 1, 1), wr); // cuff light ring
    T(place(ell(0.012, 0.05 * gl, 0.08 * gl, 10, 8), 0.1 * gl, -0.15 * gl, 0), wr); // knuckle stripe pad (trim colour)
  }

  /* ---- legs: thick quads, knee caps, calves, armored boots */
  for (const [hip, kn, an, s] of [[J.hipL, J.kneeL, J.ankleL, -1], [J.hipR, J.kneeR, J.ankleR, 1]] as const) {
    const t = d.thigh;
    Mc(ball(0.075 * t), hip);
    Mc(place(new THREE.CylinderGeometry(0.05 * t, 0.045 * t, d.th, 12), 0, -d.th / 2, 0), hip);
    A(place(limb(d.th * 0.92, 0.1 * t, 0.108 * t, 0.07 * t, 0.3, 22, 1.12, 0.98), 0.008, -0.025, 0), hip); // quad shell
    G(strip(0.115 * t, -d.th * 0.2, s * 0.03, 0.09 * t, -d.th * 0.75, s * 0.015, 0.005), hip);
    Mc(ball(0.062 * t), kn);
    A(place(ell(0.045, 0.07, 0.065 * t), 0.06 * t, -0.005, 0, 0, 0, -0.12), kn); // knee cap
    Mc(place(new THREE.CylinderGeometry(0.04 * t, 0.035 * t, d.sh, 12), 0, -d.sh / 2, 0), kn);
    A(place(limb(d.sh * 0.78, 0.072 * t, 0.082 * t, 0.055 * t, 0.3, 20, 1.08, 0.95), -0.006, -0.05, 0), kn); // calf / shin
    G(strip(0.075 * t, -d.sh * 0.25, 0, 0.06 * t, -d.sh * 0.65, 0, 0.005), kn);
    // boot (trim colour): ankle cuff + rounded foot + chrome sole
    Mc(ball(0.05), an);
    T(place(lathe([[-0.06, 0.05], [0.0, 0.07], [0.07, 0.065], [0.09, 0.03]], 18, 1.05, 0.92), 0, -0.02, 0), an);
    T(place(ell(0.15, 0.06, 0.068 * t, 22, 12), 0.07, -0.06, 0), an);
    Mc(place(ell(0.16, 0.022, 0.072 * t, 22, 8), 0.07, -0.1, 0), an);
    G(strip(-0.06, -0.09, s * 0.071 * t, 0.2, -0.09, s * 0.066 * t, 0.004), an);
  }
  return { paint, trim, mech, glow };
}

/* ---------------------------------------------------------------- skinned assembly */
export interface RobotGeo { paint: THREE.BufferGeometry; trim: THREE.BufferGeometry; mech: THREE.BufferGeometry; glow: THREE.BufferGeometry; rest: THREE.Vector3[]; dims: Dims }
const geoCache = new Map<BoxerFrame, RobotGeo>();

export function robotGeometry(frame: BoxerFrame): RobotGeo {
  const f = (DIMS[frame] ? frame : 'slugger') as BoxerFrame;
  let r = geoCache.get(f);
  if (r) return r;
  const d = DIMS[f];
  const rest = restOffsets(d);
  const world: THREE.Matrix4[] = [];
  for (let i = 0; i < JOINTS; i++) {
    const m = new THREE.Matrix4().makeTranslation(rest[i].x, rest[i].y, rest[i].z);
    world[i] = PARENT[i] >= 0 ? world[PARENT[i]].clone().multiply(m) : m;
  }
  const parts = buildParts(f, d);
  const assemble = (list: Part[]) => {
    const gs = list.map(({ g, bone }) => {
      g.applyMatrix4(world[bone]);
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      const n = g.getAttribute('position').count;
      const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) { si[i * 4] = bone; sw[i * 4] = 1; }
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
      return g;
    });
    const m = mergeGeometries(gs)!;
    gs.forEach((g) => g.dispose());
    m.computeBoundingSphere();
    m.boundingSphere!.radius += 1.5;
    return m;
  };
  r = { paint: assemble(parts.paint), trim: assemble(parts.trim), mech: assemble(parts.mech), glow: assemble(parts.glow), rest, dims: d };
  geoCache.set(f, r);
  return r;
}

export async function prebuildRobots(frames: BoxerFrame[]) {
  for (const f of new Set(frames)) { await new Promise((r) => setTimeout(r, 0)); robotGeometry(f); }
}

export interface RobotMats { paint: THREE.Material; trim: THREE.Material; mech: THREE.Material; glow: THREE.Material }
export interface RobotInstance {
  root: THREE.Group;
  bones: THREE.Bone[];
  meshes: THREE.SkinnedMesh[];
  rest: THREE.Vector3[];
  dims: Dims;
  glove(side: -1 | 1, out: THREE.Vector3): THREE.Vector3;
  headPos(out: THREE.Vector3): THREE.Vector3;
  chestPos(out: THREE.Vector3): THREE.Vector3;
  apply(pose: Float32Array): void;
  dispose(): void;
}
/** distance from the wrist joint to the glove's striking surface centre */
export const GLOVE_REACH = 0.17;

export function makeRobot(frame: BoxerFrame, mats: RobotMats, shadows: boolean): RobotInstance {
  const geo = robotGeometry(frame);
  const bones: THREE.Bone[] = [];
  for (let i = 0; i < JOINTS; i++) {
    const b = new THREE.Bone();
    b.position.copy(geo.rest[i]);
    b.rotation.order = 'YXZ';
    bones.push(b);
    if (PARENT[i] >= 0) bones[PARENT[i]].add(b);
  }
  const root = new THREE.Group();
  root.add(bones[0]);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  const meshes = [
    new THREE.SkinnedMesh(geo.paint, mats.paint), new THREE.SkinnedMesh(geo.trim, mats.trim),
    new THREE.SkinnedMesh(geo.mech, mats.mech), new THREE.SkinnedMesh(geo.glow, mats.glow),
  ];
  for (const m of meshes) {
    m.bind(skeleton);
    m.castShadow = shadows && m.material !== mats.glow;
    m.receiveShadow = shadows && m.material !== mats.glow;
    m.frustumCulled = false;
    root.add(m);
  }
  const gl = geo.dims.glove;
  const hs = geo.dims.head;
  return {
    root, bones, meshes, rest: geo.rest, dims: geo.dims,
    glove(side, out) { return bones[side < 0 ? J.wrL : J.wrR].localToWorld(out.set(0.01, -GLOVE_REACH * gl, 0)); },
    headPos(out) { return bones[J.head].localToWorld(out.set(0.03, 0.12 * hs, 0)); },
    chestPos(out) { return bones[J.spine].localToWorld(out.set(0.1, 0.12, 0)); },
    apply(p: Float32Array) {
      for (let i = 0; i < JOINTS; i++) bones[i].rotation.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
      const r0 = geo.rest[J.hips];
      bones[J.hips].position.set(r0.x + p[HIP_X], r0.y + p[HIP_Y], r0.z + p[HIP_Z]);
    },
    dispose() { skeleton.dispose(); },
  };
}
export { CH };
