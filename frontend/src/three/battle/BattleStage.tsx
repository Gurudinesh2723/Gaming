import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { FRAME_STRIDE, FrameField, type ArenaId, type ReplayAgentMeta, type SimEvent } from '@vortrix/sim';
import { TopModel } from '../TopModel';
import { SPIN_FX_Y } from '../geometry';
import { Sparks, type SparksHandle } from '../Sparks';
import { BLADE_COUNT, SpinFX } from '../SpinFX';
import { StudioEnv, useDeviceProfile } from '../env';
import { glowTex } from '../materials';
import { ARENA_STYLE, Arena, R, bowlY } from './Arena';
import { CAMERA_MODES, teamColor, type CameraMode } from './constants';
import { Stage, type StageApi } from '../Stage';
import { ScreenToneMapping, SmoothDowngrade, Warmup } from '../warmup';
import { BloomVignette } from '../post';
import { sceneSrcSet } from '../posters';
import { battleAudio } from './audio';
import { Stadium, type CrowdBus } from '../../games/common/stadium';
import type { BattleSource, KOEvent } from './source';

export { CAMERA_MODES, teamColor };
export type { CameraMode };

export const TOP_SCALE = 0.64;
const SPIN_STAND_BOUNDS = { w: (R + 3.4) * 2, d: (R + 3.4) * 2 };
const S = FRAME_STRIDE;


interface World {
  frame: number[];
  ok: boolean;
  t: number;
  rate: number;
  shake: number;
  collisions: { x: number; z: number; w: number; t: number }[];
  dash: number[];
  heading: THREE.Vector2[];
}

export interface BattleStageProps {
  source: BattleSource;
  arena: ArenaId;
  camera: CameraMode;
  follow: number | null;
  muted?: boolean;
  onKO?: (e: KOEvent) => void;
  onSelectAgent?: (i: number) => void;
  className?: string;
  /** false → render loop paused (off-screen embeds). Default true. */
  active?: boolean;
  /** lighter embed mode: no shadows, capped DPR, no post-processing MSAA */
  lite?: boolean;
  /** optional robot audience (game pages): crowd bus + venue seed + final result probe */
  crowd?: SpinCrowd;
}

export interface SpinCrowd {
  bus: CrowdBus;
  seed: number;
  /** undefined while the match runs; winning team (or null for a draw) once it is over */
  winner: () => number | null | undefined;
}

function StagePoster({ lite }: { lite: boolean }) {
  const s = sceneSrcSet('ai-arena');
  return (
    <div className="absolute inset-0 grid place-items-center">
      <img src={s.src} srcSet={s.srcSet} sizes={lite ? '(min-width: 1024px) 70vw, 100vw' : '100vw'} alt="" width={1920} height={1080} decoding="async"
        className="absolute inset-0 size-full object-cover opacity-40" />
      <span className="relative text-[11px] font-semibold uppercase tracking-[0.2em] text-[#C8D0DC]">Preparing the stadium…</span>
    </div>
  );
}

