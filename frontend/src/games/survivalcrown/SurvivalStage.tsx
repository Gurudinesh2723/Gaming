/**
 * ProxPlay Survival Crown 3D stage: four round arenas inside the shared bowl stadium with the robot agent crowd.
 * Agents are instanced robot soldiers posed from server frames; bolts are drawn as tracers from shot events; meteors,
 * gear, uplinks, the storm wall and the crown follow the same deterministic round layout and timing as the server.
 * A camera director cuts between drops, firefights, eliminations, the storm edge and the crown.
 */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { scBlocked, type GameEvent } from '@vortrix/sim';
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
import { RoundModel, SCF, SCG, SCP, SCS, SFL, SST, agentColors, goTimeOf, loadoutOf, roundsOf, scField, scGlobal } from './frames';
import { ArenaView, LOOKS } from './arenaView';
import { SoldierKit } from './soldierKit';

const STADIUM_Y = -1.6;
const MAX_TRACERS = 96;
interface Fx { sparks: ParticlesHandle | null; debris: ParticlesHandle | null }
interface World { frame: number[]; round: number; phase: number; pt: number; follow: number; view: ArenaView | null; lastDown: { slot: number; t: number; by: number } | null }
interface Tracer { x: number; z: number; dx: number; dz: number; len: number; t0: number; color: THREE.Color; y: number }

function makeTag(name: string, color: string) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 56;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(7,9,14,0.8)';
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
  const shMat = new THREE.SpriteMaterial({ color: '#21e6ff', depthWrite: false, depthTest: false });
  const bg = new THREE.Sprite(bgMat), hp = new THREE.Sprite(hpMat), sh = new THREE.Sprite(shMat);
  for (const q of [bg, hp, sh]) q.renderOrder = 41;
  hp.renderOrder = 42; sh.renderOrder = 43;
  return { sp, tex, mat, bg, hp, sh, bgMat, hpMat, shMat };
}
type Tag = ReturnType<typeof makeTag>;

