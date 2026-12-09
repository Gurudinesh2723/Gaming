/**
 * ProxPlay Fleet Strike 3D stage: a holographic tactical ocean table. Each fleet owns an animated holo ocean
 * grid with a command beacon; salvos fly as missiles on arcs with trails, misses raise splashes and ripples, hits
 * burn, sinkings explode and leave a smoking wreck. Live viewers only see public information (shots, hits, sunk
 * ships); every fleet rises from the water with the final reveal. Replays add an optional "Director view".
 * Everything is rebuilt from the event list at the current time, so seeking and late joins are exact.
 */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { GameEvent } from '@vortrix/sim';
import { Stage, type StageApi } from '../../three/Stage';
import { ScreenToneMapping, SmoothDowngrade, Warmup } from '../../three/warmup';
import { BloomVignette } from '../../three/post';
import { useDeviceProfile } from '../../three/env';
import { useDisposeLater } from '../common/dispose';
import { DeferredEnv, FormerSet } from '../common/env';
import { Particles, dotTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import type { GameSource } from '../common/source';
import { cleanName } from '../common/hudkit';
import { glowTex } from '../../three/materials';
import {
  FSF, FS_FLIGHT, FS_SHIP_LEN, boardAt, fleetColors, fsEvents, fsField, fsOk, getFsDirector, gridLayout, gridSize, hullOf, replayFleets, type BoardState,
} from './frames';
import { StadiumMount, createCrowdBus, matchSeed, type CrowdBus } from './stadiumBridge';

/** the command table stands on the arena floor: everything in the rig is lifted by this much */
const TABLE_Y = 0.9;

const MAX_RIP = 6;

/* ---------------------------------------------------------------- holo ocean */
const oceanVert = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const oceanFrag = /* glsl */ `
uniform float uTime; uniform vec3 uColor; uniform float uSize; uniform float uDim; uniform float uActive; uniform float uTarget;
uniform vec4 uRip[${MAX_RIP}];
varying vec2 vUv;
void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec2 g = uv * uSize;
  float w = sin(g.x * 1.7 + uTime * 1.1) * 0.5 + sin(g.y * 2.3 - uTime * 0.8) * 0.5 + sin((g.x + g.y) * 1.1 + uTime * 1.6) * 0.5;
  float w2 = sin(g.x * 5.3 - uTime * 2.1 + sin(g.y * 3.1)) * sin(g.y * 4.7 + uTime * 1.7);
  vec3 deep = vec3(0.002, 0.012, 0.03), shallow = vec3(0.006, 0.055, 0.095);
  vec3 col = mix(deep, shallow, 0.45 + 0.2 * w) + vec3(0.01, 0.05, 0.065) * smoothstep(0.55, 1.0, w2);
  col += uColor * 0.018;
  vec2 f = abs(fract(g) - 0.5);
  float line = smoothstep(0.455, 0.5, max(f.x, f.y));
  col += uColor * line * (0.09 + 0.12 * uTarget);
  vec2 c = abs(uv - 0.5);
  float edge = max(c.x, c.y);
  col += uColor * smoothstep(0.482, 0.5, edge) * 1.4;
  // sonar: range rings + a rotating sweep with a fading wake (brighter on the grid of the fleet to fire)
  vec2 q = uv - 0.5;
  float rr = length(q);
  float rings = smoothstep(0.012, 0.0, abs(fract(rr * 5.0) - 0.5) * 0.2) * step(rr, 0.5);
  col += uColor * rings * 0.035;
  float ang = atan(q.y, q.x);
  float wake = mod(uTime * 1.3 - ang, 6.2831853) / 6.2831853;
  float sweep = pow(clamp(1.0 - wake, 0.0, 1.0), 9.0) * step(rr, 0.5) * (0.35 + 0.65 * smoothstep(0.0, 0.45, rr));
  col += uColor * sweep * (0.05 + 0.16 * uActive);
  float sw = fract(uTime * 0.22);
  col += uColor * smoothstep(0.05, 0.0, abs(uv.y - sw)) * 0.06 * uActive;
  col += uColor * 0.02 * uTarget * (0.6 + 0.4 * sin(uTime * 6.0));
  for (int i = 0; i < ${MAX_RIP}; i++) {
    vec4 r = uRip[i];
    float age = uTime - r.z;
    if (age < 0.0 || age > 2.2) continue;
    float d = distance(g, r.xy);
    float rad = age * 2.6;
    col += vec3(0.35, 0.65, 0.9) * smoothstep(0.3, 0.0, abs(d - rad)) * (1.0 - age / 2.2) * r.w;
  }
  float lum = dot(col, vec3(0.3, 0.5, 0.2));
  col = mix(col, vec3(lum * 2.2, lum * 0.5, lum * 0.45), uDim);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/* ---------------------------------------------------------------- holo curtain (light rising off the grid edges) */
const CURTAIN_H = 0.9;
function curtainMaterial(c: THREE.Color) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: { uColor: { value: c.clone() }, uTime: { value: 0 }, uK: { value: 0.35 } },
    vertexShader: /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uTime, uK; varying vec2 vUv;
      void main() {
        float fade = pow(max(1.0 - vUv.y, 0.0), 2.2);
        float scan = 0.75 + 0.25 * sin(vUv.y * 60.0 - uTime * 4.0);
        float edge = smoothstep(0.0, 0.04, vUv.x) * smoothstep(1.0, 0.96, vUv.x);
        gl_FragColor = vec4(uColor * fade * scan * edge * uK, 1.0);
      }`,
  });
}
/** fleet spec in order (public): replay / live extra, else the setup event, else the mode default */
function fleetSpecOf(source: GameSource): string[] {
  const g = source.extra?.grid as { fleet?: string[] } | undefined;
  if (Array.isArray(g?.fleet) && g.fleet.length) return g.fleet;
  for (const e of source.eventsUntilNow()) if (e.type === 'setup' && Array.isArray(e.fleet)) return e.fleet as string[];
  return source.participants.length === 2 ? ['titan', 'lancer', 'warden', 'shade', 'skiff'] : ['lancer', 'warden', 'shade', 'skiff'];
}

