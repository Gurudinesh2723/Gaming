/**
 * Relic Rush course view: one stage's causeway built from the same seeded course the server runs (rrPathPos), with
 * lane strips broken at gaps, carved curbs, rune inlays, venue obstacles merged per material, and the live hazards
 * (toppling pillars, falling icicles, crumbling tiles, shortcut planks, wind streaks, sand chutes), coins, pickups,
 * the relic altar with the Warden's gate, and the exit arch. Local geometry convention: +x = runner's left, +y up,
 * +z forward (a right handed basis), placed with `basisAt`.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { rrGustOn, rrPathPos, type RrCourse, type RrRow, type RrKind } from '@vortrix/sim';
import { LOOKS, type Look } from './looks';
import type { ObstacleModel } from './frames';

export const LW = 2.4;
const EDGE = 1.5;
const CURB_W = 0.38 / LW;
const CURB_H = 0.2;
const HOLE = 1.3;
const ALTAR_S = -19;
/** the venue floor (and the stadium) sit this far below the deck on every stage */
export const GROUND_Y = -2.4;
/** the Sky Citadel's cloud sea lies far below the floating walkways (and below the stands) */
export const SKY_CLOUDS_Y = -14;
const ITEM_COL: Record<string, string> = { dash: '#FF9A3D', shield: '#5FE8FF', magnet: '#FF4FD8' };

const PP = { x: 0, z: 0, yaw: 0, dx: 0, dz: 1 };
export function worldAt(c: RrCourse, s: number, lane: number, out = new THREE.Vector3(), y = 0) {
  rrPathPos(c, s, lane, PP);
  return out.set(PP.x, y, PP.z);
}
const M = new THREE.Matrix4(), BX = new THREE.Vector3(), BY = new THREE.Vector3(0, 1, 0), BZ = new THREE.Vector3();
/** matrix for local (+x left, +y up, +z forward) placed at s / lane on the causeway */
export function basisAt(c: RrCourse, s: number, lane: number, y = 0, out = new THREE.Matrix4()) {
  rrPathPos(c, s, lane, PP);
  BZ.set(PP.dx, 0, PP.dz); BX.set(PP.dz, 0, -PP.dx);
  out.makeBasis(BX, BY, BZ);
  out.setPosition(PP.x, y, PP.z);
  return out;
}

/* ---------------------------------------------------------------- geometry builder */
class GB {
  pos: number[] = []; nor: number[] = []; uv: number[] = [];
  /** quad a b c d (a-b one edge, d-c the opposite), wound so its face normal follows `n` */
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, n: THREE.Vector3, ua: number[], ub: number[], uc: number[], ud: number[]) {
    const e1 = new THREE.Vector3().subVectors(b, a), e2 = new THREE.Vector3().subVectors(d, a);
    const flip = new THREE.Vector3().crossVectors(e1, e2).dot(n) < 0;
    const tri = (p: THREE.Vector3[], u: number[][]) => { for (let i = 0; i < 3; i++) { this.pos.push(p[i].x, p[i].y, p[i].z); this.nor.push(n.x, n.y, n.z); this.uv.push(u[i][0], u[i][1]); } };
    if (!flip) { tri([a, b, c], [ua, ub, uc]); tri([a, c, d], [ua, uc, ud]); }
    else { tri([a, c, b], [ua, uc, ub]); tri([a, d, c], [ua, ud, uc]); }
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    return g;
  }
}
const samplesOf = (a: number, b: number, step = 1) => { const out = [a]; for (let s = Math.ceil(a / step) * step; s < b; s += step) if (s > a + 0.05) out.push(s); out.push(b); return out; };
const UP = new THREE.Vector3(0, 1, 0);

function ribbon(b: GB, c: RrCourse, s0: number, s1: number, l0: number, l1: number, y: number, uK = 1) {
  const ss = samplesOf(s0, s1);
  for (let i = 0; i + 1 < ss.length; i++) {
    const a = worldAt(c, ss[i], l0, new THREE.Vector3(), y), bb = worldAt(c, ss[i], l1, new THREE.Vector3(), y);
    const cc = worldAt(c, ss[i + 1], l1, new THREE.Vector3(), y), d = worldAt(c, ss[i + 1], l0, new THREE.Vector3(), y);
    b.quad(a, bb, cc, d, UP, [l0 * uK, ss[i] / LW], [l1 * uK, ss[i] / LW], [l1 * uK, ss[i + 1] / LW], [l0 * uK, ss[i + 1] / LW]);
  }
}
/** vertical wall along s at lateral `lane`, facing toward `side` (+1 right, -1 left) */
function wall(b: GB, c: RrCourse, s0: number, s1: number, lane: number, yTop: number, yBot: number, side: number) {
  const ss = samplesOf(s0, s1, 1.5);
  for (let i = 0; i + 1 < ss.length; i++) {
    rrPathPos(c, (ss[i] + ss[i + 1]) / 2, lane, PP);
    const n = new THREE.Vector3(-PP.dz * side, 0, PP.dx * side);
    const a = worldAt(c, ss[i], lane, new THREE.Vector3(), yTop), bb = worldAt(c, ss[i + 1], lane, new THREE.Vector3(), yTop);
    const cc = worldAt(c, ss[i + 1], lane, new THREE.Vector3(), yBot), d = worldAt(c, ss[i], lane, new THREE.Vector3(), yBot);
    b.quad(a, bb, cc, d, n, [ss[i] / LW, 0], [ss[i + 1] / LW, 0], [ss[i + 1] / LW, (yTop - yBot) / LW], [ss[i] / LW, (yTop - yBot) / LW]);
  }
}
/** end face across lanes l0..l1 at s, facing forward (dir +1) or back (-1) */
function cap(b: GB, c: RrCourse, s: number, l0: number, l1: number, yTop: number, yBot: number, dir: number) {
  rrPathPos(c, s, 0, PP);
  const n = new THREE.Vector3(PP.dx * dir, 0, PP.dz * dir);
  const a = worldAt(c, s, l0, new THREE.Vector3(), yTop), bb = worldAt(c, s, l1, new THREE.Vector3(), yTop);
  const cc = worldAt(c, s, l1, new THREE.Vector3(), yBot), d = worldAt(c, s, l0, new THREE.Vector3(), yBot);
  b.quad(a, bb, cc, d, n, [0, 0], [1, 0], [1, 1], [0, 1]);
}

