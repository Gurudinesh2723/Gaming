/** ProxPlay Smash 3D stage: armored derby cars with live deformation, debris, venue particles and broadcast cameras. */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { useDisposeLater } from '../common/dispose';
import {
  SMASH_FRAME_STRIDE as S, SmashField as F, SmashFlag, arenaRadiusAt, SMASH_ARENA_RADIUS,
  type CarConfig, type ChassisId, type GameEvent, type SmashObstacle,
} from '@vortrix/sim';
import { Stage, type StageApi } from '../../three/Stage';
import { ScreenToneMapping, SmoothDowngrade, Warmup } from '../../three/warmup';
import { BloomVignette } from '../../three/post';
import { useDeviceProfile } from '../../three/env';
import { glowTex } from '../../three/materials';
import { createCrowdBus, matchSeed, type CrowdBus } from '../common/stadium';
import { battleAudio } from '../../three/battle/audio';
import { teamColor } from '../../three/battle/constants';
import { DeferredEnv, FormerSet } from '../common/env';
import { Particles, dotTex, staticTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import type { GameSource } from '../common/source';
import { carModel, prebuildCars, shardGeometry, wheelGeometries, type CarModel } from './carModel';
import { makeCarMaterials, type CarMaterials } from './carMaterials';
import { Venue } from './Venue';
import { venueStyle, type VenueStyle } from './venues';

export { SMASH_CAMERAS } from '../cameras';

const ZONE_IDX: Record<string, number> = { front: 0, rear: 1, left: 2, right: 3 };

export function carConfigOf(p: { loadout: unknown }, i: number): CarConfig {
  const l = (p.loadout ?? {}) as Partial<CarConfig>;
  return { chassis: (l.chassis ?? 'brute') as ChassisId, colorPrimary: l.colorPrimary ?? teamColor(i), colorSecondary: l.colorSecondary ?? '#C8D0DC', livery: l.livery ?? 'stripes', plate: l.plate ?? `AX-${i + 1}` };
}

interface Impact { x: number; z: number; w: number; t: number; a: number; b: number }
interface World {
  frame: number[]; ok: boolean; t: number; rate: number; shake: number; excite: { current: number }; bus: CrowdBus; ended: boolean;
  impacts: Impact[]; lastBig: Impact | null; wreckAt: number; wreckSlot: number;
  kick: Float32Array; // per car: body jolt
  speed: Float32Array;
  carMatrix: THREE.Matrix4[];
}

/* ---------------------------------------------------------------- plate texture (tiny canvas) */
function plateTex(text: string, color: string) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e9e6dc'; g.fillRect(0, 0, 256, 64);
  g.fillStyle = color; g.fillRect(0, 0, 18, 64);
  g.strokeStyle = '#1a1a1a'; g.lineWidth = 4; g.strokeRect(2, 2, 252, 60);
  g.fillStyle = '#111'; g.font = '800 40px Bahnschrift, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text.toUpperCase().slice(0, 8), 137, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ---------------------------------------------------------------- one car */
interface FxRefs { spray: React.RefObject<ParticlesHandle>; smoke: React.RefObject<ParticlesHandle>; fire: React.RefObject<ParticlesHandle>; sparks: React.RefObject<ParticlesHandle>; skid: React.RefObject<SkidHandle> }

function Car({ slot, cfg, world, v, fx, selected, teamRing, shadows, onSelect }: {
  slot: number; cfg: CarConfig; world: World; v: VenueStyle; fx: FxRefs; selected: boolean; teamRing: string | null; shadows: boolean; onSelect?: (i: number) => void;
}) {
  const model: CarModel = useMemo(() => carModel(cfg.chassis), [cfg.chassis]);
  const mats: CarMaterials = useMemo(() => makeCarMaterials({
    primary: cfg.colorPrimary, secondary: cfg.colorSecondary, livery: cfg.livery, seed: slot * 3.17 + 1.3, half: model.half,
    dirt: new THREE.Color(v.dirt.color), dirtAmount: v.dirt.amount * 0.55, headColor: v.neon ? '#bfe8ff' : '#fff3dc',
  }), [cfg, slot, model, v]);
  const plate = useMemo(() => {
    const t = plateTex(cfg.plate, cfg.colorPrimary);
    return { t, m: new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, metalness: 0.2 }) };
  }, [cfg.plate, cfg.colorPrimary]);
  const ringMat = useMemo(() => new THREE.MeshBasicMaterial({ map: glowTex(), color: teamRing ?? cfg.colorPrimary, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), [teamRing, cfg.colorPrimary]);
  const shieldMat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uA: { value: 0 }, uC: { value: new THREE.Color('#6fd0ff') }, uT: { value: 0 } },
    vertexShader: 'varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); vP = position; gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform float uA; uniform vec3 uC; uniform float uT; varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ float f = pow(1.0 - abs(dot(vN, vV)), 2.5); float hex = step(0.92, fract((vP.x + vP.y * 0.5) * 4.0 + uT)) + step(0.92, fract((vP.z - vP.y * 0.5) * 4.0 - uT)); gl_FragColor = vec4(uC * uA * (f * 1.6 + hex * 0.25 * f), 1.0); }',
  }), []);
  useDisposeLater(() => { mats.paint.dispose(); mats.trim.dispose(); mats.glass.dispose(); mats.lights.dispose(); mats.tail.dispose(); plate.t.dispose(); plate.m.dispose(); ringMat.dispose(); shieldMat.dispose(); }, [mats, plate, ringMat, shieldMat]);

  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const ring = useRef<THREE.Mesh>(null);
  const shield = useRef<THREE.Mesh>(null);
  const st = useMemo(() => ({
    pitch: 0, roll: 0, pv: 0, rv: 0, lastVx: 0, lastVz: 0, init: false, dent: new THREE.Vector4(), char: 0, glow: 1,
    sprayAcc: 0, trailAcc: 0, smokeAcc: 0, fireAcc: 0, boostAcc: 0, skidPrev: [new THREE.Vector3(), new THREE.Vector3()], skidOn: [false, false],
    tmp: new THREE.Vector3(), tmp2: new THREE.Vector3(), q: new THREE.Quaternion(), c: new THREE.Color(), sink: 0, wreckSpin: 0,
  }), []);
  const sprayC = useMemo(() => new THREE.Color(v.spray.color), [v]);
  const smokeC = useMemo(() => new THREE.Color('#2a2a2c'), []);
  const lightSmokeC = useMemo(() => new THREE.Color('#9a9a9e'), []);
  const fireC = useMemo(() => new THREE.Color('#ff7a1a'), []);
  const boostC = useMemo(() => new THREE.Color(v.neon ? '#7ad8ff' : '#7aaaff'), [v]);
  const tailC = useMemo(() => new THREE.Color('#ff2a3a').multiplyScalar(2.2), []);
  const streakC = useMemo(() => new THREE.Color(v.spray.kind === 'mud' ? '#6a4a30' : v.spray.color), [v]);

  useFrame((state, rdt) => {
    const g = root.current, b = body.current;
    if (!g || !b || !world.ok) return;
    const f = world.frame, o = slot * S;
    const dt = Math.min(rdt, 0.05);
    const sdt = dt * world.rate;
    const x = f[o + F.X], z = f[o + F.Z], h = f[o + F.Heading], vx = f[o + F.VX], vz = f[o + F.VZ];
    const flags = f[o + F.Flags] | 0;
    const wrecked = (flags & SmashFlag.Wrecked) !== 0;
    const energy = f[o + F.Energy];
    g.position.set(x, 0, z);
    g.rotation.y = -h;
    // suspension: body pitch/roll from acceleration in car space + impact kicks (spring-damper)
    const ch = Math.cos(h), sh = Math.sin(h);
    let along = 0, lat = 0;
    if (st.init && sdt > 0) {
      const ax = (vx - st.lastVx) / sdt, az = (vz - st.lastVz) / sdt;
      along = Math.max(-25, Math.min(25, ax * ch + az * sh));
      lat = Math.max(-25, Math.min(25, -ax * sh + az * ch));
    }
    st.lastVx = vx; st.lastVz = vz; st.init = true;
    const speed = Math.hypot(vx, vz);
    world.speed[slot] = speed;
    const kick = world.kick[slot];
    world.kick[slot] = Math.max(0, kick - sdt * 3);
    if (sdt > 0) {
      const kp = 60, kd = 9;
      const tp = -along * 0.006 + Math.sin(state.clock.elapsedTime * 17 + slot) * kick * 0.05;
      const tr = lat * 0.007 + Math.cos(state.clock.elapsedTime * 13 + slot) * kick * 0.06;
      st.pv += (kp * (tp - st.pitch) - kd * st.pv) * sdt; st.pitch += st.pv * sdt;
      st.rv += (kp * (tr - st.roll) - kd * st.rv) * sdt; st.roll += st.rv * sdt;
    }
    // wrecked: settle on a broken corner, char, lights die
    st.char += ((wrecked ? 1 : 0) - st.char) * Math.min(1, sdt * 1.2);
    st.sink += ((wrecked ? 0.16 : 0) - st.sink) * Math.min(1, sdt * 3);
    st.glow += ((wrecked ? 0 : 1) - st.glow) * Math.min(1, sdt * 4);
    b.position.y = -st.sink + Math.abs(Math.sin(state.clock.elapsedTime * 23 + slot)) * Math.min(0.025, speed * 0.0012) * (wrecked ? 0 : 1);
    b.rotation.set(st.roll + (wrecked ? 0.07 : 0), 0, st.pitch + (wrecked ? -0.05 : 0));
    // dents: chase the server value quickly (visible crunch)
    st.dent.x += (f[o + F.DentFront] - st.dent.x) * Math.min(1, dt * 14);
    st.dent.y += (f[o + F.DentRear] - st.dent.y) * Math.min(1, dt * 14);
    st.dent.z += (f[o + F.DentLeft] - st.dent.z) * Math.min(1, dt * 14);
    st.dent.w += (f[o + F.DentRight] - st.dent.w) * Math.min(1, dt * 14);
    mats.uniforms.uDent.value.copy(st.dent);
    mats.uniforms.uChar.value = st.char;
    mats.uniforms.uGlow.value = st.glow * ((flags & SmashFlag.Boosting) ? 1.4 : 1);
    // shield (brace)
    const braced = (flags & SmashFlag.Braced) !== 0 && !wrecked;
    shieldMat.uniforms.uA.value += ((braced ? 0.28 : 0) - shieldMat.uniforms.uA.value) * Math.min(1, dt * 8);
    shieldMat.uniforms.uT.value = state.clock.elapsedTime * 0.6;
    if (shield.current) shield.current.visible = shieldMat.uniforms.uA.value > 0.01;
    if (ring.current) {
      ring.current.visible = (selected || !!teamRing) && !wrecked;
      ringMat.opacity = selected ? 0.8 + Math.sin(state.clock.elapsedTime * 5) * 0.15 : 0.32;
    }
    // world matrix for wheels
    g.updateMatrix();
    world.carMatrix[slot].copy(g.matrix);

    if (sdt <= 0) return;
    // ---------------- particles
    const fwdX = ch, fwdZ = sh, rgtX = -sh, rgtZ = ch;
    // wheel spray / dust from the rear wheels
    if (speed > 2.5 && !wrecked) {
      st.sprayAcc += sdt * speed * (v.spray.kind === 'dust' ? 0.9 : v.spray.kind === 'mud' ? 1.6 : 1.1);
      while (st.sprayAcc > 1) {
        st.sprayAcc -= 1;
        const side = Math.random() < 0.5 ? -1 : 1;
        const rx = x - fwdX * (model.half.x * 0.6) + rgtX * side * model.half.z * 0.85, rz = z - fwdZ * (model.half.x * 0.6) + rgtZ * side * model.half.z * 0.85;
        const back = Math.min(1, speed / 18);
        fx.spray.current?.emit({
          n: v.spray.kind === 'dust' ? 1 : 2, x: rx, y: 0.15, z: rz, jitter: 0.25,
          vx: -vx * 0.35 + rgtX * side * 1.5, vy: v.spray.kind === 'dust' ? 0.8 : 2.2 + back * 2, vz: -vz * 0.35 + rgtZ * side * 1.5, spread: 1.4, up: 1.2,
          life: v.spray.life, size: v.spray.size * (v.spray.kind === 'dust' ? 1 : 0.6), size1: v.spray.size * (v.spray.kind === 'dust' ? 3.2 : 0.9), gravity: v.spray.gravity, drag: v.spray.kind === 'dust' ? 1.6 : 0.6,
          color: sprayC, colorVar: 0.2, alpha: v.spray.alpha,
        });
      }
    }
    // skid marks + tyre smoke while skidding
    const skidding = (flags & SmashFlag.Skidding) !== 0 && speed > 2 && !wrecked;
    for (let k = 0; k < 2; k++) {
      const side = k === 0 ? -1 : 1;
      const wx = x - fwdX * model.half.x * 0.62 + rgtX * side * (model.half.z - 0.25), wz = z - fwdZ * model.half.x * 0.62 + rgtZ * side * (model.half.z - 0.25);
      const p = st.skidPrev[k];
      if (skidding) {
        if (st.skidOn[k] && Math.hypot(wx - p.x, wz - p.z) > 0.35) { fx.skid.current?.mark(p.x, p.z, wx, wz, model.wheelW * 0.9); p.set(wx, 0, wz); }
        else if (!st.skidOn[k]) { p.set(wx, 0, wz); st.skidOn[k] = true; }
      } else st.skidOn[k] = false;
    }
    if (skidding && (v.id === 'asphalt' || v.id === 'ice')) {
      st.smokeAcc += sdt * 14;
      if (st.smokeAcc > 1) { st.smokeAcc = 0; fx.smoke.current?.emit({ n: 1, x: x - fwdX * model.half.x * 0.6, y: 0.3, z: z - fwdZ * model.half.x * 0.6, jitter: 0.6, spread: 0.6, up: 0.6, life: 1.6, size: 0.6, size1: 2.4, drag: 1.2, gravity: -0.4, color: v.id === 'ice' ? sprayC : lightSmokeC, alpha: 0.28 }); }
    }
    // speed reads: tail-light streaks + flying clods/dust streaks behind fast cars
    if (speed > 11 && !wrecked) {
      st.trailAcc += sdt * (speed - 9) * 2.2;
      while (st.trailAcc > 1) {
        st.trailAcc -= 1;
        for (const side of [-1, 1]) {
          st.tmp.set(-model.half.x - 0.05, model.half.y * 0.55, side * model.half.z * 0.55).applyMatrix4(g.matrix);
          fx.sparks.current?.emit({ n: 1, x: st.tmp.x, y: st.tmp.y, z: st.tmp.z, vx: vx * 0.55, vy: 0, vz: vz * 0.55, spread: 0.05, life: 0.16, size: 0.07, size1: 0.03, drag: 0, color: tailC });
        }
        fx.sparks.current?.emit({ n: 1, x: x - fwdX * model.half.x, y: 0.25, z: z - fwdZ * model.half.x, jitter: 0.9, vx: -vx * 0.25, vy: 1.2, vz: -vz * 0.25, spread: 1.5, up: 1.2, life: 0.45, size: 0.05, gravity: 9, drag: 0.4, color: streakC });
      }
    }
    // boost: exhaust flames
    if ((flags & SmashFlag.Boosting) && !wrecked) {
      st.boostAcc += sdt * 40;
      while (st.boostAcc > 1) {
        st.boostAcc -= 1;
        for (const e of model.exhaust) {
          st.tmp.copy(e).applyMatrix4(g.matrix);
          fx.fire.current?.emit({ n: 1, x: st.tmp.x, y: st.tmp.y, z: st.tmp.z, vx: -fwdX * 6 + vx * 0.8, vy: 0.2, vz: -fwdZ * 6 + vz * 0.8, spread: 0.8, life: 0.18, size: 0.32, size1: 0.08, color: boostC });
        }
      }
    }
    // damage smoke & fire from the engine bay (energy based)
    if (energy < 0.55 || wrecked) {
      st.tmp.copy(model.engine).applyMatrix4(g.matrix);
      const heavy = wrecked || energy < 0.25;
      st.smokeAcc += sdt * (wrecked ? 10 : heavy ? 7 : 3);
      if (st.smokeAcc > 1) {
        st.smokeAcc = 0;
        fx.smoke.current?.emit({ n: 1, x: st.tmp.x, y: st.tmp.y + 0.3, z: st.tmp.z, jitter: 0.2, vx: vx * 0.4, vy: 1.6, vz: vz * 0.4, spread: 0.5, life: wrecked ? 4 : 2.6, size: 0.5, size1: wrecked ? 4.2 : 2.6, drag: 0.8, gravity: -0.3, color: heavy ? smokeC : lightSmokeC, alpha: heavy ? 0.55 : 0.3, spin: 0.6 });
      }
      if (wrecked || energy < 0.14) {
        st.fireAcc += sdt * 26;
        while (st.fireAcc > 1) {
          st.fireAcc -= 1;
          fx.fire.current?.emit({ n: 1, x: st.tmp.x, y: st.tmp.y + 0.1, z: st.tmp.z, jitter: 0.35, vx: vx * 0.3, vy: 2.0, vz: vz * 0.3, spread: 0.5, life: 0.55, size: 0.55, size1: 0.12, gravity: -1.5, color: fireC, colorVar: 0.25 });
        }
      }
    }
  });

  const plateGeo = useMemo(() => new THREE.PlaneGeometry(0.52, 0.13), []);
  useDisposeLater(() => plateGeo.dispose(), [plateGeo]);
  return (
    <group ref={root} matrixAutoUpdate={false} onClick={(e) => { e.stopPropagation(); onSelect?.(slot); }}>
      <group ref={body}>
        <mesh geometry={model.paint} material={mats.paint} castShadow={shadows} receiveShadow={shadows} />
        <mesh geometry={model.trim} material={mats.trim} castShadow={shadows} />
        <mesh geometry={model.glass} material={mats.glass} />
        <mesh geometry={model.lights} material={mats.lights} />
        <mesh geometry={model.tail} material={mats.tail} />
        <mesh geometry={plateGeo} material={plate.m} position={model.plateFront.clone().add(new THREE.Vector3(0.22, 0, 0))} rotation-y={Math.PI / 2} />
        <mesh geometry={plateGeo} material={plate.m} position={model.plateRear} rotation-y={-Math.PI / 2} />
        <mesh ref={shield} material={shieldMat} position={[0, model.half.y * 0.55, 0]} scale={[model.half.x * 1.25, model.half.y * 0.9, model.half.z * 1.3]}>
          <sphereGeometry args={[1, 24, 12]} />
        </mesh>
      </group>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position-y={0.04} material={ringMat} scale={[model.half.x * 3.2, model.half.z * 3.6, 1]}>
        <planeGeometry args={[1, 1]} />
      </mesh>
    </group>
  );
}

