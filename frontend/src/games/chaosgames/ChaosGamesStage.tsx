/**
 * ProxPlay Chaos Games 3D stage: candy coloured inflatable courses over a cyan splash pool inside the shared track
 * stadium with the robot agent crowd. Runners are the instanced platform robots posed from server frames; every
 * platform, bar, hammer, wall, tile and ring follows the server's own deterministic course functions.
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
import { RunnerKit } from '../chaosrun/runnerKit';
import { CST, FLAG } from '../chaosrun/frames';
import { CGF, CGFL, CGG, CGP, CGS, CGST, CrackModel, cgField, cgGlobal, coursesOf, goTimeOf, loadoutOf, runnerColors } from './frames';
import { CourseView } from './courseView';

const STADIUM_Y = -8;
const POOL_Y = -3.7;
interface Fx { sparks: ParticlesHandle | null; debris: ParticlesHandle | null }
interface World { frame: number[]; round: number; phase: number; pt: number; follow: number; view: CourseView | null; last: { slot: number; t: number; kind: string } | null }

function makeTag(name: string, color: string) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 56;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(20,10,40,0.82)'; g.beginPath(); g.moveTo(10, 4); g.lineTo(252, 4); g.lineTo(244, 52); g.lineTo(2, 52); g.closePath(); g.fill();
  g.fillStyle = color; g.fillRect(10, 4, 8, 48);
  g.font = '700 26px Inter, system-ui, sans-serif'; g.fillStyle = '#FFFFFF'; g.textBaseline = 'middle';
  let s = cleanName(name); while (g.measureText(s).width > 214 && s.length > 3) s = s.slice(0, -2) + '…';
  g.fillText(s, 28, 29);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const sp = new THREE.Sprite(mat); sp.renderOrder = 40; sp.scale.set(1.9, 0.42, 1);
  return { sp, tex, mat };
}

const poolVert = `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const poolFrag = `uniform float uT; varying vec2 vP;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
void main(){
  vec2 p = vP * 0.12;
  float w = n2(p + vec2(uT*0.15, uT*0.1)) * 0.6 + n2(p*2.3 - vec2(uT*0.2, 0.0)) * 0.4;
  vec3 deep = vec3(0.02, 0.35, 0.55), light = vec3(0.15, 0.85, 0.95);
  vec3 c = mix(deep, light, smoothstep(0.35, 0.8, w));
  float foam = smoothstep(0.78, 0.86, n2(p*4.0 + uT*0.3)); c = mix(c, vec3(0.9,1.0,1.0), foam*0.5);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

/* ---------------------------------------------------------------- scene controller */
class Arena {
  root = new THREE.Group();
  kit: RunnerKit;
  colors: string[];
  tags: ReturnType<typeof makeTag>[];
  views: CourseView[] = [];
  view: CourseView | null = null;
  cracks: CrackModel;
  shake = 0;
  private round = -1;
  private warm = new THREE.Scene();
  private poolMat: THREE.ShaderMaterial;
  private pool: THREE.Mesh;
  private cam: THREE.Camera | null = null;
  constructor(private source: GameSource, private fx: Fx, private bus: CrowdBus, public low: boolean) {
    const n = source.participants.length;
    this.colors = runnerColors(source);
    this.kit = new RunnerKit(n, this.colors, source.participants.map((p, i) => loadoutOf(p.loadout, i).colorSecondary));
    this.root.add(this.kit.group);
    this.tags = source.participants.map((p, i) => makeTag(p.name, this.colors[i]));
    for (const t of this.tags) this.root.add(t.sp);
    this.cracks = new CrackModel(source);
    for (const c of coursesOf(source).courses) { const v = new CourseView(c, low); this.views.push(v); this.warm.add(v.group); }
    this.poolMat = new THREE.ShaderMaterial({ vertexShader: poolVert, fragmentShader: poolFrag, uniforms: { uT: { value: 0 } } });
    const pg = new THREE.PlaneGeometry(220, 120, 1, 1);
    this.pool = new THREE.Mesh(pg, this.poolMat); this.pool.rotation.x = -Math.PI / 2; this.pool.position.y = POOL_Y;
    this.root.add(this.pool);
    if (import.meta.env.DEV) (window as unknown as { __cgArena?: Arena }).__cgArena = this;
  }
  setCamera(c: THREE.Camera) { this.cam = c; }
  prewarm(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) { try { void gl.compileAsync(this.warm, camera, scene); } catch { /* lazy */ } }
  private ensure(round: number) {
    if (round === this.round && this.view) return;
    this.round = round;
    if (this.view) { this.root.remove(this.view.group); this.warm.add(this.view.group); }
    this.view = this.views[Math.max(0, Math.min(this.views.length - 1, round))];
    this.root.add(this.view.group);
  }
  /** sim (x, z) to three (x, z) for the current stage */
  W(x: number, z: number) { const v = this.view!; return v.turned ? { x: z - v.mid, z: x } : { x, z }; }