/* ---------------------------------------------------------------- ships */
/** hull plan shape (top view): long clipper bow, slim waist, squared stern with chamfers */
function hullShape(L: number, Wd: number, bow: number): THREE.Shape {
  const s = new THREE.Shape();
  const st = Wd * 0.18;
  s.moveTo(-L / 2 + st, -Wd / 2 * 0.86);
  s.lineTo(-L * 0.1, -Wd / 2);
  s.lineTo(L / 2 - bow, -Wd / 2);
  s.bezierCurveTo(L / 2 - bow * 0.45, -Wd * 0.48, L / 2 - bow * 0.12, -Wd * 0.2, L / 2, 0);
  s.bezierCurveTo(L / 2 - bow * 0.12, Wd * 0.2, L / 2 - bow * 0.45, Wd * 0.48, L / 2 - bow, Wd / 2);
  s.lineTo(-L * 0.1, Wd / 2);
  s.lineTo(-L / 2 + st, Wd / 2 * 0.86);
  s.lineTo(-L / 2, Wd / 2 * 0.6);
  s.lineTo(-L / 2, -Wd / 2 * 0.6);
  s.closePath();
  return s;
}
function shipGeometry(len: number, cell: number): THREE.BufferGeometry {
  const L = len * cell * 0.94, Wd = cell * 0.5, bow = Math.min(L * 0.34, cell * 1.25);
  const g = new THREE.ExtrudeGeometry(hullShape(L, Wd, bow), { depth: cell * 0.18, bevelEnabled: true, bevelThickness: cell * 0.05, bevelSize: cell * 0.045, bevelSegments: 3, curveSegments: 14 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, -cell * 0.06, 0);
  return g;
}
/** flat deck plate inset on top of the hull */
function deckGeometry(len: number, cell: number): THREE.BufferGeometry {
  const L = len * cell * 0.94 * 0.9, Wd = cell * 0.5 * 0.72, bow = Math.min(L * 0.3, cell * 1.05);
  const g = new THREE.ExtrudeGeometry(hullShape(L, Wd, bow), { depth: cell * 0.03, bevelEnabled: false, curveSegments: 12 });
  g.rotateX(-Math.PI / 2);
  g.translate(-cell * 0.03, cell * 0.17, 0);
  return g;
}
interface Kit {
  hull: Record<number, THREE.BufferGeometry>;
  deckPlate: Record<number, THREE.BufferGeometry>;
  deck: THREE.BufferGeometry; tower: THREE.BufferGeometry; turret: THREE.BufferGeometry; barrel: THREE.BufferGeometry; mast: THREE.BufferGeometry; dish: THREE.BufferGeometry; stripe: THREE.BufferGeometry;
  hullMats: Record<string, THREE.MeshStandardMaterial>;
  deckMat: THREE.MeshStandardMaterial;
  wreck: THREE.MeshStandardMaterial;
  accent: THREE.MeshBasicMaterial[];
  holo: THREE.MeshBasicMaterial[];
  missile: THREE.BufferGeometry; missileMat: THREE.MeshBasicMaterial;
  peg: THREE.BufferGeometry; ring: THREE.BufferGeometry;
  dispose(): void;
}
function makeKit(colors: string[], cell: number): Kit {
  const hull: Record<number, THREE.BufferGeometry> = {};
  const deckPlate: Record<number, THREE.BufferGeometry> = {};
  for (const L of [2, 3, 4, 5]) { hull[L] = shipGeometry(L, cell); deckPlate[L] = deckGeometry(L, cell); }
  // stepped bridge: a wide base with a raked front, then the narrower wheelhouse on top
  const deck = new THREE.CylinderGeometry(cell * 0.2, cell * 0.24, cell * 0.14, 6, 1);
  deck.rotateY(Math.PI / 6); deck.scale(1.5, 1, 0.75);
  const tower = new THREE.CylinderGeometry(cell * 0.12, cell * 0.16, cell * 0.16, 6, 1);
  tower.rotateY(Math.PI / 6); tower.scale(1.4, 1, 0.8);
  const turret = new THREE.CylinderGeometry(cell * 0.085, cell * 0.11, cell * 0.08, 14);
  const barrel = new THREE.CylinderGeometry(cell * 0.016, cell * 0.02, cell * 0.24, 6);
  barrel.rotateZ(Math.PI / 2); barrel.translate(cell * 0.14, cell * 0.01, 0);
  const mast = new THREE.CylinderGeometry(cell * 0.012, cell * 0.022, cell * 0.36, 6);
  const dish = new THREE.BoxGeometry(cell * 0.03, cell * 0.06, cell * 0.24);
  const stripe = new THREE.BoxGeometry(1, cell * 0.03, cell * 0.04);
  const hullMats = {
    stealth: new THREE.MeshStandardMaterial({ color: '#2a3342', metalness: 0.55, roughness: 0.45 }),
    carbon: new THREE.MeshStandardMaterial({ color: '#1a1d22', metalness: 0.8, roughness: 0.28 }),
    ivory: new THREE.MeshStandardMaterial({ color: '#cfc9bb', metalness: 0.25, roughness: 0.4 }),
    ember: new THREE.MeshStandardMaterial({ color: '#4a2418', metalness: 0.5, roughness: 0.35, emissive: '#3a0c00', emissiveIntensity: 0.4 }),
  };
  const deckMat = new THREE.MeshStandardMaterial({ color: '#3a4250', metalness: 0.4, roughness: 0.6 });
  const wreck = new THREE.MeshStandardMaterial({ color: '#141210', metalness: 0.3, roughness: 0.9, emissive: '#5a1800', emissiveIntensity: 0.35 });
  const accent = colors.map((c) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(2.2), toneMapped: false }));
  const holo = colors.map((c) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(0.9), transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  // sleek missile: body + nose + fins
  const mb = new THREE.CylinderGeometry(0.035, 0.04, 0.26, 10);
  const nose = new THREE.ConeGeometry(0.035, 0.1, 10); nose.translate(0, 0.18, 0);
  const fin = new THREE.BoxGeometry(0.14, 0.06, 0.008); fin.translate(0, -0.11, 0);
  const fin2 = fin.clone(); fin2.rotateY(Math.PI / 2);
  const missile = mergeGeos([mb, nose, fin, fin2]);
  missile.rotateX(Math.PI / 2);
  const missileMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffe2b0').multiplyScalar(2.5), toneMapped: false });
  const peg = new THREE.CylinderGeometry(cell * 0.13, cell * 0.16, cell * 0.22, 14);
  const ring = new THREE.TorusGeometry(cell * 0.2, cell * 0.035, 6, 24);
  ring.rotateX(Math.PI / 2);
  return {
    hull, deckPlate, deck, tower, turret, barrel, mast, dish, stripe, hullMats, deckMat, wreck, accent, holo, missile, missileMat, peg, ring,
    dispose() {
      Object.values(hull).forEach((g) => g.dispose());
      Object.values(deckPlate).forEach((g) => g.dispose());
      [deck, tower, turret, barrel, mast, dish, stripe, missile, peg, ring].forEach((g) => g.dispose());
      Object.values(hullMats).forEach((m) => m.dispose());
      [deckMat, wreck, missileMat, ...accent, ...holo].forEach((m) => m.dispose());
    },
  };
}
/** merge simple non indexed / indexed geometries with position + normal only */
function mergeGeos(gs: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [];
  for (const g0 of gs) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    pos.push(...Array.from(g.getAttribute('position').array as ArrayLike<number>));
    nor.push(...Array.from(g.getAttribute('normal').array as ArrayLike<number>));
    if (g !== g0) g.dispose();
    g0.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return out;
}

class Ship {
  g = new THREE.Group();
  hull: THREE.Mesh;
  parts: THREE.Mesh[] = [];
  shell: THREE.Mesh;
  t0 = -1; // wall time it appeared (rise / sink animation)
  sinkFx = false; // sinking animated live (not a seek / late join)
  dish: THREE.Mesh | null = null;
  base: THREE.Material;
  constructor(kit: Kit, len: number, hullStyle: string, slot: number, cell: number) {
    this.hull = new THREE.Mesh(kit.hull[len] ?? kit.hull[3], kit.hullMats[hullStyle] ?? kit.hullMats.stealth);
    this.base = this.hull.material as THREE.Material;
    this.hull.castShadow = true;
    this.g.add(this.hull);
    const L = len * cell * 0.94;
    const plate = new THREE.Mesh(kit.deckPlate[len] ?? kit.deckPlate[3], kit.deckMat);
    const bx = -L * (len > 2 ? 0.12 : 0.05);
    const deck = new THREE.Mesh(kit.deck, this.hull.material);
    deck.position.set(bx, cell * 0.26, 0);
    const tower = new THREE.Mesh(kit.tower, this.hull.material);
    tower.position.set(bx - cell * 0.03, cell * 0.4, 0);
    const mast = new THREE.Mesh(kit.mast, this.hull.material);
    mast.position.set(bx - cell * 0.08, cell * 0.62, 0);
    const dish = new THREE.Mesh(kit.dish, this.hull.material);
    dish.position.set(bx - cell * 0.08, cell * 0.72, 0);
    this.dish = dish;
    this.parts.push(plate, deck, tower, mast, dish);
    // turrets fore (and aft on the big hulls), barrels pointing outboard
    const tx = [L * 0.24];
    if (len >= 4) tx.push(L * 0.24 - cell * 0.42);
    if (len >= 3) tx.push(-L * 0.36);
    for (const x of tx) {
      const tr = new THREE.Mesh(kit.turret, this.hull.material);
      tr.position.set(x, cell * 0.22, 0);
      const br = new THREE.Mesh(kit.barrel, this.hull.material);
      br.position.set(x, cell * 0.22, 0);
      if (x < 0) br.rotation.y = Math.PI;
      this.parts.push(tr, br);
    }
    for (const z of [-1, 1]) {
      const st = new THREE.Mesh(kit.stripe, kit.accent[slot]);
      st.scale.x = L * 0.78;
      st.position.set(-L * 0.04, cell * 0.06, z * cell * 0.262);
      this.parts.push(st);
    }
    this.parts.forEach((p) => this.g.add(p));
    this.shell = new THREE.Mesh(kit.hull[len] ?? kit.hull[3], kit.holo[slot]);
    this.shell.scale.setScalar(1.08);
    this.g.add(this.shell);
  }
  private orig: THREE.Material[] | null = null;
  setWreck(kit: Kit, on: boolean) {
    if (!this.orig) this.orig = this.parts.map((p) => p.material as THREE.Material);
    this.hull.material = on ? kit.wreck : this.base;
    this.parts.forEach((p, i) => { if (i < this.parts.length - 2) p.material = on ? kit.wreck : this.orig![i]; else p.visible = !on; });
    this.shell.visible = !on;
  }
}

