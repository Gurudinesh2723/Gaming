/**
 * ProxPlay Chaos Run 3D stage: a floating obstacle course over a themed void inside the shared track stadium.
 * Runners are instanced robots posed from server frames; every obstacle is animated from the course timing functions
 * (identical to the sim), falling tiles from events. A camera director cuts between the pack, the action, the finish
 * line and the final core. Budget: ~40 draw calls of course + 13 for all robots + stadium; GPU particle pools.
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
import { Particles, dotTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import { DeferredEnv, FormerSet } from '../common/env';
import type { GameSource } from '../common/source';
import { cleanName } from '../common/hudkit';
import { Stadium, createCrowdBus, matchSeed, type CrowdBus } from '../common/stadium';
import { CRF, CRG, CRP, CRS, CST, FLAG, TileModel, coursesOf, crField, crGlobal, goTimeOf, loadoutOf, runnerColors } from './frames';
import { CourseView, courseMid, themeOf, voidMaterial, type Theme } from './courseView';
import { RunnerKit } from './runnerKit';
import { Backdrop } from './backdrop';

export { CHAOSRUN_CAMERAS } from '../cameras';

const STADIUM_Y = -15;
let WARM_RT: THREE.WebGLRenderTarget | null = null;
const warmTarget = () => (WARM_RT ??= new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
const VOID_Y = -14.6;

interface Fx { sparks: ParticlesHandle | null; debris: ParticlesHandle | null }
interface World { frame: number[]; round: number; phase: number; pt: number; mid: number; course: CourseView | null; follow: number }

/* ---------------------------------------------------------------- name tags */
function makeTag(name: string, color: string) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 56;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(7,9,14,0.78)';
  g.beginPath(); g.moveTo(10, 4); g.lineTo(252, 4); g.lineTo(244, 52); g.lineTo(2, 52); g.closePath(); g.fill();
  g.fillStyle = color; g.fillRect(10, 4, 8, 48);
  g.font = '600 26px Inter, system-ui, sans-serif'; g.fillStyle = '#F5F7FA'; g.textBaseline = 'middle';
  let s = cleanName(name);
  while (g.measureText(s).width > 214 && s.length > 3) s = s.slice(0, -2) + '…';
  g.fillText(s, 28, 29);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.renderOrder = 40;
  sp.scale.set(1.9, 0.42, 1);
  return { sp, tex, mat };
}

/* ---------------------------------------------------------------- scene controller */
class Arena {
  root = new THREE.Group();
  kit: RunnerKit;
  course: CourseView | null = null;
  tiles: TileModel;
  tags: { sp: THREE.Sprite; tex: THREE.Texture; mat: THREE.Material }[];
  colors: string[];
  shake = 0;
  lastAction: { slot: number; t: number; kind: string } | null = null;
  private voidMesh: THREE.Mesh;
  private voidMat: THREE.ShaderMaterial;
  private round = -1;
  /** every round's course is built up front; rounds not on screen wait in `warm` (compiled ahead, no hitch at the cut) */
  private views: CourseView[] = [];
  private warm = new THREE.Scene();
  readonly backdrop: Backdrop;
  private anchorT: number[] = [];
  pxScale = 800;
  private v = new THREE.Vector3();
  private cam: THREE.Camera | null = null;
  constructor(private source: GameSource, readonly theme: Theme, private fx: Fx, private bus: CrowdBus, public low: boolean) {
    const n = source.participants.length;
    this.colors = runnerColors(source);
    const sec = source.participants.map((p, i) => loadoutOf(p.loadout, i).colorSecondary);
    this.kit = new RunnerKit(n, this.colors, sec);
    this.root.add(this.kit.group);
    this.tiles = new TileModel(source);
    this.tags = source.participants.map((p, i) => makeTag(p.name, this.colors[i]));
    for (const t of this.tags) this.root.add(t.sp);
    this.voidMat = voidMaterial(theme);
    const vg = new THREE.PlaneGeometry(1400, 1400, 1, 1); vg.rotateX(-Math.PI / 2);
    this.voidMesh = new THREE.Mesh(vg, this.voidMat);
    this.voidMesh.position.y = VOID_Y;
    this.voidMesh.renderOrder = -4;
    this.root.add(this.voidMesh);
    const set = coursesOf(source);
    let span = 60;
    for (const c of set.courses) {
      const v = new CourseView(c, theme, low);
      this.views.push(v);
      this.warm.add(v.group);
      if (!c.final) span = Math.max(span, c.segments[c.segments.length - 1].z1 - c.segments[0].z0);
    }
    this.backdrop = new Backdrop(theme, VOID_Y, span, low);
    this.root.add(this.backdrop.group);
    this.anchorT = source.participants.map(() => 0);
    if (import.meta.env.DEV) (window as unknown as { __crArena?: Arena }).__crArena = this;
  }