  onEvent(e: GameEvent, world: World) {
    const f = world.frame, n = this.source.participants.length;
    const ok = f.length >= n * CGS && !!this.view;
    const P = (s: number) => { const w = this.W(cgField(f, s, CGF.X), cgField(f, s, CGF.Z)); return { x: w.x, y: cgField(f, s, CGF.Y), z: w.z }; };
    switch (e.type) {
      case 'hit': if (ok) { const p = P(e.slot as number); this.fx.sparks?.emit({ n: 40, x: p.x, y: p.y + 1, z: p.z, jitter: 0.3, spread: 6, up: 3, life: 0.5, size: 0.08, gravity: 9, color: new THREE.Color('#ffd23f') }); world.last = { slot: e.slot as number, t: e.t, kind: 'hit' }; } this.shake = Math.min(1, this.shake + 0.25); this.bus.cue('gasp', 0.5); break;
      case 'fall': {
        if (ok) { const p = P(e.slot as number); const wc = new THREE.Color('#bff6ff'); this.fx.debris?.emit({ n: 50, x: p.x, y: POOL_Y + 0.1, z: p.z, jitter: 0.5, spread: 3.5, up: 7, life: 1, size: 0.15, sizeVar: 0.6, gravity: 16, color: wc, colorVar: 0.1 }); }
        world.last = { slot: e.slot as number, t: e.t, kind: 'fall' };
        this.bus.cue('gasp', e.out ? 0.9 : 0.6); if (e.out) setTimeout(() => this.bus.cue('cheer', 0.6), 500);
        break;
      }
      case 'push': if (ok) { const p = P(e.target as number); this.fx.sparks?.emit({ n: 26, x: p.x, y: p.y + 1, z: p.z, jitter: 0.3, spread: 4, up: 2, life: 0.4, size: 0.08, gravity: 4, color: new THREE.Color('#ff4fa8') }); world.last = { slot: e.target as number, t: e.t, kind: 'push' }; } this.bus.cue('gasp', 0.55); break;
      case 'qualify': { if (ok) { const p = P(e.slot as number); this.fx.sparks?.emit({ n: 110, x: p.x, y: p.y + 1.5, z: p.z, jitter: 1.2, jitterY: 1, spread: 6, up: 6, life: 1.4, size: 0.1, gravity: 6, color: new THREE.Color(this.colors[e.slot as number]) }); } this.bus.cue('cheer', e.last ? 0.95 : 0.55); break; }
      case 'tile': break;
      case 'mini': this.bus.cue('cheer', 0.7); break;
      case 'lava_warn': this.bus.cue('tension', 0.5); break;
      case 'ring_drop': this.bus.cue('gasp', 0.75); this.shake = Math.min(1, this.shake + 0.5); break;
      case 'round': this.bus.cue('applause', 0.6); break;
      case 'countdown': this.bus.cue('tension', 0.6); break;
      case 'go': this.bus.cue('cheer', 0.8); break;
      case 'round_end': this.bus.cue('applause', 0.85); break;
      case 'winner': this.bus.cue('victory', 1); break;
    }
  }