/* ---------------------------------------------------------------- plates */
class Plate {
  canvas = document.createElement('canvas');
  tex: THREE.CanvasTexture;
  sprite: THREE.Sprite;
  private key = '';
  constructor(private name: string, private color: string) {
    this.canvas.width = 512; this.canvas.height = 128;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, toneMapped: false }));
    this.sprite.scale.set(2.2, 0.55, 1);
    this.sprite.renderOrder = 20;
  }
  draw(ships: number, active: boolean, out: boolean, win: boolean) {
    const key = `${ships}|${active}|${out}|${win}`;
    if (key === this.key) return;
    this.key = key;
    const g = this.canvas.getContext('2d')!;
    g.clearRect(0, 0, 512, 128);
    const ac = out ? '#FF5A5F' : win ? '#E8B931' : this.color;
    g.save();
    if (active || win) { g.shadowColor = ac; g.shadowBlur = 22; }
    g.beginPath(); g.moveTo(26, 18); g.lineTo(492, 18); g.lineTo(492, 92); g.lineTo(474, 110); g.lineTo(20, 110); g.lineTo(20, 24); g.closePath();
    const bg = g.createLinearGradient(0, 18, 0, 110); bg.addColorStop(0, active ? '#152033' : '#0e1420'); bg.addColorStop(1, '#05070c');
    g.fillStyle = bg; g.fill(); g.shadowBlur = 0;
    g.lineWidth = active ? 4 : 2; g.strokeStyle = ac; g.stroke();
    g.fillStyle = ac; g.fillRect(20, 24, 8, 86);
    g.restore();
    // right label first: the name gets whatever width is left (no overlap, no clipping)
    const right = out ? 'SUNK' : win ? 'WINNER' : `${ships} AFLOAT`;
    g.textBaseline = 'middle';
    g.textAlign = 'right';
    g.fillStyle = ac;
    g.font = '700 26px Inter, Arial, sans-serif';
    const rw = g.measureText(right).width;
    g.fillText(right, 478, 64);
    g.textAlign = 'left';
    g.fillStyle = out ? '#8A93A3' : '#F5F7FA';
    g.font = '800 40px "Big Shoulders Display", Inter, Arial, sans-serif';
    const maxW = 478 - rw - 20 - 46;
    let nm = cleanName(this.name).toUpperCase();
    if (g.measureText(nm).width > maxW) { while (g.measureText(`${nm}…`).width > maxW && nm.length > 2) nm = nm.slice(0, -1); nm = `${nm.trimEnd()}…`; }
    g.fillText(nm, 46, 64);
    this.tex.needsUpdate = true;
  }
  dispose() { this.tex.dispose(); (this.sprite.material as THREE.SpriteMaterial).dispose(); }
}

/* ---------------------------------------------------------------- table rig */
interface Missile { mesh: THREE.Mesh; glow: THREE.Sprite; line: THREE.Line; e: GameEvent; a: THREE.Vector3; b: THREE.Vector3; h: number }
interface Blast { sprite: THREE.Sprite; ring: THREE.Mesh; age: number; big: number; life: number; water: boolean }
const ARC_PTS = 28;
/** berth spacing per docked ship (outboard of every grid: the fleet roster, public status only) */
const BERTH = 0.4;

class TableRig {
  root = new THREE.Group();
  readonly n: number;
  readonly size: number;
  readonly cell: number;
  readonly span: number;
  readonly pos: { x: number; z: number }[];
  readonly extent: { w: number; d: number };
  private oceans: THREE.ShaderMaterial[] = [];
  private ripIdx: number[] = [];
  private misses: THREE.InstancedMesh;
  private hits: THREE.InstancedMesh;
  private beacons: { pillar: THREE.Mesh; mat: THREE.MeshBasicMaterial; ring: THREE.Mesh }[] = [];
  private plates: Plate[] = [];
  private ships = new Map<string, Ship>();
  private missiles: Missile[] = [];
  private missilePool: { mesh: THREE.Mesh; glow: THREE.Sprite; line: THREE.Line }[] = [];
  private blasts: Blast[] = [];
  private blastPool: Blast[] = [];
  private docks: { player: number; ship: string; sh: Ship }[] = [];
  private fleetSpec: string[] = [];
  private berthW = 0;
  private flash: THREE.PointLight;
  private flashK = 0;
  private state: BoardState | null = null;
  private stateKey = '';
  private lastT = -1;
  private seenImpact = new Set<GameEvent>();
  private seenLaunch = new Set<GameEvent>();
  private fireClock = 0;
  private colors: THREE.Color[];
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private textures: THREE.Texture[] = [];
  focus = new THREE.Vector3();
  focusK = 0;
  targetSlot = -1;
  shake = 0;