/* ---------------------------------------------------------------- textures */
function deckTexture(L: Look, kind: RrKind) {
  const N = 256;
  const cv = document.createElement('canvas'); cv.width = cv.height = N;
  const g = cv.getContext('2d')!;
  g.fillStyle = L.deck; g.fillRect(0, 0, N, N);
  let seed = 7 + kind.length * 13;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const shade = (hex: string, k: number) => { const c = new THREE.Color(hex); c.multiplyScalar(k); return `#${c.getHexString()}`; };
  if (kind === 'sky') {
    // marble slabs with gold seams
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      g.fillStyle = shade(L.deck, 0.92 + rnd() * 0.12); g.fillRect(i * 128 + 3, j * 128 + 3, 122, 122);
      g.strokeStyle = 'rgba(150,140,170,0.25)'; g.lineWidth = 1.2;
      for (let k = 0; k < 5; k++) { g.beginPath(); let x = i * 128 + rnd() * 128, y = j * 128; g.moveTo(x, y); for (let q = 0; q < 6; q++) { x += (rnd() - 0.5) * 40; y += 22; g.lineTo(x, y); } g.stroke(); }
    }
    g.fillStyle = L.grout; g.fillRect(0, 0, N, 3); g.fillRect(0, 128, N, 3); g.fillRect(0, 0, 3, N); g.fillRect(128, 0, 3, N);
  } else if (kind === 'ice') {
    const gr = g.createLinearGradient(0, 0, N, N); gr.addColorStop(0, shade(L.deck, 1.05)); gr.addColorStop(1, shade(L.deck, 0.85));
    g.fillStyle = gr; g.fillRect(0, 0, N, N);
    g.strokeStyle = 'rgba(255,255,255,0.45)'; g.lineWidth = 1.5;
    for (let k = 0; k < 14; k++) { g.beginPath(); let x = rnd() * N, y = rnd() * N; g.moveTo(x, y); for (let q = 0; q < 4; q++) { x += (rnd() - 0.5) * 70; y += (rnd() - 0.5) * 70; g.lineTo(x, y); } g.stroke(); }
    g.fillStyle = 'rgba(40,90,130,0.35)'; g.fillRect(0, 0, N, 2); g.fillRect(0, 0, 2, N);
  } else {
    // carved stone blocks (jungle moss, desert sandstone)
    const rows = 4;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * 64;
      for (let k = -1; k < 3; k++) {
        const x = k * 128 + off, y = r * (N / rows);
        g.fillStyle = shade(L.deck, 0.82 + rnd() * 0.28); g.fillRect(x + 3, y + 3, 122, N / rows - 6);
        for (let q = 0; q < 40; q++) { g.fillStyle = `rgba(0,0,0,${rnd() * 0.08})`; g.fillRect(x + rnd() * 125, y + rnd() * (N / rows), 2 + rnd() * 6, 2 + rnd() * 4); }
      }
    }
    if (kind === 'jungle') for (let q = 0; q < 70; q++) { g.fillStyle = `rgba(${60 + rnd() * 40},${110 + rnd() * 50},${50 + rnd() * 30},${0.25 + rnd() * 0.3})`; g.beginPath(); g.arc(rnd() * N, rnd() * N, 3 + rnd() * 10, 0, Math.PI * 2); g.fill(); }
    if (kind === 'desert') for (let q = 0; q < 30; q++) { g.strokeStyle = 'rgba(255,230,180,0.18)'; g.beginPath(); const y = rnd() * N; g.moveTo(0, y); g.bezierCurveTo(80, y + 10, 170, y - 10, N, y); g.stroke(); }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  return t;
}