  update(world: World, dt: number, wall: number) {
    const src = this.source, f = world.frame, n = src.participants.length;
    const ok = f.length >= n * CGS;
    const round = ok ? Math.round(cgGlobal(f, n, CGG.Round)) : 0;
    this.ensure(round);
    world.round = round; world.view = this.view;
    world.phase = ok ? cgGlobal(f, n, CGG.Phase) : CGP.Intro;
    world.pt = ok ? cgGlobal(f, n, CGG.PhaseTime) : 0;
    this.cracks.sync(round);
    const go = world.phase >= CGP.Play ? goTimeOf(src, round) : null;
    const rt = go === null ? null : src.t - go;
    const mi = ok ? Math.round(cgGlobal(f, n, CGG.Mini)) : -1, mt = ok ? cgGlobal(f, n, CGG.MiniTime) : 0;
    this.view!.update(world.phase === CGP.Play || world.phase === CGP.Results ? rt : null, wall, mi, mt, this.cracks.cracks, src.t);
    this.poolMat.uniforms.uT.value = wall;
    this.shake = Math.max(0, this.shake - dt * 2.4);
    const cam = this.cam, v = this.view!;
    const want = new Set<number>();
    if (ok) {
      const lead = Math.round(cgGlobal(f, n, CGG.Leader)); if (lead >= 0) want.add(lead);
      if (world.follow >= 0) want.add(world.follow);
      let alive = 0; for (let s = 0; s < n; s++) if (!(cgField(f, s, CGF.Flags) & CGFL.Eliminated)) alive++;
      if (alive <= 6) for (let s = 0; s < n; s++) if (!(cgField(f, s, CGF.Flags) & CGFL.Eliminated)) want.add(s);
    }
    const shown: THREE.Vector3[] = [];
    for (let s = 0; s < n; s++) {
      const st = ok ? cgField(f, s, CGF.State) : CGST.Idle;
      const fl = ok ? cgField(f, s, CGF.Flags) : 0;
      const w = ok ? this.W(cgField(f, s, CGF.X), cgField(f, s, CGF.Z)) : { x: -5 - s, z: 0 };
      const y = ok ? cgField(f, s, CGF.Y) : 0;
      const yawSim = ok ? cgField(f, s, CGF.Yaw) : 0;
      const yaw = v.turned ? Math.PI / 2 - yawSim : yawSim;
      const cst = st === CGST.Run || st === CGST.Push ? CST.Run : st === CGST.Jump ? CST.Jump : st === CGST.Fall ? (y < -0.6 ? CST.Fall : CST.Jump) : st === CGST.Dive ? CST.Dash : st === CGST.Stun ? CST.Stumble
        : st === CGST.Qualified || st === CGST.Victory ? CST.Qualified : st === CGST.Respawn ? CST.Respawn : st === CGST.Out ? CST.Out : CST.Idle;
      const flags = (fl & CGFL.Eliminated ? FLAG.Out : 0) | (ok && cgField(f, s, CGF.Aux) ? FLAG.Respawn : 0);
      const vis = this.kit.pose(s, w.x, y, w.z, yaw, cst, ok ? cgField(f, s, CGF.Speed) : 0, flags, wall, dt, ok && !(fl & CGFL.Eliminated && st === CGST.Out));
      const tag = this.tags[s];
      if (!vis || !cam || world.phase === CGP.Ended) { tag.sp.visible = false; continue; }
      tag.sp.position.set(w.x, y + 2.2, w.z);
      const d = cam.position.distanceTo(tag.sp.position);
      const k = Math.max(0.55, Math.min(2.4, d / 16));
      tag.sp.scale.set(1.6 * k, 0.35 * k, 1);
      const show = d < 70 && want.has(s) && !shown.some((q) => q.distanceTo(tag.sp.position) < 1.6);
      tag.sp.visible = show; if (show) shown.push(tag.sp.position.clone());
    }
    this.kit.commit();
    if (ok) {
      const keep = cgGlobal(f, n, CGG.Keep), q = cgGlobal(f, n, CGG.Qualified), alive = cgGlobal(f, n, CGG.Alive);
      const race = v.course.type === 'dash' || v.course.type === 'tower';
      const ten = world.phase === CGP.Play ? (race ? 0.2 + 0.7 * Math.pow(Math.min(1, q / Math.max(1, keep)), 2) : Math.min(1, 0.4 + 0.6 * Math.max(0, 1 - (alive - keep) / 4))) : world.phase === CGP.Countdown ? 0.55 : 0.12;
      this.bus.setTension(ten);
    }
  }