// ------------------------------------------------------------------ trails
const TRAIL_N = 26;
function Trail({ idx, agent, world, sparks }: { idx: number; agent: ReplayAgentMeta; world: World; sparks: React.RefObject<SparksHandle> }) {
  const kind = agent.top.trail;
  const { geo, mat, hist, histT, base } = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const index: number[] = [];
    for (let k = 0; k < TRAIL_N - 1; k++) { const a = k * 2; index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    geo.setIndex(index);
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const base = new THREE.Color(
      kind === 'ember' ? '#ff7a30' : kind === 'arc' ? '#7fb4ff' : kind === 'streak' ? new THREE.Color(agent.top.colorPrimary).lerp(new THREE.Color('#ffffff'), 0.45).getStyle() : teamColor(agent.team),
    );
    return { geo, mat, hist: Array.from({ length: TRAIL_N }, () => new THREE.Vector3()), histT: new Float32Array(TRAIL_N), base };
  }, [kind, agent]);
  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);
  const mesh = useRef<THREE.Mesh>(null);
  const init = useRef(false);
  const emberT = useRef(0);
  // half-width at the head: ≈ top radius × 0.35 total, tapering to 0 at the tail
  const width = kind === 'streak' ? 0.085 : kind === 'ember' ? 0.07 : kind === 'arc' ? 0.05 : 0;
  useFrame((_, rdt) => {
    const f = world.frame, o = idx * S;
    const m = mesh.current;
    if (!m || !world.ok) return;
    const alive = f[o + FrameField.Alive] > 0.5;
    const x = f[o + FrameField.X], z = f[o + FrameField.Z];
    const y = bowlY(Math.hypot(x, z)) + 0.018; // hug the floor
    if (!init.current) { hist.forEach((h) => h.set(x, y, z)); init.current = true; }
    // shift history when moved or every frame while playing
    if (world.rate > 0) { for (let k = TRAIL_N - 1; k > 0; k--) { hist[k].copy(hist[k - 1]); histT[k] = histT[k - 1]; } }
    hist[0].set(x, y, z); histT[0] = world.t;
    const dash = world.dash[idx];
    const speed = Math.hypot(f[o + FrameField.VX], f[o + FrameField.VZ]);
    // only visible when moving fast (or dashing); low-opacity additive
    const fast = THREE.MathUtils.smoothstep(speed, 1.1, 2.8);
    const inten = alive && width > 0 ? Math.min(0.6, 0.5 * fast + 0.3 * dash) : 0;
    m.visible = inten > 0.02;
    if (!m.visible) return;
    const W = width;
    let broken = false; // stop at seeks / teleports so the ribbon never spans the arena
    const pos = geo.attributes.position as THREE.BufferAttribute, col = geo.attributes.color as THREE.BufferAttribute;
    for (let k = 0; k < TRAIL_N; k++) {
      const p = hist[k], q = hist[Math.min(TRAIL_N - 1, k + 1)], pp = hist[Math.max(0, k - 1)];
      let dx = pp.x - q.x, dz = pp.z - q.z;
      const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      // fade by match-time age (not frame count) so trails stay short on slow devices
      const age = Math.abs(world.t - histT[k]);
      if (k > 0 && (p.distanceTo(hist[k - 1]) > 0.45 || histT[k] > histT[k - 1] + 1e-6)) broken = true;
      const fade = broken ? 0 : Math.min(1 - k / (TRAIL_N - 1), Math.max(0, 1 - age / 0.4));
      let w = W * fade; // taper to 0
      let jx = 0, jz = 0;
      if (kind === 'arc' && k > 0) { jx = (Math.random() - 0.5) * 0.025 * fade; jz = (Math.random() - 0.5) * 0.025 * fade; w *= 0.8 + Math.random() * 0.4; }
      pos.setXYZ(k * 2, p.x - dz * w + jx, p.y, p.z + dx * w + jz);
      pos.setXYZ(k * 2 + 1, p.x + dz * w + jx, p.y, p.z - dx * w + jz);
      const c = inten * Math.pow(fade, 1.8);
      col.setXYZ(k * 2, base.r * c, base.g * c, base.b * c);
      col.setXYZ(k * 2 + 1, base.r * c, base.g * c, base.b * c);
    }
    pos.needsUpdate = true; col.needsUpdate = true; // frustumCulled=false → no bounding-sphere recompute needed
    if (kind === 'ember' && world.rate > 0) {
      emberT.current += rdt * world.rate;
      if (emberT.current > 0.08 && speed > 0.4) { emberT.current = 0; sparks.current?.emit(x, y + 0.1, z, 1, { speed: 0.5, color: '#ff8a3d', life: 0.7, gravity: -0.6 }); }
    }
  });
  return <mesh ref={mesh} geometry={geo} material={mat} frustumCulled={false} />;
}