  constructor(private kit: Kit, private source: GameSource, colors: string[], private shadows: boolean, private bus: CrowdBus) {
    this.n = source.participants.length;
    this.size = gridSize(source);
    const lay = gridLayout(source, this.size);
    this.cell = lay.cell; this.span = lay.span; this.pos = lay.pos;
    this.colors = colors.map((c) => new THREE.Color(c));
    this.fleetSpec = fleetSpecOf(source);
    this.berthW = Math.max(5, this.fleetSpec.length) * BERTH * (this.cell / 0.6);
    const xs = this.pos.map((p) => Math.abs(p.x)), zs = this.pos.map((p) => Math.abs(p.z));
    this.extent = { w: (Math.max(...xs) + this.span / 2 + 1.6 + this.berthW) * 2, d: (Math.max(...zs) + this.span / 2 + 1.8) * 2 };
    const add = <T extends THREE.BufferGeometry>(g: T) => { this.geos.push(g); return g; };
    const mat = <T extends THREE.Material>(m: T) => { this.mats.push(m); return m; };
    // command table
    const tw = this.extent.w, td = this.extent.d;
    const tt = this.tableTex(tw, td); this.textures.push(tt);
    const topMat = mat(new THREE.MeshStandardMaterial({ color: '#0c111b', metalness: 0.75, roughness: 0.35 }));
    const faceMat = mat(new THREE.MeshStandardMaterial({ map: tt, color: '#ffffff', metalness: 0.6, roughness: 0.42 }));
    const top = new THREE.Mesh(add(new THREE.BoxGeometry(tw, 0.5, td)), [topMat, topMat, faceMat, topMat, topMat, topMat]);
    top.position.y = -0.27; top.receiveShadow = shadows;
    this.root.add(top);
    const skirt = new THREE.Mesh(add(new THREE.BoxGeometry(tw - 0.6, 0.42, td - 0.6)), mat(new THREE.MeshStandardMaterial({ color: '#06080d', metalness: 0.6, roughness: 0.5 })));
    skirt.position.y = -TABLE_Y + 0.19;
    this.root.add(skirt);
    const rimM = mat(new THREE.MeshBasicMaterial({ color: new THREE.Color('#2EE6D6').multiplyScalar(1.4), toneMapped: false }));
    for (const [w, d, x, z] of [[tw, 0.05, 0, td / 2], [tw, 0.05, 0, -td / 2], [0.05, td, tw / 2, 0], [0.05, td, -tw / 2, 0]] as const) {
      const r = new THREE.Mesh(add(new THREE.BoxGeometry(w, 0.05, d)), rimM);
      r.position.set(x, -0.03, z);
      this.root.add(r);
    }
    this.root.position.y = TABLE_Y;
    // grids
    const og = add(new THREE.PlaneGeometry(this.span, this.span).rotateX(-Math.PI / 2));
    const frameG = add(new THREE.BoxGeometry(this.span + 0.36, 0.12, this.span + 0.36));
    const frameM = mat(new THREE.MeshStandardMaterial({ color: '#111827', metalness: 0.85, roughness: 0.25 }));
    const curtainG = add(new THREE.PlaneGeometry(this.span, CURTAIN_H));
    const curtainM = this.colors.map((c) => mat(curtainMaterial(c)));
    this.curtains = curtainM;
    const padG = add(new THREE.BoxGeometry(1, 0.04, 1));
    const padM = mat(new THREE.MeshStandardMaterial({ color: '#0a0f18', metalness: 0.7, roughness: 0.3, emissive: '#06101c', emissiveIntensity: 0.5 }));
    const edgeG = add(new THREE.BoxGeometry(0.04, 0.03, 1));
    for (let s = 0; s < this.n; s++) {
      const m = new THREE.ShaderMaterial({
        vertexShader: oceanVert, fragmentShader: oceanFrag,
        uniforms: {
          uTime: { value: 0 }, uColor: { value: this.colors[s].clone() }, uSize: { value: this.size }, uDim: { value: 0 }, uActive: { value: 0 }, uTarget: { value: 0 },
          uRip: { value: Array.from({ length: MAX_RIP }, () => new THREE.Vector4(0, 0, -99, 0)) },
        },
      });
      this.oceans.push(m); this.mats.push(m); this.ripIdx.push(0);
      const o = new THREE.Mesh(og, m);
      o.position.set(this.pos[s].x, 0.02, this.pos[s].z);
      this.root.add(o);
      const fr = new THREE.Mesh(frameG, frameM);
      fr.position.set(this.pos[s].x, -0.05, this.pos[s].z);
      this.root.add(fr);
      // holographic projection walls: a soft light curtain rising from every grid edge
      for (let k = 0; k < 4; k++) {
        const cm = new THREE.Mesh(curtainG, curtainM[s]);
        const ang = (k * Math.PI) / 2;
        cm.position.set(this.pos[s].x + Math.sin(ang) * this.span / 2, 0.02 + CURTAIN_H / 2, this.pos[s].z + Math.cos(ang) * this.span / 2);
        cm.rotation.y = ang;
        cm.renderOrder = 4;
        this.root.add(cm);
      }
      // the berth: the fleet roster docked outboard of the grid (status is public: afloat or sunk, never positions)
      const sx = this.sideX(s);
      const bx0 = this.pos[s].x + sx * (this.span / 2 + 0.5);
      const pad = new THREE.Mesh(padG, padM);
      pad.scale.set(this.berthW, 1, this.span * 0.94);
      pad.position.set(bx0 + sx * this.berthW / 2, -0.005, this.pos[s].z);
      this.root.add(pad);
      const pe = new THREE.Mesh(edgeG, this.accentLine(s));
      pe.scale.set(1, 1, this.span * 0.94);
      pe.position.set(bx0 + sx * (this.berthW + 0.02), 0.01, this.pos[s].z);
      this.root.add(pe);
      this.fleetSpec.forEach((id, k) => {
        const sh = new Ship(kit, FS_SHIP_LEN[id] ?? 3, hullOf(source.participants[s]?.loadout), s, this.cell);
        sh.g.scale.setScalar(0.78);
        sh.g.rotation.y = sx > 0 ? -Math.PI / 2 : Math.PI / 2;
        sh.g.position.set(bx0 + sx * (k + 0.5) * (this.berthW / Math.max(5, this.fleetSpec.length)), 0.045, this.pos[s].z - this.span * 0.08 * (k % 2 ? 1 : -1));
        sh.hull.castShadow = shadows;
        this.root.add(sh.g);
        this.docks.push({ player: s, ship: id, sh });
      });
      // command beacon beyond the berth
      const bx = this.pos[s].x + sx * (this.span / 2 + 0.85 + this.berthW), bz = this.pos[s].z;
      const out = { x: sx, z: 0 };
      const bm = mat(new THREE.MeshBasicMaterial({ color: this.colors[s].clone().multiplyScalar(1.6), toneMapped: false, transparent: true, opacity: 0.9 }));
      const pillar = new THREE.Mesh(add(new THREE.CylinderGeometry(0.05, 0.09, 1.3, 10)), bm);
      pillar.position.set(bx, 0.65, bz);
      const ring = new THREE.Mesh(add(new THREE.TorusGeometry(0.26, 0.03, 8, 32).rotateX(Math.PI / 2)), bm);
      ring.position.set(bx, 0.05, bz);
      const base = new THREE.Mesh(add(new THREE.CylinderGeometry(0.3, 0.38, 0.12, 20)), frameM);
      base.position.set(bx, 0.02, bz);
      this.root.add(pillar, ring, base);
      this.beacons.push({ pillar, mat: bm, ring });
      const plate = new Plate(source.participants[s]?.name ?? `Fleet ${s + 1}`, `#${this.colors[s].getHexString()}`);
      plate.sprite.position.set(bx - out.x * 0.0, 1.75, bz);
      plate.sprite.center.set(out.x > 0 ? 0.62 : 0.38, 0.5);
      this.plates.push(plate);
      this.root.add(plate.sprite);
    }
    // markers
    const maxM = this.n * this.size * this.size;
    this.misses = new THREE.InstancedMesh(kit.ring, mat(new THREE.MeshBasicMaterial({ color: new THREE.Color('#bfe9ff').multiplyScalar(1.3), toneMapped: false })), maxM);
    this.hits = new THREE.InstancedMesh(kit.peg, mat(new THREE.MeshStandardMaterial({ color: '#3a0a06', emissive: '#ff3b1f', emissiveIntensity: 2.2 })), maxM);
    this.misses.count = 0; this.hits.count = 0;
    this.misses.frustumCulled = false; this.hits.frustumCulled = false;
    this.root.add(this.misses, this.hits);
    const glowT = glowTex();
    for (let i = 0; i < 8; i++) {
      const mesh = new THREE.Mesh(kit.missile, kit.missileMat); mesh.visible = false;
      const glow = new THREE.Sprite(mat(new THREE.SpriteMaterial({ map: glowT, color: new THREE.Color('#ffb066').multiplyScalar(2.2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })));
      glow.scale.setScalar(0.7); glow.visible = false; glow.renderOrder = 12;
      const lg = add(new THREE.BufferGeometry());
      lg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(ARC_PTS * 3), 3));
      const line = new THREE.Line(lg, mat(new THREE.LineBasicMaterial({ color: new THREE.Color('#ffcf8a').multiplyScalar(1.6), transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false })));
      line.visible = false; line.frustumCulled = false;
      this.missilePool.push({ mesh, glow, line }); this.root.add(mesh, glow, line);
    }
    // explosions / splashes: a fireball (or white spray) sprite + an expanding shockwave ring on the water
    const ringG = add(new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2));
    for (let i = 0; i < 10; i++) {
      const sprite = new THREE.Sprite(mat(new THREE.SpriteMaterial({ map: glowT, color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })));
      sprite.visible = false; sprite.renderOrder = 13;
      const ring = new THREE.Mesh(ringG, mat(new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })));
      ring.visible = false; ring.renderOrder = 6;
      this.root.add(sprite, ring);
      this.blastPool.push({ sprite, ring, age: 0, big: 0, life: 1, water: false });
    }
    this.flash = new THREE.PointLight('#ff9a4a', 0, 7, 2);
    this.root.add(this.flash);
    const warm = new THREE.Group();
    warm.position.set(0, -60, 0);
    for (let s = 0; s < this.n; s++) {
      const a = new Ship(kit, 3, hullOf(source.participants[s]?.loadout), s, this.cell);
      const b = new Ship(kit, 2, hullOf(source.participants[s]?.loadout), s, this.cell);
      b.setWreck(kit, true);
      warm.add(a.g, b.g);
    }
    warm.add(new THREE.Mesh(kit.missile, kit.missileMat));
    const wp = this.missilePool[0], wb = this.blastPool[0];
    warm.add(new THREE.Sprite(wp.glow.material), new THREE.Line(wp.line.geometry, wp.line.material), new THREE.Mesh(wb.ring.geometry, wb.ring.material), new THREE.Sprite(wb.sprite.material));
    this.root.add(warm);
  }

  /** table top: dark tech panel, coordinate rulers (A.. / 1..) around every grid */
  private tableTex(tw: number, td: number): THREE.CanvasTexture {
    const ppu = 72;
    const c = document.createElement('canvas');
    c.width = Math.round(tw * ppu); c.height = Math.round(td * ppu);
    const g = c.getContext('2d')!;
    const bg = g.createRadialGradient(c.width / 2, c.height / 2, 10, c.width / 2, c.height / 2, Math.max(c.width, c.height) * 0.7);
    bg.addColorStop(0, '#141c2b'); bg.addColorStop(1, '#070a11');
    g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = 'rgba(120,180,220,0.05)'; g.lineWidth = 1;
    for (let x = 0; x < c.width; x += ppu * 0.5) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, c.height); g.stroke(); }
    for (let y = 0; y < c.height; y += ppu * 0.5) { g.beginPath(); g.moveTo(0, y); g.lineTo(c.width, y); g.stroke(); }
    const X = (x: number) => (x + tw / 2) * ppu, Z = (z: number) => (z + td / 2) * ppu;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `700 ${Math.round(this.cell * ppu * 0.42)}px Inter, Arial, sans-serif`;
    for (let s = 0; s < this.n; s++) {
      const col = `#${this.colors[s].getHexString()}`;
      const ox = this.pos[s].x - this.span / 2, oz = this.pos[s].z - this.span / 2;
      g.fillStyle = col; g.globalAlpha = 0.55;
      for (let k = 0; k < this.size; k++) {
        g.fillText(String.fromCharCode(65 + k), X(ox + (k + 0.5) * this.cell), Z(oz - 0.36));
        g.fillText(String(k + 1), X(ox - 0.36), Z(oz + (k + 0.5) * this.cell));
      }
      g.globalAlpha = 0.18; g.strokeStyle = col; g.lineWidth = 2;
      g.strokeRect(X(ox - 0.62), Z(oz - 0.62), (this.span + 1.24) * ppu, (this.span + 1.24) * ppu);
      g.globalAlpha = 1;
    }
    g.fillStyle = 'rgba(190,220,255,0.12)';
    g.font = `800 ${Math.round(ppu * 0.36)}px "Big Shoulders Display", "Arial Black", Arial, sans-serif`;
    (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '8px';
    g.fillText('PROXPLAY  FLEET STRIKE', c.width / 2, c.height - ppu * 0.45);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }

  private curtains: THREE.ShaderMaterial[] = [];
  private lineMats: THREE.MeshBasicMaterial[] = [];
  /** berths and beacons sit on the outer x side of every grid */
  sideX(s: number) { return Math.sign(this.pos[s].x) || 1; }
  private accentLine(s: number) {
    if (!this.lineMats[s]) { this.lineMats[s] = new THREE.MeshBasicMaterial({ color: this.colors[s].clone().multiplyScalar(1.8), toneMapped: false }); this.mats.push(this.lineMats[s]); }
    return this.lineMats[s];
  }
  outward(s: number) {
    const p = this.pos[s];
    if (this.n === 2) return { x: Math.sign(p.x) || 1, z: 0 };
    const l = Math.hypot(p.x, p.z) || 1;
    return { x: p.x / l, z: p.z / l };
  }
  cellWorld(s: number, x: number, y: number, out: THREE.Vector3) {
    const p = this.pos[s] ?? { x: 0, z: 0 };
    return out.set(p.x + (x - (this.size - 1) / 2) * this.cell, 0.06, p.z + (y - (this.size - 1) / 2) * this.cell);
  }
  private launcher(s: number, out: THREE.Vector3) {
    return out.set(this.pos[s].x + this.sideX(s) * (this.span / 2 + 0.85 + this.berthW), 1.35, this.pos[s].z);
  }

  private ship(key: string, player: number, ship: string): Ship {
    let sh = this.ships.get(key);
    if (!sh) {
      sh = new Ship(this.kit, FS_SHIP_LEN[ship] ?? 3, hullOf(this.source.participants[player]?.loadout), player, this.cell);
      sh.hull.castShadow = this.shadows;
      this.ships.set(key, sh);
      this.root.add(sh.g);
    }
    return sh;
  }
  private placeShip(sh: Ship, player: number, cells: [number, number][]) {
    const v = new THREE.Vector3(), a = new THREE.Vector3();
    for (const [x, y] of cells) a.add(this.cellWorld(player, x, y, v));
    a.multiplyScalar(1 / Math.max(1, cells.length));
    sh.g.position.set(a.x, 0.04, a.z);
    const vertical = cells.length > 1 && cells[0][0] === cells[1][0];
    sh.g.rotation.set(0, vertical ? -Math.PI / 2 : 0, 0);
  }

  private ripple(s: number, x: number, y: number, wall: number, k: number) {
    const m = this.oceans[s];
    if (!m) return;
    const i = this.ripIdx[s]++ % MAX_RIP;
    (m.uniforms.uRip.value as THREE.Vector4[])[i].set(x + 0.5, y + 0.5, wall, k);
  }

  private blast(p: THREE.Vector3, water: boolean, big: number) {
    const b = this.blastPool.find((x) => x.age >= x.life) ?? this.blastPool[0];
    b.age = 0; b.big = big; b.water = water; b.life = water ? 0.7 : 0.55 + big * 0.5;
    b.sprite.position.set(p.x, water ? 0.25 : 0.3, p.z);
    (b.sprite.material as THREE.SpriteMaterial).color.set(water ? '#cfefff' : '#ff8a2a').multiplyScalar(water ? 1.4 : 3);
    b.ring.position.set(p.x, 0.05, p.z);
    (b.ring.material as THREE.MeshBasicMaterial).color.set(water ? '#9fdcff' : '#ffb066').multiplyScalar(water ? 1.2 : 2);
    b.sprite.visible = true; b.ring.visible = true;
    if (!this.blasts.includes(b)) this.blasts.push(b);
  }

  private impactFx(e: GameEvent, wall: number, sparks: ParticlesHandle | null, smoke: ParticlesHandle | null) {
    const tg = Number(e.target), x = Number(e.x), y = Number(e.y);
    const p = this.cellWorld(tg, x, y, new THREE.Vector3());
    const r = String(e.result);
    const shooterTeam = this.source.participants[Number(e.player)]?.team;
    if (r === 'miss') {
      // splash: a tall white water column, falling spray and a ring on the holo water
      smoke?.emit({ n: 70, x: p.x, y: 0.08, z: p.z, jitter: 0.06, spread: 0.45, up: 4.2, life: 1.0, lifeVar: 0.35, size: 0.07, size1: 0.025, gravity: 9, drag: 0.5, color: new THREE.Color('#e4f7ff'), alpha: 0.95 });
      sparks?.emit({ n: 26, x: p.x, y: 0.1, z: p.z, jitter: 0.1, spread: 1.4, up: 1.2, life: 0.6, size: 0.04, gravity: 6, drag: 1, color: new THREE.Color('#9fe3ff').multiplyScalar(1.6) });
      this.ripple(tg, x, y, wall, 1);
      this.blast(p, true, 0);
      this.bus.cue('gasp', 0.25);
    } else {
      const big = r === 'sunk';
      sparks?.emit({ n: big ? 200 : 90, x: p.x, y: 0.15, z: p.z, jitter: 0.1, spread: big ? 3.6 : 2.2, up: big ? 3.8 : 2.2, life: big ? 1.3 : 0.85, lifeVar: 0.4, size: big ? 0.09 : 0.07, gravity: 4, drag: 1.2, color: new THREE.Color('#ff8a3a').multiplyScalar(2), spin: 6 });
      smoke?.emit({ n: big ? 60 : 22, x: p.x, y: 0.3, z: p.z, jitter: 0.2, spread: 0.45, up: 1.3, life: big ? 3 : 1.8, lifeVar: 0.6, size: 0.2, size1: 0.6, gravity: -0.4, drag: 1.5, color: new THREE.Color('#2b2522'), alpha: 0.6 });
      this.ripple(tg, x, y, wall, big ? 1.6 : 1.1);
      this.blast(p, false, big ? 1 : 0);
      this.flash.position.set(p.x, 0.8, p.z);
      this.flashK = big ? 1 : 0.6;
      this.shake = big ? 0.6 : 0.2;
      this.bus.cue('cheer', big ? 0.9 : 0.45, shooterTeam);
      if (big) {
        const cells = (e.cells as [number, number][]) ?? [];
        for (const [cx, cy] of cells) {
          const q = this.cellWorld(tg, cx, cy, new THREE.Vector3());
          sparks?.emit({ n: 40, x: q.x, y: 0.2, z: q.z, jitter: 0.1, spread: 2, up: 2.6, life: 1, size: 0.07, gravity: 4, drag: 1, color: new THREE.Color('#ffb25c').multiplyScalar(2) });
          this.blast(q, false, 0.6);
        }
      }
    }
  }

  onEvent(e: GameEvent) {
    if (e.type === 'eliminated') this.bus.cue('gasp', 0.95);
    else if (e.type === 'win') this.bus.cue('victory', 1, Number(e.team));
    else if (e.type === 'end' && e.winner == null) this.bus.cue('applause', 0.6);
    else if (e.type === 'salvo') this.bus.cue('tension', 0.4);
  }

  private arc(m: { a: THREE.Vector3; b: THREE.Vector3; h: number }, u: number, out: THREE.Vector3) {
    out.lerpVectors(m.a, m.b, u);
    out.y += Math.sin(Math.PI * u) * m.h;
    return out;
  }

  update(dt: number, frame: number[], t: number, wall: number, sparks: ParticlesHandle | null, smoke: ParticlesHandle | null, director: boolean) {
    const evs = fsEvents(this.source);
    const seek = t < this.lastT - 0.05 || t > this.lastT + 1.5;
    this.lastT = t;
    if (seek) { this.seenImpact.clear(); this.seenLaunch.clear(); for (const m of this.missiles) { m.mesh.visible = false; m.glow.visible = false; m.line.visible = false; } this.missiles.length = 0; }
    // board state (rebuilt only when something changed)
    let pendingImpact = Infinity;
    for (let i = evs.length - 1; i >= 0 && evs[i].t > t - FS_FLIGHT - 0.01; i--) if (evs[i].type === 'shot' && evs[i].t + FS_FLIGHT > t) pendingImpact = Math.min(pendingImpact, evs[i].t + FS_FLIGHT);
    const key = `${evs.length}|${pendingImpact}`;
    if (key !== this.stateKey || !this.state) { this.stateKey = key; this.state = boardAt(evs, t, this.size); this.rebuildMarkers(); }
    const st = this.state;
    // missiles in flight + impacts that just happened
    for (let i = Math.max(0, evs.length - 40); i < evs.length; i++) {
      const e = evs[i];
      if (e.type !== 'shot') continue;
      const age = t - e.t;
      if (age < FS_FLIGHT && age >= 0 && !this.seenLaunch.has(e) && !seek) {
        this.seenLaunch.add(e);
        const slot = this.missilePool.find((m) => !m.mesh.visible);
        if (slot) {
          const a = this.launcher(Number(e.player), new THREE.Vector3());
          const b = this.cellWorld(Number(e.target), Number(e.x), Number(e.y), new THREE.Vector3());
          const m: Missile = { ...slot, e, a, b, h: 1.4 + a.distanceTo(b) * 0.26 };
          const pa = m.line.geometry.getAttribute('position') as THREE.BufferAttribute;
          const v = new THREE.Vector3();
          for (let k = 0; k < ARC_PTS; k++) { this.arc(m, k / (ARC_PTS - 1), v); pa.setXYZ(k, v.x, v.y, v.z); }
          pa.needsUpdate = true;
          m.line.geometry.setDrawRange(0, 0);
          slot.mesh.visible = true; slot.glow.visible = true; slot.line.visible = true;
          this.missiles.push(m);
          sparks?.emit({ n: 30, x: a.x, y: a.y, z: a.z, jitter: 0.05, spread: 0.9, up: 0.8, life: 0.5, size: 0.06, gravity: 1, drag: 2, color: new THREE.Color('#ffd27a').multiplyScalar(2.2) });
          smoke?.emit({ n: 10, x: a.x, y: a.y - 0.2, z: a.z, jitter: 0.08, spread: 0.3, up: 0.4, life: 1.2, size: 0.12, size1: 0.35, gravity: -0.3, drag: 2, color: new THREE.Color('#8a929c'), alpha: 0.4 });
        }
        this.targetSlot = Number(e.target);
        this.focus.copy(this.cellWorld(Number(e.target), (this.size - 1) / 2, (this.size - 1) / 2, new THREE.Vector3()));
        this.focusK = 1;
      }
      if (age >= FS_FLIGHT && !this.seenImpact.has(e)) {
        this.seenImpact.add(e);
        if (age < FS_FLIGHT + 0.4 && !seek) this.impactFx(e, wall, sparks, smoke);
      }
    }
    const p = new THREE.Vector3(), q = new THREE.Vector3();
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      const u = (t - m.e.t) / FS_FLIGHT;
      if (u >= 1 || u < 0) { m.mesh.visible = false; m.glow.visible = false; m.line.visible = false; this.missiles.splice(i, 1); continue; }
      this.arc(m, u, p); this.arc(m, Math.min(1, u + 0.02), q);
      m.mesh.position.copy(p);
      m.mesh.lookAt(q);
      m.glow.position.copy(p);
      m.glow.scale.setScalar(0.55 + 0.15 * Math.sin(wall * 40));
      // the arc draws itself behind the missile
      m.line.geometry.setDrawRange(0, Math.max(2, Math.floor(u * (ARC_PTS - 1)) + 1));
      (m.line.material as THREE.LineBasicMaterial).opacity = 0.6 * (1 - u * 0.4);
      sparks?.emit({ n: 3, x: p.x, y: p.y, z: p.z, jitter: 0.02, spread: 0.12, life: 0.45, size: 0.05, size1: 0.01, gravity: -0.2, drag: 3, color: new THREE.Color('#ffb066').multiplyScalar(1.6) });
      smoke?.emit({ n: 1, x: p.x, y: p.y, z: p.z, jitter: 0.02, spread: 0.05, life: 0.9, size: 0.05, size1: 0.16, gravity: -0.3, drag: 2, color: new THREE.Color('#9aa3ad'), alpha: 0.35 });
    }
    // blasts: fireball / spray sprite swells and fades, the shockwave ring races out over the water
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const b = this.blasts[i];
      b.age += dt;
      const k = b.age / b.life;
      if (k >= 1) { b.sprite.visible = false; b.ring.visible = false; this.blasts.splice(i, 1); continue; }
      const sz = b.water ? 0.5 + k * 0.6 : (0.6 + b.big * 0.9) * (0.4 + Math.sqrt(k) * 0.9);
      b.sprite.scale.set(sz * (b.water ? 0.6 : 1), sz * (b.water ? 1.6 : 1), 1);
      (b.sprite.material as THREE.SpriteMaterial).opacity = (1 - k) * (1 - k);
      const rr = (b.water ? 0.25 : 0.35 + b.big * 0.5) + k * (b.water ? 0.6 : 1.2 + b.big);
      b.ring.scale.set(rr, 1, rr);
      (b.ring.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.8;
    }
    // fires on burning (hit, not sunk) cells
    this.fireClock += dt;
    if (this.fireClock > 0.12) {
      this.fireClock = 0;
      const v = new THREE.Vector3();
      for (const [tg, m] of st.marks) for (const [c, r] of m) {
        if (r !== 'hit' || Math.random() > 0.5) continue;
        this.cellWorld(tg, c % this.size, Math.floor(c / this.size), v);
        sparks?.emit({ n: 2, x: v.x, y: 0.2, z: v.z, jitter: 0.05, spread: 0.12, up: 0.9, life: 0.5, size: 0.06, size1: 0.01, gravity: -0.5, drag: 1, color: new THREE.Color('#ff6a1f').multiplyScalar(1.8) });
        if (Math.random() < 0.3) smoke?.emit({ n: 1, x: v.x, y: 0.3, z: v.z, jitter: 0.04, spread: 0.08, up: 0.6, life: 1.6, size: 0.1, size1: 0.3, gravity: -0.4, drag: 1, color: new THREE.Color('#2a2624'), alpha: 0.45 });
      }
    }
    // ships: sunk wrecks (they burn, list and go under), final reveal, director view (replay)
    const fleets = st.reveal ?? (director ? replayFleets(this.source) : null);
    const want = new Set<string>();
    for (const s of st.sunk) {
      const k = `${s.player}:${s.ship}`;
      want.add(k);
      const sh = this.ship(k, s.player, s.ship);
      if (sh.t0 < 0) { sh.t0 = wall; sh.sinkFx = !seek && t - s.t < 1.2; }
      this.placeShip(sh, s.player, s.cells);
      const a = sh.sinkFx ? Math.min(1, (wall - sh.t0) / 3.2) : 1;
      // the ship surfaces in flames (the hologram shows what was hit), then lists and goes under
      const rise = sh.sinkFx ? Math.min(1, (wall - sh.t0) / 0.35) : 1;
      const e = a * a * (3 - 2 * a);
      sh.setWreck(this.kit, a > 0.35);
      sh.g.position.y = -0.2 + 0.26 * rise - e * 0.13;
      sh.g.rotation.x = e * 0.16;
      sh.g.rotation.z += e * 0.2;
      if (sh.sinkFx && a < 1 && Math.random() < 0.6) {
        sparks?.emit({ n: 2, x: sh.g.position.x, y: 0.25, z: sh.g.position.z, jitter: 0.3, spread: 0.2, up: 1.2, life: 0.6, size: 0.07, size1: 0.01, gravity: -0.5, drag: 1, color: new THREE.Color('#ff7a2a').multiplyScalar(2) });
        smoke?.emit({ n: 1, x: sh.g.position.x, y: 0.35, z: sh.g.position.z, jitter: 0.25, spread: 0.1, up: 0.8, life: 2.2, size: 0.16, size1: 0.5, gravity: -0.3, drag: 1, color: new THREE.Color('#1e1b1a'), alpha: 0.5 });
        smoke?.emit({ n: 1, x: sh.g.position.x, y: 0.03, z: sh.g.position.z, jitter: 0.35, spread: 0.05, up: 0.5, life: 0.8, size: 0.04, size1: 0.01, gravity: -1, drag: 1, color: new THREE.Color('#bfeaff'), alpha: 0.8 });
      }
      sh.g.visible = true;
    }
    if (fleets) for (const f of fleets) for (const s of f.ships) {
      const k = `${f.player}:${s.ship}`;
      if (want.has(k)) continue;
      want.add(k);
      const sh = this.ship(k, f.player, s.ship);
      if (sh.t0 < 0) sh.t0 = wall;
      sh.setWreck(this.kit, false);
      this.placeShip(sh, f.player, s.cells);
      const a = Math.min(1, (wall - sh.t0) / 1.2);
      sh.g.position.y = -0.25 + a * 0.29;
      sh.g.visible = true;
      if (sh.dish) sh.dish.rotation.y = wall * 2;
    }
    for (const [k, sh] of this.ships) if (!want.has(k)) { sh.g.visible = false; sh.t0 = -1; }
    // the berths: every docked ship glows while afloat; a sunk one goes dark (public knowledge only)
    for (const d of this.docks) {
      const gone = st.sunk.some((x) => x.player === d.player && x.ship === d.ship && x.t <= t);
      d.sh.setWreck(this.kit, gone);
      d.sh.g.position.y = gone ? 0.0 : 0.045 + Math.sin(wall * 1.3 + d.player * 2 + d.ship.length) * 0.01;
      if (d.sh.dish) d.sh.dish.rotation.y = wall * 2.2 + d.player;
    }
    for (const c of this.curtains) c.uniforms.uTime.value = wall;
    // grids, beacons, plates
    const ok = fsOk(frame, this.n);
    for (let s = 0; s < this.n; s++) {
      const m = this.oceans[s];
      m.uniforms.uTime.value = wall;
      const active = ok && fsField(frame, s, FSF.Active) > 0;
      const out = st.out.has(s) || (ok && fsField(frame, s, FSF.Out) > 0);
      const win = ok && fsField(frame, s, FSF.Place) === 1 && !!this.source.result;
      m.uniforms.uActive.value += ((active ? 1 : 0) - m.uniforms.uActive.value) * Math.min(1, dt * 4 + 0.02);
      m.uniforms.uTarget.value += ((this.targetSlot === s && this.focusK > 0.2 ? 1 : 0) - m.uniforms.uTarget.value) * Math.min(1, dt * 5 + 0.02);
      m.uniforms.uDim.value += ((out ? 0.85 : 0) - m.uniforms.uDim.value) * Math.min(1, dt * 2 + 0.01);
      const b = this.beacons[s];
      b.mat.color.copy(out ? new THREE.Color('#ff3b2d') : this.colors[s]).multiplyScalar(out ? 0.6 : active ? 2.4 + Math.sin(wall * 6) * 0.6 : 1.1);
      b.pillar.scale.y = active ? 1.25 : 1;
      b.ring.scale.setScalar(active ? 1 + 0.25 * ((wall * 1.5) % 1) : 1);
      this.plates[s].draw(ok ? fsField(frame, s, FSF.ShipsLeft) : 0, active, out, win);
    }
    // tension: the closer any fleet is to sinking, the louder
    if (ok) {
      let minCells = 99;
      for (let s = 0; s < this.n; s++) if (!(fsField(frame, s, FSF.Out) > 0)) minCells = Math.min(minCells, fsField(frame, s, FSF.CellsLeft));
      this.bus.setTension(Math.max(0, Math.min(1, 1 - minCells / 12)));
    }
    this.flashK = Math.max(0, this.flashK - dt * 2.5);
    this.flash.intensity = this.flashK * 30;
    this.focusK = Math.max(0, this.focusK - dt * 0.45);
    this.shake = Math.max(0, this.shake - dt);
  }

  private rebuildMarkers() {
    const st = this.state!;
    const m4 = new THREE.Matrix4(), v = new THREE.Vector3();
    let nm = 0, nh = 0;
    for (const [tg, m] of st.marks) for (const [c, r] of m) {
      this.cellWorld(tg, c % this.size, Math.floor(c / this.size), v);
      if (r === 'miss') { m4.makeTranslation(v.x, 0.05, v.z); this.misses.setMatrixAt(nm++, m4); }
      else if (r === 'hit') { m4.makeTranslation(v.x, 0.13, v.z); this.hits.setMatrixAt(nh++, m4); }
    }
    this.misses.count = nm; this.hits.count = nh;
    this.misses.instanceMatrix.needsUpdate = true; this.hits.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.textures.forEach((t) => t.dispose());
    this.plates.forEach((p) => p.dispose());
    this.misses.dispose(); this.hits.dispose();
  }
}

