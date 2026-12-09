/**
 * Procedural armored derby cars (original designs). Each chassis is built ONCE per page from sculpted, subdivided
 * primitives and merged into a handful of geometries — one per material slot — so a car is 4 draw calls (+ shared
 * instanced wheels). Car-local frame: +X forward, +Y up, +Z = sim "left" (see SmashStage heading mapping).
 * Body vertices are dense enough for the vertex-shader dent field (carMaterials.ts) to crumple them.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ChassisId } from '@vortrix/sim';

export interface CarModel {
  chassis: ChassisId;
  paint: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  lights: THREE.BufferGeometry;   // white/blue LEDs (front, roof bar)
  tail: THREE.BufferGeometry;     // red tail LEDs
  /** half extents of the body (for the dent field + shield) */
  half: THREE.Vector3;
  wheelR: number;
  wheelW: number;
  /** wheel hub positions (car-local); [0,1] front, [2,3] rear */
  wheels: THREE.Vector3[];
  /** where exhaust / engine smoke comes out (car-local) */
  exhaust: THREE.Vector3[];
  engine: THREE.Vector3;
  plateFront: THREE.Vector3;
  plateRear: THREE.Vector3;
  rideHeight: number;
}

interface Spec {
  L: number; W: number; bodyW: number; clear: number; belt: number;
  hoodDrop: number; noseTaper: number; cabin: [number, number]; cabinH: number; cabinInset: number; rake: number;
  wheelR: number; wheelW: number; wheelX: [number, number];
}

const SPECS: Record<ChassisId, Spec> = {
  // heavy rammer: long, tall, giant spiked ram
  brute: { L: 4.9, W: 2.45, bodyW: 2.05, clear: 0.42, belt: 1.12, hoodDrop: 0.22, noseTaper: 0.12, cabin: [-1.35, 0.55], cabinH: 0.62, cabinInset: 0.2, rake: 0.42, wheelR: 0.48, wheelW: 0.42, wheelX: [1.45, -1.5] },
  // low, sleek wedge with a wing
  interceptor: { L: 4.7, W: 2.25, bodyW: 1.95, clear: 0.28, belt: 0.86, hoodDrop: 0.3, noseTaper: 0.2, cabin: [-1.15, 0.45], cabinH: 0.5, cabinInset: 0.26, rake: 0.62, wheelR: 0.42, wheelW: 0.36, wheelX: [1.5, -1.45] },
  // armoured brick
  tank: { L: 5.1, W: 2.6, bodyW: 2.3, clear: 0.46, belt: 1.25, hoodDrop: 0.08, noseTaper: 0.06, cabin: [-1.6, 0.5], cabinH: 0.62, cabinInset: 0.16, rake: 0.25, wheelR: 0.52, wheelW: 0.46, wheelX: [1.6, -1.6] },
  // short buggy, exposed cage, huge tyres
  scout: { L: 3.9, W: 2.2, bodyW: 1.7, clear: 0.5, belt: 1.0, hoodDrop: 0.18, noseTaper: 0.18, cabin: [-0.95, 0.55], cabinH: 0.6, cabinInset: 0.18, rake: 0.5, wheelR: 0.52, wheelW: 0.44, wheelX: [1.25, -1.2] },
};

const ss = (e0: number, e1: number, x: number) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

/** subdivided box whose vertices are reshaped by fn(x,y,z normalized -1..1 / 0..1) → absolute position */
function sculpt(segs: [number, number, number], fn: (u: number, v: number, w: number, out: THREE.Vector3) => void) {
  const g = new THREE.BoxGeometry(2, 1, 2, segs[0], segs[1], segs[2]);
  g.translate(0, 0.5, 0);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    fn(p.getX(i), p.getY(i), p.getZ(i), v);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g.toNonIndexed();
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  g.translate(x, y, z);
  return g.toNonIndexed();
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);
function tube(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, seg = 6) {
  _a.set(ax, ay, az); _b.set(bx, by, bz);
  const len = _a.distanceTo(_b);
  const g = new THREE.CylinderGeometry(r, r, len, seg, 1, false);
  _q.setFromUnitVectors(_up, _b.clone().sub(_a).normalize());
  g.applyQuaternion(_q);
  g.translate((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
  return g.toNonIndexed();
}

function cone(r: number, h: number, x: number, y: number, z: number, dir: THREE.Vector3, seg = 6) {
  const g = new THREE.ConeGeometry(r, h, seg);
  g.translate(0, h / 2, 0);
  _q.setFromUnitVectors(_up, dir.clone().normalize());
  g.applyQuaternion(_q);
  g.translate(x, y, z);
  return g.toNonIndexed();
}

function merge(list: THREE.BufferGeometry[]) {
  for (const g of list) { if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2)); }
  const m = mergeGeometries(list, false)!;
  list.forEach((g) => g.dispose());
  m.computeBoundingSphere();
  return m;
}