// ------------------------------------------------------------------ top unit
function TopUnit({ idx, agent, world, source, selected, onSelect, lite }: {
  idx: number; agent: ReplayAgentMeta; world: World; source: BattleSource; selected: boolean; onSelect?: (i: number) => void; lite?: boolean;
}) {
  const root = useRef<THREE.Group>(null);
  const tilt = useRef<THREE.Group>(null);
  const spin = useRef<THREE.Group>(null);
  const ring = useRef<THREE.Group>(null);
  const burst = useRef(0);
  const fx = useRef(0);
  const spinAng = useRef(idx * 1.3);
  const color = teamColor(agent.team);
  const ringMat = useMemo(() => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, toneMapped: false, depthWrite: false }), [color]);
  const glowMat = useMemo(() => new THREE.MeshBasicMaterial({ map: glowTex(), color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }), [color]);
  useEffect(() => () => { ringMat.dispose(); glowMat.dispose(); }, [ringMat, glowMat]);

  useFrame((state, rdt) => {
    const g = root.current, tg = tilt.current, sg = spin.current, rg = ring.current;
    if (!g || !tg || !sg || !rg || !world.ok) return;
    const f = world.frame, o = idx * S;
    const dt = Math.min(rdt, 0.05) * world.rate;
    const alive = f[o + FrameField.Alive] > 0.5;
    const x = f[o + FrameField.X], z = f[o + FrameField.Z];
    const energy = Math.max(0, Math.min(1, f[o + FrameField.Spin]));
    if (alive) {
      burst.current = 0;
      g.visible = true; rg.visible = true;
      g.position.set(x, bowlY(Math.hypot(x, z)), z);
      g.rotation.set(0, 0, 0);
      const wobAmp = Math.pow(1 - energy, 2) * 0.22;
      const wt = state.clock.elapsedTime * (6 + energy * 4);
      tg.rotation.set(f[o + FrameField.TiltX] + Math.sin(wt) * wobAmp, 0, f[o + FrameField.TiltZ] + Math.cos(wt) * wobAmp);
      spinAng.current += (3 + energy * 42) * dt;
      sg.rotation.y = spinAng.current;
      fx.current = world.rate > 0 ? 0.25 + energy * 0.75 : 0.25 * energy;
      rg.position.set(x, bowlY(Math.hypot(x, z)) + 0.012, z);
      const pulse = selected ? 1 + Math.sin(state.clock.elapsedTime * 5) * 0.06 : 1;
      rg.scale.setScalar(pulse);
      ringMat.opacity = selected ? 1 : 0.75;
      glowMat.opacity = (selected ? 0.75 : 0.4) * (0.5 + energy * 0.5);
      return;
    }
    rg.visible = false;
    fx.current = 0;
    const ko = source.koFor(idx);
    if (!ko) { g.visible = false; return; }
    const age = source.t - ko.t;
    const sx = ko.x, sz = ko.z;
    const r0 = Math.hypot(sx, sz) || 1;
    if (ko.kind === 'ring-out') {
      if (age > 2.2) { g.visible = false; return; }
      g.visible = true;
      const dx = sx / r0, dz = sz / r0;
      const d = age * 3.4;
      g.position.set(sx + dx * d, bowlY(r0) + 0.9 * age - 4.2 * age * age + (age < 0.35 ? 0.15 * age : 0), sz + dz * d);
      tg.rotation.set(age * 3.1 * dz, 0, -age * 3.1 * dx);
      spinAng.current += 30 * dt; sg.rotation.y = spinAng.current;
    } else if (ko.kind === 'spin-out') {
      if (age > 4.5) { g.visible = false; return; }
      g.visible = true;
      const slide = 1 - Math.exp(-age * 2);
      const vx = f[o + FrameField.VX] || 0, vz = f[o + FrameField.VZ] || 0;
      const px = sx + vx * 0.25 * slide, pz = sz + vz * 0.25 * slide;
      g.position.set(px, bowlY(Math.hypot(px, pz)), pz);
      const topple = Math.min(1.25, age * age * 3.2);
      const prec = 1.2 + age * 6 * Math.exp(-age * 1.5);
      tg.rotation.set(Math.cos(prec) * topple, 0, Math.sin(prec) * topple);
      spinAng.current += 8 * Math.exp(-age * 2) * dt; sg.rotation.y = spinAng.current;
    } else {
      if (age > 3) { g.visible = false; burst.current = 0; return; }
      g.visible = true;
      g.position.set(sx, bowlY(r0), sz);
      tg.rotation.set(0, 0, 0);
      burst.current = Math.max(0.0001, age);
    }
  });

  return (
    <>
      <group ref={root} onClick={(e) => { e.stopPropagation(); onSelect?.(idx); }}>
        <group ref={tilt}>
          <group scale={TOP_SCALE}>
            <SpinFX amount={fx} color={agent.top.colorPrimary} y={SPIN_FX_Y} blades={BLADE_COUNT[agent.top.blade] ?? 4} floorGlow={false} />
          </group>
          <group ref={spin} scale={TOP_SCALE}>
            <TopModel config={agent.top} burstRef={burst} detail="battle" castShadow={!lite} />
          </group>
        </group>
      </group>
      <group ref={ring}>
        <mesh rotation-x={-Math.PI / 2} material={ringMat}>
          <ringGeometry args={[0.36, 0.41, 64]} />
        </mesh>
        {selected && (
          <mesh rotation-x={-Math.PI / 2} material={ringMat}>
            <ringGeometry args={[0.48, 0.5, 64]} />
          </mesh>
        )}
        <mesh rotation-x={-Math.PI / 2} position-y={-0.004} material={glowMat}>
          <planeGeometry args={[1.25, 1.25]} />
        </mesh>
      </group>
    </>
  );
}