/* ---------------------------------------------------------------- React glue */
interface World { frame: number[]; t: number }

function Rig({ kit, source, world, sparks, smoke, onEvent, shadows, timeScale, colors, rigRef, bus }: {
  kit: Kit; source: GameSource; world: World; sparks: React.RefObject<ParticlesHandle>; smoke: React.RefObject<ParticlesHandle>;
  onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>; shadows: boolean; timeScale: { current: number }; colors: string[];
  rigRef: React.MutableRefObject<TableRig | null>; bus: CrowdBus;
}) {
  const rig = useMemo(() => new TableRig(kit, source, colors, shadows, bus), [kit, source, colors, shadows, bus]);
  rigRef.current = rig;
  useDisposeLater(() => rig.dispose(), [rig]);
  useFrame((st, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    world.t = source.t;
    timeScale.current = Math.max(0.05, source.rate || 0.0001);
    for (const e of source.drainEvents()) { onEvent.current?.(e); rig.onEvent(e); }
    const dt = Math.min(0.05, rdt) * (source.rate > 0 ? Math.min(4, source.rate) : source.live ? 1 : 0);
    rig.update(dt, world.frame, source.t, st.clock.elapsedTime, sparks.current, smoke.current, getFsDirector(source));
  });
  return <primitive object={rig.root} />;
}


