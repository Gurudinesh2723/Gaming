/**
 * ProxPlay Turbo Drift 3D stage: neon circuit built from the server spline, original karts with team liveries,
 * drift sparks, boost flames and light trails, ion mines, speed lines, a broadcast director (trackside, chase,
 * onboard, overhead) and the shared stadium audience along the main straight.
 * Pure presentation: kart positions come from server frames (dist/d along the track, interpolated), events from the
 * server event list.
 */
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import {
  TURBO_FRAME_STRIDE as S, TurboField as F, TurboFlag, TURBO_HALF_WIDTH as HW, TURBO_START_T, turboTrackPose,
  type GameEvent, type KartConfig, type TurboTrack,
} from '@vortrix/sim';
import { Stage, type StageApi } from '../../three/Stage';
import { ScreenToneMapping, SmoothDowngrade, Warmup } from '../../three/warmup';
import { BloomVignette } from '../../three/post';
import { useDeviceProfile } from '../../three/env';
import { glowTex } from '../../three/materials';
import { battleAudio } from '../../three/battle/audio';
import { teamColor } from '../../three/battle/constants';
import { useDisposeLater } from '../common/dispose';
import { DeferredEnv, FormerSet } from '../common/env';
import { Particles, dotTex, staticTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import type { GameSource } from '../common/source';
import { Stadium, createCrowdBus, type CrowdBus } from '../common/stadium';
import { kartModel, numberTexture, paintMaterial, wheelGeometries } from './kartModel';
import { kartConfigOf, venueLook, type VenueLook } from './look';
import { Scenery } from './Scenery';
import { checkerTexture, roadTextures, trackGeo, type TrackGeo } from './trackGeo';

export { TURBO_CAMERAS } from '../cameras';

const MAX_MINES = 16;

interface KPose { x: number; y: number; z: number; yaw: number; pitch: number; roll: number; speed: number; flags: number; boost: number; steer: number; h: number }
interface World {
  frame: number[]; ok: boolean; t: number; rate: number; n: number;
  poses: KPose[]; kick: Float32Array; shake: number;
  lights: number; finishAt: number; winner: number;
  mines: { id: number; x: number; y: number; z: number; born: number }[];
  hit: { t: number; x: number; z: number; a: number } | null;
  overtake: { t: number; a: number; b: number } | null;
  driftT: Float32Array;
}

const pose = { x: 0, y: 0, z: 0, h: 0, bank: 0 };
function kartPose(t: TurboTrack, f: number[], i: number, out: KPose) {
  const o = i * S;
  const dist = f[o + F.Dist], d = f[o + F.D];
  turboTrackPose(t, dist + 1, d, pose);
  const y1 = pose.y;
  turboTrackPose(t, dist, d, pose);
  out.x = pose.x; out.y = pose.y; out.z = pose.z; out.h = pose.h;
  out.yaw = pose.h + f[o + F.Slip];
  out.pitch = Math.atan(y1 - pose.y);
  out.roll = pose.bank * 0.5;
  out.speed = f[o + F.Speed]; out.flags = f[o + F.Flags] | 0; out.boost = f[o + F.Boost]; out.steer = f[o + F.Steer];
}

/* ---------------------------------------------------------------- road, kerbs, walls, gantries */
function Circuit({ geo, look, shadows }: { geo: TrackGeo; look: VenueLook; shadows: boolean }) {
  const mats = useMemo(() => {
    const tex = roadTextures(look);
    const road = new THREE.MeshStandardMaterial({ map: tex.map, emissiveMap: tex.emissive, emissive: '#ffffff', emissiveIntensity: 1.6, roughness: look.night ? 0.42 : 0.8, metalness: look.night ? 0.25 : 0.05, envMapIntensity: look.night ? 1.1 : 0.4 });
    const kerb = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.1, emissive: '#ffffff', emissiveIntensity: 0.08, side: THREE.DoubleSide });
    const wall = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: look.id === 'orbital' ? 0.1 : 0.7, metalness: look.id === 'orbital' ? 0.6 : 0.2, side: THREE.DoubleSide, transparent: look.id === 'orbital', opacity: look.id === 'orbital' ? 0.55 : 1 });
    const glow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide });
    glow.color.setScalar(2.2);
    const skirt = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: look.id === 'orbital' ? 0.7 : 0, side: THREE.DoubleSide, emissive: look.id === 'orbital' ? '#0a2040' : '#000000' });
    const checker = new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 });
    return { tex, road, kerb, wall, glow, skirt, checker };
  }, [look]);
  useDisposeLater(() => { const m = mats; m.tex.map.dispose(); m.tex.emissive.dispose(); m.checker.map?.dispose(); [m.road, m.kerb, m.wall, m.glow, m.skirt, m.checker].forEach((x) => x.dispose()); }, [mats]);
  const start = useMemo(() => { const p = { x: 0, y: 0, z: 0, h: 0, bank: 0 }; turboTrackPose(geo.track, 1.2, 0, p); return p; }, [geo]);
  return (
    <group>
      <mesh geometry={geo.road} material={mats.road} receiveShadow={shadows} />
      <mesh geometry={geo.kerbs} material={mats.kerb} receiveShadow={shadows} />
      <mesh geometry={geo.walls} material={mats.wall} />
      <mesh geometry={geo.wallGlow} material={mats.glow} />
      {geo.skirt && <mesh geometry={geo.skirt} material={mats.skirt} receiveShadow={shadows} />}
      <mesh material={mats.checker} position={[start.x, start.y + 0.03, start.z]} rotation={[-Math.PI / 2, 0, -start.h + Math.PI / 2]}>
        <planeGeometry args={[HW * 2, 2.4]} />
      </mesh>
      <Gantries geo={geo} look={look} />
      {look.id === 'orbital' && <Pylons geo={geo} />}
    </group>
  );
}