/* ---------------------------------------------------------------- wheels (all cars, 2 instanced draws) */
function Wheels({ cfgs, world }: { cfgs: CarConfig[]; world: World }) {
  const { tyre, rim } = useMemo(() => wheelGeometries(), []);
  const mats = useMemo(() => [
    new THREE.MeshStandardMaterial({ color: '#141416', roughness: 0.92, metalness: 0 }),
    new THREE.MeshStandardMaterial({ color: '#3a3d44', roughness: 0.35, metalness: 0.9 }),
  ], []);
  useDisposeLater(() => mats.forEach((m) => m.dispose()), [mats]);
  const n = cfgs.length * 4;
  const tRef = useRef<THREE.InstancedMesh>(null), rRef = useRef<THREE.InstancedMesh>(null);
  const st = useMemo(() => ({ spin: new Float32Array(n), steer: new Float32Array(cfgs.length), comp: new Float32Array(n), m: new THREE.Matrix4(), l: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(0, 0, 0, 'YXZ'), p: new THREE.Vector3(), s: new THREE.Vector3() }), [n, cfgs.length]);
  const models = useMemo(() => cfgs.map((c) => carModel(c.chassis)), [cfgs]);
  useFrame((state, rdt) => {
    const tm = tRef.current, rm = rRef.current;
    if (!tm || !rm || !world.ok) return;
    const sdt = Math.min(rdt, 0.05) * world.rate;
    const f = world.frame;
    for (let c = 0; c < cfgs.length; c++) {
      const o = c * S;
      const md = models[c];
      const wrecked = ((f[o + F.Flags] | 0) & SmashFlag.Wrecked) !== 0;
      const vx = f[o + F.VX], vz = f[o + F.VZ], h = f[o + F.Heading];
      const vf = vx * Math.cos(h) + vz * Math.sin(h);
      st.steer[c] += ((f[o + F.Steer] || 0) * 0.5 - st.steer[c]) * Math.min(1, sdt * 10);
      for (let k = 0; k < 4; k++) {
        const i = c * 4 + k;
        const hub = md.wheels[k];
        const side = hub.z > 0 ? 1 : -1;
        st.spin[i] += (vf / md.wheelR) * sdt;
        const bob = Math.sin(state.clock.elapsedTime * (11 + k * 1.7) + c) * Math.min(0.03, Math.abs(vf) * 0.002);
        const broken = wrecked && (k === (c % 4)) ? 1 : 0;
        st.p.set(hub.x, hub.y + bob - broken * 0.12, hub.z + side * broken * 0.12);
        st.e.set(0, (k < 2 ? st.steer[c] : 0) + (side < 0 ? Math.PI : 0), (side < 0 ? 1 : -1) * st.spin[i] + broken * 0.4 * side, 'YXZ');
        st.q.setFromEuler(st.e);
        st.s.set(md.wheelR, md.wheelR, md.wheelW);
        st.l.compose(st.p, st.q, st.s);
        st.m.multiplyMatrices(world.carMatrix[c], st.l);
        tm.setMatrixAt(i, st.m);
        rm.setMatrixAt(i, st.m);
      }
    }
    tm.instanceMatrix.needsUpdate = true;
    rm.instanceMatrix.needsUpdate = true;
  });
  return (
    <>
      <instancedMesh ref={tRef} args={[tyre, mats[0], n]} castShadow frustumCulled={false} />
      <instancedMesh ref={rRef} args={[rim, mats[1], n]} frustumCulled={false} />
    </>
  );
}

