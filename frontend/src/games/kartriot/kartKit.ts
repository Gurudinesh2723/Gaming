/**
 * Kart Riot battle karts (original designs) driven by ProxPlay robot agents.
 * Four body styles (striker, bulldog, phantom, volt) are sculpted ONCE per page from subdivided primitives and merged
 * into one geometry per material slot, shared by every kart of that style. Per kart: paint, trim, metal (chassis, cage,
 * driver torso, all vertex coloured), lights (headlights, exhaust tips, visor, chest light), tail lights, number decals,
 * steering wheel with arms, and the roof weapon pod (frame, spinning barrels, item glow). Tyres, rims, drop shadows and
 * underglow are instanced across all karts. Effects (boost flames, shield, flag, crown, wreck fire, victory arm) only
 * draw while active.
 * Kart local frame: +X forward, +Y up, +Z = sim left. Root rotation.y = -yaw (same as the Survival Crown soldiers).
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { KR_ITEMS, type KrBody } from '@vortrix/sim';
import { ITEM_HEX, KFL, KST, TEAM_HEX } from './frames';

/* ---------------------------------------------------------------- geometry helpers */
type Geo = THREE.BufferGeometry;
/** karts are drawn 22% larger than the sim footprint so a 16 kart arena reads from the TV camera and on a phone */
export const KART_VIS = 1.22;
const _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Color();

function prep(g: Geo, color?: string): Geo {
  let out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  if (!out.getAttribute('normal')) out.computeVertexNormals();
  const n = out.getAttribute('position').count;
  if (!out.getAttribute('uv')) out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  if (color !== undefined) {
    _c.set(color);
    const a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = _c.r; a[i * 3 + 1] = _c.g; a[i * 3 + 2] = _c.b; }
    out.setAttribute('color', new THREE.BufferAttribute(a, 3));
  }
  return out;
}
function place(g: Geo, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): Geo {
  if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  g.translate(x, y, z);
  return g;
}
const rb = (w: number, h: number, d: number, r: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, seg = 2) =>
  place(new RoundedBoxGeometry(w, h, d, seg, Math.min(r, Math.min(w, h, d) / 2 - 1e-3)), x, y, z, rx, ry, rz);