  /** compile the programs of the rounds not on screen yet (async, with the live scene's lights and fog) */
  prewarm(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    if (!this.warm.children.length) return;
    const prev = gl.getRenderTarget();
    try {
      void gl.compileAsync(this.warm, camera, scene);
      gl.setRenderTarget(warmTarget());
      void gl.compileAsync(this.warm, camera, scene);
    } catch { /* compiled lazily instead */ } finally { gl.setRenderTarget(prev); }
  }
  setCamera(c: THREE.Camera) { this.cam = c; }

  private ensureCourse(round: number) {
    if (round === this.round && this.course) return;
    this.round = round;
    if (this.course) { this.root.remove(this.course.group); this.warm.add(this.course.group); }
    this.course = this.views[Math.max(0, Math.min(this.views.length - 1, round))];
    this.root.add(this.course.group);
  }

  onEvent(e: GameEvent, world: World) {
    const f = world.frame, n = this.source.participants.length;
    const pos = (s: number) => this.v.set(crField(f, s, CRF.Z) - world.mid, crField(f, s, CRF.Y), crField(f, s, CRF.X));
    const col = (s: number) => new THREE.Color(this.colors[s] ?? '#ffffff');
    const okFrame = f.length >= n * CRS;
    switch (e.type) {
      case 'hit': {
        const s = e.slot as number;
        if (okFrame) { const p = pos(s); this.fx.sparks?.emit({ n: 46, x: p.x, y: p.y + 1, z: p.z, jitter: 0.4, spread: 7, up: 3, life: 0.6, size: 0.08, gravity: 10, color: new THREE.Color('#ffb067') }); }
        this.shake = Math.min(1, this.shake + 0.35);
        this.lastAction = { slot: s, t: e.t, kind: 'hit' };
        this.bus.cue('gasp', 0.5);
        break;
      }
      case 'zap': {
        const s = e.slot as number;
        if (okFrame) { const p = pos(s); this.fx.sparks?.emit({ n: 40, x: p.x, y: p.y + 0.9, z: p.z, jitter: 0.5, jitterY: 0.6, spread: 4, up: 1, life: 0.5, size: 0.06, gravity: 2, color: new THREE.Color(this.theme.laser).multiplyScalar(1.6) }); }
        break;
      }
      case 'push': this.lastAction = { slot: e.target as number, t: e.t, kind: 'push' }; this.bus.cue('gasp', 0.45); break;
      case 'block': {
        const s = e.slot as number;
        if (okFrame) { const p = pos(s); this.fx.sparks?.emit({ n: 36, x: p.x, y: p.y + 0.9, z: p.z, jitter: 0.9, spread: 3, up: 1, life: 0.7, size: 0.07, gravity: 0, color: new THREE.Color('#7fe8ff') }); }
        this.bus.cue('applause', 0.45);
        break;
      }
      case 'fall': {
        this.lastAction = { slot: e.slot as number, t: e.t, kind: 'fall' };
        if (e.cause === 'tide' && okFrame) {
          const p = pos(e.slot as number), wc = new THREE.Color(this.theme.water);
          this.fx.debris?.emit({ n: 44, x: p.x, y: 0.2, z: p.z, jitter: 0.5, spread: 3.2, up: 6.5, life: 0.9, size: 0.13, sizeVar: 0.6, gravity: 16, color: wc, colorVar: 0.15 });
          this.fx.sparks?.emit({ n: 26, x: p.x, y: 0.25, z: p.z, jitter: 0.6, spread: 2, up: 3, life: 0.5, size: 0.07, gravity: 8, color: wc.clone().lerp(new THREE.Color('#ffffff'), 0.5) });
        }
        this.bus.cue('gasp', e.final ? 1 : 0.8);
        if (e.final) setTimeout(() => this.bus.cue('cheer', 0.85), 600);
        break;
      }
      case 'qualify': {
        const s = e.slot as number;
        const close = !!e.last;
        this.bus.cue('cheer', close ? 0.95 : 0.45 + Math.max(0, 0.3 - (Number(e.order) - 1) * 0.05));
        if (okFrame) { const p = pos(s); this.fx.sparks?.emit({ n: close ? 120 : 60, x: p.x, y: 1.4, z: p.z, jitter: 1.2, jitterY: 1, spread: 5, up: 5, life: 1.3, size: 0.09, gravity: 6, color: col(s) }); }
        break;
      }
      case 'round_end': this.bus.cue('applause', 0.8); break;
      case 'knockout': if (e.round !== undefined && this.course?.course.final) this.bus.cue('cheer', 0.8); break;
      case 'go': this.bus.cue('cheer', 0.7); break;
      case 'countdown': this.bus.cue('tension', 0.6); break;
      case 'round': this.bus.cue('applause', 0.5); break;
      case 'ring': {
        this.bus.cue('gasp', 0.6);
        this.shake = Math.min(1, this.shake + 0.5);
        const r = Number(e.r ?? 6);
        for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; this.fx.debris?.emit({ n: 12, x: Math.cos(a) * (r + 1), y: -0.3, z: Math.sin(a) * (r + 1), jitter: 1.2, spread: 2, up: 1, life: 1.6, size: 0.3, sizeVar: 0.5, gravity: 14, color: new THREE.Color(this.theme.deck), colorVar: 0.2, spin: 4 }); }
        break;
      }
      case 'winner': this.bus.cue('victory', 1); break;
      case 'tile': {
        if (this.low) break;
        const g = this.course?.course.grids.find((q) => q.id === e.grid);
        if (g) {
          const i = e.i as number, col2 = i % g.cols, row = Math.floor(i / g.cols);
          const x = g.z0 + (row + 0.5) * g.size - world.mid, z = g.x0 + (col2 + 0.5) * g.size;
          this.fx.debris?.emit({ n: 5, x, y: -0.1, z, jitter: 0.8, spread: 1, up: 0.5, life: 1.2, size: 0.12, sizeVar: 0.5, gravity: 9, color: new THREE.Color(this.theme.tileHot), colorVar: 0.2, spin: 3 });
        }
        break;
      }
    }
  }

  update(world: World, dt: number, wall: number) {
    const src = this.source;
    const f = world.frame, n = src.participants.length;
    const ok = f.length >= n * CRS;
    const round = ok ? Math.round(crGlobal(f, n, CRG.Round)) : 0;
    this.ensureCourse(round);
    const course = this.course!;
    world.round = round;
    world.mid = course.mid;
    world.course = course;
    world.phase = ok ? crGlobal(f, n, CRG.Phase) : CRP.Intro;
    world.pt = ok ? crGlobal(f, n, CRG.PhaseTime) : 0;
    this.tiles.sync(round);
    const goT = world.phase >= CRP.Race ? goTimeOf(src, round) : null;
    course.update(src.t, goT, this.tiles.cracks, wall);
    this.voidMat.uniforms.uTime.value = wall;
    this.backdrop.update(wall, this.cam, this.pxScale);
    const haz = course.haz;
    if (haz) {
      for (const sp of haz.splashes) {
        if (this.low) break;
        const wc = new THREE.Color(sp.color);
        for (let k = 0; k < 4; k++) this.fx.debris?.emit({ n: 8, x: sp.x + (k / 3 - 0.5) * sp.len * 0.8, y: 0.1, z: (Math.random() - 0.5) * sp.hw * 1.6, jitter: 0.8, spread: 1.6, up: 3.6, life: 0.7, size: 0.12, sizeVar: 0.5, gravity: 12, color: wc, colorVar: 0.15 });
      }
      haz.splashes.length = 0;
    }
    this.shake = Math.max(0, this.shake - dt * 2.2);
    const cam = this.cam;
    const near: [number, number][] = [];
    // name tags: the followed runner and the leaders only (final: everyone still standing)
    const want = new Set<number>();
    if (ok) {
      const fin = !!course.course.final;
      const order: number[] = [];
      for (let s = 0; s < n; s++) {
        const st = crField(f, s, CRF.State);
        if (st === CST.Out || st === CST.Spectate || st === CST.Respawn || (crField(f, s, CRF.Flags) & FLAG.Out)) continue;
        if (fin) want.add(s);
        else if (crField(f, s, CRF.Order) === 0) order.push(s);
      }
      order.sort((a, b) => crField(f, b, CRF.Z) - crField(f, a, CRF.Z));
      for (const s of order.slice(0, 3)) want.add(s);
      if (world.follow >= 0 && world.follow < n) want.add(world.follow);
    }
    for (let s = 0; s < n; s++) {
      const state = ok ? crField(f, s, CRF.State) : CST.Idle;
      const x = ok ? crField(f, s, CRF.Z) - course.mid : -5 - s, y = ok ? crField(f, s, CRF.Y) : 0, z = ok ? crField(f, s, CRF.X) : 0;
      const vis = this.kit.pose(s, x, y, z, ok ? crField(f, s, CRF.Yaw) : 0, state, ok ? crField(f, s, CRF.Speed) : 0, ok ? crField(f, s, CRF.Flags) : 0, wall, dt, ok);
      const tag = this.tags[s];
      if (!vis || !cam) { tag.sp.visible = false; continue; }
      tag.sp.position.set(x, y + 2.1, z);
      const d = cam.position.distanceTo(tag.sp.position);
      tag.sp.visible = false;
      if (d < 60 && state !== CST.Fall && want.has(s)) near.push([s === world.follow ? -1 : d, s]);
      const k = Math.max(0.55, Math.min(2.4, d / 16));
      tag.sp.scale.set(1.6 * k, 0.35 * k, 1);
      (tag.mat as THREE.SpriteMaterial).opacity = Math.max(0, Math.min(1, (60 - d) / 10));
      // shield anchored in a gust: the bubble sheds wind sparks on its upwind side
      if (ok && haz && (crField(f, s, CRF.Flags) & FLAG.Shield) && !this.low && wall - this.anchorT[s] > 0.07) {
        const gz = haz.gustAtZ(crField(f, s, CRF.Z), src.t);
        if (gz && gz.g > 0.15) {
          this.anchorT[s] = wall;
          this.fx.sparks?.emit({ n: 5, x, y: y + 0.85, z: z - gz.dir * 0.95, jitter: 0.6, jitterY: 0.6, spread: 1.4 + gz.g * 2, up: 0.3, life: 0.35, size: 0.06, gravity: 0, color: new THREE.Color('#7fe8ff').multiplyScalar(1.5) });
        }
      }
    }
    near.sort((a, b) => a[0] - b[0]);
    // at most 5 tags, never two on top of each other
    const shown: THREE.Vector3[] = [];
    const noTags = import.meta.env.DEV && (window as unknown as { __crNoTags?: boolean }).__crNoTags;
    if (world.phase !== CRP.Ended && !noTags) for (const [, s] of near) {
      if (shown.length >= 5) break;
      const p = this.tags[s].sp.position;
      if (shown.some((q) => Math.abs(q.x - p.x) < 1.8 && Math.abs(q.z - p.z) < 2.2)) continue;
      this.tags[s].sp.visible = true;
      shown.push(p);
    }
    this.kit.commit();
    // crowd tension
    if (ok) {
      const quota = crGlobal(f, n, CRG.Quota), through = crGlobal(f, n, CRG.Qualified);
      const fin = course.course.final;
      const ten = world.phase === CRP.Race ? 0.2 + 0.6 * Math.pow(Math.min(1, through / Math.max(1, quota)), 2)
        : world.phase === CRP.Final ? Math.min(1, 0.55 + (4 - crGlobal(f, n, CRG.Active)) * 0.15)
        : world.phase === CRP.Countdown ? 0.5 : fin && world.phase === CRP.Intro ? 0.45 : 0.1;
      this.bus.setTension(ten);
    }
  }

  dispose() {
    for (const v of this.views) v.dispose();
    this.backdrop.dispose();
    this.kit.dispose();
    for (const t of this.tags) { t.tex.dispose(); t.mat.dispose(); }
    this.voidMesh.geometry.dispose(); this.voidMat.dispose();
  }
}