  dispose() {
    for (const v of this.views) v.dispose();
    this.kit.dispose();
    for (const t of this.tags) { t.tex.dispose(); t.mat.dispose(); }
    this.pool.geometry.dispose(); this.poolMat.dispose();
  }
}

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

/* ---------------------------------------------------------------- camera director */
function Director({ mode, follow, world, arenaRef, source }: { mode: string; follow: number | null; world: World; arenaRef: React.MutableRefObject<Arena | null>; source: GameSource }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({ p: new THREE.Vector3(-60, 24, 40), l: new THREE.Vector3(), init: false, orbit: 0, lastRound: -1, lastPhase: -1, cutUntil: 0, cutSlot: -1, seen: -1, tp: new THREE.Vector3(), tl: new THREE.Vector3() });
  useFrame((st, rdt) => {
    if (mode === 'free') return;
    const dt = Math.min(0.05, rdt), c = cur.current, wall = st.clock.elapsedTime;
    const f = world.frame, n = source.participants.length, ok = f.length >= n * CGS;
    const arena = arenaRef.current, view = world.view;
    if (!view || !arena) return;
    const course = view.course, type = course.type;
    const portrait = size.width / Math.max(1, size.height) < 0.95;
    if (world.round !== c.lastRound || world.phase !== c.lastPhase) { c.init = world.round === c.lastRound; c.lastRound = world.round; c.lastPhase = world.phase; }
    const pos = (s: number) => { const w = arena.W(cgField(f, s, CGF.X), cgField(f, s, CGF.Z)); return { x: w.x, y: cgField(f, s, CGF.Y), z: w.z }; };
    const racing = (s: number) => !(cgField(f, s, CGF.Flags) & CGFL.Eliminated) && cgField(f, s, CGF.Order) === 0 && !cgField(f, s, CGF.Aux);
    let px = 0, py = 0, pz = 0, fx = 0, fy = 0, fz = 0, k = 2;
    const followSlot = follow != null && follow >= 0 && follow < n && ok && racing(follow) ? follow : -1;
    const top = type === 'tower' ? course.top : 0;
    if (!ok) { px = -60; py = 24; pz = 40; }
    else if (mode === 'overview') {
      if (type === 'dash') { px = 0; py = 70 * (portrait ? 1.4 : 1); pz = 46; }
      else if (type === 'tower') { px = 26; py = top * 0.8 + 10; pz = 26; fy = top * 0.45; }
      else { px = 0.01; py = 36; pz = 26; }
    } else if (mode === 'follow' && followSlot >= 0) {
      const p = pos(followSlot);
      if (type === 'dash') { fx = p.x + 4; fy = p.y + 0.8; fz = p.z * 0.6; px = p.x - 7; py = p.y + 3.6; pz = p.z * 0.6 + 3.5; }
      else { const a = Math.atan2(p.z, p.x); fx = p.x; fy = p.y + 0.8; fz = p.z; px = p.x + Math.cos(a) * 8; py = p.y + 4; pz = p.z + Math.sin(a) * 8; }
      k = 4;
    } else {
      const ph = world.phase;
      if (ph === CGP.Intro || ph === CGP.Countdown) {
        c.orbit += dt * 0.25;
        if (type === 'dash') { const u = Math.min(1, world.pt / 5); const xx = (course.length / 2 + 4) * (1 - u) + (-course.length / 2) * u; fx = xx - 6; fy = 0; fz = 0; px = xx + 8; py = 9 - u * 3; pz = 16; if (ph === CGP.Countdown) { fx = -course.length / 2 - 2; fy = 0.8; fz = 0; px = -course.length / 2 + 9; py = 3; pz = 5; } }
        else if (type === 'tower') { const u = Math.min(1, world.pt / 5); fx = 0; fy = top * (1 - u) * 0.8 + 2; fz = 0; px = Math.cos(c.orbit) * 22; py = top * (1 - u) * 0.6 + 8; pz = Math.sin(c.orbit) * 22; }
        else { fx = 0; fy = 0; fz = 0; px = Math.cos(c.orbit) * 26; py = 16; pz = Math.sin(c.orbit) * 26; }
        k = 1.6;
      } else if (ph === CGP.Results || ph === CGP.Ended) {
        c.orbit += dt * 0.25;
        let w = -1; if (ph === CGP.Ended) for (let s = 0; s < n; s++) if (!(cgField(f, s, CGF.Flags) & CGFL.Eliminated)) { w = s; break; }
        if (w >= 0) { const p = pos(w); fx = p.x; fy = p.y + 1.6; fz = p.z; px = p.x + Math.cos(c.orbit) * 5.5; py = p.y + 2.4; pz = p.z + Math.sin(c.orbit) * 5.5; k = 3; }
        else { fx = 0; fy = type === 'tower' ? top : 0; fz = 0; px = Math.cos(c.orbit) * 24; py = (type === 'tower' ? top : 0) + 12; pz = Math.sin(c.orbit) * 24; if (type === 'dash') { fx = course.length / 2; px = course.length / 2 + Math.cos(c.orbit) * 10; py = 5; pz = Math.sin(c.orbit) * 10; } }
      } else {
        const last = world.last;
        if (last && last.t !== c.seen && source.t - last.t < 0.4 && source.t >= last.t && wall > c.cutUntil + 1.5 && type !== 'dash') { c.seen = last.t; c.cutUntil = wall + 2.2; c.cutSlot = last.slot; c.init = false; }
        if (wall < c.cutUntil && c.cutSlot >= 0 && ok) {
          const p = pos(c.cutSlot); c.orbit += dt * 0.4;
          fx = p.x; fy = Math.max(-2, p.y); fz = p.z; px = p.x + Math.cos(c.orbit) * 7; py = Math.max(p.y, 0) + 4; pz = p.z + Math.sin(c.orbit) * 7; k = 3.5;
        } else if (type === 'dash') {
          const order: number[] = []; for (let s = 0; s < n; s++) if (racing(s)) order.push(s);
          order.sort((a, b) => pos(b).x - pos(a).x);
          const top5 = order.slice(0, 5);
          let cx = 0, cz = 0; for (const s of top5) { const p = pos(s); cx += p.x; cz += p.z; } if (top5.length) { cx /= top5.length; cz /= top5.length; }
          const spread = top5.length ? Math.max(4, pos(top5[0]).x - pos(top5[top5.length - 1]).x) : 6;
          const back = Math.min(20, 7 + spread * 0.55) * (portrait ? 1.35 : 1);
          fx = cx + 5; fy = 0.5; fz = cz * 0.3; px = cx - back * 0.8; py = 4.5 + back * 0.32; pz = cz * 0.3 + back * 0.45; k = 2;
        } else if (type === 'tower') {
          let ly = 0, lx = 0, lz = 0; for (let s = 0; s < n; s++) if (racing(s)) { const p = pos(s); if (p.y > ly) { ly = p.y; lx = p.x; lz = p.z; } }
          c.orbit += dt * 0.12;
          const a = Math.atan2(lz, lx) + 0.6 + Math.sin(c.orbit) * 0.3;
          fx = 0; fy = ly - 1; fz = 0; px = Math.cos(a) * 17; py = ly + 5; pz = Math.sin(a) * 17; k = 1.6;
        } else {
          c.orbit += dt * 0.08;
          let cx = 0, cz = 0, m = 0; for (let s = 0; s < n; s++) if (!(cgField(f, s, CGF.Flags) & CGFL.Eliminated)) { const p = pos(s); cx += p.x; cz += p.z; m++; } if (m) { cx /= m; cz /= m; }
          const R = m <= 3 ? 15 : 22, H = m <= 3 ? 9 : 14;
          fx = cx * 0.5; fy = 0; fz = cz * 0.5; px = Math.cos(c.orbit) * R; py = H; pz = Math.sin(c.orbit) * R; k = 1.8;
        }
      }
    }
    const P = c.tp.set(px, py, pz), L = c.tl.set(fx, fy, fz);
    if (!c.init) { c.p.copy(P); c.l.copy(L); c.init = true; }
    c.p.lerp(P, 1 - Math.exp(-dt * k)); c.l.lerp(L, 1 - Math.exp(-dt * k * 1.4));
    camera.position.copy(c.p);
    const sh = arena.shake; if (sh > 0.01) { const t = wall * 41; camera.position.x += Math.sin(t) * sh * 0.25; camera.position.y += Math.cos(t * 1.3) * sh * 0.2; }
    camera.lookAt(c.l);
  });
  return null;
}

