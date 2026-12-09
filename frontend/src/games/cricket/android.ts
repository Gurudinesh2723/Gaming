/**
 * Procedural android athlete (original design) built from smooth capsules and shells on a plain Object3D joint
 * hierarchy: no skinning, no assets. Poses are set every frame through `apply(pose)` (zero allocations).
 * Local frame: +X forward, +Y up, the android's LEFT = -Z. Feet at y = 0. About 1.85 m tall.
 * Used by the Cricket players and the Poker seat bots.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type AndroidKit = 'striker' | 'anchor' | 'titan' | 'blitz';
export interface AndroidMats { paint: THREE.Material; trim: THREE.Material; mech: THREE.Material; glow: THREE.Material }

/** Joint angles (radians). Arms/legs: flex > 0 swings forward, abd > 0 lifts sideways away from the body. */
export interface Pose {
  y: number; x: number; z: number;     // hip offsets (m) from the standing height
  lean: number; twist: number; side: number; // torso
  head: number; headTurn: number;
  lsh: number; lab: number; lyaw: number; lel: number;
  rsh: number; rab: number; ryaw: number; rel: number;
  lhip: number; lhab: number; lknee: number;
  rhip: number; rhab: number; rknee: number;
}
export const zeroPose = (): Pose => ({ y: 0, x: 0, z: 0, lean: 0, twist: 0, side: 0, head: 0, headTurn: 0, lsh: 0, lab: 0.08, lyaw: 0, lel: 0.15, rsh: 0, rab: 0.08, ryaw: 0, rel: 0.15, lhip: 0, lhab: 0.03, lknee: 0, rhip: 0, rhab: 0.03, rknee: 0 });
const KEYS = Object.keys(zeroPose()) as (keyof Pose)[];
export function lerpPose(a: Pose, b: Pose, u: number, out: Pose) { for (const k of KEYS) out[k] = a[k] + (b[k] - a[k]) * u; return out; }
export function copyPose(a: Pose, out: Pose) { for (const k of KEYS) out[k] = a[k]; return out; }
export const smooth = (u: number) => { const x = Math.max(0, Math.min(1, u)); return x * x * (3 - 2 * x); };

interface Dims { scale: number; chestW: number; bulk: number; head: number; limb: number }
const DIMS: Record<AndroidKit, Dims> = {
  striker: { scale: 1, chestW: 1, bulk: 1, head: 1, limb: 1 },
  anchor: { scale: 1.02, chestW: 1.08, bulk: 1.1, head: 0.98, limb: 1.04 },
  titan: { scale: 1.06, chestW: 1.18, bulk: 1.22, head: 0.96, limb: 1.1 },
  blitz: { scale: 0.98, chestW: 0.92, bulk: 0.9, head: 1.02, limb: 0.92 },
};

const cap = (r: number, len: number, seg = 14) => new THREE.CapsuleGeometry(r, len, 6, seg);
function at(g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
  return g.applyMatrix4(m);
}
function lathe(pts: [number, number][], seg = 22) {
  const curve = new THREE.SplineCurve(pts.map(([y, r]) => new THREE.Vector2(Math.max(0.002, r), y)));
  return new THREE.LatheGeometry(curve.getPoints(24), seg);
}
const merge = (gs: THREE.BufferGeometry[]) => {
  const n = gs.map((g) => (g.index ? g.toNonIndexed() : g));
  for (const g of n) { for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k); if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2)); }
  return mergeGeometries(n)!;
};