const bx = (w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => place(new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz);
/** cylinder along an axis */
function cyl(rt: number, rbot: number, h: number, seg: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z' = 'y', open = false) {
  const g = new THREE.CylinderGeometry(rt, rbot, h, seg, 1, open);
  if (axis === 'x') g.rotateZ(-Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  return place(g, x, y, z);
}
function tube(ax: number, ay: number, az: number, bx2: number, by: number, bz: number, r: number, seg = 6) {
  _a.set(ax, ay, az); _b.set(bx2, by, bz);
  const g = new THREE.CylinderGeometry(r, r, _a.distanceTo(_b), seg, 1, false);
  _q.setFromUnitVectors(_up, _b.clone().sub(_a).normalize());
  g.applyQuaternion(_q);
  g.translate((ax + bx2) / 2, (ay + by) / 2, (az + bz) / 2);
  return g;
}
const ss = (e0: number, e1: number, x: number) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
/** subdivided box reshaped by fn(u, v, w) with u,w in -1..1 and v in 0..1 */
function sculpt(segs: [number, number, number], fn: (u: number, v: number, w: number, o: THREE.Vector3) => void) {
  const g = new THREE.BoxGeometry(2, 1, 2, segs[0], segs[1], segs[2]);
  g.translate(0, 0.5, 0);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { fn(p.getX(i), p.getY(i), p.getZ(i), v); p.setXYZ(i, v.x, v.y, v.z); }
  g.computeVertexNormals();
  return g;
}
/** flat shaded version (faceted stealth panels) */
function facet(g: Geo) { const n = g.index ? g.toNonIndexed() : g; if (n !== g) g.dispose(); n.deleteAttribute('normal'); n.computeVertexNormals(); return n; }
function merge(list: { g: Geo; c?: string }[]): Geo {
  const parts = list.map((p) => prep(p.g, p.c));
  const m = mergeGeometries(parts, false)!;
  parts.forEach((g) => g.dispose());
  m.computeBoundingSphere();
  return m;
}

/* ---------------------------------------------------------------- body specs */
interface WheelSpec { x: number; z: number; r: number; w: number; front: boolean }
interface BodyGeo {
  paint: Geo; trim: Geo; metal: Geo; lights: Geo; visor: Geo; tail: Geo; decal: Geo; arms: Geo; armPivot: THREE.Vector3;
  wheels: WheelSpec[]; podX: number; podY: number; exhaust: THREE.Vector3[]; flagMount: THREE.Vector3; ride: number;
}
const GUN = '#2b2f37', STEEL = '#c3c9d3', CHROME = '#9aa3b0', DARK = '#17191e', JOINT = '#4a505c';

/** parts every kart shares: floor pan, seat, the robot driver, exhaust, roof pod pylon */
function common(metal: { g: Geo; c?: string }[], paint: { g: Geo; c?: string }[], lights: { g: Geo; c?: string }[], hi: boolean, exhaustX: number, exhaustY: number) {
  const s = hi ? 3 : 2;
  metal.push({ g: rb(1.85, 0.07, 0.84, 0.03, -0.05, 0.19, 0), c: DARK });
  metal.push({ g: rb(0.14, 0.46, 0.52, 0.06, -0.56, 0.56, 0, 0, 0, -0.12, s), c: DARK });
  metal.push({ g: rb(0.44, 0.1, 0.48, 0.04, -0.36, 0.33, 0), c: DARK });
  // robot driver: torso, chest plate, shoulders, neck, hips
  metal.push({ g: rb(0.3, 0.38, 0.38, 0.09, -0.38, 0.62, 0, 0, 0, -0.1, s), c: STEEL });
  metal.push({ g: rb(0.08, 0.24, 0.3, 0.04, -0.22, 0.66, 0, 0, 0, -0.1), c: JOINT });
  for (const z of [-0.22, 0.22]) metal.push({ g: rb(0.18, 0.11, 0.15, 0.05, -0.38, 0.8, z), c: STEEL });
  metal.push({ g: cyl(0.06, 0.07, 0.1, 8, -0.38, 0.86, 0), c: JOINT });
  metal.push({ g: rb(0.34, 0.12, 0.42, 0.05, -0.32, 0.43, 0), c: JOINT });
  // legs reaching to the pedals
  for (const z of [-0.12, 0.12]) metal.push({ g: tube(-0.24, 0.42, z, 0.35, 0.36, z * 0.8, 0.055, 6), c: STEEL });
  // exhaust pipes
  for (const z of [-0.17, 0.17]) metal.push({ g: cyl(0.055, 0.065, 0.3, 10, exhaustX, exhaustY, z, 'x'), c: CHROME });
  // pod pylon
  metal.push({ g: rb(0.1, 0.34, 0.1, 0.03, -0.72, 0.92, 0), c: GUN });
  // helmet in the kart paint
  paint.push({ g: rb(0.32, 0.29, 0.31, 0.11, -0.36, 1.03, 0, 0, 0, 0, hi ? 4 : 2) });
  paint.push({ g: rb(0.24, 0.05, 0.05, 0.02, -0.38, 1.18, 0) });
  // exhaust tips glow
  for (const z of [-0.17, 0.17]) lights.push({ g: cyl(0.045, 0.045, 0.02, 10, exhaustX - 0.16, exhaustY, z, 'x'), c: '#ff8a3a' });
}

/** visor + chest light (kart coloured, built per body so the decal/visor sits right) */
function visorGeo(): Geo {
  return merge([{ g: rb(0.06, 0.1, 0.26, 0.025, -0.2, 1.04, 0) }, { g: rb(0.03, 0.05, 0.12, 0.01, -0.21, 0.72, 0, 0, 0, -0.1) }]);
}

/** steering wheel + arms, built around the wheel centre (the mesh is placed at armPivot and rolled with the steer) */
function armsGeo(pivot: THREE.Vector3): Geo {
  const P = pivot;
  const L: { g: Geo; c?: string }[] = [];
  const wheel = new THREE.TorusGeometry(0.13, 0.024, 6, 18);
  wheel.rotateY(Math.PI / 2);
  L.push({ g: wheel, c: DARK });
  L.push({ g: bx(0.03, 0.03, 0.24, 0, 0, 0), c: DARK });
  L.push({ g: tube(0, 0, 0, 0.22, -0.16, 0, 0.025, 6), c: GUN });
  // shoulders (-0.38, 0.8, +-0.22) relative to the pivot
  const sx = -0.38 - P.x, sy = 0.8 - P.y;
  for (const sgn of [-1, 1]) {
    const ex = sx + 0.12, ey = sy - 0.13, ez = 0.2 * sgn;
    L.push({ g: tube(sx, sy, 0.22 * sgn, ex, ey, ez, 0.045, 6), c: STEEL });
    L.push({ g: tube(ex, ey, ez, 0, 0.02, 0.12 * sgn, 0.04, 6), c: STEEL });
    L.push({ g: place(new THREE.SphereGeometry(0.045, 8, 6), ex, ey, ez), c: JOINT });
    L.push({ g: rb(0.06, 0.07, 0.06, 0.02, 0, 0.02, 0.12 * sgn), c: JOINT });
  }
  return merge(L);
}

function decalGeo(x: number, y: number, z: number, size: number): Geo {
  const a = new THREE.PlaneGeometry(size, size); a.translate(x, y, z + 0.004);
  const b = new THREE.PlaneGeometry(size, size); b.rotateY(Math.PI); b.translate(x, y, -z - 0.004);
  return merge([{ g: a }, { g: b }]);
}

function buildBody(body: KrBody, hi: boolean): BodyGeo {
  const paint: { g: Geo; c?: string }[] = [], trim: { g: Geo; c?: string }[] = [], metal: { g: Geo; c?: string }[] = [], lights: { g: Geo; c?: string }[] = [], tail: { g: Geo; c?: string }[] = [];
  const S = hi ? 1 : 0.6;
  const seg = (n: number) => Math.max(2, Math.round(n * S));
  let wheels: WheelSpec[], decal: Geo, exhaust: THREE.Vector3[], flagMount: THREE.Vector3;
  const armPivot = new THREE.Vector3(-0.1, 0.74, 0);
  const W = (x: number, z: number, r: number, w: number, front: boolean): WheelSpec => ({ x, z, r, w, front });
  switch (body) {
    case 'striker': {
      // low wedge nose with a sloped deck
      paint.push({ g: sculpt([seg(14), seg(4), seg(8)], (u, v, w, o) => {
        const t = u * 0.5 + 0.5; // 0 back .. 1 nose
        const x = 0.02 + t * 1.18;
        const top = 0.56 - 0.3 * ss(0.05, 1, t);
        const bot = 0.2 + 0.05 * ss(0.8, 1, t);
        const hw = 0.5 - 0.14 * ss(0.3, 1, t);
        const aw = Math.abs(w);
        const sh = 1 - 0.22 * ss(0.5, 1, v) * aw * aw;
        o.set(x, bot + (top - bot) * v + 0.03 * (1 - aw * aw) * ss(0.7, 1, v), w * hw * sh);
      }) });
      // cockpit rails and engine hump
      for (const z of [-0.33, 0.33]) paint.push({ g: rb(0.9, 0.16, 0.12, 0.05, -0.2, 0.55, z, 0, 0, 0, 3) });
      paint.push({ g: sculpt([seg(8), seg(3), seg(6)], (u, v, w, o) => {
        const t = u * 0.5 + 0.5; const x = -1.12 + t * 0.58;
        const top = 0.58 + 0.12 * Math.sin(t * Math.PI) - 0.1 * ss(0.85, 1, t);
        const aw = Math.abs(w);
        o.set(x, 0.24 + (top - 0.24) * v, w * (0.4 - 0.08 * ss(0.4, 1, v) * aw * aw));
      }) });
      // side pods
      for (const z of [-0.47, 0.47]) trim.push({ g: rb(1.15, 0.26, 0.24, 0.1, -0.22, 0.36, z, 0, 0, 0, 3) });
      for (const z of [-0.47, 0.47]) metal.push({ g: rb(0.06, 0.16, 0.18, 0.02, 0.36, 0.38, z), c: DARK });
      // front wing and endplates
      trim.push({ g: rb(0.24, 0.04, 1.36, 0.015, 1.13, 0.22, 0) });
      for (const z of [-0.68, 0.68]) paint.push({ g: rb(0.3, 0.14, 0.03, 0.01, 1.12, 0.26, z) });
      // rear wing, struts, endplates
      trim.push({ g: rb(0.3, 0.045, 1.18, 0.015, -1.1, 1.0, 0, 0, 0, 0.08) });
      trim.push({ g: rb(0.2, 0.03, 1.1, 0.01, -1.02, 1.07, 0, 0, 0, 0.18) });
      for (const z of [-0.6, 0.6]) paint.push({ g: rb(0.36, 0.26, 0.03, 0.01, -1.08, 0.94, z) });
      for (const z of [-0.18, 0.18]) metal.push({ g: tube(-0.98, 0.55, z, -1.08, 0.98, z, 0.025), c: GUN });
      lights.push({ g: rb(0.03, 0.05, 0.2, 0.01, 1.16, 0.33, 0.24), c: '#eaf6ff' }, { g: rb(0.03, 0.05, 0.2, 0.01, 1.16, 0.33, -0.24), c: '#eaf6ff' });
      tail.push({ g: rb(0.03, 0.05, 0.3, 0.01, -1.13, 0.5, 0) });
      wheels = [W(0.78, 0.7, 0.26, 0.26, true), W(0.78, -0.7, 0.26, 0.26, true), W(-0.74, 0.7, 0.29, 0.34, false), W(-0.74, -0.7, 0.29, 0.34, false)];
      decal = decalGeo(-0.22, 0.38, 0.59, 0.22);
      exhaust = [new THREE.Vector3(-1.12, 0.38, 0.17), new THREE.Vector3(-1.12, 0.38, -0.17)];
      flagMount = new THREE.Vector3(-0.95, 0.6, 0.3);
      common(metal, paint, lights, hi, -1.08, 0.38);
      break;
    }
    case 'bulldog': {
      // armoured hull: tall box with a sloped glacis and chamfered flanks
      paint.push({ g: sculpt([seg(14), seg(4), seg(8)], (u, v, w, o) => {
        const t = u * 0.5 + 0.5; const x = -1.08 + t * 2.16;
        const top = 0.6 - 0.2 * ss(0.62, 1, t) - 0.06 * ss(0.12, 0, t);
        const bot = 0.2 + 0.1 * ss(0.85, 1, t);
        const aw = Math.abs(w);
        const cham = 1 - 0.14 * ss(0.6, 1, v) * aw;
        // driver bay cut: the deck dips behind the glacis
        const bay = 0.17 * ss(0.2, 0.3, t) * (1 - ss(0.5, 0.58, t)) * ss(0.7, 1, v) * (1 - aw * aw * 0.4);
        o.set(x, bot + (top - bot) * v - bay, w * 0.54 * cham);
      }) });
      // armour plates with rivets
      for (const z of [-0.57, 0.57]) {
        trim.push({ g: rb(1.55, 0.26, 0.06, 0.02, -0.02, 0.42, z, 0, 0, 0) });
        for (let i = 0; i < 5; i++) metal.push({ g: place(new THREE.SphereGeometry(0.022, 6, 4), -0.62 + i * 0.3, 0.5, z * 1.07), c: CHROME });
      }
      trim.push({ g: rb(0.5, 0.05, 0.9, 0.02, 0.72, 0.52, 0, 0, 0, -0.38) });
      // ram bar with teeth
      metal.push({ g: tube(1.22, 0.36, -0.66, 1.22, 0.36, 0.66, 0.06, 10), c: CHROME });
      metal.push({ g: tube(1.16, 0.5, -0.5, 1.16, 0.5, 0.5, 0.045, 10), c: CHROME });
      for (const z of [-0.45, 0, 0.45]) metal.push({ g: tube(1.0, 0.3, z, 1.24, 0.45, z, 0.04), c: GUN });
      for (const z of [-0.55, -0.27, 0, 0.27, 0.55]) metal.push({ g: place(new THREE.ConeGeometry(0.05, 0.16, 6), 1.33, 0.36, z, 0, 0, -Math.PI / 2), c: CHROME });
      // roll hoop
      metal.push({ g: tube(-0.62, 0.55, -0.4, -0.6, 1.22, -0.3, 0.04), c: GUN }, { g: tube(-0.62, 0.55, 0.4, -0.6, 1.22, 0.3, 0.04), c: GUN }, { g: tube(-0.6, 1.22, -0.3, -0.6, 1.22, 0.3, 0.04), c: GUN });
      lights.push({ g: rb(0.04, 0.07, 0.14, 0.015, 1.09, 0.45, 0.32), c: '#fff2d0' }, { g: rb(0.04, 0.07, 0.14, 0.015, 1.09, 0.45, -0.32), c: '#fff2d0' });
      tail.push({ g: rb(0.03, 0.08, 0.14, 0.01, -1.09, 0.5, 0.36) }, { g: rb(0.03, 0.08, 0.14, 0.01, -1.09, 0.5, -0.36) });
      wheels = [W(0.78, 0.74, 0.29, 0.3, true), W(0.78, -0.74, 0.29, 0.3, true), W(-0.74, 0.74, 0.31, 0.36, false), W(-0.74, -0.74, 0.31, 0.36, false)];
      decal = decalGeo(-0.1, 0.42, 0.605, 0.22);
      exhaust = [new THREE.Vector3(-1.14, 0.4, 0.17), new THREE.Vector3(-1.14, 0.4, -0.17)];
      flagMount = new THREE.Vector3(-0.9, 0.62, 0.32);
      common(metal, paint, lights, hi, -1.1, 0.4);
      break;
    }
    case 'phantom': {
      // faceted stealth nose: a flattened four sided spike
      const nose = new THREE.ConeGeometry(0.52, 1.35, 4, 1);
      nose.rotateY(Math.PI / 4); nose.rotateZ(-Math.PI / 2); nose.scale(1, 0.42, 1);
      paint.push({ g: facet(place(nose, 0.66, 0.36, 0)) });
      // angular rear body
      paint.push({ g: facet(sculpt([3, 1, 2], (u, v, w, o) => {
        const t = u * 0.5 + 0.5; const x = -1.12 + t * 1.2;
        const top = 0.5 + 0.08 * (1 - Math.abs(t - 0.4) * 2);
        o.set(x, 0.22 + (top - 0.22) * v, w * (0.5 - 0.16 * v * Math.abs(w)));
      })) });
      // side fins and dorsal fin
      for (const s of [-1, 1]) trim.push({ g: facet(place(new THREE.BoxGeometry(1.1, 0.05, 0.36), -0.25, 0.4, s * 0.58, 0, s * 0.12, 0)) });
      for (const s of [-1, 1]) trim.push({ g: facet(place(new THREE.BoxGeometry(0.4, 0.3, 0.04), -0.75, 0.55, s * 0.74, s * 0.3, 0, 0.4)) });
      const fin = new THREE.Shape(); fin.moveTo(0, 0); fin.lineTo(0.55, 0); fin.lineTo(0.1, 0.42); fin.lineTo(0, 0.42); fin.closePath();
      const finG = new THREE.ExtrudeGeometry(fin, { depth: 0.04, bevelEnabled: false }); finG.translate(-1.08, 0.56, -0.02);
      trim.push({ g: facet(finG) });
      // LED edge strips
      lights.push({ g: bx(0.9, 0.018, 0.018, 0.62, 0.33, 0.27, 0, 0.36, 0), c: '#9fe8ff' }, { g: bx(0.9, 0.018, 0.018, 0.62, 0.33, -0.27, 0, -0.36, 0), c: '#9fe8ff' });
      lights.push({ g: rb(0.02, 0.04, 0.12, 0.008, 1.3, 0.36, 0), c: '#eaf6ff' });
      tail.push({ g: bx(0.02, 0.03, 0.8, -1.13, 0.46, 0) });
      wheels = [W(0.82, 0.7, 0.25, 0.26, true), W(0.82, -0.7, 0.25, 0.26, true), W(-0.76, 0.7, 0.28, 0.32, false), W(-0.76, -0.7, 0.28, 0.32, false)];
      decal = decalGeo(-0.55, 0.38, 0.505, 0.2);
      exhaust = [new THREE.Vector3(-1.12, 0.36, 0.17), new THREE.Vector3(-1.12, 0.36, -0.17)];
      flagMount = new THREE.Vector3(-0.95, 0.58, 0.3);
      common(metal, paint, lights, hi, -1.08, 0.36);
      break;
    }
    default: { // volt: open buggy, roll cage, big rear tyres
      paint.push({ g: rb(1.3, 0.3, 0.78, 0.12, -0.05, 0.36, 0, 0, 0, 0, 3) });
      paint.push({ g: sculpt([seg(8), seg(3), seg(6)], (u, v, w, o) => {
        const t = u * 0.5 + 0.5; const x = 0.55 + t * 0.62;
        const top = 0.5 - 0.18 * ss(0, 1, t);
        const aw = Math.abs(w);
        o.set(x, 0.22 + (top - 0.22) * v, w * (0.38 - 0.1 * t) * (1 - 0.2 * ss(0.5, 1, v) * aw * aw));
      }) });
      for (const z of [-0.42, 0.42]) trim.push({ g: rb(0.8, 0.2, 0.06, 0.03, -0.05, 0.4, z) });
      // nerf bars
      for (const s of [-1, 1]) metal.push({ g: tube(0.4, 0.26, s * 0.5, -0.35, 0.26, s * 0.5, 0.035), c: CHROME }, { g: tube(0.4, 0.26, s * 0.5, 0.55, 0.3, s * 0.38, 0.035), c: CHROME });
      // cage
      const cage: [number, number, number, number, number, number][] = [
        [-0.62, 0.42, -0.4, -0.58, 1.26, -0.28], [-0.62, 0.42, 0.4, -0.58, 1.26, 0.28], [-0.58, 1.26, -0.28, -0.58, 1.26, 0.28],
        [-0.58, 1.26, -0.28, 0.12, 1.02, -0.34], [-0.58, 1.26, 0.28, 0.12, 1.02, 0.34], [0.12, 1.02, -0.34, 0.32, 0.46, -0.38], [0.12, 1.02, 0.34, 0.32, 0.46, 0.38],
        [-0.62, 0.42, -0.4, -1.0, 0.5, -0.3], [-0.62, 0.42, 0.4, -1.0, 0.5, 0.3], [-0.58, 1.26, -0.28, -1.0, 0.5, -0.3], [-0.58, 1.26, 0.28, -1.0, 0.5, 0.3],
      ];
      for (const c of cage) metal.push({ g: tube(c[0], c[1], c[2], c[3], c[4], c[5], 0.035, 7), c: GUN });
      // engine block with fins
      metal.push({ g: rb(0.42, 0.3, 0.46, 0.05, -0.92, 0.45, 0), c: JOINT });
      for (let i = 0; i < 4; i++) metal.push({ g: bx(0.36, 0.02, 0.5, -0.92, 0.62 + i * 0.045, 0), c: CHROME });
      // light bar on the cage
      metal.push({ g: rb(0.06, 0.08, 0.5, 0.02, 0.1, 1.06, 0), c: DARK });
      for (const z of [-0.18, -0.06, 0.06, 0.18]) lights.push({ g: rb(0.02, 0.05, 0.09, 0.01, 0.135, 1.06, z), c: '#fff6d8' });
      lights.push({ g: rb(0.03, 0.05, 0.12, 0.01, 1.15, 0.32, 0.18), c: '#eaf6ff' }, { g: rb(0.03, 0.05, 0.12, 0.01, 1.15, 0.32, -0.18), c: '#eaf6ff' });
      tail.push({ g: rb(0.03, 0.06, 0.12, 0.01, -1.14, 0.48, 0.2) }, { g: rb(0.03, 0.06, 0.12, 0.01, -1.14, 0.48, -0.2) });
      wheels = [W(0.84, 0.72, 0.27, 0.26, true), W(0.84, -0.72, 0.27, 0.26, true), W(-0.72, 0.76, 0.37, 0.42, false), W(-0.72, -0.76, 0.37, 0.42, false)];
      decal = decalGeo(0.05, 0.4, 0.455, 0.2);
      exhaust = [new THREE.Vector3(-1.16, 0.44, 0.17), new THREE.Vector3(-1.16, 0.44, -0.17)];
      flagMount = new THREE.Vector3(-0.98, 0.6, 0.32);
      common(metal, paint, lights, hi, -1.12, 0.44);
      break;
    }
  }
  return {
    paint: merge(paint), trim: merge(trim), metal: merge(metal), lights: merge(lights), visor: visorGeo(), tail: merge(tail), decal, arms: armsGeo(armPivot), armPivot,
    wheels, podX: -0.7, podY: 1.14, exhaust, flagMount, ride: 0,
  };
}

const BODY_CACHE = new Map<string, BodyGeo>();
function bodyGeo(body: KrBody, hi: boolean): BodyGeo {
  const k = `${body}|${hi}`;
  let g = BODY_CACHE.get(k);
  if (!g) { g = buildBody(body, hi); BODY_CACHE.set(k, g); }
  return g;
}

/* ---------------------------------------------------------------- shared pieces (pod, wheels, effects) */
function podFrameGeo(): Geo {
  return merge([
    { g: rb(0.5, 0.17, 0.36, 0.05, 0, 0, 0), c: GUN },
    { g: rb(0.12, 0.12, 0.42, 0.03, -0.18, 0.02, 0), c: DARK },
    { g: cyl(0.06, 0.06, 0.2, 10, 0.28, 0.0, 0.12, 'x'), c: CHROME },
    { g: cyl(0.06, 0.06, 0.2, 10, 0.28, 0.0, -0.12, 'x'), c: CHROME },
  ]);
}
/** six barrel cluster around +x (spins for the gatling) */
function barrelsGeo(): Geo {
  const L: { g: Geo; c?: string }[] = [{ g: cyl(0.035, 0.035, 0.3, 8, 0.3, 0, 0, 'x'), c: DARK }];
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; L.push({ g: cyl(0.018, 0.018, 0.34, 6, 0.33, Math.cos(a) * 0.045, Math.sin(a) * 0.045, 'x'), c: CHROME }); }
  return merge(L);
}
function podGlowGeo(): Geo {
  return merge([
    { g: bx(0.36, 0.02, 0.02, -0.02, 0.09, 0.15) }, { g: bx(0.36, 0.02, 0.02, -0.02, 0.09, -0.15) },
    { g: cyl(0.045, 0.045, 0.01, 10, 0.385, 0.0, 0.12, 'x') }, { g: cyl(0.045, 0.045, 0.01, 10, 0.385, 0.0, -0.12, 'x') },
  ]);
}
/** unit tyre (radius 1, width 1, axle along z) with rounded shoulders and tread blocks */
function tyreGeo(hi: boolean): Geo {
  const pts: THREE.Vector2[] = [];
  const prof: [number, number][] = [[0.6, -0.5], [0.86, -0.5], [0.96, -0.46], [1, -0.36], [1, 0.36], [0.96, 0.46], [0.86, 0.5], [0.6, 0.5]];
  for (const [r, y] of prof) pts.push(new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(pts, hi ? 28 : 16);
  g.rotateX(Math.PI / 2);
  const L: { g: Geo; c?: string }[] = [{ g }];
  const n = hi ? 18 : 0;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    L.push({ g: place(new THREE.BoxGeometry(0.1, 0.06, 0.62), Math.cos(a) * 1.0, Math.sin(a) * 1.0, (i % 2 ? 0.08 : -0.08), 0, 0, a + Math.PI / 2) });
  }
  return merge(L);
}
function rimGeo(hi: boolean): Geo {
  const L: { g: Geo; c?: string }[] = [{ g: cyl(0.62, 0.62, 0.82, hi ? 20 : 12, 0, 0, 0, 'z', true) }, { g: cyl(0.6, 0.6, 0.06, hi ? 20 : 12, 0, 0, 0.3, 'z') }];
  for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; L.push({ g: place(new THREE.BoxGeometry(0.12, 0.5, 0.1), Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0.38, 0, 0, a + Math.PI / 2) }); }
  L.push({ g: cyl(0.16, 0.16, 0.2, 10, 0, 0, 0.4, 'z') });
  return merge(L);
}
function flameGeo(exhaust: THREE.Vector3[]): Geo {
  const parts: Geo[] = [];
  const c0 = new THREE.Color('#e8f4ff'), c1 = new THREE.Color('#4fa8ff'), c2 = new THREE.Color('#ff7a2d'), c = new THREE.Color();
  for (const e of exhaust) {
    const g = new THREE.ConeGeometry(0.075, 0.75, 10, 3, true);
    // colour along the length: hot white at the nozzle, blue body, orange tip
    const p = g.getAttribute('position');
    const col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const t = 1 - (p.getY(i) + 0.375) / 0.75; // 0 at the base (nozzle) .. 1 at the tip
      if (t < 0.3) c.copy(c0).lerp(c1, t / 0.3); else c.copy(c1).lerp(c2, (t - 0.3) / 0.7);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.rotateZ(Math.PI / 2); // tip toward -x
    g.translate(e.x - 0.5, e.y, e.z);
    const n = g.toNonIndexed(); g.dispose();
    parts.push(n);
  }
  const m = mergeGeometries(parts, false)!;
  parts.forEach((g) => g.dispose());
  return m;
}
function fireGeo(): Geo {
  const L: { g: Geo; c?: string }[] = [];
  const spots: [number, number, number, number][] = [[0.2, 0.5, 0.1, 0.5], [-0.3, 0.55, -0.15, 0.65], [-0.8, 0.5, 0.12, 0.45], [0.6, 0.45, -0.1, 0.35]];
  for (const [x, y, z, h] of spots) L.push({ g: place(new THREE.ConeGeometry(0.16, h, 7, 1, true), x, y + h / 2, z), c: '#ffffff' });
  return merge(L);
}
function crownGeo(): Geo {
  const L: { g: Geo; c?: string }[] = [{ g: cyl(0.2, 0.17, 0.12, 14, 0, 0, 0, 'y', true) }, { g: cyl(0.21, 0.21, 0.03, 14, 0, -0.06, 0) }];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    L.push({ g: place(new THREE.ConeGeometry(0.045, 0.14, 6), Math.cos(a) * 0.19, 0.13, Math.sin(a) * 0.19) });
    L.push({ g: place(new THREE.SphereGeometry(0.025, 8, 6), Math.cos(a) * 0.19, 0.21, Math.sin(a) * 0.19) });
  }
  return merge(L);
}
const SHIELD_VS = `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`;
const SHIELD_FS = `uniform vec3 uColor; uniform float uTime; varying vec3 vN; varying vec3 vV;
void main(){ float f = pow(1.0 - abs(dot(vN, vV)), 2.4); float band = 0.5 + 0.5 * sin(uTime * 6.0 + vN.y * 14.0); gl_FragColor = vec4(uColor * (f * 1.6 + 0.06 + band * 0.05 * f), f * 0.9 + 0.08); }`;