/* ---------------------------------------------------------------- React glue */
function Rig({ source, world, fx, onEvent, timeScale, bus, arenaRef, theme, low, follow }: {
  source: GameSource; world: World; fx: Fx; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>;
  timeScale: { current: number }; bus: CrowdBus; arenaRef: React.MutableRefObject<Arena | null>; theme: Theme; low: boolean; follow: number | null;
}) {
  // geometry detail is fixed at build time (initial device tier); a later SmoothDowngrade only flips the runtime
  // effect toggles, never rebuilds the course, backdrop and runners mid race (that was a 1 to 1.4 s hitch)
  const arena = useMemo(() => new Arena(source, theme, fx, bus, low), [source, theme, fx, bus]); // eslint-disable-line react-hooks/exhaustive-deps
  arena.low = low;
  useDisposeLater(() => arena.dispose(), [arena]);
  arenaRef.current = arena;
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl), scene = useThree((s) => s.scene);
  arena.setCamera(camera);
  world.follow = follow ?? -1;
  useEffect(() => {
    const run = () => arena.prewarm(gl, scene, camera);
    const a = window.setTimeout(run, 1800), b = window.setTimeout(run, 8000);
    return () => { window.clearTimeout(a); window.clearTimeout(b); };
  }, [arena, gl, scene, camera]);
  useFrame((st, rdt) => {
    const pc = st.camera as THREE.PerspectiveCamera;
    arena.pxScale = (st.size.height * st.viewport.dpr) / (2 * Math.tan(((pc.fov ?? 46) * Math.PI) / 360));
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    timeScale.current = Math.max(0.05, source.rate || 0.0001);
    for (const e of source.drainEvents()) { onEvent.current?.(e); arena.onEvent(e, world); }
    arena.update(world, Math.min(0.05, rdt) * (source.rate > 0 ? Math.min(3, source.rate) : 0), st.clock.elapsedTime);
  });
  return <primitive object={arena.root} />;
}

