/**
 * Robot cricketer (original design): sculpted armour panels, helmet with grille and visor glow or a peaked field cap,
 * batting pads and gloves, livery baked into vertex colours. Rigidly skinned: every part is bound to one bone of a
 * 15 bone skeleton, so a whole robot is THREE draw calls (clearcoat paint, gunmetal mechanics, glow) that every robot
 * on the field shares. Two outfits per robot (batting kit / field kit) toggle by role.
 * Same joint conventions and Pose as android.ts: +X forward, +Y up, the robot's LEFT = -Z, feet on y = 0.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { AndroidKit, Pose } from './android';
import { zeroPose } from './android';

export type Outfit = 'bat' | 'field';
export type Detail = 'hi' | 'lo';

interface Dims { scale: number; W: number; B: number; H: number; L: number }
const DIMS: Record<AndroidKit, Dims> = {
  striker: { scale: 1, W: 1, B: 1, H: 1, L: 1 },
  anchor: { scale: 1.02, W: 1.08, B: 1.1, H: 0.98, L: 1.04 },
  titan: { scale: 1.06, W: 1.16, B: 1.2, H: 0.96, L: 1.08 },
  blitz: { scale: 0.98, W: 0.93, B: 0.9, H: 1.02, L: 0.94 },
};

/** bones: 0 hips 1 torso 2 head 3/4/5 left shoulder/elbow/hand 6/7/8 right 9/10/11 left hip/knee/ankle 12/13/14 right */
const NB = 15;
function boneRest(d: Dims): { parent: number; pos: [number, number, number] }[] {
  const { W, B, L } = d;
  return [
    { parent: -1, pos: [0, hipHeight(d), 0] },
    { parent: 0, pos: [0, 0.1, 0] },
    { parent: 1, pos: [0, 0.62, 0] },
    { parent: 1, pos: [-0.01, 0.47, -0.25 * W] }, { parent: 3, pos: [0, -0.31 * L, 0] }, { parent: 4, pos: [0, -0.28 * L, 0] },
    { parent: 1, pos: [-0.01, 0.47, 0.25 * W] }, { parent: 6, pos: [0, -0.31 * L, 0] }, { parent: 7, pos: [0, -0.28 * L, 0] },
    { parent: 0, pos: [0, -0.06, -0.11 * B] }, { parent: 9, pos: [0, -0.46 * L, 0] }, { parent: 10, pos: [0, -0.45 * L, 0] },
    { parent: 0, pos: [0, -0.06, 0.11 * B] }, { parent: 12, pos: [0, -0.46 * L, 0] }, { parent: 13, pos: [0, -0.45 * L, 0] },
  ];
}
const hipHeight = (d: Dims) => 0.06 + 0.06 + 0.91 * d.L;

/* ---------------------------------------------------------------- part builder */
type Slot = 'paint' | 'mech' | 'glow';
interface Palette { P: THREE.Color; S: THREE.Color; Wt: THREE.Color; D: THREE.Color; Cr: THREE.Color; G: THREE.Color; Gd: THREE.Color }

class Rig {
  parts: Record<Slot, THREE.BufferGeometry[]> = { paint: [], mech: [], glow: [] };
  bind: THREE.Matrix4[];
  constructor(bind: THREE.Matrix4[], public seg: number) { this.bind = bind; }
  add(slot: Slot, bone: number, g: THREE.BufferGeometry, c: THREE.Color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
    g.applyMatrix4(m);
    g.applyMatrix4(this.bind[bone]);
    const ng = g.index ? g.toNonIndexed() : g;
    if (ng !== g) g.dispose();
    for (const k of Object.keys(ng.attributes)) if (k !== 'position' && k !== 'normal') ng.deleteAttribute(k);
    const n = ng.getAttribute('position').count;
    const col = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; si[i * 4] = bone; sw[i * 4] = 1; }
    ng.setAttribute('color', new THREE.BufferAttribute(col, 3));
    ng.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    ng.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    this.parts[slot].push(ng);
  }
}

const rbox = (w: number, h: number, d: number, r: number, seg = 2) => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
const lathe = (pts: [number, number][], seg: number) => new THREE.LatheGeometry(new THREE.SplineCurve(pts.map(([y, r]) => new THREE.Vector2(Math.max(0.002, r), y))).getPoints(18), seg);