function Gantries({ geo, look }: { geo: TrackGeo; look: VenueLook }) {
  const { frame, strip, mats, list } = useMemo(() => {
    const W = HW + 3.6;
    const frame = new THREE.BufferGeometry();
    const parts = [
      new THREE.BoxGeometry(0.7, 8, 0.7).translate(0, 4, -W), new THREE.BoxGeometry(0.7, 8, 0.7).translate(0, 4, W),
      new THREE.BoxGeometry(1.2, 1.3, W * 2 + 0.7).translate(0, 8.2, 0),
    ];
    frame.copy(mergeBoxes(parts));
    const strip = new THREE.BoxGeometry(0.15, 0.22, W * 2).translate(-0.62, 8.2, 0);
    const mats = {
      frame: new THREE.MeshStandardMaterial({ color: look.id === 'canyon' ? '#3a3036' : '#14141c', roughness: 0.4, metalness: 0.8 }),
      strip: new THREE.MeshBasicMaterial({ color: new THREE.Color(look.edgeA).multiplyScalar(2.4), toneMapped: false }),
    };
    const list = geo.gantries.map((s) => { const p = { x: 0, y: 0, z: 0, h: 0, bank: 0 }; turboTrackPose(geo.track, s, 0, p); return new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -p.h, 0)), new THREE.Vector3(1, 1, 1)); });
    return { frame, strip, mats, list };
  }, [geo, look]);
  useDisposeLater(() => { frame.dispose(); strip.dispose(); mats.frame.dispose(); mats.strip.dispose(); }, [frame, strip, mats]);
  const set = (m: THREE.InstancedMesh | null) => { if (!m || m.userData.done) return; list.forEach((x, i) => m.setMatrixAt(i, x)); m.instanceMatrix.needsUpdate = true; m.userData.done = true; };
  return (
    <>
      <instancedMesh args={[frame, mats.frame, list.length]} ref={set} frustumCulled={false} />
      <instancedMesh args={[strip, mats.strip, list.length]} ref={set} frustumCulled={false} />
    </>
  );
}