/** keep the camera inside the stands: past `lim` (horizontal) it climbs instead, keeping its distance to the target */
function clampInside(p: THREE.Vector3, l: THREE.Vector3, lim: number) {
  const dx = p.x - l.x, dz = p.z - l.z, h = Math.hypot(p.x, p.z);
  if (h <= lim) return;
  const dist = Math.hypot(dx, p.y - l.y, dz);
  const k = lim / h;
  p.x *= k; p.z *= k;
  const nh = Math.hypot(p.x - l.x, p.z - l.z);
  p.y = l.y + Math.sqrt(Math.max(0.01, dist * dist - nh * nh));
}

function Director({ mode, follow, rigRef, lim }: { mode: string; follow: number | null; rigRef: React.MutableRefObject<TableRig | null>; lim: number }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({ p: new THREE.Vector3(0, 12, 12), l: new THREE.Vector3(), init: false });
  const p = useMemo(() => new THREE.Vector3(), []), l = useMemo(() => new THREE.Vector3(), []), tmp = useMemo(() => new THREE.Vector3(), []);
  useFrame((st, rdt) => {
    const rig = rigRef.current;
    if (mode === 'free' || !rig) return;
    const pc = import.meta.env.DEV ? (window as unknown as { __posterCam?: { p: number[]; l: number[]; fov?: number } }).__posterCam : undefined;
    if (pc) { camera.position.set(pc.p[0], pc.p[1], pc.p[2]); camera.lookAt(pc.l[0], pc.l[1], pc.l[2]); if (pc.fov && camera.fov !== pc.fov) { camera.fov = pc.fov; camera.updateProjectionMatrix(); } return; }
    const dt = Math.min(0.05, rdt);
    const aspect = size.width / Math.max(1, size.height);
    const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const W = rig.extent.w + 1, D = rig.extent.d + 1;
    const fit = Math.max((W * 0.5) / (tanH * aspect), (D * 0.62) / tanH);
    const tt = st.clock.elapsedTime;
    if (mode === 'top') { p.set(0, fit * 1.15, 0.01); l.set(0, TABLE_Y, 0); }
    else if (mode === 'target') {
      const s = follow ?? (rig.targetSlot >= 0 ? rig.targetSlot : 0);
      rig.cellWorld(s, (rig.size - 1) / 2, (rig.size - 1) / 2, tmp);
      tmp.y += TABLE_Y;
      const d = rig.span * 1.25 / tanH * Math.max(1, 1 / aspect) * 0.62;
      p.set(tmp.x * 0.7, d * 0.85, tmp.z + d * 0.72);
      l.copy(tmp);
    } else if (mode === 'table') {
      p.set(0, fit * 0.9, fit * 0.84);
      l.set(0, TABLE_Y - 0.4, 0.2);
    } else {
      const sway = Math.sin(tt * 0.09) * W * 0.06;
      p.set(sway, fit * 0.72, fit * 0.92);
      l.set(0, TABLE_Y - 0.6, 0.5);
      if (rig.focusK > 0) {
        tmp.set(rig.focus.x * 0.75, rig.span * 1.45 + TABLE_Y, rig.focus.z + rig.span * 1.35);
        p.lerp(tmp, Math.min(1, rig.focusK) * 0.22);
        l.lerp(tmp.copy(rig.focus).setY(rig.focus.y + TABLE_Y), Math.min(1, rig.focusK) * 0.3);
      }
    }
    clampInside(p, l, lim);
    const c = cur.current;
    if (!c.init) { c.p.copy(p); c.l.copy(l); c.init = true; }
    const k = 1 - Math.exp(-dt * 1.6);
    c.p.lerp(p, k); c.l.lerp(l, k);
    camera.position.copy(c.p);
    if (rig.shake > 0) camera.position.add(tmp.set(Math.sin(tt * 61) * 0.06 * rig.shake, Math.sin(tt * 47) * 0.05 * rig.shake, 0));
    camera.lookAt(c.l);
  });
  return null;
}

