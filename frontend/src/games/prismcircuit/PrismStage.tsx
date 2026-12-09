/**
 * ProxPlay Prism Circuit 3D stage. Neon light tracks of six glowing lanes float over a mirror floor inside the
 * night city stadium with the robot agent crowd: six Classic Neon Ovals in a ring around the Prism pylon for the heats,
 * two Figure Eight Interchanges on a wet rooftop for the semis and one Triple Ring under the holo megadome for the
 * Grand Final. Hover racers glide tile to tile with light trails, switch lanes, boost, ride speed pads and ramps, knock
 * rivals back with impact flashes and fly through the light arch of the finish gate; each carries its colour tray as a
 * ring of floating prisms. A move die and a colour die tumble over the racer on the dice. Everything is rebuilt each
 * frame from the server frame plus events by presentation time (PrismModel), so live, replay, pause and seek always
 * agree. A broadcast director cuts between a wide view of every track and the hottest board (bumps, last colours,
 * racers closing on the line, finishes).
 */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { GameEvent, PrismKind, PrismStageInfo } from '@vortrix/sim';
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
  COLOUR_HEX, COLOUR_NAME, CYAN, GOLD, MAGENTA, PFL, PP, PrismModel, chassisOf, easeOut, loadoutSecondary, ord, setFocusBoard, shortName, stageColors,
  stagesOf, trayFilled, type Pose,
} from './frames';
import { RacerKit, type RacerPose } from './racerKit';
import { StageKit, TrackShape, TrackView } from './trackKit';
import { LOOKS, SKIES, VenueView } from './venueView';
import { Director } from './director';
import { Trails } from './trails';
import { FxLayer } from './fxLayer';
import { driveFx, type FxCtx } from './fxDriver';
import { TRACK_SCALE, arenaRadius, plansOf, sitesOf, type Plan, type Site } from './layout';

const TAU = Math.PI * 2;
const POP_LIFE = 1.4;
const DICE_SIDES = [-1, 1];
const HOVER = 0.5;
const RACER = 1.42;