function mergeBoxes(gs: THREE.BufferGeometry[]) {
  const pos: number[] = [], nor: number[] = [];
  for (const g of gs) { const n = g.toNonIndexed(); const p = n.getAttribute('position'), q = n.getAttribute('normal'); for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(q.getX(i), q.getY(i), q.getZ(i)); } g.dispose(); n.dispose(); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

function Pylons({ geo }: { geo: TrackGeo }) {
  const { g, m, list } = useMemo(() => {
    const g = new THREE.CylinderGeometry(0.6, 1.1, 60, 8).translate(0, -32, 0);
    const m = new THREE.MeshStandardMaterial({ color: '#1a2234', metalness: 0.8, roughness: 0.4, emissive: '#06142a' });
    const list: THREE.Matrix4[] = [];
    for (let s = 0; s < geo.track.length; s += 48) { const p = { x: 0, y: 0, z: 0, h: 0, bank: 0 }; turboTrackPose(geo.track, s, 0, p); list.push(new THREE.Matrix4().makeTranslation(p.x, p.y - 2.4, p.z)); }
    return { g, m, list };
  }, [geo]);
  useDisposeLater(() => { g.dispose(); m.dispose(); }, [g, m]);
  return <instancedMesh args={[g, m, list.length]} frustumCulled={false} ref={(x) => { if (!x || x.userData.done) return; list.forEach((q, i) => x.setMatrixAt(i, q)); x.instanceMatrix.needsUpdate = true; x.userData.done = true; }} />;
}

/** Start gantry light board: 3 lamps, red one by one, then green at lights out. */
function StartLights({ geo, world }: { geo: TrackGeo; world: World }) {
  const p = useMemo(() => { const q = { x: 0, y: 0, z: 0, h: 0, bank: 0 }; turboTrackPose(geo.track, 0, 0, q); return q; }, [geo]);
  const mats = useMemo(() => [0, 1, 2].map(() => new THREE.MeshBasicMaterial({ color: '#2a2e36', toneMapped: false })), []);
  const board = useMemo(() => new THREE.MeshStandardMaterial({ color: '#0b0c10', roughness: 0.5, metalness: 0.6 }), []);
  useDisposeLater(() => { mats.forEach((m) => m.dispose()); board.dispose(); }, [mats, board]);
  const red = useMemo(() => new THREE.Color('#ff2a3a').multiplyScalar(3), []), green = useMemo(() => new THREE.Color('#2bff88').multiplyScalar(3), []), off = useMemo(() => new THREE.Color('#1c1f26'), []);
  useFrame(() => {
    const t = world.t;
    for (let i = 0; i < 3; i++) {
      const on = t < TURBO_START_T ? world.lights > i : t < TURBO_START_T + 4 ? 2 : 0;
      mats[i].color.copy(on === 2 ? green : on ? red : off);
    }
  });
  return (
    <group position={[p.x, p.y, p.z]} rotation-y={-p.h}>
      <mesh material={board} position={[-0.9, 9.7, 0]}><boxGeometry args={[0.4, 1.4, 5.2]} /></mesh>
      {[0, 1, 2].map((i) => <mesh key={i} material={mats[i]} position={[-1.12, 9.7, (i - 1) * 1.6]} rotation-z={Math.PI / 2}><cylinderGeometry args={[0.45, 0.45, 0.1, 20]} /></mesh>)}
    </group>
  );
}

/* ---------------------------------------------------------------- karts */
interface Fx { sparks: React.RefObject<ParticlesHandle>; fire: React.RefObject<ParticlesHandle>; smoke: React.RefObject<ParticlesHandle> }

function Kart({ slot, cfg, world, fx, selected, ring, shadows, onSelect, look }: {
  slot: number; cfg: KartConfig; world: World; fx: Fx; selected: boolean; ring: string | null; shadows: boolean; onSelect?: (i: number) => void; look: VenueLook;
}) {
  const model = useMemo(() => kartModel(cfg.chassis), [cfg.chassis]);
  const mats = useMemo(() => {
    const glowC = new THREE.Color(cfg.colorPrimary).lerp(new THREE.Color('#ffffff'), 0.25).multiplyScalar(2.6);
    const num = numberTexture(cfg.number, cfg.colorSecondary, '#0b0c12');
    return {
      paint: paintMaterial(cfg.colorPrimary, cfg.colorSecondary, cfg.livery),
      accent: new THREE.MeshPhysicalMaterial({ color: cfg.colorSecondary, roughness: 0.32, metalness: 0.55, clearcoat: 0.6 }),
      carbon: new THREE.MeshStandardMaterial({ color: '#16171c', roughness: 0.38, metalness: 0.5 }),
      glow: new THREE.MeshBasicMaterial({ color: glowC, toneMapped: false }),
      tail: new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2a5a').multiplyScalar(2.4), toneMapped: false }),
      num, numMat: new THREE.MeshStandardMaterial({ map: num, transparent: true, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2 }),
      under: new THREE.MeshBasicMaterial({ map: glowTex(), color: ring ?? cfg.colorPrimary, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    };
  }, [cfg, ring]);
  useDisposeLater(() => { const m = mats; [m.paint, m.accent, m.carbon, m.glow, m.tail, m.numMat, m.under].forEach((x) => x.dispose()); m.num.dispose(); }, [mats]);
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const under = useRef<THREE.Mesh>(null);
  const st = useMemo(() => ({ lean: 0, pitch: 0, sparkAcc: 0, fireAcc: 0, smokeAcc: 0, v: new THREE.Vector3(), c: new THREE.Color(), q: new THREE.Quaternion(), e: new THREE.Euler(0, 0, 0, 'YZX') }), []);
  const colSpark = useMemo(() => [new THREE.Color('#7ff3ff'), new THREE.Color('#ffb02d'), new THREE.Color('#ff3bd4')], []);
  const fireC = useMemo(() => new THREE.Color('#7fd8ff'), []), fireHot = useMemo(() => new THREE.Color(cfg.colorPrimary).lerp(new THREE.Color('#ffffff'), 0.5), [cfg.colorPrimary]);
  const smokeC = useMemo(() => new THREE.Color(look.id === 'canyon' ? '#d8a070' : '#b8b4c8'), [look]);

  useFrame((state, rdt) => {
    const g = root.current, b = body.current;
    if (!g || !b || !world.ok) return;
    const P = world.poses[slot];
    const dt = Math.min(rdt, 0.05), sdt = dt * world.rate;
    g.position.set(P.x, P.y + 0.02, P.z);
    st.e.set(P.roll, -P.yaw, P.pitch, 'YZX');
    g.quaternion.setFromEuler(st.e);
    // body: lean against the steering, squat on boost, shake on kicks
    const boosting = (P.flags & TurboFlag.Boosting) !== 0, drifting = (P.flags & TurboFlag.Drifting) !== 0, spun = (P.flags & TurboFlag.Spun) !== 0;
    st.lean += (-P.steer * Math.min(1, P.speed / 30) * 0.07 - st.lean) * Math.min(1, dt * 6);
    st.pitch += ((boosting ? 0.035 : 0) - st.pitch) * Math.min(1, dt * 5);
    const k = world.kick[slot];
    world.kick[slot] = Math.max(0, k - sdt * 3);
    b.rotation.set(st.lean + Math.sin(state.clock.elapsedTime * 31 + slot) * k * 0.08, 0, st.pitch + Math.cos(state.clock.elapsedTime * 27 + slot) * k * 0.05);
    b.position.y = Math.abs(Math.sin(state.clock.elapsedTime * 19 + slot)) * Math.min(0.02, P.speed * 0.0006);
    mats.glow.color.setScalar(1).set(cfg.colorPrimary).lerp(st.c.set('#ffffff'), 0.25).multiplyScalar(boosting ? 4 : 2.6);
    if (under.current) {
      under.current.visible = true;
      mats.under.opacity = (selected ? 0.95 : 0.5) + (boosting ? 0.3 : 0);
    }
    if (sdt <= 0) return;
    const ch = Math.cos(P.yaw), sh = Math.sin(P.yaw);
    // drift sparks from the rear wheels, colour climbs with drift time (cyan, amber, magenta)
    if (drifting && P.speed > 12) {
      world.driftT[slot] += sdt;
      const tier = world.driftT[slot] > 2.2 ? 2 : world.driftT[slot] > 1.0 ? 1 : 0;
      st.sparkAcc += sdt * (24 + tier * 14);
      while (st.sparkAcc > 1) {
        st.sparkAcc -= 1;
        for (const w of [model.wheels[2], model.wheels[3]]) {
          const wx = P.x + ch * w.x - sh * w.z, wz = P.z + sh * w.x + ch * w.z;
          fx.sparks.current?.emit({ n: 1, x: wx, y: P.y + 0.08, z: wz, vx: -ch * P.speed * 0.25, vy: 1.5, vz: -sh * P.speed * 0.25, spread: 3.2, up: 1.5, life: 0.35, size: 0.05, gravity: 9, drag: 1.2, color: colSpark[tier], colorVar: 0.15 });
        }
      }
      st.smokeAcc += sdt * 6;
      if (st.smokeAcc > 1) { st.smokeAcc = 0; fx.smoke.current?.emit({ n: 1, x: P.x - ch * 1.0, y: P.y + 0.25, z: P.z - sh * 1.0, jitter: 0.5, spread: 0.7, up: 0.5, life: 1.3, size: 0.6, size1: 2.6, drag: 1.4, gravity: -0.3, color: smokeC, alpha: 0.18 }); }
    } else world.driftT[slot] = Math.max(0, world.driftT[slot] - sdt * 3);
    if (spun && P.speed > 3) {
      st.smokeAcc += sdt * 16;
      if (st.smokeAcc > 1) { st.smokeAcc = 0; fx.smoke.current?.emit({ n: 2, x: P.x, y: P.y + 0.3, z: P.z, jitter: 0.8, spread: 1.2, up: 0.8, life: 1.6, size: 0.8, size1: 3.2, drag: 1.2, gravity: -0.3, color: smokeC, alpha: 0.3 }); }
    }
    // boost flames
    if (boosting) {
      st.fireAcc += sdt * 60;
      while (st.fireAcc > 1) {
        st.fireAcc -= 1;
        for (const e of model.exhaust) {
          const ex = P.x + ch * e.x - sh * e.z, ez = P.z + sh * e.x + ch * e.z;
          fx.fire.current?.emit({ n: 1, x: ex, y: P.y + e.y, z: ez, vx: -ch * 7 + ch * P.speed * 0.85, vy: 0.1, vz: -sh * 7 + sh * P.speed * 0.85, spread: 0.6, life: 0.16, size: 0.32, size1: 0.06, color: Math.random() < 0.5 ? fireC : fireHot });
        }
      }
    }
  });
  const decal = useMemo(() => new THREE.PlaneGeometry(0.42, 0.42), []);
  useDisposeLater(() => decal.dispose(), [decal]);
  return (
    <group ref={root} onClick={(e) => { e.stopPropagation(); onSelect?.(slot); }}>
      <group ref={body}>
        <mesh geometry={model.paint} material={mats.paint} castShadow={shadows} />
        <mesh geometry={model.accent} material={mats.accent} castShadow={shadows} />
        <mesh geometry={model.carbon} material={mats.carbon} castShadow={shadows} />
        <mesh geometry={model.glow} material={mats.glow} />
        <mesh geometry={model.tail} material={mats.tail} />
        <mesh geometry={decal} material={mats.numMat} position={[model.nose.x, model.nose.y + 0.045, 0]} rotation={[-Math.PI / 2, 0, -Math.PI / 2 + 0]} rotation-order="YXZ" />
      </group>
      <mesh ref={under} material={mats.under} rotation-x={-Math.PI / 2} position-y={0.04} scale={[model.len * 1.5, model.wid * 2.1, 1]}>
        <planeGeometry args={[1, 1]} />
      </mesh>
    </group>
  );
}

/** All wheels as two instanced meshes (tyres + glowing rims). */
function Wheels({ cfgs, world }: { cfgs: KartConfig[]; world: World }) {
  const { tyre, rim } = useMemo(() => wheelGeometries(), []);
  const mats = useMemo(() => [new THREE.MeshStandardMaterial({ color: '#121216', roughness: 0.9 }), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false })], []);
  useDisposeLater(() => { mats.forEach((m) => m.dispose()); tyre.dispose(); rim.dispose(); }, [mats, tyre, rim]);
  const n = cfgs.length * 4;
  const tRef = useRef<THREE.InstancedMesh>(null), rRef = useRef<THREE.InstancedMesh>(null);
  const models = useMemo(() => cfgs.map((c) => kartModel(c.chassis)), [cfgs]);
  const st = useMemo(() => ({ spin: new Float32Array(n), steer: new Float32Array(cfgs.length), m: new THREE.Matrix4(), car: new THREE.Matrix4(), l: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(0, 0, 0, 'YZX'), e2: new THREE.Euler(0, 0, 0, 'YXZ'), p: new THREE.Vector3(), s: new THREE.Vector3(), one: new THREE.Vector3(1, 1, 1), c: new THREE.Color() }), [n, cfgs.length]);
  useLayoutEffect(() => {
    const r = rRef.current; if (!r) return;
    cfgs.forEach((c, i) => { st.c.set(c.colorPrimary).multiplyScalar(2); for (let k = 0; k < 4; k++) r.setColorAt(i * 4 + k, st.c); });
    if (r.instanceColor) r.instanceColor.needsUpdate = true;
  }, [cfgs, st]);
  useFrame((_, rdt) => {
    const tm = tRef.current, rm = rRef.current;
    if (!tm || !rm || !world.ok) return;
    const sdt = Math.min(rdt, 0.05) * world.rate;
    for (let c = 0; c < cfgs.length; c++) {
      const P = world.poses[c], md = models[c];
      st.e.set(P.roll, -P.yaw, P.pitch, 'YZX');
      st.q.setFromEuler(st.e);
      st.car.compose(st.p.set(P.x, P.y + 0.02, P.z), st.q, st.one);
      st.steer[c] += (P.steer * 0.45 - st.steer[c]) * Math.min(1, sdt * 10);
      for (let k = 0; k < 4; k++) {
        const i = c * 4 + k, w = md.wheels[k];
        st.spin[i] += (P.speed / w.r) * sdt;
        st.e2.set(0, k < 2 ? -st.steer[c] : 0, -st.spin[i], 'YXZ');
        st.q.setFromEuler(st.e2);
        st.l.compose(st.p.set(w.x, w.r, w.z), st.q, st.s.set(w.r, w.r, w.w));
        st.m.multiplyMatrices(st.car, st.l);
        tm.setMatrixAt(i, st.m); rm.setMatrixAt(i, st.m);
      }
    }
    tm.instanceMatrix.needsUpdate = true; rm.instanceMatrix.needsUpdate = true;
  });
  return (
    <>
      <instancedMesh ref={tRef} args={[tyre, mats[0], n]} castShadow frustumCulled={false} />
      <instancedMesh ref={rRef} args={[rim, mats[1], n]} frustumCulled={false} />
    </>
  );
}

/* ---------------------------------------------------------------- light trails (one strip per kart) */
const TRAIL = 30;
function Trails({ cfgs, world }: { cfgs: KartConfig[]; world: World }) {
  const n = cfgs.length;
  const st = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(n * TRAIL * 2 * 3), col = new Float32Array(n * TRAIL * 2 * 4);
    const idx: number[] = [];
    for (let k = 0; k < n; k++) for (let i = 0; i < TRAIL - 1; i++) { const a = (k * TRAIL + i) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(idx);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const heads = Array.from({ length: n }, () => ({ x: 0, y: 0, z: 0, init: false }));
    const cols = cfgs.map((c) => new THREE.Color(c.colorPrimary));
    const pts = new Float32Array(n * TRAIL * 4); // x y z yaw per point
    const alive = new Float32Array(n * TRAIL);
    return { g, m, pos, col, heads, cols, pts, alive };
  }, [n, cfgs]);
  useDisposeLater(() => { st.g.dispose(); st.m.dispose(); }, [st]);
  useFrame(() => {
    if (!world.ok) return;
    for (let k = 0; k < n; k++) {
      const P = world.poses[k];
      const ch = Math.cos(P.yaw), sh = Math.sin(P.yaw);
      const rx = P.x - ch * 1.25, rz = P.z - sh * 1.25, ry = P.y + 0.4;
      const h = st.heads[k];
      const base = k * TRAIL;
      const moved = Math.hypot(rx - h.x, rz - h.z);
      if (!h.init || moved > 18) { for (let i = 0; i < TRAIL; i++) { st.pts.set([rx, ry, rz, P.yaw], (base + i) * 4); st.alive[base + i] = 0; } h.init = true; h.x = rx; h.z = rz; }
      else if (moved > 0.9) {
        st.pts.copyWithin((base + 1) * 4, base * 4, (base + TRAIL - 1) * 4);
        st.alive.copyWithin(base + 1, base, base + TRAIL - 1);
        h.x = rx; h.z = rz;
      }
      st.pts.set([rx, ry, rz, P.yaw], base * 4);
      const intensity = Math.max(0, Math.min(1, (P.speed - 18) / 18)) * ((P.flags & TurboFlag.Boosting) ? 1.6 : 0.55) * ((P.flags & TurboFlag.Finished) ? 0.3 : 1);
      st.alive[base] = intensity;
      const c = st.cols[k];
      for (let i = 0; i < TRAIL; i++) {
        const p = (base + i) * 4;
        const x = st.pts[p], y = st.pts[p + 1], z = st.pts[p + 2], yw = st.pts[p + 3];
        const w = 0.22 * (1 - i / TRAIL);
        const nx = -Math.sin(yw) * w, nz = Math.cos(yw) * w;
        const v = (base + i) * 2;
        st.pos.set([x + nx, y, z + nz, x - nx, y, z - nz], v * 3);
        const a = st.alive[base + i] * (1 - i / TRAIL) ** 1.5;
        st.col.set([c.r * 1.8, c.g * 1.8, c.b * 1.8, a, c.r * 1.8, c.g * 1.8, c.b * 1.8, a], v * 4);
      }
    }
    (st.g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (st.g.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  });
  return <mesh geometry={st.g} material={st.m} frustumCulled={false} renderOrder={7} />;
}

/* ---------------------------------------------------------------- ion mines */
function Mines({ world, look }: { world: World; look: VenueLook }) {
  const disc = useRef<THREE.InstancedMesh>(null), beam = useRef<THREE.InstancedMesh>(null);
  const res = useMemo(() => {
    const dg = new THREE.CylinderGeometry(0.55, 0.62, 0.14, 6);
    const bg = new THREE.CylinderGeometry(0.18, 0.5, 3.2, 12, 1, true).translate(0, 1.6, 0);
    const dm = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff3bd4').multiplyScalar(2.6), toneMapped: false });
    const bm = new THREE.MeshBasicMaterial({ color: new THREE.Color(look.id === 'canyon' ? '#ff6a2d' : '#ff3bd4'), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    return { dg, bg, dm, bm, m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(), zero: new THREE.Matrix4().makeScale(0, 0, 0) };
  }, [look]);
  useDisposeLater(() => { res.dg.dispose(); res.bg.dispose(); res.dm.dispose(); res.bm.dispose(); }, [res]);
  useFrame((state) => {
    const d = disc.current, b = beam.current;
    if (!d || !b) return;
    const now = state.clock.elapsedTime;
    for (let i = 0; i < MAX_MINES; i++) {
      const mn = world.mines[i];
      if (!mn) { d.setMatrixAt(i, res.zero); b.setMatrixAt(i, res.zero); continue; }
      const pulse = 1 + Math.sin(now * 8 + mn.id) * 0.12;
      res.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, now * 2 + mn.id);
      res.m.compose(res.p.set(mn.x, mn.y + 0.12, mn.z), res.q, res.s.set(pulse, 1, pulse));
      d.setMatrixAt(i, res.m);
      res.m.compose(res.p.set(mn.x, mn.y + 0.1, mn.z), res.q, res.s.set(pulse, 0.8 + Math.sin(now * 5 + mn.id) * 0.2, pulse));
      b.setMatrixAt(i, res.m);
    }
    d.instanceMatrix.needsUpdate = true; b.instanceMatrix.needsUpdate = true;
  });
  return (
    <>
      <instancedMesh ref={disc} args={[res.dg, res.dm, MAX_MINES]} frustumCulled={false} />
      <instancedMesh ref={beam} args={[res.bg, res.bm, MAX_MINES]} frustumCulled={false} renderOrder={6} />
    </>
  );
}

/* ---------------------------------------------------------------- driver: clock, poses, events, crowd */
function Driver({ source, world, geo, fx, onEvent, silent, bus, teams, reduced }: {
  source: GameSource; world: World; geo: TrackGeo; fx: Fx & { streaks: React.RefObject<ParticlesHandle> }; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>;
  silent: boolean; bus: CrowdBus; teams: number[]; reduced: boolean;
}) {
  const col = useMemo(() => ({ spark: new THREE.Color('#ffd8a8'), hot: new THREE.Color('#ffffff'), mine: new THREE.Color('#ff3bd4'), smoke: new THREE.Color('#3a3440') }), []);
  const st = useMemo(() => ({ evLen: -1, lastT: 0, tension: 0 }), []);
  const flash = useRef<THREE.PointLight>(null);
  const flashE = useRef(0);
  useFrame((_, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    world.ok = source.sample(world.frame) && world.frame.length >= world.n * S;
    world.t = source.t;
    world.rate = source.rate;
    if (world.ok) for (let i = 0; i < world.n; i++) kartPose(geo.track, world.frame, i, world.poses[i]);
    // mines + lights reconstructed from the event history (seek safe)
    const past = source.eventsUntilNow();
    if (past.length !== st.evLen || world.t < st.lastT - 0.5) {
      st.evLen = past.length;
      const live = new Map<number, { id: number; x: number; y: number; z: number; born: number }>();
      let lights = 0, winner = -1, finishAt = -1;
      const p = { x: 0, y: 0, z: 0, h: 0, bank: 0 };
      for (const e of past) {
        if (e.type === 'hazard_drop') { turboTrackPose(geo.track, Number(e.dist), Number(e.d), p); live.set(Number(e.id), { id: Number(e.id), x: p.x, y: p.y, z: p.z, born: e.t }); }
        else if (e.type === 'hazard_hit' || e.type === 'hazard_expire') live.delete(Number(e.id));
        else if (e.type === 'lights') lights = Number(e.n);
        else if (e.type === 'finish' && Number(e.place) === 1) { winner = Number(e.a); finishAt = e.t; }
      }
      world.mines = [...live.values()].slice(-MAX_MINES);
      world.lights = lights; world.winner = winner; world.finishAt = finishAt;
    }
    st.lastT = world.t;
    for (const e of source.drainEvents()) {
      onEvent.current?.(e);
      const x = Number(e.x ?? 0), z = Number(e.z ?? 0);
      const a = Number(e.a);
      const y = world.ok && world.poses[a] ? world.poses[a].y : 0;
      if (e.type === 'bump') {
        const I = Math.min(1, Number(e.intensity));
        fx.sparks.current?.emit({ n: Math.round(14 + 60 * I), x, y: y + 0.5, z, spread: 4 + 8 * I, up: 2 + 2 * I, life: 0.45, size: 0.05, gravity: 9, drag: 1, color: I > 0.5 ? col.hot : col.spark, colorVar: 0.2 });
        world.kick[a] = Math.min(1.5, world.kick[a] + I); world.kick[Number(e.b)] = Math.min(1.5, world.kick[Number(e.b)] + I);
        world.shake = Math.max(world.shake, I * 0.5);
        if (I > 0.45) bus.cue('gasp', 0.4 + I * 0.5, teams[Number(e.b)]);
        if (!silent) battleAudio.impact(0.15 + I * 0.5, Math.max(0.4, source.rate));
      } else if (e.type === 'spin') {
        fx.smoke.current?.emit({ n: 10, x, y: y + 0.4, z, jitter: 1, spread: 2, up: 1, life: 2, size: 1, size1: 4, drag: 1.2, gravity: -0.3, color: col.smoke, alpha: 0.35 });
        bus.cue('gasp', 0.7, teams[a]);
      } else if (e.type === 'hazard_hit') {
        fx.sparks.current?.emit({ n: 120, x, y: y + 0.4, z, spread: 10, up: 6, life: 0.8, size: 0.06, gravity: 9, drag: 0.8, color: col.mine, colorVar: 0.3 });
        fx.fire.current?.emit({ n: 26, x, y: y + 0.6, z, jitter: 0.6, spread: 4, up: 3, life: 0.5, size: 1.6, size1: 0.2, drag: 2.5, color: col.mine });
        world.hit = { t: e.t, x, z, a };
        world.shake = Math.max(world.shake, 0.8);
        if (flash.current) { flash.current.position.set(x, y + 2, z); flashE.current = 1.5; }
        if (!reduced) source.slowmo(0.4, 0.6);
        bus.cue('gasp', 0.95, teams[a]);
        if (!silent) battleAudio.impact(0.8, Math.max(0.4, source.rate));
      } else if (e.type === 'overtake') {
        world.overtake = { t: e.t, a, b: Number(e.b) };
        bus.cue('cheer', Number(e.pos) === 1 ? 0.95 : 0.55, teams[a]);
      } else if (e.type === 'lead_change' && e.lastLap) {
        bus.cue('cheer', 1, teams[a]);
      } else if (e.type === 'go') {
        bus.cue('cheer', 0.9);
      } else if (e.type === 'photo_finish') {
        if (!reduced) source.slowmo(0.3, 1.2);
        bus.cue('gasp', 1);
      } else if (e.type === 'finish') {
        if (Number(e.place) === 1) { bus.cue('victory', 1, teams[a]); if (!reduced) source.slowmo(0.35, 0.9); }
        else bus.cue('applause', 0.5, teams[a]);
      }
    }
    // tension: rises through the final lap and with close battles at the front
    let tension = 0;
    if (world.ok && world.n > 1) {
      let lead = -1, second = -1;
      for (let i = 0; i < world.n; i++) { const p = world.frame[i * S + F.Pos]; if (p === 1) lead = i; else if (p === 2) second = i; }
      const lap = lead >= 0 ? world.frame[lead * S + F.Dist] / geo.track.length : 0;
      const finalLap = lap >= geo.track.laps - 1 && world.winner < 0;
      const gap = second >= 0 ? world.frame[second * S + F.Gap] : 9;
      tension = (finalLap ? 0.6 : 0.15) + Math.max(0, 0.4 - gap * 0.2);
      if (world.winner >= 0) tension = 0.2;
    }
    st.tension += (tension - st.tension) * Math.min(1, rdt * 2);
    bus.setTension(st.tension);
    flashE.current = Math.max(0, flashE.current - Math.min(rdt, 0.05) * 3);
    if (flash.current) flash.current.intensity = flashE.current * flashE.current * 900;
  });
  return <pointLight ref={flash} color="#ff3bd4" intensity={0} distance={30} decay={2} />;
}

/* ---------------------------------------------------------------- director & cameras */
function Director({ mode, follow, world, geo, fx, reduced, sun }: {
  mode: string; follow: number | null; world: World; geo: TrackGeo; fx: { streaks: React.RefObject<ParticlesHandle> }; reduced: boolean; sun: React.RefObject<THREE.DirectionalLight>;
}) {
  const { camera, size } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const s = useMemo(() => ({
    pos: new THREE.Vector3(0, 60, 80), tgt: new THREE.Vector3(), wp: new THREE.Vector3(), wt: new THREE.Vector3(), fov: 50,
    first: true, cut: false, shot: 'chase', shotAt: -99, focus: 0, focusAt: -99, post: -1, yaw: new Float32Array(16), yawSet: new Uint8Array(16), streakAcc: 0,
    lastOvertake: -1, lastHit: -1, lastMode: '', white: new THREE.Color('#e8f6ff'),
  }), []);
  useFrame((state, rdt) => {
    const dt = Math.min(rdt, 0.05);
    const now = state.clock.elapsedTime;
    world.shake = Math.max(0, world.shake - dt * 1.5);
    if (!world.ok) return;
    const f = world.frame, n = world.n, tr = geo.track;
    const portrait = size.width / size.height < 1;
    // leader & battle focus
    let leader = 0;
    for (let i = 0; i < n; i++) if (f[i * S + F.Pos] === 1) leader = i;
    if (now - s.focusAt > 4) {
      s.focusAt = now;
      let best = leader, bestGap = 99;
      for (let i = 0; i < n; i++) {
        const p = f[i * S + F.Pos];
        if (p === 1 || p > Math.ceil(n / 2) + 1 || (f[i * S + F.Flags] & TurboFlag.Finished)) continue;
        const ahead = Array.from({ length: n }, (_, j) => j).find((j) => f[j * S + F.Pos] === p - 1);
        if (ahead === undefined) continue;
        const gap = f[ahead * S + F.Dist] - f[i * S + F.Dist];
        if (gap < 14 && gap < bestGap) { bestGap = gap; best = i; }
      }
      s.focus = best;
    }
    const target = follow ?? (mode === 'auto' ? s.focus : leader);
    let m = mode;
    if (m !== s.lastMode) { s.cut = true; s.lastMode = m; }
    if (m === 'free') return;
    const t = world.t;
    if (m === 'auto') {
      const raceEnd = world.finishAt >= 0 && t - world.finishAt < 6 && t >= world.finishAt;
      const leadDist = f[leader * S + F.Dist], total = tr.length * tr.laps;
      if (t < TURBO_START_T + 1.2) m = 'grid';
      else if (raceEnd || (world.winner < 0 && total - leadDist < 140 && total - leadDist > -2)) m = 'finish';
      else {
        if (world.overtake && world.overtake.t !== s.lastOvertake && t - world.overtake.t < 0.3 && t >= world.overtake.t) { s.lastOvertake = world.overtake.t; s.shot = 'broadcast'; s.shotAt = now; s.focus = world.overtake.a; s.cut = true; }
        if (world.hit && world.hit.t !== s.lastHit && t - world.hit.t < 0.3 && t >= world.hit.t) { s.lastHit = world.hit.t; s.shot = 'heli'; s.shotAt = now; s.focus = world.hit.a; s.cut = true; }
        if (now - s.shotAt > 7.5) {
          const order = ['chase', 'broadcast', 'heli', 'broadcast', 'onboard', 'chase', 'broadcast'];
          s.shot = order[(order.indexOf(s.shot) + 1) % order.length] ?? 'chase';
          s.shotAt = now; s.cut = true;
        }
        m = s.shot;
      }
    }
    const P = world.poses[target] ?? world.poses[0];
    if (!s.yawSet[target]) { s.yaw[target] = P.yaw; s.yawSet[target] = 1; }
    let dy = P.h - s.yaw[target]; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    s.yaw[target] += dy * Math.min(1, dt * 3);
    const yw = s.yaw[target], ch = Math.cos(yw), sh = Math.sin(yw);
    let lambda = 4;
    switch (m) {
      case 'grid': {
        const p = { x: 0, y: 0, z: 0, h: 0, bank: 0 };
        turboTrackPose(tr, 14, -HW * 0.3, p);
        const back = { x: 0, y: 0, z: 0, h: 0, bank: 0 };
        turboTrackPose(tr, -14, 0, back);
        const u = Math.min(1, t / TURBO_START_T);
        s.wp.set(p.x, p.y + 3.2 - u * 1.4, p.z); s.wt.set(back.x, back.y + 0.6, back.z); s.fov = 48; lambda = 2.5;
        break;
      }
      case 'finish': {
        const p = { x: 0, y: 0, z: 0, h: 0, bank: 0 };
        turboTrackPose(tr, 4, HW + 7, p);
        s.wp.set(p.x, p.y + 2.6, p.z); s.wt.set(P.x, P.y + 0.6, P.z);
        const d = Math.hypot(P.x - p.x, P.z - p.z);
        s.fov = THREE.MathUtils.clamp((Math.atan(9 / Math.max(1, d)) * 360) / Math.PI, 14, 60); lambda = 6;
        break;
      }
      case 'onboard': {
        const yo = P.yaw, co = Math.cos(yo), so = Math.sin(yo);
        s.wp.set(P.x + co * 0.1, P.y + 1.12, P.z + so * 0.1);
        s.wt.set(P.x + co * 24, P.y + 0.45, P.z + so * 24);
        s.fov = 76; lambda = 40;
        break;
      }
      case 'heli': case 'overhead': {
        const hgt = m === 'overhead' ? 95 : 34;
        const back = m === 'overhead' ? 30 : 26;
        s.wp.set(P.x - ch * back + (m === 'overhead' ? 0 : sh * 12), P.y + hgt, P.z - sh * back - (m === 'overhead' ? 0 : ch * 12));
        s.wt.set(P.x + ch * 8, P.y, P.z + sh * 8); s.fov = m === 'overhead' ? 46 : 40; lambda = 2.2;
        break;
      }
      case 'broadcast': {
        // nearest camera post ahead of (or just past) the kart
        let best = s.post, bd = Infinity;
        for (let i = 0; i < geo.posts.length; i++) { const q = geo.posts[i]; const d = Math.hypot(q.x - P.x, q.z - P.z); if (d < bd) { bd = d; best = i; } }
        const cur = geo.posts[s.post];
        if (s.post < 0 || !cur || Math.hypot(cur.x - P.x, cur.z - P.z) > 75 || (best !== s.post && bd < Math.hypot(cur.x - P.x, cur.z - P.z) * 0.6)) { if (best !== s.post) s.cut = true; s.post = best; }
        const q = geo.posts[s.post];
        s.wp.set(q.x, q.y, q.z); s.wt.set(P.x + ch * 3, P.y + 0.6, P.z + sh * 3);
        const d = Math.hypot(P.x - q.x, P.z - q.z);
        s.fov = THREE.MathUtils.clamp((Math.atan(7.5 / Math.max(1, d)) * 360) / Math.PI, 9, 55); lambda = 12;
        break;
      }
      default: { // chase
        const dist = portrait ? 8.5 : 6.6;
        s.wp.set(P.x - ch * dist, P.y + 2.35, P.z - sh * dist);
        s.wt.set(P.x + ch * 5, P.y + 0.8, P.z + sh * 5);
        s.fov = 58; lambda = 9;
      }
    }
    if (portrait && m !== 'onboard') s.fov = Math.min(80, s.fov * 1.25);
    const boosting = (P.flags & TurboFlag.Boosting) !== 0;
    if (m === 'chase' || m === 'onboard') s.fov += Math.min(10, Math.max(0, P.speed - 25) * 0.5) + (boosting && !reduced ? 8 : 0);
    if (s.first || s.cut) { s.pos.copy(s.wp); s.tgt.copy(s.wt); s.first = false; s.cut = false; }
    s.pos.x = THREE.MathUtils.damp(s.pos.x, s.wp.x, lambda, dt); s.pos.y = THREE.MathUtils.damp(s.pos.y, s.wp.y, lambda, dt); s.pos.z = THREE.MathUtils.damp(s.pos.z, s.wp.z, lambda, dt);
    s.tgt.x = THREE.MathUtils.damp(s.tgt.x, s.wt.x, lambda * 1.4, dt); s.tgt.y = THREE.MathUtils.damp(s.tgt.y, s.wt.y, lambda * 1.4, dt); s.tgt.z = THREE.MathUtils.damp(s.tgt.z, s.wt.z, lambda * 1.4, dt);
    const kk = reduced ? 0 : world.shake * world.shake * 0.25 + (m === 'onboard' ? Math.min(0.02, P.speed * 0.0005) : 0);
    cam.position.set(s.pos.x + Math.sin(now * 41) * kk, s.pos.y + Math.sin(now * 53) * kk, s.pos.z + Math.cos(now * 37) * kk);
    cam.lookAt(s.tgt);
    if (m === 'onboard') cam.rotateZ(-P.roll * 0.8 - P.steer * 0.04);
    const nf = THREE.MathUtils.damp(cam.fov, s.fov, s.fov > cam.fov ? 5 : 2.5, dt);
    if (Math.abs(nf - cam.fov) > 0.01) { cam.fov = nf; cam.updateProjectionMatrix(); }
    // speed lines in the close cameras
    if (!reduced && (m === 'chase' || m === 'onboard') && P.speed > 28) {
      s.streakAcc += dt * (P.speed - 26) * (boosting ? 5 : 2);
      while (s.streakAcc > 1) {
        s.streakAcc -= 1;
        const a = Math.random() * Math.PI * 2, r = 3 + Math.random() * 5;
        const fx2 = P.x + ch * 26, fz2 = P.z + sh * 26;
        fx.streaks.current?.emit({ n: 1, x: fx2 - sh * Math.cos(a) * r, y: P.y + 1.2 + Math.sin(a) * r * 0.6, z: fz2 + ch * Math.cos(a) * r, vx: -ch * 70, vy: 0, vz: -sh * 70, spread: 0, life: 0.45, size: 0.035, drag: 0, color: s.white, alpha: 0.6 });
      }
    }
    // the sun follows the action so shadows stay crisp on a big circuit
    const l = sun.current;
    if (l) { l.target.position.set(P.x, P.y, P.z); l.position.set(P.x + 40, P.y + 90, P.z + 30); l.target.updateMatrixWorld(); }
  });
  return null;
}

/** keeps the particle pools on the playback clock (slow motion, pause) */
function Tick({ world, timeScale }: { world: World; timeScale: { current: number } }) {
  useFrame(() => { timeScale.current = world.rate; });
  return null;
}

/* ---------------------------------------------------------------- stage */
export function TurboStage(props: GameStageProps) {
  const { className, active = true, source } = props;
  return (
    <Stage className={className} style={{ background: '#05030c' }} active={active} eager keepMounted
      prepare={async () => { const look = venueLook(source.venue); trackGeo(source.venue, look); source.participants.forEach((p, i) => kartModel(kartConfigOf(p, i).chassis)); }}
      poster={<GamePoster src="/brand/games/turbodrift.jpg" label="Building the circuit…" />}>
      {(stage) => <TurboCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function TurboCanvas({ source, camera, follow, onEvent, onSelect, muted = false, lite = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const shadows = !lite && !initialLow;
  const look = venueLook(source.venue);
  const geo = useMemo(() => trackGeo(source.venue, look), [source.venue, look]);
  const cfgs = useMemo(() => source.participants.map((p, i) => kartConfigOf(p, i)), [source]);
  const n = cfgs.length;
  const teams = useMemo(() => source.participants.map((p) => p.team), [source]);
  const teamMode = new Set(teams).size < n;
  const world = useMemo<World>(() => ({
    frame: [], ok: false, t: 0, rate: 1, n, poses: Array.from({ length: n }, () => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, flags: 0, boost: 0, steer: 0, h: 0 })),
    kick: new Float32Array(n), shake: 0, lights: 0, finishAt: -1, winner: -1, mines: [], hit: null, overtake: null, driftT: new Float32Array(n),
  }), [n]);
  const fx = { sparks: useRef<ParticlesHandle>(null), fire: useRef<ParticlesHandle>(null), smoke: useRef<ParticlesHandle>(null), streaks: useRef<ParticlesHandle>(null) };
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const bus = useMemo(() => createCrowdBus(), []);
  const sun = useRef<THREE.DirectionalLight>(null);
  useEffect(() => { battleAudio.muted = muted; }, [muted]);
  useEffect(() => {
    const unlock = () => battleAudio.unlock();
    window.addEventListener('pointerdown', unlock); window.addEventListener('keydown', unlock);
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, []);
  const puff = useMemo(() => staticTex('/textures/games/puff.png'), []);
  const dot = useMemo(() => dotTex(), []);
  const b = geo.track.bounds;
  const center: [number, number, number] = [(b.minX + b.maxX) / 2, 0, (b.minZ + b.maxZ) / 2];
  const standBounds = useMemo(() => ({ w: geo.stands.length, d: 2 * (HW + 5.5) }), [geo]);
  const teamColors = useMemo(() => (teamMode ? [teamColor(0), teamColor(1)] : cfgs.slice(0, 4).map((c) => c.colorPrimary)), [cfgs, teamMode]);
  const seed = Number((source.extra as { seed?: number }).seed ?? 7);
  const formers = useMemo(() => look.env.map((c, i) => ({ form: 'rect' as const, intensity: look.night ? 3 : 2, color: c, position: [Math.cos(i * 2.1) * 30, 14 + i * 4, Math.sin(i * 2.1) * 30] as [number, number, number], rotation: [0, -i * 2.1 + Math.PI / 2, 0] as [number, number, number], scale: [40, 8, 1] as [number, number, number] })), [look]);

  return (
    <Canvas
      shadows={shadows}
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={(st) => { stage.onCreated(st); st.gl.toneMappingExposure = look.exposure; }}
      camera={{ position: [0, 60, 80], fov: 50, near: 0.25, far: 4000 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <DeferredEnv k={look.id}><FormerSet bg={look.bg} formers={formers} /></DeferredEnv>
      </Suspense>
      <color attach="background" args={[look.bg]} />
      <fog attach="fog" args={[look.fog.color, look.fog.near, look.fog.far]} />
      <hemisphereLight args={[look.hemi.sky, look.hemi.ground, look.hemi.intensity]} />
      <directionalLight ref={sun} intensity={look.sun.intensity} color={look.sun.color} castShadow={shadows}
        shadow-mapSize-width={lite ? 1024 : 2048} shadow-mapSize-height={lite ? 1024 : 2048} shadow-camera-left={-45} shadow-camera-right={45} shadow-camera-top={45} shadow-camera-bottom={-45}
        shadow-camera-near={10} shadow-camera-far={220} shadow-bias={-0.0004} shadow-normalBias={0.03} />
      <Tick world={world} timeScale={timeScale} />
      <Driver source={source} world={world} geo={geo} fx={fx} onEvent={onEventRef} silent={muted || lite} bus={bus} teams={teams} reduced={stage.reducedMotion} />
      <Scenery track={geo.track} look={look} low={initialLow || lite} />
      <Circuit geo={geo} look={look} shadows={shadows} />
      <StartLights geo={geo} world={world} />
      {/* STADIUM INTEGRATION POINT: shared audience + grandstands along the long sides of the circuit */}
      {/* STADIUM: shared grandstands + robot audience on both sides of the main straight (gates span the straight) */}
      <group position={[geo.stands.x, geo.stands.y, geo.stands.z]} rotation-y={-geo.stands.h}>
        <Stadium bus={bus} game="turbodrift" venue={look.stadium} seed={seed} layout="track" bounds={standBounds} teamColors={teamColors} muted={muted} lite={lite || initialLow} backdrop={false} />
      </group>
      {cfgs.map((c, i) => (
        <Kart key={i} slot={i} cfg={c} world={world} fx={fx} selected={follow === i} ring={teamMode ? teamColor(teams[i]) : null} shadows={shadows} onSelect={onSelect} look={look} />
      ))}
      <Wheels cfgs={cfgs} world={world} />
      <Trails cfgs={cfgs} world={world} />
      <Mines world={world} look={look} />
      <Particles ref={fx.smoke} max={lite ? 400 : 900} map={puff} timeScale={timeScale} renderOrder={8} />
      <Particles ref={fx.fire} max={lite ? 400 : 900} map={dot} additive hot={1} timeScale={timeScale} renderOrder={10} />
      <Particles ref={fx.sparks} max={lite ? 800 : 2000} map={dot} additive stretch={0.035} hot={1} timeScale={timeScale} renderOrder={11} />
      <Particles ref={fx.streaks} max={300} map={dot} additive stretch={0.012} timeScale={timeScale} renderOrder={12} />
      <Director mode={camera} follow={follow} world={world} geo={geo} fx={fx} reduced={stage.reducedMotion} sun={sun} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[center[0], 0, center[2]]} minDistance={10} maxDistance={700} maxPolarAngle={1.45} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: look.bloom, luminanceThreshold: 0.85, luminanceSmoothing: 0.2 }} vignette={{ offset: 0.3, darkness: 0.55 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true, screenToneMapping: THREE.ACESFilmicToneMapping } : { screen: true, offscreen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
    </Canvas>
  );
}

export default TurboStage;