/* ---------------------------------------------------------------- skid marks (GPU-faded ring buffer) */
export interface SkidHandle { mark(x0: number, z0: number, x1: number, z1: number, w: number): void }
const SKIDS = 1500;
function SkidMarks({ handle, color, timeScale }: { handle: React.MutableRefObject<SkidHandle | null>; color: string; timeScale: { current: number } }) {
  const st = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(SKIDS * 4 * 3), birth = new Float32Array(SKIDS * 4);
    const idx = new Uint32Array(SKIDS * 6);
    for (let i = 0; i < SKIDS; i++) { const a = i * 4; idx.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], i * 6); }
    for (let i = 0; i < SKIDS * 4; i++) birth[i] = -1e9;
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aBirth', new THREE.BufferAttribute(birth, 1).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 100);
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(color) } },
      vertexShader: 'attribute float aBirth; uniform float uTime; varying float vA; void main(){ float age = uTime - aBirth; vA = age < 0.0 ? 0.0 : (1.0 - smoothstep(18.0, 30.0, age)); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 uColor; varying float vA; void main(){ gl_FragColor = vec4(uColor, vA * 0.55); }',
    });
    return { g, m, cursor: 0, time: 0, lo: Infinity, hi: -1 };
  }, [color]);
  useDisposeLater(() => { st.g.dispose(); st.m.dispose(); }, [st]);
  handle.current = {
    mark(x0, z0, x1, z1, w) {
      const i = st.cursor; st.cursor = (st.cursor + 1) % SKIDS;
      const dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz) || 1;
      const nx = (-dz / l) * w * 0.5, nz = (dx / l) * w * 0.5;
      const p = st.g.attributes.position.array as Float32Array, b = st.g.attributes.aBirth.array as Float32Array;
      const y = 0.02;
      p.set([x0 + nx, y, z0 + nz, x0 - nx, y, z0 - nz, x1 + nx, y, z1 + nz, x1 - nx, y, z1 - nz], i * 12);
      b[i * 4] = b[i * 4 + 1] = b[i * 4 + 2] = b[i * 4 + 3] = st.time;
      st.lo = Math.min(st.lo, i); st.hi = Math.max(st.hi, i);
    },
  };
  useFrame((_, rdt) => {
    st.time += Math.min(rdt, 0.05) * timeScale.current;
    st.m.uniforms.uTime.value = st.time;
    if (st.hi >= 0) {
      const pa = st.g.attributes.position as THREE.BufferAttribute, ba = st.g.attributes.aBirth as THREE.BufferAttribute;
      pa.clearUpdateRanges(); pa.addUpdateRange(st.lo * 12, (st.hi - st.lo + 1) * 12); pa.needsUpdate = true;
      ba.clearUpdateRanges(); ba.addUpdateRange(st.lo * 4, (st.hi - st.lo + 1) * 4); ba.needsUpdate = true;
      st.lo = Infinity; st.hi = -1;
    }
  });
  return <mesh geometry={st.g} material={st.m} frustumCulled={false} renderOrder={1} />;
}