/* ---------------------------------------------------------------- canvas sprites */
function textSprite(text: string, col: string, w = 512, h = 128, font = 80) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.font = `900 italic ${font}px "Barlow Condensed", "Arial Narrow", Inter, system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = font;
  while (g.measureText(text).width > w - 40 && size > 30) { size -= 4; g.font = `900 italic ${size}px "Barlow Condensed", "Arial Narrow", Inter, system-ui, sans-serif`; }
  g.lineJoin = 'round'; g.lineWidth = 14; g.strokeStyle = 'rgba(4,4,12,0.92)'; g.strokeText(text, w / 2, h / 2 + 4);
  g.shadowColor = col; g.shadowBlur = 18;
  g.fillStyle = col; g.fillText(text, w / 2, h / 2 + 4);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makeTag(name: string, color: string) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 56;
  const g = c.getContext('2d')!;
  let width = 256;
  const paint = (col: string) => {
    g.font = '600 26px Inter, system-ui, sans-serif'; g.textBaseline = 'middle';
    let s = shortName(cleanName(name));
    while (g.measureText(s).width > 210 && s.length > 3) s = s.slice(0, -2) + '…';
    const bw = Math.min(252, Math.ceil(g.measureText(s).width) + 42);
    g.clearRect(0, 0, 256, 56);
    g.fillStyle = 'rgba(6,6,16,0.86)';
    g.beginPath(); g.moveTo(10, 4); g.lineTo(bw, 4); g.lineTo(bw - 8, 52); g.lineTo(2, 52); g.closePath(); g.fill();
    g.fillStyle = col; g.fillRect(10, 4, 8, 48);
    g.fillStyle = '#F5F7FA'; g.fillText(s, 28, 29);
    width = bw;
  };
  paint(color);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const sp = new THREE.Sprite(mat); sp.renderOrder = 40; sp.scale.set(1.7, 0.37, 1); sp.visible = false;
  sp.center.set(width / 2 / 256, 0);
  return { sp, tex, mat, color, get w() { return width / 256; }, repaint: (col: string) => { paint(col); tex.needsUpdate = true; sp.center.set(width / 2 / 256, 0); } };
}
type Tag = ReturnType<typeof makeTag>;

function pipTex(v: number) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0c0d1c'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = CYAN; g.lineWidth = 9; g.strokeRect(5, 5, 118, 118);
  const P: Record<number, [number, number][]> = { 1: [[64, 64]], 2: [[36, 36], [92, 92]], 3: [[34, 34], [64, 64], [94, 94]], 4: [[36, 36], [92, 36], [36, 92], [92, 92]], 5: [[34, 34], [94, 34], [64, 64], [34, 94], [94, 94]], 6: [[36, 30], [92, 30], [36, 64], [92, 64], [36, 98], [92, 98]] };
  g.fillStyle = v === 1 ? MAGENTA : '#f2f6ff';
  for (const [x, y] of P[v]) { g.beginPath(); g.arc(x, y, v === 1 ? 17 : 12, 0, TAU); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function colourFaceTex(c: number) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#0c0d1c'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = COLOUR_HEX[c]; g.beginPath(); g.moveTo(64, 14); g.lineTo(114, 64); g.lineTo(64, 114); g.lineTo(14, 64); g.closePath(); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.55)'; g.beginPath(); g.moveTo(64, 14); g.lineTo(84, 64); g.lineTo(64, 114); g.lineTo(44, 64); g.closePath(); g.fill();
  g.strokeStyle = COLOUR_HEX[c]; g.lineWidth = 8; g.strokeRect(5, 5, 118, 118);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// BoxGeometry face order +x, -x, +y, -y, +z, -z
const FACE_VAL = [3, 4, 1, 6, 2, 5];
const FACE_NORMAL = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)];
const TO_FRONT = FACE_NORMAL.map((nrm) => new THREE.Quaternion().setFromUnitVectors(nrm, new THREE.Vector3(0, 0, 1)));
const faceQ = (v: number) => TO_FRONT[FACE_VAL.indexOf(v)] ?? TO_FRONT[0];
const colourQ = (c: number) => TO_FRONT[Math.max(0, Math.min(5, c))];

const POPS: Record<string, { text: string; col: string }> = {
  bump: { text: 'BUMP', col: '#ffffff' }, cross: { text: 'CROSSOVER HIT', col: '#FFB020' }, boost: { text: 'BOOST', col: CYAN }, pad: { text: 'SPEED PAD', col: '#7CF7FF' },
  ramp_up: { text: 'RAMP UP', col: GOLD }, ramp_down: { text: 'RAMP DOWN', col: GOLD }, prism: { text: 'PRISM SHARD', col: '#F4F8FF' }, prism_null: { text: 'PRISM, SLOT FULL', col: '#9AA6BA' },
  unlock: { text: 'FINISH OPEN', col: GOLD }, overcharge: { text: 'OVERCHARGE', col: '#FFB020' },
  qualify: { text: 'ADVANCES', col: '#3dffb0' }, eliminated: { text: 'OUT', col: '#FF4A5A' },
  ...Object.fromEntries(COLOUR_NAME.map((nm, c) => [`c${c}`, { text: nm.toUpperCase(), col: COLOUR_HEX[c] }])),
  ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((k) => [`fin${k}`, { text: `FINISH ${ord(k).toUpperCase()}`, col: k === 1 ? '#FFE08A' : k === 2 ? '#E8ECF2' : k === 3 ? '#F0B07A' : '#C8D0DC' }])),
};

interface Fx { sparks: ParticlesHandle | null; confetti: ParticlesHandle | null }
interface StageSet { info: PrismStageInfo; kit: StageKit; views: TrackView[]; sites: Site[] }
interface Label { sp: THREE.Sprite; x: number; y: number; z: number; h: number; w: number; pri: number }

/* ---------------------------------------------------------------- scene controller */
export class PrismArena {
  root = new THREE.Group();
  readonly n: number;
  readonly model: PrismModel;
  readonly kit: RacerKit;
  readonly A: number;
  readonly cup: boolean;
  plans: Plan[];
  readonly seed: number;
  sets = new Map<number, StageSet>();
  venues = new Map<PrismKind, VenueView>();
  cur: StageSet | null = null;
  venue: VenueView | null = null;
  kind: PrismKind = 'oval';
  focus = 0;
  shake = 0;
  heat: number[] = [0, 0, 0, 0, 0, 0];
  pos: THREE.Vector3[];
  shown: boolean[];
  endAt = -1;
  winner = -1;
  private tags: Tag[];
  private pops: THREE.Sprite[] = [];
  private popTex = new Map<string, THREE.CanvasTexture>();
  private dice: THREE.Mesh[] = [];
  private cdice: THREE.Mesh[] = [];
  private diceMats: THREE.MeshStandardMaterial[] = [];
  private cMats: THREE.MeshStandardMaterial[] = [];
  private diceGeo: THREE.BufferGeometry;
  private flashes: { sp: THREE.Sprite; mat: THREE.SpriteMaterial }[] = [];
  private dashes: THREE.InstancedMesh;
  private dashMat: THREE.MeshBasicMaterial;
  private qualRings: THREE.InstancedMesh;
  private beam: THREE.Mesh;
  private beamMat: THREE.MeshBasicMaterial;
  private colorsStage = -2;
  private colors: string[] = [];
  private sec: string[];
  private v = new THREE.Vector3(); private v2 = new THREE.Vector3(); private v3 = new THREE.Vector3(); private q = new THREE.Quaternion(); private e = new THREE.Euler(); private m = new THREE.Matrix4();
  private warm = new THREE.Scene();
  private fxq: { at: number; fire: () => void }[] = [];
  private lastT = 0;
  private cam: THREE.Camera | null = null;
  private rp: RacerPose = { visible: false, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, scale: 1, deck: 0, trail: 0, boost: false, acting: false, unlocked: false, tray: 0, need: 1, showTray: true, pop: 0, popColour: -1 };
  private labels: Label[] = [];
  private trails: Trails;
  private fxl = new FxLayer();
  private cols: THREE.Color[] = [];
  private fxCtx: FxCtx;
  private tracks: (number[][] | null)[] = [null, null, null, null, null, null];
  /** dice throw per board: on, target x y z, camera right x z, scale, throw progress (1 = landed) */
  private dz = new Float32Array(6 * 8);
  private rips = Array.from({ length: 4 }, () => new THREE.Vector4());
  private ripC = Array.from({ length: 4 }, () => new THREE.Color());
  private beat = 0;
  /** die position along its throw: dropped from high and wide, bouncing into place beside its twin */
  private dicePos(b: number, u: number, side: number, out: THREE.Vector3) {
    const D = this.dz, o = b * 8, sc = D[o + 6], k = Math.min(1, Math.max(0, u)), f = 1 - k;
    const spread = side * (1 + f * 3.2), hop = Math.abs(Math.sin(k * Math.PI * 2.5)) * f * 0.9 * sc;
    return out.set(D[o + 1] + D[o + 4] * spread, D[o + 2] + f * f * 5 * sc + hop + (side > 0 ? 0.02 : 0), D[o + 3] + D[o + 5] * spread);
  }
  /** comet trails behind falling dice and the flash and ring when they land */
  private diceFx() {
    const D = this.dz, P = this.v3;
    for (let b = 0; b < 6; b++) {
      const o = b * 8; if (!D[o]) continue;
      const u = D[o + 7], sc = D[o + 6];
      for (const side of DICE_SIDES) {
        if (u < 1) for (let k = 1; k <= 5; k++) { this.dicePos(b, u - k * 0.05, side, P); this.fxl.glow(P.x, P.y, P.z, (0.9 - k * 0.12) * sc, side < 0 ? '#9fe8ff' : '#ff8ae6', (1 - k / 6) * 0.9); }
        const a = (u - 1) * 2.2;
        if (a >= 0 && a < 1) { this.dicePos(b, 1, side, P); this.fxl.glow(P.x, P.y, P.z, (1.4 + a * 2.4) * sc, '#ffffff', (1 - a) * 1.6); this.fxl.ring(P.x, P.y - 0.32 * sc, P.z, (0.4 + a * 1.6) * sc, '#ffffff', (1 - a) * 1.2); }
      }
    }
  }
  private placed: number[] = [];
  constructor(private source: GameSource, private fx: Fx, private bus: CrowdBus, public low: boolean) {
    const parts = source.participants;
    this.n = parts.length;
    this.model = new PrismModel(this.n);
    this.cup = source.modeId.startsWith('cup');
    const stages = stagesOf(source);
    this.seed = matchSeed(source as unknown as Parameters<typeof matchSeed>[0]);
    this.plans = plansOf(source, stages, this.seed);
    this.A = arenaRadius(this.plans, this.cup);
    this.colors = stageColors(source, undefined).slice();
    this.sec = parts.map((p, i) => loadoutSecondary(p, i));
    this.kit = new RacerKit(this.n, parts.map((p) => chassisOf(p)), this.colors, this.sec, low);
    this.root.add(this.kit.group);
    this.trails = new Trails(this.n);
    this.cols = this.colors.map((c) => new THREE.Color(c));
    this.cols.forEach((c, i) => this.trails.setColor(i, c));
    this.root.add(this.trails.mesh, this.fxl.group);
    this.fxCtx = { t: 0, wall: 0, stageT: -1, evs: [], views: [], tracks: this.tracks, poses: this.model.poses, pos: [], shown: [], colors: this.cols, multi: false, focus: 0, low };
    this.tags = parts.map((p, i) => makeTag(p.name, this.colors[i]));
    for (const t of this.tags) this.root.add(t.sp);
    for (let k = 0; k < 12; k++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false }));
      sp.visible = false; sp.renderOrder = 45; sp.center.set(0.5, 0); this.pops.push(sp); this.root.add(sp);
    }
    this.diceGeo = new THREE.BoxGeometry(0.6, 0.6, 0.6);
    for (let v = 1; v <= 6; v++) this.diceMats.push(new THREE.MeshStandardMaterial({ map: pipTex(v), roughness: 0.3, metalness: 0.1, emissive: '#ffffff', emissiveMap: null, emissiveIntensity: 0 }));
    for (let c = 0; c < 6; c++) { const t = colourFaceTex(c); this.cMats.push(new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: '#ffffff', emissiveIntensity: 0.9, roughness: 0.3, metalness: 0.1 })); }
    const faceMats = FACE_VAL.map((v) => this.diceMats[v - 1]);
    for (let b = 0; b < 6; b++) {
      const d = new THREE.Mesh(this.diceGeo, faceMats); d.visible = false; d.renderOrder = 30; this.dice.push(d); this.root.add(d);
      const cd = new THREE.Mesh(this.diceGeo, this.cMats); cd.visible = false; cd.renderOrder = 30; this.cdice.push(cd); this.root.add(cd);
    }
    for (let k = 0; k < 8; k++) {
      const mat = new THREE.SpriteMaterial({ map: glowTex(), color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const sp = new THREE.Sprite(mat); sp.visible = false; sp.renderOrder = 20; this.flashes.push({ sp, mat }); this.root.add(sp);
    }
    const dg = new THREE.PlaneGeometry(0.09, 0.62); dg.rotateX(-Math.PI / 2);
    this.dashMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(GOLD).multiplyScalar(2.4), transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.dashes = new THREE.InstancedMesh(dg, this.dashMat, 480); this.dashes.count = 0; this.dashes.frustumCulled = false; this.dashes.renderOrder = 4;
    this.root.add(this.dashes);
    const qg = new THREE.RingGeometry(0.62, 0.78, 32); qg.rotateX(-Math.PI / 2);
    this.qualRings = new THREE.InstancedMesh(qg, new THREE.MeshBasicMaterial({ color: '#3dffb0', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), this.n);
    this.qualRings.frustumCulled = false; this.qualRings.renderOrder = 4; this.root.add(this.qualRings);
    this.beamMat = new THREE.MeshBasicMaterial({ map: beamStrip(), color: '#ffc8f0', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.3, 1, 28, 1, true), this.beamMat); this.beam.visible = false; this.beam.renderOrder = 11;
    this.root.add(this.beam);
    this.pos = parts.map(() => new THREE.Vector3());
    this.shown = parts.map(() => false);
    stages.forEach((s) => { if (s) this.build(s); });
    if (import.meta.env.DEV) (window as unknown as { __prism?: PrismArena }).__prism = this;
  }
  setCamera(c: THREE.Camera) { this.cam = c; }
  private pending: THREE.Texture[] = [];
  private upTick = 0;
  uploadStep(gl: THREE.WebGLRenderer) {
    if (!this.pending.length || ++this.upTick % 4) return;
    const t = this.pending.shift()!;
    try { gl.initTexture(t); } catch { /* uploaded on first use */ }
  }
  prewarm(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    if (!this.warm.children.length) return;
    try { void gl.compileAsync(this.warm, camera, scene); } catch { /* lazy */ }
  }
  variantFor(i: number) { return this.plans[i]?.variant ?? 0; }
  sitesFor(info: PrismStageInfo) { return sitesOf(info.kind, this.variantFor(info.index), info.boards.length, this.cup && info.index === info.of - 1 && info.of > 1); }
  private venueFor(kind: PrismKind, sites: Site[]) {
    let v = this.venues.get(kind);
    if (!v) { v = new VenueView(kind, this.A, sites, this.low); this.venues.set(kind, v); this.warm.add(v.group); this.pending.push(...v.textures); }
    return v;
  }
  private build(info: PrismStageInfo): StageSet {
    const hit = this.sets.get(info.index);
    if (hit) return hit;
    const kit = new StageKit(info, this.variantFor(info.index));
    const sites = this.sitesFor(info);
    const [ea, eb] = info.kind === 'eight' ? [CYAN, MAGENTA] : info.kind === 'triple' ? ['#B88CFF', CYAN] : [MAGENTA, CYAN];
    const views = info.boards.map((_, b) => {
      const v = new TrackView(kit, b, ea, eb);
      const s = sites[b] ?? sites[0];
      v.root.position.set(s.x, 0, s.z);
      v.root.scale.setScalar(s.scale);
      v.root.rotation.y = s.yaw;
      v.root.updateMatrixWorld(true);
      this.pending.push(...v.textures);
      return v;
    });
    const set = { info, kit, views, sites };
    this.sets.set(info.index, set);
    for (const v of views) this.warm.add(v.root);
    this.venueFor(info.kind, sites);
    return set;
  }
  private ensure(stage: number, stages: PrismStageInfo[]) {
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
    const burst = (w: THREE.Vector3, c: THREE.Color, n: number, up = 2, spread = 2.2, life = 0.8) => this.fx.sparks?.emit({ n, x: w.x, y: w.y + 0.2, z: w.z, jitter: 0.15, spread, up, life, lifeVar: 0.35, size: 0.07, gravity: 3, drag: 1.6, color: c.clone().multiplyScalar(1.8), spin: 4 });
    const focused = b === this.focus;
    switch (e.type) {
      case 'bump': {
        this.heat[b] += 3;
        const v = (e.victims as number[]) ?? [];
        this.fxq.push({ at: e.t + 0.02, fire: () => { for (const s of v) { const w = this.pos[s] ?? at; burst(w, new THREE.Color('#ffffff'), 26, 2.2, 2.6); burst(w, col, 18, 1.6, 2.2); } this.shake = Math.max(this.shake, focused ? 0.32 : 0.08); } });
        this.bus.cue('gasp', focused ? 0.6 : 0.35);
        break;
      }
      case 'collect': {
        this.heat[b] += 0.6;
        const c = new THREE.Color(COLOUR_HEX[Number(e.colour)] ?? '#ffffff');
        this.fxq.push({ at: e.t + 0.02, fire: () => burst(this.pos[p] ?? at, c, 28, 2.6, 1.6, 0.9) });
        break;
      }
      case 'prism': {
        this.heat[b] += 0.8;
        this.fxq.push({ at: e.t + 0.02, fire: () => { const w = this.pos[p] ?? at; burst(w, new THREE.Color('#ffffff'), 30, 3, 1.8, 1); if (e.filled) burst(w, new THREE.Color(COLOUR_HEX[Number(e.colour)] ?? '#fff'), 20, 2.4, 1.4); } });
        break;
      }
      case 'unlock': this.heat[b] += 3; this.bus.cue('cheer', focused ? 0.45 : 0.3, team(p)); this.fxq.push({ at: e.t + 0.05, fire: () => burst(this.pos[p] ?? at, new THREE.Color(GOLD), 40, 3, 2) }); break;
      case 'overcharge': this.heat[b] += 2; this.bus.cue('cheer', 0.35, team(p)); this.fxq.push({ at: e.t + 0.05, fire: () => burst(this.pos[p] ?? at, new THREE.Color('#FFB020'), 36, 2.4, 2.4) }); break;
      case 'boost': this.heat[b] += 0.8; if (focused) this.fxq.push({ at: e.t + 0.05, fire: () => { this.shake = Math.max(this.shake, 0.22); } }); break;
      case 'pad': this.heat[b] += 0.5; if (focused) this.fxq.push({ at: e.t + 0.05, fire: () => { this.shake = Math.max(this.shake, 0.12); } }); break;
      case 'recolour': this.heat[b] += 2; this.bus.cue('gasp', 0.45); this.shake = Math.max(this.shake, 0.12); break;
      case 'finish': {
        this.heat[b] += 6;
        this.fireworks(b, e.t, Number(e.lane), col, focused || (this.cur?.views.length ?? 1) <= 2);
        this.fxq.push({ at: e.t + 0.35, fire: () => {
          const w = this.pos[p] ?? at;
          for (const c of [col, new THREE.Color(MAGENTA), new THREE.Color(CYAN), new THREE.Color(GOLD)]) this.fx.confetti?.emit({ n: 46, x: w.x, y: w.y + 0.8, z: w.z, jitter: 0.3, spread: 2.8, up: 5, life: 2.2, lifeVar: 0.6, size: 0.08, gravity: 4, drag: 0.9, color: c, colorVar: 0.15, spin: 7 });
        } });
        this.bus.cue('cheer', Number(e.order) === 1 ? 0.95 : 0.7, team(p));
        this.bus.cue('applause', 0.6, team(p));
        break;
      }
      case 'move': this.heat[b] += 0.2; break;
      case 'board_end': this.bus.cue('applause', 0.45); break;
      case 'stage': this.bus.cue('applause', 0.5); this.heat.fill(0); break;
      case 'qualify': if (Number(e.board_place) === 1) this.bus.cue('cheer', 0.55, team(p)); break;
      case 'win': {
        this.endAt = e.t; this.winner = p;
        this.bus.cue('victory', 1, team(p));
        this.fxq.push({ at: e.t + 0.3, fire: () => { const w = this.pos[p] ?? at; for (const c of [col, new THREE.Color(MAGENTA), new THREE.Color(CYAN), new THREE.Color(GOLD), new THREE.Color('#ffffff')]) this.fx.confetti?.emit({ n: 100, x: w.x, y: w.y + 1, z: w.z, jitter: 0.5, spread: 3.6, up: 7, life: 3, lifeVar: 0.8, size: 0.09, gravity: 4, drag: 0.8, color: c, colorVar: 0.15, spin: 7 }); } });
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

  /** rockets from the gate pylons and colour bursts high over the finish line */
  private fireworks(b: number, t0: number, lane: number, col: THREE.Color, big: boolean) {
    const V = this.cur?.views[b]; if (!V || !this.fx.sparks) return;
    const sh = V.kit.shape, sc = V.root.scale.x, lv = sh.kind === 'triple' ? sh.levelOf(lane) : -1;
    const l0 = lv >= 0 ? 2 * lv : 0, l1 = lv >= 0 ? 2 * lv + 1 : 5;
    const pa = sh.pos(l0 - 1.6, 0, new THREE.Vector3(), lv).applyMatrix4(V.root.matrixWorld), pb = sh.pos(l1 + 1.6, 0, new THREE.Vector3(), lv).applyMatrix4(V.root.matrixWorld);
    const palette = [col, new THREE.Color(GOLD), new THREE.Color(MAGENTA), new THREE.Color(CYAN), new THREE.Color('#ffffff')];
    const n = big ? (this.low ? 40 : 80) : 24;
    [pa, pb].forEach((p, k) => {
      this.fxq.push({ at: t0 + 0.15 + k * 0.12, fire: () => this.fx.sparks?.emit({ n: 14, x: p.x, y: p.y + 4 * sc, z: p.z, jitter: 0.05, spread: 0.5, up: 16 * sc, life: 0.45, lifeVar: 0.1, size: 0.1 * sc, gravity: 2, drag: 0.4, color: palette[k + 1].clone().multiplyScalar(2), spin: 2 }) });
      for (let j = 0; j < (big ? 3 : 1); j++) {
        const c = palette[(j + k * 2) % palette.length];
        this.fxq.push({ at: t0 + 0.6 + k * 0.12 + j * 0.28, fire: () => this.fx.sparks?.emit({ n, x: p.x + (j - 1) * 1.5 * sc, y: p.y + (9 + j * 1.5) * sc, z: p.z, jitter: 0.2, spread: 7 * sc, up: 1, life: 1.5, lifeVar: 0.5, size: 0.13 * sc, gravity: 2.2, drag: 1.5, color: c.clone().multiplyScalar(2.2), spin: 3 }) });
      }
    });
  }

  /** world position of a racer on its track (display lanes, float s) */
  private place(P: Pose, V: TrackView, share: [number, number] | undefined, out: RacerPose, wall: number, s: number) {
    const sh = V.kit.shape, sc = V.root.scale.x;
    const lap = sh.lap;
    let ss = P.s;
    if (share && share[1] > 1) ss += (share[0] - (share[1] - 1) / 2) * 0.34;
    const a = sh.pos(P.laneA, ss, this.v);
    let x = a.x, y = a.y, z = a.z;
    if (P.k > 0 && P.laneB !== P.laneA) {
      const b = sh.pos(P.laneB, ss, this.v2);
      x += (b.x - x) * P.k; y += (b.y - y) * P.k; z += (b.z - z) * P.k;
    }
    let lift = 0, yaw = sh.heading(P.k > 0.5 ? P.laneB : P.laneA, ss), roll = 0, pitch = 0, trail = 0;
    const u = P.u;
    switch (P.act) {
      case 'hop': lift = Math.sin(u * Math.PI) * 0.1; trail = P.boosted ? 2.6 : 1.15; pitch = P.boosted ? -0.08 : -0.03; break;
      case 'pad': trail = 2.2; pitch = -0.1; break;
      case 'switch': { const d = P.laneB > P.laneA ? 1 : -1; roll = -Math.sin(u * Math.PI) * 0.45 * d; yaw += Math.sin(u * Math.PI) * 0.35 * d * (sh.kind === 'triple' ? -1 : 1); trail = 0.6; break; }
      case 'boost': lift = Math.sin(u * Math.PI) * 0.12; pitch = -0.18 * Math.sin(u * Math.PI); trail = 0.4 + u; break;
      case 'ramp': lift = Math.sin(u * Math.PI) * 0.9; pitch = (P.laneB > P.laneA ? -0.35 : 0.35) * Math.sin(u * Math.PI); trail = 1.2; break;
      case 'bumped': yaw += easeOut(u) * TAU; lift = Math.sin(u * Math.PI) * 0.35; roll = Math.sin(u * 18) * 0.3 * (1 - u); break;
      default: break;
    }
    void lap;
    const bob = Math.sin(wall * 2.6 + s * 1.7) * 0.04;
    this.v3.set(x, y + (HOVER + lift + bob), z).applyMatrix4(V.root.matrixWorld);
    out.x = this.v3.x; out.y = this.v3.y; out.z = this.v3.z;
    this.v3.set(x, y + 0.01, z).applyMatrix4(V.root.matrixWorld);
    out.deck = this.v3.y;
    out.yaw = yaw + V.root.rotation.y; out.pitch = pitch; out.roll = roll; out.trail = trail * sc; out.scale = sc * RACER;
  }
  /** parked spot of a finished racer beside the finish gate */
  private bay(order: number, V: TrackView, out: THREE.Vector3) {
    const sh = V.kit.shape;
    const s = (sh.kind === 'triple' ? 1.6 : 0.9) + (Math.max(1, order) - 1) * 1.0;
    if (sh.kind === 'triple') sh.pos(4.0, s, out, 0); else sh.pos(7.4, s, out);
    out.y += 0.6;
    return out;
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
    if (!M.update(frame, t, evs, stages, src.extra)) return;
    this.ensure(M.stage, stages);
    const set = this.cur;
    if (!set) return;
    const info = set.info;
    if (this.colorsStage !== info.index) {
      this.colorsStage = info.index;
      this.colors = stageColors(src, info);
      this.kit.setColors(this.colors, this.sec);
      this.colors.forEach((h, i) => { (this.cols[i] ??= new THREE.Color()).set(h); this.trails.setColor(i, this.cols[i]); });
      this.tags.forEach((tg, i) => { if (tg.color !== this.colors[i]) { tg.color = this.colors[i]; tg.repaint(this.colors[i]); } });
    }
    for (let b = 0; b < 6; b++) this.heat[b] *= Math.exp(-dt / 7);
    const ended = M.phase === PP.Ended, results = M.phase === PP.Results;
    // ---- tracks: tiles, recolour waves, gate flashes
    const flash = [0, 0, 0, 0, 0, 0];
    const stageT = M.stageT;
    const collectPop = new Map<number, [number, number]>();
    let fi = 0;
    for (let i = evs.length - 1; i >= 0; i--) {
      const e = evs[i];
      const age = t - e.t;
      if (age < 0) continue;
      if (age > 2 || (stageT >= 0 && e.t < stageT - 1e-6)) break;
      const b = Number(e.board);
      if (e.type === 'finish') flash[b] = Math.max(flash[b], 1 - age / 1.4);
      else if ((e.type === 'collect' || (e.type === 'prism' && e.filled)) && age < 0.6 && !collectPop.has(Number(e.player))) collectPop.set(Number(e.player), [age / 0.6, Number(e.colour)]);
      else if (e.type === 'bump' && age < 0.45 && fi < this.flashes.length) {
        const V = set.views[b]; const to = (e.from as number[][]) ?? [];
        if (V && to[0]) {
          const F = this.flashes[fi++];
          V.kit.shape.pos(to[0][0], to[0][1], this.v); this.v.y += HOVER; this.v.applyMatrix4(V.root.matrixWorld);
          F.sp.position.copy(this.v); F.sp.visible = true;
          const k = age / 0.45, s2 = (1.2 + k * 2.6) * V.root.scale.x;
          F.sp.scale.set(s2, s2, 1); F.mat.opacity = (1 - k) * 0.95; F.mat.color.set(e.cross ? '#FFB020' : '#ffffff');
        }
      }
    }
    for (; fi < this.flashes.length; fi++) this.flashes[fi].sp.visible = false;
    set.views.forEach((V, b) => {
      const B = M.boards[b];
      const wave = B.recolourT > -50 && t - B.recolourT < 1 ? Math.max(0, (t - B.recolourT) / 1.0) : 2;
      V.setTrack(B.track, B.prev, wave);
      V.update(wall, flash[b] + (ended && b === Math.max(0, M.poses[Math.max(0, this.winner)]?.board ?? 0) ? 0.3 + 0.3 * Math.sin(wall * 3) : 0), this.low);
    });
    // ---- racers
    const counts = new Map<number, number[]>();
    for (let s = 0; s < n; s++) {
      const P = M.poses[s];
      if (P.board < 0 || P.act !== 'idle' || P.flags & PFL.Finished) continue;
      const key = P.board * 1000 + P.lane * 100 + P.index;
      const a = counts.get(key); if (a) a.push(s); else counts.set(key, [s]);
    }
    const shareOf = new Map<number, [number, number]>();
    for (const list of counts.values()) list.forEach((s, j) => shareOf.set(s, [j, list.length]));
    let qi = 0;
    const rp = this.rp;
    for (let s = 0; s < n; s++) {
      const P = M.poses[s];
      const V = P.board >= 0 ? set.views[P.board] : undefined;
      if (!V || (P.flags & PFL.Eliminated && !results)) { rp.visible = false; this.kit.pose(s, rp, wall); this.shown[s] = false; this.trails.hide(s); continue; }
      rp.visible = true; rp.boost = P.boosted; rp.tray = P.tray; rp.need = info.need; rp.showTray = !(ended && s !== this.winner);
      rp.unlocked = (P.flags & PFL.Unlocked) > 0 && !(P.flags & PFL.Finished);
      const B = M.boards[P.board];
      rp.acting = B.actor === s && (M.phase === PP.Roll || M.phase === PP.Move) && P.act === 'idle';
      const cp = collectPop.get(s); rp.pop = cp ? cp[0] : 0; rp.popColour = cp ? cp[1] : -1;
      const finished = (P.flags & PFL.Finished) > 0;
      if (finished && P.act !== 'finish') {
        this.bay(P.place, V, this.v).applyMatrix4(V.root.matrixWorld);
        rp.x = this.v.x; rp.y = this.v.y + Math.sin(wall * 2 + s) * 0.05; rp.z = this.v.z;
        rp.deck = rp.y - HOVER * V.root.scale.x; rp.scale = V.root.scale.x * RACER; rp.pitch = 0; rp.roll = 0; rp.trail = 0;
        rp.yaw = V.kit.shape.heading(5, 0.9) + V.root.rotation.y + Math.PI / 2 + Math.sin(wall * 0.8 + s) * 0.2;
        if (ended && s === this.winner) { rp.y += 0.5 + Math.sin(wall * 2.2) * 0.15; rp.yaw = wall * 0.9; rp.scale *= 1.1; }
      } else if (P.act === 'finish') {
        const u = P.u, sc = V.root.scale.x;
        if (u < 0.42) {
          const k = u / 0.42;
          P.s = k * 1.8; P.act = 'hop'; P.u = 0; P.boosted = true;
          this.place(P, V, undefined, rp, wall, s);
          rp.trail = 2.8 * sc; rp.boost = true;
        } else {
          const k = (u - 0.42) / 0.58, e2 = easeOut(k);
          V.kit.shape.pos(P.laneA, 1.8, this.v2); this.v2.y += HOVER;
          this.bay(P.place, V, this.v);
          this.v3.copy(this.v2).lerp(this.v, e2); this.v3.y += Math.sin(k * Math.PI) * 1.6;
          this.v3.applyMatrix4(V.root.matrixWorld);
          rp.x = this.v3.x; rp.y = this.v3.y; rp.z = this.v3.z; rp.deck = rp.y - HOVER * sc; rp.scale = sc * RACER;
          rp.yaw = V.kit.shape.heading(P.laneA, 1.8) + V.root.rotation.y + k * TAU; rp.pitch = 0; rp.roll = 0; rp.trail = 1.2 * sc * (1 - k);
        }
      } else {
        this.place(P, V, shareOf.get(s), rp, wall, s);
      }
      const tsc = V.root.scale.x, fast = rp.boost || P.act === 'pad' || P.act === 'finish';
      this.trails.feed(s, rp.x, rp.y - 0.08 * tsc, rp.z, (fast ? 0.3 : P.act === 'idle' ? 0.1 : 0.19) * tsc, wall, 0.16 * tsc, 6 * tsc);
      rp.trail *= 0.45;
      this.kit.pose(s, rp, wall);
      this.pos[s].set(rp.x, rp.y, rp.z);
      this.shown[s] = true;
      if (results && (P.flags & PFL.Qualified)) {
        this.m.compose(this.v.set(rp.x, rp.deck + 0.03, rp.z), this.q.identity(), this.v2.setScalar(rp.scale * (1.1 + 0.1 * Math.sin(wall * 5))));
        this.qualRings.setMatrixAt(qi++, this.m);
      }
    }
    this.qualRings.count = qi;
    this.qualRings.instanceMatrix.needsUpdate = true;
    this.kit.commit();
    // ---- gold finish lane: dashes from an unlocked racer to the line along its lane edges
    let di = 0;
    if (!ended && !results) for (let s = 0; s < n && di < 470; s++) {
      const P = M.poses[s];
      if (P.board < 0 || !(P.flags & PFL.Unlocked) || P.flags & PFL.Finished) continue;
      const V = set.views[P.board]; if (!V) continue;
      const sh = V.kit.shape, lap = sh.lap;
      const lane = P.k > 0.5 ? P.laneB : P.laneA;
      const flow = (wall * 2.2) % 1;
      for (let j = Math.ceil(P.s + 0.6); j <= lap && di < 470; j++) {
        const ss = j - 1 + flow;
        if (ss < P.s + 0.4) continue;
        for (const side of [-0.47, 0.47]) {
          sh.pos(lane + side, ss, this.v, sh.levelOf(lane)); this.v.y += 0.04;
          this.v.applyMatrix4(V.root.matrixWorld);
          this.e.set(0, sh.heading(lane, ss) + V.root.rotation.y, 0);
          this.m.compose(this.v, this.q.setFromEuler(this.e), this.v2.setScalar(V.root.scale.x));
          this.dashes.setMatrixAt(di++, this.m);
        }
      }
    }
    this.dashes.count = di; this.dashes.instanceMatrix.needsUpdate = true;
    this.dashMat.opacity = 0.7 + 0.25 * Math.sin(wall * 6);
    // ---- labels: pops (priority) and name tags (featured board), decluttered on screen
    const labels = this.labels; labels.length = 0;
    let pi = 0;
    const popN = new Map<number, number>();
    for (let i = evs.length - 1; i >= 0 && pi < this.pops.length; i--) {
      const e = evs[i];
      const age = t - e.t;
      if (age < 0) continue;
      if (age > POP_LIFE || (stageT >= 0 && e.t < stageT - 1e-6 && e.type !== 'win')) break;
      let key = e.type as string;
      if (e.type === 'collect') key = `c${e.colour}`;
      else if (e.type === 'prism') key = e.filled ? 'prism' : 'prism_null';
      else if (e.type === 'finish') key = `fin${Math.min(6, Number(e.order))}`;
      else if (e.type === 'ramp') key = Number(e.to_level) > Number(e.from_level) ? 'ramp_up' : 'ramp_down';
      else if (e.type === 'bump' && e.cross) key = 'cross';
      const d = POPS[key];
      if (!d) continue;
      const anchors = e.type === 'bump' ? ((e.victims as number[]) ?? []).slice(0, 2) : [Number(e.player)];
      for (const ap of anchors) {
        if (pi >= this.pops.length || ap < 0 || !this.shown[ap]) continue;
        const bb = M.poses[ap].board;
        if (set.views.length > 2 && bb !== this.focus && !(e.type === 'finish' || e.type === 'qualify')) continue;
        const sp = this.pops[pi++];
        const mat = sp.material as THREE.SpriteMaterial;
        const tex = this.popTexFor(key, d);
        if (mat.map !== tex) { mat.map = tex; mat.needsUpdate = true; }
        const k = age / POP_LIFE, popIn = Math.min(1, age / 0.12);
        const sc = set.views[bb]?.root.scale.x ?? 1;
        const big = (bb === this.focus ? 1 : 0.8) * (e.type === 'finish' ? 1.35 : 1) * sc;
        const stack = popN.get(ap) ?? 0; popN.set(ap, stack + 1);
        const pw = this.pos[ap];
        const h = 0.5 * big * (0.7 + 0.3 * popIn);
        labels.push({ sp, x: pw.x, y: pw.y + (1.05 + k * 0.5) * sc + stack * h, z: pw.z, h, w: h * 4, pri: 0 });
        mat.opacity = Math.min(1, (1 - k) * 2.4);
      }
    }
    for (let k = pi; k < this.pops.length; k++) this.pops[k].visible = false;
    const cam = this.cam;
    for (let s = 0; s < n; s++) {
      const tg = this.tags[s];
      const P = M.poses[s];
      let show = this.shown[s] && P.board === this.focus && !!cam && !ended && !popN.has(s);
      if (show && cam) {
        const dd = cam.position.distanceTo(this.pos[s]);
        const sc = set.views[P.board]?.root.scale.x ?? 1;
        show = dd < 46 * sc;
        if (show) {
          const k = Math.max(0.55, Math.min(1.5, dd / 15));
          const h = 0.37 * k;
          labels.push({ sp: tg.sp, x: this.pos[s].x, y: this.pos[s].y + 1.02 * sc, z: this.pos[s].z, h, w: 1.7 * k * tg.w, pri: 1 });
        }
      }
      if (!show) tg.sp.visible = false;
    }
    this.declutter(labels);
    // ---- dice over the acting racer of each board
    this.dz.fill(0);
    for (let b = 0; b < 6; b++) {
      const d = this.dice[b], cd = this.cdice[b];
      const B = M.boards[b];
      d.visible = cd.visible = false;
      if (b >= set.views.length || B.actor < 0 || !this.shown[B.actor] || !cam) continue;
      let roll: GameEvent | null = null, moved = false;
      for (let i = evs.length - 1; i >= 0; i--) {
        const e = evs[i]; if (t - e.t > 8) break;
        if (Number(e.board) !== b) continue;
        if ((e.type === 'move' || e.type === 'switch' || e.type === 'boost') && Number(e.player) === B.actor && t - e.t > 0.5) moved = true;
        if (e.type === 'roll') { roll = e; break; }
      }
      if (!roll || moved || Number(roll.player) !== B.actor) continue;
      if (set.views.length > 2 && b !== this.focus && cam.position.distanceTo(this.pos[B.actor]) < 40 * set.views[b].root.scale.x) continue;
      const age = t - roll.t, sec = Number(roll.sec) || 1;
      const w = this.pos[B.actor];
      const sc = set.views[b].root.scale.x * (b === this.focus ? 1 : 0.85) * (set.views.length > 2 && b !== this.focus ? 0.8 : 1);
      const T = Math.min(sec, 1.6) * 0.6, tumble = Math.max(0, 1 - age / T);
      this.v.setFromMatrixColumn(cam.matrixWorld, 0).multiplyScalar(0.46 * sc);
      const D = this.dz, o = b * 8;
      D[o] = 1; D[o + 1] = w.x; D[o + 2] = w.y + 2.0 * sc; D[o + 3] = w.z; D[o + 4] = this.v.x; D[o + 5] = this.v.z; D[o + 6] = sc; D[o + 7] = age / T;
      d.visible = cd.visible = true;
      this.dicePos(b, age / T, -1, d.position); this.dicePos(b, age / T, 1, cd.position);
      d.scale.setScalar(sc); cd.scale.setScalar(sc);
      if (tumble > 0) {
        this.e.set(age * 11 + b, age * 7, age * 9); d.quaternion.setFromEuler(this.e);
        this.e.set(age * 8 + b, age * 12, age * 6); cd.quaternion.setFromEuler(this.e);
      } else {
        d.quaternion.copy(cam.quaternion).multiply(faceQ(Number(roll.move)));
        cd.quaternion.copy(cam.quaternion).multiply(colourQ(Number(roll.colour)));
      }
    }
    // ---- victory beam over the champion
    this.beam.visible = ended && this.winner >= 0 && this.shown[this.winner];
    if (this.beam.visible) {
      const w = this.pos[this.winner], k = Math.min(1, Math.max(0, (t - this.endAt) / 1.2));
      this.beam.position.set(w.x, w.y + 9, w.z); this.beam.scale.set(1, 20, 1); this.beam.rotation.y = wall * 0.6;
      this.beamMat.opacity = k * (0.2 + 0.05 * Math.sin(wall * 3));
    }
    // ---- floor ripples under big moments, floor beat from the crowd tension
    let ri = 0;
    for (let i = evs.length - 1; i >= 0 && ri < 4; i--) {
      const e = evs[i], age = t - e.t;
      if (age < 0) continue;
      if (age > 2.4 || (stageT >= 0 && e.t < stageT - 1e-6)) break;
      const big = e.type === 'bump' || e.type === 'finish' || e.type === 'unlock' || e.type === 'overcharge';
      if (!big) continue;
      const p = e.type === 'bump' ? ((e.victims as number[]) ?? [])[0] ?? Number(e.player) : Number(e.player);
      if (p < 0 || !this.shown[p]) continue;
      const w = this.pos[p];
      this.rips[ri].set(w.x, w.z, age * (e.type === 'finish' ? 30 : 20), (1 - age / 2.4) * (e.type === 'finish' ? 1.6 : 1));
      this.ripC[ri].set(e.type === 'bump' ? '#ffffff' : e.type === 'overcharge' ? '#ffb020' : e.type === 'finish' ? this.colors[p] ?? GOLD : GOLD);
      ri++;
    }
    for (let k = ri; k < 4; k++) this.rips[k].w = 0;
    this.venue?.update(wall, this.beat, this.rips, this.ripC);
    // ---- event effects (ripples, collect orbs, shockwaves, streaks) and light trails
    const X = this.fxCtx;
    X.t = t; X.wall = wall; X.stageT = stageT; X.evs = evs; X.views = set.views; X.pos = this.pos; X.shown = this.shown;
    X.multi = set.views.length > 2; X.focus = this.focus;
    for (let b = 0; b < 6; b++) this.tracks[b] = M.boards[b].track;
    this.fxl.begin(this.cam);
    driveFx(this.fxl, X);
    this.diceFx();
    this.fxl.end();
    if (this.cam) this.trails.commit(this.cam.position, wall);
    // ---- crowd tension: racers with a near full tray or close to the line
    let best = 0;
    for (let s = 0; s < n; s++) {
      const P = M.poses[s];
      if (P.board < 0 || P.flags & PFL.Finished) continue;
      const f = trayFilled(P.tray, info.need) / (6 * info.need);
      best = Math.max(best, f * 0.6 + (P.flags & PFL.Unlocked ? 0.25 + 0.15 * (P.index / Math.max(1, M.lap)) : 0));
    }
    this.beat = ended ? 0.6 + 0.3 * Math.sin(wall * 4) : results ? 0.2 : Math.min(1, best * 0.7 + Math.min(1, this.heat[this.focus] / 8) * 0.4);
    this.bus.setTension(ended ? 0 : results ? 0.2 : Math.min(1, 0.15 + best * 0.8));
    this.shake = Math.max(0, this.shake - dt * 1.5);
    setFocusBoard(src, this.focus);
  }

  /** pushes overlapping labels up on screen (pops first, then name tags) */
  private declutter(labels: Label[]) {
    const cam = this.cam;
    labels.sort((a, b) => a.pri - b.pri);
    const placed = this.placed; placed.length = 0;
    const aspect = cam instanceof THREE.PerspectiveCamera ? cam.aspect : 1.6;
    for (const L of labels) {
      L.sp.visible = true;
      L.sp.position.set(L.x, L.y, L.z);
      L.sp.scale.set(L.w, L.h, 1);
      if (!cam) continue;
      const p0 = this.v.set(L.x, L.y, L.z).project(cam);
      if (p0.z > 1) { L.sp.visible = false; continue; }
      const x0 = p0.x, y0 = p0.y;
      const p1 = this.v2.set(L.x, L.y + L.h, L.z).project(cam);
      const hN = Math.max(1e-4, p1.y - y0), wN = (L.w / L.h) * hN / aspect;
      let y = y0;
      for (let it = 0; it < 8; it++) {
        let hit = -1;
        for (let k = 0; k < placed.length; k += 4) {
          if (x0 + wN / 2 > placed[k] && x0 - wN / 2 < placed[k + 1] && y + hN > placed[k + 2] && y < placed[k + 3]) { hit = k; break; }
        }
        if (hit < 0) break;
        y = placed[hit + 3] + hN * 0.06;
      }
      placed.push(x0 - wN / 2, x0 + wN / 2, y, y + hN);
      if (y !== y0) L.sp.position.y = L.y + ((y - y0) / hN) * L.h;
    }
  }

  dispose() {
    for (const s of this.sets.values()) { s.views.forEach((v) => v.dispose()); s.kit.dispose(); }
    for (const v of this.venues.values()) v.dispose();
    this.kit.dispose();
    for (const t of this.tags) { t.tex.dispose(); t.mat.dispose(); }
    for (const p of this.pops) (p.material as THREE.Material).dispose();
    this.popTex.forEach((t) => t.dispose());
    this.diceGeo.dispose(); this.diceMats.forEach((m) => { m.map?.dispose(); m.dispose(); }); this.cMats.forEach((m) => { m.map?.dispose(); m.dispose(); });
    this.flashes.forEach((f) => f.mat.dispose());
    this.dashes.geometry.dispose(); this.dashMat.dispose();
    this.qualRings.geometry.dispose(); (this.qualRings.material as THREE.Material).dispose();
    this.beam.geometry.dispose(); this.beamMat.map?.dispose(); this.beamMat.dispose();
    this.trails.dispose(); this.fxl.dispose();
  }
}

function beamStrip() {
  const c = document.createElement('canvas'); c.width = 4; c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.7, 'rgba(255,255,255,0.7)'); gr.addColorStop(1, 'rgba(255,255,255,1)');
  g.fillStyle = gr; g.fillRect(0, 0, 4, 128);
  return new THREE.CanvasTexture(c);
}

/* ---------------------------------------------------------------- React glue */
interface World { frame: number[]; kind: PrismKind }
function Rig({ source, world, fx, onEvent, timeScale, bus, arenaRef, low }: {
  source: GameSource; world: World; fx: Fx; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>;
  timeScale: { current: number }; bus: CrowdBus; arenaRef: React.MutableRefObject<PrismArena | null>; low: boolean;
}) {
  const arena = useMemo(() => new PrismArena(source, fx, bus, low), [source, fx, bus]); // eslint-disable-line react-hooks/exhaustive-deps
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

function SkyDome({ world }: { world: World }) {
  const mesh = useMemo(() => {
    const th = SKIES[world.kind];
    const m = new THREE.Mesh(new THREE.SphereGeometry(620, 32, 16), skyMaterial({ sky: { top: th.top, horizon: th.hor, glow: th.glow, stars: th.stars } } as unknown as Parameters<typeof skyMaterial>[0]));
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
    if (scene.fog instanceof THREE.Fog) { // fog depth follows the camera so the far fitted overview stays crisp
      scene.fog.color.lerp(c.set(L.fog), 0.06);
      const cd = camera.position.length(), fn = Math.max(L.fogNear, cd * 0.9), ff = Math.max(L.fogFar, cd * 2.4);
      scene.fog.near += (fn - scene.fog.near) * 0.06; scene.fog.far += (ff - scene.fog.far) * 0.06;
    }
    if (scene.background instanceof THREE.Color) scene.background.lerp(c.set(L.bg), 0.06);
  });
  return (
    <>
      <ambientLight ref={amb} intensity={0.42} color="#c8c8ff" />
      <directionalLight ref={key} position={[-40, 70, 30]} intensity={1.5} color="#efe6ff" />
      <directionalLight ref={rim} position={[50, 22, -45]} intensity={1.2} color="#ff3dcb" />
      <hemisphereLight ref={hemi} args={['#7080ff', '#2a0c3a', 0.85]} />
    </>
  );
}


const FORMERS = [
  { intensity: 2.0, color: '#f4f0ff', position: [0, 9, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [10, 10, 1] as [number, number, number] },
  { intensity: 1.4, color: MAGENTA, position: [-9, 3, 4] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
  { intensity: 1.2, color: CYAN, position: [9, 3, -4] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
];

/**
 * The stadium keeps one venue for the whole match (a rebuild at a stage cut would stall the page): championships sit in
 * the Neon City arena, single track matches in their track's own venue. Sky, fog and light follow the stage.
 */
function StadiumFor({ bus, kind, cup, seed, A, colors, muted, lite }: { bus: CrowdBus; kind: PrismKind; cup: boolean; seed: number; A: number; colors: string[]; muted: boolean; lite: boolean }) {
  const bounds = useMemo(() => ({ w: 2 * A + 6, d: 2 * A + 6 }), [A]);
  const venue = cup ? 'neon-city' : kind === 'oval' ? 'neon-oval' : kind === 'eight' ? 'neon-interchange' : 'holo-megadome';
  return <Stadium bus={bus} game="prismcircuit" venue={venue} seed={seed} layout="bowl" bounds={bounds} scale={Math.max(1.05, Math.min(1.7, A / TRACK_SCALE / 15))} teamColors={colors} muted={muted} lite={lite} />;
}

export function PrismStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#05060f' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/prismcircuit.jpg" label="Lighting the circuit" />}>
      {(stage) => <PrismCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function PrismCanvas({ source, camera, follow, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const stages0 = stagesOf(source);
  const world = useMemo<World>(() => ({ frame: [], kind: stages0[0]?.kind ?? 'oval' }), [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const sparksRef = useRef<ParticlesHandle>(null), confRef = useRef<ParticlesHandle>(null);
  const fx = useMemo<Fx>(() => ({ get sparks() { return sparksRef.current; }, get confetti() { return confRef.current; } }) as Fx, []);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const tex = useMemo(() => dotTex(), []);
  const bus = useMemo(() => createCrowdBus(), [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const arenaRef = useRef<PrismArena | null>(null);
  const seed = useMemo(() => matchSeed(source as unknown as Parameters<typeof matchSeed>[0]), [source]);
  const A = useMemo(() => arenaRadius(plansOf(source, stages0, seed), source.modeId.startsWith('cup')), [source, seed]); // eslint-disable-line react-hooks/exhaustive-deps
  const colors = useMemo(() => stageColors(source, undefined).slice(0, 4), [source]);
  return (
    <Canvas frameloop={stage.frameloop} dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]} eventSource={stage.eventSource} onCreated={stage.onCreated}
      camera={{ position: [0, 40, 60], fov: 42, near: 0.3, far: 2400 }} gl={{ antialias: !initialLow, powerPreference: 'high-performance' }} style={{ position: 'absolute', inset: 0 }}>
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <StadiumFor bus={bus} kind={stages0[0]?.kind ?? 'oval'} cup={source.modeId.startsWith('cup')} seed={seed} A={A} colors={colors} muted={muted} lite={lite || low} />
        <SkyDome world={world} />
      </Suspense>
      <Suspense fallback={null}>
        <DeferredEnv k="prismcircuit"><FormerSet bg="#05060f" formers={FORMERS} /></DeferredEnv>
      </Suspense>
      <StageLights world={world} />
      <Rig source={source} world={world} fx={fx} onEvent={onEventRef} timeScale={timeScale} bus={bus} arenaRef={arenaRef} low={initialLow || lite} />
      <Particles ref={sparksRef} max={low ? 700 : 2000} map={tex} additive hot={0.6} floor={-6} timeScale={timeScale} />
      <Particles ref={confRef} max={low ? 500 : 1200} map={tex} floor={-6} timeScale={timeScale} renderOrder={11} />
      <Director mode={camera} follow={follow} arenaRef={arenaRef} source={source} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 2, 0]} minDistance={4} maxDistance={220} maxPolarAngle={1.5} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 1.05, luminanceThreshold: 0.82, luminanceSmoothing: 0.18 }} vignette={{ offset: 0.3, darkness: 0.55 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default PrismStage;