function build(kit: AndroidKit, outfit: Outfit, detail: Detail, pal: Palette) {
  const d = DIMS[kit];
  const { W, B, H, L } = d;
  const hi = detail === 'hi';
  const S = hi ? 18 : 10, S2 = hi ? 12 : 7, RB = hi ? 2 : 1;
  // bind matrices (bone local -> model) at rest
  const rest = boneRest(d);
  const bind: THREE.Matrix4[] = [];
  rest.forEach((b, i) => {
    const local = new THREE.Matrix4().makeTranslation(b.pos[0], b.pos[1], b.pos[2]);
    bind[i] = b.parent < 0 ? local : bind[b.parent].clone().multiply(local);
  });
  const r = new Rig(bind, S);
  const { P, S: Sc, Wt, D, Cr, G, Gd } = pal;
  const cap = (rad: number, len: number) => new THREE.CapsuleGeometry(rad, len, hi ? 4 : 2, S2);
  const sph = (rad: number, a = 0, al = Math.PI * 2, t = 0, tl = Math.PI) => new THREE.SphereGeometry(rad, S, Math.max(6, Math.round(S * 0.6)), a, al, t, tl);
  const cyl = (rt: number, rb: number, h: number, open = false) => new THREE.CylinderGeometry(rt, rb, h, S2, 1, open);
  const tor = (R: number, t: number) => new THREE.TorusGeometry(R, t, hi ? 6 : 4, S);
  const bat = outfit === 'bat';

  /* hips */
  r.add('mech', 0, lathe([[-0.12, 0.05], [-0.1, 0.13 * B], [0.0, 0.155 * B], [0.1, 0.14 * B], [0.13, 0.05]], S), D, 0, 0, 0, 0, 0, 0, 1, 1, 1.25 * W);
  r.add('paint', 0, tor(0.152 * B, 0.026), Sc, 0, 0.1, 0, Math.PI / 2, 0, 0, 1, 1.25 * W, 1);
  for (const s of [-1, 1]) r.add('paint', 0, rbox(0.22, 0.17, 0.05, 0.02, RB), P, 0.01, -0.03, s * 0.2 * W, s * 0.12, 0, 0);
  r.add('paint', 0, rbox(0.06, 0.15, 0.16, 0.025, RB), Sc, 0.13 * B, -0.03, 0);
  r.add('glow', 0, new THREE.BoxGeometry(0.012, 0.03, 0.07), G, 0.178 * B, 0.1, 0);

  /* torso */
  for (let k = 0; k < 3; k++) r.add('mech', 1, cyl(0.105 * B + k * 0.012, 0.11 * B + k * 0.012, 0.055), k % 2 ? Cr : D, 0, 0.05 + k * 0.065, 0, 0, 0, 0, 1, 1, 1.22 * W);
  r.add('paint', 1, lathe([[0.17, 0.12 * B], [0.25, 0.19 * B], [0.37, 0.215 * B], [0.47, 0.2 * B], [0.54, 0.13 * B], [0.585, 0.06]], S), P, 0.01, 0, 0, 0, 0, 0, 0.8, 1, 1.3 * W);
  for (const s of [-1, 1]) r.add('paint', 1, rbox(0.075, 0.17, 0.17 * W, 0.035, RB), P, 0.155 * B, 0.405, s * 0.095 * W, 0, s * 0.28, -0.12);
  r.add('paint', 1, rbox(0.05, 0.28, 0.05, 0.02, RB), Sc, 0.185 * B, 0.37, 0);
  r.add('paint', 1, rbox(0.06, 0.12, 0.2 * W, 0.025, RB), Sc, 0.12 * B, 0.17, 0, 0, 0, -0.08);
  r.add('paint', 1, rbox(0.08, 0.3, 0.3 * W, 0.035, RB), Sc, -0.135 * B, 0.37, 0, 0, 0, 0.06);
  r.add('paint', 1, rbox(0.22, 0.075, 0.52 * W, 0.035, RB), Sc, -0.005, 0.535, 0);
  r.add('mech', 1, tor(0.072, 0.022), Cr, 0, 0.585, 0, Math.PI / 2, 0, 0);
  r.add('mech', 1, cyl(0.05, 0.058, 0.12), D, 0, 0.625, 0);
  // chest core + back number bars + side vents
  const core = new THREE.CircleGeometry(0.036, S2); core.rotateY(Math.PI / 2);
  r.add('glow', 1, core, G, 0.212 * B, 0.38, 0);
  r.add('mech', 1, tor(0.048, 0.01), Cr, 0.208 * B, 0.38, 0, 0, Math.PI / 2, 0);
  for (const s of [-1, 1]) r.add('glow', 1, new THREE.BoxGeometry(0.008, 0.15, 0.028), G, -0.178 * B, 0.39, s * 0.045);
  for (const s of [-1, 1]) for (let k = 0; k < 3; k++) r.add('glow', 1, new THREE.BoxGeometry(0.06, 0.012, 0.01), Gd, 0.02, 0.27 + k * 0.035, s * 0.272 * W * B);

  /* head */
  r.add('mech', 2, sph(0.115 * H), D, 0, 0.13, 0, 0, 0, 0, 1.05, 1.12, 0.95);
  r.add('glow', 2, sph(0.119 * H, Math.PI - 0.95, 1.9, 1.2, 0.36), G, 0.008, 0.13, 0, 0, 0, 0, 1.06, 1.13, 0.97);
  if (bat) {
    r.add('paint', 2, sph(0.148 * H, 0, Math.PI * 2, 0, 1.78), P, -0.008, 0.14, 0, 0, 0, 0, 1.08, 1.06, 1.02);
    r.add('paint', 2, rbox(0.1, 0.022, 0.24 * H, 0.01, RB), Sc, 0.15 * H, 0.205, 0, 0, 0, -0.22);
    r.add('paint', 2, rbox(0.05, 0.09, 0.16, 0.02, RB), Sc, -0.115 * H, 0.01, 0);
    // grille: horizontal bars + two uprights
    for (const y of [0.025, 0.07, 0.108]) r.add('mech', 2, cap(0.0065, 0.2 * H), Cr, 0.158 * H, y, 0, Math.PI / 2, 0, 0);
    for (const s of [-1, 1]) r.add('mech', 2, cap(0.0065, 0.1), Cr, 0.158 * H, 0.065, s * 0.05);
    for (const s of [-1, 1]) r.add('paint', 2, rbox(0.06, 0.08, 0.03, 0.012, RB), Sc, 0.07, 0.05, s * 0.135 * H);
  } else {
    r.add('paint', 2, sph(0.128 * H, 0, Math.PI * 2, 0, 1.3), P, -0.005, 0.155, 0, 0, 0, 0, 1.06, 1.05, 1.0);
    r.add('paint', 2, rbox(0.15, 0.016, 0.2 * H, 0.007, RB), Sc, 0.13 * H, 0.2, 0, 0, 0, -0.1);
    for (const s of [-1, 1]) {
      r.add('paint', 2, cyl(0.042, 0.042, 0.03), Sc, 0, 0.12, s * 0.122 * H, Math.PI / 2, 0, 0);
      r.add('glow', 2, tor(0.03, 0.006), G, 0, 0.12, s * 0.138 * H);
    }
  }
  r.add('mech', 2, cap(0.009, 0.08), Cr, -0.05, 0.31 * H, -0.05, 0.25, 0, 0.2);
  r.add('glow', 2, new THREE.SphereGeometry(0.018, 8, 6), G, -0.065, 0.36 * H, -0.06);

  /* arms */
  for (const [sh, el, hd, s] of [[3, 4, 5, -1], [6, 7, 8, 1]] as const) {
    r.add('mech', sh, sph(0.068 * B), Cr);
    r.add('paint', sh, sph(0.098 * B, 0, Math.PI * 2, 0, Math.PI * 0.5), P, 0, 0.012, s * 0.01, 0, 0, 0, 1.05, 0.9, 1.12);
    r.add('paint', sh, tor(0.09 * B, 0.012), Sc, 0, 0.004, s * 0.01, Math.PI / 2, 0, 0, 1.05, 1.12, 1);
    r.add('mech', sh, cap(0.048 * B, 0.18 * L), D, 0, -0.15 * L, 0);
    r.add('paint', sh, rbox(0.06, 0.15 * L, 0.07, 0.025, RB), Sc, 0.005, -0.16 * L, s * 0.035 * B);
    r.add('mech', el, sph(0.052 * B), Cr);
    r.add('mech', el, cap(0.043 * B, 0.17 * L), D, 0, -0.13 * L, 0);
    r.add('paint', el, rbox(0.082, 0.17 * L, 0.095 * B, 0.03, RB), P, 0.004, -0.135 * L, 0);
    r.add('glow', el, tor(0.046 * B, 0.008), G, 0, -0.235 * L, 0, Math.PI / 2, 0, 0);
    if (bat) {
      r.add('paint', hd, cyl(0.056, 0.054, 0.05), Sc, 0, -0.005, 0);
      r.add('paint', hd, rbox(0.1, 0.12, 0.088, 0.035, RB), Wt, 0.006, -0.065, 0);
      for (const z of [-0.026, 0, 0.026]) r.add('paint', hd, cap(0.019, 0.045), Wt, 0.03, -0.13, z, 0, 0, 0.25);
      r.add('paint', hd, cap(0.019, 0.04), Wt, 0.05, -0.06, -s * 0.05, 0.5, 0, 0.6);
    } else {
      r.add('mech', hd, rbox(0.075, 0.085, 0.058, 0.018, RB), D, 0, -0.045, 0);
      r.add('mech', hd, rbox(0.062, 0.065, 0.052, 0.016, RB), Cr, 0.014, -0.11, 0, 0, 0, 0.35);
      r.add('mech', hd, cap(0.016, 0.04), Cr, 0.035, -0.06, -s * 0.035, 0.4, 0, 0.5);
    }
  }

  /* legs */
  for (const [hp, kn, ft, s] of [[9, 10, 11, -1], [12, 13, 14, 1]] as const) {
    r.add('mech', hp, sph(0.08 * B), Cr);
    r.add('mech', hp, cap(0.07 * B, 0.28 * L), D, 0, -0.22 * L, 0);
    r.add('paint', hp, rbox(0.075, 0.27 * L, 0.135 * B, 0.035, RB), P, 0.048 * B, -0.21 * L, 0);
    r.add('glow', hp, new THREE.BoxGeometry(0.008, 0.18 * L, 0.012), Gd, 0.0, -0.2 * L, s * 0.078 * B);
    r.add('mech', kn, sph(0.064 * B), Cr);
    r.add('mech', kn, cap(0.055 * B, 0.3 * L), D, 0, -0.22 * L, 0);
    if (bat) {
      r.add('paint', kn, rbox(0.075, 0.46 * L, 0.17 * B, 0.035, RB), Wt, 0.065 * B, -0.19 * L, 0);
      for (const z of [-0.052, 0, 0.052]) r.add('paint', kn, cap(0.023, 0.38 * L), Wt, 0.105 * B, -0.2 * L, z * B);
      r.add('paint', kn, cap(0.045, 0.12 * B), Wt, 0.085 * B, 0.07, 0, Math.PI / 2, 0, 0);
      for (const y of [-0.08, -0.3]) r.add('paint', kn, rbox(0.085, 0.022, 0.18 * B, 0.008, 1), Sc, 0.06 * B, y * L, 0);
      r.add('paint', kn, rbox(0.04, 0.4 * L, 0.04, 0.015, RB), Wt, 0.035 * B, -0.19 * L, s * 0.095 * B);
    } else {
      r.add('paint', kn, rbox(0.065, 0.3 * L, 0.105 * B, 0.03, RB), P, 0.045 * B, -0.21 * L, 0);
      r.add('paint', kn, rbox(0.065, 0.075, 0.095 * B, 0.03, RB), Sc, 0.062 * B, 0.005, 0);
      r.add('glow', kn, new THREE.BoxGeometry(0.008, 0.16 * L, 0.016), G, 0.08 * B, -0.21 * L, 0);
    }
    r.add('mech', ft, rbox(0.245, 0.078, 0.112, 0.03, RB), D, 0.06, -0.025, 0);
    r.add('paint', ft, rbox(0.075, 0.065, 0.116, 0.025, RB), Sc, 0.155, -0.028, 0);
    r.add('glow', ft, new THREE.BoxGeometry(0.2, 0.012, 0.114), Gd, 0.055, -0.058, 0);
  }
  const merge = (gs: THREE.BufferGeometry[]) => { const g = mergeGeometries(gs)!; gs.forEach((x) => x.dispose()); g.computeBoundingSphere(); return g; };
  return { paint: merge(r.parts.paint), mech: merge(r.parts.mech), glow: merge(r.parts.glow) };
}

