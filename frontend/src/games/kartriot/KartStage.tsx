/**
 * ProxPlay Kart Riot 3D stage: themed arenas (one per stage map) inside the shared bowl stadium with the robot
 * agent crowd. Karts are posed from server frames; rockets and seekers fly from the frame's projectile slots; gatling
 * tracers, arc lightning, mines, explosions, wrecks and respawns come from events. A broadcast camera director cuts
 * between establishing cranes, the action, chase cams on the leader or the flag and crown carriers, and wreck replays.
 */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { krMap, type GameEvent, type KrBody, type KrMapId } from '@vortrix/sim';
import { Stage, type StageApi } from '../../three/Stage';
import { ScreenToneMapping, SmoothDowngrade, Warmup } from '../../three/warmup';
import { BloomVignette } from '../../three/post';
import { useDeviceProfile } from '../../three/env';
import { useDisposeLater } from '../common/dispose';
import { Particles, dotTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import { DeferredEnv, FormerSet } from '../common/env';
import type { GameSource } from '../common/source';
import { cleanName } from '../common/hudkit';
import { Stadium, createCrowdBus, matchSeed, type CrowdBus } from '../common/stadium';
import { KF, KFL, KFS, KG, KP, KR_PROJ_SLOTS, KST, StageModel, TEAM_HEX, goTimeOf, kField, kGlobal, kProj, kartColors, loadoutOf, stagesOf } from './frames';
import { ArenaView, LOOKS, type ArenaDyn } from './arenaView';
import { KartKit } from './kartKit';

const STADIUM_Y = -1.4;
const MAX_TRACERS = 64;
const MAX_BOLTS = 6;
interface Fx { sparks: ParticlesHandle | null; debris: ParticlesHandle | null; smoke: ParticlesHandle | null }
interface World {
  frame: number[]; stage: number; phase: number; pt: number; follow: number; view: ArenaView | null;
  type: string; lastWreck: { slot: number; t: number; by: number; x: number; z: number; big: boolean } | null;
  hot: { x: number; z: number; t: number } | null;
}
interface Tracer { x: number; z: number; dx: number; dz: number; len: number; t0: number; color: THREE.Color }
interface Bolt { line: THREE.Line; geo: THREE.BufferGeometry; mat: THREE.LineBasicMaterial; t0: number; from: number; to: number }
interface Ring { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; t0: number; scale: number; on: boolean }

function makeTag(name: string, color: string) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 56;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(7,9,14,0.82)';
  g.beginPath(); g.moveTo(10, 4); g.lineTo(252, 4); g.lineTo(244, 52); g.lineTo(2, 52); g.closePath(); g.fill();
  g.fillStyle = color; g.fillRect(10, 4, 8, 48);
  g.font = '600 26px Inter, system-ui, sans-serif'; g.fillStyle = '#F5F7FA'; g.textBaseline = 'middle';
  let s = cleanName(name);
  while (g.measureText(s).width > 214 && s.length > 3) s = s.slice(0, -2) + '…';
  g.fillText(s, 28, 29);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const sp = new THREE.Sprite(mat); sp.renderOrder = 40; sp.scale.set(1.9, 0.42, 1);
  const bgMat = new THREE.SpriteMaterial({ color: '#0a0c12', transparent: true, opacity: 0.85, depthWrite: false, depthTest: false });
  const hpMat = new THREE.SpriteMaterial({ color: '#3dffb0', depthWrite: false, depthTest: false });
  const bg = new THREE.Sprite(bgMat), hp = new THREE.Sprite(hpMat);
  bg.renderOrder = 41; hp.renderOrder = 42;
  return { sp, tex, mat, bg, hp, bgMat, hpMat };
}
type Tag = ReturnType<typeof makeTag>;

/** jagged lightning polyline between two points */
function boltPoints(a: THREE.Vector3, b: THREE.Vector3, segs: number, out: Float32Array, jag: number) {
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const off = i === 0 || i === segs ? 0 : (Math.random() - 0.5) * jag;
    out[i * 3] = a.x + (b.x - a.x) * u + off;
    out[i * 3 + 1] = a.y + (b.y - a.y) * u + Math.abs(off) * 0.6 + Math.sin(u * Math.PI) * 0.8;
    out[i * 3 + 2] = a.z + (b.z - a.z) * u + (Math.random() - 0.5) * jag;
  }
}