function buildCar(chassis: ChassisId): CarModel {
  const s = SPECS[chassis];
  const L = s.L, hl = L / 2, bw = s.bodyW / 2;
  const paint: THREE.BufferGeometry[] = [], trim: THREE.BufferGeometry[] = [], glass: THREE.BufferGeometry[] = [], lights: THREE.BufferGeometry[] = [], tail: THREE.BufferGeometry[] = [];
  const beltAt = (x: number) => s.belt - s.hoodDrop * ss(hl * 0.25, hl, x) - 0.05 * ss(-hl * 0.6, -hl, x);

  // ---- hull: tapered nose, sloped hood, chamfered lower nose & tail
  paint.push(sculpt([24, 8, 12], (u, v, w, o) => {
    const x = u * hl;
    const taper = 1 - s.noseTaper * ss(0.55, 1, u) - 0.06 * ss(-0.7, -1, u);
    const top = beltAt(x);
    let bot = s.clear + 0.22 * ss(0.72, 1, u) + 0.16 * ss(-0.8, -1, u);
    if (chassis === 'interceptor') bot = s.clear + 0.1 * ss(0.7, 1, u);
    const y = bot + (top - bot) * v;
    // rounded shoulder: upper edge pulled in
    // sculpted section: rolled shoulder, tucked rocker, rounded corners in plan (no box silhouette)
    const aw = Math.abs(w);
    const shoulder = 1 - 0.16 * ss(0.5, 1, v) * aw * aw - 0.07 * ss(0.35, 0, v) * aw;
    const corner = 1 - 0.14 * ss(0.78, 1, Math.abs(u)) * aw * aw;
    const crown = 0.05 * (1 - aw * aw) * ss(0.7, 1, v);
    o.set(x * (1 - 0.03 * ss(0.85, 1, aw) * ss(0.8, 1, Math.abs(u))), y + crown, w * bw * taper * shoulder * corner);
  }));

  // ---- cabin / greenhouse
  const [c0, c1] = s.cabin;
  const cabBase = s.belt - 0.02;
  paint.push(sculpt([10, 4, 6], (u, v, w, o) => {
    const x0 = c0 + s.rake * 0.35 * v, x1 = c1 - s.rake * v;
    const x = x0 + (x1 - x0) * (u * 0.5 + 0.5);
    const inset = 1 - (s.cabinInset / bw) * v;
    o.set(x, cabBase + s.cabinH * v, w * bw * 0.92 * inset);
  }));

  // ---- glass (slightly proud of the cabin): windshield, rear, sides
  const cabTop = cabBase + s.cabinH;
  {
    const wsx0 = c1 - 0.04, wsx1 = c1 - s.rake + 0.06;
    const wy0 = cabBase + 0.1, wy1 = cabTop - 0.06;
    // windshield as a sculpted thin sheet
    glass.push(sculpt([2, 2, 2], (u, v, w, o) => {
      const t = (u * 0.5 + 0.5);
      const x = wsx0 + (wsx1 - wsx0) * v + 0.02 * t;
      const half = bw * 0.92 * (1 - (s.cabinInset / bw) * v) - 0.08;
      o.set(x + 0.012, wy0 + (wy1 - wy0) * v, w * half);
    }));
    // side windows
    for (const side of [-1, 1]) {
      const zz = side * (bw * 0.92 - s.cabinInset * 0.5 + 0.012);
      glass.push(sculpt([3, 2, 1], (u, v, _w, o) => {
        const x0 = c0 + 0.18 + s.rake * 0.35 * v, x1 = c1 - 0.12 - s.rake * v;
        const yb = cabBase + 0.12, yt = cabTop - 0.08;
        const y = yb + (yt - yb) * v;
        o.set(x0 + (x1 - x0) * (u * 0.5 + 0.5), y, zz - side * (s.cabinInset * (v - 0.5)) + _w * 0.004);
      }));
    }
    glass.push(box(0.03, s.cabinH * 0.55, bw * 1.3, c0 + s.rake * 0.2 - 0.01, cabBase + s.cabinH * 0.5, 0, 0, 0, -0.35));
  }

  // ---- fender flares over each wheel
  const wz = s.W / 2 - s.wheelW / 2;
  const wheels = [new THREE.Vector3(s.wheelX[0], s.wheelR, wz), new THREE.Vector3(s.wheelX[0], s.wheelR, -wz), new THREE.Vector3(s.wheelX[1], s.wheelR, wz), new THREE.Vector3(s.wheelX[1], s.wheelR, -wz)];
  for (const wp of wheels) {
    const side = Math.sign(wp.z);
    paint.push(sculpt([6, 2, 2], (u, v, w, o) => {
      const a = (u * 0.5 + 0.5) * Math.PI; // arch
      const r = s.wheelR + 0.1 + 0.05 * v;
      const x = wp.x + Math.cos(Math.PI - a) * (r + 0.1);
      const y = wp.y + Math.sin(a) * r * 0.85 + 0.04;
      o.set(x, y + v * 0.07, side * (bw - 0.05 + (w * 0.5 + 0.5) * (wz - bw + s.wheelW * 0.55 + 0.06)));
    }));
  }

  // ---- trim: skid plates, side skirts, bumpers, grille, mirrors
  trim.push(box(L * 0.92, 0.12, s.bodyW * 0.96, 0, s.clear + 0.02, 0));
  for (const side of [-1, 1]) {
    trim.push(box(Math.abs(s.wheelX[0] - s.wheelX[1]) - s.wheelR * 2 - 0.15, 0.2, 0.1, (s.wheelX[0] + s.wheelX[1]) / 2, s.clear + 0.13, side * (bw + 0.03)));
    trim.push(box(0.16, 0.08, 0.2, c1 - 0.1, cabBase + 0.1, side * (bw + 0.1))); // mirror
  }
  // rear bumper + tow bar
  trim.push(box(0.2, 0.22, s.bodyW * 0.95, -hl - 0.05, s.clear + 0.2, 0));
  trim.push(box(0.12, 0.3, s.bodyW * 0.7, hl - 0.05, beltAt(hl) - 0.22, 0)); // grille block
  // grille slats
  for (let i = 0; i < 5; i++) trim.push(box(0.04, 0.035, s.bodyW * 0.62, hl + 0.02, beltAt(hl) - 0.32 + i * 0.05, 0));

  // ---- roll cage (all chassis have one; scout's is fully exposed)
  const cageR = chassis === 'scout' ? 0.05 : 0.038;
  const cy = cabTop + (chassis === 'scout' ? 0.12 : 0.02);
  const cx0 = c0 + s.rake * 0.3, cx1 = c1 - s.rake + 0.05;
  const cz = bw * 0.92 - s.cabinInset + (chassis === 'scout' ? 0.08 : 0.03);
  for (const side of [-1, 1]) {
    trim.push(tube(cx0, cy, side * cz, cx1, cy, side * cz, cageR));
    trim.push(tube(cx1, cy, side * cz, c1 + 0.05, s.belt - 0.02, side * (bw - 0.05), cageR));
    trim.push(tube(cx0, cy, side * cz, c0 - 0.1, s.belt - 0.02, side * (bw - 0.05), cageR));
    // window mesh bars (concept: caged windows)
    for (let k = 1; k < 4; k++) {
      const x = cx0 + ((cx1 - cx0) * k) / 4;
      trim.push(tube(x, cy - 0.02, side * (cz + 0.01), x, cabBase + 0.1, side * (bw * 0.92 + 0.02), 0.012, 4));
    }
  }
  trim.push(tube(cx0, cy, -cz, cx0, cy, cz, cageR));
  trim.push(tube(cx1, cy, -cz, cx1, cy, cz, cageR));
  trim.push(tube(cx0, cy, -cz, cx1, cy, cz, cageR * 0.8));
  // windshield cage bars
  for (let k = -2; k <= 2; k++) trim.push(tube(cx1 + 0.02, cy - 0.02, k * 0.18, c1 + 0.06, cabBase + 0.12, k * 0.2, 0.012, 4));

  // ---- roof light bar
  trim.push(box(0.16, 0.08, cz * 1.6, cx1 - 0.1, cy + 0.07, 0));
  for (let k = -3; k <= 3; k++) lights.push(box(0.05, 0.05, 0.14, cx1 - 0.01, cy + 0.07, k * cz * 0.22));

  // ---- headlights: LED strips + eyes
  const hy = beltAt(hl) - 0.08;
  for (const side of [-1, 1]) {
    lights.push(box(0.05, 0.05, bw * 0.55, hl * (1 - 0.005) - 0.02, hy, side * bw * 0.5 * (1 - s.noseTaper)));
    lights.push(box(0.04, 0.12, 0.05, hl - 0.06, hy - 0.08, side * bw * 0.82 * (1 - s.noseTaper)));
    tail.push(box(0.05, 0.08, bw * 0.45, -hl - 0.0, s.belt - 0.16, side * bw * 0.62));
  }

  // ---- chassis-specific signature parts
  const exhaust: THREE.Vector3[] = [];
  if (chassis === 'brute') {
    // spiked battering ram with teeth (concept: front spikes)
    trim.push(box(0.3, 0.42, s.W * 0.98, hl + 0.2, s.clear + 0.3, 0));
    trim.push(box(0.16, 0.12, s.W * 0.9, hl + 0.16, s.clear + 0.6, 0, 0, 0, 0.5));
    for (let k = -4; k <= 4; k++) trim.push(cone(0.06, 0.5, hl + 0.32, s.clear + 0.22 + (k % 2 === 0 ? 0 : 0.18), k * 0.27, new THREE.Vector3(1, -0.08, 0), 5));
    // roof spikes / fins
    for (let k = 0; k < 4; k++) trim.push(cone(0.05, 0.35 + k * 0.05, cx0 + 0.2 + k * 0.3, cy + 0.04, 0, new THREE.Vector3(-0.8, 1, 0), 4));
    // side exhausts
    for (const side of [-1, 1]) {
      trim.push(tube(0.4, s.clear + 0.25, side * (bw + 0.08), -1.1, s.clear + 0.4, side * (bw + 0.08), 0.06, 8));
      exhaust.push(new THREE.Vector3(-1.15, s.clear + 0.42, side * (bw + 0.08)));
    }
    paint.push(box(1.0, 0.12, bw * 1.0, hl - 0.75, beltAt(hl - 0.7) + 0.04, 0)); // hood scoop
    trim.push(box(0.5, 0.16, 0.5, hl - 0.85, beltAt(hl - 0.85) + 0.1, 0)); // blower
  } else if (chassis === 'interceptor') {
    // rear wing + front splitter + side blades
    trim.push(box(0.4, 0.04, s.W * 0.92, -hl + 0.1, s.belt + 0.42, 0, 0, 0, 0.12));
    for (const side of [-1, 1]) {
      trim.push(box(0.36, 0.42, 0.04, -hl + 0.15, s.belt + 0.2, side * s.W * 0.42));
      trim.push(box(1.3, 0.05, 0.08, 0.3, s.clear + 0.3, side * (bw + 0.06), 0, 0, -0.05));
      exhaust.push(new THREE.Vector3(-hl - 0.05, s.clear + 0.25, side * 0.35));
      trim.push(tube(-hl + 0.2, s.clear + 0.25, side * 0.35, -hl - 0.06, s.clear + 0.25, side * 0.35, 0.06, 8));
    }
    trim.push(box(0.4, 0.04, s.W * 0.9, hl + 0.1, s.clear + 0.06, 0));
    trim.push(box(0.6, 0.08, s.W * 0.8, hl, s.clear + 0.18, 0, 0, 0, 0.35)); // ram wedge
    paint.push(box(0.9, 0.04, 0.5, hl - 0.8, beltAt(hl - 0.8) + 0.02, 0, 0, 0, -0.08));
  } else if (chassis === 'tank') {
    // armour plates with bolts, front dozer blade
    for (const side of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        const x = -1.4 + k * 1.3;
        paint.push(box(1.15, 0.45, 0.07, x, s.clear + 0.45, side * (bw + 0.05)));
        for (const bx of [-0.48, 0.48]) for (const by of [-0.15, 0.15]) trim.push(box(0.06, 0.06, 0.04, x + bx, s.clear + 0.45 + by, side * (bw + 0.1)));
      }
      exhaust.push(new THREE.Vector3(-1.2, cabTop + 0.35, side * 0.6));
      trim.push(tube(-1.2, s.belt, side * 0.6, -1.2, cabTop + 0.35, side * 0.6, 0.07, 8));
    }
    trim.push(sculpt([6, 3, 2], (u, v, w, o) => {
      const curve = Math.sin(v * Math.PI) * 0.12;
      o.set(hl + 0.32 + curve + w * 0.05, s.clear + 0.05 + v * 0.75, u * s.W * 0.55);
    }));
    for (let k = -3; k <= 3; k++) trim.push(box(0.12, 0.7, 0.05, hl + 0.3, s.clear + 0.4, k * 0.3, 0, 0, 0));
    trim.push(box(0.9, 0.18, 1.2, -0.3, cabTop + 0.09, 0)); // roof hatch
  } else {
    // scout: spare tyre, bull bar, snorkel, exposed engine
    trim.push(tube(hl + 0.15, s.clear + 0.15, -bw * 0.8, hl + 0.15, s.clear + 0.15, bw * 0.8, 0.05, 6));
    trim.push(tube(hl + 0.15, s.clear + 0.65, -bw * 0.7, hl + 0.15, s.clear + 0.65, bw * 0.7, 0.05, 6));
    for (const side of [-1, 1]) {
      trim.push(tube(hl + 0.15, s.clear + 0.15, side * bw * 0.7, hl + 0.15, s.clear + 0.65, side * bw * 0.7, 0.05, 6));
      trim.push(tube(hl + 0.15, s.clear + 0.65, side * bw * 0.7, hl - 0.4, s.belt, side * bw * 0.7, 0.04, 6));
    }
    const tyre = new THREE.TorusGeometry(0.32, 0.13, 8, 16);
    tyre.rotateY(Math.PI / 2);
    tyre.translate(-hl - 0.18, s.belt + 0.05, 0);
    trim.push(tyre.toNonIndexed());
    trim.push(tube(c1 + 0.05, s.belt, bw * 0.95, c1 - 0.1, cabTop + 0.25, bw * 0.95, 0.06, 8));
    exhaust.push(new THREE.Vector3(-hl + 0.3, s.belt + 0.25, -bw * 0.5));
    trim.push(tube(-hl + 0.6, s.belt - 0.1, -bw * 0.5, -hl + 0.3, s.belt + 0.25, -bw * 0.5, 0.055, 8));
    trim.push(box(0.6, 0.25, 0.7, -hl + 0.55, s.belt + 0.08, 0)); // exposed engine block
  }

  return {
    chassis,
    paint: merge(paint), trim: merge(trim), glass: merge(glass), lights: merge(lights), tail: merge(tail),
    half: new THREE.Vector3(hl, s.belt + s.cabinH, s.W / 2),
    wheelR: s.wheelR, wheelW: s.wheelW, wheels,
    exhaust,
    engine: new THREE.Vector3(hl - 0.8, s.belt + 0.1, 0),
    plateFront: new THREE.Vector3(hl + 0.02, s.clear + 0.3, 0),
    plateRear: new THREE.Vector3(-hl - 0.16, s.clear + 0.42, 0),
    rideHeight: 0,
  };
}