/* ---------------------------------------------------------------- shared materials (all robots) */
let SHARED: { paint: THREE.MeshPhysicalMaterial; mech: THREE.MeshStandardMaterial; glow: THREE.MeshBasicMaterial; users: number } | null = null;
export function cricketerMaterials() {
  if (!SHARED) {
    SHARED = {
      paint: new THREE.MeshPhysicalMaterial({ vertexColors: true, metalness: 0.28, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.07, envMapIntensity: 1.25 }),
      mech: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.88, roughness: 0.3, envMapIntensity: 1.35 }),
      glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
      users: 0,
    };
  }
  SHARED.users++;
  return SHARED;
}
export function releaseCricketerMaterials() {
  if (!SHARED) return;
  if (--SHARED.users <= 0) { SHARED.paint.dispose(); SHARED.mech.dispose(); SHARED.glow.dispose(); SHARED = null; GEO.forEach((g) => { g.paint.dispose(); g.mech.dispose(); g.glow.dispose(); }); GEO.clear(); }
}

const GEO = new Map<string, { paint: THREE.BufferGeometry; mech: THREE.BufferGeometry; glow: THREE.BufferGeometry }>();
function palette(primary: string, secondary: string, accent: string): Palette {
  const P = new THREE.Color(primary);
  const hsl = { h: 0, s: 0, l: 0 };
  P.getHSL(hsl);
  if (hsl.l > 0.8) P.setHSL(hsl.h, hsl.s, 0.75);
  if (hsl.l < 0.08) P.setHSL(hsl.h, hsl.s, 0.12);
  const S = new THREE.Color(secondary);
  if (secondary.toLowerCase() === primary.toLowerCase() || Math.abs(S.getHSL({ h: 0, s: 0, l: 0 }).l - hsl.l) < 0.08) S.set(hsl.l > 0.5 ? '#1c2028' : '#e8ebf0');
  const G = new THREE.Color(accent);
  return { P, S, Wt: new THREE.Color('#e6eaf0'), D: new THREE.Color('#2a2f38'), Cr: new THREE.Color('#a6aebb'), G: G.clone().multiplyScalar(3.2), Gd: G.clone().multiplyScalar(1.4) };
}