// ------------------------------------------------------------------ driver: time, events, fx
const FLASHES = 6;
function Driver({ source, world, sparks, onKO, timeScale, silent, crowd }: {
  source: BattleSource; world: World; sparks: React.RefObject<SparksHandle>; onKO: React.MutableRefObject<((e: KOEvent) => void) | undefined>;
  timeScale: { current: number }; silent?: boolean; crowd?: SpinCrowd;
}) {
  const ended = useRef(false);
  const heat = useRef(0);
  const flashes = useRef<(THREE.Mesh | null)[]>([]);
  const flashLife = useRef(new Float32Array(FLASHES));
  const flashCursor = useRef(0);
  const light = useRef<THREE.PointLight>(null);
  const lightE = useRef(0);
  const mats = useMemo(() => Array.from({ length: FLASHES }, () => new THREE.MeshBasicMaterial({ map: glowTex(), color: '#ffd2a0', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })), []);
  useEffect(() => () => mats.forEach((m) => m.dispose()), [mats]);
  const { camera } = useThree();

  const flashAt = (x: number, y: number, z: number, s: number) => {
    const i = flashCursor.current; flashCursor.current = (i + 1) % FLASHES;
    const m = flashes.current[i];
    if (!m) return;
    m.position.set(x, y, z); m.userData.s = s; flashLife.current[i] = 1;
  };

  useFrame((_, rdt) => {
    const dt = Math.min(rdt, 0.05);
    // advance the match clock by (nearly) real time even on slow devices so playback never looks frozen;
    // only clamp huge gaps (tab switches) — visuals below still use the small dt.
    source.update(Math.min(rdt, 0.5));
    world.ok = source.sample(world.frame);
    world.t = source.t;
    world.rate = source.rate;
    timeScale.current = source.rate;
    const prevT = world.t;
    const evs: SimEvent[] = source.drainEvents();
    const f = world.frame;
    const bus = crowd?.bus;
    if (bus && ended.current && source.t < prevT - 1) { ended.current = false; bus.cue('idle'); }
    for (const e of evs) {
      if (e.type === 'collision') {
        const y = bowlY(Math.hypot(e.x, e.z)) + 0.2;
        let nx = 0, nz = 0;
        if (world.ok) {
          const ax = f[e.a * S], az = f[e.a * S + 1], bx = f[e.b * S], bz = f[e.b * S + 1];
          const l = Math.hypot(bx - ax, bz - az) || 1;
          nx = -(bz - az) / l * 1.3; nz = (bx - ax) / l * 1.3;
        }
        const I = e.intensity;
        sparks.current?.emit(e.x, y, e.z, Math.round(6 + 36 * I), { speed: 1.6 + 2.4 * I, nx, nz, spread: 1, color: I > 0.7 ? '#ffd9a8' : '#ffad5c', life: 0.35 + 0.45 * I });
        if (I > 0.2) sparks.current?.emit(e.x, y, e.z, Math.round(12 * I), { speed: 1.4 + 1.8 * I, nx: -nx, nz: -nz, spread: 1, color: '#ffb066', life: 0.4 });
        flashAt(e.x, y, e.z, 0.5 + I * 1.4);
        if (I > 0.35 && light.current) { light.current.position.set(e.x, y + 0.3, e.z); lightE.current = Math.max(lightE.current, I); }
        if (I > 0.6) world.shake = Math.max(world.shake, (I - 0.45) * 1.6);
        world.collisions.push({ x: e.x, z: e.z, w: I, t: e.t });
        heat.current = Math.min(1, heat.current + I * 0.35);
        if (bus && I > 0.55) bus.cue('cheer', 0.25 + I * 0.6);
        if (!silent) battleAudio.impact(I, source.rate);
      } else if (e.type === 'wall') {
        const y = bowlY(Math.hypot(e.x, e.z)) + 0.18;
        sparks.current?.emit(e.x, y, e.z, Math.round(6 + 26 * e.intensity), { speed: 2 + 2 * e.intensity, color: '#ffd2a0', life: 0.35 });
        if (!silent) battleAudio.impact(e.intensity * 0.55, source.rate);
      } else if (e.type === 'dash') {
        world.dash[e.a] = 1;
      } else if (e.type === 'ko') {
        const y = bowlY(Math.hypot(e.x, e.z)) + 0.2;
        if (e.kind === 'burst') {
          sparks.current?.emit(e.x, y, e.z, 120, { speed: 4.5, color: '#fff0d8', life: 0.9 });
          flashAt(e.x, y, e.z, 2.6);
          world.shake = Math.max(world.shake, 0.9);
        } else if (e.kind === 'ring-out') {
          sparks.current?.emit(e.x, y, e.z, 40, { speed: 3, color: '#D9AD59', life: 0.6 });
          flashAt(e.x, y, e.z, 1.4);
          world.shake = Math.max(world.shake, 0.5);
        } else {
          sparks.current?.emit(e.x, y - 0.1, e.z, 16, { speed: 1.2, color: '#C8D0DC', life: 0.5 });
        }
        if (!silent) battleAudio.ko();
        if (bus) {
          const team = source.agents[e.a]?.team;
          bus.cue('gasp', 0.9, team);
          const other = source.agents.find((a) => a.team !== team)?.team;
          window.setTimeout(() => bus.cue('cheer', 1, other), 380);
        }
        onKO.current?.(e);
      }
    }
    if (bus) {
      heat.current = Math.max(0, heat.current - dt * 0.25);
      const alive = source.agents.reduce((n, _a, i) => n + (f[i * S + FrameField.Alive] > 0.5 ? 1 : 0), 0);
      bus.setTension(Math.min(1, heat.current * 0.7 + (alive <= 2 && source.agents.length > 2 ? 0.35 : alive <= 2 ? 0.15 : 0)));
      const w = crowd!.winner();
      if (w !== undefined && !ended.current) { ended.current = true; bus.cue('victory', 1, w ?? undefined); }
    }
    // prune collision memory
    const cutoff = world.t - 2.5;
    while (world.collisions.length && (world.collisions[0].t < cutoff || world.collisions[0].t > world.t + 0.5)) world.collisions.shift();
    for (let i = 0; i < world.dash.length; i++) world.dash[i] = Math.max(0, world.dash[i] - dt * 2.4 * Math.max(0.2, world.rate));
    // flashes
    const sdt = dt * Math.max(0.15, world.rate);
    for (let i = 0; i < FLASHES; i++) {
      const m = flashes.current[i];
      if (!m) continue;
      const l = (flashLife.current[i] = Math.max(0, flashLife.current[i] - sdt * 5));
      m.visible = l > 0;
      if (!m.visible) continue;
      m.quaternion.copy(camera.quaternion);
      m.scale.setScalar((m.userData.s as number) * (1.3 - l * 0.5));
      mats[i].opacity = l * l * 0.6;
    }
    lightE.current = Math.max(0, lightE.current - sdt * 4);
    if (light.current) light.current.intensity = lightE.current * lightE.current * 10;
  });

  return (
    <>
      {mats.map((m, i) => (
        <mesh key={i} ref={(el) => { flashes.current[i] = el; }} material={m} visible={false}><planeGeometry args={[1, 1]} /></mesh>
      ))}
      <pointLight ref={light} color="#ffb57a" intensity={0} distance={5} decay={2} />
    </>
  );
}