/** polished operations floor under the command table (covers the stadium's centre), with a soft glow ring */
function CommandFloor({ r, shadows }: { r: number; shadows: boolean }) {
  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 1024;
    const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(512, 512, 30, 512, 512, 512);
    gr.addColorStop(0, '#16202e'); gr.addColorStop(0.45, '#0b111b'); gr.addColorStop(1, '#05070b');
    g.fillStyle = gr; g.fillRect(0, 0, 1024, 1024);
    g.strokeStyle = 'rgba(120,190,255,0.07)'; g.lineWidth = 1.5;
    for (let k = 1; k < 9; k++) { g.beginPath(); g.arc(512, 512, k * 56, 0, Math.PI * 2); g.stroke(); }
    for (let a = 0; a < 24; a++) { const t = (a / 24) * Math.PI * 2; g.beginPath(); g.moveTo(512 + Math.cos(t) * 120, 512 + Math.sin(t) * 120); g.lineTo(512 + Math.cos(t) * 500, 512 + Math.sin(t) * 500); g.stroke(); }
    g.strokeStyle = 'rgba(46,230,214,0.35)'; g.lineWidth = 4;
    g.beginPath(); g.arc(512, 512, 492, 0, Math.PI * 2); g.stroke();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return t;
  }, []);
  useDisposeLater(() => tex.dispose(), [tex]);
  return (
    <mesh rotation-x={-Math.PI / 2} position-y={0.005} receiveShadow={shadows} renderOrder={-2}>
      <circleGeometry args={[r, 96]} />
      <meshStandardMaterial map={tex} metalness={0.55} roughness={0.32} color="#c8d4e8" />
    </mesh>
  );
}