/* ---------------------------------------------------------------- scene controller */
class Arena {
  root = new THREE.Group();
  kit: KartKit;
  colors: string[];
  tags: Tag[];
  views = new Map<KrMapId, ArenaView>();
  view: ArenaView | null = null;
  model: StageModel;
  shake = 0;
  private warm = new THREE.Scene();
  private stage = -1;
  private tracers: Tracer[] = [];
  private tracerMesh: THREE.InstancedMesh;
  private tracerGeo: THREE.BufferGeometry;
  private tracerMat: THREE.MeshBasicMaterial;
  private rockets: THREE.Group[] = [];
  private rocketGeo: THREE.BufferGeometry[] = [];
  private rocketMat: THREE.Material[] = [];
  private bolts: Bolt[] = [];
  private rings: Ring[] = [];
  private ringGeo = new THREE.RingGeometry(0.6, 1, 48);
  private beamGeo = new THREE.CylinderGeometry(1.1, 1.1, 14, 24, 1, true);
  private beams: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; t0: number; on: boolean }[] = [];
  private flash: THREE.PointLight;
  private flashT = -9;
  private cam: THREE.Camera | null = null;
  private v = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private dyn: ArenaDyn;
  private lastT = 0;
  constructor(private source: GameSource, private fx: Fx, private bus: CrowdBus, public low: boolean) {
    const n = source.participants.length;
    this.colors = kartColors(source);
    const lo = source.participants.map((p, i) => loadoutOf(p.loadout, i));
    this.kit = new KartKit(n, this.colors, lo.map((l) => l.colorSecondary), lo.map((l) => l.body as KrBody), lo.map((l) => l.number), low);
    this.root.add(this.kit.group);
    this.tags = source.participants.map((p, i) => makeTag(p.name, this.colors[i]));
    for (const t of this.tags) this.root.add(t.sp, t.bg, t.hp);
    this.model = new StageModel(source);
    for (const st of stagesOf(source).stages) {
      if (this.views.has(st.map)) continue;
      const v = new ArenaView(krMap(st.map), low);
      this.views.set(st.map, v);
      this.warm.add(v.group);
    }
    // gatling tracers
    this.tracerGeo = new THREE.CylinderGeometry(0.045, 0.045, 1, 6, 1, true); this.tracerGeo.rotateZ(Math.PI / 2); this.tracerGeo.translate(-0.5, 0, 0);
    this.tracerMat = new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
    this.tracerMesh = new THREE.InstancedMesh(this.tracerGeo, this.tracerMat, MAX_TRACERS);
    this.tracerMesh.frustumCulled = false; this.tracerMesh.renderOrder = 12;
    this.tracerMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let k = 0; k < MAX_TRACERS; k++) this.tracerMesh.setColorAt(k, new THREE.Color('#ffffff'));
    this.root.add(this.tracerMesh);
    // rockets and seekers (one pooled model per frame slot)
    const body = new THREE.CylinderGeometry(0.11, 0.13, 0.9, 10); body.rotateZ(-Math.PI / 2);
    const nose = new THREE.ConeGeometry(0.11, 0.3, 10); nose.rotateZ(-Math.PI / 2); nose.translate(0.6, 0, 0);
    const fin = new THREE.BoxGeometry(0.22, 0.32, 0.03); fin.translate(-0.36, 0, 0);
    const fin2 = fin.clone(); fin2.rotateX(Math.PI / 2);
    const flame = new THREE.ConeGeometry(0.16, 1.1, 10, 1, true); flame.rotateZ(Math.PI / 2); flame.translate(-1.0, 0, 0);
    const glow = new THREE.SphereGeometry(0.28, 12, 8); glow.translate(-0.5, 0, 0);
    this.rocketGeo.push(body, nose, fin, fin2, flame, glow);
    const mBody = new THREE.MeshStandardMaterial({ color: '#d8dce4', metalness: 0.7, roughness: 0.3 });
    const mNose = new THREE.MeshStandardMaterial({ color: '#ff5a2a', metalness: 0.4, roughness: 0.35, emissive: '#ff3a10', emissiveIntensity: 0.6 });
    const mSeek = new THREE.MeshStandardMaterial({ color: '#ff3ad8', metalness: 0.4, roughness: 0.35, emissive: '#ff3ad8', emissiveIntensity: 0.9 });
    const mFin = new THREE.MeshStandardMaterial({ color: '#2a2e38', metalness: 0.6, roughness: 0.4 });
    const mFlame = new THREE.MeshBasicMaterial({ color: '#ffb067', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const mGlow = new THREE.MeshBasicMaterial({ color: '#ff9a4a', transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.rocketMat.push(mBody, mNose, mSeek, mFin, mFlame, mGlow);
    for (let i = 0; i < KR_PROJ_SLOTS; i++) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(body, mBody), new THREE.Mesh(nose, mNose), new THREE.Mesh(fin, mFin), new THREE.Mesh(fin2, mFin), new THREE.Mesh(flame, mFlame), new THREE.Mesh(glow, mGlow));
      g.visible = false;
      g.userData.nose = g.children[1];
      this.rockets.push(g);
      this.root.add(g);
    }
    // arc lightning pool
    for (let i = 0; i < MAX_BOLTS; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(13 * 3), 3));
      const mat = new THREE.LineBasicMaterial({ color: '#bfe8ff', transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const line = new THREE.Line(geo, mat); line.frustumCulled = false; line.visible = false; line.renderOrder = 14;
      this.root.add(line);
      this.bolts.push({ line, geo, mat, t0: -9, from: -1, to: -1 });
    }
    // shockwave rings
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#ffb067', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(this.ringGeo, mat); mesh.rotation.x = -Math.PI / 2; mesh.position.y = 0.12; mesh.visible = false; mesh.renderOrder = 11;
      this.root.add(mesh);
      this.rings.push({ mesh, mat, t0: -9, scale: 1, on: false });
    }
    // respawn beams
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#7fd4ff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(this.beamGeo, mat); mesh.position.y = 7; mesh.visible = false; mesh.renderOrder = 10;
      this.root.add(mesh);
      this.beams.push({ mesh, mat, t0: -9, on: false });
    }
    this.flash = new THREE.PointLight('#ffa050', 0, 26, 1.6);
    this.flash.position.set(0, 3, 0);
    this.root.add(this.flash);
    this.dyn = { type: 'brawl', phase: 0, wall: 0, t: 0, crateVisible: () => true, flags: [{ x: 0, z: 0, state: 0 }, { x: 0, z: 0, state: 0 }], crown: { x: 0, z: 0, carried: false }, ring: 99, mines: [] };
    if (import.meta.env.DEV) (window as unknown as { __krArena?: Arena }).__krArena = this;
  }
  setCamera(c: THREE.Camera) { this.cam = c; }
  prewarm(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    if (!this.warm.children.length) return;
    try { void gl.compileAsync(this.warm, camera, scene); } catch { /* lazy */ }
  }
  private ensure(stage: number) {
    if (stage === this.stage && this.view) return;
    this.stage = stage;
    const plan = stagesOf(this.source).stages[Math.max(0, Math.min(stagesOf(this.source).stages.length - 1, stage))];
    const next = this.views.get(plan?.map ?? 'docks') ?? [...this.views.values()][0];
    if (this.view && this.view !== next) { this.root.remove(this.view.group); this.warm.add(this.view.group); }
    this.view = next;
    this.root.add(next.group);
    this.tracers.length = 0;
  }

  private boom(x: number, z: number, big: boolean, color = '#ff8a3a', t = this.source.t) {
    const s = big ? 1.6 : 1;
    this.fx.sparks?.emit({ n: big ? 120 : 60, x, y: 0.8, z, jitter: 0.5 * s, jitterY: 0.3, spread: 9 * s, up: 6 * s, life: 0.8, lifeVar: 0.3, size: 0.11, gravity: 10, drag: 1.2, color: new THREE.Color(color), colorVar: 0.15 });
    this.fx.sparks?.emit({ n: big ? 26 : 14, x, y: 1, z, jitter: 0.6 * s, spread: 2.5, up: 1.5, life: 0.35, size: big ? 1.6 : 1.1, size1: big ? 3.2 : 2.2, gravity: 0, color: new THREE.Color('#ffd28a') });
    this.fx.smoke?.emit({ n: big ? 22 : 12, x, y: 1, z, jitter: 0.8 * s, jitterY: 0.4, spread: 1.6, up: 2.2, life: 1.8, lifeVar: 0.6, size: 1.1 * s, size1: 3.4 * s, gravity: -1.2, drag: 1.5, color: new THREE.Color('#2a2624'), colorVar: 0.15, alpha: 0.55 });
    this.fx.debris?.emit({ n: big ? 28 : 10, x, y: 0.6, z, jitter: 0.4, spread: 6 * s, up: 6 * s, life: 1.3, size: 0.12, sizeVar: 0.6, gravity: 16, color: new THREE.Color('#1c1e24'), colorVar: 0.2, spin: 8 });
    const r = this.rings.find((q) => !q.on) ?? this.rings[0];
    r.on = true; r.t0 = t; r.scale = big ? 7 : 4.2; r.mesh.position.set(x, 0.12, z); r.mesh.visible = true; r.mat.color.set(color);
    this.flash.position.set(x, 2.5, z); this.flashT = t; this.flash.color.set(color);
    this.shake = Math.min(1, this.shake + (big ? 0.55 : 0.25));
  }

  onEvent(e: GameEvent, world: World) {
    const f = world.frame, n = this.source.participants.length;
    const ok = f.length >= n * KFS;
    switch (e.type) {
      case 'fire': {
        const x = e.x as number, z = e.z as number, yaw = e.yaw as number;
        this.fx.sparks?.emit({ n: 18, x, y: 1.05, z, jitter: 0.1, vx: Math.cos(yaw) * 6, vz: Math.sin(yaw) * 6, spread: 2, up: 0.6, life: 0.25, size: 0.09, gravity: 0, color: new THREE.Color(e.item === 'seeker' ? '#ff6ae0' : '#ffc27a') });
        this.fx.smoke?.emit({ n: 6, x: x - Math.cos(yaw) * 1.6, y: 0.9, z: z - Math.sin(yaw) * 1.6, jitter: 0.3, spread: 0.8, up: 0.6, life: 0.9, size: 0.5, size1: 1.6, gravity: -0.6, drag: 2, color: new THREE.Color('#5a5650'), alpha: 0.45 });
        world.hot = { x, z, t: e.t };
        break;
      }
      case 'gat': {
        const s = e.slot as number;
        const x = e.x as number, z = e.z as number, yaw = e.yaw as number;
        if (this.tracers.length >= MAX_TRACERS) this.tracers.shift();
        this.tracers.push({ x, z, dx: Math.cos(yaw), dz: Math.sin(yaw), len: Math.max(1, e.len as number), t0: e.t, color: new THREE.Color(this.colors[s]).lerp(new THREE.Color('#fff2b0'), 0.6).multiplyScalar(2.6) });
        if ((e.hit as number) >= 0) { const hx = x + Math.cos(yaw) * (e.len as number), hz = z + Math.sin(yaw) * (e.len as number); this.fx.sparks?.emit({ n: 6, x: hx, y: 0.9, z: hz, jitter: 0.2, spread: 4, up: 1.5, life: 0.25, size: 0.06, gravity: 8, color: new THREE.Color('#ffd27a') }); }
        world.hot = { x, z, t: e.t };
        break;
      }
      case 'boom': {
        if (e.quiet) break;
        const mine = e.kind === 'mine';
        this.boom(e.x as number, e.z as number, mine || (e.hit as number) >= 0, mine ? '#ff5a3a' : e.kind === 'seeker' ? '#ff6ae0' : '#ff9a4a', e.t);
        world.hot = { x: e.x as number, z: e.z as number, t: e.t };
        break;
      }
      case 'arc': {
        const s = e.slot as number;
        const targets = (e.targets as number[]) ?? [];
        if (ok) this.fx.sparks?.emit({ n: 60, x: kField(f, s, KF.X), y: 1.3, z: kField(f, s, KF.Z), jitter: 0.4, spread: 7, up: 2, life: 0.35, size: 0.08, gravity: 0, color: new THREE.Color('#9fe8ff') });
        targets.slice(0, MAX_BOLTS).forEach((t2, k) => { const b = this.bolts[k]; b.t0 = e.t; b.from = s; b.to = t2; });
        if (!targets.length) { const b = this.bolts[0]; b.t0 = e.t; b.from = s; b.to = -1; }
        this.bus.cue('gasp', 0.5);
        break;
      }
      case 'mine': this.fx.sparks?.emit({ n: 10, x: e.x as number, y: 0.3, z: e.z as number, jitter: 0.2, spread: 2, up: 1, life: 0.3, size: 0.06, gravity: 6, color: new THREE.Color('#ff5a3a') }); break;
      case 'hit': {
        if (e.why === 'ring' || !ok) break;
        const s = e.slot as number;
        this.fx.sparks?.emit({ n: 10, x: kField(f, s, KF.X), y: 0.9, z: kField(f, s, KF.Z), jitter: 0.4, spread: 4, up: 2, life: 0.35, size: 0.06, gravity: 8, color: new THREE.Color('#ffd27a') });
        break;
      }
      case 'block': if (ok) { const s = e.slot as number; this.fx.sparks?.emit({ n: 24, x: kField(f, s, KF.X), y: 1, z: kField(f, s, KF.Z), jitter: 1, spread: 3, up: 1, life: 0.4, size: 0.08, gravity: 0, color: new THREE.Color('#21e6ff') }); } break;
      case 'wreck': {
        const s = e.slot as number, x = e.x as number, z = e.z as number;
        const big = (e.carrier as boolean) || e.lives === 0;
        world.lastWreck = { slot: s, t: e.t, by: (e.by as number) ?? -1, x, z, big };
        world.hot = { x, z, t: e.t };
        this.boom(x, z, true, '#ff7a2d', e.t);
        this.fx.debris?.emit({ n: 26, x, y: 0.8, z, jitter: 0.5, spread: 7, up: 8, life: 1.6, size: 0.18, sizeVar: 0.7, gravity: 16, color: new THREE.Color(this.colors[s]), colorVar: 0.15, spin: 9 });
        this.bus.cue(big ? 'cheer' : 'gasp', big ? 0.95 : 0.7);
        break;
      }
      case 'respawn': {
        const b = this.beams.find((q) => !q.on) ?? this.beams[0];
        b.on = true; b.t0 = e.t; b.mesh.position.set(e.x as number, 7, e.z as number); b.mesh.visible = true; b.mat.color.set(this.colors[e.slot as number] ?? '#7fd4ff');
        this.fx.sparks?.emit({ n: 30, x: e.x as number, y: 0.3, z: e.z as number, jitter: 1, spread: 2, up: 4, life: 0.7, size: 0.07, gravity: -1, color: new THREE.Color(this.colors[e.slot as number] ?? '#7fd4ff') });
        break;
      }
      case 'jump': this.fx.sparks?.emit({ n: 16, x: e.x as number, y: 0.3, z: e.z as number, jitter: 0.6, spread: 3, up: 2, life: 0.4, size: 0.06, gravity: 8, color: new THREE.Color('#ffd27a') }); break;
      case 'land': this.fx.smoke?.emit({ n: 10, x: e.x as number, y: 0.2, z: e.z as number, jitter: 0.8, spread: 3, up: 0.6, life: 0.9, size: 0.5, size1: 1.8, gravity: 0, drag: 3, color: new THREE.Color(world.view?.look.fog ?? '#6a5a4a'), alpha: 0.5 }); break;
      case 'bump': {
        const p = Number(e.power ?? 8);
        this.fx.sparks?.emit({ n: Math.min(40, 8 + p * 1.5), x: e.x as number, y: 0.6, z: e.z as number, jitter: 0.3, spread: 5, up: 2, life: 0.4, size: 0.06, gravity: 9, color: new THREE.Color('#ffe2a0') });
        if (p > 11) { this.shake = Math.min(1, this.shake + 0.12); this.bus.cue('gasp', 0.35); }
        break;
      }
      case 'ram': this.bus.cue('cheer', 0.6); this.shake = Math.min(1, this.shake + 0.3); break;
      case 'crate': if (ok) { const s = e.slot as number; this.fx.sparks?.emit({ n: 26, x: kField(f, s, KF.X), y: 1.3, z: kField(f, s, KF.Z), jitter: 0.5, spread: 2.5, up: 2.5, life: 0.6, size: 0.07, gravity: 2, color: new THREE.Color('#ffd27a') }); } break;
      case 'streak': this.bus.cue('cheer', Number(e.n) >= 5 ? 1 : 0.8); break;
      case 'flag_take': this.bus.cue('gasp', 0.7); this.bus.setTension(0.8); break;
      case 'flag_return': if ((e.slot as number) >= 0) this.bus.cue('applause', 0.5); break;
      case 'capture': {
        const team = e.team as number;
        const b = world.view?.map.bases[team];
        if (b) {
          for (let k = 0; k < 4; k++) this.fx.sparks?.emit({ n: 70, x: b.x + (k - 1.5) * 1.2, y: 1, z: b.z, jitter: 0.3, spread: 6, up: 13, life: 1.5, size: 0.1, gravity: 9, color: new THREE.Color(TEAM_HEX[team]).lerp(new THREE.Color('#ffffff'), k * 0.15) });
          const r = this.rings.find((q) => !q.on) ?? this.rings[0];
          r.on = true; r.t0 = e.t; r.scale = 10; r.mesh.position.set(b.x, 0.15, b.z); r.mesh.visible = true; r.mat.color.set(TEAM_HEX[team]);
        }
        this.bus.cue('victory', 0.9);
        break;
      }
      case 'crown_take': this.bus.cue('cheer', 0.6); break;
      case 'crown_points': this.bus.setTension(Math.min(1, 0.5 + Number(e.points ?? 0) / 40)); break;
      case 'out': this.bus.cue('gasp', 0.9); break;
      case 'stage': this.bus.cue('applause', 0.6); break;
      case 'countdown': this.bus.cue('tension', 0.6); break;
      case 'go': this.bus.cue('cheer', 0.85); break;
      case 'stage_end': this.bus.cue('applause', 0.85); break;
      case 'winner': this.bus.cue('victory', 1); break;
    }
  }

  update(world: World, dt: number, wall: number) {
    const src = this.source, f = world.frame, n = src.participants.length;
    const ok = f.length >= n * KFS;
    const stage = ok ? Math.round(kGlobal(f, n, KG.Stage)) : 0;
    this.ensure(stage);
    const plan = stagesOf(src).stages[stage] ?? stagesOf(src).stages[0];
    world.stage = stage; world.view = this.view; world.type = plan?.type ?? 'brawl';
    world.phase = ok ? kGlobal(f, n, KG.Phase) : KP.Intro;
    world.pt = ok ? kGlobal(f, n, KG.PhaseTime) : 0;
    this.model.sync(stage);
    // arena dynamics
    const d = this.dyn;
    d.type = world.type; d.phase = world.phase; d.wall = wall; d.t = src.t;
    d.crateVisible = (id: number) => (world.phase === KP.Play || world.phase === KP.Results) && this.model.crateVisible(id, src.t);
    if (ok) {
      d.flags[0].x = kGlobal(f, n, KG.Flag0X); d.flags[0].z = kGlobal(f, n, KG.Flag0Z); d.flags[0].state = kGlobal(f, n, KG.Flag0State);
      d.flags[1].x = kGlobal(f, n, KG.Flag1X); d.flags[1].z = kGlobal(f, n, KG.Flag1Z); d.flags[1].state = kGlobal(f, n, KG.Flag1State);
      d.crown.x = kGlobal(f, n, KG.CrownX); d.crown.z = kGlobal(f, n, KG.CrownZ); d.crown.carried = kGlobal(f, n, KG.CrownSlot) >= 0;
      d.ring = kGlobal(f, n, KG.RingR);
    }
    d.mines = [...this.model.mines.values()];
    this.view!.update(d);
    this.shake = Math.max(0, this.shake - dt * 2.4);
    const since = src.t - this.flashT;
    this.flash.intensity = since >= 0 && since < 0.35 ? (1 - since / 0.35) * 60 : 0;
    // rockets from the frame's projectile slots
    for (let p = 0; p < KR_PROJ_SLOTS; p++) {
      const g = this.rockets[p];
      const kind = ok ? kProj(f, n, p, 0) : 0;
      g.visible = kind > 0;
      if (!g.visible) continue;
      const x = kProj(f, n, p, 1), z = kProj(f, n, p, 2), yaw = kProj(f, n, p, 3);
      g.position.set(x, 1.05, z);
      g.rotation.set(0, -yaw, Math.sin(wall * 30 + p) * 0.05);
      const sc = kind === 2 ? 0.85 : 1;
      g.scale.set(sc, sc, sc);
      (g.userData.nose as THREE.Mesh).material = this.rocketMat[kind === 3 ? 2 : 1];
      const fl = g.children[4] as THREE.Mesh;
      fl.scale.set(0.8 + Math.random() * 0.5, 1, 1);
      if (dt > 0 && Math.random() < (this.low ? 0.35 : 0.8)) this.fx.smoke?.emit({ n: 1, x: x - Math.cos(yaw) * 0.9, y: 1.05, z: z - Math.sin(yaw) * 0.9, jitter: 0.08, spread: 0.3, life: 0.9, lifeVar: 0.3, size: 0.25, size1: 1.1, gravity: -0.4, drag: 2, color: new THREE.Color(kind === 3 ? '#6a4a66' : '#8a8680'), alpha: 0.45 });
    }
    // tracers
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    let k = 0;
    this.tracers = this.tracers.filter((tr) => src.t - tr.t0 < tr.len / 80 + 0.06 && src.t >= tr.t0 - 0.05);
    for (const tr of this.tracers) {
      const dd = Math.min(tr.len, Math.max(0, (src.t - tr.t0) * 80));
      const L = Math.min(4, dd);
      p.set(tr.x + tr.dx * dd, 1.05, tr.z + tr.dz * dd);
      q.setFromAxisAngle(up, -Math.atan2(tr.dz, tr.dx));
      s.set(Math.max(0.01, L), 1, 1);
      m.compose(p, q, s);
      this.tracerMesh.setMatrixAt(k, m);
      this.tracerMesh.setColorAt(k, tr.color);
      if (++k >= MAX_TRACERS) break;
    }
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let j = k; j < MAX_TRACERS; j++) this.tracerMesh.setMatrixAt(j, zero);
    this.tracerMesh.instanceMatrix.needsUpdate = true;
    if (this.tracerMesh.instanceColor) this.tracerMesh.instanceColor.needsUpdate = true;
    // arc bolts
    for (const b of this.bolts) {
      const age = src.t - b.t0;
      const on = ok && age >= 0 && age < 0.4 && b.from >= 0;
      b.line.visible = on;
      if (!on) continue;
      const a = this.v.set(kField(f, b.from, KF.X), 1.4, kField(f, b.from, KF.Z));
      const c = b.to >= 0 ? this.v2.set(kField(f, b.to, KF.X), 1.0, kField(f, b.to, KF.Z)) : this.v2.set(a.x + Math.cos(wall * 9) * 6, 0.2, a.z + Math.sin(wall * 9) * 6);
      boltPoints(a, c, 12, b.geo.attributes.position.array as Float32Array, 1.1);
      b.geo.attributes.position.needsUpdate = true;
      b.mat.opacity = 1 - age / 0.4;
    }
    // shockwave rings and beams
    for (const r of this.rings) {
      if (!r.on) continue;
      const age = src.t - r.t0;
      if (age < 0 || age > 0.6) { r.on = false; r.mesh.visible = false; continue; }
      const u = age / 0.6;
      const sc = 0.5 + r.scale * (1 - (1 - u) * (1 - u));
      r.mesh.scale.set(sc, sc, sc);
      r.mat.opacity = (1 - u) * 0.85;
    }
    for (const b of this.beams) {
      if (!b.on) continue;
      const age = src.t - b.t0;
      if (age < 0 || age > 0.9) { b.on = false; b.mesh.visible = false; continue; }
      const u = age / 0.9;
      b.mat.opacity = Math.sin(u * Math.PI) * 0.55;
      b.mesh.scale.set(1 - u * 0.6, 1, 1 - u * 0.6);
    }
    // karts and tags
    const cam = this.cam;
    const shown: THREE.Vector3[] = [];
    const leader = ok ? Math.round(kGlobal(f, n, KG.Leader)) : -1;
    const ts = world.type === 'flag';
    for (let s2 = 0; s2 < n; s2++) {
      const st = ok ? kField(f, s2, KF.State) : KST.Idle;
      const x = ok ? kField(f, s2, KF.X) : 0, y = ok ? kField(f, s2, KF.Y) : 0, z = ok ? kField(f, s2, KF.Z) : 0;
      const fl = ok ? kField(f, s2, KF.Flags) : 0;
      const vis = this.kit.pose(s2, x, y, z, ok ? kField(f, s2, KF.Yaw) : 0, ok ? kField(f, s2, KF.Speed) : 0, ok ? kField(f, s2, KF.Drift) : 0, st, fl,
        ts && ok ? kField(f, s2, KF.Team) : -1, ok ? kField(f, s2, KF.Item) : 0, wall, dt);
      // tyre smoke while drifting hard, sparks while boosting
      if (vis && ok && dt > 0 && st === KST.Drive) {
        const drift = Math.abs(kField(f, s2, KF.Drift)), sp = Math.abs(kField(f, s2, KF.Speed));
        if (drift > 0.22 && sp > 8 && Math.random() < (this.low ? 0.25 : 0.6)) {
          this.kit.rear(s2, this.v);
          this.fx.smoke?.emit({ n: 1, x: this.v.x, y: 0.25, z: this.v.z, jitter: 0.5, spread: 0.6, up: 0.4, life: 0.8, size: 0.4, size1: 1.4, gravity: -0.3, drag: 2.5, color: new THREE.Color(world.view?.look.fog ?? '#888888').lerp(new THREE.Color('#d8d4cc'), 0.6), alpha: 0.35 });
        }
      }
      const tag = this.tags[s2];
      const hide = () => { tag.sp.visible = tag.bg.visible = tag.hp.visible = false; };
      if (!vis || !cam || st === KST.Wrecked || world.phase === KP.Ended) { hide(); continue; }
      tag.sp.position.set(x, y + 2.7, z);
      const dist = cam.position.distanceTo(tag.sp.position);
      const kk = Math.max(0.6, Math.min(2.6, dist / 16));
      tag.sp.scale.set(1.6 * kk, 0.35 * kk, 1);
      const want = n <= 8 || s2 === leader || s2 === world.follow || (fl & (KFL.HasFlag | KFL.HasCrown)) > 0;
      const show = dist < 80 && (dist > 9 || s2 === world.follow) && want && !shown.some((qq) => Math.abs(qq.x - x) < 1.8 && Math.abs(qq.z - z) < 1.8);
      tag.sp.visible = show;
      if (show) shown.push(tag.sp.position.clone());
      const hp = ok ? kField(f, s2, KF.Hp) / 100 : 1;
      const barOn = dist < 52 && dist > 7 && world.phase === KP.Play;
      tag.bg.visible = tag.hp.visible = barOn;
      if (barOn) {
        const W = 1.1 * kk, H = 0.08 * kk, yb = y + (show ? 2.35 : 2.5);
        tag.bg.position.set(x, yb, z); tag.bg.scale.set(W + 0.04 * kk, H + 0.04 * kk, 1);
        tag.hp.scale.set(Math.max(0.001, W * hp), H, 1);
        const right = this.v.set(1, 0, 0).applyQuaternion(cam.quaternion);
        tag.hp.position.set(x, yb, z).addScaledVector(right, -(W - W * hp) / 2);
        tag.hpMat.color.set(hp > 0.6 ? '#3dffb0' : hp > 0.3 ? '#ffc23d' : '#ff4a5a');
      }
    }
    this.kit.commit();
    // crowd tension: time pressure, close scores, ring
    if (ok) {
      const tl = kGlobal(f, n, KG.TimeLeft);
      let ten = world.phase === KP.Play ? 0.3 + 0.4 * Math.max(0, 1 - tl / 30) : world.phase === KP.Countdown ? 0.55 : 0.12;
      if (world.type === 'flag') ten += 0.15 * Math.max(kGlobal(f, n, KG.Score0), kGlobal(f, n, KG.Score1));
      if (world.type === 'final') ten += Math.max(0, (40 - kGlobal(f, n, KG.RingR)) / 60);
      this.bus.setTension(Math.min(1, ten));
    }
    this.lastT = src.t;
  }

  dispose() {
    for (const v of this.views.values()) v.dispose();
    this.kit.dispose();
    for (const t of this.tags) { t.tex.dispose(); t.mat.dispose(); t.bgMat.dispose(); t.hpMat.dispose(); }
    this.tracerGeo.dispose(); this.tracerMat.dispose(); this.tracerMesh.dispose();
    for (const g of this.rocketGeo) g.dispose();
    for (const mm of this.rocketMat) mm.dispose();
    for (const b of this.bolts) { b.geo.dispose(); b.mat.dispose(); }
    for (const r of this.rings) r.mat.dispose();
    for (const b of this.beams) b.mat.dispose();
    this.ringGeo.dispose(); this.beamGeo.dispose();
  }
}