/* ---------------------------------------------------------------- camera director */
type Shot = { kind: string; slot: number; until: number };
function Director({ mode, follow, world, arenaRef, source }: { mode: string; follow: number | null; world: World; arenaRef: React.MutableRefObject<Arena | null>; source: GameSource }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({ p: new THREE.Vector3(-30, 14, 26), l: new THREE.Vector3(0, 0, 0), init: false, shot: { kind: 'pack', slot: -1, until: 0 } as Shot, lastCut: 0, lastRound: -1, lastPhase: -1, tp: new THREE.Vector3(), tl: new THREE.Vector3(), seenAction: -1, orbit: 0 });
  useFrame((st, rdt) => {
    const pin = import.meta.env.DEV ? (window as unknown as { __camPin?: { p: number[]; l: number[]; fov?: number } }).__camPin : undefined;
    if (pin) {
      camera.position.set(pin.p[0], pin.p[1], pin.p[2]);
      camera.lookAt(pin.l[0], pin.l[1], pin.l[2]);
      if (pin.fov && camera.fov !== pin.fov) { camera.fov = pin.fov; camera.updateProjectionMatrix(); }
      return;
    }
    if (mode === 'free') return;
    const dt = Math.min(0.05, rdt);
    const c = cur.current;
    const f = world.frame, n = source.participants.length;
    const ok = f.length >= n * CRS;
    const course = world.course;
    if (!course) return;
    const portrait = size.width / Math.max(1, size.height) < 0.95;
    const wall = st.clock.elapsedTime;
    const fin = !!course.course.final;
    const X = (s: number) => crField(f, s, CRF.Z) - world.mid, Y = (s: number) => crField(f, s, CRF.Y), Z = (s: number) => crField(f, s, CRF.X);
    const alive = (s: number) => { const stt = crField(f, s, CRF.State); return stt !== CST.Spectate && stt !== CST.Out && stt !== CST.Respawn && (crField(f, s, CRF.Flags) & FLAG.Out) === 0; };
    const racing = (s: number) => alive(s) && crField(f, s, CRF.Order) === 0;
    // cut on round / phase changes
    if (world.round !== c.lastRound || world.phase !== c.lastPhase) { c.init = false; c.lastRound = world.round; c.lastPhase = world.phase; c.shot = { kind: 'pack', slot: -1, until: 0 }; }
    const L = course.length || 100;
    let fx = 0, fy = 0, fz = 0, px = 0, py = 0, pz = 0, k = 2.2;
    const leader = ok ? Math.round(crGlobal(f, n, CRG.Leader)) : -1;
    const chase = (s: number, back: number, up: number, side: number) => {
      fx = X(s) + 3; fy = Y(s) * 0.5 + 0.9; fz = Z(s) * 0.6;
      px = X(s) - back; py = Math.max(Y(s), 0) + up; pz = Z(s) * 0.6 + side;
    };
    const pick = (s: number | null) => (s != null && s >= 0 && s < n && alive(s) ? s : -1);
    const followSlot = pick(follow);
    if (!ok) { fx = 0; fy = 0; fz = 0; px = -40; py = 18; pz = 30; }
    else if (mode === 'overview') {
      if (fin) { fx = 0; fy = 0; fz = 0; px = -2; py = portrait ? 42 : 30; pz = portrait ? 18 : 26; }
      else { fx = 0; fy = 0; fz = 0; const d = L * (portrait ? 0.95 : 0.55); px = -d * 0.25; py = d * 0.75; pz = d * 0.55; k = 1.5; }
    } else if (mode === 'follow' || mode === 'leader') {
      const s = mode === 'follow' ? (followSlot >= 0 ? followSlot : leader) : leader >= 0 ? leader : followSlot;
      if (s >= 0) { if (fin) { fx = X(s) * 0.6; fy = 0.6; fz = Z(s) * 0.6; px = X(s) * 1.6 - 6; py = 7; pz = Z(s) * 1.6 + 10; } else chase(s, portrait ? 7.5 : 6.5, 3.2, 3.4); k = 4; }
      else { fx = 0; px = -20; py = 14; pz = 20; }
    } else {
      // DIRECTOR
      const ph = world.phase;
      if (ph === CRP.Intro && !fin) {
        // every other round opens on a slow establishing crane: low beside the finish, tilted up at the sky (aurora,
        // god rays, station, stadium roof), rising and tilting down onto the course; then the flyover to the start
        const CRANE = world.round % 2 === 0 ? 2.6 : 0;
        if (world.pt < CRANE) {
          const v = world.pt / CRANE, e = v * v * (3 - 2 * v);
          px = L / 2 + 16 - e * 4; py = 1.4 + e * 7.6; pz = (portrait ? 11 : 16) - e * (portrait ? 2 : 3);
          fx = L / 2 - 26 + e * 24; fy = 34 * (1 - e); fz = -8 * (1 - e); k = 3.2;
        } else {
          // flyover from the finish back to the start
          const u = Math.min(1, (world.pt - CRANE) / (6 - CRANE));
          const xx = (L / 2 + 6) * (1 - u) + (-L / 2 + 6) * u;
          fx = xx - 8; fy = 0; fz = 0; px = xx + 6; py = 9 - u * 3; pz = (portrait ? 9 : 13) + Math.sin(u * 3) * 3; k = 3;
        }
      } else if (ph === CRP.Intro || (fin && ph === CRP.Countdown)) {
        c.orbit += dt * 0.35;
        fx = 0; fy = 0; fz = 0; px = Math.cos(c.orbit) * 24; py = 12; pz = Math.sin(c.orbit) * 24; k = 2;
      } else if (ph === CRP.Countdown) {
        // in front of the start grid, looking back at the runners on their marks
        const zx = (z: number) => z - world.mid;
        fx = zx(-4); fy = 0.9; fz = 0; px = zx(portrait ? 9 : 6.5); py = 2.8; pz = portrait ? 2.5 : 4.5; k = 3;
      } else if (ph === CRP.Results) {
        c.orbit += dt * 0.25;
        fx = L / 2 + 4; fy = 1; fz = 0; px = L / 2 + 4 + Math.cos(c.orbit) * 9; py = 4.2; pz = Math.sin(c.orbit) * 9; k = 2.5;
      } else if (ph === CRP.Ended) {
        let w = -1;
        for (let s = 0; s < n; s++) if (crField(f, s, CRF.State) === CST.Qualified) { w = s; break; }
        c.orbit += dt * 0.3;
        const wx = w >= 0 ? X(w) : 0, wz = w >= 0 ? Z(w) : 0;
        fx = wx; fy = 1.9; fz = wz; px = wx + Math.cos(c.orbit) * 6.2; py = 2.2; pz = wz + Math.sin(c.orbit) * 6.2; k = 3;
      } else if (fin) {
        // final: slow orbit, tighter as the field shrinks; cut to the edge when someone goes over
        const surv = crGlobal(f, n, CRG.Active);
        const act = arenaRef.current?.lastAction;
        if (act && act.kind === 'fall' && source.t - act.t < 1.8 && source.t >= act.t) {
          const s = act.slot;
          fx = X(s); fy = Math.max(-4, Y(s)); fz = Z(s); px = X(s) * 0.4; py = 6; pz = Z(s) * 0.4 + 4; k = 3;
        } else {
          c.orbit += dt * 0.12;
          const R = surv <= 2 ? 16 : 22, H = surv <= 2 ? 8 : 12;
          let cx = 0, cz = 0, m = 0;
          for (let s = 0; s < n; s++) if (alive(s)) { cx += X(s); cz += Z(s); m++; }
          if (m) { cx /= m; cz /= m; }
          fx = cx * 0.5; fy = 0; fz = cz * 0.5; px = Math.cos(c.orbit) * R; py = H; pz = Math.sin(c.orbit) * R; k = 1.8;
        }
      } else {
        // race: the pack, action cuts, the finish line when spots run out
        const quota = crGlobal(f, n, CRG.Quota), through = crGlobal(f, n, CRG.Qualified);
        const act = arenaRef.current?.lastAction;
        if (act && act.t !== c.seenAction && source.t - act.t < 0.6 && source.t >= act.t && wall - c.lastCut > 3.5 && alive(act.slot)) {
          c.seenAction = act.t; c.lastCut = wall; c.init = false;
          c.shot = { kind: 'action', slot: act.slot, until: wall + 2.4 };
        }
        // chasers near the finish
        let near = -1, nearX = -1e9;
        for (let s = 0; s < n; s++) if (racing(s) && X(s) > nearX) { nearX = X(s); near = s; }
        const finishCam = quota - through <= 2 && near >= 0 && L / 2 - nearX < 26 && (quota - through > 0);
        if (c.shot.kind === 'action' && wall < c.shot.until && alive(c.shot.slot)) {
          const s = c.shot.slot;
          fx = X(s) + 1; fy = Math.max(-3, Y(s)) + 0.6; fz = Z(s); px = X(s) - 5; py = 3.4; pz = Z(s) + (Z(s) > 0 ? -1 : 1) * 6.5; k = 5;
        } else if (finishCam) {
          if (c.shot.kind !== 'finish') { c.shot = { kind: 'finish', slot: -1, until: 0 }; c.init = false; c.lastCut = wall; }
          const fxl = course.course.length - world.mid;
          fx = nearX - 2; fy = 0.8; fz = 0; px = fxl + 7; py = 3.2; pz = portrait ? 4 : 7; k = 2.5;
        } else {
          if (c.shot.kind !== 'pack') { c.shot = { kind: 'pack', slot: -1, until: 0 }; c.init = false; }
          // centroid of the front of the pack (top 5 racers by progress)
          const order: number[] = [];
          for (let s = 0; s < n; s++) if (racing(s)) order.push(s);
          order.sort((a, b) => X(b) - X(a));
          const top = order.slice(0, Math.min(5, order.length));
          let cx = 0, cz = 0;
          for (const s of top) { cx += X(s); cz += Z(s); }
          if (top.length) { cx /= top.length; cz /= top.length; }
          const spread = top.length ? Math.max(4, X(top[0]) - X(top[top.length - 1])) : 6;
          const back = Math.min(19, 6.5 + spread * 0.5) * (portrait ? 1.35 : 1);
          fx = cx + 4; fy = 0.5; fz = cz * 0.4; px = cx - back * 0.78; py = 3.2 + back * 0.32; pz = cz * 0.4 + back * 0.6; k = 2;
        }
      }
    }
    const P = c.tp.set(px, py, pz), Lk = c.tl.set(fx, fy, fz);
    if (!c.init) { c.p.copy(P); c.l.copy(Lk); c.init = true; }
    c.p.lerp(P, 1 - Math.exp(-dt * k));
    c.l.lerp(Lk, 1 - Math.exp(-dt * k * 1.4));
    camera.position.copy(c.p);
    const sh = arenaRef.current?.shake ?? 0;
    if (sh > 0.01) { const t = wall * 41; camera.position.x += Math.sin(t) * sh * 0.25; camera.position.y += Math.cos(t * 1.3) * sh * 0.2; }
    camera.lookAt(c.l);
  });
  return null;
}

