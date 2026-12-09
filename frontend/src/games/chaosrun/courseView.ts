/**
 * Chaos Run course geometry for one round. Static parts (decks, rails, gantries, gate frames) are batched into a
 * handful of merged meshes; moving parts (swing hammers, spin bars, laser beams, rolling bridges, falling tiles, final
 * rings and sweepers) are animated every frame from the SAME timing functions the server sim uses.
 * World mapping: X = course z minus the course middle, Z = course x (right), Y = up.
 */
import * as THREE from 'three';
import {
  CR_TILE_GONE_SEC, crBridgeRoll, crFinalRadius, crLaserGapX, crLaserOn, crPendulumX, crRotorAngle, crSweeperAngle,
  type CrCourse,
} from '@vortrix/sim';
import { TILE_CRACK } from './frames';
import { BoxBatch } from './batch';
import { HazardView } from './hazards';

export interface Theme {
  id: string; deck: string; side: string; edge: string; edge2: string; rail: string; hazard: string; hazardGlow: string; laser: string;
  tile: string; tileHot: string; voidKind: 0 | 1 | 2 | 3 | 4 | 5; voidA: string; voidB: string; key: number; amb: number; keyColor: string; fillColor: string;
  /** deck surface pattern */
  deckTex: 'panel' | 'ice' | 'stone';
  /** flood basin liquid (waterGlow 1 = self lit: lava, coolant, neon) */
  water: string; waterDeep: string; waterGlow: number;
  /** dry island platforms, conveyor tread + its arrows, wind streaks */
  island: string; belt: string; beltAccent: string; wind: string;
  /** light thrown up from the void */
  bounce: string; bounceI: number;
}
export const THEMES: Record<string, Theme> = {
  'sky-arena': { id: 'sky-arena', deck: '#d5deea', side: '#5d6b82', edge: '#ff3fc8', edge2: '#1f6bff', rail: '#aab6c8', hazard: '#ff5a2a', hazardGlow: '#ff8a3d', laser: '#ff1f7a', tile: '#e4eaf2', tileHot: '#ff7a2a', voidKind: 0, voidA: '#ffffff', voidB: '#3f78cf', key: 2.4, amb: 0.55, keyColor: '#fff6e8', fillColor: '#9fc4ff',
    deckTex: 'panel', water: '#4ab4ff', waterDeep: '#0a3a7a', waterGlow: 0, island: '#8a98ac', belt: '#3a4252', beltAccent: '#ffd23a', wind: '#ffffff', bounce: '#ffffff', bounceI: 0.25 },
  'volcano-gauntlet': { id: 'volcano-gauntlet', deck: '#3a3634', side: '#1c1816', edge: '#ff5a1d', edge2: '#ffb067', rail: '#5a504a', hazard: '#d9d2c8', hazardGlow: '#ff7a2d', laser: '#ffd23a', tile: '#4a4440', tileHot: '#ff5a1d', voidKind: 1, voidA: '#ff5a10', voidB: '#3a0a02', key: 1.8, amb: 0.3, keyColor: '#ffd6b0', fillColor: '#ff6a2a',
    deckTex: 'panel', water: '#ff8a1a', waterDeep: '#7a1000', waterGlow: 1, island: '#2a2422', belt: '#1e1a18', beltAccent: '#ffb067', wind: '#ffd2a8', bounce: '#ff6a2a', bounceI: 1.4 },
  'neon-night': { id: 'neon-night', deck: '#1c1f2c', side: '#0c0d14', edge: '#21e6ff', edge2: '#ff4fd8', rail: '#2a2e40', hazard: '#e6e8f0', hazardGlow: '#ff4fd8', laser: '#ff2a6a', tile: '#262a3c', tileHot: '#ff4fd8', voidKind: 2, voidA: '#21e6ff', voidB: '#ff4fd8', key: 1.5, amb: 0.32, keyColor: '#c8d8ff', fillColor: '#b05cff',
    deckTex: 'panel', water: '#c040ff', waterDeep: '#14062e', waterGlow: 1, island: '#20243a', belt: '#14161f', beltAccent: '#21e6ff', wind: '#9ff4ff', bounce: '#b05cff', bounceI: 0.25 },
  'glacier-fortress': { id: 'glacier-fortress', deck: '#e4f0fa', side: '#5f7f9f', edge: '#5fd8ff', edge2: '#d8f4ff', rail: '#a8c0d6', hazard: '#d6ecfa', hazardGlow: '#3aa8ff', laser: '#2ad0ff', tile: '#d8eaf6', tileHot: '#3a9cff', voidKind: 3, voidA: '#f2f8ff', voidB: '#25507e', key: 2.3, amb: 0.5, keyColor: '#eef6ff', fillColor: '#8fc8ff',
    deckTex: 'ice', water: '#7fdcf0', waterDeep: '#0c3f60', waterGlow: 0, island: '#8ea6be', belt: '#2a3644', beltAccent: '#7fe8ff', wind: '#f0fbff', bounce: '#bfe4ff', bounceI: 0.7 },
  'jungle-temple': { id: 'jungle-temple', deck: '#b8a884', side: '#4e4836', edge: '#3affb0', edge2: '#ffcf6a', rail: '#8a7450', hazard: '#9c8a62', hazardGlow: '#ffa83a', laser: '#4aff9a', tile: '#a89a76', tileHot: '#ff9a3a', voidKind: 4, voidA: '#5f9a3e', voidB: '#0f2a14', key: 2.4, amb: 0.42, keyColor: '#ffdca0', fillColor: '#8ad09a',
    deckTex: 'stone', water: '#3fa88a', waterDeep: '#0e3326', waterGlow: 0, island: '#7a7058', belt: '#3a3226', beltAccent: '#ffcf6a', wind: '#fff0cc', bounce: '#7ad06a', bounceI: 0.4 },
  'orbital-station': { id: 'orbital-station', deck: '#c4cad4', side: '#262c38', edge: '#22d6ff', edge2: '#ff7a2d', rail: '#8a92a2', hazard: '#eef0f4', hazardGlow: '#ff7a2d', laser: '#ff3a5a', tile: '#ccd2dc', tileHot: '#ff7a2d', voidKind: 5, voidA: '#2f7fe8', voidB: '#010208', key: 2.7, amb: 0.3, keyColor: '#ffffff', fillColor: '#5aa8ff',
    deckTex: 'panel', water: '#35ffe0', waterDeep: '#02303a', waterGlow: 1, island: '#4b5262', belt: '#1c2028', beltAccent: '#22d6ff', wind: '#bfe8ff', bounce: '#3a8cff', bounceI: 0.75 },
};
const THEME_LIST = Object.values(THEMES);
export const themeOf = (venue?: string, seed = 0) => THEMES[venue ?? ''] ?? THEME_LIST[seed % THEME_LIST.length];