const FORMERS = [
  { intensity: 2.4, color: '#ffffff', position: [0, 9, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [10, 10, 1] as [number, number, number] },
  { intensity: 1.2, color: '#ffd6f0', position: [-9, 3, 4] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
  { intensity: 1.1, color: '#c8f4ff', position: [9, 3, -4] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
];

export function ChaosGamesStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#0b0716' }} active={active} eager keepMounted poster={<GamePoster src="/brand/games/chaosgames.jpg" label="Inflating the course" />}>
      {(stage) => <ChaosGamesCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function ChaosGamesCanvas({ source, camera, follow, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const world = useMemo<World>(() => ({ frame: [], round: 0, phase: 0, pt: 0, follow: -1, view: null, last: null }), []);
  const sparksRef = useRef<ParticlesHandle>(null), debrisRef = useRef<ParticlesHandle>(null);
  const fx = useMemo<Fx>(() => ({ get sparks() { return sparksRef.current; }, get debris() { return debrisRef.current; } }) as Fx, []);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent); onEventRef.current = onEvent;
  const tex = useMemo(() => dotTex(), []);
  const bus = useMemo(() => createCrowdBus(), [source]);
  const arenaRef = useRef<Arena | null>(null);
  const seed = useMemo(() => matchSeed(source as unknown as Parameters<typeof matchSeed>[0]), [source]);
  const colors = useMemo(() => runnerColors(source), [source]);
  const span = useMemo(() => Math.ceil((coursesOf(source).courses[0]?.length ?? 120) + 26), [source]);
  return (
    <Canvas frameloop={stage.frameloop} dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]} eventSource={stage.eventSource} onCreated={stage.onCreated}
      camera={{ position: [-60, 24, 40], fov: 46, near: 0.3, far: 2600 }} gl={{ antialias: !initialLow, powerPreference: 'high-performance' }} style={{ position: 'absolute', inset: 0 }}>
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <group position={[0, STADIUM_Y, 0]}>
          <Stadium bus={bus} game="chaosgames" venue={source.venue} seed={seed} layout="track" bounds={{ w: span, d: 74 }} scale={1.8} teamColors={colors.slice(0, 4)} muted={muted} lite={lite || low} />
        </group>
      </Suspense>
      <Suspense fallback={null}><DeferredEnv k="chaosgames"><FormerSet bg="#120a24" formers={FORMERS} /></DeferredEnv></Suspense>
      <ambientLight intensity={0.45} color="#e8dcff" />
      <hemisphereLight args={['#bfe8ff', '#ff9ad8', 0.32]} />
      <directionalLight position={[-50, 90, 40]} intensity={2.1} color="#fff2dc" />
      <directionalLight position={[60, 30, -50]} intensity={1.1} color="#ff9ad8" />
      <Rig source={source} world={world} fx={fx} onEvent={onEventRef} timeScale={timeScale} bus={bus} arenaRef={arenaRef} low={low} follow={follow ?? null} />
      <Particles ref={sparksRef} max={low ? 800 : 2000} map={tex} additive stretch={0.04} hot={0.6} floor={-6} timeScale={timeScale} />
      <Particles ref={debrisRef} max={low ? 400 : 1000} map={tex} floor={POOL_Y} timeScale={timeScale} />
      <Director mode={camera} follow={follow} world={world} arenaRef={arenaRef} source={source} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 0, 0]} minDistance={4} maxDistance={240} maxPolarAngle={1.5} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.6, luminanceThreshold: 0.92, luminanceSmoothing: 0.15 }} vignette={{ offset: 0.3, darkness: 0.5 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default ChaosGamesStage;