function Lights({ shadows }: { shadows: boolean }) {
  const key = useRef<THREE.SpotLight>(null);
  useEffect(() => { if (key.current) { key.current.target.position.set(0, 0, 0); key.current.target.updateMatrixWorld(); } }, []);
  return (
    <>
      <ambientLight intensity={0.25} color="#86a6c8" />
      <hemisphereLight args={['#2c5f7a', '#030406', 0.35]} />
      <spotLight ref={key} position={[2, 16, 6]} angle={0.62} penumbra={0.75} intensity={380} decay={2} distance={45} color="#e8f6ff"
        castShadow={shadows} shadow-mapSize-width={1024} shadow-mapSize-height={1024} shadow-bias={-0.0004} shadow-camera-near={6} shadow-camera-far={30} />
      <directionalLight position={[-9, 5, -5]} intensity={0.5} color="#2EE6D6" />
      <directionalLight position={[9, 4, 3]} intensity={0.35} color="#ff7a59" />
    </>
  );
}

export function FleetStrikeStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#030509' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/fleetstrike.jpg" label="Charting the ocean" />}>
      {(stage) => <FleetStrikeCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function FleetStrikeCanvas({ source, camera, follow, onEvent, lite = false, muted, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const shadows = !lite && !initialLow;
  const colors = useMemo(() => fleetColors(source), [source]);
  const cell = useMemo(() => gridLayout(source, gridSize(source)).cell, [source]);
  const kit = useMemo(() => makeKit(colors, cell), [colors, cell]);
  useDisposeLater(() => kit.dispose(), [kit]);
  const bus = useMemo(() => createCrowdBus(), [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const world = useMemo<World>(() => ({ frame: [], t: 0 }), []);
  const sparks = useRef<ParticlesHandle>(null);
  const smoke = useRef<ParticlesHandle>(null);
  const timeScale = useRef(1);
  const rigRef = useRef<TableRig | null>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const sparkTex = useMemo(() => dotTex(), []);
  const teamColors = useMemo(() => { const seen = new Map<number, string>(); source.participants.forEach((p, i) => { if (!seen.has(p.team)) seen.set(p.team, colors[i]); }); return [...seen.values()]; }, [source, colors]);
  const bounds = useMemo(() => { const lay = gridLayout(source, gridSize(source)); const xs = lay.pos.map((p) => Math.abs(p.x)), zs = lay.pos.map((p) => Math.abs(p.z)); const d = source.participants.length === 2 ? 30 : 34; return { w: Math.max(d, Math.round((Math.max(...xs) + lay.span / 2 + 6.5) * 2)), d }; }, [source]);
  const formers = useMemo(() => [
    { intensity: 2.0, color: '#ffffff', position: [0, 10, 2] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [10, 10, 1] as [number, number, number] },
    { intensity: 1.5, color: '#2EE6D6', position: [-12, 3, 0] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [18, 3, 1] as [number, number, number] },
    { intensity: 1.0, color: '#ff7a59', position: [12, 3, 0] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [18, 3, 1] as [number, number, number] },
  ], []);
  return (
    <Canvas
      shadows={shadows}
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [0, 12, 12], fov: 40, near: 0.1, far: 900 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <DeferredEnv k="fleetstrike"><FormerSet bg="#030509" formers={formers} /></DeferredEnv>
      </Suspense>
      <Lights shadows={shadows} />
      <Rig kit={kit} source={source} world={world} sparks={sparks} smoke={smoke} onEvent={onEventRef} shadows={shadows} timeScale={timeScale} colors={colors} rigRef={rigRef} bus={bus} />
      <CommandFloor r={Math.min(bounds.w, bounds.d) / 2 + 0.6} shadows={shadows} />
      <StadiumMount bus={bus} game="fleetstrike" seed={matchSeed(source as never)} layout="hall" bounds={bounds} scale={0.95} teamColors={teamColors} muted={muted} lite={lite || low} />
      {/* particle pools share the rig's table space (emitters pass table coordinates) */}
      <group position-y={TABLE_Y}>
        <Particles ref={sparks} max={low ? 900 : 2200} map={sparkTex} additive hot={0.7} floor={0.02} timeScale={timeScale} />
        <Particles ref={smoke} max={low ? 500 : 1200} map={sparkTex} floor={0.02} timeScale={timeScale} renderOrder={9} />
      </group>
      <Director mode={camera} follow={follow} rigRef={rigRef} lim={bounds.d / 2 - 1.5} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 0, 0]} minDistance={4} maxDistance={40} maxPolarAngle={1.45} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.8, luminanceThreshold: 0.85, luminanceSmoothing: 0.2 }} vignette={{ offset: 0.3, darkness: 0.72 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default FleetStrikeStage;