/** world X offset (course middle) of a course */
export const courseMid = (c: CrCourse) => (c.final ? 0 : (c.segments[0].z0 + c.segments[c.segments.length - 1].z1) / 2);

/* ---------------------------------------------------------------- textures */
function deckTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 256);
  // brushed panel noise
  let seed = 77;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 1600; i++) { g.fillStyle = `rgba(0,0,0,${0.012 + rnd() * 0.02})`; g.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 30, 1); }
  // panel seams and corner studs
  g.strokeStyle = 'rgba(0,0,0,0.28)'; g.lineWidth = 3; g.strokeRect(1.5, 1.5, 253, 253);
  g.strokeStyle = 'rgba(0,0,0,0.12)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(128, 0); g.lineTo(128, 256); g.stroke();
  g.fillStyle = 'rgba(0,0,0,0.25)';
  for (const [x, y] of [[12, 12], [244, 12], [12, 244], [244, 244]]) { g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.fill(); }
  // forward chevron (direction of travel = +u)
  g.fillStyle = 'rgba(0,0,0,0.09)';
  g.beginPath(); g.moveTo(96, 80); g.lineTo(150, 128); g.lineTo(96, 176); g.lineTo(114, 176); g.lineTo(168, 128); g.lineTo(114, 80); g.closePath(); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
function stripeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 32;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 32);
  g.fillStyle = '#16181f';
  for (let x = -32; x < 160; x += 32) { g.beginPath(); g.moveTo(x, 32); g.lineTo(x + 16, 32); g.lineTo(x + 32, 0); g.lineTo(x + 16, 0); g.closePath(); g.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** frozen deck: pale frost with hairline cracks and a few panel seams */
function iceTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 256);
  let seed = 913;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(150,190,225,${0.04 + rnd() * 0.08})`; const r = 2 + rnd() * 9; g.beginPath(); g.arc(rnd() * 256, rnd() * 256, r, 0, Math.PI * 2); g.fill(); }
  g.strokeStyle = 'rgba(60,110,160,0.35)'; g.lineWidth = 1.1;
  for (let k = 0; k < 14; k++) {
    let x = rnd() * 256, y = rnd() * 256;
    g.beginPath(); g.moveTo(x, y);
    for (let s = 0; s < 6; s++) { x += (rnd() - 0.5) * 60; y += (rnd() - 0.5) * 60; g.lineTo(x, y); }
    g.stroke();
  }
  g.strokeStyle = 'rgba(40,80,130,0.3)'; g.lineWidth = 3; g.strokeRect(1.5, 1.5, 253, 253);
  g.fillStyle = 'rgba(255,255,255,0.9)'; for (let i = 0; i < 60; i++) g.fillRect(rnd() * 256, rnd() * 256, 1.5, 1.5);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}
/** temple deck: staggered carved blocks with dark joints and moss creeping in from the seams */
function stoneTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  let seed = 4242;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.fillStyle = '#3a3a30'; g.fillRect(0, 0, 256, 256);
  for (let r = 0; r < 4; r++) for (let k = -1; k < 3; k++) {
    const x = k * 128 + (r % 2 ? 64 : 0), y = r * 64;
    const v = 200 + Math.floor(rnd() * 50);
    g.fillStyle = `rgb(${v},${v - 6},${v - 18})`; g.fillRect(x + 3, y + 3, 122, 58);
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(0,0,0,${0.03 + rnd() * 0.05})`; g.fillRect(x + 3 + rnd() * 118, y + 3 + rnd() * 54, 2 + rnd() * 8, 1 + rnd() * 3); }
  }
  for (let i = 0; i < 70; i++) {
    const x = rnd() * 256, y = Math.round(rnd() * 4) * 64 + (rnd() - 0.5) * 10;
    g.fillStyle = `rgba(${70 + rnd() * 30},${120 + rnd() * 40},${50 + rnd() * 20},${0.35 + rnd() * 0.35})`;
    g.beginPath(); g.ellipse(x, y, 4 + rnd() * 14, 2 + rnd() * 5, 0, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

const SHARED: Partial<Record<Theme['deckTex'], THREE.CanvasTexture>> = {};
let STRIPES: THREE.CanvasTexture | null = null;
function sharedTextures(kind: Theme['deckTex']) {
  const deck = (SHARED[kind] ??= kind === 'ice' ? iceTexture() : kind === 'stone' ? stoneTexture() : deckTexture());
  return { deck, stripes: (STRIPES ??= stripeTexture()) };
}

/* ---------------------------------------------------------------- the void below the course */
export function voidMaterial(th: Theme) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uKind: { value: th.voidKind }, uA: { value: new THREE.Color(th.voidA) }, uB: { value: new THREE.Color(th.voidB) } },
    vertexShader: /* glsl */ `varying vec2 vW; varying float vD; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xz; vD = length(w.xz); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uKind; uniform vec3 uA; uniform vec3 uB; varying vec2 vW; varying float vD;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      float fbm(vec2 p){ float a=0.0, w=0.5; for(int k=0;k<4;k++){ a+=w*n(p); p*=2.03; w*=0.5; } return a; }
      void main(){
        float fade = smoothstep(420.0, 120.0, vD);
        vec3 col; float alpha = 1.0;
        if (uKind < 0.5) {
          float c = fbm(vW * 0.016 + vec2(uTime * 0.01, 0.0)) * 0.85 + fbm(vW * 0.05 - uTime * 0.02) * 0.3;
          col = mix(uB * 0.9, uA, smoothstep(0.5, 0.82, c));
          alpha = 1.0;
        } else if (uKind < 1.5) {
          float c = fbm(vW * 0.06 + vec2(0.0, uTime * 0.05)) ;
          float cracks = smoothstep(0.46, 0.5, fbm(vW * 0.11 - uTime * 0.03)) * smoothstep(0.56, 0.5, fbm(vW * 0.11 - uTime * 0.03));
          col = mix(uB, uA * 1.6, smoothstep(0.3, 0.85, c)) + uA * cracks * 2.0;
          alpha = 1.0;
        } else if (uKind < 2.5) {
          vec2 g = abs(fract(vW / 6.0) - 0.5);
          float line = smoothstep(0.47, 0.5, max(g.x, g.y));
          float pulse = 0.5 + 0.5 * sin(vW.x * 0.05 - uTime * 1.5);
          col = vec3(0.01, 0.01, 0.03) + mix(uA, uB, pulse) * line * 1.4;
          alpha = 1.0;
        } else if (uKind < 3.5) {
          // frozen crevasse field: wind packed snow, blue ice cracks, glints
          float s = fbm(vW * 0.035) * 0.7 + fbm(vW * 0.12 + 3.1) * 0.3;
          float rdg = 1.0 - abs(fbm(vW * 0.022 + 7.0) * 2.0 - 1.0);
          float crev = smoothstep(0.9, 0.97, rdg);
          col = mix(uB * 0.8, uA, smoothstep(0.25, 0.7, s));
          col = mix(col, uB * 0.35, crev);
          col += vec3(1.0) * step(0.997, h(floor(vW * 3.0))) * (0.5 + 0.5 * sin(uTime * 3.0 + vW.x));
          col = pow(col, vec3(0.4545)) * 0.92;
        } else if (uKind < 4.5) {
          // jungle canopy: clumped crowns, darker gaps, warm sun patches
          float a = fbm(vW * 0.09);
          float b = fbm(vW * 0.3 + vec2(uTime * 0.02, 0.0));
          float crowns = smoothstep(0.35, 0.7, a * 0.7 + b * 0.4);
          col = mix(uB * 0.6, uA, crowns);
          col += vec3(0.5, 0.42, 0.15) * smoothstep(0.68, 0.85, fbm(vW * 0.02 + 11.0)) * 0.35;
          col = pow(col, vec3(0.4545)) * 0.8;
        } else {
          // orbit: star field and a blue planet with clouds and an atmosphere rim
          vec2 cp = vW - vec2(70.0, 140.0);
          float d = length(cp) / 190.0;
          float sh = h(floor(vW * 0.7));
          col = uB + vec3(step(0.9965, sh) * (0.6 + 0.4 * sin(uTime * 2.0 + sh * 40.0)));
          if (d < 1.0) {
            float z = sqrt(max(0.0, 1.0 - d * d));
            vec2 sp = cp / 190.0 / (0.35 + 0.65 * z);
            float land = smoothstep(0.52, 0.58, fbm(sp * 5.0 + 2.0));
            float cloud = smoothstep(0.5, 0.75, fbm(sp * 7.0 + vec2(uTime * 0.01, 0.0)));
            vec3 pl = mix(uA * 0.55, vec3(0.16, 0.32, 0.12), land);
            pl = mix(pl, vec3(0.95), cloud * 0.8);
            float lit = clamp(dot(normalize(cp + 1e-3), normalize(vec2(-0.7, -0.6))) * 0.8 + 0.45, 0.0, 1.0);
            col = pl * (0.12 + 0.88 * lit) * (0.55 + 0.45 * z);
          }
          col += uA * 1.2 * exp(-abs(d - 1.0) * 28.0);
          fade = 1.0;
        }
        gl_FragColor = vec4(col * mix(0.35, 1.0, fade), alpha);
      }`,
    toneMapped: false,
  });
}