/* ---------------------------------------------------------------- React glue */
function Rig({ source, world, fx, onEvent, timeScale, bus, arenaRef, low, follow }: {
  source: GameSource; world: World; fx: Fx; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>;
  timeScale: { current: number }; bus: CrowdBus; arenaRef: React.MutableRefObject<Arena | null>; low: boolean; follow: number | null;
}) {
  const arena = useMemo(() => new Arena(source, fx, bus, low), [source, fx, bus]); // eslint-disable-line react-hooks/exhaustive-deps
  arena.low = low;
  useDisposeLater(() => arena.dispose(), [arena]);
  arenaRef.current = arena;
  const camera = useThree((s) => s.camera), gl = useThree((s) => s.gl), scene = useThree((s) => s.scene);
  arena.setCamera(camera);
  world.follow = follow ?? -1;
  useEffect(() => { const a = window.setTimeout(() => arena.prewarm(gl, scene, camera), 1500); return () => window.clearTimeout(a); }, [arena, gl, scene, camera]);
  useFrame((st, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    timeScale.current = Math.max(0.05, source.rate || 0.0001);
    for (const e of source.drainEvents()) { onEvent.current?.(e); arena.onEvent(e, world); }
    arena.update(world, Math.min(0.05, rdt) * (source.rate > 0 ? Math.min(3, source.rate) : 0), st.clock.elapsedTime);
  });
  return <primitive object={arena.root} />;
}