// ------------------------------------------------------------------ camera director
function Director({ mode, follow, world, agents }: { mode: CameraMode; follow: number | null; world: World; agents: ReplayAgentMeta[] }) {
  const { camera, size } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const pos = useMemo(() => new THREE.Vector3(0, 9, 11), []);
  const tgt = useMemo(() => new THREE.Vector3(), []);
  const want = useMemo(() => ({ p: new THREE.Vector3(), t: new THREE.Vector3(), fov: 38 }), []);
  const c = useMemo(() => new THREE.Vector3(), []);
  const cc = useMemo(() => new THREE.Vector3(), []);
  const first = useRef(true);
  useFrame((state, rdt) => {
    const dt = Math.min(rdt, 0.05);
    const f = world.frame;
    const time = state.clock.elapsedTime;
    world.shake = Math.max(0, world.shake - dt * 2.2);
    if (mode === 'free') return;
    const aspectK = size.width / size.height < 1 ? Math.pow(size.height / size.width, 0.75) : 1;
    // centroid + spread of alive tops
    let n = 0; c.set(0, 0, 0);
    if (world.ok) for (let i = 0; i < agents.length; i++) if (f[i * S + FrameField.Alive] > 0.5) { c.x += f[i * S]; c.z += f[i * S + 1]; n++; }
    if (n) c.divideScalar(n);
    let spread = 1.5;
    if (world.ok) for (let i = 0; i < agents.length; i++) if (f[i * S + FrameField.Alive] > 0.5) spread = Math.max(spread, Math.hypot(f[i * S] - c.x, f[i * S + 1] - c.z));
    let lambda = 2.2;
    const broadcast = () => {
      cc.copy(c).multiplyScalar(0.6);
      const dist = (5.2 + spread * 1.35) * aspectK;
      const el = 0.78, az = Math.sin(time * 0.05) * 0.28;
      want.p.set(cc.x + Math.sin(az) * Math.cos(el) * dist, Math.sin(el) * dist, cc.z + Math.cos(az) * Math.cos(el) * dist);
      want.t.set(cc.x, 0.1, cc.z - 0.3);
      want.fov = 38;
    };
    switch (mode) {
      case 'overview':
        want.p.set(0, 15 * aspectK, 4.2 * aspectK); want.t.set(0, 0, 0.2); want.fov = 40; break;
      case 'follow': {
        if (follow == null || !world.ok || f[follow * S + FrameField.Alive] < 0.5) { broadcast(); break; }
        const o = follow * S;
        const x = f[o], z = f[o + 1], vx = f[o + FrameField.VX], vz = f[o + FrameField.VZ];
        const h = world.heading[follow];
        const sp = Math.hypot(vx, vz);
        if (sp > 0.25) { h.x = THREE.MathUtils.damp(h.x, vx / sp, 1.5, dt); h.y = THREE.MathUtils.damp(h.y, vz / sp, 1.5, dt); }
        const hl = Math.hypot(h.x, h.y) || 1;
        // stay on the inside of the bowl: blend heading with outward vector so camera sits toward centre
        const ox = -x * 0.15 - (h.x / hl), oz = -z * 0.15 - (h.y / hl);
        const ol = Math.hypot(ox, oz) || 1;
        want.p.set(x + (ox / ol) * 3.2, 2.3 + bowlY(Math.hypot(x, z)), z + (oz / ol) * 3.2);
        want.t.set(x + (h.x / hl) * 0.6, 0.25 + bowlY(Math.hypot(x, z)), z + (h.y / hl) * 0.6);
        want.fov = 42; lambda = 3.4; break;
      }
      case 'combat': {
        let wx = 0, wz = 0, ws = 0;
        for (const k of world.collisions) { const w = k.w * Math.exp(-(world.t - k.t) * 1.4); wx += k.x * w; wz += k.z * w; ws += w; }
        if (ws < 0.08) { broadcast(); break; }
        wx /= ws; wz /= ws;
        const az = time * 0.1;
        const dist = 5 * aspectK;
        want.p.set(wx + Math.sin(az) * dist * 0.75, 3.2 * aspectK, wz + Math.cos(az) * dist * 0.75);
        want.t.set(wx, 0.25, wz); want.fov = 40; lambda = 2.6; break;
      }
      case 'cinematic': {
        const az = time * 0.11;
        const rad = (8.2 + Math.sin(time * 0.2) * 1.3) * aspectK;
        want.p.set(c.x * 0.4 + Math.sin(az) * rad, 2.6 + Math.sin(time * 0.13) * 1.1, c.z * 0.4 + Math.cos(az) * rad);
        want.t.set(c.x * 0.5, 0.3, c.z * 0.5); want.fov = 32; lambda = 1.4; break;
      }
      default: broadcast();
    }
    if (first.current) { pos.copy(want.p); tgt.copy(want.t); first.current = false; }
    pos.x = THREE.MathUtils.damp(pos.x, want.p.x, lambda, dt);
    pos.y = THREE.MathUtils.damp(pos.y, want.p.y, lambda, dt);
    pos.z = THREE.MathUtils.damp(pos.z, want.p.z, lambda, dt);
    tgt.x = THREE.MathUtils.damp(tgt.x, want.t.x, lambda * 1.3, dt);
    tgt.y = THREE.MathUtils.damp(tgt.y, want.t.y, lambda * 1.3, dt);
    tgt.z = THREE.MathUtils.damp(tgt.z, want.t.z, lambda * 1.3, dt);
    const k = world.shake * world.shake * 0.14;
    const tt = time * 47;
    cam.position.set(pos.x + Math.sin(tt) * k, pos.y + Math.sin(tt * 1.37) * k, pos.z + Math.cos(tt * 0.83) * k);
    cam.lookAt(tgt);
    const nf = THREE.MathUtils.damp(cam.fov, want.fov, 2, dt);
    if (Math.abs(nf - cam.fov) > 0.01) { cam.fov = nf; cam.updateProjectionMatrix(); }
  });
  return null;
}

