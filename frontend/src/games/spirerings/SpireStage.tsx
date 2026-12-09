/**
 * ProxPlay Spire of Rings 3D stage. Carved stone ring spires stand on a temple plaza inside the shared valley
 * stadium with the robot agent crowd: six Jungle spires in a hexagon for the heats, two Frozen Crystal spires for the
 * semis and one grand Volcanic Sky Temple for the final. Rings turn with eased rotations from the rotate, autorotate and
 * wind events; robot climbers ride them, hop, slide on ice, get shoved, slither down snakes, fall a ring, climb ladders
 * and ropes and walk into the summit chamber. Everything is rebuilt each frame from the server frame plus events by
 * presentation time (SpireModel), so live, replay, pause and seek always agree. A broadcast director cuts between a
 * wide overview and the most exciting spire (climbs, summits, near summit agents, drops).
 */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { GameEvent, SpireKind, SpireStageInfo } from '@vortrix/sim';
import { Stage, type StageApi } from '../../three/Stage';
import { ScreenToneMapping, SmoothDowngrade, Warmup } from '../../three/warmup';
import { BloomVignette } from '../../three/post';
import { useDeviceProfile } from '../../three/env';
import { glowTex } from '../../three/materials';
import { useDisposeLater } from '../common/dispose';
import { Particles, dotTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import { DeferredEnv, FormerSet } from '../common/env';
import type { GameSource } from '../common/source';
import { cleanName } from '../common/hudkit';
import { Stadium, createCrowdBus, matchSeed, type CrowdBus } from '../common/stadium';
import { skyMaterial } from '../common/stadium/fx';
import {
  CARD_HEX, SFL, SP, SpireModel, crestOf, handCards, loadoutSecondary, setFocusBoard, shortName, stageColors, stagesOf, type Pose,
} from './frames';
import { CH_R, H, LEDGE_Y, SPIRE_SCALE, SpireView, StageKit, TILE, baseR, disposeShared, makeShared, phiOf, rMid, ri, ro, yTop, type SpireShared } from './spireKit';
import { ClimberKit, type ClimberPose } from './climberKit';
import { fitDistance, fitReset, fitSites, orbitDir } from './cameraFit';
import { Flames, LOOKS, VenueView, type SpireSite } from './venueView';

const SCALE = 0.82; // climber scale on the spire
const TAU = Math.PI * 2;
const POP_LIFE = 1.5;

/* ---------------------------------------------------------------- arena layout */
interface Plan { boards: number; rings: number; kind: SpireKind }
function plansOf(source: GameSource, stages: SpireStageInfo[]): Plan[] {
  const mode = source.modeId;
  const k0 = stages[0]?.kind ?? 'jungle';
  const r0 = stages[0]?.rings ?? 6;
  if (mode === 'cup36') return [{ boards: 6, rings: 4, kind: 'jungle' }, { boards: 2, rings: 5, kind: 'frozen' }, { boards: 1, rings: 6, kind: 'volcanic' }];
  if (mode === 'cup12') return [{ boards: 2, rings: 5, kind: 'frozen' }, { boards: 1, rings: 6, kind: 'volcanic' }];
  return [{ boards: 1, rings: r0, kind: k0 }];
}
export function sitesOf(boards: number, rings: number, grand: boolean): SpireSite[] {
  // every spire is drawn SPIRE_SCALE times its engine units; spacing keeps a walkable gap between foundations
  const S = SPIRE_SCALE, B = baseR(rings), Bs = B * S;
  if (boards <= 1) return [{ x: 0, z: 0, r: B, scale: S * (grand ? 1.22 : 1) }];
  if (boards === 2) { const d = Bs + 2.8; return [{ x: -d, z: 0, r: B, scale: S }, { x: d, z: 0, r: B, scale: S }]; }
  const Rh = 2 * Bs + 2.6;
  return Array.from({ length: boards }, (_, i) => { const a = Math.PI / 2 + (i * TAU) / boards; return { x: Math.cos(a) * Rh, z: Math.sin(a) * Rh, r: B, scale: S }; });
}
function arenaRadius(plans: Plan[], cup: boolean) {
  let A = 0;
  plans.forEach((p, i) => { for (const s of sitesOf(p.boards, p.rings, cup && i === plans.length - 1)) A = Math.max(A, Math.hypot(s.x, s.z) + s.r * s.scale); });
  return A + 3;
}

/* ---------------------------------------------------------------- canvas sprites */
function textSprite(text: string, col: string, w = 512, h = 128, font = 84) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.font = `900 italic ${font}px "Barlow Condensed", "Arial Narrow", Inter, system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineJoin = 'round'; g.lineWidth = 14; g.strokeStyle = 'rgba(8,6,4,0.92)'; g.strokeText(text, w / 2, h / 2 + 4);
  g.fillStyle = col; g.fillText(text, w / 2, h / 2 + 4);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makeTag(name: string, color: string) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 56;
  const g = c.getContext('2d')!;
  const paint = (col: string) => {
    g.clearRect(0, 0, 256, 56);
    g.fillStyle = 'rgba(7,9,14,0.84)';
    g.beginPath(); g.moveTo(10, 4); g.lineTo(252, 4); g.lineTo(244, 52); g.lineTo(2, 52); g.closePath(); g.fill();
    g.fillStyle = col; g.fillRect(10, 4, 8, 48);
    g.font = '600 26px Inter, system-ui, sans-serif'; g.textBaseline = 'middle';
    let s = shortName(cleanName(name));
    while (g.measureText(s).width > 214 && s.length > 3) s = s.slice(0, -2) + '…';
    const bw = Math.min(252, Math.ceil(g.measureText(s).width) + 40);
    g.clearRect(0, 0, 256, 56);
    g.fillStyle = 'rgba(7,9,14,0.84)';
    g.beginPath(); g.moveTo(10, 4); g.lineTo(bw, 4); g.lineTo(bw - 8, 52); g.lineTo(2, 52); g.closePath(); g.fill();
    g.fillStyle = col; g.fillRect(10, 4, 8, 48);
    g.fillStyle = '#F5F7FA'; g.fillText(s, 28, 29);
    width = bw;
  };
  let width = 256;
  paint(color);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const sp = new THREE.Sprite(mat); sp.renderOrder = 40; sp.scale.set(1.7, 0.37, 1); sp.visible = false;
  sp.center.set(width / 2 / 256, 0.5);
  return { sp, tex, mat, color, repaint: (col: string) => { paint(col); tex.needsUpdate = true; sp.center.set(width / 2 / 256, 0.5); } };
}
type Tag = ReturnType<typeof makeTag>;

function pipTex(v: number) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f6efe0'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#E8B04A'; g.lineWidth = 8; g.strokeRect(4, 4, 120, 120);
  const P: Record<number, [number, number][]> = { 1: [[64, 64]], 2: [[36, 36], [92, 92]], 3: [[34, 34], [64, 64], [94, 94]], 4: [[36, 36], [92, 36], [36, 92], [92, 92]], 5: [[34, 34], [94, 34], [64, 64], [34, 94], [94, 94]], 6: [[36, 30], [92, 30], [36, 64], [92, 64], [36, 98], [92, 98]] };
  g.fillStyle = v === 1 ? '#c8231c' : '#1b1410';
  for (const [x, y] of P[v]) { g.beginPath(); g.arc(x, y, v === 1 ? 17 : 12, 0, TAU); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// BoxGeometry face order +x, -x, +y, -y, +z, -z
const FACE_VAL = [3, 4, 1, 6, 2, 5];
const FACE_NORMAL = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)];
const TO_FRONT = FACE_VAL.map((_, i) => new THREE.Quaternion().setFromUnitVectors(FACE_NORMAL[i], new THREE.Vector3(0, 0, 1)));
const faceQ = (v: number) => TO_FRONT[FACE_VAL.indexOf(v)] ?? TO_FRONT[0];

const POPS: Record<string, { text: string; col: string }> = {
  climb: { text: 'CLIMB', col: '#E8B04A' }, rope: { text: 'ROPE CLIMB', col: '#FFD36A' }, drop: { text: 'DROP', col: '#FF5A4A' }, snake: { text: 'SNAKE', col: '#7BE05A' },
  shove: { text: 'SHOVE', col: '#ffffff' }, pit: { text: 'PIT', col: '#FF9A7A' }, trap: { text: 'SKULL', col: '#FF5A4A' }, fall: { text: 'HOLE', col: '#FF7A2A' },
  crumble: { text: 'CRUMBLE', col: '#FF8A3D' }, shield: { text: 'SHIELD', col: '#7FF0FF' }, key: { text: 'LOCKED', col: '#C9A7FF' }, skip: { text: 'SKIP', col: '#FFB38A' },
  relic_rope: { text: 'ROPE', col: CARD_HEX[1] }, relic_shield: { text: 'SHIELD', col: CARD_HEX[2] }, relic_key: { text: 'KEY', col: CARD_HEX[3] }, relic_null: { text: 'HANDS FULL', col: '#C8D0DC' },
  summit1: { text: 'SUMMIT 1ST', col: '#FFE08A' }, summit2: { text: 'SUMMIT 2ND', col: '#E8ECF2' }, summit3: { text: 'SUMMIT 3RD', col: '#F0B07A' },
  qualify: { text: 'ADVANCES', col: '#3dffb0' }, eliminated: { text: 'OUT', col: '#FF4A5A' }, wind: { text: 'WIND GUST', col: '#E8F4FF' },
};

interface Fx { sparks: ParticlesHandle | null; dust: ParticlesHandle | null; confetti: ParticlesHandle | null }
interface StageSet { info: SpireStageInfo; kit: StageKit; views: SpireView[]; sites: SpireSite[] }

/* ---------------------------------------------------------------- scene controller */
export class SpireArena {
  root = new THREE.Group();
  readonly n: number;
  readonly model: SpireModel;
  readonly kit: ClimberKit;
  readonly A: number;
  readonly cup: boolean;
  plans: Plan[];
  sets = new Map<number, StageSet>();
  venues = new Map<SpireKind, VenueView>();
  cur: StageSet | null = null;
  venue: VenueView | null = null;
  kind: SpireKind = 'jungle';
  focus = 0;
  shake = 0;
  heat: number[] = [0, 0, 0, 0, 0, 0];
  /** world positions per agent (after update), and whether placed */
  pos: THREE.Vector3[];
  shown: boolean[];
  endAt = -1;
  winner = -1;
  private shared: SpireShared;
  private flames = new Flames(320);
  private tags: Tag[];
  private pops: THREE.Sprite[] = [];
  private popTex = new Map<string, THREE.CanvasTexture>();
  private dice: THREE.Mesh[] = [];
  private diceMats: THREE.MeshStandardMaterial[] = [];
  private diceGeo: THREE.BufferGeometry;
  private ropes: { line: THREE.Mesh; mat: THREE.MeshBasicMaterial }[] = [];
  private ropeGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 6, 1, true);
  private winds: THREE.Group[] = [];
  private windMat: THREE.MeshBasicMaterial;
  private windGeo: THREE.BufferGeometry;
  private beams: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }[] = [];
  private beamGeo = new THREE.CylinderGeometry(0.7, 1.1, 1, 24, 1, true);
  private qualRings: THREE.InstancedMesh;
  private colorsStage = -2;
  private colors: string[] = [];
  private sec: string[];
  private v = new THREE.Vector3(); private v2 = new THREE.Vector3(); private q = new THREE.Quaternion(); private e = new THREE.Euler(); private m = new THREE.Matrix4();
  private warm = new THREE.Scene();
  private fxq: { at: number; fire: () => void }[] = [];
  private lastT = 0;
  private cam: THREE.Camera | null = null;
  private poseScratch: ClimberPose = { visible: false, x: 0, y: 0, z: 0, yaw: 0, act: 'idle', u: 0, scale: 1, acting: false, shield: false, skip: false, ground: 0, glow: 0 };
  constructor(private source: GameSource, private fx: Fx, private bus: CrowdBus, public low: boolean) {
    const parts = source.participants;
    this.n = parts.length;
    this.model = new SpireModel(this.n);
    this.cup = source.modeId.startsWith('cup');
    const stages = stagesOf(source);
    this.plans = plansOf(source, stages);
    this.A = arenaRadius(this.plans, this.cup);
    this.colors = parts.map((_, i) => stageColors(source, undefined)[i]);
    this.sec = parts.map((p, i) => loadoutSecondary(p, i));
    this.kit = new ClimberKit(this.n, this.colors, this.sec, parts.map((p) => crestOf(p)), low);
    this.root.add(this.kit.group);
    this.shared = makeShared();
    this.root.add(this.flames.points);
    this.tags = parts.map((p, i) => makeTag(p.name, this.colors[i]));
    for (const t of this.tags) this.root.add(t.sp);
    for (let k = 0; k < 10; k++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false }));
      sp.visible = false; sp.renderOrder = 45; this.pops.push(sp); this.root.add(sp);
    }
    this.diceGeo = new THREE.BoxGeometry(0.62, 0.62, 0.62);
    for (let v = 1; v <= 6; v++) this.diceMats.push(new THREE.MeshStandardMaterial({ map: pipTex(v), roughness: 0.35, metalness: 0.05, emissive: '#3a2a10', emissiveIntensity: 0.25 }));
    const faceMats = FACE_VAL.map((v) => this.diceMats[v - 1]);
    for (let b = 0; b < 6; b++) { const d = new THREE.Mesh(this.diceGeo, faceMats); d.visible = false; d.renderOrder = 30; this.dice.push(d); this.root.add(d); }
    for (let k = 0; k < 6; k++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#ffd36a', transparent: true, opacity: 0.95, toneMapped: false });
      const line = new THREE.Mesh(this.ropeGeo, mat); line.visible = false; line.renderOrder = 12; this.ropes.push({ line, mat }); this.root.add(line);
    }
    this.windGeo = new THREE.TorusGeometry(1, 0.035, 4, 48, Math.PI * 0.7);
    this.windMat = new THREE.MeshBasicMaterial({ color: '#eaf6ff', transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    for (let b = 0; b < 6; b++) {
      const g = new THREE.Group(); g.visible = false;
      for (let k = 0; k < 5; k++) { const m = new THREE.Mesh(this.windGeo, this.windMat); m.rotation.x = Math.PI / 2; g.add(m); }
      this.winds.push(g); this.root.add(g);
    }
    for (let b = 0; b < 6; b++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#ffe08a', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, map: glowStrip() });
      const mesh = new THREE.Mesh(this.beamGeo, mat); mesh.visible = false; mesh.renderOrder = 11; this.beams.push({ mesh, mat }); this.root.add(mesh);
    }
    const qg = new THREE.RingGeometry(0.36, 0.5, 32); qg.rotateX(-Math.PI / 2);
    this.qualRings = new THREE.InstancedMesh(qg, new THREE.MeshBasicMaterial({ color: '#3dffb0', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), this.n);
    this.qualRings.frustumCulled = false; this.qualRings.renderOrder = 4; this.root.add(this.qualRings);
    this.pos = parts.map(() => new THREE.Vector3());
    this.shown = parts.map(() => false);
    // prebuild every known stage (replays know them all)
    stages.forEach((s) => { if (s) this.build(s); });
    if (import.meta.env.DEV) (window as unknown as { __spire?: SpireArena }).__spire = this;
  }
  setCamera(c: THREE.Camera) { this.cam = c; }
  private pending: THREE.Texture[] = [];
  private upTick = 0;
  /** uploads one queued texture every few frames (stage textures are ready before their stage starts) */
  uploadStep(gl: THREE.WebGLRenderer) {
    if (!this.pending.length || ++this.upTick % 4) return;
    const t = this.pending.shift()!;
    try { gl.initTexture(t); } catch { /* uploaded on first use */ }
  }
  prewarm(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    if (!this.warm.children.length) return;
    try { void gl.compileAsync(this.warm, camera, scene); } catch { /* lazy */ }
  }
  sitesFor(info: SpireStageInfo) { return sitesOf(info.boards.length, info.rings, this.cup && info.index === info.of - 1 && info.of > 1); }
  private venueFor(kind: SpireKind, sites: SpireSite[]) {
    let v = this.venues.get(kind);
    if (!v) { v = new VenueView(kind, this.A, sites, this.low); this.venues.set(kind, v); this.warm.add(v.group); this.pending.push(...v.textures); }
    return v;
  }
  private build(info: SpireStageInfo): StageSet {
    const hit = this.sets.get(info.index);
    if (hit) return hit;
    const kit = new StageKit(info, this.low);
    const sites = this.sitesFor(info);
    const views = info.boards.map((_, b) => {
      const v = new SpireView(kit, b, this.shared);
      const s = sites[b] ?? sites[0];
      v.root.position.set(s.x, 0, s.z);
      v.root.scale.setScalar(s.scale);
      // face the centre of the plaza with the summit door side (cosmetic, ring angles are relative)
      v.root.rotation.y = info.boards.length > 1 ? Math.atan2(-s.x, -s.z) : 0;
      v.root.updateMatrixWorld(true);
      return v;
    });
    const set = { info, kit, views, sites };
    this.sets.set(info.index, set);
    this.pending.push(...kit.textures);
    for (const v of views) this.warm.add(v.root);
    this.venueFor(info.kind, sites);
    return set;
  }
  private ensure(stage: number, stages: SpireStageInfo[]) {
    const info = stages[stage];
    if (!info) return;
    if (this.cur && this.cur.info.index === stage) return;
    const set = this.build(info);
    if (this.cur) for (const v of this.cur.views) { this.root.remove(v.root); this.warm.add(v.root); }
    for (const v of set.views) { this.warm.remove(v.root); this.root.add(v.root); }
    this.cur = set;
    const ven = this.venueFor(info.kind, set.sites);
    if (this.venue !== ven) {
      if (this.venue) { this.root.remove(this.venue.group); this.warm.add(this.venue.group); }
      this.warm.remove(ven.group); this.root.add(ven.group);
      this.venue = ven;
    }
    this.kind = info.kind;
    this.focus = 0;
  }

  /* -------------------------------------------- events (fire once, in order): particles and crowd */
  onEvent(e: GameEvent) {
    const b = Number(e.board), p = Number(e.player);
    const team = (s: number) => this.source.participants[s]?.team ?? s;
    const col = new THREE.Color(this.colors[p] ?? '#ffffff');
    const at = this.pos[p] ? this.pos[p].clone() : new THREE.Vector3();
    const burst = (w: THREE.Vector3, c: THREE.Color, n: number, up = 2, spread = 2.2) => this.fx.sparks?.emit({ n, x: w.x, y: w.y + 0.5, z: w.z, jitter: 0.2, spread, up, life: 0.9, lifeVar: 0.4, size: 0.07, gravity: 4, drag: 1.4, color: c.clone().multiplyScalar(1.8), spin: 4 });
    const focused = b === this.focus;
    switch (e.type) {
      case 'climb': case 'rope': {
        this.heat[b] += Number(e.to_ring) >= (this.cur?.info.rings ?? 6) - 1 ? 5 : 3;
        this.fxq.push({ at: e.t + 0.8, fire: () => burst(this.pos[p] ?? at, new THREE.Color('#ffd36a'), 36, 2.6) });
        this.bus.cue('cheer', focused ? 0.55 : 0.35, team(p));
        break;
      }
      case 'drop': {
        this.heat[b] += 3;
        this.fxq.push({ at: e.t + 0.78, fire: () => { const w = this.pos[p] ?? at; this.fx.dust?.emit({ n: 26, x: w.x, y: w.y + 0.05, z: w.z, jitter: 0.35, spread: 1.6, up: 0.8, life: 1.1, lifeVar: 0.4, size: 0.28, size1: 0.8, gravity: -0.3, drag: 2.2, color: new THREE.Color(this.kind === 'frozen' ? '#e8f6ff' : this.kind === 'volcanic' ? '#5a4a44' : '#b8aa88'), colorVar: 0.1, alpha: 0.55 }); this.shake = Math.max(this.shake, focused ? 0.35 : 0.1); } });
        this.bus.cue('gasp', focused ? 0.7 : 0.4);
        break;
      }
      case 'summit': {
        this.heat[b] += 7;
        this.fxq.push({ at: e.t + 1.3, fire: () => {
          const w = this.pos[p] ?? at;
          for (const c of [col, new THREE.Color('#ffe08a'), new THREE.Color('#ffffff')]) this.fx.confetti?.emit({ n: 60, x: w.x, y: w.y + 0.8, z: w.z, jitter: 0.3, spread: 2.6, up: 5, life: 2.4, lifeVar: 0.6, size: 0.08, gravity: 4, drag: 0.9, color: c, colorVar: 0.15, spin: 7 });
        } });
        this.bus.cue('cheer', 0.95, team(p));
        this.bus.cue('applause', 0.7, team(p));
        break;
      }
      case 'shove': this.heat[b] += 1.2; burst(at, new THREE.Color('#ffffff'), 18, 1.2, 1.6); this.bus.cue('gasp', focused ? 0.4 : 0.2); break;
      case 'snake': this.heat[b] += 1.5; this.bus.cue('gasp', focused ? 0.45 : 0.2); break;
      case 'trap': case 'pit': case 'fall': this.heat[b] += 1; burst(at, new THREE.Color('#ff5a4a'), 20, 1); break;
      case 'crumble': this.heat[b] += 1; this.fx.sparks?.emit({ n: 40, x: at.x, y: at.y + 0.1, z: at.z, jitter: 0.3, spread: 1.4, up: 3, life: 1.2, lifeVar: 0.5, size: 0.06, gravity: 2, drag: 1, color: new THREE.Color('#ff7a2a').multiplyScalar(2) }); break;
      case 'relic': this.heat[b] += 0.6; burst(at, new THREE.Color(e.card === 'rope' ? CARD_HEX[1] : e.card === 'shield' ? CARD_HEX[2] : e.card === 'key' ? CARD_HEX[3] : '#c8d0dc'), 24, 2.2, 1.2); break;
      case 'shield': burst(at, new THREE.Color('#7ff0ff'), 30, 1.6); this.bus.cue('cheer', 0.3, team(p)); break;
      case 'wind': this.heat[b] += 2.5; this.bus.cue('gasp', 0.6); this.shake = Math.max(this.shake, 0.25); break;
      case 'move': this.heat[b] += 0.25; break;
      case 'board_end': this.bus.cue('applause', 0.45); break;
      case 'stage': this.bus.cue('applause', 0.5); this.heat.fill(0); break;
      case 'qualify': if (Number(e.board_place) === 1) this.bus.cue('cheer', 0.6, team(p)); break;
      case 'win': {
        this.endAt = e.t; this.winner = p;
        this.bus.cue('victory', 1, team(p));
        this.fxq.push({ at: e.t + 0.3, fire: () => { const w = this.pos[p] ?? at; for (const c of [col, new THREE.Color('#E8B04A'), new THREE.Color('#3FD0B4'), new THREE.Color('#ffffff')]) this.fx.confetti?.emit({ n: 110, x: w.x, y: w.y + 1, z: w.z, jitter: 0.5, spread: 3.4, up: 7, life: 3, lifeVar: 0.8, size: 0.09, gravity: 4, drag: 0.8, color: c, colorVar: 0.15, spin: 7 }); } });
        break;
      }
      default: break;
    }
  }

  private popTexFor(key: string, d: { text: string; col: string }) {
    let t = this.popTex.get(key);
    if (!t) { t = textSprite(d.text, d.col); this.popTex.set(key, t); }
    return t;
  }

  /* -------------------------------------------- per frame */
  update(frame: number[], wall: number, dt: number) {
    const src = this.source, n = this.n, t = src.t;
    if (t < this.lastT - 0.05) { this.fxq.length = 0; this.endAt = -1; this.winner = -1; this.heat.fill(0); }
    this.lastT = t;
    for (let i = this.fxq.length - 1; i >= 0; i--) if (this.fxq[i].at <= t) { this.fxq[i].fire(); this.fxq.splice(i, 1); }
    const stages = stagesOf(src);
    for (const s of stages) if (s && !this.sets.has(s.index)) this.build(s);
    const evs = src.eventsUntilNow();
    if (this.winner < 0) for (let i = evs.length - 1; i >= 0 && i > evs.length - 6; i--) if (evs[i].type === 'win') { this.winner = Number(evs[i].player); this.endAt = evs[i].t; }
    const M = this.model;
    if (!M.update(frame, t, evs, stages)) return;
    this.ensure(M.stage, stages);
    const set = this.cur;
    if (!set) return;
    const info = set.info, R = info.rings;
    if (this.colorsStage !== info.index) {
      this.colorsStage = info.index;
      this.colors = stageColors(src, info);
      this.kit.setColors(this.colors, this.sec);
      this.tags.forEach((tg, i) => { if (tg.color !== this.colors[i]) { tg.color = this.colors[i]; tg.repaint(this.colors[i]); } });
    }
    for (let b = 0; b < 6; b++) this.heat[b] *= Math.exp(-dt / 7);
    // ---- recent events: flares, wind, summit beams, shields, ropes, pops (seek safe scan)
    const flare = [0, 0, 0, 0, 0, 0], wind = [0, 0, 0, 0, 0, 0], beam = [0, 0, 0, 0, 0, 0];
    const shieldAt = new Map<number, number>();
    const ropes: { p: number; e: GameEvent; u: number }[] = [];
    let pi = 0;
    const stageT = M.stageT;
    const popN = new Map<number, number>();
    for (let i = evs.length - 1; i >= 0; i--) {
      const e = evs[i];
      const age = t - e.t;
      if (age < 0) continue;
      if (age > 3.2 || (stageT >= 0 && e.t < stageT - 1e-6 && e.type !== 'win')) break;
      const b = Number(e.board);
      if (e.type === 'climb' || e.type === 'rope') { flare[b] = Math.max(flare[b], 1 - age / 1.8); if (e.type === 'rope' && age < 0.9) ropes.push({ p: Number(e.player), e, u: age / 0.9 }); }
      else if (e.type === 'wind') wind[b] = Math.max(wind[b], age < 1.2 ? 1 - age / 1.2 : 0);
      else if (e.type === 'autorotate') wind[b] = Math.max(wind[b], age < 0.6 ? 0.35 * (1 - age / 0.6) : 0);
      else if (e.type === 'summit') { beam[b] = Math.max(beam[b], age < 3 ? Math.sin(Math.min(1, age / 3) * Math.PI) : 0); flare[b] = Math.max(flare[b], 1 - age / 2.5); }
      else if (e.type === 'shield' && age < 1.2) shieldAt.set(Number(e.player), age);
      // pops
      if (pi < this.pops.length && age < POP_LIFE) {
        let key = e.type as string;
        if (e.type === 'relic') key = `relic_${e.card ?? 'null'}`;
        if (e.type === 'summit') key = `summit${Math.min(3, Number(e.order))}`;
        if (e.type === 'trap' && e.effect === 'skip') key = 'trap';
        const d = POPS[key];
        const anchorP = e.type === 'shove' ? (e.victims as number[])[0] : Number(e.player);
        if (d && anchorP >= 0 && this.shown[anchorP] && (e.type !== 'wind')) {
          const pw = this.pos[anchorP];
          const sp = this.pops[pi++];
          const mat = sp.material as THREE.SpriteMaterial;
          const tex = this.popTexFor(key, d);
          if (mat.map !== tex) { mat.map = tex; mat.needsUpdate = true; }
          const k = age / POP_LIFE, popIn = Math.min(1, age / 0.12);
          const big = (b === this.focus ? 1 : 0.8) * (e.type === 'summit' ? 1.4 : 1) * (set.views[b]?.root.scale.x ?? 1);
          sp.visible = true;
          const stack = popN.get(anchorP) ?? 0; popN.set(anchorP, stack + 1);
          sp.position.set(pw.x, pw.y + (1.55 + k * 0.7 + stack * 0.62) * (set.views[b]?.root.scale.x ?? 1), pw.z);
          sp.scale.set(2.2 * big * (0.7 + 0.3 * popIn), 0.55 * big * (0.7 + 0.3 * popIn), 1);
          mat.opacity = Math.min(1, (1 - k) * 2.4);
        }
      }
    }
    for (; pi < this.pops.length; pi++) this.pops[pi].visible = false;
    if (M.phase === SP.Ended && this.winner >= 0) { const wb = M.poses[this.winner].board; if (wb >= 0) beam[wb] = Math.max(beam[wb], 0.75 + 0.25 * Math.sin(wall * 2.4)); }
    // ---- rings
    set.views.forEach((V, b) => {
      const B = M.boards[b];
      V.update(B.offD, B.offI, B.locked, B.spent, wall, beam[b]);
    });
    // ---- agents
    const counts = new Map<number, number[]>();
    for (let s = 0; s < n; s++) {
      const P = M.poses[s];
      if (P.board < 0 || P.act !== 'idle' || P.ring >= R) continue;
      const key = P.board * 1000 + P.ring * 20 + (((Math.round(P.tile) % 12) + 12) % 12);
      const a = counts.get(key); if (a) a.push(s); else counts.set(key, [s]);
    }
    const slotIn = new Map<number, [number, number]>();
    for (const list of counts.values()) list.forEach((s, j) => slotIn.set(s, [j, list.length]));
    const ended = M.phase === SP.Ended;
    const results = M.phase === SP.Results;
    let qi = 0;
    for (let s = 0; s < n; s++) {
      const P = M.poses[s];
      const pose = this.poseScratch;
      const V = P.board >= 0 ? set.views[P.board] : undefined;
      if (!V || (P.flags & SFL.Eliminated && !results)) { pose.visible = false; this.kit.pose(s, pose, wall); this.shown[s] = false; this.tags[s].sp.visible = false; continue; }
      this.place(s, P, V, R, pose, wall, slotIn.get(s), ended && s === this.winner);
      pose.acting = M.boards[P.board].actor === s && (M.phase === SP.Roll || M.phase === SP.Move) && P.act === 'idle';
      pose.skip = (P.flags & SFL.Skip) > 0 && P.act === 'idle';
      const sh = shieldAt.get(s);
      pose.shield = sh !== undefined;
      this.kit.pose(s, pose, wall);
      this.pos[s].set(pose.x, pose.y, pose.z);
      this.shown[s] = pose.visible;
      if (results && (P.flags & SFL.Qualified) && pose.visible) {
        this.m.compose(this.v.set(pose.x, pose.ground + 0.03, pose.z), this.q.identity(), this.v2.setScalar(pose.scale * (1.1 + 0.1 * Math.sin(wall * 5))));
        this.qualRings.setMatrixAt(qi++, this.m);
      }
    }
    this.qualRings.count = qi;
    this.qualRings.instanceMatrix.needsUpdate = true;
    this.kit.commit();
    // ---- name tags (featured spire only, near enough)
    const cam = this.cam;
    for (let s = 0; s < n; s++) {
      const tg = this.tags[s];
      const P = M.poses[s];
      let show = this.shown[s] && P.board === this.focus && !!cam && !(ended && s !== this.winner) && !(results && (P.flags & SFL.Summited) && P.act === 'idle');
      if (show && cam) {
        const sc = set.views[P.board]?.root.scale.x ?? 1;
        const d = cam.position.distanceTo(this.pos[s]);
        show = d < 34 * sc;
        if (show) {
          const k = Math.max(0.55, Math.min(1.6, d / (16 * sc))) * sc;
          tg.sp.position.set(this.pos[s].x, this.pos[s].y + 1.3 * sc + 0.25 * k, this.pos[s].z);
          tg.sp.scale.set(1.7 * k, 0.37 * k, 1);
        }
      }
      tg.sp.visible = show;
    }
    // ---- dice above the acting agent of each board
    for (let b = 0; b < 6; b++) {
      const d = this.dice[b];
      const B = M.boards[b];
      d.visible = false;
      if (b >= set.views.length || B.actor < 0 || !this.shown[B.actor]) continue;
      // the latest roll on this board
      let roll: GameEvent | null = null, moved = false;
      for (let i = evs.length - 1; i >= 0; i--) {
        const e = evs[i]; if (t - e.t > 6) break;
        if (Number(e.board) !== b) continue;
        if (e.type === 'move' && Number(e.player) === B.actor) moved = true;
        if (e.type === 'roll') { roll = e; break; }
      }
      if (!roll || moved || Number(roll.player) !== B.actor) continue;
      const age = t - roll.t, sec = Number(roll.sec) || 1;
      const w = this.pos[B.actor];
      const sc = set.views[b].root.scale.x;
      const tumble = Math.max(0, 1 - age / (sec * 0.55));
      d.visible = true;
      d.position.set(w.x, w.y + (1.95 + Math.abs(Math.sin(age * 9)) * 0.5 * tumble) * sc, w.z);
      d.scale.setScalar(sc * (b === this.focus ? 1 : 0.85));
      if (tumble > 0 && cam) {
        this.e.set(age * 11 + b, age * 7, age * 9);
        d.quaternion.setFromEuler(this.e);
      } else if (cam) {
        d.quaternion.copy(cam.quaternion).multiply(faceQ(Number(roll.die)));
      }
    }
    // ---- rope lines
    ropes.slice(0, this.ropes.length).forEach((r, k) => {
      const Rp = this.ropes[k];
      const V = set.views[Number(r.e.board)];
      if (!V) return;
      const fr = Number(r.e.from_ring), tile = Number(r.e.from_tile);
      const topR = ri(R, fr) + 0.12;
      V.spot(fr + 0, tile, this.v, topR); this.v.y = V.root.position.y + (yTop(fr + 1) + 0.25) * V.root.scale.y;
      const hand = this.pos[r.p].clone(); hand.y += 0.9 * V.root.scale.y;
      const len = this.v.distanceTo(hand);
      Rp.line.visible = true;
      Rp.line.position.copy(this.v).add(hand).multiplyScalar(0.5);
      Rp.line.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), this.v2.copy(this.v).sub(hand).normalize());
      Rp.line.scale.set(V.root.scale.x, len, V.root.scale.x);
      Rp.mat.opacity = 0.95 * Math.min(1, (1 - r.u) * 4);
    });
    for (let k = ropes.length; k < this.ropes.length; k++) this.ropes[k].line.visible = false;
    // ---- wind swirls, summit beams, torch flames
    for (let b = 0; b < 6; b++) {
      const g = this.winds[b], V = set.views[b];
      g.visible = !!V && wind[b] > 0.01;
      if (g.visible && V) {
        g.position.copy(V.root.position);
        g.children.forEach((c, k) => {
          const rr = (ro(R, Math.min(R - 1, k)) + 0.9) * V.root.scale.x;
          c.position.y = (yTop(Math.min(R - 1, k)) - 0.3) * V.root.scale.y;
          c.scale.setScalar(rr);
          c.rotation.z = wall * (4 + k) * (k % 2 ? -1 : 1);
        });
        this.windMat.opacity = 0.65 * Math.max(...wind);
      }
      const Bm = this.beams[b];
      Bm.mesh.visible = !!V && beam[b] > 0.01;
      if (Bm.mesh.visible && V) {
        const top = yTop(R - 1) + 2.6;
        Bm.mesh.position.set(V.root.position.x, (top + 9) * V.root.scale.y, V.root.position.z);
        Bm.mesh.scale.set(V.root.scale.x, 18 * V.root.scale.y, V.root.scale.x);
        Bm.mat.opacity = 0.55 * beam[b];
      }
    }
    let fi = 0;
    set.views.forEach((V, b) => {
      const sc = V.root.scale.x, f = Math.max(0, flare[b]);
      for (const p of set.kit.torchPoints()) { this.v.copy(p).applyMatrix4(V.root.matrixWorld); this.flames.set(fi++, this.v.x, this.v.y, this.v.z, f); }
      if (!this.low || b === this.focus) for (const rt of set.kit.ringTorches()) {
        const a = V.angle[rt.ring];
        const c = Math.cos(a), s2 = Math.sin(a);
        this.v.set(rt.p.x * c + rt.p.z * s2, rt.p.y, -rt.p.x * s2 + rt.p.z * c).applyMatrix4(V.root.matrixWorld);
        this.flames.set(fi++, this.v.x, this.v.y, this.v.z, f * 0.8);
      }
      void sc;
    });
    for (const p of this.venue?.braziers ?? []) this.flames.set(fi++, p.x, p.y, p.z, 0.4);
    this.flames.commit(fi, wall, this.kind === 'frozen', set.views[0]?.root.scale.x ?? 1);
    this.venue?.update(wall);
    // ---- crowd tension: agents near the summit on unfinished boards
    let best = 0;
    for (let s = 0; s < n; s++) { const P = M.poses[s]; if (P.board >= 0 && !(P.flags & SFL.Summited)) best = Math.max(best, P.ring / Math.max(1, R - 1)); }
    this.bus.setTension(ended ? 0 : M.phase === SP.Results ? 0.2 : Math.min(1, 0.15 + best * 0.7));
    this.shake = Math.max(0, this.shake - dt * 1.5);
    setFocusBoard(src, this.focus);
  }

  /** world pose of one climber from its board pose */
  private place(s: number, P: Pose, V: SpireView, R: number, out: ClimberPose, wall: number, share: [number, number] | undefined, champion: boolean) {
    const sc = V.root.scale.x;
    out.visible = true; out.u = P.u; out.scale = SCALE * sc; out.glow = 0;
    out.act = P.act;
    const local = this.v;
    const angleOf = (ring: number, tile: number) => (V.angle[Math.min(R - 1, ring)] ?? 0) + phiOf(tile);
    const toWorld = () => { local.applyMatrix4(V.root.matrixWorld); out.x = local.x; out.y = local.y; out.z = local.z; };
    const facing = (a: number) => a + V.root.rotation.y;
    if (P.ring >= R && P.act === 'idle') {
      // summit ledge around the chamber dome, by summit order
      const a = angleOf(R - 1, this.cur!.info.door) + ((P.place || 1) - 2) * 0.62;
      local.set(Math.sin(a) * (CH_R + 0.08), yTop(R - 1) + LEDGE_Y, Math.cos(a) * (CH_R + 0.08));
      toWorld();
      out.yaw = facing(a); out.ground = out.y; out.act = champion ? 'cheer' : 'cheer';
      out.scale = SCALE * sc * 0.82;
      return;
    }
    switch (P.act) {
      case 'idle': case 'hop': case 'slide': case 'shoved': case 'snake': {
        let tile = P.tile, rad = rMid(R, P.ring);
        if (share && share[1] > 1) {
          const [j, c] = share;
          const off = (j - (c - 1) / 2) * 0.36;
          tile += off / (rad * TILE);
          rad += (j % 2 ? -1 : 1) * 0.16;
        }
        const a = angleOf(P.ring, tile);
        const lift = P.act === 'hop' ? Math.sin(P.u * Math.PI) * 0.5 : P.act === 'shoved' ? Math.sin(P.u * Math.PI) * 0.18 : 0;
        local.set(Math.sin(a) * rad, yTop(P.ring) + lift, Math.cos(a) * rad);
        toWorld();
        out.ground = V.root.position.y + yTop(P.ring) * sc;
        if (P.act === 'idle') {
          out.yaw = facing(a) + Math.sin(wall * 0.3 + s) * 0.35;
          if (P.flags & SFL.Skip) out.act = 'dazed';
        } else {
          // tangent of travel: +tile turns phi negative
          const dir = P.act === 'snake' ? -P.dir : P.dir;
          out.yaw = facing(a) - (Math.PI / 2) * dir;
          if (P.act === 'snake') out.yaw += Math.PI;
        }
        return;
      }
      case 'climb': case 'rope': {
        const a = angleOf(P.ring, P.tile);
        const r0 = rMid(R, P.ring), rb = ri(R, P.ring) + 0.62, rt = ri(R, P.ring) + 0.3, r1 = rMid(R, P.ring2);
        const y0 = yTop(P.ring), y1 = yTop(P.ring2);
        let rad: number, y: number, yaw = facing(a) + Math.PI;
        const u = P.u;
        if (u < 0.15) { const k = u / 0.15; rad = r0 + (rb - r0) * k; y = y0; out.act = 'hop'; out.u = k * 0.5; }
        else if (u < 0.82) { const k = (u - 0.15) / 0.67; rad = rb + (rt - rb) * k; y = y0 + (y1 - y0 + 0.05) * k; out.u = k; }
        else { const k = (u - 0.82) / 0.18; rad = rt + (r1 - rt) * k; y = y1 + Math.sin(k * Math.PI) * 0.25; out.act = 'hop'; out.u = k; yaw = facing(a) + Math.PI * (1 - k); }
        local.set(Math.sin(a) * rad, y, Math.cos(a) * rad);
        toWorld();
        out.yaw = yaw; out.ground = NaN;
        return;
      }
      case 'drop': {
        const a = angleOf(P.ring, P.tile);
        const r0 = rMid(R, P.ring), re = ro(R, P.ring) + 0.25, r1 = rMid(R, P.ring2);
        const y0 = yTop(P.ring), y1 = yTop(P.ring2);
        const u = P.u;
        let rad: number, y: number;
        if (u < 0.22) { const k = u / 0.22; rad = r0 + (re - r0) * k; y = y0 + Math.sin(k * Math.PI) * 0.2; }
        else if (u < 0.85) { const k = (u - 0.22) / 0.63; rad = re + (r1 - re) * Math.min(1, k * 1.3); y = y0 + 0.1 - (y0 - y1 + 0.1) * k * k; }
        else { rad = r1; y = y1; }
        local.set(Math.sin(a) * rad, y, Math.cos(a) * rad);
        toWorld();
        out.yaw = facing(a); out.ground = u > 0.6 ? V.root.position.y + y1 * sc : NaN;
        return;
      }
      case 'summit': {
        const a = angleOf(R - 1, P.tile);
        const u = P.u;
        if (u < 0.5) {
          const k = u / 0.5;
          const rad = rMid(R, R - 1) + (CH_R + 0.1 - rMid(R, R - 1)) * k;
          local.set(Math.sin(a) * rad, yTop(R - 1), Math.cos(a) * rad); toWorld();
          out.yaw = facing(a) + Math.PI; out.ground = V.root.position.y + yTop(R - 1) * sc;
          out.scale = SCALE * sc * (k > 0.8 ? 1 - (k - 0.8) * 2.5 : 1);
        } else if (u < 0.72) { out.visible = false; out.ground = NaN; }
        else {
          const k = (u - 0.72) / 0.28;
          const b = a + ((P.place || 1) - 2) * 0.62;
          local.set(Math.sin(b) * (CH_R + 0.08), yTop(R - 1) + LEDGE_Y - (1 - k) * 0.6, Math.cos(b) * (CH_R + 0.08)); toWorld();
          out.yaw = facing(b); out.ground = out.y; out.act = 'cheer'; out.scale = SCALE * sc * 0.82;
        }
        return;
      }
    }
  }

  dispose() {
    for (const s of this.sets.values()) s.kit.dispose();
    for (const v of this.venues.values()) v.dispose();
    disposeShared(this.shared);
    this.kit.dispose(); this.flames.dispose();
    for (const t of this.tags) { t.tex.dispose(); t.mat.dispose(); }
    for (const p of this.pops) (p.material as THREE.Material).dispose();
    this.popTex.forEach((t) => t.dispose());
    this.diceGeo.dispose(); this.diceMats.forEach((m) => { m.map?.dispose(); m.dispose(); });
    this.ropeGeo.dispose(); this.ropes.forEach((r) => r.mat.dispose());
    this.windGeo.dispose(); this.windMat.dispose();
    this.beamGeo.dispose(); this.beams.forEach((b) => { b.mat.map?.dispose(); b.mat.dispose(); });
    this.qualRings.geometry.dispose(); (this.qualRings.material as THREE.Material).dispose();
  }
}

function glowStrip() {
  const c = document.createElement('canvas'); c.width = 4; c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.75, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,1)');
  g.fillStyle = gr; g.fillRect(0, 0, 4, 128);
  return new THREE.CanvasTexture(c);
}

/* ---------------------------------------------------------------- React glue */
interface World { frame: number[]; kind: SpireKind }
function Rig({ source, world, fx, onEvent, timeScale, bus, arenaRef, low }: {
  source: GameSource; world: World; fx: Fx; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>;
  timeScale: { current: number }; bus: CrowdBus; arenaRef: React.MutableRefObject<SpireArena | null>; low: boolean;
}) {
  const arena = useMemo(() => new SpireArena(source, fx, bus, low), [source, fx, bus]); // eslint-disable-line react-hooks/exhaustive-deps
  useDisposeLater(() => arena.dispose(), [arena]);
  arenaRef.current = arena;
  const camera = useThree((s) => s.camera), gl = useThree((s) => s.gl), scene = useThree((s) => s.scene);
  arena.setCamera(camera);
  useEffect(() => { const a = window.setTimeout(() => arena.prewarm(gl, scene, camera), 1500); return () => window.clearTimeout(a); }, [arena, gl, scene, camera]);
  useFrame((st, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    timeScale.current = Math.max(0.05, source.rate || 0.0001);
    for (const e of source.drainEvents()) { onEvent.current?.(e); arena.onEvent(e); }
    arena.update(world.frame, st.clock.elapsedTime, Math.min(0.05, rdt));
    arena.uploadStep(st.gl);
    world.kind = arena.kind;
  });
  return <primitive object={arena.root} />;
}

/** per stage sky over the stadium's own dome (drawn after it, same far depth) */
const SKIES: Record<SpireKind, { top: string; hor: string; glow: string; stars: number }> = {
  jungle: { top: '#3a6a62', hor: '#f2c88a', glow: '#ffe2a0', stars: 0 },
  frozen: { top: '#040a1c', hor: '#1d3a5a', glow: '#8ff0ff', stars: 0.9 },
  volcanic: { top: '#140608', hor: '#6a2010', glow: '#ff7a2a', stars: 0.25 },
};
function SkyDome({ world }: { world: World }) {
  const mesh = useMemo(() => {
    const th = SKIES[world.kind];
    const m = new THREE.Mesh(new THREE.SphereGeometry(470, 32, 16), skyMaterial({ sky: { top: th.top, horizon: th.hor, glow: th.glow, stars: th.stars } } as unknown as Parameters<typeof skyMaterial>[0]));
    m.renderOrder = -9; m.frustumCulled = false;
    return m;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useDisposeLater(() => { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); }, [mesh]);
  const c = useMemo(() => new THREE.Color(), []);
  useFrame((st) => {
    const u = (mesh.material as THREE.ShaderMaterial).uniforms, th = SKIES[world.kind];
    u.uTop.value.lerp(c.set(th.top), 0.05); u.uHor.value.lerp(c.set(th.hor), 0.05); u.uGlow.value.lerp(c.set(th.glow), 0.05);
    u.uStars.value += (th.stars - u.uStars.value) * 0.05; u.uTime.value = st.clock.elapsedTime;
  });
  return <primitive object={mesh} />;
}

function StageLights({ world }: { world: World }) {
  const scene = useThree((s) => s.scene), camera = useThree((s) => s.camera);
  const amb = useRef<THREE.AmbientLight>(null), key = useRef<THREE.DirectionalLight>(null), rim = useRef<THREE.DirectionalLight>(null), hemi = useRef<THREE.HemisphereLight>(null);
  const c = useMemo(() => new THREE.Color(), []);
  useFrame(() => {
    const L = LOOKS[world.kind];
    if (amb.current) { amb.current.intensity += (L.amb - amb.current.intensity) * 0.06; amb.current.color.lerp(c.set(L.ambColor), 0.06); }
    if (key.current) { key.current.intensity += (L.key - key.current.intensity) * 0.06; key.current.color.lerp(c.set(L.keyColor), 0.06); }
    if (rim.current) rim.current.color.lerp(c.set(L.rim), 0.06);
    if (hemi.current) { hemi.current.color.lerp(c.set(L.hemiTop), 0.06); hemi.current.groundColor.lerp(c.set(L.hemiBottom), 0.06); }
    scene.environmentIntensity += (L.env - scene.environmentIntensity) * 0.06;
    if (scene.fog instanceof THREE.Fog) { scene.fog.color.lerp(c.set(L.fog), 0.06); // the fog keeps its depth relative to the camera, so the far overview of the big spires stays crisp
      const cd = camera.position.length();
      const fn = Math.max(L.fogNear, cd * 0.9), ff = Math.max(L.fogFar, cd * 2.4);
      scene.fog.near += (fn - scene.fog.near) * 0.06; scene.fog.far += (ff - scene.fog.far) * 0.06;
    }
    if (scene.background instanceof THREE.Color) scene.background.lerp(c.set(L.bg), 0.06);
  });
  return (
    <>
      <ambientLight ref={amb} intensity={0.5} color="#f2e6c8" />
      <directionalLight ref={key} position={[-40, 70, 30]} intensity={2.4} color="#ffe0a8" />
      <directionalLight ref={rim} position={[50, 22, -45]} intensity={1.1} color="#7fe0b0" />
      <hemisphereLight ref={hemi} args={['#bfe0c8', '#3a3020', 0.5]} />
    </>
  );
}

/* ---------------------------------------------------------------- camera director */
type Shot = 'wide' | 'spire' | 'action';
function Director({ mode, follow, arenaRef, source }: { mode: string; follow: number | null; arenaRef: React.MutableRefObject<SpireArena | null>; source: GameSource }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({
    p: new THREE.Vector3(0, 40, 60), l: new THREE.Vector3(0, 4, 0), init: false, orbit: 0.4, shot: 'wide' as Shot, until: 0, board: 0, count: 0,
    lastStage: -1, lastPhase: -1, side: 0, actionP: -1, seen: -1, tp: new THREE.Vector3(), tl: new THREE.Vector3(), fov: 42, swing: 0, dir: new THREE.Vector3(), look: new THREE.Vector3(),
  });
  useFrame((st, rdt) => {
    const pin = import.meta.env.DEV ? (window as unknown as { __camPin?: { p: number[]; l: number[]; fov?: number } }).__camPin : undefined;
    if (pin) { camera.position.set(pin.p[0], pin.p[1], pin.p[2]); camera.lookAt(pin.l[0], pin.l[1], pin.l[2]); if (pin.fov && camera.fov !== pin.fov) { camera.fov = pin.fov; camera.updateProjectionMatrix(); } return; }
    if (mode === 'free') return;
    const A = arenaRef.current;
    if (!A || !A.cur) return;
    const c = cur.current;
    const dt = Math.min(0.05, rdt);
    const wall = st.clock.elapsedTime;
    const aspect = size.width / Math.max(1, size.height);
    const portrait = aspect < 0.95;
    const set = A.cur, M = A.model, R = set.info.rings, nb = set.views.length;
    const phase = M.phase, t = source.t;
    if (M.stage !== c.lastStage) { c.lastStage = M.stage; c.shot = 'wide'; c.until = wall + 3; c.board = 0; c.init = false; c.count = 0; }
    if (phase !== c.lastPhase) { c.lastPhase = phase; }
    let px = 0, py = 0, pz = 0, lx = 0, ly = 3, lz = 0, k = 1.6, fov = 42;
    const spireTop = (b: number) => { const V = set.views[b]; return (yTop(R - 1) + 4.9) * (V?.root.scale.y ?? 1); };
    /** camera distance along (ang, elev) from the look point that keeps the given spires fully in frame */
    const fitFrom = (boards: number[] | null, ang: number, elev: number, f: number, mx: number, yLo: number, yHi: number) => {
      fitReset();
      if (boards) fitSites(boards.map((b) => set.sites[b] ?? set.sites[0]), (i) => spireTop(boards[i]));
      else fitSites(set.sites, spireTop);
      orbitDir(c.dir, ang, elev);
      return fitDistance(c.look.set(lx, ly, lz), c.dir, f, aspect, mx, yLo, yHi);
    };
    const place = (d: number) => { px = lx + c.dir.x * d; py = ly + c.dir.y * d; pz = lz + c.dir.z * d; };
    const agentAngle = (p: number, b: number) => { const V = set.views[b] ?? set.views[0]; const w = A.pos[p]; return Math.atan2(w.x - V.root.position.x, w.z - V.root.position.z); };
    const wide = (speed = 0.04, zoom = 1) => {
      c.orbit += dt * speed;
      fov = portrait ? 50 : 42;
      lx = 0; ly = nb > 1 ? spireTop(0) * 0.1 : spireTop(0) * 0.4; lz = 0;
      place(fitFrom(null, c.orbit, portrait ? (nb > 1 ? 0.95 : 0.72) : nb > 1 ? 0.6 : 0.36, fov, 0.94, portrait ? -0.46 : -0.78, portrait ? 0.36 : 0.8) * zoom);
      k = 1.2;
    };
    // pick a board to feature (auto and spire modes)
    const pickBoard = () => {
      let best = 0, bv = -1;
      for (let b = 0; b < nb; b++) {
        let lead = 0;
        for (let s = 0; s < A.n; s++) { const P = M.poses[s]; if (P.board === b && !(P.flags & SFL.Summited)) lead = Math.max(lead, P.ring); }
        const active = M.boards[b].actor >= 0 ? 1 : 0;
        const v = A.heat[b] + lead * 0.8 + active * 0.5 + (b === c.board ? 0.6 : 0);
        if (v > bv) { bv = v; best = b; }
      }
      return best;
    };
    if (mode === 'overview') { wide(); }
    else if (mode === 'follow' && follow != null && follow >= 0 && follow < A.n && A.shown[follow]) {
      const P = M.poses[follow]; const b = Math.max(0, P.board);
      A.focus = b;
      const w = A.pos[follow];
      const ang = agentAngle(follow, b) + 0.35;
      const V = set.views[b];
      const dist = (ro(R, Math.max(0, Math.min(R - 1, P.ring))) + 6.5) * V.root.scale.x * (portrait ? 1.4 : 1);
      lx = w.x; ly = w.y + 0.6; lz = w.z;
      px = V.root.position.x + Math.sin(ang) * dist; pz = V.root.position.z + Math.cos(ang) * dist; py = w.y + dist * 0.4;
      k = 2.2; fov = 40;
    } else {
      const ended = phase === SP.Ended && A.winner >= 0 && A.shown[A.winner];
      if (ended) {
        c.orbit += dt * 0.18;
        const w = A.pos[A.winner];
        const b = Math.max(0, M.poses[A.winner].board);
        const V = set.views[b];
        A.focus = b;
        const d = 10.5 * V.root.scale.x * (portrait ? 1.6 : 1);
        const ang = agentAngle(A.winner, b) + Math.sin(c.orbit) * 0.5;
        lx = w.x; ly = w.y + 0.3; lz = w.z;
        px = V.root.position.x + Math.sin(ang) * d; pz = V.root.position.z + Math.cos(ang) * d; py = w.y + d * 0.3;
        k = 1.6; fov = 40;
      } else if (phase === SP.Intro) {
        const u = Math.min(1, Math.max(0, (t - M.stageT) / 4));
        wide(0.12, 1.35 - u * 0.35);
        k = 1.3;
      } else if (phase === SP.Results) {
        if (nb > 1) wide();
        else wide(0.1, 0.96);
      } else {
        // live race: director
        if (mode === 'spire' || nb === 1) {
          if (wall > c.until || c.shot === 'wide') { c.board = nb === 1 ? 0 : pickBoard(); c.shot = 'spire'; c.until = wall + 6 + (nb > 1 ? 1 : 3); c.init = c.init && nb === 1; }
        } else if (wall > c.until) {
          c.count++;
          if (c.shot !== 'wide' && c.count % 3 === 0) { c.shot = 'wide'; c.until = wall + 4.5; }
          else { const nbB = pickBoard(); if (nbB !== c.board) c.init = false; c.board = nbB; c.shot = 'spire'; c.until = wall + 6.5; }
        }
        // a big moment on the featured board: tighten on it
        const evs = source.eventsUntilNow();
        for (let i = evs.length - 1; i >= 0; i--) {
          const e = evs[i];
          if (t - e.t > 0.4) break;
          if (e.t <= c.seen) break;
          if ((e.type === 'climb' || e.type === 'rope' || e.type === 'drop' || e.type === 'summit') && (Number(e.board) === c.board || (nb > 1 && e.type === 'summit' && c.shot === 'wide'))) {
            c.seen = e.t; c.shot = 'action'; c.actionP = Number(e.player); c.board = Number(e.board); c.until = wall + (e.type === 'summit' ? 3.4 : 2.6);
            break;
          }
        }
        if (c.shot === 'action' && (c.actionP < 0 || !A.shown[c.actionP]) && wall < c.until && M.poses[c.actionP]?.act !== 'summit') { c.shot = 'spire'; }
        A.focus = c.board;
        if (c.shot === 'wide') wide();
        else {
          const b = c.board, V = set.views[b] ?? set.views[0];
          const sc = V.root.scale.x;
          const actor = M.boards[b].actor;
          let subj = c.shot === 'action' ? c.actionP : actor;
          if (subj < 0 || !A.shown[subj]) { let bestR = -1; for (let s = 0; s < A.n; s++) { const P = M.poses[s]; if (P.board === b && A.shown[s] && P.ring > bestR) { bestR = P.ring; subj = s; } } }
          const w = subj >= 0 ? A.pos[subj] : V.root.position;
          const target = subj >= 0 ? agentAngle(subj, b) : 0;
          let da = target - c.swing; while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
          c.swing += da * Math.min(1, dt * 0.9);
          if (c.shot === 'action') {
            const P = M.poses[subj];
            const dist = (ro(R, Math.max(0, Math.min(R - 1, P?.ring ?? 0))) + 6.8) * sc * (portrait ? 1.35 : 1);
            lx = w.x; ly = w.y + 0.5; lz = w.z;
            px = V.root.position.x + Math.sin(c.swing + 0.32) * dist; pz = V.root.position.z + Math.cos(c.swing + 0.32) * dist; py = w.y + dist * 0.36;
            k = 2.4; fov = 40;
          } else {
            // the whole featured spire fills the frame, from the summit crown down to its foundation
            const s0 = V.root.position, ang = c.swing + 0.42 + Math.sin(wall * 0.07) * 0.15;
            fov = portrait ? 46 : 40;
            lx = s0.x; ly = spireTop(b) * (portrait ? 0.4 : 0.36); lz = s0.z;
            place(fitFrom([b], ang, portrait ? 0.62 : 0.5, fov, 0.9, portrait ? -0.46 : -0.78, portrait ? 0.5 : 0.8));
            k = 1.5;
          }
        }
      }
    }
    const P = c.tp.set(px, py, pz), Lk = c.tl.set(lx, ly, lz);
    if (!c.init) { c.p.copy(P); c.l.copy(Lk); c.init = true; }
    c.p.lerp(P, 1 - Math.exp(-dt * k));
    c.l.lerp(Lk, 1 - Math.exp(-dt * k * 1.3));
    camera.position.copy(c.p);
    if (camera.position.y < 1.2) camera.position.y = 1.2;
    const sh = A.shake;
    if (sh > 0.01) { const tt = wall * 37; camera.position.x += Math.sin(tt) * sh * 0.25; camera.position.y += Math.cos(tt * 1.3) * sh * 0.2; }
    camera.lookAt(c.l);
    c.fov += (fov - c.fov) * Math.min(1, dt * 2.5);
    if (Math.abs(camera.fov - c.fov) > 0.05) { camera.fov = c.fov; camera.updateProjectionMatrix(); }
  });
  return null;
}

const FORMERS = [
  { intensity: 2.2, color: '#fff4e0', position: [0, 9, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [10, 10, 1] as [number, number, number] },
  { intensity: 1.2, color: '#E8B04A', position: [-9, 3, 4] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
  { intensity: 1.0, color: '#3FD0B4', position: [9, 3, -4] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
];

/**
 * The stadium keeps one venue for the whole match (a rebuild at a stage cut would stall the page): championships sit in
 * the neutral Temple Valley terraces, single spire matches in their spire's own venue. The sky, fog and light follow
 * the stage (SkyDome, StageLights).
 */
function StadiumFor({ bus, kind, cup, seed, A, colors, muted, lite }: { bus: CrowdBus; kind: SpireKind; cup: boolean; seed: number; A: number; colors: string[]; muted: boolean; lite: boolean }) {
  const bounds = useMemo(() => ({ w: 2 * A + 6, d: 2 * A + 6 }), [A]);
  const venue = cup ? 'temple-valley' : kind === 'jungle' ? 'jungle-spire' : kind === 'frozen' ? 'frozen-spire' : 'volcanic-temple';
  // the crowd keeps its size while the plaza grows with the big spires, so the spires tower over the stands
  return <Stadium bus={bus} game="spirerings" venue={venue} seed={seed} layout="bowl" bounds={bounds} scale={Math.max(1.05, Math.min(1.7, A / SPIRE_SCALE / 15))} teamColors={colors} muted={muted} lite={lite} />;
}

export function SpireStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#0b0d0a' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/spirerings.jpg" label="Raising the spire" />}>
      {(stage) => <SpireCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function SpireCanvas({ source, camera, follow, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const stages0 = stagesOf(source);
  const world = useMemo<World>(() => ({ frame: [], kind: stages0[0]?.kind ?? 'jungle' }), [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const sparksRef = useRef<ParticlesHandle>(null), dustRef = useRef<ParticlesHandle>(null), confRef = useRef<ParticlesHandle>(null);
  const fx = useMemo<Fx>(() => ({ get sparks() { return sparksRef.current; }, get dust() { return dustRef.current; }, get confetti() { return confRef.current; } }) as Fx, []);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const tex = useMemo(() => dotTex(), []);
  const bus = useMemo(() => createCrowdBus(), [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const arenaRef = useRef<SpireArena | null>(null);
  const seed = useMemo(() => matchSeed(source as unknown as Parameters<typeof matchSeed>[0]), [source]);
  const A = useMemo(() => arenaRadius(plansOf(source, stages0), source.modeId.startsWith('cup')), [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const colors = useMemo(() => stageColors(source, undefined).slice(0, 4), [source]);
  return (
    <Canvas frameloop={stage.frameloop} dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]} eventSource={stage.eventSource} onCreated={stage.onCreated}
      camera={{ position: [0, 40, 60], fov: 42, near: 0.3, far: 2400 }} gl={{ antialias: !initialLow, powerPreference: 'high-performance' }} style={{ position: 'absolute', inset: 0 }}>
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <StadiumFor bus={bus} kind={stages0[0]?.kind ?? 'jungle'} cup={source.modeId.startsWith('cup')} seed={seed} A={A} colors={colors} muted={muted} lite={lite || low} />
        <SkyDome world={world} />
      </Suspense>
      <Suspense fallback={null}>
        <DeferredEnv k="spirerings"><FormerSet bg="#0b0d0a" formers={FORMERS} /></DeferredEnv>
      </Suspense>
      <StageLights world={world} />
      <Rig source={source} world={world} fx={fx} onEvent={onEventRef} timeScale={timeScale} bus={bus} arenaRef={arenaRef} low={initialLow || lite} />
      <Particles ref={sparksRef} max={low ? 700 : 2000} map={tex} additive hot={0.6} floor={-6} timeScale={timeScale} />
      <Particles ref={dustRef} max={low ? 300 : 800} map={tex} floor={-6} timeScale={timeScale} />
      <Particles ref={confRef} max={low ? 500 : 1200} map={tex} floor={-6} timeScale={timeScale} renderOrder={11} />
      <Director mode={camera} follow={follow} arenaRef={arenaRef} source={source} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 4, 0]} minDistance={4} maxDistance={200} maxPolarAngle={1.5} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.75, luminanceThreshold: 0.92, luminanceSmoothing: 0.15 }} vignette={{ offset: 0.3, darkness: 0.55 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default SpireStage;