/** image based light strength per arena: night docks stay dark and moody, daylight quarry is bright */
const ENV: Record<string, number> = { docks: 0.28, quarry: 0.55, rink: 0.32, foundry: 0.45 };
function StageLights({ world }: { world: World }) {
  const scene = useThree((s) => s.scene);
  const amb = useRef<THREE.AmbientLight>(null), key = useRef<THREE.DirectionalLight>(null), rim = useRef<THREE.DirectionalLight>(null), hemi = useRef<THREE.HemisphereLight>(null);
  const c = useMemo(() => new THREE.Color(), []);
  useFrame(() => {
    const L = world.view?.look ?? LOOKS.docks;
    if (amb.current) amb.current.intensity += (L.amb - amb.current.intensity) * 0.05;
    if (key.current) { key.current.intensity += (L.key - key.current.intensity) * 0.05; key.current.color.lerp(c.set(L.keyColor), 0.05); }
    if (rim.current) rim.current.color.lerp(c.set(L.rim), 0.05);
    if (hemi.current) { hemi.current.color.lerp(c.set(L.hemiTop), 0.05); hemi.current.groundColor.lerp(c.set(L.hemiBottom), 0.05); }
    const env = ENV[world.view?.map.id ?? 'docks'] ?? 0.6;
    scene.environmentIntensity += (env - scene.environmentIntensity) * 0.05;
  });
  return (
    <>
      <ambientLight ref={amb} intensity={0.5} color="#c8d4ec" />
      <directionalLight ref={key} position={[-50, 80, 40]} intensity={2.2} color="#ffd3a0" />
      <directionalLight ref={rim} position={[60, 25, -50]} intensity={1.1} color="#21e6ff" />
      <hemisphereLight ref={hemi} args={['#8fa8d8', '#2a2018', 0.4]} />
    </>
  );
}