/* ---------------------------------------------------------------- flying panel debris (CPU, ≤ 64) */
export interface DebrisHandle { spawn(x: number, y: number, z: number, n: number, color: THREE.Color, power: number, nx: number, nz: number): void }
const DEB = 64;
function Debris({ handle, timeScale }: { handle: React.MutableRefObject<DebrisHandle | null>; timeScale: { current: number } }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => shardGeometry(), []);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.6, side: THREE.DoubleSide }), []);
  useDisposeLater(() => mat.dispose(), [mat]);
  const st = useMemo(() => ({
    p: new Float32Array(DEB * 3), v: new Float32Array(DEB * 3), r: new Float32Array(DEB * 3), w: new Float32Array(DEB * 3), life: new Float32Array(DEB), s: new Float32Array(DEB),
    cursor: 0, active: 0, m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), pp: new THREE.Vector3(), sc: new THREE.Vector3(),
  }), []);
  useEffect(() => {
    const m = mesh.current; if (!m) return;
    const z = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < DEB; i++) { m.setMatrixAt(i, z); m.setColorAt(i, new THREE.Color('#888')); }
    m.instanceMatrix.needsUpdate = true;
  }, []);
  handle.current = {
    spawn(x, y, z, n, color, power, nx, nz) {
      const m = mesh.current; if (!m) return;
      for (let k = 0; k < n; k++) {
        const i = st.cursor; st.cursor = (st.cursor + 1) % DEB;
        st.p.set([x + (Math.random() - 0.5) * 0.6, y + Math.random() * 0.4, z + (Math.random() - 0.5) * 0.6], i * 3);
        const sp = power * (2 + Math.random() * 4);
        st.v.set([nx * sp + (Math.random() - 0.5) * sp, 2 + Math.random() * 4 * power, nz * sp + (Math.random() - 0.5) * sp], i * 3);
        st.r.set([Math.random() * 6, Math.random() * 6, Math.random() * 6], i * 3);
        st.w.set([(Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18], i * 3);
        st.life[i] = 9; st.s[i] = 0.25 + Math.random() * 0.4;
        m.setColorAt(i, Math.random() < 0.3 ? new THREE.Color('#4a4c52') : color);
      }
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      st.active = 9;
    },
  };
  useFrame((_, rdt) => {
    const m = mesh.current;
    if (!m || st.active <= 0) return;
    const dt = Math.min(rdt, 0.05) * timeScale.current;
    st.active -= dt;
    for (let i = 0; i < DEB; i++) {
      if (st.life[i] <= 0) continue;
      st.life[i] -= dt;
      const i3 = i * 3;
      const grounded = st.p[i3 + 1] <= 0.03;
      if (!grounded) {
        st.v[i3 + 1] -= 12 * dt;
        st.p[i3] += st.v[i3] * dt; st.p[i3 + 1] += st.v[i3 + 1] * dt; st.p[i3 + 2] += st.v[i3 + 2] * dt;
        st.r[i3] += st.w[i3] * dt; st.r[i3 + 1] += st.w[i3 + 1] * dt; st.r[i3 + 2] += st.w[i3 + 2] * dt;
        if (st.p[i3 + 1] < 0.03) { st.p[i3 + 1] = 0.03; st.v[i3 + 1] *= -0.25; st.v[i3] *= 0.4; st.v[i3 + 2] *= 0.4; st.w[i3] *= 0.3; st.w[i3 + 2] *= 0.3; st.r[i3] = 0; st.r[i3 + 2] = 0; if (Math.abs(st.v[i3 + 1]) < 0.6) st.v[i3 + 1] = 0; }
      }
      const fade = Math.min(1, st.life[i] / 1.5);
      st.e.set(st.r[i3], st.r[i3 + 1], st.r[i3 + 2]);
      st.q.setFromEuler(st.e);
      st.pp.set(st.p[i3], st.p[i3 + 1], st.p[i3 + 2]);
      st.sc.setScalar(st.s[i] * fade);
      st.m.compose(st.pp, st.q, st.sc);
      m.setMatrixAt(i, st.m);
    }
    m.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={mesh} args={[geo, mat, DEB]} castShadow frustumCulled={false} />;
}

/* ---------------------------------------------------------------- closing wall (shrink phase) */
function ShrinkWall({ world }: { world: World }) {
  const mesh = useRef<THREE.Mesh>(null);
  const mat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uT: { value: 0 }, uA: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform float uT; uniform float uA; varying vec2 vUv; void main(){ float stripe = step(0.5, fract(vUv.x * 120.0 + vUv.y * 2.0 - uT * 0.6)); float fade = (1.0 - vUv.y) * (0.6 + 0.4 * sin(uT * 3.0)); vec3 c = mix(vec3(1.0, 0.18, 0.05), vec3(1.0, 0.7, 0.1), stripe); gl_FragColor = vec4(c * fade * uA * 1.6, 1.0); }',
  }), []);
  useDisposeLater(() => mat.dispose(), [mat]);
  useFrame((s) => {
    const m = mesh.current; if (!m) return;
    const r = arenaRadiusAt(world.t);
    const on = r < SMASH_ARENA_RADIUS - 0.05;
    m.visible = on;
    if (!on) return;
    m.scale.set(r, 1, r);
    mat.uniforms.uT.value = s.clock.elapsedTime;
    mat.uniforms.uA.value = Math.min(1, (SMASH_ARENA_RADIUS - r) / 2);
  });
  return (
    <mesh ref={mesh} renderOrder={5}>
      <cylinderGeometry args={[1, 1, 2.2, 128, 1, true]} />
      <primitive object={mat} attach="material" />
    </mesh>
  );
}