/* ---------------------------------------------------------------- scene controller */
class Arena {
  root = new THREE.Group();
  kit: SoldierKit;
  colors: string[];
  tags: Tag[];
  views: ArenaView[] = [];
  view: ArenaView | null = null;
  model: RoundModel;
  shake = 0;
  private warm = new THREE.Scene();
  private round = -1;
  private tracers: Tracer[] = [];
  private tracerMesh: THREE.InstancedMesh;
  private tracerGeo: THREE.BufferGeometry;
  private tracerMat: THREE.MeshBasicMaterial;
  private cam: THREE.Camera | null = null;
  private v = new THREE.Vector3();
  constructor(private source: GameSource, private fx: Fx, private bus: CrowdBus, public low: boolean) {
    const n = source.participants.length;
    this.colors = agentColors(source);
    const sec = source.participants.map((p, i) => loadoutOf(p.loadout, i).colorSecondary);
    this.kit = new SoldierKit(n, this.colors, sec);
    this.root.add(this.kit.group);
    this.tags = source.participants.map((p, i) => makeTag(p.name, this.colors[i]));
    for (const t of this.tags) this.root.add(t.sp, t.bg, t.hp, t.sh);
    this.model = new RoundModel(source);
    for (const a of roundsOf(source).arenas) { const v = new ArenaView(a, low); this.views.push(v); this.warm.add(v.group); }
    this.tracerGeo = new THREE.CylinderGeometry(0.05, 0.05, 1, 6, 1, true); this.tracerGeo.rotateZ(Math.PI / 2); this.tracerGeo.translate(-0.5, 0, 0);
    this.tracerMat = new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
    this.tracerMesh = new THREE.InstancedMesh(this.tracerGeo, this.tracerMat, MAX_TRACERS);
    this.tracerMesh.frustumCulled = false; this.tracerMesh.renderOrder = 12;
    this.tracerMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let k = 0; k < MAX_TRACERS; k++) this.tracerMesh.setColorAt(k, new THREE.Color('#ffffff'));
    this.root.add(this.tracerMesh);
    if (import.meta.env.DEV) (window as unknown as { __scArena?: Arena }).__scArena = this;
  }
  setCamera(c: THREE.Camera) { this.cam = c; }
  prewarm(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    if (!this.warm.children.length) return;
    try { void gl.compileAsync(this.warm, camera, scene); } catch { /* lazy */ }
  }
  private ensure(round: number) {
    if (round === this.round && this.view) return;
    this.round = round;
    if (this.view) { this.root.remove(this.view.group); this.warm.add(this.view.group); }
    this.view = this.views[Math.max(0, Math.min(this.views.length - 1, round))];
    this.root.add(this.view.group);
    this.tracers.length = 0;
  }

  onEvent(e: GameEvent, world: World) {
    const f = world.frame, n = this.source.participants.length;
    const ok = f.length >= n * SCS;
    const pos = (s: number) => this.v.set(scField(f, s, SCF.X), scField(f, s, SCF.Y), scField(f, s, SCF.Z));
    switch (e.type) {
      case 'shot': {
        const s = e.slot as number;
        this.kit.fire(s);
        const x = e.x as number, z = e.z as number, dx = e.dx as number, dz = e.dz as number;
        let len = 28;
        const ar = this.view?.arena;
        if (ar) { const b = scBlocked(ar, x, z, x + dx * 28, z + dz * 28); if (b !== null) len = 28 * b; }
        if (ok) for (let k = 0; k < n; k++) {
          if (k === s || (scField(f, k, SCF.Flags) & SFL.Eliminated) || scField(f, k, SCF.State) === SST.Down) continue;
          const px = scField(f, k, SCF.X) - x, pz = scField(f, k, SCF.Z) - z, along = px * dx + pz * dz;
          if (along > 0 && along < len && Math.abs(px * dz - pz * dx) < 0.75) len = along;
        }
        if (this.tracers.length >= MAX_TRACERS) this.tracers.shift();
        this.tracers.push({ x: x + dx * 0.7, z: z + dz * 0.7, dx, dz, len: Math.max(1, len - 0.7), t0: e.t, color: new THREE.Color(this.colors[s]).lerp(new THREE.Color('#ffffff'), 0.35).multiplyScalar(2.4), y: 1.62 });
        break;
      }
      case 'hit': {
        const s = e.slot as number;
        if (ok && e.why !== 'storm') { const p = pos(s); this.fx.sparks?.emit({ n: e.why === 'meteor' ? 50 : 14, x: p.x, y: p.y + 1.1, z: p.z, jitter: 0.25, spread: 4, up: 2, life: 0.4, size: 0.06, gravity: 8, color: new THREE.Color(e.why === 'meteor' ? '#ff8a3a' : '#ffd27a') }); }
        break;
      }
      case 'impact': this.fx.sparks?.emit({ n: 8, x: e.x as number, y: 1.2, z: e.z as number, jitter: 0.1, spread: 3, up: 1.5, life: 0.3, size: 0.05, gravity: 6, color: new THREE.Color('#9fd8ff') }); break;
      case 'down': {
        const s = e.slot as number;
        world.lastDown = { slot: s, t: e.t, by: (e.by as number) ?? -1 };
        if (ok) { const p = pos(s); this.fx.sparks?.emit({ n: 90, x: p.x, y: 1, z: p.z, jitter: 0.6, jitterY: 0.6, spread: 6, up: 5, life: 1.1, size: 0.09, gravity: 7, color: new THREE.Color(this.colors[s]) }); this.fx.debris?.emit({ n: 24, x: p.x, y: 0.8, z: p.z, jitter: 0.4, spread: 4, up: 4, life: 1.4, size: 0.14, sizeVar: 0.6, gravity: 14, color: new THREE.Color('#2a2e38'), colorVar: 0.2, spin: 6 }); }
        this.shake = Math.min(1, this.shake + 0.4);
        this.bus.cue(e.contract ? 'cheer' : 'gasp', e.contract ? 0.85 : 0.65);
        break;
      }
      case 'meteor': {
        const x = e.x as number, z = e.z as number, r = e.r as number;
        this.fx.debris?.emit({ n: 70, x, y: 0.3, z, jitter: r * 0.4, spread: 9, up: 9, life: 1.6, size: 0.22, sizeVar: 0.7, gravity: 16, color: new THREE.Color('#5a3a28'), colorVar: 0.3, spin: 5 });
        this.fx.sparks?.emit({ n: 140, x, y: 0.5, z, jitter: r * 0.5, spread: 10, up: 7, life: 0.9, size: 0.1, gravity: 9, color: new THREE.Color('#ff7a2d') });
        this.shake = Math.min(1, this.shake + 0.6);
        this.bus.cue('gasp', 0.7);
        break;
      }
      case 'land': {
        const x = e.x as number, z = e.z as number;
        this.fx.debris?.emit({ n: 30, x, y: 0.1, z, jitter: 0.8, spread: 5, up: 3, life: 0.9, size: 0.15, sizeVar: 0.6, gravity: 12, color: new THREE.Color('#8a7a62'), colorVar: 0.3 });
        this.fx.sparks?.emit({ n: 26, x, y: 0.2, z, jitter: 0.5, spread: 4, up: 1.5, life: 0.5, size: 0.07, gravity: 4, color: new THREE.Color('#ffb067') });
        break;
      }
      case 'pickup': if (ok) { const p = pos(e.slot as number); this.fx.sparks?.emit({ n: 30, x: p.x, y: 1.1, z: p.z, jitter: 0.4, spread: 2.5, up: 2.5, life: 0.6, size: 0.07, gravity: 2, color: new THREE.Color(e.kind === 'weapon' ? '#ff7a3d' : e.kind === 'armor' ? '#7fd4ff' : e.kind === 'medkit' ? '#3dffb0' : '#21e6ff') }); } break;
      case 'heal': this.bus.cue('applause', 0.25); break;
      case 'dash': if (ok) { const p = pos(e.slot as number); this.fx.sparks?.emit({ n: 14, x: p.x, y: 0.6, z: p.z, jitter: 0.3, spread: 2, up: 0.5, life: 0.35, size: 0.06, gravity: 0, color: new THREE.Color(this.colors[e.slot as number]) }); } break;
      case 'crown': this.bus.cue('cheer', 0.5 + Number(e.meter ?? 0) * 0.4); this.bus.setTension(Math.min(1, 0.5 + Number(e.meter ?? 0) * 0.5)); break;
      case 'uplink': if ((e.slot as number) >= 0) this.bus.cue('applause', 0.3); break;
      case 'round': this.bus.cue('applause', 0.6); break;
      case 'countdown': this.bus.cue('tension', 0.6); break;
      case 'go': this.bus.cue('cheer', 0.8); break;
      case 'round_end': this.bus.cue('applause', 0.85); break;
      case 'winner': this.bus.cue('victory', 1); break;
    }
  }

  update(world: World, dt: number, wall: number) {
    const src = this.source, f = world.frame, n = src.participants.length;
    const ok = f.length >= n * SCS;
    const round = ok ? Math.round(scGlobal(f, n, SCG.Round)) : 0;
    this.ensure(round);
    world.round = round; world.view = this.view;
    world.phase = ok ? scGlobal(f, n, SCG.Phase) : SCP.Intro;
    world.pt = ok ? scGlobal(f, n, SCG.PhaseTime) : 0;
    this.model.sync(round);
    const go = world.phase >= SCP.Play ? goTimeOf(src, round) : null;
    const rt = go === null ? null : src.t - go;
    this.view!.update(world.phase === SCP.Play || world.phase === SCP.Results ? rt : null, wall, this.model.taken, this.model.uplink, this.colors, ok ? scGlobal(f, n, SCG.CrownMeter) : 0, ok ? scGlobal(f, n, SCG.CrownSlot) : -1);
    this.shake = Math.max(0, this.shake - dt * 2.4);
    // tracers
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    let k = 0;
    this.tracers = this.tracers.filter((tr) => src.t - tr.t0 < tr.len / 40 + 0.08 && src.t >= tr.t0 - 0.05);
    for (const tr of this.tracers) {
      const d = Math.min(tr.len, Math.max(0, (src.t - tr.t0) * 40));
      const L = Math.min(3.2, d);
      p.set(tr.x + tr.dx * d, tr.y, tr.z + tr.dz * d);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2(tr.dz, tr.dx));
      s.set(Math.max(0.01, L), 1, 1);
      m.compose(p, q, s);
      this.tracerMesh.setMatrixAt(k, m);
      this.tracerMesh.setColorAt(k, tr.color);
      if (++k >= MAX_TRACERS) break;
    }
    for (let j = k; j < MAX_TRACERS; j++) this.tracerMesh.setMatrixAt(j, new THREE.Matrix4().makeScale(0, 0, 0));
    this.tracerMesh.count = MAX_TRACERS;
    this.tracerMesh.instanceMatrix.needsUpdate = true;
    if (this.tracerMesh.instanceColor) this.tracerMesh.instanceColor.needsUpdate = true;
    // agents and tags
    const cam = this.cam;
    const want = new Set<number>();
    if (ok) {
      const alive: number[] = [];
      for (let s2 = 0; s2 < n; s2++) if (!(scField(f, s2, SCF.Flags) & SFL.Eliminated) && scField(f, s2, SCF.State) !== SST.Out) alive.push(s2);
      if (alive.length <= 8) alive.forEach((s2) => want.add(s2));
      const lead = Math.round(scGlobal(f, n, SCG.Leader)); if (lead >= 0) want.add(lead);
      if (world.follow >= 0) want.add(world.follow);
    }
    const shown: THREE.Vector3[] = [];
    for (let s2 = 0; s2 < n; s2++) {
      const st = ok ? scField(f, s2, SCF.State) : SST.Idle;
      const x = ok ? scField(f, s2, SCF.X) : 0, y = ok ? scField(f, s2, SCF.Y) : 0, z = ok ? scField(f, s2, SCF.Z) : 0;
      const sp = 0; void sp;
      const vis = this.kit.pose(s2, x, y, z, ok ? scField(f, s2, SCF.Yaw) : 0, st, ok ? speedOf(world, s2) : 0, ok ? scField(f, s2, SCF.Flags) : 0, ok ? scField(f, s2, SCF.Armor) : 0, wall, dt, ok);
      const tag = this.tags[s2];
      const hide = () => { tag.sp.visible = tag.bg.visible = tag.hp.visible = tag.sh.visible = false; };
      if (!vis || !cam || st === SST.Down || st === SST.Drop || world.phase === SCP.Ended) { hide(); continue; }
      tag.sp.position.set(x, y + 2.9, z);
      const d = cam.position.distanceTo(tag.sp.position);
      const kk = Math.max(0.55, Math.min(2.4, d / 16));
      tag.sp.scale.set(1.6 * kk, 0.35 * kk, 1);
      const show = d < 70 && want.has(s2) && !shown.some((qq) => Math.abs(qq.x - x) < 1.6 && Math.abs(qq.z - z) < 1.6 && Math.abs(qq.y - tag.sp.position.y) < 1);
      tag.sp.visible = show;
      if (show) shown.push(tag.sp.position.clone());
      // health + shield bar, always for close agents
      const hp = ok ? scField(f, s2, SCF.Hp) / 100 : 1, shd = ok ? scField(f, s2, SCF.Shield) / 50 : 0;
      const barOn = d < 46 && world.phase === SCP.Play;
      tag.bg.visible = tag.hp.visible = barOn; tag.sh.visible = barOn && shd > 0;
      if (barOn) {
        const W = 1.1 * kk, H = 0.08 * kk, yb = y + (show ? 2.55 : 2.7);
        tag.bg.position.set(x, yb, z); tag.bg.scale.set(W + 0.04 * kk, H + 0.04 * kk, 1);
        tag.hp.scale.set(Math.max(0.001, W * hp), H, 1);
        // anchor left: shift by the camera right vector
        const right = this.v.set(1, 0, 0).applyQuaternion(cam.quaternion);
        tag.hp.position.set(x, yb, z).addScaledVector(right, -(W - W * hp) / 2);
        tag.hpMat.color.set(hp > 0.6 ? '#3dffb0' : hp > 0.3 ? '#ffc23d' : '#ff4a5a');
        if (shd > 0) { tag.sh.scale.set(Math.max(0.001, W * Math.min(1, shd)), H * 0.5, 1); tag.sh.position.set(x, yb + H * 0.9, z).addScaledVector(right, -(W - W * Math.min(1, shd)) / 2); }
      }
    }
    this.kit.commit();
    // crowd tension
    if (ok) {
      const alive = scGlobal(f, n, SCG.Alive), keep = scGlobal(f, n, SCG.Keep);
      const ten = world.phase === SCP.Play ? Math.min(1, 0.25 + 0.7 * Math.pow(Math.max(0, 1 - (alive - keep) / Math.max(1, n / 3)), 2) + (round === 3 ? 0.2 : 0)) : world.phase === SCP.Countdown ? 0.55 : 0.12;
      this.bus.setTension(ten);
    }
  }

  dispose() {
    for (const v of this.views) v.dispose();
    this.kit.dispose();
    for (const t of this.tags) { t.tex.dispose(); t.mat.dispose(); t.bgMat.dispose(); t.hpMat.dispose(); t.shMat.dispose(); }
    this.tracerGeo.dispose(); this.tracerMat.dispose(); this.tracerMesh.dispose();
  }
}