export interface Cricketer {
  root: THREE.Group;
  handR: THREE.Bone; handL: THREE.Bone; head: THREE.Bone; chest: THREE.Bone;
  apply(p: Pose): void;
  setOutfit(o: Outfit): void;
  height: number;
  meshes: THREE.SkinnedMesh[];
}

export function makeCricketer(kit: AndroidKit, colors: { primary: string; secondary: string; accent: string }, detail: Detail, shadows: boolean): Cricketer {
  const d = DIMS[kit] ?? DIMS.striker;
  const mats = cricketerMaterials();
  const pal = palette(colors.primary, colors.secondary, colors.accent);
  const sets = (['bat', 'field'] as const).map((o) => {
    const key = `${kit}|${o}|${detail}|${colors.primary}|${colors.secondary}|${colors.accent}`;
    let g = GEO.get(key);
    if (!g) { g = build(kit, o, detail, pal); GEO.set(key, g); }
    return g;
  });
  const rest = boneRest(d);
  const bones: THREE.Bone[] = rest.map((b) => { const bn = new THREE.Bone(); bn.position.set(...b.pos); return bn; });
  rest.forEach((b, i) => { if (b.parent >= 0) bones[b.parent].add(bones[i]); });
  for (const i of [1, 2, 3, 6, 9, 12]) bones[i].rotation.order = 'YXZ';
  const skeleton = new THREE.Skeleton(bones);
  const root = new THREE.Group();
  const body = new THREE.Group(); body.scale.setScalar(d.scale); root.add(body);
  const meshes: THREE.SkinnedMesh[] = [];
  const outfits: THREE.SkinnedMesh[][] = [[], []];
  sets.forEach((set, oi) => {
    for (const slot of ['paint', 'mech', 'glow'] as const) {
      const m = new THREE.SkinnedMesh(set[slot], mats[slot]);
      m.frustumCulled = false;
      m.castShadow = shadows && slot !== 'glow';
      if (meshes.length === 0) m.add(bones[0]);
      body.add(m);
      meshes.push(m);
      outfits[oi].push(m);
    }
  });
  root.updateMatrixWorld(true);
  skeleton.calculateInverses();
  for (const m of meshes) m.bind(skeleton, new THREE.Matrix4());
  const hipH = hipHeight(d);
  const [hips, torso, head, shL, elL, , shR, elR, , hpL, knL, ftL, hpR, knR, ftR] = bones;
  const apply = (p: Pose) => {
    hips.position.set(p.x, hipH + p.y, p.z);
    torso.rotation.set(-p.side, p.twist, -p.lean);
    head.rotation.set(0, p.headTurn, -p.head);
    shL.rotation.set(p.lab, -p.lyaw, p.lsh); elL.rotation.set(0, 0, p.lel);
    shR.rotation.set(-p.rab, p.ryaw, p.rsh); elR.rotation.set(0, 0, p.rel);
    hpL.rotation.set(p.lhab, 0, p.lhip); knL.rotation.set(0, 0, -p.lknee); ftL.rotation.set(0, 0, p.lknee * 0.5 - p.lhip * 0.6 - p.lean * 0.3);
    hpR.rotation.set(-p.rhab, 0, p.rhip); knR.rotation.set(0, 0, -p.rknee); ftR.rotation.set(0, 0, p.rknee * 0.5 - p.rhip * 0.6 - p.lean * 0.3);
  };
  apply(zeroPose());
  const setOutfit = (o: Outfit) => { outfits[0].forEach((m) => { m.visible = o === 'bat'; }); outfits[1].forEach((m) => { m.visible = o === 'field'; }); };
  setOutfit('field');
  return { root, handR: bones[8], handL: bones[5], head: bones[2], chest: bones[1], apply, setOutfit, height: 1.88 * d.scale, meshes };
}