/* ---------------------------------------------------------------- surface patches (deep mud / soft sand / black ice) */
function Patches({ list, v }: { list: { x: number; z: number; r: number; kind: string }[]; v: VenueStyle }) {
  const mat = useMemo(() => {
    const kind = list[0]?.kind;
    const color = kind === 'deep-mud' ? '#4a3020' : kind === 'soft-sand' ? '#f0c888' : '#0c1824';
    const m = new THREE.MeshStandardMaterial({ color, roughness: kind === 'soft-sand' ? 1 : 0.22, metalness: 0, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, envMapIntensity: v.envIntensity * 0.5 });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vPUv;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvPUv = uv;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vPUv;').replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\n{ float r = length(vPUv - 0.5) * 2.0; float wob = sin(atan(vPUv.y - 0.5, vPUv.x - 0.5) * 7.0) * 0.06; diffuseColor.a *= 1.0 - smoothstep(0.72 + wob, 1.0 + wob, r); }');
    };
    m.customProgramCacheKey = () => 'axion-patch';
    return m;
  }, [list, v]);
  useDisposeLater(() => mat.dispose(), [mat]);
  return <>{list.map((p, i) => <mesh key={i} material={mat} rotation-x={-Math.PI / 2} position={[p.x, 0.012, p.z]} scale={[p.r * 2.3, p.r * 2.3, 1]} receiveShadow renderOrder={1}><planeGeometry args={[1, 1]} /></mesh>)}</>;
}