/* ---------------------------------------------------------------- camera director */
type Shot = 'wide' | 'chase' | 'wreck' | 'low';
function Director({ mode, follow, world, arenaRef, source }: { mode: string; follow: number | null; world: World; arenaRef: React.MutableRefObject<Arena | null>; source: GameSource }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({
    p: new THREE.Vector3(-60, 30, 40), l: new THREE.Vector3(), init: false, orbit: 0.6, lastStage: -1, lastPhase: -1,
    shot: 'wide' as Shot, until: 0, subject: -1, seenWreck: -1, nextChase: 6, tp: new THREE.Vector3(), tl: new THREE.Vector3(), side: 1, fov: 45,
  });
  useFrame((st, rdt) => {
    if (mode === 'free') return;
    const dt = Math.min(0.05, rdt);
    const c = cur.current;
    const f = world.frame, n = source.participants.length;
    const ok = f.length >= n * KFS;
    const view = world.view;
    if (!view) return;
    const W = view.map.W, D = view.map.D;
    const portrait = size.width / Math.max(1, size.height) < 0.95;
    const wall = st.clock.elapsedTime;
    const X = (s: number) => kField(f, s, KF.X), Y = (s: number) => kField(f, s, KF.Y), Z = (s: number) => kField(f, s, KF.Z), YAW = (s: number) => kField(f, s, KF.Yaw);
    const alive = (s: number) => { const stt = kField(f, s, KF.State); return stt !== KST.Out && stt !== KST.Wrecked && !(kField(f, s, KF.Flags) & KFL.Eliminated); };
    if (world.stage !== c.lastStage || world.phase !== c.lastPhase) { c.init = world.stage === c.lastStage; c.lastStage = world.stage; c.lastPhase = world.phase; c.shot = 'wide'; c.until = 0; }
    let px = 0, py = 0, pz = 0, fx = 0, fy = 0, fz = 0, k = 2, fov = 45;
    const chase = (s: number, back: number, up: number, side = 0) => {
      const yaw = YAW(s);
      fx = X(s) + Math.cos(yaw) * 9; fy = 0.4; fz = Z(s) + Math.sin(yaw) * 9;
      px = X(s) - Math.cos(yaw) * back - Math.sin(yaw) * side; py = Math.max(0, Y(s)) + up; pz = Z(s) - Math.sin(yaw) * back + Math.cos(yaw) * side;
    };
    const centroid = () => {
      let cx = 0, cz = 0, m = 0, spread = 0;
      for (let s = 0; s < n; s++) if (alive(s)) { cx += X(s); cz += Z(s); m++; }
      if (m) { cx /= m; cz /= m; }
      for (let s = 0; s < n; s++) if (alive(s)) spread = Math.max(spread, Math.hypot(X(s) - cx, Z(s) - cz));
      return { cx, cz, m, spread };
    };
    const followSlot = follow != null && follow >= 0 && follow < n && ok && alive(follow) ? follow : -1;
    const leader = ok ? Math.round(kGlobal(f, n, KG.Leader)) : -1;
    if (!ok) { px = -W * 0.9; py = W * 0.5; pz = D; }
    else if (mode === 'overview') { px = 0.01; py = W * (portrait ? 1.45 : 0.95); pz = D * (portrait ? 0.9 : 0.62); k = 1.6; }
    else if ((mode === 'follow' && followSlot >= 0) || (mode === 'leader' && leader >= 0 && alive(leader))) {
      chase(mode === 'follow' ? followSlot : leader, portrait ? 11 : 9.5, 4.6); k = 4; fov = 50;
    } else {
      const ph = world.phase;
      if (ph === KP.Intro) {
        c.orbit += dt * 0.2;
        const u = Math.min(1, world.pt / 4);
        const rr = W * (0.95 - u * 0.25), h = W * (0.5 - u * 0.18) + 4;
        px = Math.cos(c.orbit) * rr; py = h; pz = Math.sin(c.orbit) * rr * 0.75; fx = 0; fy = 0; fz = 0; k = 1.3;
      } else if (ph === KP.Countdown) {
        // low grid shot down the line of karts
        const { cx, cz } = centroid();
        c.orbit += dt * 0.12;
        px = cx + Math.cos(c.orbit) * W * 0.42; py = 4.5; pz = cz + Math.sin(c.orbit) * D * 0.42; fx = cx * 0.4; fy = 1; fz = cz * 0.4; k = 2; fov = 50;
      } else if (ph === KP.Results || ph === KP.Ended) {
        c.orbit += dt * 0.25;
        let w = -1;
        for (let s = 0; s < n; s++) if (kField(f, s, KF.State) === KST.Victory) { w = s; break; }
        if (w >= 0 && ph === KP.Ended) { fx = X(w); fy = 1.2; fz = Z(w); px = X(w) + Math.cos(c.orbit) * 6; py = 2.6; pz = Z(w) + Math.sin(c.orbit) * 6; k = 3; fov = 40; }
        else { const { cx, cz, spread } = centroid(); const rr = Math.max(14, spread + 9); fx = cx; fy = 1; fz = cz; px = cx + Math.cos(c.orbit) * rr; py = rr * 0.55; pz = cz + Math.sin(c.orbit) * rr; k = 2.2; }
      } else {
        // play: pick a shot
        const lw = world.lastWreck;
        if (lw && lw.t !== c.seenWreck && source.t - lw.t < 0.3 && source.t >= lw.t && (lw.big || wall > c.until - 0.3 || c.shot === 'wide')) {
          c.seenWreck = lw.t; c.shot = 'wreck'; c.until = wall + (lw.big ? 3 : 2.2); c.subject = lw.slot; c.init = false;
          (c as unknown as { wx: number; wz: number }).wx = lw.x; (c as unknown as { wz: number }).wz = lw.z;
          if (lw.big && source.slowmo) source.slowmo(0.35, 0.9);
        } else if (c.shot !== 'wreck' && wall > c.nextChase) {
          // chase cam on the most important kart: a flag or crown carrier, else the leader
          let subj = -1;
          for (let s = 0; s < n; s++) if (alive(s) && (kField(f, s, KF.Flags) & (KFL.HasFlag | KFL.HasCrown))) { subj = s; break; }
          if (subj < 0) subj = leader >= 0 && alive(leader) ? leader : -1;
          if (subj >= 0) { c.shot = Math.random() < 0.6 ? 'chase' : 'low'; c.subject = subj; c.until = wall + 4.5; c.side = Math.random() < 0.5 ? -1 : 1; c.init = false; }
          c.nextChase = wall + 9 + Math.random() * 5;
        }
        if (c.shot !== 'wide' && (wall > c.until || (c.shot !== 'wreck' && (c.subject < 0 || !alive(c.subject))))) { c.shot = 'wide'; c.init = false; }
        if (c.shot === 'wreck') {
          const wx = (c as unknown as { wx: number }).wx, wz = (c as unknown as { wz: number }).wz;
          c.orbit += dt * 0.45;
          fx = wx; fy = 0.6; fz = wz; px = wx + Math.cos(c.orbit) * 8.5; py = 3.6; pz = wz + Math.sin(c.orbit) * 8.5; k = 3.5; fov = 44;
        } else if (c.shot === 'chase') { chase(c.subject, 9.5, 4.4, c.side * 1.4); k = 4; fov = 50; }
        else if (c.shot === 'low') {
          // trackside: a fixed point ahead of the kart, panning as it passes
          const s = c.subject, yaw = YAW(s);
          const ax = (c as unknown as { ax?: number }).ax, az = (c as unknown as { az?: number }).az;
          if (ax === undefined || !c.init) { (c as unknown as { ax: number }).ax = Math.max(-W / 2 - 2, Math.min(W / 2 + 2, X(s) + Math.cos(yaw) * 24 - Math.sin(yaw) * 10 * c.side)); (c as unknown as { az: number }).az = Math.max(-D / 2 - 2, Math.min(D / 2 + 2, Z(s) + Math.sin(yaw) * 24 + Math.cos(yaw) * 10 * c.side)); }
          px = (c as unknown as { ax: number }).ax; py = 6.5; pz = (c as unknown as { az: number }).az; fx = X(s); fy = 0.6; fz = Z(s); k = 5; fov = 38;
        } else {
          // wide broadcast camera framing the action, biased toward the latest hot spot
          const { cx, cz, m, spread } = centroid();
          const hot = world.hot && source.t - world.hot.t < 2.5 ? world.hot : null;
          let tx = cx, tz = cz;
          if (world.type === 'flag' || world.type === 'crown') {
            for (let s = 0; s < n; s++) if (alive(s) && (kField(f, s, KF.Flags) & (KFL.HasFlag | KFL.HasCrown))) { tx = tx * 0.4 + X(s) * 0.6; tz = tz * 0.4 + Z(s) * 0.6; break; }
          }
          if (hot) { tx = tx * 0.5 + hot.x * 0.5; tz = tz * 0.5 + hot.z * 0.5; }
          const dist = Math.max(m <= 2 ? 14 : 18, Math.min(W * 0.6, spread * 0.8 + 11)) * (portrait ? 1.45 : 1);
          c.orbit += dt * 0.035;
          fx = tx; fy = 0.5; fz = tz;
          px = tx + Math.cos(c.orbit) * dist * 0.8; py = dist * 0.62 + 3; pz = tz + Math.sin(c.orbit) * dist; k = 1.5;
        }
      }
    }
    const P = c.tp.set(px, py, pz), Lk = c.tl.set(fx, fy, fz);
    if (!c.init) { c.p.copy(P); c.l.copy(Lk); c.init = true; }
    c.p.lerp(P, 1 - Math.exp(-dt * k));
    c.l.lerp(Lk, 1 - Math.exp(-dt * k * 1.4));
    camera.position.copy(c.p);
    if (camera.position.y < 0.8) camera.position.y = 0.8;
    const sh = arenaRef.current?.shake ?? 0;
    if (sh > 0.01) { const t = wall * 41; camera.position.x += Math.sin(t) * sh * 0.32; camera.position.y += Math.cos(t * 1.3) * sh * 0.24; }
    camera.lookAt(c.l);
    c.fov += (fov - c.fov) * Math.min(1, dt * 2.5);
    if (Math.abs(camera.fov - c.fov) > 0.05) { camera.fov = c.fov; camera.updateProjectionMatrix(); }
  });
  return null;
}