// ------------------------------------------------------------------ stage
export function BattleStage(props: BattleStageProps) {
  const { className, active = true, lite = false, arena } = props;
  const style = ARENA_STYLE[arena] ?? ARENA_STYLE.titanium;
  return (
    <Stage className={className} style={{ background: style.bg }} active={active} eager={!lite} keepMounted poster={<StagePoster lite={lite} />}>
      {(stage) => <BattleCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function BattleCanvas({ source, arena, camera, follow, muted = false, onKO, onSelectAgent, lite = false, crowd, stage }: BattleStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  // shadows / antialias are fixed at mount (changing them recompiles every shader); `low` only drops
  // post-processing + DPR, and SmoothDowngrade pre-compiles the no-post variant before switching
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const shadows = !lite && !initialLow;
  const agents = source.agents;
  const world = useMemo<World>(() => ({
    frame: [], ok: false, t: 0, rate: 1, shake: 0, collisions: [],
    dash: agents.map(() => 0), heading: agents.map(() => new THREE.Vector2(0, -1)),
  }), [agents]);
  const sparks = useRef<SparksHandle>(null);
  const timeScale = useRef(1);
  const onKORef = useRef(onKO);
  onKORef.current = onKO;
  const style = ARENA_STYLE[arena] ?? ARENA_STYLE.titanium;
  const teamCount = new Set(agents.map((a) => a.team)).size;
  const spinTeamColors = useMemo(() => Array.from({ length: Math.max(...agents.map((a) => a.team)) + 1 }, (_, i) => teamColor(i)), [agents]);

  useEffect(() => {
    if (lite) return; // embeds never touch the shared audio state
    battleAudio.muted = muted;
  }, [muted, lite]);
  useEffect(() => {
    if (lite) return;
    const unlock = () => battleAudio.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, [lite]);

  return (
    <Canvas
      shadows={shadows}
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [0, 9, 11], fov: 38, near: 0.1, far: 120 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}><StudioEnv deferred accent={style.envAccent} warm={style.envWarm} intensity={0.8} /></Suspense>
      <Driver source={source} world={world} sparks={sparks} onKO={onKORef} timeScale={timeScale} silent={lite || muted} crowd={crowd} />
      {crowd && (
        <group position-y={-1}>
          <Stadium bus={crowd.bus} game="spin" venue={arena} seed={crowd.seed} layout="bowl" bounds={SPIN_STAND_BOUNDS} scale={0.6}
            teamColors={spinTeamColors} muted={muted} lite={lite} backdrop={false} />
        </group>
      )}
      <Arena id={arena} teamCount={teamCount} crowd={!!crowd} />
      {agents.map((a, i) => (
        <group key={`${String(a.id ?? 'p')}-${i}`}>
          <TopUnit idx={i} agent={a} world={world} source={source} selected={follow === i} onSelect={onSelectAgent} lite={!shadows} />
          <Trail idx={i} agent={a} world={world} sparks={sparks} />
        </group>
      ))}
      <Sparks ref={sparks} max={lite || low ? 500 : 900} timeScale={timeScale} />
      <Director mode={camera} follow={follow} world={world} agents={agents} />
      {camera === 'free' && (
        <OrbitControls makeDefault enableDamping target={[0, 0.2, 0]} minDistance={3} maxDistance={26} maxPolarAngle={1.45} />
      )}
      {low && <ScreenToneMapping />}
      {!low && (
        <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.5, luminanceThreshold: 0.9, luminanceSmoothing: 0.12 }} vignette={{ offset: 0.3, darkness: 0.65 }} />
      )}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}