/** Per kit part geometry, built once and shared by every android of that kit. */
interface PartSet { [part: string]: { paint?: THREE.BufferGeometry; trim?: THREE.BufferGeometry; mech?: THREE.BufferGeometry; glow?: THREE.BufferGeometry } }
const CACHE = new Map<AndroidKit, PartSet>();
function parts(kit: AndroidKit): PartSet {
  const hit = CACHE.get(kit);
  if (hit) return hit;
  const d = DIMS[kit];
  const B = d.bulk, W = d.chestW, L = d.limb;
  const p: PartSet = {};
  // pelvis
  p.pelvis = {
    paint: merge([at(lathe([[-0.1, 0.02], [-0.08, 0.12 * B], [0.02, 0.15 * B], [0.1, 0.13 * B], [0.12, 0.02]]), 0, 0, 0, 0, 0, 0, 1, 1, 1.25 * W)]),
    mech: merge([at(new THREE.TorusGeometry(0.15 * B, 0.022, 6, 24), 0, 0.1, 0, Math.PI / 2, 0, 0, 1, 1.25 * W, 1)]),
  };
  // torso (pivot at the waist)
  p.torso = {
    paint: merge([
      at(lathe([[0.02, 0.1 * B], [0.12, 0.15 * B], [0.3, 0.2 * B], [0.42, 0.21 * B], [0.5, 0.17 * B], [0.56, 0.06]]), 0.01, 0, 0, 0, 0, 0, 0.82, 1, 1.32 * W),
    ]),
    trim: merge([
      at(new THREE.SphereGeometry(0.2 * B, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2.3), 0.03, 0.34, 0, 0, 0, Math.PI / 2, 0.75, 0.55, 1.28 * W), // chest plate
      at(new THREE.BoxGeometry(0.12, 0.05, 0.4 * W), 0, 0.5, 0, 0, 0, 0, 1, 1, 1), // collar
    ]),
    mech: merge([at(cap(0.07, 0.1), 0, 0.08, 0), at(new THREE.CylinderGeometry(0.05, 0.06, 0.12, 12), 0, 0.58, 0)]),
    glow: merge([at(new THREE.TorusGeometry(0.06, 0.012, 6, 20), 0.165 * B, 0.36, 0, 0, Math.PI / 2, 0), at(new THREE.BoxGeometry(0.01, 0.012, 0.36 * W), 0.12 * B, 0.2, 0)]),
  };
  // head (pivot at the neck top)
  const H = d.head;
  p.head = {
    paint: merge([at(new THREE.SphereGeometry(0.125 * H, 24, 16), 0, 0.13, 0, 0, 0, 0, 1.08, 1.15, 0.95)]),
    trim: merge([at(new THREE.SphereGeometry(0.128 * H, 24, 10, 0, Math.PI * 2, 0, 0.9), 0, 0.15, 0, 0, 0, 0, 1.12, 1.15, 1)]), // crown
    glow: merge([at(new THREE.SphereGeometry(0.127 * H, 24, 4, Math.PI - 0.9, 1.8, 1.25, 0.35), 0.006, 0.13, 0, 0, 0, 0, 1.1, 1.15, 0.97)]), // visor band facing +x
    mech: merge([at(cap(0.02, 0.06), 0, 0.27 * H, -0.04, 0.3, 0, 0), at(new THREE.SphereGeometry(0.024, 10, 8), 0, 0.33 * H, -0.06)]),
  };
  // arms (pivot at the shoulder, hanging along -y)
  p.upperArm = { paint: merge([at(cap(0.055 * B, 0.2 * L), 0, -0.15 * L, 0)]), mech: merge([at(new THREE.SphereGeometry(0.07 * B, 14, 10), 0, 0, 0)]), trim: merge([at(new THREE.SphereGeometry(0.085 * B, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0.01, 0)]) };
  p.foreArm = { paint: merge([at(cap(0.048 * B, 0.18 * L), 0, -0.13 * L, 0)]), mech: merge([at(new THREE.SphereGeometry(0.052 * B, 12, 8), 0, 0, 0)]), glow: merge([at(new THREE.TorusGeometry(0.05 * B, 0.008, 5, 16), 0, -0.2 * L, 0, Math.PI / 2, 0, 0)]) };
  p.hand = { mech: merge([at(new THREE.BoxGeometry(0.07, 0.09, 0.06), 0, -0.05, 0), at(cap(0.02, 0.04), 0.03, -0.08, 0)]) };
  // legs (pivot at the hip)
  p.thigh = { paint: merge([at(cap(0.075 * B, 0.3 * L), 0, -0.22 * L, 0)]), mech: merge([at(new THREE.SphereGeometry(0.08 * B, 14, 10), 0, 0, 0)]) };
  p.shin = {
    paint: merge([at(cap(0.06 * B, 0.3 * L), 0, -0.22 * L, 0)]),
    trim: merge([at(new THREE.BoxGeometry(0.05, 0.3 * L, 0.11 * B), 0.055 * B, -0.2 * L, 0)]), // shin guard
    mech: merge([at(new THREE.SphereGeometry(0.065 * B, 12, 8), 0, 0, 0)]),
    glow: merge([at(new THREE.BoxGeometry(0.008, 0.18 * L, 0.02), 0.083 * B, -0.2 * L, 0)]),
  };
  p.foot = { mech: merge([at(new THREE.BoxGeometry(0.24, 0.07, 0.11), 0.06, -0.035, 0)]), trim: merge([at(new THREE.BoxGeometry(0.08, 0.075, 0.115), 0.15, -0.032, 0)]) };
  CACHE.set(kit, p);
  return p;
}

export interface Android {
  root: THREE.Group;
  /** right hand group (props like a bat attach here) */
  handR: THREE.Group;
  handL: THREE.Group;
  head: THREE.Group;
  chest: THREE.Group;
  apply(p: Pose): void;
  dispose(): void;
  height: number;
}

export function makeAndroid(kit: AndroidKit, mats: AndroidMats, shadows: boolean, opts: { bust?: boolean } = {}): Android {
  const ps = parts(kit);
  const d = DIMS[kit];
  const L = d.limb;
  const meshesOf = (name: string, g: THREE.Group) => {
    const set = ps[name];
    for (const slot of ['paint', 'trim', 'mech', 'glow'] as const) {
      const geo = set[slot];
      if (!geo) continue;
      const m = new THREE.Mesh(geo, mats[slot]);
      m.castShadow = shadows && slot !== 'glow';
      g.add(m);
    }
    return g;
  };
  const root = new THREE.Group();
  const body = new THREE.Group(); body.scale.setScalar(d.scale); root.add(body);
  const hipH = 0.98 * L;
  const pelvis = meshesOf('pelvis', new THREE.Group()); pelvis.position.y = hipH; body.add(pelvis);
  const torso = meshesOf('torso', new THREE.Group()); torso.position.y = 0.1; pelvis.add(torso);
  torso.rotation.order = 'YXZ';
  const head = meshesOf('head', new THREE.Group()); head.position.y = 0.62; torso.add(head);
  head.rotation.order = 'YXZ';
  const mkArm = (s: -1 | 1) => {
    const sh = meshesOf('upperArm', new THREE.Group()); sh.position.set(-0.01, 0.47, s * 0.25 * d.chestW); sh.rotation.order = 'YXZ'; torso.add(sh);
    const el = meshesOf('foreArm', new THREE.Group()); el.position.y = -0.31 * L; sh.add(el);
    const hd = meshesOf('hand', new THREE.Group()); hd.position.y = -0.28 * L; el.add(hd);
    return { sh, el, hd };
  };
  const mkLeg = (s: -1 | 1) => {
    const hp = meshesOf('thigh', new THREE.Group()); hp.position.set(0, -0.06, s * 0.11 * d.bulk); hp.rotation.order = 'YXZ'; pelvis.add(hp);
    const kn = meshesOf('shin', new THREE.Group()); kn.position.y = -0.46 * L; hp.add(kn);
    const ft = meshesOf('foot', new THREE.Group()); ft.position.y = -0.45 * L; kn.add(ft);
    return { hp, kn, ft };
  };
  const aL = mkArm(-1), aR = mkArm(1);
  const lL = opts.bust ? null : mkLeg(-1), lR = opts.bust ? null : mkLeg(1);
  const apply = (p: Pose) => {
    pelvis.position.set(p.x, hipH + p.y, p.z);
    torso.rotation.set(-p.side, p.twist, -p.lean);
    head.rotation.set(0, p.headTurn, -p.head);
    aL.sh.rotation.set(p.lab, -p.lyaw, p.lsh); aL.el.rotation.set(0, 0, p.lel);
    aR.sh.rotation.set(-p.rab, p.ryaw, p.rsh); aR.el.rotation.set(0, 0, p.rel);
    if (!lL || !lR) return;
    lL.hp.rotation.set(p.lhab, 0, p.lhip); lL.kn.rotation.set(0, 0, -p.lknee); lL.ft.rotation.set(0, 0, p.lknee * 0.5 - p.lhip * 0.6 - p.lean * 0.3);
    lR.hp.rotation.set(-p.rhab, 0, p.rhip); lR.kn.rotation.set(0, 0, -p.rknee); lR.ft.rotation.set(0, 0, p.rknee * 0.5 - p.rhip * 0.6 - p.lean * 0.3);
  };
  apply(zeroPose());
  return { root, handR: aR.hd, handL: aL.hd, head, chest: torso, apply, dispose() { /* geometry is shared per kit */ }, height: 1.85 * d.scale };
}

export function androidMats(primary: string, secondary: string, glow: string) {
  const prim = new THREE.Color(primary);
  const hsl = { h: 0, s: 0, l: 0 };
  prim.getHSL(hsl);
  if (hsl.l > 0.82) prim.setHSL(hsl.h, hsl.s, 0.78);
  const sec = new THREE.Color(secondary);
  if (secondary.toLowerCase() === primary.toLowerCase()) sec.set('#20242c');
  const g = new THREE.Color(glow);
  return {
    paint: new THREE.MeshPhysicalMaterial({ color: prim, metalness: 0.55, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 1.2 }),
    trim: new THREE.MeshPhysicalMaterial({ color: sec, metalness: 0.65, roughness: 0.35, clearcoat: 0.7, clearcoatRoughness: 0.2, envMapIntensity: 1.1 }),
    mech: new THREE.MeshStandardMaterial({ color: '#3d424c', metalness: 1, roughness: 0.28, envMapIntensity: 1.3 }),
    glow: new THREE.MeshBasicMaterial({ color: g.multiplyScalar(3.2), toneMapped: false }),
  } satisfies AndroidMats;
}
export function disposeMats(m: AndroidMats) { m.paint.dispose(); m.trim.dispose(); m.mech.dispose(); m.glow.dispose(); }

/** pick a saturated accent from a loadout's two colours */
export function accentOf(primary?: string, secondary?: string, fallback = '#2478FF') {
  const sat = (hex?: string) => {
    if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return -1;
    const n = parseInt(hex.slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return mx === 0 ? 0 : (mx - mn) / mx;
  };
  if (sat(primary) > 0.35) return primary!;
  if (sat(secondary) > 0.35) return secondary!;
  return fallback;
}