function blobTex(inner: string, outer: string) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 4, 64, 64, 63);
  gr.addColorStop(0, inner); gr.addColorStop(1, outer);
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); return t;
}
function numberTex(num: number, paint: string) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.beginPath(); g.arc(64, 64, 60, 0, Math.PI * 2); g.fillStyle = '#f4f6f9'; g.fill();
  g.lineWidth = 8; g.strokeStyle = paint; g.stroke();
  g.fillStyle = '#0b0d12'; g.font = '900 70px Inter, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(Math.max(0, Math.min(99, num | 0))), 64, 70);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/* ---------------------------------------------------------------- per kart rig */
interface Rig {
  root: THREE.Group; body: THREE.Group; pod: THREE.Group; arms: THREE.Mesh; barrels: THREE.Mesh;
  paint: THREE.MeshStandardMaterial; trim: THREE.MeshStandardMaterial; tailMat: THREE.MeshBasicMaterial; podMat: THREE.MeshBasicMaterial; lightsMesh: THREE.Mesh; visorMesh: THREE.Mesh;
  flames: THREE.Mesh; shield: THREE.Mesh; flag: THREE.Group; cloth: THREE.Mesh; clothBase: Float32Array; clothMat: THREE.MeshStandardMaterial; crown: THREE.Mesh; fire: THREE.Mesh; vArm: THREE.Mesh;
  geo: BodyGeo; basePaint: THREE.Color; baseTrim: THREE.Color; color: string; decalMat: THREE.MeshStandardMaterial; decalTex: THREE.Texture;
  prevYaw: number; prevSpeed: number; accel: number; steer: number; roll: number; pitch: number; spin: number; bounceY: number; bounceV: number;
  prevState: number; wreckT0: number; flipSide: number; charred: boolean; recoil: number; prevFiring: boolean; item: number; brake: boolean; flagTeam: number; glowKey: string;
  visible: boolean; seen: boolean;
}

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const M = new THREE.Matrix4(), K = new THREE.Matrix4(), V = new THREE.Vector3(), Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), Q3 = new THREE.Quaternion(), S = new THREE.Vector3(), E = new THREE.Euler();
const AY = new THREE.Vector3(0, 1, 0), AZ = new THREE.Vector3(0, 0, 1);
const CHAR = new THREE.Color('#141210');
const wrapA = (a: number) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