function Lights({ theme }: { theme: Theme }) {
  return (
    <>
      <ambientLight intensity={theme.amb} color="#c8d4ec" />
      <directionalLight position={[-60, 90, 50]} intensity={theme.key} color={theme.keyColor} />
      <directionalLight position={[70, 30, -60]} intensity={0.9} color={theme.fillColor} />
      <directionalLight position={[0, -30, 0]} intensity={theme.bounceI} color={theme.bounce} />
    </>
  );
}

const FORMERS = [
  { intensity: 2.2, color: '#ffffff', position: [0, 9, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [10, 10, 1] as [number, number, number] },
  { intensity: 1.1, color: '#ffd9e8', position: [-9, 3, 4] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
  { intensity: 1.0, color: '#8fd4ff', position: [9, 3, -4] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
];

export function ChaosRunStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#07080c' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/chaosrun.jpg" label="Building the course" />}>
      {(stage) => <ChaosRunCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function ChaosRunCanvas({ source, camera, follow, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const world = useMemo<World>(() => ({ frame: [], round: 0, phase: 0, pt: 0, mid: 0, course: null, follow: -1 }), []);
  const sparksRef = useRef<ParticlesHandle>(null), debrisRef = useRef<ParticlesHandle>(null);
  const fx = useMemo<Fx>(() => ({ get sparks() { return sparksRef.current; }, get debris() { return debrisRef.current; } }) as Fx, []);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const tex = useMemo(() => dotTex(), []);
  const bus = useMemo(() => createCrowdBus(), [source]);
  const arenaRef = useRef<Arena | null>(null);
  const seed = useMemo(() => matchSeed(source as unknown as Parameters<typeof matchSeed>[0]), [source]);
  const theme = useMemo(() => themeOf(source.venue, seed), [source.venue, seed]);
  const colors = useMemo(() => runnerColors(source), [source]);
  // fixed stadium footprint for the whole match (longest course of every round)
  const span = useMemo(() => {
    const { courses } = coursesOf(source);
    let m = 60;
    for (const c of courses) if (!c.final) m = Math.max(m, c.segments[c.segments.length - 1].z1 - c.segments[0].z0);
    return Math.ceil(m + 24);
  }, [source]);
  useEffect(() => { void courseMid; }, []);
  return (
    <Canvas
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [-40, 18, 30], fov: 46, near: 0.3, far: 2600 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        {/* STADIUM integration point: the floating course sits above the stadium floor (y = STADIUM_Y) */}
        <group position={[0, STADIUM_Y, 0]}>
          <Stadium bus={bus} game="chaosrun" venue={theme.id} seed={seed} layout="track" bounds={{ w: span, d: 78 }} scale={1.8} teamColors={colors.slice(0, 4)} muted={muted} lite={lite || low} />
        </group>
      </Suspense>
      <Suspense fallback={null}>
        <DeferredEnv k="chaosrun"><FormerSet bg="#0b0d12" formers={FORMERS} /></DeferredEnv>
      </Suspense>
      <Lights theme={theme} />
      <Rig source={source} world={world} fx={fx} onEvent={onEventRef} timeScale={timeScale} bus={bus} arenaRef={arenaRef} theme={theme} low={low} follow={follow ?? null} />
      <Particles ref={sparksRef} max={low ? 700 : 1800} map={tex} additive stretch={0.04} hot={0.6} floor={-40} timeScale={timeScale} />
      <Particles ref={debrisRef} max={low ? 300 : 900} map={tex} floor={-40} timeScale={timeScale} />
      <Director mode={camera} follow={follow} world={world} arenaRef={arenaRef} source={source} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 0, 0]} minDistance={4} maxDistance={260} maxPolarAngle={1.52} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.7, luminanceThreshold: 0.92, luminanceSmoothing: 0.15 }} vignette={{ offset: 0.3, darkness: 0.62 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default ChaosRunStage;