/** speed from the frame pair is not stored: estimate from position change between renders */
const lastPos = new WeakMap<World, Float32Array>();
function speedOf(world: World, s: number): number {
  let lp = lastPos.get(world);
  const f = world.frame, n = Math.round(f.length / SCS);
  if (!lp || lp.length < n * 3) { lp = new Float32Array(Math.max(48, n * 3)); lastPos.set(world, lp); }
  const x = scField(f, s, SCF.X), z = scField(f, s, SCF.Z);
  const v = Math.hypot(x - lp[s * 3], z - lp[s * 3 + 1]) / Math.max(1e-3, lp[s * 3 + 2] || 0.016);
  lp[s * 3] = x; lp[s * 3 + 1] = z; lp[s * 3 + 2] = 0.016;
  const st = scField(f, s, SCF.State);
  return st === SST.Run ? Math.max(3.5, Math.min(7, v)) : st === SST.Dash ? 8 : 0;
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

function RoundLights({ world }: { world: World }) {
  const amb = useRef<THREE.AmbientLight>(null), key = useRef<THREE.DirectionalLight>(null), rim = useRef<THREE.DirectionalLight>(null);
  useFrame(() => {
    const L = world.view?.look ?? LOOKS.drop;
    if (amb.current) { amb.current.intensity += (L.amb - amb.current.intensity) * 0.05; }
    if (key.current) { key.current.intensity += (L.key - key.current.intensity) * 0.05; key.current.color.lerp(new THREE.Color(L.keyColor), 0.05); }
    if (rim.current) rim.current.color.lerp(new THREE.Color(L.accent), 0.05);
  });
  return (
    <>
      <ambientLight ref={amb} intensity={0.55} color="#c8d4ec" />
      <directionalLight ref={key} position={[-50, 80, 40]} intensity={2.4} color="#ffd3a0" />
      <directionalLight ref={rim} position={[60, 25, -50]} intensity={1.1} color="#ffb020" />
      <hemisphereLight args={['#8fa8d8', '#2a2018', 0.35]} />
    </>
  );
}

/* ---------------------------------------------------------------- camera director */
function Director({ mode, follow, world, arenaRef, source }: { mode: string; follow: number | null; world: World; arenaRef: React.MutableRefObject<Arena | null>; source: GameSource }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({ p: new THREE.Vector3(-40, 22, 30), l: new THREE.Vector3(), init: false, orbit: 0, lastRound: -1, lastPhase: -1, shot: 'wide', until: 0, seenDown: -1, tp: new THREE.Vector3(), tl: new THREE.Vector3() });
  useFrame((st, rdt) => {
    if (mode === 'free') return;
    const dt = Math.min(0.05, rdt);
    const c = cur.current;
    const f = world.frame, n = source.participants.length;
    const ok = f.length >= n * SCS;
    const view = world.view;
    if (!view) return;
    const R = view.arena.R;
    const portrait = size.width / Math.max(1, size.height) < 0.95;
    const wall = st.clock.elapsedTime;
    const X = (s: number) => scField(f, s, SCF.X), Y = (s: number) => scField(f, s, SCF.Y), Z = (s: number) => scField(f, s, SCF.Z);
    const alive = (s: number) => !(scField(f, s, SCF.Flags) & SFL.Eliminated) && scField(f, s, SCF.State) !== SST.Out && scField(f, s, SCF.State) !== SST.Down;
    if (world.round !== c.lastRound || world.phase !== c.lastPhase) { c.init = world.round === c.lastRound; c.lastRound = world.round; c.lastPhase = world.phase; c.shot = 'wide'; }
    let px = 0, py = 0, pz = 0, fx = 0, fy = 0, fz = 0, k = 2;
    const followSlot = follow != null && follow >= 0 && follow < n && ok && alive(follow) ? follow : -1;
    const centroid = () => { let cx = 0, cz = 0, m = 0, spread = 0; for (let s = 0; s < n; s++) if (alive(s)) { cx += X(s); cz += Z(s); m++; } if (m) { cx /= m; cz /= m; } for (let s = 0; s < n; s++) if (alive(s)) spread = Math.max(spread, Math.hypot(X(s) - cx, Z(s) - cz)); return { cx, cz, m, spread }; };
    const chase = (s: number, back: number, up: number) => { const yaw = scField(f, s, SCF.Yaw); fx = X(s) + Math.cos(yaw) * 6; fy = 1.2; fz = Z(s) + Math.sin(yaw) * 6; px = X(s) - Math.cos(yaw) * back + Math.sin(yaw) * 1.4; py = Math.max(Y(s), 0) + up; pz = Z(s) - Math.sin(yaw) * back - Math.cos(yaw) * 1.4; };
    if (!ok) { px = -R * 1.3; py = R * 0.8; pz = R; }
    else if (mode === 'overview') { px = 0.01; py = R * (portrait ? 2.6 : 1.85); pz = R * (portrait ? 0.9 : 0.75); k = 1.6; }
    else if (mode === 'follow' && followSlot >= 0) { chase(followSlot, portrait ? 7.5 : 6, 3.4); k = 4; }
    else {
      const ph = world.phase;
      if (ph === SCP.Intro) {
        // establishing crane around the round's arena
        c.orbit += dt * 0.22;
        const u = Math.min(1, world.pt / 5);
        const rr = R * (1.55 - u * 0.35), h = R * (0.85 - u * 0.35) + 4;
        px = Math.cos(c.orbit) * rr; py = h; pz = Math.sin(c.orbit) * rr; fx = 0; fy = 0; fz = 0; k = 1.4;
        if (view.arena.type === 'drop') { fy = 8 + (1 - u) * 22; }
      } else if (ph === SCP.Countdown) {
        if (view.arena.type === 'drop') { c.orbit += dt * 0.15; px = Math.cos(c.orbit) * R * 0.9; py = 6; pz = Math.sin(c.orbit) * R * 0.9; fx = 0; fy = 30; fz = 0; k = 2; }
        else { const { cx, cz } = centroid(); c.orbit += dt * 0.1; px = cx + Math.cos(c.orbit) * R * 0.75; py = R * 0.35 + 3; pz = cz + Math.sin(c.orbit) * R * 0.75; fx = cx * 0.5; fy = 0.8; fz = cz * 0.5; k = 2; }
      } else if (ph === SCP.Results || ph === SCP.Ended) {
        c.orbit += dt * 0.25;
        let w = -1;
        if (ph === SCP.Ended) for (let s = 0; s < n; s++) if (scField(f, s, SCF.State) === SST.Victory && alive(s)) { w = s; break; }
        if (w >= 0) { fx = X(w); fy = 1.6; fz = Z(w); px = X(w) + Math.cos(c.orbit) * 5.5; py = 2.4; pz = Z(w) + Math.sin(c.orbit) * 5.5; k = 3; }
        else { const { cx, cz, spread } = centroid(); const rr = Math.max(9, spread + 7); fx = cx; fy = 1; fz = cz; px = cx + Math.cos(c.orbit) * rr; py = rr * 0.5; pz = cz + Math.sin(c.orbit) * rr; k = 2.2; }
      } else {
        const rt = (() => { const g = goTimeOf(source, world.round); return g === null ? 0 : source.t - g; })();
        const ld = world.lastDown;
        if (view.arena.type === 'drop' && rt < 3.4) {
          // follow the pods down
          const { cx, cz } = centroid();
          let my = 0; for (let s = 0; s < n; s++) my = Math.max(my, Y(s));
          fx = cx; fy = my * 0.6; fz = cz; px = cx + R * 0.95; py = 7 + my * 0.25; pz = cz + R * 0.6; k = 2.5;
        } else if (ld && ld.t !== c.seenDown && source.t - ld.t < 0.4 && source.t >= ld.t && wall > c.until - 0.5) {
          c.seenDown = ld.t; c.shot = 'down'; c.until = wall + 2.6; c.init = false;
          (c as unknown as { slot: number }).slot = ld.slot;
        }
        if (!(view.arena.type === 'drop' && rt < 3.4)) {
          const slot = (c as unknown as { slot?: number }).slot ?? -1;
          if (c.shot === 'down' && wall < c.until && slot >= 0) {
            const x = X(slot), z = Z(slot);
            c.orbit += dt * 0.4;
            fx = x; fy = 0.6; fz = z; px = x + Math.cos(c.orbit) * 6.5; py = 3.2; pz = z + Math.sin(c.orbit) * 6.5; k = 3.5;
          } else {
            if (c.shot !== 'wide') { c.shot = 'wide'; c.init = false; }
            const { cx, cz, m, spread } = centroid();
            const crown = view.arena.crown && scGlobal(f, n, SCG.CrownMeter) > 0.25;
            const fcx = crown ? 0 : cx, fcz = crown ? 0 : cz;
            const dist = Math.max(m <= 2 ? 9 : 13, Math.min(R * 1.25, spread * 1.25 + 8)) * (portrait ? 1.4 : 1);
            c.orbit += dt * 0.05;
            fx = fcx; fy = 0.8; fz = fcz;
            px = fcx + Math.cos(c.orbit) * dist; py = dist * 0.62 + 2; pz = fcz + Math.sin(c.orbit) * dist; k = 1.6;
          }
        }
      }
    }
    const P = c.tp.set(px, py, pz), Lk = c.tl.set(fx, fy, fz);
    if (!c.init) { c.p.copy(P); c.l.copy(Lk); c.init = true; }
    c.p.lerp(P, 1 - Math.exp(-dt * k));
    c.l.lerp(Lk, 1 - Math.exp(-dt * k * 1.4));
    camera.position.copy(c.p);
    const sh = arenaRef.current?.shake ?? 0;
    if (sh > 0.01) { const t = wall * 41; camera.position.x += Math.sin(t) * sh * 0.3; camera.position.y += Math.cos(t * 1.3) * sh * 0.22; }
    camera.lookAt(c.l);
  });
  return null;
}

const FORMERS = [
  { intensity: 2.2, color: '#ffffff', position: [0, 9, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [10, 10, 1] as [number, number, number] },
  { intensity: 1.2, color: '#ffd2a0', position: [-9, 3, 4] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
  { intensity: 1.0, color: '#ff8a8a', position: [9, 3, -4] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
];

export function SurvivalStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#07080c' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/survivalcrown.jpg" label="Entering the arena" />}>
      {(stage) => <SurvivalCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function SurvivalCanvas({ source, camera, follow, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const world = useMemo<World>(() => ({ frame: [], round: 0, phase: 0, pt: 0, follow: -1, view: null, lastDown: null }), []);
  const sparksRef = useRef<ParticlesHandle>(null), debrisRef = useRef<ParticlesHandle>(null);
  const fx = useMemo<Fx>(() => ({ get sparks() { return sparksRef.current; }, get debris() { return debrisRef.current; } }) as Fx, []);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const tex = useMemo(() => dotTex(), []);
  const bus = useMemo(() => createCrowdBus(), [source]);
  const arenaRef = useRef<Arena | null>(null);
  const seed = useMemo(() => matchSeed(source as unknown as Parameters<typeof matchSeed>[0]), [source]);
  const colors = useMemo(() => agentColors(source), [source]);
  return (
    <Canvas frameloop={stage.frameloop} dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]} eventSource={stage.eventSource} onCreated={stage.onCreated}
      camera={{ position: [-50, 26, 40], fov: 45, near: 0.3, far: 2400 }} gl={{ antialias: !initialLow, powerPreference: 'high-performance' }} style={{ position: 'absolute', inset: 0 }}>
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <group position={[0, STADIUM_Y, 0]}>
          <Stadium bus={bus} game="survivalcrown" venue={source.venue} seed={seed} layout="bowl" bounds={{ w: 84, d: 84 }} scale={1.7} teamColors={colors.slice(0, 4)} muted={muted} lite={lite || low} />
        </group>
      </Suspense>
      <Suspense fallback={null}>
        <DeferredEnv k="survivalcrown"><FormerSet bg="#0b0d12" formers={FORMERS} /></DeferredEnv>
      </Suspense>
      <RoundLights world={world} />
      <Rig source={source} world={world} fx={fx} onEvent={onEventRef} timeScale={timeScale} bus={bus} arenaRef={arenaRef} low={low} follow={follow ?? null} />
      <Particles ref={sparksRef} max={low ? 800 : 2200} map={tex} additive stretch={0.04} hot={0.6} floor={-2} timeScale={timeScale} />
      <Particles ref={debrisRef} max={low ? 300 : 900} map={tex} floor={0} timeScale={timeScale} />
      <Director mode={camera} follow={follow} world={world} arenaRef={arenaRef} source={source} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 0, 0]} minDistance={4} maxDistance={200} maxPolarAngle={1.5} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.75, luminanceThreshold: 0.9, luminanceSmoothing: 0.15 }} vignette={{ offset: 0.3, darkness: 0.6 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default SurvivalStage;