function groundMaterial(L: Look) {
  return new THREE.ShaderMaterial({
    uniforms: { uA: { value: new THREE.Color(L.ground[0]) }, uB: { value: new THREE.Color(L.ground[1]) }, uC: { value: new THREE.Color(L.ground[2]) }, uMode: { value: L.groundMode }, uTime: { value: 0 }, uFog: { value: new THREE.Color(L.fog) } },
    vertexShader: 'varying vec2 vW; varying float vD; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xz; vec4 mv = viewMatrix * w; vD = -mv.z; gl_Position = projectionMatrix * mv; }',
    fragmentShader: /* glsl */`
      uniform vec3 uA, uB, uC, uFog; uniform float uMode, uTime; varying vec2 vW; varying float vD;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n(p); p = p * 2.03 + 3.1; a *= 0.5; } return s; }
      void main(){
        vec2 p = vW;
        vec3 c;
        if (uMode < 0.5) { // jungle floor: moss, stones and dark water channels
          float m = fbm(p * 0.08);
          float wtr = smoothstep(0.02, 0.0, abs(fract(p.x * 0.021 + fbm(p * 0.03) * 0.6) - 0.5) - 0.05);
          c = mix(uA, uB, m);
          c = mix(c, uC * (0.8 + 0.4 * n(p * 0.5 + uTime * 0.3)), wtr * 0.85);
          c *= 0.85 + 0.3 * n(p * 0.9);
        } else if (uMode < 1.5) { // dunes with wind ripples
          float d = fbm(p * 0.025);
          float rip = sin(p.x * 1.4 + p.y * 0.6 + fbm(p * 0.08) * 7.0) * 0.5 + 0.5;
          float crest = smoothstep(0.55, 0.62, fbm(p * 0.04 + 7.0));
          c = mix(uC * 0.85, uB * 1.08, smoothstep(0.2, 0.8, d)); c = mix(c, uA * 0.9, rip * 0.28); c = mix(c, uC * 0.7, crest * 0.35);
        } else if (uMode < 2.5) { // frozen lake: deep ice with cracks
          float m = fbm(p * 0.05);
          float cr = smoothstep(0.035, 0.0, abs(n(p * 0.12) - 0.5)) + smoothstep(0.02, 0.0, abs(n(p * 0.31 + 4.0) - 0.5)) * 0.6;
          c = mix(uC, uB, m); c += vec3(0.55, 0.85, 1.0) * cr * 0.35;
        } else { // cloud sea
          vec2 q = p * 0.01 + vec2(uTime * 0.008, uTime * 0.003);
          float cl = fbm(q * 3.0 + fbm(q * 2.0 + uTime * 0.01) * 1.8);
          float puff = smoothstep(0.35, 0.75, cl);
          float rim = smoothstep(0.62, 0.9, fbm(q * 6.0 + 3.0));
          c = mix(uC * 0.62, uA, puff); c = mix(c, uB, rim * puff); c += vec3(1.0, 0.85, 0.7) * pow(puff, 3.0) * 0.18;
        }
        float fogK = smoothstep(80.0, 420.0, vD);
        gl_FragColor = vec4(mix(c, uFog, fogK * 0.6), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/* ---------------------------------------------------------------- shared obstacle prototypes */
function nonIndexed(g: THREE.BufferGeometry) {
  const out = g.index ? g.toNonIndexed() : g;
  if (!out.getAttribute('uv')) out.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(out.getAttribute('position').count * 2), 2));
  if (out !== g) g.dispose();
  return out;
}
const T = (g: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
  return g;
};

interface Bins { deck: THREE.BufferGeometry[]; side: THREE.BufferGeometry[]; low: THREE.BufferGeometry[]; high: THREE.BufferGeometry[]; block: THREE.BufferGeometry[]; trim: THREE.BufferGeometry[]; glow: THREE.BufferGeometry[]; abyss: THREE.BufferGeometry[] }

/** a low obstacle across one lane (local, centred on the lane) */
function lowGeo(kind: RrKind, k: number): { mat: keyof Bins; g: THREE.BufferGeometry }[] {
  const W = LW * 0.92;
  switch (kind) {
    case 'jungle': return [
      { mat: 'low', g: T(new THREE.CylinderGeometry(0.36, 0.4, W, 12), 0, 0.38, 0, 0, 0, Math.PI / 2) },
      { mat: 'high', g: T(new THREE.SphereGeometry(0.28, 8, 6), (k % 2 ? 0.5 : -0.4), 0.7, 0.05, 0, 0, 0, 1.4, 0.5, 1) },
    ];
    case 'desert': return [{ mat: 'low', g: T(new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0, 0, 0, 0, 0, W * 0.55, 0.62, 0.9) }];
    case 'ice': return [
      { mat: 'low', g: T(new THREE.CylinderGeometry(0.5, 0.5, W, 3), 0, 0.25, 0, 0, 0, Math.PI / 2, 1, 1, 1.1) },
      { mat: 'glow', g: T(new THREE.BoxGeometry(W, 0.04, 0.06), 0, 0.62, 0) },
    ];
    default: return [
      { mat: 'low', g: T(new RoundedBoxGeometry(W, 0.6, 0.5, 2, 0.06), 0, 0.3, 0) },
      { mat: 'trim', g: T(new THREE.BoxGeometry(W + 0.04, 0.07, 0.56), 0, 0.62, 0) },
    ];
  }
}
/** a high bar to slide under (posts at the lane edges, lintel bottom at 1.38 m) */
function highGeo(kind: RrKind): { mat: keyof Bins; g: THREE.BufferGeometry }[] {
  const out: { mat: keyof Bins; g: THREE.BufferGeometry }[] = [];
  const postMat: keyof Bins = kind === 'sky' ? 'trim' : 'block';
  for (const sx of [-1, 1]) out.push({ mat: postMat, g: T(new THREE.BoxGeometry(0.24, 2.3, 0.34), sx * (LW / 2 - 0.08), 1.15, 0) });
  out.push({ mat: kind === 'sky' ? 'trim' : 'block', g: T(new RoundedBoxGeometry(LW + 0.2, 0.5, 0.5, 2, 0.06), 0, 1.63, 0) });
  if (kind === 'jungle') for (let i = 0; i < 7; i++) out.push({ mat: 'high', g: T(new THREE.CylinderGeometry(0.035, 0.025, 0.55 + (i % 3) * 0.1, 5), -0.9 + i * 0.3, 1.38 - (0.27 + (i % 3) * 0.05), (i % 2) * 0.12) });
  if (kind === 'jungle') for (let i = 0; i < 5; i++) out.push({ mat: 'high', g: T(new THREE.SphereGeometry(0.16, 6, 5), -0.8 + i * 0.4, 1.85, 0.2, 0, 0, 0, 1.4, 0.7, 1) });
  if (kind === 'ice') for (let i = 0; i < 8; i++) out.push({ mat: 'high', g: T(new THREE.ConeGeometry(0.07, 0.3 + (i % 3) * 0.08, 5), -1.0 + i * 0.28, 1.38 - 0.16 - (i % 3) * 0.04, 0, Math.PI, 0, 0) });
  if (kind === 'desert') out.push({ mat: 'high', g: T(new THREE.BoxGeometry(LW + 0.5, 0.18, 0.62), 0, 1.96, 0) });
  out.push({ mat: 'glow', g: T(new THREE.BoxGeometry(LW - 0.3, 0.05, 0.05), 0, 1.37, 0.26) });
  return out;
}
/** a block: impassable */
function blockGeo(kind: RrKind, k: number): { mat: keyof Bins; g: THREE.BufferGeometry }[] {
  switch (kind) {
    case 'jungle': return [
      { mat: 'block', g: T(new RoundedBoxGeometry(LW * 0.86, 1.9, 1.3, 2, 0.12), 0, 0.95, 0) },
      { mat: 'glow', g: T(new THREE.TorusGeometry(0.32, 0.04, 6, 20), 0, 1.15, -0.66) },
      { mat: 'high', g: T(new THREE.SphereGeometry(0.4, 8, 6), 0.4, 1.9, 0, 0, 0, 0, 1.6, 0.4, 1.3) },
    ];
    case 'desert': return [{ mat: 'block', g: T(new THREE.DodecahedronGeometry(1.05, 0), 0, 0.85, 0, k, k * 2, 0, 1.0, 0.95, 0.75) }];
    case 'ice': return [
      { mat: 'block', g: T(new RoundedBoxGeometry(LW * 0.84, 1.8, 1.2, 2, 0.1), 0, 0.9, 0, 0, 0.06 * (k % 3 - 1), 0) },
      { mat: 'glow', g: T(new THREE.BoxGeometry(LW * 0.6, 0.04, 0.04), 0, 1.5, -0.62) },
    ];
    default: return [
      { mat: 'block', g: T(new THREE.OctahedronGeometry(1, 0), 0, 1.25, 0, 0, k * 0.7, 0, 0.85, 1.25, 0.85) },
      { mat: 'trim', g: T(new THREE.CylinderGeometry(0.95, 1.05, 0.22, 8), 0, 0.11, 0) },
    ];
  }
}

/* ---------------------------------------------------------------- dynamic pieces */
interface Topple { row: RrRow; group: THREE.Group; pivot: THREE.Object3D; rubble: THREE.Object3D; side: number; kind: 'pillar' | 'icicle'; landed: boolean }
interface Crumble { row: RrRow; mesh: THREE.Object3D; base: THREE.Matrix4; t0: number }
interface Plank { row: RrRow; mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; holds: number; broken: boolean; brokeAt: number }
interface Pickup { id: number; group: THREE.Group; y: number }
interface Gust { g: RrCourse['gusts'][number]; streaks: THREE.Mesh[]; mat: THREE.MeshBasicMaterial; phase: number[] }

export class CourseView {
  readonly group = new THREE.Group();
  readonly look: Look;
  readonly mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private texs: THREE.Texture[] = [];
  private topples: Topple[] = [];
  private crumbles: Crumble[] = [];
  private planks: Plank[] = [];
  private pickups: Pickup[] = [];
  private gusts: Gust[] = [];
  private coins: THREE.InstancedMesh;
  private coinS: Float32Array; private coinLane: Int8Array; private coinTaken: Uint8Array;
  private coinM: THREE.Matrix4[] = [];
  private groundMat: THREE.ShaderMaterial;
  private sandMat: THREE.ShaderMaterial | null = null;
  private gateDoors: THREE.Object3D[] = [];
  private portal: THREE.Mesh;
  private relics: THREE.InstancedMesh;
  /** events from the dynamic hazards for the stage to turn into particles: [x, y, z, kind] */
  bursts: { x: number; y: number; z: number; kind: string }[] = [];

  constructor(readonly course: RrCourse, readonly low: boolean, groundSize: { w: number; d: number; cx: number; cz: number }) {
    const c = course, L = LOOKS[c.kind];
    this.look = L;
    const tex = deckTexture(L, c.kind); this.texs.push(tex);
    const icy = c.kind === 'ice';
    const deckMat = new THREE.MeshStandardMaterial({ map: tex, roughness: icy ? 0.18 : c.kind === 'sky' ? 0.38 : 0.82, metalness: icy ? 0.15 : 0.05, envMapIntensity: icy ? 1.4 : 0.7 });
    const sideMat = new THREE.MeshStandardMaterial({ map: tex, color: new THREE.Color(L.side).multiplyScalar(1.5), roughness: 0.9, metalness: 0.02 });
    const lowMat = new THREE.MeshStandardMaterial({ color: L.low, roughness: icy ? 0.12 : 0.75, metalness: icy ? 0.2 : 0.02, envMapIntensity: icy ? 1.5 : 0.8 });
    const highMat = new THREE.MeshStandardMaterial({ color: L.high, roughness: 0.6, metalness: c.kind === 'sky' ? 0.6 : 0.05 });
    const blockMat = new THREE.MeshStandardMaterial({ color: L.block, map: icy ? null : tex, roughness: icy ? 0.08 : c.kind === 'sky' ? 0.25 : 0.85, metalness: icy ? 0.25 : c.kind === 'sky' ? 0.3 : 0.02, envMapIntensity: icy ? 1.6 : 0.8, ...(c.kind === 'sky' ? { emissive: new THREE.Color('#5a3aff'), emissiveIntensity: 0.35 } : {}) });
    const trimMat = new THREE.MeshStandardMaterial({ color: c.kind === 'sky' ? '#e8b850' : '#b08a4a', roughness: 0.32, metalness: 0.85, envMapIntensity: 1.2 });
    const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(L.inlay).multiplyScalar(2.2), toneMapped: false });
    const abyssMat = new THREE.MeshBasicMaterial({ color: c.kind === 'ice' ? '#0a2a4a' : c.kind === 'jungle' ? '#06140e' : c.kind === 'desert' ? '#1a0a04' : '#f0d8f0', fog: true });
    this.mats.push(deckMat, sideMat, lowMat, highMat, blockMat, trimMat, glowMat, abyssMat);
    const bins: Bins = { deck: [], side: [], low: [], high: [], block: [], trim: [], glow: [], abyss: [] };
    const add = (mat: keyof Bins, g: THREE.BufferGeometry, m: THREE.Matrix4) => { g.applyMatrix4(m); bins[mat].push(nonIndexed(g)); };
    const drop = L.drop;

    // ---- holes per lane (static gaps and crumble tiles)
    const holes: [number, number][][] = [[], [], []];
    const crumbleRows = c.rows.filter((r) => r.crumble);
    for (const r of c.rows) {
      if (r.kind === 'corner') continue;
      r.lanes.forEach((cell, i) => { if (cell === 'gap') holes[i].push([r.s - HOLE, r.s + HOLE]); });
      if (r.crumble) holes[r.crumble.lane + 1].push([r.s - HOLE, r.s + HOLE]);
    }
    const kept = (i: number): [number, number][] => {
      const hs = holes[i].slice().sort((a, b) => a[0] - b[0]);
      const out: [number, number][] = [];
      let s = c.sMin;
      for (const [a, b] of hs) { if (a > s) out.push([s, a]); s = Math.max(s, b); }
      if (s < c.sMax) out.push([s, c.sMax]);
      return out;
    };
    const inHole = (i: number, s: number) => holes[i].some(([a, b]) => s > a + 1e-3 && s < b - 1e-3);
    // ---- deck strips, curbs, walls
    const deckB = new GB(), sideB = new GB(), glowB = new GB(), abyssB = new GB();
    for (let i = 0; i < 3; i++) {
      const lane = i - 1;
      for (const [a, b] of kept(i)) {
        ribbon(deckB, c, a, b, lane - 0.5, lane + 0.5, 0);
        if (a > c.sMin + 0.01) cap(sideB, c, a, lane - 0.5, lane + 0.5, 0, -drop, -1);
        if (b < c.sMax - 0.01) cap(sideB, c, b, lane - 0.5, lane + 0.5, 0, -drop, 1);
      }
      // inner hole walls: where this lane is solid and the neighbour is a hole, show this strip's flank
      for (const nb of [i - 1, i + 1]) {
        if (nb < 0 || nb > 2) continue;
        for (const [a, b] of holes[nb]) {
          if (inHole(i, (a + b) / 2)) continue;
          wall(sideB, c, a, b, lane + (nb > i ? 0.5 : -0.5), 0, -drop, nb > i ? 1 : -1);
        }
      }
      if (c.kind !== 'sky') for (const [a, b] of holes[i]) ribbon(abyssB, c, a, b, lane - 0.5, lane + 0.5, GROUND_Y + 0.05);
    }
    // lane inlays (rune light lines between lanes), only where both neighbouring lanes are solid
    for (const lat of [-0.5, 0.5]) {
      const li = lat < 0 ? 0 : 2;
      for (const [a, b] of kept(1)) for (const [a2, b2] of kept(li)) {
        const s0 = Math.max(a, a2, c.sMin + 2), s1 = Math.min(b, b2);
        if (s1 - s0 > 0.4) ribbon(glowB, c, s0, s1, lat - 0.025, lat + 0.025, 0.012);
      }
    }
    // curbs on both edges (broken where the edge lane is a hole)
    for (const side of [-1, 1]) {
      const i = side < 0 ? 0 : 2;
      const inner = side * EDGE, outer = side * (EDGE + CURB_W);
      for (const [a, b] of kept(i)) {
        ribbon(sideB, c, a, b, Math.min(inner, outer), Math.max(inner, outer), CURB_H, 1);
        wall(sideB, c, a, b, outer, CURB_H, -drop, side);
        wall(sideB, c, a, b, inner, CURB_H, 0, -side);
        ribbon(glowB, c, a, b, side * (EDGE + CURB_W * 0.45) - 0.012, side * (EDGE + CURB_W * 0.45) + 0.012, CURB_H + 0.005);
        if (a > c.sMin + 0.01) cap(sideB, c, a, Math.min(inner, outer), Math.max(inner, outer), CURB_H, -drop, -1);
        if (b < c.sMax - 0.01) cap(sideB, c, b, Math.min(inner, outer), Math.max(inner, outer), CURB_H, -drop, 1);
      }
    }
    cap(sideB, c, c.sMin, -EDGE - CURB_W, EDGE + CURB_W, CURB_H, -drop, -1);
    cap(sideB, c, c.sMax, -EDGE - CURB_W, EDGE + CURB_W, CURB_H, -drop, 1);
    bins.deck.push(deckB.geo()); bins.side.push(sideB.geo()); bins.glow.push(glowB.geo()); bins.abyss.push(abyssB.geo());

    // ---- obstacle rows
    const mm = new THREE.Matrix4();
    for (const r of c.rows) {
      if (r.kind === 'corner') { this.cornerPieces(r, bins, glowMat, trimMat); continue; }
      r.lanes.forEach((cell, i) => {
        const lane = i - 1;
        if (r.topple && r.topple.lane === lane) return;
        basisAt(c, r.s, lane, 0, mm);
        if (cell === 'low') for (const p of lowGeo(c.kind, r.id + i)) add(p.mat, p.g, mm);
        else if (cell === 'high') for (const p of highGeo(c.kind)) add(p.mat, p.g, mm);
        else if (cell === 'block') for (const p of blockGeo(c.kind, r.id + i)) add(p.mat, p.g, mm);
        else if (cell === 'gap' && c.kind === 'jungle' && !this.low) {
          // broken bridge planks sticking out of the hole edges
          for (const e of [-1, 1]) for (let k = 0; k < 3; k++) {
            basisAt(c, r.s + e * (HOLE - 0.1), lane + (k - 1) * 0.3, -0.06, mm);
            add('low', T(new THREE.BoxGeometry(0.22, 0.09, 0.7 + (k % 2) * 0.3), 0, 0, -e * 0.15, e * 0.25 * (k - 1), 0, 0), mm);
          }
        }
      });
      if (r.topple) this.addTopple(r, lowMat, blockMat, highMat, trimMat);
    }
    for (const r of crumbleRows) this.addCrumble(r, deckMat, sideMat);

    // ---- start: relic altar and the Warden's gate; finish: the exit arch
    this.startPieces(bins, glowMat);
    this.finishPieces(bins);
    // relic gems on the altar (taken at the start)
    const gem = new THREE.OctahedronGeometry(0.28, 0); this.geos.push(gem);
    const gemMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFD36A').multiplyScalar(2.6), toneMapped: false });
    this.mats.push(gemMat);
    this.relics = new THREE.InstancedMesh(gem, gemMat, 16);
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      rrPathPos(c, ALTAR_S, 0, PP);
      this.relics.setMatrixAt(k, new THREE.Matrix4().compose(new THREE.Vector3(PP.x + Math.cos(a) * 2.8, 1.25, PP.z + Math.sin(a) * 2.8), new THREE.Quaternion(), new THREE.Vector3(1, 1.4, 1)));
    }
    this.relics.frustumCulled = false;
    this.group.add(this.relics);
    const portalGeo = new THREE.TorusGeometry(4.3, 0.22, 10, 48); this.geos.push(portalGeo);
    const portalMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(L.accent).multiplyScalar(2.4), toneMapped: false });
    this.mats.push(portalMat);
    this.portal = new THREE.Mesh(portalGeo, portalMat);
    this.portal.applyMatrix4(basisAt(c, c.finish, 0, 4.1));
    this.group.add(this.portal);

    // ---- zones: sand chutes, slick ice, wind
    for (const z of c.sand) {
      const b = new GB(); ribbon(b, c, z.s0, z.s1, -EDGE, EDGE, 0.02, 1);
      if (!this.sandMat) {
        this.sandMat = new THREE.ShaderMaterial({
          transparent: true, depthWrite: false, uniforms: { uTime: { value: 0 } },
          vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
          fragmentShader: 'uniform float uTime; varying vec2 vUv; void main(){ float s = sin(vUv.y * 9.0 - uTime * 6.0 + sin(vUv.x * 7.0) * 1.2) * 0.5 + 0.5; float e = smoothstep(1.5, 1.2, abs(vUv.x)); vec3 c = mix(vec3(0.86,0.6,0.32), vec3(1.0,0.86,0.58), s); gl_FragColor = vec4(c, (0.55 + 0.3 * s) * e); }',
        });
        this.mats.push(this.sandMat);
      }
      const g = b.geo(); this.geos.push(g);
      const m = new THREE.Mesh(g, this.sandMat); m.renderOrder = 3; this.group.add(m);
      // chevrons pointing downhill
      for (let s = z.s0 + 2; s < z.s1 - 1; s += 4) for (const lane of [-1, 0, 1]) add('glow', T(new THREE.ConeGeometry(0.3, 0.5, 3), 0, 0.03, 0, Math.PI / 2, 0, 0, 1, 1, 0.15), basisAt(c, s, lane, 0.03, mm));
    }
    if (c.slick.length) {
      const slickMat = new THREE.MeshStandardMaterial({ color: '#e8fbff', transparent: true, opacity: 0.42, roughness: 0.02, metalness: 0.4, envMapIntensity: 2.2, depthWrite: false });
      this.mats.push(slickMat);
      for (const z of c.slick) { const b = new GB(); ribbon(b, c, z.s0, z.s1, -EDGE, EDGE, 0.025, 1); const g = b.geo(); this.geos.push(g); const m = new THREE.Mesh(g, slickMat); m.renderOrder = 3; this.group.add(m); }
    }
    for (const gz of c.gusts) {
      const mat = new THREE.MeshBasicMaterial({ color: '#f4f8ff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      this.mats.push(mat);
      const geo = new THREE.PlaneGeometry(3.2, 0.06); this.geos.push(geo);
      const streaks: THREE.Mesh[] = [], phase: number[] = [];
      for (let k = 0; k < (this.low ? 6 : 12); k++) { const m = new THREE.Mesh(geo, mat); m.renderOrder = 6; streaks.push(m); phase.push(k * 0.618 % 1); this.group.add(m); }
      // wind pennants on the curbs
      for (let s = gz.s0; s <= gz.s1; s += 5) for (const side of [-1, 1]) add('trim', T(new THREE.CylinderGeometry(0.05, 0.05, 1.2, 5), 0, 0.8, 0), basisAt(c, s, side * (EDGE + CURB_W * 0.5), CURB_H, mm));
      this.gusts.push({ g: gz, streaks, mat, phase });
    }

    // ---- merge static bins
    const matOf: Record<keyof Bins, THREE.Material> = { deck: deckMat, side: sideMat, low: lowMat, high: highMat, block: blockMat, trim: trimMat, glow: glowMat, abyss: abyssMat };
    for (const k of Object.keys(bins) as (keyof Bins)[]) {
      if (!bins[k].length) continue;
      const parts = bins[k].map((g) => nonIndexed(g));
      const merged = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      if (!merged) continue;
      this.geos.push(merged);
      const mesh = new THREE.Mesh(merged, matOf[k]);
      mesh.renderOrder = k === 'abyss' ? -1 : 0;
      this.group.add(mesh);
    }

    // ---- coins (instanced, spinning, hidden when taken)
    let nCoins = 0; for (const cr of c.coins) nCoins += cr.n;
    this.coinS = new Float32Array(nCoins); this.coinLane = new Int8Array(nCoins); this.coinTaken = new Uint8Array(nCoins);
    const coinGeo = new THREE.CylinderGeometry(0.26, 0.26, 0.06, 20); coinGeo.rotateX(Math.PI / 2); this.geos.push(coinGeo);
    const coinMat = new THREE.MeshStandardMaterial({ color: '#ffd862', metalness: 0.95, roughness: 0.18, emissive: new THREE.Color('#a86a10'), emissiveIntensity: 0.3, envMapIntensity: 1.6 });
    this.mats.push(coinMat);
    this.coins = new THREE.InstancedMesh(coinGeo, coinMat, Math.max(1, nCoins));
    this.coins.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.coins.frustumCulled = false;
    let k = 0;
    for (const cr of c.coins) for (let j = 0; j < cr.n; j++, k++) { this.coinS[k] = cr.s0 + j * cr.gap; this.coinLane[k] = cr.lane; this.coinM.push(basisAt(c, this.coinS[k], cr.lane, 0.9)); }
    this.group.add(this.coins);

    // ---- pickups
    const orb = new THREE.IcosahedronGeometry(0.34, 1); const ring = new THREE.TorusGeometry(0.55, 0.045, 6, 28); this.geos.push(orb, ring);
    for (const it of c.items) {
      const col = new THREE.Color(ITEM_COL[it.item]);
      const om = new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(2.2), toneMapped: false });
      const rm = new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(1.6), toneMapped: false, transparent: true, opacity: 0.85 });
      this.mats.push(om, rm);
      const gr = new THREE.Group();
      gr.add(new THREE.Mesh(orb, om));
      const r1 = new THREE.Mesh(ring, rm); const r2 = new THREE.Mesh(ring, rm); r2.rotation.x = Math.PI / 2; gr.add(r1, r2);
      const p = worldAt(c, it.s, it.lane);
      gr.position.set(p.x, 1.15, p.z);
      this.group.add(gr);
      this.pickups.push({ id: it.id, group: gr, y: 1.15 });
    }

    // ---- ground below the causeway (venue floor) and its low dressing
    this.groundMat = groundMaterial(L); this.mats.push(this.groundMat);
    const sky = c.kind === 'sky';
    const gg = new THREE.PlaneGeometry(groundSize.w * (sky ? 4 : 1) + 14, groundSize.d * (sky ? 4 : 1) + 14, 1, 1); gg.rotateX(-Math.PI / 2); this.geos.push(gg);
    const ground = new THREE.Mesh(gg, this.groundMat);
    ground.position.set(groundSize.cx, sky ? SKY_CLOUDS_Y : GROUND_Y, groundSize.cz);
    ground.renderOrder = -3;
    this.group.add(ground);
    this.dressing(groundSize, drop, lowMat, blockMat, highMat, trimMat);
  }

  /* -------------------------------------------------------------- pieces */
  private cornerPieces(r: RrRow, bins: Bins, _glow: THREE.Material, _trim: THREE.Material) {
    const c = this.course, mm = new THREE.Matrix4();
    // turn chevrons on every lane before the corner
    for (const ds of [-7, -4.5]) for (const lane of [-1, 0, 1]) {
      const g = T(new THREE.ConeGeometry(0.42, 0.9, 3), 0, 0, 0, Math.PI / 2, 0, 0, 1, 1, 0.12);
      g.rotateY(r.turn === 1 ? -Math.PI / 2 : Math.PI / 2);
      g.applyMatrix4(basisAt(c, r.s + ds, lane, 0.02, mm));
      bins.glow.push(nonIndexed(g));
    }
    // a carved bumper wall on the outside of the bend (what you hit without a turn)
    const outer = -(r.turn ?? 1) * (EDGE + CURB_W);
    for (let s = r.s + 0.6; s < r.s + 9; s += 1.4) {
      basisAt(c, s, outer, CURB_H, mm);
      const g = T(new RoundedBoxGeometry(0.42, 0.85, 1.5, 2, 0.08), 0, 0.42, 0); g.applyMatrix4(mm); bins.side.push(nonIndexed(g));
      const gl = T(new THREE.BoxGeometry(0.05, 0.06, 1.3), (r.turn ?? 1) * 0.2, 0.62, 0); gl.applyMatrix4(mm); bins.glow.push(nonIndexed(gl));
    }
    if (r.plank) {
      // the shortcut plank: across the void inside the bend
      const inner = (r.turn ?? 1) * (EDGE + 0.25);
      const a = worldAt(c, r.s - 0.6, inner, new THREE.Vector3(), 0.06), b = worldAt(c, r.s + 9.42 + 0.6, inner, new THREE.Vector3(), 0.06);
      const geo = new THREE.BoxGeometry(1.0, 0.16, a.distanceTo(b)); this.geos.push(geo);
      const mat = new THREE.MeshStandardMaterial({ color: c.kind === 'sky' ? '#d8c8a8' : '#8a6a42', roughness: 0.8 });
      this.mats.push(mat);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(a).add(b).multiplyScalar(0.5);
      mesh.lookAt(b);
      this.group.add(mesh);
      this.planks.push({ row: r, mesh, mat, holds: r.plank.holds, broken: false, brokeAt: 0 });
    }
  }

  private addTopple(r: RrRow, lowMat: THREE.Material, blockMat: THREE.Material, highMat: THREE.Material, trimMat: THREE.Material) {
    const c = this.course, t = r.topple!;
    const group = new THREE.Group();
    const pivot = new THREE.Object3D();
    const rubble = new THREE.Group();
    const ice = r.kind === 'icicle';
    const side = t.lane === 0 ? (r.id % 2 ? 1 : -1) : t.lane;
    if (!ice) {
      // a fluted sandstone column on a plinth beside the lane it will fall into
      const base = worldAt(c, r.s, side * (EDGE + CURB_W + 0.9), new THREE.Vector3(), CURB_H);
      group.position.copy(base);
      const plinth = new THREE.Mesh(new RoundedBoxGeometry(1.4, 0.5, 1.4, 2, 0.06), blockMat); plinth.position.y = 0.25; group.add(plinth);
      pivot.position.y = 0.5;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.55, 3.8, 14), blockMat); col.position.y = 1.9; pivot.add(col);
      const capM = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.32, 1.25), trimMat); capM.position.y = 3.95; pivot.add(capM);
      for (let k = 0; k < 3; k++) { const band = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.04, 5, 18), trimMat); band.rotation.x = Math.PI / 2; band.position.y = 0.9 + k * 1.2; pivot.add(band); }
      group.add(pivot);
      rrPathPos(c, r.s, 0, PP);
      group.rotation.y = Math.atan2(PP.dx, PP.dz);
      for (let k = 0; k < 4; k++) { const m = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55 + (k % 2) * 0.2, 0), blockMat); m.position.set((k % 2 ? 0.5 : -0.45), 0.45 + (k > 1 ? 0.55 : 0), (k - 1.5) * 0.35); m.rotation.set(k, k * 2, 0); rubble.add(m); }
    } else {
      // an ice shard cluster hanging from a floating chunk of cavern ice above the lane
      const top = worldAt(c, r.s, t.lane, new THREE.Vector3(), 0);
      group.position.copy(top);
      const chunk = new THREE.Mesh(new THREE.IcosahedronGeometry(1.3, 0), lowMat); chunk.scale.set(1.3, 0.55, 1.1); chunk.position.y = 8.6; group.add(chunk);
      pivot.position.y = 7.9;
      for (let k = 0; k < 3; k++) { const cone = new THREE.Mesh(new THREE.ConeGeometry(0.28 - k * 0.05, 1.8 - k * 0.35, 6), highMat); cone.rotation.x = Math.PI; cone.position.set((k - 1) * 0.45, -0.8 + k * 0.15, (k % 2) * 0.2); pivot.add(cone); }
      group.add(pivot);
      for (let k = 0; k < 6; k++) { const m = new THREE.Mesh(new THREE.TetrahedronGeometry(0.3 + (k % 3) * 0.08, 0), lowMat); m.position.set((k % 3 - 1) * 0.55, 0.22, (Math.floor(k / 3) - 0.5) * 0.5); m.rotation.set(k, k * 1.7, k * 0.3); rubble.add(m); }
    }
    for (const o of [...group.children, ...pivot.children, ...rubble.children]) if (o instanceof THREE.Mesh) this.geos.push(o.geometry);
    rubble.visible = false;
    rubble.applyMatrix4(basisAt(c, r.s, t.lane, 0));
    this.group.add(group, rubble);
    this.topples.push({ row: r, group, pivot, rubble, side, kind: ice ? 'icicle' : 'pillar', landed: false });
  }

  private addCrumble(r: RrRow, deckMat: THREE.Material, sideMat: THREE.Material) {
    const c = this.course;
    const geo = new THREE.BoxGeometry(LW * 0.98, 0.5, HOLE * 2 - 0.05); geo.translate(0, -0.25, 0); this.geos.push(geo);
    const mesh = new THREE.Mesh(geo, [sideMat, sideMat, deckMat, sideMat, sideMat, sideMat]);
    const base = basisAt(c, r.s, r.crumble!.lane, 0);
    mesh.applyMatrix4(base);
    // crack lines on top
    const cg = new THREE.PlaneGeometry(LW * 0.9, HOLE * 1.8); cg.rotateX(-Math.PI / 2); this.geos.push(cg);
    const cm = new THREE.MeshBasicMaterial({ color: '#2a1a3a', transparent: true, opacity: 0.55, depthWrite: false, map: crackTex() });
    this.mats.push(cm); if (cm.map) this.texs.push(cm.map);
    const crack = new THREE.Mesh(cg, cm); crack.position.y = 0.015; crack.renderOrder = 4;
    const holder = new THREE.Group(); holder.add(mesh);
    mesh.add(crack); crack.position.set(0, 0.015, 0); crack.matrixAutoUpdate = true;
    this.group.add(holder);
    this.crumbles.push({ row: r, mesh, base: mesh.matrix.clone(), t0: -1 });
  }

  private startPieces(bins: Bins, _glow: THREE.Material) {
    const c = this.course, mm = new THREE.Matrix4();
    // the relic altar: a round dais with a ring of pedestals
    basisAt(c, ALTAR_S, 0, 0, mm);
    bins.trim.push(nonIndexed(T(new THREE.CylinderGeometry(3.7, 3.9, 0.3, 40), 0, 0.15, 0).applyMatrix4(mm)));
    bins.glow.push(nonIndexed(T(new THREE.TorusGeometry(3.45, 0.05, 6, 64), 0, 0.31, 0, Math.PI / 2).applyMatrix4(mm)));
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      bins.block.push(nonIndexed(T(new THREE.CylinderGeometry(0.22, 0.3, 0.9, 8), Math.cos(a) * 2.8, 0.6, Math.sin(a) * 2.8).applyMatrix4(mm)));
    }
    // the Warden's gate: two great carved pylons and a lintel at the start of the causeway
    basisAt(c, c.sMin + 1.5, 0, 0, mm);
    for (const sx of [-1, 1]) {
      bins.block.push(nonIndexed(T(new RoundedBoxGeometry(1.6, 8.5, 2.2, 2, 0.15), sx * 4.9, 4.25, 0).applyMatrix4(mm)));
      bins.glow.push(nonIndexed(T(new THREE.BoxGeometry(0.08, 6.5, 0.08), sx * 4.08, 4.0, -1.12).applyMatrix4(mm)));
    }
    bins.block.push(nonIndexed(T(new RoundedBoxGeometry(11.6, 1.4, 2.4, 2, 0.15), 0, 9.0, 0).applyMatrix4(mm)));
    bins.trim.push(nonIndexed(T(new THREE.BoxGeometry(11.8, 0.2, 2.5), 0, 8.2, 0).applyMatrix4(mm)));
    // doors (open when the Warden is released)
    const doorGeo = new RoundedBoxGeometry(4.0, 7.6, 0.45, 2, 0.08); this.geos.push(doorGeo);
    const doorMat = new THREE.MeshStandardMaterial({ color: '#3a3430', roughness: 0.7, metalness: 0.3, emissive: new THREE.Color(this.look.accent), emissiveIntensity: 0.08 });
    this.mats.push(doorMat);
    for (const sx of [-1, 1]) {
      const hinge = new THREE.Object3D();
      hinge.applyMatrix4(basisAt(c, c.sMin + 1.5, sx * (4.1 / LW), 0));
      const d = new THREE.Mesh(doorGeo, doorMat); d.position.set(-sx * 2.0, 3.8, 0); hinge.add(d);
      this.group.add(hinge);
      this.gateDoors.push(hinge);
    }
  }

  private finishPieces(bins: Bins) {
    const c = this.course, mm = new THREE.Matrix4();
    basisAt(c, c.finish, 0, 0, mm);
    for (const sx of [-1, 1]) {
      bins.block.push(nonIndexed(T(new THREE.CylinderGeometry(0.55, 0.85, 8.2, 6), sx * 5.0, 4.1, 0).applyMatrix4(mm)));
      bins.trim.push(nonIndexed(T(new THREE.OctahedronGeometry(0.8, 0), sx * 5.0, 8.9, 0, 0, 0, 0, 1, 1.4, 1).applyMatrix4(mm)));
      bins.glow.push(nonIndexed(T(new THREE.BoxGeometry(0.08, 6.8, 0.08), sx * 4.45, 3.8, 0).applyMatrix4(mm)));
    }
    // finish line on the deck
    bins.glow.push(nonIndexed(T(new THREE.BoxGeometry(EDGE * 2 * LW, 0.02, 0.3), 0, 0.02, 0).applyMatrix4(mm)));
  }

  /** low venue dressing on the floor around the causeway (never above deck height: the stands keep a clear view) */
  private dressing(gs: { w: number; d: number; cx: number; cz: number }, drop: number, lowMat: THREE.Material, blockMat: THREE.Material, highMat: THREE.Material, trimMat: THREE.Material) {
    const c = this.course;
    const kind = c.kind;
    let seed = 1234 + c.stage * 77;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const n = this.low ? 40 : 110;
    const geo = kind === 'jungle' ? new THREE.DodecahedronGeometry(0.9, 0) : kind === 'desert' ? new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2) : kind === 'ice' ? new THREE.OctahedronGeometry(0.8, 0) : new THREE.IcosahedronGeometry(1.4, 0);
    this.geos.push(geo);
    const mat = kind === 'jungle' ? blockMat : kind === 'desert' ? lowMat : kind === 'ice' ? highMat : blockMat;
    const im = new THREE.InstancedMesh(geo, mat, n);
    // sample the centre line for clearance checks
    const pts: THREE.Vector3[] = [];
    for (let s = c.sMin; s <= c.sMax; s += 3) pts.push(worldAt(c, s, 0));
    let k = 0, guard = 0;
    while (k < n && guard++ < n * 20) {
      const x = gs.cx + (rnd() - 0.5) * gs.w * 0.96, z = gs.cz + (rnd() - 0.5) * gs.d * 0.96;
      if (pts.some((p) => Math.hypot(p.x - x, p.z - z) < 7)) continue;
      const s = kind === 'sky' ? 1 + rnd() * 2.5 : 0.6 + rnd() * 1.4;
      const y = kind === 'sky' ? SKY_CLOUDS_Y + 3 + rnd() * 7 : GROUND_Y + (kind === 'desert' ? 0 : s * 0.3);
      const flat = kind === 'desert' || kind === 'sky';
      im.setMatrixAt(k++, new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(flat ? 0 : rnd(), rnd() * 6, flat ? 0 : rnd() * 0.4)), new THREE.Vector3(s * (kind === 'desert' ? 3 : 1), s * (kind === 'desert' ? 0.5 : kind === 'ice' ? 1.6 : 1), s * (kind === 'desert' ? 2 : 1))));
    }
    im.count = k;
    this.group.add(im);
    if (kind === 'sky' || kind === 'ice') {
      // glowing crystals under floating walkways / in the cavern floor
      const cg = new THREE.OctahedronGeometry(0.35, 0); this.geos.push(cg);
      const cm = new THREE.MeshBasicMaterial({ color: new THREE.Color(this.look.inlay).multiplyScalar(1.8), toneMapped: false });
      this.mats.push(cm);
      const ci = new THREE.InstancedMesh(cg, cm, 60);
      let q = 0;
      for (let s = c.sMin + 4; s < c.sMax && q < 60; s += 8) for (const side of [-1, 1]) {
        if (q >= 60) break;
        const p = worldAt(c, s, side * (kind === 'sky' ? 1.95 : 2.5));
        ci.setMatrixAt(q++, new THREE.Matrix4().compose(new THREE.Vector3(p.x, kind === 'sky' ? -1.3 : GROUND_Y + 0.45, p.z), new THREE.Quaternion(), new THREE.Vector3(1, 2.2, 1)));
      }
      ci.count = q;
      this.group.add(ci);
    }
    void trimMat;
  }

  /* -------------------------------------------------------------- live update */
  resetCoins() { this.coinTaken.fill(0); }
  /** a runner moved from prevS to s in lane (magnet: any lane) */
  collect(prevS: number, s: number, lane: number, magnet: boolean) {
    if (s <= prevS || s - prevS > 10) return;
    const S = this.coinS;
    for (let k = 0; k < S.length; k++) {
      if (this.coinTaken[k] || S[k] > s || S[k] <= prevS - (magnet ? 3 : 0)) continue;
      if (magnet || Math.abs(this.coinLane[k] - lane) < 0.55) { this.coinTaken[k] = 1; this.bursts.push({ ...this.coinPos(k), kind: 'coin' }); }
    }
  }
  private coinPos(k: number) { const p = worldAt(this.course, this.coinS[k], this.coinLane[k]); return { x: p.x, y: 0.9, z: p.z }; }

  update(t: number, wall: number, goT: number | null, obs: ObstacleModel, wardenOut: boolean) {
    this.groundMat.uniforms.uTime.value = wall;
    if (this.sandMat) this.sandMat.uniforms.uTime.value = wall;
    // coins spin
    const spin = new THREE.Matrix4().makeRotationY(wall * 3);
    const z = new THREE.Matrix4().makeScale(0, 0, 0), tmp = new THREE.Matrix4();
    for (let k = 0; k < this.coinM.length; k++) this.coins.setMatrixAt(k, this.coinTaken[k] ? z : tmp.multiplyMatrices(this.coinM[k], spin));
    this.coins.instanceMatrix.needsUpdate = true;
    // pickups bob, hide when taken
    for (const p of this.pickups) {
      p.group.visible = !obs.taken.has(p.id);
      p.group.position.y = p.y + Math.sin(wall * 2.4 + p.id) * 0.12;
      p.group.rotation.y = wall * 1.6 + p.id;
    }
    // altar relics vanish at the go, the gate opens when the Warden is released
    this.relics.visible = goT === null || t < goT + 0.2;
    if (this.relics.visible) this.relics.rotation.y = 0;
    const open = wardenOut ? 1 : 0;
    this.gateDoors.forEach((h, i) => { const target = (i === 0 ? -1 : 1) * open * 1.7; h.rotation.y += (target - h.rotation.y) * 0.06; });
    this.portal.rotation.z = wall * 0.4;
    // toppling pillars and falling icicles
    for (const tp of this.topples) {
      const at = obs.topple.get(tp.row.id);
      if (at === undefined || t < at - (tp.kind === 'pillar' ? 0.9 : 0.7)) { tp.pivot.rotation.set(0, 0, 0); tp.pivot.position.y = tp.kind === 'pillar' ? 0.5 : 7.9; tp.group.visible = true; tp.rubble.visible = false; tp.landed = false; continue; }
      const dur = tp.kind === 'pillar' ? 0.9 : 0.7;
      const u = Math.min(1, Math.max(0, (t - (at - dur)) / dur));
      if (tp.kind === 'pillar') { tp.pivot.rotation.z = -tp.side * u * u * (Math.PI / 2) * 0.98; tp.group.visible = u < 1; }
      else { tp.pivot.position.y = 7.9 - 7.9 * u * u; tp.pivot.visible = u < 1; }
      if (u >= 1 && !tp.landed) { tp.landed = true; const p = worldAt(this.course, tp.row.s, tp.row.topple!.lane); this.bursts.push({ x: p.x, y: 0.4, z: p.z, kind: tp.kind }); }
      tp.rubble.visible = u >= 1;
    }
    // crumbling tiles fall away
    for (const cr of this.crumbles) {
      const gone = obs.crumbled.has(cr.row.id);
      if (!gone) { cr.t0 = -1; cr.mesh.visible = true; cr.mesh.matrix.copy(cr.base); cr.mesh.matrixAutoUpdate = false; continue; }
      if (cr.t0 < 0) { cr.t0 = wall; const p = worldAt(this.course, cr.row.s, cr.row.crumble!.lane); this.bursts.push({ x: p.x, y: 0, z: p.z, kind: 'crumble' }); }
      const u = wall - cr.t0;
      cr.mesh.matrixAutoUpdate = false;
      cr.mesh.matrix.copy(cr.base).multiply(new THREE.Matrix4().compose(new THREE.Vector3(0, -4 * u * u, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(u * 1.3, 0, u * 0.8)), new THREE.Vector3(1, 1, 1)));
      cr.mesh.visible = u < 3;
    }
    // shortcut planks darken with every crossing, break after the last hold
    for (const pl of this.planks) {
      const used = obs.planks.get(pl.row.id) ?? 0;
      const broken = obs.broken.has(pl.row.id);
      const k = Math.min(1, used / Math.max(1, pl.holds));
      pl.mat.color.set(this.course.kind === 'sky' ? '#d8c8a8' : '#8a6a42').lerp(new THREE.Color('#3a2418'), k * 0.6);
      if (broken && !pl.broken) { pl.broken = true; pl.brokeAt = wall; this.bursts.push({ x: pl.mesh.position.x, y: 0, z: pl.mesh.position.z, kind: 'plank' }); }
      if (!broken) { pl.broken = false; pl.mesh.visible = true; pl.mesh.position.y = -0.02; }
      else { const u = wall - pl.brokeAt; pl.mesh.position.y = -0.02 - 3 * u * u; pl.mesh.visible = u < 2.5; }
    }
    // wind streaks while a gust blows
    for (const g of this.gusts) {
      const on = rrGustOn(g.g, t);
      g.mat.opacity += ((on ? 0.55 : 0.0) - g.mat.opacity) * 0.15;
      g.streaks.forEach((m, i) => {
        const u = (g.phase[i] + wall * 0.9) % 1;
        const s = g.g.s0 + ((i * 0.37) % 1) * (g.g.s1 - g.g.s0);
        const lat = (u * 4 - 2) * g.g.dir;
        rrPathPos(this.course, s, lat, PP);
        m.position.set(PP.x, 0.5 + (i % 4) * 0.45, PP.z);
        m.rotation.set(0, Math.atan2(PP.dx, PP.dz) + Math.PI / 2, 0);
        m.visible = g.mat.opacity > 0.02;
      });
    }
  }

  dispose() {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
    this.coins.dispose(); this.relics.dispose();
  }
}

let CRACK: THREE.CanvasTexture | null = null;
function crackTex() {
  if (CRACK) return CRACK.clone();
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  g.strokeStyle = 'rgba(255,255,255,1)'; g.lineWidth = 2.5;
  let seed = 99;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < 7; k++) { g.beginPath(); let x = 64, y = 64; g.moveTo(x, y); for (let q = 0; q < 5; q++) { x += (rnd() - 0.5) * 50; y += (rnd() - 0.5) * 50; g.lineTo(x, y); } g.stroke(); }
  CRACK = new THREE.CanvasTexture(cv);
  return CRACK.clone();
}