/* ---------------------------------------------------------------- event driver */
const FLASHES = 6;
function Driver({ source, world, fx, debris, cfgs, v, onEvent, silent, timeScale, reduced }: {
  source: GameSource; world: World; fx: FxRefs; debris: React.MutableRefObject<DebrisHandle | null>; cfgs: CarConfig[]; v: VenueStyle;
  onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>; silent: boolean; timeScale: { current: number }; reduced: boolean;
}) {
  const flashMats = useMemo(() => Array.from({ length: FLASHES }, () => new THREE.SpriteMaterial({ map: glowTex(), color: '#ffe0b8', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })), []);
  useDisposeLater(() => flashMats.forEach((m) => m.dispose()), [flashMats]);
  const flashes = useRef<(THREE.Sprite | null)[]>([]);
  const fl = useMemo(() => ({ life: new Float32Array(FLASHES), size: new Float32Array(FLASHES), c: 0 }), []);
  const light = useRef<THREE.PointLight>(null);
  const lightE = useRef(0);
  const col = useMemo(() => ({ spark: new THREE.Color('#ffc890'), hot: new THREE.Color('#ffe8c8'), fire: new THREE.Color('#ff7a1a'), smoke: new THREE.Color('#1c1c1e'), car: cfgs.map((c) => new THREE.Color(c.colorPrimary)), spray: new THREE.Color(v.spray.color), tmp: new THREE.Color() }), [cfgs, v]);
  const flash = (x: number, y: number, z: number, s: number, c: string) => {
    const i = fl.c; fl.c = (fl.c + 1) % FLASHES;
    const sp = flashes.current[i]; if (!sp) return;
    sp.position.set(x, y, z); fl.life[i] = 1; fl.size[i] = s; flashMats[i].color.set(c);
  };
  const splash = (x: number, z: number, I: number) => {
    if (v.spray.kind === 'mud' || v.spray.kind === 'water' || v.spray.kind === 'snow') {
      fx.spray.current?.emit({ n: Math.round(20 + 50 * I), x, y: 0.2, z, jitter: 1, spread: 4 + 4 * I, up: 4 + 3 * I, life: 1.1, size: v.spray.size * 0.8, size1: v.spray.size * 1.2, gravity: 9, drag: 0.4, color: col.spray, colorVar: 0.25, alpha: v.spray.alpha });
    } else {
      fx.spray.current?.emit({ n: Math.round(8 + 18 * I), x, y: 0.4, z, jitter: 1.2, spread: 2.5, up: 1.5, life: 2.4, size: 1.2, size1: 4.5, gravity: -0.2, drag: 1.2, color: col.spray, alpha: v.spray.alpha * 0.8 });
    }
  };

  useFrame((_, rdt) => {
    const dt = Math.min(rdt, 0.05);
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    world.ok = source.sample(world.frame);
    world.t = source.t;
    world.rate = source.rate;
    timeScale.current = source.rate;
    if (world.ended && source.t < world.t - 1) { world.ended = false; world.bus.cue('idle'); }
    const evs = source.drainEvents();
    const f = world.frame;
    for (const e of evs) {
      onEvent.current?.(e);
      const x = Number(e.x ?? 0), z = Number(e.z ?? 0);
      if (e.type === 'collision') {
        const I = Math.min(1, Number(e.intensity));
        const a = Number(e.a), b = Number(e.b);
        let nx = 0, nz = 0;
        if (world.ok) { const dx = f[b * S] - f[a * S], dz = f[b * S + 1] - f[a * S + 1], l = Math.hypot(dx, dz) || 1; nx = -dz / l; nz = dx / l; }
        const y = 0.75;
        fx.sparks.current?.emit({ n: Math.round(20 + 90 * I), x, y, z, jitter: 0.3, vx: nx * 4 * I, vz: nz * 4 * I, spread: 5 + 9 * I, up: 2 + 3 * I, life: 0.5 + 0.5 * I, size: 0.05, gravity: 9, drag: 1.0, color: I > 0.6 ? col.hot : col.spark, colorVar: 0.25 });
        fx.sparks.current?.emit({ n: Math.round(10 + 40 * I), x, y, z, jitter: 0.3, vx: -nx * 4 * I, vz: -nz * 4 * I, spread: 4 + 6 * I, up: 2, life: 0.45, size: 0.045, gravity: 9, drag: 1, color: col.spark });
        fx.smoke.current?.emit({ n: Math.round(3 + 8 * I), x, y: 0.6, z, jitter: 0.5, spread: 1.4, up: 1, life: 2.2, size: 0.8, size1: 3.2, drag: 1.2, gravity: -0.3, color: col.smoke, alpha: 0.35 });
        flash(x, y, z, 3 + 7 * I, I > 0.6 ? '#ffffff' : '#ffd8a8');
        if (I > 0.4) {
          const victim = Number(e.dmgA) >= Number(e.dmgB) ? a : b;
          debris.current?.spawn(x, 0.8, z, Math.round(1 + 4 * I), col.car[victim] ?? col.spark, 0.6 + I, nx * (victim === a ? -1 : 1), nz * (victim === a ? -1 : 1));
        }
        world.kick[a] = Math.min(1.5, world.kick[a] + I * 1.2); world.kick[b] = Math.min(1.5, world.kick[b] + I * 1.2);
        if (light.current && I > 0.3) { light.current.position.set(x, 1.6, z); lightE.current = Math.max(lightE.current, I); }
        world.shake = Math.max(world.shake, I > 0.5 ? (I - 0.3) * 1.4 : 0);
        world.excite.current = Math.min(1, world.excite.current + I * 0.6);
        if (I > 0.45) world.bus.cue(I > 0.8 ? 'gasp' : 'cheer', 0.3 + I * 0.6);
        const imp = { x, z, w: I, t: e.t, a, b };
        world.impacts.push(imp);
        if (I > 0.62) { world.lastBig = imp; if (!reduced) source.slowmo(0.28, 0.7); }
        if (v.spray.kind !== 'dust' || I > 0.5) splash(x, z, I * 0.6);
        if (!silent) battleAudio.impact(0.3 + I * 0.7, Math.max(0.35, source.rate));
      } else if (e.type === 'wall' || e.type === 'obstacle') {
        const I = Math.min(1, Number(e.intensity));
        fx.sparks.current?.emit({ n: Math.round(10 + 50 * I), x, y: 0.7, z, spread: 4 + 5 * I, up: 2, life: 0.5, size: 0.045, gravity: 9, drag: 1, color: col.spark });
        flash(x, 0.8, z, 2 + 4 * I, '#ffd8a8');
        if (e.type === 'obstacle' && I > 0.3) debris.current?.spawn(x, 0.8, z, 2, col.tmp.set('#6a3a22'), 0.6, 0, 0);
        world.kick[Number(e.a)] = Math.min(1.5, world.kick[Number(e.a)] + I);
        world.shake = Math.max(world.shake, I * 0.4);
        if (!silent) battleAudio.impact(0.2 + I * 0.5, Math.max(0.35, source.rate));
      } else if (e.type === 'wreck') {
        // explosion: fireball, smoke column, debris, flash, shake
        fx.fire.current?.emit({ n: 70, x, y: 1.0, z, jitter: 0.8, spread: 6, up: 5, life: 0.9, size: 1.6, size1: 0.3, gravity: -2, drag: 2.2, color: col.fire, colorVar: 0.35 });
        fx.fire.current?.emit({ n: 30, x, y: 1.2, z, jitter: 0.4, spread: 3, up: 3, life: 0.5, size: 2.4, size1: 0.6, drag: 3, color: col.hot });
        fx.smoke.current?.emit({ n: 30, x, y: 1.5, z, jitter: 1.2, spread: 2.2, up: 3, life: 5, size: 1.5, size1: 6, gravity: -0.5, drag: 0.9, color: col.smoke, alpha: 0.6 });
        fx.sparks.current?.emit({ n: 160, x, y: 1, z, spread: 14, up: 6, life: 1.2, size: 0.06, gravity: 9, drag: 0.6, color: col.hot });
        debris.current?.spawn(x, 1.0, z, 10, col.car[Number(e.a)] ?? col.spark, 1.8, 0, 0);
        flash(x, 1.5, z, 18, '#ffb070');
        if (light.current) { light.current.position.set(x, 2.5, z); lightE.current = 2.2; }
        world.shake = Math.max(world.shake, 1.2);
        world.excite.current = 1;
        world.wreckAt = world.t; world.wreckSlot = Number(e.a);
        world.bus.cue('gasp', 1);
        window.setTimeout(() => world.bus.cue('cheer', 1), 500);
        if (!reduced) source.slowmo(0.35, 1.0);
        if (!silent) battleAudio.ko();
      } else if (e.type === 'boost') {
        world.kick[Number(e.a)] = Math.min(1.5, world.kick[Number(e.a)] + 0.3);
      } else if (e.type === 'hazard') {
        splash(x, z, Math.min(1, Number(e.intensity)));
      }
    }
    const cutoff = world.t - 3;
    while (world.impacts.length && (world.impacts[0].t < cutoff || world.impacts[0].t > world.t + 0.5)) world.impacts.shift();
    world.excite.current = Math.max(0.12, world.excite.current - dt * 0.3);
    world.bus.setTension(Math.min(1, world.excite.current * 0.8 + (source.duration > 0 ? Math.max(0, world.t / source.duration - 0.6) : 0)));
    if (!world.ended && source.result && source.t >= source.duration - 0.05) {
      world.ended = true;
      world.bus.cue('victory', 1, source.result.winnerTeam ?? undefined);
    }
    const sdt = dt * Math.max(0.2, world.rate);
    for (let i = 0; i < FLASHES; i++) {
      const s = flashes.current[i]; if (!s) continue;
      const l = (fl.life[i] = Math.max(0, fl.life[i] - sdt * 5));
      s.visible = l > 0;
      if (l > 0) { s.scale.setScalar(fl.size[i] * (1.2 - l * 0.4)); flashMats[i].opacity = l * l; }
    }
    lightE.current = Math.max(0, lightE.current - sdt * 2.5);
    if (light.current) light.current.intensity = lightE.current * lightE.current * 400;
  });
  return (
    <>
      {flashMats.map((m, i) => <sprite key={i} ref={(el) => { flashes.current[i] = el; }} material={m} renderOrder={20} />)}
      <pointLight ref={light} color="#ffb070" intensity={0} distance={18} decay={2} />
    </>
  );
}