const cache = new Map<ChassisId, CarModel>();
export function carModel(chassis: ChassisId): CarModel {
  const key = (SPECS[chassis] ? chassis : 'brute') as ChassisId;
  let m = cache.get(key);
  if (!m) { m = buildCar(key); cache.set(key, m); }
  return m;
}

/** Build the given chassis one per idle slice (no long task). */
export async function prebuildCars(list: ChassisId[]) {
  for (const c of new Set(list)) {
    if (cache.has(c)) continue;
    await new Promise((r) => setTimeout(r, 0));
    carModel(c);
  }
}

/* ---------------------------------------------------------------- wheels (shared, instanced) */
let tyreGeo: THREE.BufferGeometry | null = null, rimGeo: THREE.BufferGeometry | null = null;
/** unit wheel: radius 1, width 1, axis = Z */
export function wheelGeometries() {
  if (tyreGeo && rimGeo) return { tyre: tyreGeo, rim: rimGeo };
  // tyre: lathe profile with sidewall bulge + chunky tread lugs
  const prof: THREE.Vector2[] = [];
  const N = 12;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI;
    prof.push(new THREE.Vector2(0.66 + 0.34 * Math.sin(a) ** 0.6, -0.5 + i / N));
  }
  const lathe = new THREE.LatheGeometry(prof, 28);
  lathe.rotateX(Math.PI / 2);
  const parts: THREE.BufferGeometry[] = [lathe.toNonIndexed()];
  const lugs = 18;
  for (let i = 0; i < lugs; i++) {
    for (const s of [-1, 1]) {
      const a = (i / lugs) * Math.PI * 2 + (s > 0 ? 0.08 : -0.08);
      const g = new THREE.BoxGeometry(0.16, 0.08, 0.42);
      g.rotateZ(0.3 * s);
      g.translate(0, 1.0, s * 0.22);
      g.rotateZ(a);
      parts.push(g.toNonIndexed());
    }
  }
  for (const p of parts) if (!p.getAttribute('uv')) p.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(p.getAttribute('position').count * 2), 2));
  tyreGeo = mergeGeometries(parts)!;
  // rim: dish + spokes + hub
  const rp: THREE.BufferGeometry[] = [];
  const dish = new THREE.CylinderGeometry(0.64, 0.64, 0.7, 20, 1, true); dish.rotateX(Math.PI / 2); rp.push(dish.toNonIndexed());
  const face = new THREE.RingGeometry(0.2, 0.64, 20); face.translate(0, 0, 0.3); rp.push(face.toNonIndexed());
  const face2 = face.clone(); face2.rotateY(Math.PI); rp.push(face2.toNonIndexed());
  for (let i = 0; i < 6; i++) { const g = new THREE.BoxGeometry(0.12, 0.62, 0.12); g.translate(0, 0.32, 0.36); g.rotateZ((i / 6) * Math.PI * 2); rp.push(g.toNonIndexed()); }
  const hub = new THREE.CylinderGeometry(0.2, 0.24, 0.3, 10); hub.rotateX(Math.PI / 2); hub.translate(0, 0, 0.38); rp.push(hub.toNonIndexed());
  for (const p of rp) if (!p.getAttribute('uv')) p.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(p.getAttribute('position').count * 2), 2));
  rimGeo = mergeGeometries(rp)!;
  return { tyre: tyreGeo, rim: rimGeo };
}

/** Low-poly panel shards for flying debris (unit size). */
let shardGeo: THREE.BufferGeometry | null = null;
export function shardGeometry() {
  if (shardGeo) return shardGeo;
  const g = new THREE.BufferGeometry();
  // bent quad (two triangles at an angle) — reads as a torn panel
  const v = [-0.5, 0, -0.35, 0.5, 0.05, -0.4, 0.45, 0.12, 0.3, -0.5, 0, -0.35, 0.45, 0.12, 0.3, -0.4, -0.08, 0.45];
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  g.computeVertexNormals();
  shardGeo = g;
  return g;
}