/* ---------------------------------------------------------------- course view */
interface PendView { pivot: THREE.Object3D; amp: number; omega: number; phase: number; H: number; p: Parameters<typeof crPendulumX>[0] }
interface RotorView { arm: THREE.Object3D; r: Parameters<typeof crRotorAngle>[0] }
interface BridgeView { obj: THREE.Object3D; b: Parameters<typeof crBridgeRoll>[0] }
interface RingView { mesh: THREE.Mesh; edge: THREE.Mesh; mat: THREE.MeshStandardMaterial; at: number }

export class CourseView {
  readonly group = new THREE.Group();
  readonly mid: number;
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private texs: THREE.Texture[] = [];
  private pends: PendView[] = [];
  private rotors: RotorView[] = [];
  private bridges: BridgeView[] = [];
  private beams: THREE.InstancedMesh | null = null;
  private halo: THREE.InstancedMesh | null = null;
  private beamSlots = 0;
  private tiles: THREE.InstancedMesh | null = null;
  private tileList: { key: number; x: number; z: number }[] = [];
  private rings: RingView[] = [];
  private sweepers: THREE.Object3D[] = [];
  private finishBar: THREE.Mesh | null = null;
  private laserMat: THREE.MeshBasicMaterial | null = null;
  private tmp = new THREE.Matrix4(); private q = new THREE.Quaternion(); private v = new THREE.Vector3(); private s = new THREE.Vector3(); private col = new THREE.Color();
  private tileBase = new THREE.Color(); private tileHot = new THREE.Color();
  readonly length: number;
  haz: HazardView | null = null;