/* ---------------------------------------------------------------- director */
function Director({ mode, follow, world, n, reduced }: { mode: string; follow: number | null; world: World; n: number; reduced: boolean }) {
  const { camera, size } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const s = useMemo(() => ({
    pos: new THREE.Vector3(0, 30, 40), tgt: new THREE.Vector3(), wp: new THREE.Vector3(), wt: new THREE.Vector3(), fov: 40, c: new THREE.Vector3(),
    first: true, cut: false, shot: 0, lastCut: 0, start: -1, impactCut: -1, heading: new Float32Array(16).fill(0), fset: new Uint8Array(16),
  }), []);
  useFrame((state, rdt) => {
    const dt = Math.min(rdt, 0.05);
    const time = state.clock.elapsedTime;
    world.shake = Math.max(0, world.shake - dt * 2);
    if (mode === 'free' || !world.ok) return;
    const f = world.frame;
    const aspectK = size.width / size.height < 1 ? Math.pow(size.height / size.width, 0.8) : 1;
    // centroid & spread of live cars
    let k = 0; s.c.set(0, 0, 0);
    for (let i = 0; i < n; i++) if (!((f[i * S + F.Flags] | 0) & SmashFlag.Wrecked)) { s.c.x += f[i * S]; s.c.z += f[i * S + 1]; k++; }
    if (k) s.c.divideScalar(k);
    let spread = 6;
    for (let i = 0; i < n; i++) if (!((f[i * S + F.Flags] | 0) & SmashFlag.Wrecked)) spread = Math.max(spread, Math.hypot(f[i * S] - s.c.x, f[i * S + 1] - s.c.z));
    let lambda = 1.8;
    let m = mode;
    const big = world.lastBig;
    s.start = Math.max(0, s.start) + dt; // rendered seconds (warm-up frames are not counted: dt is clamped)
    if (m === 'auto' && s.start < 5.5 && !(world.wreckAt >= 0 && world.t - world.wreckAt < 3.2 && world.t >= world.wreckAt)) {
      // establishing shot: framed wide view of every car, slow push-in, then the director takes over
      const u = s.start / 5.5;
      const dist = (26 + spread * 0.9) * aspectK * (1 - u * 0.18);
      const az = -Math.PI / 2 - 0.35 + u * 0.3;
      s.wp.set(s.c.x * 0.4 + Math.cos(az) * dist, (13 + spread * 0.4) * (1 - u * 0.15), s.c.z * 0.4 - Math.sin(az) * dist);
      s.wt.set(s.c.x * 0.7, 0.5, s.c.z * 0.7); s.fov = 40; lambda = 2;
      m = 'establish';
      s.lastCut = time;
    } else if (m === 'auto') {
      if (world.wreckAt >= 0 && world.t - world.wreckAt < 3.2 && world.t >= world.wreckAt) m = 'wreck';
      else if (big && world.t - big.t < 2.2 && world.t >= big.t && !reduced) m = 'impact';
      else {
        if (time - s.lastCut > 9) { s.shot = (s.shot + 1) % 3; s.lastCut = time; s.cut = true; }
        m = ['broadcast', 'cinematic', 'chase-leader'][s.shot];
      }
    }
    const followIdx = follow ?? (() => { let best = 0, be = -1; for (let i = 0; i < n; i++) { const e = f[i * S + F.Energy]; if (!((f[i * S + F.Flags] | 0) & SmashFlag.Wrecked) && e > be) { be = e; best = i; } } return best; })();
    switch (m) {
      case 'establish': break;
      case 'overview':
        s.wp.set(s.c.x * 0.2, 46 * aspectK, 26 * aspectK); s.wt.set(s.c.x * 0.2, 0, s.c.z * 0.2); s.fov = 42; break;
      case 'follow': case 'chase-leader': {
        const i = m === 'follow' ? followIdx : followIdx;
        const o = i * S;
        const x = f[o], z = f[o + 1], h = f[o + F.Heading];
        // heading smoothing (avoid whip on spins)
        if (!s.fset[i]) { s.heading[i] = h; s.fset[i] = 1; }
        let d = h - s.heading[i]; d = Math.atan2(Math.sin(d), Math.cos(d));
        s.heading[i] += d * Math.min(1, dt * 2.2);
        const hh = s.heading[i];
        s.wp.set(x - Math.cos(hh) * 10.5, 4.6, z - Math.sin(hh) * 10.5);
        s.wt.set(x + Math.cos(hh) * 4, 1.0, z + Math.sin(hh) * 4);
        s.fov = 50; lambda = 3.2; break;
      }
      case 'impact': {
        const b = world.lastBig ?? world.impacts[world.impacts.length - 1];
        if (!b) { s.wp.set(s.c.x, 18, s.c.z + 26); s.wt.copy(s.c); s.fov = 38; break; }
        if (s.impactCut !== b.t) { s.impactCut = b.t; s.cut = true; }
        const ang = (b.t * 1.7) % (Math.PI * 2) + (world.t - b.t) * 0.25;
        s.wp.set(b.x + Math.cos(ang) * 11.5, 2.8, b.z + Math.sin(ang) * 11.5);
        s.wt.set(b.x, 0.9, b.z); s.fov = 42; lambda = 4; break;
      }
      case 'wreck': {
        const o = world.wreckSlot * S;
        const x = f[o], z = f[o + 1];
        const ang = world.wreckAt * 2.1 + (world.t - world.wreckAt) * 0.3;
        if (s.impactCut !== world.wreckAt) { s.impactCut = world.wreckAt; s.cut = true; }
        s.wp.set(x + Math.cos(ang) * 12, 3.2 + (world.t - world.wreckAt) * 0.8, z + Math.sin(ang) * 12);
        s.wt.set(x, 1.5, z); s.fov = 42; lambda = 2.5; break;
      }
      case 'cinematic': {
        const az = time * 0.06;
        const rad = 20 + Math.sin(time * 0.17) * 4;
        s.wp.set(s.c.x * 0.5 + Math.cos(az) * rad, 2.6 + Math.sin(time * 0.11) * 1.4, s.c.z * 0.5 + Math.sin(az) * rad);
        s.wt.set(s.c.x * 0.7, 1.0, s.c.z * 0.7); s.fov = 34; lambda = 1.2; break;
      }
      default: { // broadcast: stand-height TV camera tracking the action cluster
        const dist = (14 + spread * 1.15) * aspectK;
        const az = -Math.PI / 2 + Math.sin(time * 0.04) * 0.5;
        s.wp.set(s.c.x * 0.55 + Math.cos(az) * dist, 7 + spread * 0.35, s.c.z * 0.55 - Math.sin(az) * dist);
        s.wt.set(s.c.x * 0.85, 0.6, s.c.z * 0.85); s.fov = 38;
      }
    }
    // speed must read: FOV opens with the tracked car's speed and kicks on boost
    {
      const fi = (m === 'follow' || m === 'chase-leader') ? followIdx : -1;
      let vmax = 0, boosting = false;
      for (let i = 0; i < n; i++) {
        const o = i * S; const fl = f[o + F.Flags] | 0;
        if (fl & SmashFlag.Wrecked) continue;
        if (fi >= 0 && i !== fi) continue;
        vmax = Math.max(vmax, Math.hypot(f[o + F.VX], f[o + F.VZ]));
        if (fl & SmashFlag.Boosting) boosting = true;
      }
      if (m !== 'establish' && m !== 'overview') s.fov += Math.min(8, Math.max(0, vmax - 10) * 0.35) * (fi >= 0 ? 1 : 0.5) + (boosting && !reduced ? (fi >= 0 ? 9 : 4) : 0);
    }
    if (s.first || s.cut) { s.pos.copy(s.wp); s.tgt.copy(s.wt); s.first = false; s.cut = false; }
    s.pos.x = THREE.MathUtils.damp(s.pos.x, s.wp.x, lambda, dt); s.pos.y = THREE.MathUtils.damp(s.pos.y, s.wp.y, lambda, dt); s.pos.z = THREE.MathUtils.damp(s.pos.z, s.wp.z, lambda, dt);
    s.tgt.x = THREE.MathUtils.damp(s.tgt.x, s.wt.x, lambda * 1.5, dt); s.tgt.y = THREE.MathUtils.damp(s.tgt.y, s.wt.y, lambda * 1.5, dt); s.tgt.z = THREE.MathUtils.damp(s.tgt.z, s.wt.z, lambda * 1.5, dt);
    // never put the lens inside the stands / below ground
    const r = Math.hypot(s.pos.x, s.pos.z);
    if (r > SMASH_ARENA_RADIUS + 18) { s.pos.x *= (SMASH_ARENA_RADIUS + 18) / r; s.pos.z *= (SMASH_ARENA_RADIUS + 18) / r; }
    if (s.pos.y < 0.8) s.pos.y = 0.8;
    const kk = reduced ? 0 : world.shake * world.shake * 0.35;
    const tt = time * 37;
    cam.position.set(s.pos.x + Math.sin(tt) * kk, s.pos.y + Math.sin(tt * 1.3) * kk, s.pos.z + Math.cos(tt * 0.9) * kk);
    cam.lookAt(s.tgt);
    const nf = THREE.MathUtils.damp(cam.fov, s.fov, s.fov > cam.fov ? 6 : 2.2, dt);
    if (Math.abs(nf - cam.fov) > 0.01) { cam.fov = nf; cam.updateProjectionMatrix(); }
  });
  return null;
}