/** a bat: shaped willow blade with a spine, grip in team colour, glowing edge; built once per accent */
export function makeBat(accent: string, grip: string, shadows: boolean) {
  const g = new THREE.Group();
  const blade = new THREE.BoxGeometry(0.058, 0.56, 0.108, 2, 12, 6);
  const pa = blade.getAttribute('position');
  for (let i = 0; i < pa.count; i++) {
    let x = pa.getX(i); const y = pa.getY(i), z = pa.getZ(i);
    const zn = z / 0.054, yn = (y + 0.28) / 0.56; // 0 toe .. 1 shoulder
    // back spine (the "+x" side is the back of the blade), thicker towards the sweet spot
    if (x > 0) x = x * (0.55 + 0.75 * (1 - zn * zn) * (0.6 + 0.4 * Math.sin(Math.min(1, yn * 1.4) * Math.PI)));
    // toe rounding
    const toe = Math.max(0, 0.06 - (y + 0.28)) / 0.06;
    pa.setXYZ(i, x * (1 - toe * 0.4), y + Math.abs(zn) * Math.abs(zn) * 0.01 * (yn < 0.08 ? 1 : 0), z * (1 - toe * toe * 0.12));
  }
  blade.computeVertexNormals();
  blade.translate(0, -0.5, 0);
  const wood = new THREE.MeshPhysicalMaterial({ color: '#dcc9a0', roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.2 });
  const bm = new THREE.Mesh(blade, wood); bm.castShadow = shadows;
  const label = new THREE.Mesh(new THREE.PlaneGeometry(0.096, 0.16), new THREE.MeshBasicMaterial({ color: new THREE.Color(accent).multiplyScalar(1.6), toneMapped: false }));
  label.position.set(-0.0295, -0.36, 0); label.rotation.y = -Math.PI / 2;
  const edge = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.5, 0.006), new THREE.MeshBasicMaterial({ color: new THREE.Color(accent).multiplyScalar(3), toneMapped: false }));
  edge.position.set(0.006, -0.5, 0.055);
  const edge2 = edge.clone(); edge2.position.z = -0.055;
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.0175, 0.019, 0.29, 10), new THREE.MeshStandardMaterial({ color: grip, roughness: 0.75 }));
  handle.position.set(0, -0.07, 0);
  const shoulder = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.05, 10), wood); shoulder.position.set(0, -0.215, 0); shoulder.scale.set(1, 1, 1.8);
  g.add(bm, label, edge, edge2, handle, shoulder);
  return g;
}