  constructor(readonly course: CrCourse, readonly theme: Theme, lowEnd: boolean) {
    const c = course, th = theme;
    this.mid = courseMid(c);
    this.length = c.length;
    const X = (z: number) => z - this.mid;
    // textures are shared by every round of a match (built once, see sharedTextures)
    const { deck: deckTex, stripes } = sharedTextures(th.deckTex);
    this.texs.push(deckTex, stripes);
    const deckMat = new THREE.MeshStandardMaterial({ color: th.deck, map: deckTex, roughness: 0.42, metalness: 0.35, envMapIntensity: 0.7 });
    const sideMat = new THREE.MeshStandardMaterial({ color: th.side, roughness: 0.6, metalness: 0.5, envMapIntensity: 0.5 });
    const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(th.edge).multiplyScalar(1.6), toneMapped: false });
    const glow2Mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(th.edge2).multiplyScalar(1.5), toneMapped: false });
    const railMat = new THREE.MeshStandardMaterial({ color: th.rail, roughness: 0.3, metalness: 0.85, envMapIntensity: 1 });
    const hazMat = new THREE.MeshStandardMaterial({ color: th.hazard, roughness: 0.35, metalness: 0.6, emissive: th.hazardGlow, emissiveIntensity: 0.25, envMapIntensity: 0.9 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: th.hazardGlow, map: stripes, roughness: 0.5, metalness: 0.2, emissive: th.hazardGlow, emissiveIntensity: 0.35 });
    this.mats.push(deckMat, sideMat, glowMat, glow2Mat, railMat, hazMat, stripeMat);
    const deck = new BoxBatch(), side = new BoxBatch(), glow = new BoxBatch(), glow2 = new BoxBatch(), rail = new BoxBatch(), stripe = new BoxBatch();
    const TH = 0.7; // deck thickness
    const slab = (x0: number, x1: number, hw: number, edge = true) => {
      const len = x1 - x0, cx = (x0 + x1) / 2;
      deck.add(cx, -0.06, 0, len, 0.12, hw * 2);
      side.add(cx, -0.12 - TH / 2, 0, len, TH, hw * 2 - 0.1);
      side.add(cx, -TH - 0.35, 0, len * 0.92, 0.5, hw * 1.2); // keel
      if (edge) { glow.add(cx, -0.08, hw + 0.02, len, 0.07, 0.07); glow.add(cx, -0.08, -hw - 0.02, len, 0.07, 0.07); }
    };
    const rails = (x0: number, x1: number, hw: number) => {
      const len = x1 - x0, cx = (x0 + x1) / 2;
      for (const s of [-1, 1]) {
        rail.add(cx, 0.95, s * (hw - 0.05), len, 0.08, 0.08);
        glow2.add(cx, 0.55, s * (hw - 0.05), len, 0.04, 0.05);
        for (let x = x0 + 0.5; x <= x1 - 0.3; x += 3) rail.add(x, 0.48, s * (hw - 0.05), 0.08, 0.96, 0.08);
      }
    };
    if (c.final) {
      this.buildFinal(c, th, lowEnd);
    } else {
      for (const s of c.segments) {
        const x0 = X(s.z0), x1 = X(s.z1);
        const si = c.segments.indexOf(s);
        if (s.kind === 'tide' || (s.kind === 'pad' && c.segments[si - 1]?.kind === 'tide' && c.segments[si + 1]?.kind === 'tide')) continue; // HazardView builds basins + islands
        if (s.kind === 'floor' || s.kind === 'bridge') {
          // frame rails along a tile grid (visual only) / nothing for bridges (they are dynamic)
          if (s.kind === 'floor') { glow.add((x0 + x1) / 2, -0.4, s.hw + 0.25, x1 - x0, 0.1, 0.1); glow.add((x0 + x1) / 2, -0.4, -s.hw - 0.25, x1 - x0, 0.1, 0.1); }
          continue;
        }
        slab(x0, x1, s.hw);
        if (s.rail) rails(x0, x1, s.hw);
        // safe pads get a hazard stripe at their lip
        if (s.kind === 'pad' && s.z1 < c.length) stripe.add(x1 - 0.25, 0.005, 0, 0.5, 0.02, s.hw * 2 - 0.2);
      }
      // gates: start + finish arches
      const gate = (x: number, hw: number, main: boolean) => {
        for (const sgn of [-1, 1]) { rail.add(x, 2.6, sgn * (hw + 0.4), 0.5, 5.2, 0.5); glow.add(x, 2.6, sgn * (hw + 0.12), 0.08, 5, 0.08); }
        rail.add(x, 5.35, 0, 0.6, 0.5, hw * 2 + 1.3);
        (main ? glow : glow2).add(x, 5.05, 0, 0.12, 0.12, hw * 2 + 0.5);
      };
      gate(X(0), 6.5, false);
      gate(X(c.length), 6.5, true);
      // finish line strip on the deck + scanning bar on the arch
      glow.add(X(c.length), 0.012, 0, 0.35, 0.02, 12.6);
      const fb = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 13), new THREE.MeshBasicMaterial({ color: new THREE.Color(th.edge).multiplyScalar(2.2), toneMapped: false }));
      this.geos.push(fb.geometry); this.mats.push(fb.material as THREE.Material);
      fb.position.set(X(c.length), 4.2, 0);
      this.finishBar = fb; this.group.add(fb);
      // swing hammers: gantry + pendulum
      for (const p of c.pendulums) {
        const seg = c.segments.find((s) => p.z >= s.z0 && p.z <= s.z1);
        const hw = seg?.hw ?? 5;
        const H = 6.2, pivotY = 1.15 + H;
        const x = X(p.z);
        for (const sgn of [-1, 1]) rail.add(x, pivotY / 2 + 0.2, sgn * (hw + 0.7), 0.35, pivotY + 0.4, 0.35);
        rail.add(x, pivotY + 0.35, 0, 0.45, 0.4, hw * 2 + 1.8);
        glow2.add(x, pivotY + 0.12, 0, 0.5, 0.05, hw * 2 + 1.2);
        const pivot = new THREE.Object3D(); pivot.position.set(x, pivotY, 0);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.16, H, 0.16), railMat); arm.position.y = -H / 2; pivot.add(arm);
        const hx = p.hx;
        const prof = [[0, -hx], [0.36, -hx], [0.5, -hx + 0.07], [0.56, -hx + 0.2], [0.5, -hx + 0.3], [0.58, -hx + 0.42], [0.6, 0], [0.58, hx - 0.42], [0.5, hx - 0.3], [0.56, hx - 0.2], [0.5, hx - 0.07], [0.36, hx], [0, hx]].map(([r, y]) => new THREE.Vector2(r, y));
        const headG = new THREE.LatheGeometry(prof, 24); headG.rotateX(Math.PI / 2);
        const head = new THREE.Mesh(headG, hazMat); head.position.y = -H; pivot.add(head);
        const capG = new THREE.CylinderGeometry(0.585, 0.585, 0.16, 24, 1, true); capG.rotateX(Math.PI / 2);
        for (const sgn of [-1, 1]) { const cap = new THREE.Mesh(capG, stripeMat); cap.position.set(0, -H, sgn * (hx - 0.62)); pivot.add(cap); }
        const faceG = new THREE.CylinderGeometry(0.34, 0.34, 0.05, 20); faceG.rotateX(Math.PI / 2);
        for (const sgn of [-1, 1]) { const f = new THREE.Mesh(faceG, glowMat); f.position.set(0, -H, sgn * (hx + 0.005)); pivot.add(f); }
        const collarG = new THREE.CylinderGeometry(0.2, 0.26, 0.5, 12);
        const collar = new THREE.Mesh(collarG, railMat); collar.position.y = -H + 0.68; pivot.add(collar);
        this.geos.push(arm.geometry, headG, capG, faceG, collarG);
        this.group.add(pivot);
        this.pends.push({ pivot, amp: p.amp, omega: p.omega, phase: p.phase, H, p });
      }
      // spin hammers: hub + low bar with a striking head
      for (const ro of c.rotors) {
        const x = X(ro.z), z = ro.x;
        const hubG = new THREE.CylinderGeometry(0.3, 0.42, 0.75, 20);
        const hub = new THREE.Mesh(hubG, railMat); hub.position.set(x, 0.375, z);
        const capG = new THREE.CylinderGeometry(0.32, 0.32, 0.06, 20);
        const cap = new THREE.Mesh(capG, glowMat); cap.position.set(x, 0.78, z);
        this.geos.push(capG); this.group.add(cap);
        const arm = new THREE.Object3D(); arm.position.set(x, 0.36, z);
        const barG = new THREE.BoxGeometry(ro.r, 0.2, 0.22); barG.translate(ro.r / 2, 0, 0);
        const bar = new THREE.Mesh(barG, stripeMat); arm.add(bar);
        const tipG = new THREE.BoxGeometry(0.5, 0.42, 0.5);
        const tip = new THREE.Mesh(tipG, hazMat); tip.position.set(ro.r - 0.1, 0.05, 0); arm.add(tip);
        const ringG = new THREE.TorusGeometry(ro.r, 0.03, 6, 64); ringG.rotateX(Math.PI / 2);
        const ring = new THREE.Mesh(ringG, glow2Mat); ring.position.set(x, 0.02, z);
        this.geos.push(hubG, barG, tipG, ringG);
        this.group.add(hub, arm, ring);
        this.rotors.push({ arm, r: ro });
      }
      // laser gates: posts + lintel (static), beams (instanced)
      if (c.lasers.length) {
        for (const l of c.lasers) {
          const seg = c.segments.find((s) => l.z >= s.z0 && l.z <= s.z1);
          const hw = seg?.hw ?? 4.5;
          const x = X(l.z);
          for (const sgn of [-1, 1]) { rail.add(x, 1.15, sgn * (hw + 0.15), 0.3, 2.3, 0.3); glow.add(x, 1.15, sgn * (hw - 0.02), 0.06, 2.1, 0.06); }
          if (l.mode !== 'low') rail.add(x, 2.4, 0, 0.3, 0.25, hw * 2 + 0.6);
        }
        this.laserMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(th.laser).multiplyScalar(1.7), toneMapped: false, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
        this.mats.push(this.laserMat);
        const bg = new THREE.BoxGeometry(1, 1, 1); this.geos.push(bg);
        this.beamSlots = c.lasers.length * 6;
        this.beams = new THREE.InstancedMesh(bg, this.laserMat, this.beamSlots);
        this.beams.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.beams.frustumCulled = false;
        this.beams.renderOrder = 6;
        this.group.add(this.beams);
        // soft halo around every beam (same matrices, fatter, faint) so lasers read from the far cameras
        const haloMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(th.laser), toneMapped: false, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false });
        this.mats.push(haloMat);
        const hg = new THREE.BoxGeometry(1, 1, 1); hg.scale(3.2, 3.2, 1); this.geos.push(hg);
        this.halo = new THREE.InstancedMesh(hg, haloMat, this.beamSlots);
        this.halo.instanceMatrix = this.beams.instanceMatrix;
        this.halo.frustumCulled = false;
        this.halo.renderOrder = 5;
        this.group.add(this.halo);
        for (let k = 0; k < this.beamSlots; k++) this.beams.setMatrixAt(k, ZERO);
      }
      // falling floor tiles
      const nTiles = c.grids.reduce((a, g) => a + g.cols * g.rows, 0);
      if (nTiles) {
        const tg = new RoundedTile(1.9, 0.45);
        this.geos.push(tg.geo);
        const tm = new THREE.MeshStandardMaterial({ color: '#ffffff', map: deckTex, roughness: 0.4, metalness: 0.35, envMapIntensity: 0.7 });
        this.mats.push(tm);
        this.tiles = new THREE.InstancedMesh(tg.geo, tm, nTiles);
        this.tiles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.tiles.frustumCulled = false;
        this.tileBase.set(th.tile); this.tileHot.set(th.tileHot).multiplyScalar(1.4);
        for (const g of c.grids) for (let i = 0; i < g.cols * g.rows; i++) {
          const col = i % g.cols, row = Math.floor(i / g.cols);
          this.tileList.push({ key: g.id * 1000 + i, x: X(g.z0 + (row + 0.5) * g.size), z: g.x0 + (col + 0.5) * g.size });
        }
        this.tileList.forEach((_, k) => this.tiles!.setColorAt(k, this.col.copy(this.tileBase).multiplyScalar(k % 2 ? 1 : 0.9)));
        this.group.add(this.tiles);
      }
      // rolling bridges
      for (const b of c.bridges) {
        const obj = new THREE.Object3D(); obj.position.set(X((b.z0 + b.z1) / 2), 0, 0);
        const len = b.z1 - b.z0;
        const g = new THREE.BoxGeometry(len, 0.35, b.hw * 2); g.translate(0, -0.175, 0);
        const m = new THREE.Mesh(g, deckMat); obj.add(m);
        const eg = new THREE.BoxGeometry(len, 0.08, 0.08);
        for (const sgn of [-1, 1]) { const e = new THREE.Mesh(eg, glowMat); e.position.set(0, -0.06, sgn * (b.hw + 0.02)); obj.add(e); }
        const kg = new THREE.CylinderGeometry(0.22, 0.22, len + 0.6, 12); kg.rotateZ(Math.PI / 2);
        const keel = new THREE.Mesh(kg, railMat); keel.position.y = -0.45; obj.add(keel);
        this.geos.push(g, eg, kg);
        this.group.add(obj);
        this.bridges.push({ obj, b });
        // axle mounts on the pads at both ends
        for (const z of [b.z0, b.z1]) side.add(X(z), -0.5, 0, 0.6, 0.6, 0.9);
      }
    }
    if (!c.final && ((c.belts?.length ?? 0) + (c.fans?.length ?? 0) + (c.tides?.length ?? 0)) > 0) {
      this.haz = new HazardView(c, th, X, { rail, side, glow, glow2, stripe, deck, railMat, hazMat, deckTex, stripes }, lowEnd);
      this.group.add(this.haz.group);
    }
    for (const [b, m] of [[deck, deckMat], [side, sideMat], [glow, glowMat], [glow2, glow2Mat], [rail, railMat], [stripe, stripeMat]] as const) {
      if (b.empty) continue;
      const g = b.build(); this.geos.push(g);
      const mesh = new THREE.Mesh(g, m);
      this.group.add(mesh);
    }
  }

  private buildFinal(c: CrCourse, th: Theme, _low: boolean) {
    const f = c.final!;
    const deckTex = this.texs[0];
    const core = f.rings[f.rings.length - 1].rIn;
    const mk = (rIn: number, rOut: number, color: string) => {
      const pts = [new THREE.Vector2(Math.max(0.001, rIn), -0.9), new THREE.Vector2(rOut, -0.9), new THREE.Vector2(rOut, 0), new THREE.Vector2(Math.max(0.001, rIn), 0), new THREE.Vector2(Math.max(0.001, rIn), -0.9)];
      const g = new THREE.LatheGeometry(pts, 72);
      const mat = new THREE.MeshStandardMaterial({ color, map: deckTex, roughness: 0.4, metalness: 0.4, emissive: th.edge, emissiveIntensity: 0, envMapIntensity: 0.8 });
      const mesh = new THREE.Mesh(g, mat);
      const eg = new THREE.RingGeometry(rOut - 0.1, rOut, 96); eg.rotateX(-Math.PI / 2); eg.translate(0, 0.012, 0);
      const edge = new THREE.Mesh(eg, new THREE.MeshBasicMaterial({ color: new THREE.Color(th.edge).multiplyScalar(1.8), toneMapped: false }));
      mesh.add(edge);
      this.geos.push(g, eg); this.mats.push(mat, edge.material as THREE.Material);
      this.group.add(mesh);
      return { mesh, edge, mat };
    };
    const coreView = mk(0, core, th.deck);
    coreView.mat.color.set(th.deck).lerp(new THREE.Color(th.edge2), 0.12);
    f.rings.forEach((r, k) => {
      const v = mk(r.rIn, r.rOut, k % 2 ? th.deck : new THREE.Color(th.deck).lerp(new THREE.Color(th.side), 0.25).getStyle());
      this.rings.push({ ...v, at: r.at });
    });
    // centre pylon + sweepers
    const hubG = new THREE.CylinderGeometry(0.42, 0.5, 0.14, 24);
    const hubMat = new THREE.MeshStandardMaterial({ color: th.rail, roughness: 0.3, metalness: 0.85, emissive: th.edge2, emissiveIntensity: 0.9 });
    const hub = new THREE.Mesh(hubG, hubMat); hub.position.y = 0.07;
    this.geos.push(hubG); this.mats.push(hubMat);
    this.group.add(hub);
    const stripes = this.texs[1];
    for (let k = 0; k < 2; k++) {
      const pivot = new THREE.Object3D(); pivot.position.y = 0.36;
      const g = new THREE.BoxGeometry(1, 0.3, 0.36); g.translate(0.5, 0, 0);
      const m = new THREE.MeshStandardMaterial({ color: k ? th.edge2 : th.hazardGlow, map: stripes, emissive: k ? th.edge2 : th.hazardGlow, emissiveIntensity: 0.6, roughness: 0.4, metalness: 0.3 });
      const bar = new THREE.Mesh(g, m); pivot.add(bar);
      this.geos.push(g); this.mats.push(m);
      pivot.visible = false;
      this.group.add(pivot);
      this.sweepers.push(pivot);
    }
  }

  /** animate everything to game time t (goT = the round's go time or null before the start) */
  update(t: number, goT: number | null, cracks: Map<number, number>, wall: number) {
    const c = this.course;
    for (const p of this.pends) {
      const x = crPendulumX(p.p, t);
      p.pivot.rotation.x = -Math.asin(Math.max(-1, Math.min(1, x / p.H)));
    }
    for (const r of this.rotors) r.arm.rotation.y = -crRotorAngle(r.r, t);
    for (const b of this.bridges) b.obj.rotation.x = crBridgeRoll(b.b, t);
    this.haz?.update(t, wall);
    if (this.finishBar) this.finishBar.position.y = 2.4 + Math.sin(wall * 1.6) * 1.9;
    // lasers
    if (this.beams) {
      let k = 0;
      const put = (x: number, y: number, z0: number, z1: number, th: number) => {
        if (z1 - z0 < 0.05 || k >= this.beamSlots) return;
        this.tmp.compose(this.v.set(x, y, (z0 + z1) / 2), this.q.identity(), this.s.set(th, th, z1 - z0));
        this.beams!.setMatrixAt(k++, this.tmp);
      };
      for (const l of c.lasers) {
        const seg = c.segments.find((s) => l.z >= s.z0 && l.z <= s.z1);
        const hw = (seg?.hw ?? 4.5) - 0.05;
        const x = l.z - this.mid;
        const flick = 0.075 + Math.sin(wall * 40 + l.id) * 0.015;
        if (l.mode === 'low') { put(x, 0.32, -hw, hw, flick * 1.4); continue; }
        if (!crLaserOn(l, t)) continue;
        const ys = [0.42, 1.0, 1.58];
        if (l.mode === 'gap') {
          const g = crLaserGapX(l, t), half = l.gap / 2 - 0.15;
          for (const y of ys) { put(x, y, -hw, g - half, flick); put(x, y, g + half, hw, flick); }
        } else for (const y of ys) put(x, y, -hw, hw, flick);
      }
      for (; k < this.beamSlots; k++) this.beams.setMatrixAt(k, ZERO);
      this.beams.instanceMatrix.needsUpdate = true;
    }
    // tiles
    if (this.tiles) {
      this.tileList.forEach((tl, k) => {
        const ct = cracks.get(tl.key);
        let y = -0.225, sc = 1, hot = 0, jx = 0, jz = 0;
        if (ct !== undefined && t >= ct) {
          const dt = t - ct;
          if (dt < TILE_CRACK) { hot = dt / TILE_CRACK; const a = 0.035 * hot; jx = Math.sin(wall * 53 + k) * a; jz = Math.cos(wall * 47 + k * 2) * a; }
          else if (dt < TILE_CRACK + CR_TILE_GONE_SEC) {
            const d = dt - TILE_CRACK;
            const back = TILE_CRACK + CR_TILE_GONE_SEC - dt;
            if (back < 0.45) { y = -0.225 - back * 6; sc = 1 - back * 1.2; hot = 0.3; }
            else { y = -0.225 - 10 * d * d; sc = d > 1.4 ? 0 : 1; hot = 1; }
          }
        }
        this.tmp.compose(this.v.set(tl.x + jx, y, tl.z + jz), this.q.identity(), this.s.setScalar(sc));
        this.tiles!.setMatrixAt(k, sc > 0 ? this.tmp : ZERO);
        this.tiles!.setColorAt(k, this.col.copy(this.tileBase).multiplyScalar(k % 2 ? 1 : 0.9).lerp(this.tileHot, hot));
      });
      this.tiles.instanceMatrix.needsUpdate = true;
      if (this.tiles.instanceColor) this.tiles.instanceColor.needsUpdate = true;
    }
    // final rings + sweepers
    if (c.final) {
      const f = c.final;
      for (const r of this.rings) {
        if (goT === null) { r.mesh.position.y = 0; r.mesh.visible = true; r.mat.emissiveIntensity = 0; continue; }
        const dropAt = goT + r.at;
        const d = t - dropAt;
        if (d < -3) { r.mesh.position.y = 0; r.mesh.visible = true; r.mat.emissiveIntensity = 0; }
        else if (d < 0) { r.mesh.position.y = 0; r.mesh.visible = true; r.mat.emissiveIntensity = 0.35 + 0.35 * Math.sin(wall * 14); r.mesh.position.x = Math.sin(wall * 60) * 0.03 * (3 + d); }
        else { r.mesh.position.x = 0; r.mesh.position.y = -0.5 * 18 * d * d; r.mesh.visible = d < 2.2; r.mat.emissiveIntensity = 0.6; }
      }
      for (let k = 0; k < 2; k++) {
        const a = goT === null ? null : crSweeperAngle(f, goT, t, k);
        const sw = this.sweepers[k];
        if (a === null) { sw.visible = false; continue; }
        sw.visible = true;
        sw.rotation.y = -a;
        sw.scale.x = Math.max(1, crFinalRadius(f, goT!, t));
      }
    }
  }

  dispose() {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    void this.texs; // shared textures live for the page (two small canvases)
    this.beams?.dispose(); this.halo?.dispose(); this.tiles?.dispose();
    this.haz?.dispose();
  }
}
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

class RoundedTile {
  geo: THREE.BufferGeometry;
  constructor(size: number, h: number) {
    const g = new THREE.BoxGeometry(size, h, size);
    // world projected uvs so tiles share the deck texture scale
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * size * 0.25, uv.getY(i) * size * 0.25);
    this.geo = g;
  }
}