const FORMERS = [
  { intensity: 2.2, color: '#ffffff', position: [0, 9, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [10, 10, 1] as [number, number, number] },
  { intensity: 1.2, color: '#ffd2a0', position: [-9, 3, 4] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
  { intensity: 1.0, color: '#8ad8ff', position: [9, 3, -4] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
];

export function KartStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#07080c' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/kartriot.jpg" label="Rolling onto the grid" />}>
      {(stage) => <KartCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function KartCanvas({ source, camera, follow, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const world = useMemo<World>(() => ({ frame: [], stage: 0, phase: 0, pt: 0, follow: -1, view: null, type: 'brawl', lastWreck: null, hot: null }), []);
  const sparksRef = useRef<ParticlesHandle>(null), debrisRef = useRef<ParticlesHandle>(null), smokeRef = useRef<ParticlesHandle>(null);
  const fx = useMemo<Fx>(() => ({ get sparks() { return sparksRef.current; }, get debris() { return debrisRef.current; }, get smoke() { return smokeRef.current; } }) as Fx, []);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const tex = useMemo(() => dotTex(), []);
  const bus = useMemo(() => createCrowdBus(), [source]);
  const arenaRef = useRef<Arena | null>(null);
  const seed = useMemo(() => matchSeed(source as unknown as Parameters<typeof matchSeed>[0]), [source]);
  const colors = useMemo(() => kartColors(source), [source]);
  const team = source.modeId.startsWith('ctf');
  return (
    <Canvas frameloop={stage.frameloop} dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]} eventSource={stage.eventSource} onCreated={stage.onCreated}
      camera={{ position: [-60, 30, 40], fov: 45, near: 0.3, far: 2400 }} gl={{ antialias: !initialLow, powerPreference: 'high-performance' }} style={{ position: 'absolute', inset: 0 }}>
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <group position={[0, STADIUM_Y, 0]}>
          <Stadium bus={bus} game="kartriot" venue={source.venue} seed={seed} layout="bowl" bounds={{ w: 100, d: 74 }} scale={1.7} teamColors={team ? TEAM_HEX : colors.slice(0, 4)} muted={muted} lite={lite || low} />
        </group>
      </Suspense>
      <Suspense fallback={null}>
        <DeferredEnv k="kartriot"><FormerSet bg="#0b0d12" formers={FORMERS} /></DeferredEnv>
      </Suspense>
      <StageLights world={world} />
      <Rig source={source} world={world} fx={fx} onEvent={onEventRef} timeScale={timeScale} bus={bus} arenaRef={arenaRef} low={low} follow={follow ?? null} />
      <Particles ref={sparksRef} max={low ? 900 : 2600} map={tex} additive stretch={0.04} hot={0.6} floor={-1} timeScale={timeScale} />
      <Particles ref={debrisRef} max={low ? 300 : 900} map={tex} floor={0} timeScale={timeScale} />
      <Particles ref={smokeRef} max={low ? 500 : 1600} map={tex} floor={-5} timeScale={timeScale} />
      <Director mode={camera} follow={follow} world={world} arenaRef={arenaRef} source={source} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 0, 0]} minDistance={4} maxDistance={220} maxPolarAngle={1.5} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.8, luminanceThreshold: 0.88, luminanceSmoothing: 0.15 }} vignette={{ offset: 0.3, darkness: 0.6 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default KartStage;