/* ---------------------------------------------------------------- stage */
export function SmashStage(props: GameStageProps) {
  const { className, active = true, source } = props;
  const chassis = useMemo(() => source.participants.map((p, i) => carConfigOf(p, i).chassis), [source]);
  return (
    <Stage className={className} style={{ background: '#0b0c10' }} active={active} eager keepMounted
      prepare={() => prebuildCars(chassis)}
      poster={<GamePoster src="/brand/games/smash.jpg" label="Building the arena…" />}>
      {(stage) => <SmashCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function SmashCanvas({ source, camera, follow, onEvent, onSelect, muted = false, lite = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const shadows = !lite && !initialLow;
  const v = venueStyle(source.venue);
  const cfgs = useMemo(() => source.participants.map((p, i) => carConfigOf(p, i)), [source]);
  const n = cfgs.length;
  const world = useMemo<World>(() => ({
    frame: [], ok: false, t: 0, rate: 1, shake: 0, excite: { current: 0.3 }, bus: createCrowdBus(), ended: false, impacts: [], lastBig: null, wreckAt: -1, wreckSlot: 0,
    kick: new Float32Array(n), speed: new Float32Array(n), carMatrix: Array.from({ length: n }, () => new THREE.Matrix4()),
  }), [n]);
  const arena = source.extra.arena as { obstacles?: SmashObstacle[]; patches?: { x: number; z: number; r: number; kind: string }[] } | undefined;
  const obstacles = useMemo(() => arena?.obstacles ?? [], [arena]);
  const patches = useMemo(() => arena?.patches ?? [], [arena]);
  const fx: FxRefs = { spray: useRef<ParticlesHandle>(null), smoke: useRef<ParticlesHandle>(null), fire: useRef<ParticlesHandle>(null), sparks: useRef<ParticlesHandle>(null), skid: useRef<SkidHandle>(null) };
  const skidHandle = fx.skid as React.MutableRefObject<SkidHandle | null>;
  const debris = useRef<DebrisHandle | null>(null);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const teams = new Set(cfgs.map((_, i) => source.participants[i].team)).size;
  const teamMode = teams < n;
  const seed = useMemo(() => matchSeed(source as never), [source]);
  const teamColors = useMemo(() => {
    const out: string[] = [];
    source.participants.forEach((p, i) => { if (out[p.team] == null) out[p.team] = cfgs[i].colorPrimary; });
    return Array.from(out, (c) => c ?? '#C8D0DC');
  }, [source, cfgs]);
  useEffect(() => { battleAudio.muted = muted; }, [muted]);
  useEffect(() => {
    const unlock = () => battleAudio.unlock();
    window.addEventListener('pointerdown', unlock); window.addEventListener('keydown', unlock);
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, []);
  const puff = useMemo(() => staticTex('/textures/games/puff.png'), []);
  const dot = useMemo(() => dotTex(), []);
  const sun = useRef<THREE.DirectionalLight>(null);
  useEffect(() => { const l = sun.current; if (l) { l.target.position.set(0, 0, 0); l.target.updateMatrixWorld(); } }, []);

  return (
    <Canvas
      shadows={shadows}
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={(st) => { stage.onCreated(st); st.gl.toneMappingExposure = v.exposure; }}
      camera={{ position: [0, 30, 40], fov: 40, near: 0.3, far: 700 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <DeferredEnv k={v.id}><FormerSet bg={v.envBg} formers={v.formers} /></DeferredEnv>
      </Suspense>
      <fog attach="fog" args={[v.fog.color, v.fog.near, v.fog.far]} />
      <hemisphereLight args={[v.hemi.sky, v.hemi.ground, v.hemi.intensity]} />
      <directionalLight ref={sun} position={[v.sun.pos[0] * 0.55, Math.max(v.sun.pos[1], 46), v.sun.pos[2] * 0.55]} intensity={v.sun.intensity} color={v.sun.color} castShadow={shadows}
        shadow-mapSize-width={2048} shadow-mapSize-height={2048} shadow-camera-left={-36} shadow-camera-right={36} shadow-camera-top={36} shadow-camera-bottom={-36}
        shadow-camera-near={5} shadow-camera-far={140} shadow-bias={-0.0005} shadow-normalBias={0.04} />
      {/* cool counter-light (concept: warm floods vs. cool dusk sky) so the shadow side of the cars still reads */}
      <directionalLight position={[-v.sun.pos[0] * 0.6, 18, -v.sun.pos[2] * 0.6]} intensity={v.neon ? 0.5 : 0.9} color={v.neon ? '#7a5cff' : '#7d9cff'} />
      <Driver source={source} world={world} fx={fx} debris={debris} cfgs={cfgs} v={v} onEvent={onEventRef} silent={muted || lite} timeScale={timeScale} reduced={stage.reducedMotion} />
      <Venue v={v} obstacles={obstacles} low={initialLow || lite} crowd={{ bus: world.bus, seed, teamColors, muted, lite }} />
      {patches.length > 0 && <Patches list={patches} v={v} />}
      <ShrinkWall world={world} />
      {cfgs.map((c, i) => (
        <Car key={i} slot={i} cfg={c} world={world} v={v} fx={fx} selected={follow === i} teamRing={teamMode ? teamColor(source.participants[i].team) : null} shadows={shadows} onSelect={onSelect} />
      ))}
      <Wheels cfgs={cfgs} world={world} />
      <SkidMarks handle={skidHandle} color={v.id === 'asphalt' ? '#050506' : v.id === 'ice' ? '#a8c8e8' : v.id === 'dunes' ? '#7a5228' : '#120a04'} timeScale={timeScale} />
      <Debris handle={debris} timeScale={timeScale} />
      <Particles ref={fx.spray} max={1800} map={puff} timeScale={timeScale} floor={0.05} renderOrder={8} />
      <Particles ref={fx.smoke} max={900} map={puff} timeScale={timeScale} renderOrder={9} />
      <Particles ref={fx.fire} max={900} map={dot} additive hot={1} timeScale={timeScale} renderOrder={10} />
      <Particles ref={fx.sparks} max={1600} map={dot} additive stretch={0.04} hot={1} floor={0.03} timeScale={timeScale} renderOrder={11} />
      <Director mode={camera} follow={follow} world={world} n={n} reduced={stage.reducedMotion} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 0.5, 0]} minDistance={4} maxDistance={70} maxPolarAngle={1.45} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: v.bloom, luminanceThreshold: 0.88, luminanceSmoothing: 0.15 }} vignette={{ offset: 0.3, darkness: 0.6 }} />}
      {/* screen variant compiled with ACES = exactly the low-quality (no composer) programs, so an auto-downgrade finds them ready */}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true, screenToneMapping: THREE.ACESFilmicToneMapping } : { screen: true, offscreen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
    </Canvas>
  );
}

export default SmashStage;