export class KartKit {
  readonly group = new THREE.Group();
  private rigs: Rig[] = [];
  private tyres: THREE.InstancedMesh;
  private rims: THREE.InstancedMesh;
  private shadows: THREE.InstancedMesh;
  private glows: THREE.InstancedMesh;
  private owned: { dispose(): void }[] = [];
  private n: number;

  constructor(n: number, colors: string[], secondary: string[], bodies: KrBody[], numbers: number[], private low: boolean) {
    this.n = n;
    const hi = !low;
    const own = <T extends { dispose(): void }>(x: T) => { this.owned.push(x); return x; };
    const metalMat = own(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.8, roughness: 0.38, envMapIntensity: 1 }));
    const lightsMat = own(new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    const flameMat = own(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
    const fireMat = own(new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff7a2d').multiplyScalar(2), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
    const shieldMat = own(new THREE.ShaderMaterial({ vertexShader: SHIELD_VS, fragmentShader: SHIELD_FS, uniforms: { uColor: { value: new THREE.Color('#4fe0ff') }, uTime: { value: 0 } }, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.shieldMat = shieldMat;
    const crownMat = own(new THREE.MeshStandardMaterial({ color: '#f5c542', metalness: 1, roughness: 0.22, emissive: new THREE.Color('#6a4400'), emissiveIntensity: 0.9 }));
    const poleMat = own(new THREE.MeshStandardMaterial({ color: '#d8dde6', metalness: 0.9, roughness: 0.3 }));
    const armMat = metalMat;
    const podFrame = own(podFrameGeo()), barrels = own(barrelsGeo()), podGlow = own(podGlowGeo());
    const shieldGeo = own(new THREE.SphereGeometry(1.45, hi ? 32 : 18, hi ? 20 : 12));
    shieldGeo.scale(1.05, 0.72, 0.85);
    const crownG = own(crownGeo());
    const poleG = own(cyl(0.025, 0.025, 2.0, 6, 0, 1.0, 0));
    const fireG = own(fireGeo());
    const vArmG = own(merge([{ g: tube(-0.38, 0.8, 0.22, -0.32, 1.22, 0.3, 0.045), c: STEEL }, { g: place(new THREE.SphereGeometry(0.06, 8, 6), -0.31, 1.27, 0.31), c: JOINT }]));
    const flameCache = new Map<string, Geo>();
    for (let i = 0; i < n; i++) {
      const bodyId = bodies[i] ?? 'striker';
      const geo = bodyGeo(bodyId, hi);
      const color = colors[i] ?? '#ff3b3b';
      const paint = low
        ? new THREE.MeshStandardMaterial({ color, metalness: 0.45, roughness: 0.35 })
        : new THREE.MeshPhysicalMaterial({ color, metalness: 0.5, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 1.1 });
      const trim = new THREE.MeshStandardMaterial({ color: secondary[i] ?? '#15181f', metalness: 0.55, roughness: 0.42, flatShading: bodyId === 'phantom' });
      const tailMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2030').multiplyScalar(0.7), toneMapped: false });
      const podMat = new THREE.MeshBasicMaterial({ color: '#2a3040', toneMapped: false });
      const visorMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.25).multiplyScalar(1.8), toneMapped: false });
      const decalTex = numberTex(numbers[i] ?? i, color);
      const decalMat = new THREE.MeshStandardMaterial({ map: decalTex, transparent: true, alphaTest: 0.05, roughness: 0.4, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -2 });
      const clothMat = new THREE.MeshStandardMaterial({ color: '#ffffff', side: THREE.DoubleSide, roughness: 0.6, emissive: new THREE.Color('#000000') });
      this.owned.push(paint, trim, tailMat, podMat, visorMat, decalTex, decalMat, clothMat);

      const root = new THREE.Group(), body = new THREE.Group();
      root.add(body);
      const mesh = (g: Geo, m: THREE.Material, parent: THREE.Object3D = body) => { const x = new THREE.Mesh(g, m); x.castShadow = hi; parent.add(x); return x; };
      mesh(geo.paint, paint); mesh(geo.trim, trim); mesh(geo.metal, metalMat);
      const lightsMesh = mesh(geo.lights, lightsMat); lightsMesh.castShadow = false;
      const visorMesh = mesh(geo.visor, visorMat); visorMesh.castShadow = false;
      mesh(geo.tail, tailMat).castShadow = false;
      mesh(geo.decal, decalMat).castShadow = false;
      const arms = mesh(geo.arms, armMat); arms.position.copy(geo.armPivot);
      const pod = new THREE.Group(); pod.position.set(geo.podX, geo.podY, 0); body.add(pod);
      mesh(podFrame, metalMat, pod);
      const brl = mesh(barrels, metalMat, pod);
      mesh(podGlow, podMat, pod).castShadow = false;
      const fk = bodyId;
      let fg = flameCache.get(fk);
      if (!fg) { fg = own(flameGeo(geo.exhaust)); flameCache.set(fk, fg); }
      const flames = mesh(fg, flameMat); flames.visible = false; flames.castShadow = false; flames.renderOrder = 5;
      const shield = new THREE.Mesh(shieldGeo, shieldMat); shield.position.set(-0.05, 0.62, 0); shield.visible = false; shield.renderOrder = 8; root.add(shield);
      const flag = new THREE.Group(); flag.position.copy(geo.flagMount); flag.visible = false; body.add(flag);
      flag.add(new THREE.Mesh(poleG, poleMat));
      const clothG = new THREE.PlaneGeometry(0.85, 0.52, hi ? 10 : 5, hi ? 4 : 2); clothG.translate(-0.425, 1.72, 0);
      this.owned.push(clothG);
      const cloth = new THREE.Mesh(clothG, clothMat); flag.add(cloth);
      const crown = new THREE.Mesh(crownG, crownMat); crown.position.set(-0.36, 1.6, 0); crown.visible = false; root.add(crown);
      const fire = mesh(fireG, fireMat); fire.visible = false; fire.castShadow = false;
      const vArm = mesh(vArmG, metalMat); vArm.visible = false;
      root.visible = false;
      this.group.add(root);
      this.rigs.push({
        root, body, pod, arms, barrels: brl, paint, trim, tailMat, podMat, lightsMesh, visorMesh, flames, shield, flag, cloth, clothBase: Float32Array.from(clothG.getAttribute('position').array as ArrayLike<number>), clothMat, crown, fire, vArm,
        geo, basePaint: new THREE.Color(color), baseTrim: new THREE.Color(secondary[i] ?? '#15181f'), color, decalMat, decalTex,
        prevYaw: 0, prevSpeed: 0, accel: 0, steer: 0, roll: 0, pitch: 0, spin: 0, bounceY: 0, bounceV: 0,
        prevState: -1, wreckT0: -99, flipSide: i % 2 ? 1 : -1, charred: false, recoil: 0, prevFiring: false, item: -1, brake: false, flagTeam: -2, glowKey: '',
        visible: false, seen: false,
      });
    }
    // instanced tyres and rims (4 per kart), shadows and underglow (1 per kart)
    const tyreMat = own(new THREE.MeshStandardMaterial({ color: '#15171c', roughness: 0.88, metalness: 0.05 }));
    const rimMat = own(new THREE.MeshStandardMaterial({ color: '#ffffff', metalness: 0.85, roughness: 0.28 }));
    this.tyres = new THREE.InstancedMesh(own(tyreGeo(hi)), tyreMat, n * 4);
    this.rims = new THREE.InstancedMesh(own(rimGeo(hi)), rimMat, n * 4);
    this.tyres.castShadow = hi;
    for (const im of [this.tyres, this.rims]) { im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.group.add(im); }
    for (let i = 0; i < n; i++) for (let w = 0; w < 4; w++) {
      const c = new THREE.Color(secondary[i] ?? '#9aa3b0'); const hsl = { h: 0, s: 0, l: 0 }; c.getHSL(hsl);
      if (hsl.l < 0.25) c.set('#b8bec8');
      this.rims.setColorAt(i * 4 + w, c);
      this.tyres.setMatrixAt(i * 4 + w, ZERO); this.rims.setMatrixAt(i * 4 + w, ZERO);
    }
    const plane = own(new THREE.PlaneGeometry(1, 1)); plane.rotateX(-Math.PI / 2);
    const shTex = own(blobTex('rgba(0,0,0,0.72)', 'rgba(0,0,0,0)'));
    const glTex = own(blobTex('rgba(255,255,255,0.9)', 'rgba(255,255,255,0)'));
    this.shadows = new THREE.InstancedMesh(plane, own(new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false })), n);
    this.glows = new THREE.InstancedMesh(plane, own(new THREE.MeshBasicMaterial({ map: glTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })), n);
    this.shadows.renderOrder = 1; this.glows.renderOrder = 2;
    for (const im of [this.shadows, this.glows]) { im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.group.add(im); }
    for (let i = 0; i < n; i++) { this.shadows.setMatrixAt(i, ZERO); this.glows.setMatrixAt(i, ZERO); this.glows.setColorAt(i, new THREE.Color(colors[i] ?? '#ffffff')); }
  }
  private shieldMat: THREE.ShaderMaterial;

  pose(slot: number, x: number, y: number, z: number, yaw: number, speed: number, drift: number, state: number, flags: number, team: number, item: number, wall: number, dt: number): boolean {
    const r = this.rigs[slot];
    if (!r) return false;
    if (state === KST.Out) {
      r.root.visible = false; r.visible = false; r.seen = false;
      for (let w = 0; w < 4; w++) { this.tyres.setMatrixAt(slot * 4 + w, ZERO); this.rims.setMatrixAt(slot * 4 + w, ZERO); }
      this.shadows.setMatrixAt(slot, ZERO); this.glows.setMatrixAt(slot, ZERO);
      r.prevState = state;
      return false;
    }
    const step = Math.max(0, Math.min(0.1, dt));
    if (!r.seen) { r.prevYaw = yaw; r.prevSpeed = speed; r.seen = true; r.prevState = state; }
    // ---- dynamics estimates
    const yawRate = step > 1e-4 ? Math.max(-6, Math.min(6, wrapA(yaw - r.prevYaw) / step)) : 0;
    r.prevYaw = yaw;
    if (step > 1e-4) { const a = (speed - r.prevSpeed) / step; r.accel += (Math.max(-40, Math.min(40, a)) - r.accel) * Math.min(1, step * 6); }
    r.prevSpeed = speed;
    const k = Math.min(1, step * 9);
    const steerT = Math.max(-0.55, Math.min(0.55, yawRate * 0.24 - drift * 0.7));
    r.steer += (steerT - r.steer) * k;
    const air = state === KST.Air;
    const rollT = Math.max(-0.15, Math.min(0.15, -yawRate * speed * 0.0065)) + (state === KST.Spin ? Math.sin(wall * 22) * 0.06 : 0);
    const pitchT = air ? 0.1 : Math.max(-0.07, Math.min(0.07, r.accel * 0.0035));
    r.roll += (rollT - r.roll) * k; r.pitch += (pitchT - r.pitch) * Math.min(1, step * 6);
    if (r.prevState === KST.Air && !air && state !== KST.Wrecked) r.bounceV = -1.7;
    r.bounceV += (-r.bounceY * 140 - r.bounceV * 13) * step; r.bounceY += r.bounceV * step;
    r.bounceY = Math.max(-0.12, Math.min(0.12, r.bounceY));
    r.spin -= (speed / 0.28) * step;
    // ---- wreck
    const wrecked = state === KST.Wrecked;
    if (wrecked && r.prevState !== KST.Wrecked) { r.wreckT0 = wall; r.flipSide = (Math.floor(wall * 7) + slot) % 2 ? 1 : -1; }
    let bodyY = r.bounceY, flip = 0;
    if (wrecked) {
      const t = Math.max(0, wall - r.wreckT0);
      const u = Math.min(1, t / 0.55);
      flip = r.flipSide * (1 - (1 - u) * (1 - u)) * 2.75;
      bodyY = (t < 0.6 ? Math.sin(Math.PI * t / 0.6) * 1.6 : 0) + 0.95 * u;
      const ch = Math.min(1, t * 3);
      r.paint.color.copy(r.basePaint).lerp(CHAR, ch * 0.88); r.trim.color.copy(r.baseTrim).lerp(CHAR, ch * 0.88);
      r.charred = true;
      r.fire.visible = t > 0.15;
      if (r.fire.visible) r.fire.scale.set(1, 0.7 + 0.35 * Math.sin(wall * 23 + slot) + 0.2 * Math.sin(wall * 37), 1);
    } else {
      if (r.charred) { r.paint.color.copy(r.basePaint); r.trim.color.copy(r.baseTrim); r.charred = false; }
      r.fire.visible = false;
    }
    r.lightsMesh.visible = !wrecked; r.visorMesh.visible = !wrecked;
    const victory = state === KST.Victory;
    if (victory) bodyY += Math.abs(Math.sin(wall * 5.5)) * 0.12;
    r.vArm.visible = victory;
    // ---- transforms
    r.root.visible = true; r.visible = true;
    r.root.position.set(x, y, z);
    r.root.rotation.set(0, -yaw, 0);
    r.root.scale.setScalar(KART_VIS);
    r.body.position.set(0, bodyY, 0);
    r.body.rotation.set(r.roll + flip, 0, r.pitch);
    // guard blink: the body flickers like a hologram while protected
    r.body.visible = !(flags & KFL.Guard) || Math.floor(wall * 9) % 2 === 0;
    // steering wheel and arms
    r.arms.rotation.set(-r.steer * 1.6, 0, 0.32);
    // ---- pod: item glow, gatling spin, recoil
    if (item !== r.item) {
      r.item = item;
      const id = item > 0 ? KR_ITEMS[item - 1] : null;
      if (id) r.podMat.color.set(ITEM_HEX[id] ?? '#ffffff').multiplyScalar(2.4); else r.podMat.color.set('#262c38');
    }
    if (flags & KFL.Gatling) r.barrels.rotation.x += step * 38;
    const firing = !!(flags & KFL.Firing);
    if (firing && !r.prevFiring) r.recoil = 1;
    r.prevFiring = firing;
    r.recoil = Math.max(0, r.recoil - step * 6);
    r.pod.position.x = r.geo.podX - 0.13 * r.recoil * (flags & KFL.Gatling ? 0.4 : 1);
    // ---- lights and effects
    const brake = !!(flags & KFL.Braking) && !wrecked;
    if (brake !== r.brake) { r.brake = brake; r.tailMat.color.set('#ff2030').multiplyScalar(brake ? 3.2 : 0.7); }
    r.flames.visible = !!(flags & KFL.Boost) && !wrecked;
    if (r.flames.visible) { const f = 0.75 + 0.25 * Math.sin(wall * 47 + slot * 3) + 0.15 * Math.sin(wall * 71); r.flames.scale.set(1, 0.85 + 0.25 * f, 0.85 + 0.25 * f); r.flames.position.x = 0.55 * (1 - f); }
    r.shield.visible = !!(flags & KFL.Shield) && !wrecked;
    if (r.shield.visible) { const p = 1 + Math.sin(wall * 7) * 0.025; r.shield.scale.set(p, p, p); r.shield.rotation.y = wall * 0.6; }
    const hasFlag = !!(flags & KFL.HasFlag) && !wrecked;
    r.flag.visible = hasFlag;
    if (hasFlag) {
      const ft = team >= 0 ? 1 - team : -1;
      if (ft !== r.flagTeam) { r.flagTeam = ft; const c = ft >= 0 ? TEAM_HEX[ft] : '#ffffff'; r.clothMat.color.set(c); r.clothMat.emissive.set(c).multiplyScalar(0.35); }
      const pos = r.cloth.geometry.getAttribute('position') as THREE.BufferAttribute;
      const b = r.clothBase;
      for (let i = 0; i < pos.count; i++) {
        const bxv = b[i * 3], u = -bxv / 0.85; // 0 at the pole .. 1 at the tip
        pos.setZ(i, b[i * 3 + 2] + Math.sin(u * 5.2 - wall * 9 + slot) * 0.09 * u + Math.sin(u * 2.4 - wall * 5) * 0.04 * u);
        pos.setY(i, b[i * 3 + 1] - u * u * 0.05);
      }
      pos.needsUpdate = true;
      r.cloth.geometry.computeVertexNormals();
    }
    r.crown.visible = !!(flags & KFL.HasCrown) && !wrecked;
    if (r.crown.visible) { r.crown.rotation.y = wall * 1.8; r.crown.position.y = 1.62 + Math.sin(wall * 3.2) * 0.06 + bodyY; }
    this.shieldMat.uniforms.uTime.value = wall;
    // ---- instanced wheels (follow the body, even when flipped)
    r.root.updateMatrix(); r.body.updateMatrix();
    K.multiplyMatrices(r.root.matrix, r.body.matrix);
    r.geo.wheels.forEach((w, wi) => {
      const sp = r.spin * (0.29 / w.r);
      Q.setFromAxisAngle(AY, w.front ? -r.steer : 0);
      Q2.setFromAxisAngle(AZ, sp);
      Q.multiply(Q2);
      // droop while airborne
      const drop = air ? -0.06 : 0;
      M.compose(V.set(w.x, w.r + drop - (wrecked ? 0 : r.bounceY * 0.6), w.z), Q, S.set(w.r, w.r, w.w));
      M.premultiply(K);
      this.tyres.setMatrixAt(slot * 4 + wi, M);
      // rims face outward: the left side wheels are turned half a revolution (and spin the other way so they still roll forward)
      Q.setFromAxisAngle(AY, w.front ? -r.steer : 0);
      if (w.z < 0) Q.multiply(Q2.setFromAxisAngle(AY, Math.PI)).multiply(Q3.setFromAxisAngle(AZ, -sp)); else Q.multiply(Q3.setFromAxisAngle(AZ, sp));
      M.compose(V.set(w.x, w.r + drop - (wrecked ? 0 : r.bounceY * 0.6), w.z), Q, S.set(w.r, w.r, w.w));
      M.premultiply(K);
      this.rims.setMatrixAt(slot * 4 + wi, M);
    });
    // ---- shadow and underglow on the ground
    const hgt = Math.max(0, y + bodyY);
    const sk = Math.max(0.45, 1 - hgt * 0.22);
    Q.setFromEuler(E.set(0, -yaw, 0));
    M.compose(V.set(x, 0.025, z), Q, S.set(2.7 * sk * KART_VIS, 1, 1.85 * sk * KART_VIS));
    this.shadows.setMatrixAt(slot, M);
    if (wrecked) this.glows.setMatrixAt(slot, ZERO);
    else {
      const gk = team >= 0 ? `t${team}` : r.color;
      if (gk !== r.glowKey) { r.glowKey = gk; this.glows.setColorAt(slot, _c.set(team >= 0 ? TEAM_HEX[team] : r.color).multiplyScalar(team >= 0 ? 1.4 : 1)); if (this.glows.instanceColor) this.glows.instanceColor.needsUpdate = true; }
      const pulse = 1 + Math.sin(wall * 4 + slot) * 0.04;
      M.compose(V.set(x, 0.035 + y * 0.2, z), Q, S.set(2.3 * sk * pulse * KART_VIS, 1, 1.55 * sk * pulse * KART_VIS));
      this.glows.setMatrixAt(slot, M);
    }
    r.prevState = state;
    return true;
  }

  private local(slot: number, lx: number, ly: number, lz: number, out: THREE.Vector3) {
    const r = this.rigs[slot];
    if (!r) return out.set(0, 0, 0);
    r.root.updateMatrix(); r.body.updateMatrix();
    out.set(lx, ly, lz).applyMatrix4(r.body.matrix).applyMatrix4(r.root.matrix);
    this.group.updateWorldMatrix(true, false);
    return out.applyMatrix4(this.group.matrixWorld);
  }
  muzzle(slot: number, out: THREE.Vector3): THREE.Vector3 { const r = this.rigs[slot]; return this.local(slot, (r?.geo.podX ?? -0.7) + 0.48, r?.geo.podY ?? 1.14, 0, out); }
  rear(slot: number, out: THREE.Vector3): THREE.Vector3 { return this.local(slot, -1.25, 0.42, 0, out); }

  commit() {
    this.tyres.instanceMatrix.needsUpdate = true;
    this.rims.instanceMatrix.needsUpdate = true;
    if (this.rims.instanceColor) this.rims.instanceColor.needsUpdate = true;
    this.shadows.instanceMatrix.needsUpdate = true;
    this.glows.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const o of this.owned) o.dispose();
    for (const im of [this.tyres, this.rims, this.shadows, this.glows]) im.dispose();
    // body geometries are cached per page (shared across matches); keep them
    void this.n; void this.low;
  }
}
