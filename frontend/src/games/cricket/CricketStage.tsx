/**
 * ProxPlay Cricket 3D stage: a floodlit night oval with a glowing composite pitch, two android cricketers
 * animated per ball (run up, delivery, shot, ball flight, stumps shattering), hovering fielder drones and the shared
 * stadium + robot audience. Everything is driven by server frames (ball clock, delivery, shot, outcome, flight) and
 * events; nothing is decided here.
 */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import {
  BALL_SEC, CRICKET_GLOBAL_OFFSET, CricketGlobal as CG, CricketPhase, CricketField as F, DELIVERIES, IMPACT_SEC, LAND_SEC, OUTCOMES, RELEASE_SEC, SHOTS,
  type CricketLoadout, type GameEvent,
} from '@vortrix/sim';
import { Stage, type StageApi } from '../../three/Stage';
import { ScreenToneMapping, SmoothDowngrade, Warmup } from '../../three/warmup';
import { BloomVignette } from '../../three/post';
import { useDeviceProfile } from '../../three/env';
import { glowTex } from '../../three/materials';
import { battleAudio } from '../../three/battle/audio';
import { useDisposeLater } from '../common/dispose';
import { DeferredEnv, FormerSet } from '../common/env';
import { Particles, dotTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import type { GameSource } from '../common/source';
import { createCrowdBus, matchSeed, type CrowdBus } from '../common/stadium';
import { lerpPose, smooth, zeroPose, type AndroidKit, type Pose } from './android';
import { makeCricketer, makeBat, releaseCricketerMaterials, type Cricketer } from './cricketer';
import { crAccent, crField, crGlobal } from './frames';
import { cricketLook, type CricketLook } from './look';
import { CricketVenue, emptyScreen, type VenueFx } from './CricketVenue';
import { Fielders, cheerPose, runCycle, slumpPose } from './fielders';

export { CRICKET_CAMERAS } from '../cameras';

/* ---------------------------------------------------------------- field geometry (metres) */
const BAT_X = 9.3;        // batter's crease position
const STUMP_X = 10.06;    // stumps at each end (±)
const BOWL_MARK = -19;    // top of the run up
const ROPE_R = 40;        // boundary rope radius
const RELEASE = new THREE.Vector3(-10.1, 2.25, 0.35);

interface World {
  frame: number[]; ok: boolean; t: number; rate: number; bus: CrowdBus;
  shake: number; ballPos: THREE.Vector3; ballVis: boolean; ballSpeed: number;
  /** current ball identity (innings * 1000 + ball) and its derived flight */
  key: number; flight: Flight | null;
  players: (Cricketer | null)[];
  ended: boolean;
  /** live samples (world.frame is what the 3D shows: live, or the replayed ball) */
  live: number[];
  /** seconds since the current ball's impact (keeps running while the frame holds between balls) */
  post: number; postKey: number;
  replay: { key: number; t: number; end: number; speed: number } | null;
  snap: { key: number; frame: number[] } | null;
  replayed: Set<number>; skip: boolean; pausedPlayer: boolean;
  winner: number | null;
}

/* ---------------------------------------------------------------- ball flight model (pure function of the frame) */
interface Flight {
  delivery: number; shot: number; outcome: number; dir: number; dist: number;
  bounceX: number; arriveY: number; arriveZ: number; loop: number;
  land: THREE.Vector3; apex: number; kind: 'stumps' | 'keeper' | 'air' | 'ground' | 'six';
}
const bounceT = (fl: Flight) => RELEASE_SEC + (IMPACT_SEC - RELEASE_SEC) * (fl.bounceX + 10.1) / (BAT_X + 10.1) * 0.92;
const DELIV_SHAPE: Record<string, [number, number, number, number]> = {
  // bounce x, arrival height at the bat, arrival z (line), loop height
  yorker: [8.7, 0.12, 0.05, 0.4], bouncer: [0.8, 1.7, 0.1, 0.6], slower: [4.6, 0.7, 0.05, 1.6], good_length: [4.4, 0.78, 0.0, 0.7], wide_line: [4.6, 0.72, -1.15, 0.7],
};
function flightOf(f: number[]): Flight | null {
  const d = crGlobal(f, CG.Delivery);
  if (d < 0) return null;
  const shape = DELIV_SHAPE[DELIVERIES[d]] ?? DELIV_SHAPE.good_length;
  const shot = crGlobal(f, CG.Shot), outcome = crGlobal(f, CG.Outcome);
  const dir = crGlobal(f, CG.Dir), dist = crGlobal(f, CG.Dist);
  const fl: Flight = { delivery: d, shot, outcome, dir, dist, bounceX: shape[0], arriveY: shape[1], arriveZ: shape[2], loop: shape[3], land: new THREE.Vector3(), apex: 0, kind: 'ground' };
  if (outcome < 0) return fl;
  const o = OUTCOMES[outcome];
  const ox = BAT_X, oz = fl.arriveZ;
  const ux = -Math.cos(dir), uz = Math.sin(dir);
  if (o === 'wicket' && (dist < 1.2)) { fl.kind = 'stumps'; fl.land.set(STUMP_X, 0.45, 0); return fl; }
  if (o === 'wicket' && Math.abs(Math.abs(dir) - Math.PI) < 0.5 && dist < 12) { fl.kind = 'keeper'; fl.land.set(STUMP_X + 5.5, 1.1, uz * 3); fl.apex = 1.4; return fl; }
  if (o === '6') {
    const r = ROPE_R + 4 + (dist - 72) * 0.35;
    const t = rayCircle(ox, oz, ux, uz, r);
    fl.kind = 'six'; fl.land.set(ox + ux * t, 3 + (dist - 72) * 0.12, oz + uz * t); fl.apex = 16 + (dist - 72) * 0.35; return fl;
  }
  if (o === '4') {
    const t = rayCircle(ox, oz, ux, uz, ROPE_R - 0.4);
    fl.kind = 'ground'; fl.land.set(ox + ux * t, 0.1, oz + uz * t); fl.apex = SHOTS[shot] === 'loft' ? 7 : 0.6; return fl;
  }
  const w = Math.min(36, dist * 0.55);
  fl.land.set(ox + ux * w, o === 'wicket' ? 1.6 : 0.1, oz + uz * w);
  fl.kind = o === 'wicket' ? 'air' : SHOTS[shot] === 'loft' || SHOTS[shot] === 'slog' ? 'air' : 'ground';
  fl.apex = o === 'wicket' ? 6 + dist * 0.18 : fl.kind === 'air' ? 4 + dist * 0.12 : 0.5;
  return fl;
}
function rayCircle(ox: number, oz: number, ux: number, uz: number, r: number) {
  const b = ox * ux + oz * uz, c = ox * ox + oz * oz - r * r;
  return -b + Math.sqrt(Math.max(0, b * b - c));
}
/** ball position at ball clock tl; returns false when the ball is not in play */
function ballAt(fl: Flight, tl: number, out: THREE.Vector3): boolean {
  const tb = bounceT(fl);
  if (tl < RELEASE_SEC) return false;
  if (tl < tb) {
    const u = (tl - RELEASE_SEC) / (tb - RELEASE_SEC);
    out.set(RELEASE.x + (fl.bounceX - RELEASE.x) * u, RELEASE.y * (1 - u) + fl.loop * 4 * u * (1 - u) * 0.6, RELEASE.z + (fl.arriveZ * 0.6 - RELEASE.z) * u);
    return true;
  }
  if (tl < IMPACT_SEC || fl.outcome < 0) {
    const u = Math.min(1.4, (tl - tb) / Math.max(0.05, IMPACT_SEC - tb));
    out.set(fl.bounceX + (BAT_X - fl.bounceX) * u, fl.arriveY * Math.sin(Math.min(1, u) * Math.PI * 0.5) + (u > 1 ? 0 : 0), fl.arriveZ * 0.6 + (fl.arriveZ - fl.arriveZ * 0.6) * u);
    return true;
  }
  const end = fl.kind === 'stumps' ? IMPACT_SEC + 0.14 : fl.kind === 'keeper' ? IMPACT_SEC + 0.45 : LAND_SEC;
  const u = Math.min(1, (tl - IMPACT_SEC) / (end - IMPACT_SEC));
  const sx = BAT_X, sy = fl.arriveY + 0.15, sz = fl.arriveZ;
  if (fl.kind === 'ground') {
    const e = 1 - (1 - u) * (1 - u); // decelerating roll
    out.set(sx + (fl.land.x - sx) * e, Math.max(0.12, (sy * (1 - u)) + Math.abs(Math.sin(u * Math.PI * 2.5)) * fl.apex * (1 - u)), sz + (fl.land.z - sz) * e);
  } else {
    out.set(sx + (fl.land.x - sx) * u, sy + (fl.land.y - sy) * u + fl.apex * 4 * u * (1 - u), sz + (fl.land.z - sz) * u);
  }
  if (tl > end + 0.6 && fl.kind !== 'six') return false;
  return tl < BALL_SEC + 0.01;
}

/* ---------------------------------------------------------------- stumps (both ends) */
function Stumps({ world, end }: { world: World; end: 1 | -1 }) {
  const mats = useMemo(() => ({
    wood: new THREE.MeshPhysicalMaterial({ color: '#ece6d6', roughness: 0.35, metalness: 0.15, clearcoat: 0.7 }),
    led: new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff4d3a').multiplyScalar(0.6), toneMapped: false }),
    bail: new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff4d3a').multiplyScalar(0.5), toneMapped: false }),
    wave: new THREE.MeshBasicMaterial({ map: ringTex(), color: new THREE.Color('#ff7a5a').multiplyScalar(2), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }),
  }), []);
  useDisposeLater(() => { Object.values(mats).forEach((m) => m.dispose()); }, [mats]);
  const stumps = useRef<(THREE.Group | null)[]>([]);
  const bails = useRef<(THREE.Mesh | null)[]>([]);
  const wave = useRef<THREE.Mesh>(null);
  useFrame((state) => {
    if (!world.ok) return;
    const f = world.frame;
    const tl = crGlobal(f, CG.BallClock);
    const fl = world.flight;
    const broken = end === 1 && fl && fl.outcome >= 0 && OUTCOMES[fl.outcome] === 'wicket' && fl.kind === 'stumps' && crGlobal(f, CG.Phase) === CricketPhase.Ball;
    const k = broken ? Math.max(0, tl - (IMPACT_SEC + 0.14)) : 0;
    const t = state.clock.elapsedTime;
    // zing bails + stump tops flash red once the wicket is broken
    const flash = k > 0 ? (Math.sin(t * 24) > 0 ? 4.5 : 1.2) : 0.6;
    mats.led.color.setRGB(1, 0.3, 0.22).multiplyScalar(flash);
    mats.bail.color.setRGB(1, 0.3, 0.22).multiplyScalar(k > 0 ? flash : 0.5);
    for (let i = 0; i < 3; i++) {
      const s = stumps.current[i]; if (!s) continue;
      const z = (i - 1) * 0.115;
      const fall = Math.min(1, k * 2.5);
      if (k > 0 && i === 1) {
        // the middle stump cartwheels back towards the keeper
        const tt = Math.min(1.3, k);
        s.position.set(end * STUMP_X + tt * 3.6, Math.max(0, tt * 3.2 - 4.9 * tt * tt), 0.05 * tt);
        s.rotation.set(0.3 * tt, 0, -end * tt * 11);
      } else {
        s.position.set(end * STUMP_X + (k > 0 ? smooth(fall) * 0.35 * (1 + i * 0.3) : 0), 0, z + (k > 0 ? (i - 1) * 0.3 * smooth(fall) : 0));
        s.rotation.set((i - 1) * 0.6 * smooth(fall), 0, -end * 1.1 * smooth(fall) * (0.6 + 0.3 * i));
      }
    }
    for (let i = 0; i < 2; i++) {
      const b = bails.current[i]; if (!b) continue;
      const z = (i - 0.5) * 0.115;
      if (k > 0) {
        const tt = Math.min(1.6, k);
        b.position.set(end * STUMP_X + tt * 3.2, 0.73 + tt * 4.5 - 4.9 * tt * tt * 0.9, z + (i - 0.5) * tt * 3);
        if (b.position.y < 0.03) b.position.y = 0.03;
        b.rotation.set(Math.PI / 2 + tt * 9 * (i ? 1 : -1), tt * 4, tt * 7);
      } else { b.position.set(end * STUMP_X, 0.73, z); b.rotation.set(Math.PI / 2, 0, 0); }
    }
    if (wave.current) {
      const u = k / 0.7;
      wave.current.visible = k > 0 && u < 1;
      wave.current.scale.setScalar(0.5 + u * 9);
      mats.wave.opacity = (1 - u) * (1 - u);
    }
  });
  return (
    <group>
      {[0, 1, 2].map((i) => (
        <group key={i} ref={(g) => { stumps.current[i] = g; }}>
          <mesh material={mats.wood} position-y={0.36} castShadow><cylinderGeometry args={[0.018, 0.018, 0.72, 10]} /></mesh>
          <mesh material={mats.led} position-y={0.69}><cylinderGeometry args={[0.021, 0.021, 0.05, 10]} /></mesh>
        </group>
      ))}
      {[0, 1].map((i) => (
        <mesh key={i} ref={(m) => { bails.current[i] = m; }} material={mats.bail}><capsuleGeometry args={[0.013, 0.09, 3, 8]} /></mesh>
      ))}
      <mesh ref={wave} material={mats.wave} position={[end * STUMP_X, 0.05, 0]} rotation-x={-Math.PI / 2} scale={0.0001}><planeGeometry args={[2, 2]} /></mesh>
    </group>
  );
}
let RING: THREE.Texture | null = null;
function ringTex() {
  if (RING) return RING;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 20, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.72, 'rgba(255,255,255,0.15)'); gr.addColorStop(0.9, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  RING = new THREE.CanvasTexture(c);
  return RING;
}

/* ---------------------------------------------------------------- the two players */
function loadoutOf(p: { loadout: unknown }, i: number): CricketLoadout {
  const l = (p.loadout ?? {}) as Partial<CricketLoadout>;
  return { kit: (l.kit ?? 'striker') as CricketLoadout['kit'], colorPrimary: l.colorPrimary ?? ['#2478FF', '#FF632D'][i % 2], colorSecondary: l.colorSecondary ?? '#1A1F2A', name: l.name ?? `Player ${i + 1}` };
}

const P = { stance: zeroPose(), a: zeroPose(), b: zeroPose() };
function batStance(p: Pose) {
  Object.assign(p, zeroPose(), { y: -0.12, lean: 0.42, twist: -0.25, head: -0.18, headTurn: 0.95, lhip: 0.42, lknee: 0.7, rhip: 0.36, rknee: 0.62, lhab: 0.12, rhab: 0.12, lsh: 0.55, lab: 0.15, lel: 0.7, rsh: 0.45, rab: 0.05, rel: 0.8 });
  return p;
}
function batShotPose(shot: string, p: Pose) {
  batStance(p);
  switch (shot) {
    case 'defend': Object.assign(p, { lean: 0.55, twist: 0, lhip: 0.75, lknee: 0.35, rhip: -0.1, rknee: 0.25, lsh: 0.95, rsh: 0.85, lel: 0.25, rel: 0.3, head: 0.25 }); break;
    case 'single': Object.assign(p, { lean: 0.45, twist: 0.35, lhip: 0.6, lknee: 0.4, lsh: 1.0, rsh: 0.9, lel: 0.35, rel: 0.4 }); break;
    case 'drive': Object.assign(p, { lean: 0.35, twist: 0.65, lhip: 0.85, lknee: 0.45, rhip: -0.25, rknee: 0.4, lsh: 2.2, rsh: 2.1, lel: 0.5, rel: 0.6, lab: 0.3, rab: 0.2, head: 0.1 }); break;
    case 'loft': Object.assign(p, { lean: -0.15, twist: 0.8, lhip: 0.5, lknee: 0.2, rhip: -0.2, rknee: 0.5, lsh: 2.8, rsh: 2.75, lel: 0.3, rel: 0.4, head: -0.35 }); break;
    default: Object.assign(p, { lean: 0.15, twist: 1.45, lhip: 0.3, lknee: 0.2, rhip: -0.3, rknee: 0.7, lsh: 1.5, rsh: 1.35, lab: 0.6, rab: 1.1, lel: 0.3, rel: 0.2, head: -0.2, side: -0.25 }); // slog
  }
  return p;
}
function batBacklift(p: Pose) {
  batStance(p);
  Object.assign(p, { twist: -0.75, lean: 0.25, lsh: -0.55, rsh: -0.9, lel: 1.2, rel: 1.4, lab: 0.35, rab: 0.25, lhip: 0.35, lknee: 0.3 });
  return p;
}
function Player({ slot, cfg, world, shadows }: { slot: number; cfg: CricketLoadout; world: World; shadows: boolean }) {
  const accent = crAccent(cfg, slot);
  const droid = useMemo(() => makeCricketer(cfg.kit as AndroidKit, { primary: cfg.colorPrimary, secondary: cfg.colorSecondary, accent }, 'hi', shadows), [cfg, accent, shadows]);
  const bat = useMemo(() => {
    const g = makeBat(accent, cfg.colorSecondary, shadows);
    g.rotation.set(0, 0, -0.95);
    return g;
  }, [accent, cfg.colorSecondary, shadows]);
  useEffect(() => {
    world.players[slot] = droid;
    droid.handR.add(bat);
    return () => { world.players[slot] = null; droid.handR.remove(bat); };
  }, [droid, bat, world, slot]);
  useDisposeLater(() => { releaseCricketerMaterials(); bat.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); }, [droid, bat]);
  const st = useMemo(() => ({ pose: zeroPose(), cur: zeroPose(), clock: slot * 3.1 }), [slot]);
  useFrame((_, rdt) => {
    if (!world.ok) return;
    const f = world.frame;
    const role = crField(f, slot, F.Role);
    const phase = crGlobal(f, CG.Phase);
    const tl = crGlobal(f, CG.BallClock);
    const inBall = phase === CricketPhase.Ball;
    const fl = world.flight;
    const p = st.pose;
    st.clock += rdt * Math.max(0.2, world.rate);
    const r = droid.root;
    // scale, not visibility: hidden objects are skipped by the shader warm up, the second bat would compile mid match
    bat.scale.setScalar(role === 1 ? 1 : 1e-4);
    droid.setOutfit(role === 1 ? 'bat' : 'field');
    if (role === 1) {
      // batter: stance → backlift → shot → follow through (→ short run for 1s and 2s)
      const shot = fl && fl.shot >= 0 ? SHOTS[fl.shot] : 'drive';
      let x = BAT_X, yaw = Math.PI + 0.95;
      if (!inBall || tl < 1.2) batStance(p);
      else if (tl < 1.58) lerpPose(batStance(P.a), batBacklift(P.b), smooth((tl - 1.2) / 0.38), p);
      else if (tl < 1.82) lerpPose(batBacklift(P.a), batShotPose(shot, P.b), smooth((tl - 1.58) / 0.24), p);
      else if (tl < 2.9) batShotPose(shot, p);
      else lerpPose(batShotPose(shot, P.a), batStance(P.b), smooth((tl - 2.9) / 0.6), p);
      const out = fl && fl.outcome >= 0 ? OUTCOMES[fl.outcome] : null;
      if (inBall && out === 'wicket' && tl > 2.1) { const k = smooth((tl - 2.1) / 0.5); p.head += 0.6 * k; p.lean += 0.25 * k; p.lsh *= 1 - k * 0.7; p.rsh *= 1 - k * 0.7; }
      if (inBall && (out === '1' || out === '2') && tl > 1.95) {
        const k = Math.min(1, (tl - 1.95) / 1.5);
        const go = Math.sin(k * Math.PI);
        x = BAT_X - go * (out === '2' ? 7 : 4.5);
        yaw = k < 0.5 ? Math.PI : 0;
        lerpPose(p, zeroPose(), Math.min(1, go * 2), p);
        runCycle(p, st.clock * 14, Math.min(1, go * 3));
      }
      let z = 0.32;
      const post = world.post;
      if (inBall && out === '6' && post > 0.75) {
        // bat raised to the crowd
        const k = smooth((post - 0.75) / 0.45);
        lerpPose(p, Object.assign(zeroPose(), { rsh: 2.95, lsh: 2.55, rel: 0.15, lel: 0.6, rab: 0.25, lab: 0.2, head: -0.35, lean: -0.08, y: Math.abs(Math.sin(st.clock * 5)) * 0.05 }), k, p);
        yaw = Math.PI + 0.95 * (1 - k);
      } else if (inBall && out === '4' && post > 0.9) {
        const k = smooth((post - 0.9) / 0.3);
        lerpPose(p, Object.assign(zeroPose(), { lsh: 2.1 + 0.35 * Math.sin(st.clock * 9), lel: 1.7, rsh: 0.4, rel: 0.6, head: -0.2 }), k, p);
      } else if (inBall && out === 'wicket' && post > 1.2) {
        // the long walk back to the dugout
        const w = post - 1.2;
        Object.assign(p, zeroPose(), { head: 0.55, lean: 0.12, rsh: 0.15, lsh: 0.05 });
        runCycle(p, st.clock * 6.5, 0.38);
        z = 0.32 + Math.min(34, w * 1.25); x = BAT_X - Math.min(4, w * 0.4); yaw = -Math.PI / 2;
      }
      r.position.set(x, 0, z);
      r.rotation.y = yaw;
      if (!inBall) { p.y += Math.sin(st.clock * 1.6) * 0.01; p.headTurn = 0.9; }
    } else if (role === 2) {
      // bowler: run up → bound → windmill delivery → follow through → walk back to the mark
      let x = BOWL_MARK, yaw = 0;
      Object.assign(p, zeroPose());
      if (inBall) {
        if (tl < 0.12) { /* at the mark */ }
        else if (tl < 0.98) { const u = (tl - 0.12) / 0.86; x = BOWL_MARK + (-11.4 - BOWL_MARK) * (u * u * 0.4 + u * 0.6); runCycle(p, tl * 15, Math.min(1, u * 3)); p.lsh += 0.2; }
        else if (tl < 1.5) {
          const u = (tl - 0.98) / 0.52;
          x = -11.4 + 2.6 * smooth(u);
          p.lean = -0.2 + 0.85 * smooth(u); p.lhip = 0.9 - 0.4 * u; p.lknee = 0.5 - 0.4 * u; p.rhip = -0.6 + 0.9 * smooth(u); p.rknee = 0.6;
          p.lsh = Math.PI * 0.9 - 2.4 * smooth(u); p.lel = 0.2;
          p.rsh = -0.4 - (2 * Math.PI - 0.6) * smooth(Math.min(1, u * 1.15)); p.rel = 0.05; p.y = 0.12 * Math.sin(u * Math.PI) - 0.04;
          p.twist = -0.6 + 1.2 * smooth(u);
        } else if (tl < 2.3) {
          const u = (tl - 1.5) / 0.8;
          x = -8.8 + 0.6 * smooth(u); p.lean = 0.6 * (1 - u) + 0.1; p.rsh = 0.6 * (1 - u); p.lsh = -0.5 * (1 - u); p.lknee = 0.3; p.rknee = 0.2; p.twist = 0.6 * (1 - u);
        } else {
          const u = smooth((tl - 2.3) / 1.3);
          x = -8.2 + (BOWL_MARK + 8.2) * u; yaw = Math.PI * Math.min(1, (tl - 2.3) * 5) * (u < 0.97 ? 1 : 0);
          runCycle(p, tl * 12, 0.55);
        }
      } else { p.y += Math.sin(st.clock * 1.4) * 0.01; p.lsh = 0.15; p.rsh = 0.1; }
      const bout = inBall && fl && fl.outcome >= 0 ? OUTCOMES[fl.outcome] : null;
      let bz = 0.55;
      if (bout === 'wicket' && world.post > 0.35) {
        // sprint to the team, arms up
        const k = Math.min(1, (world.post - 0.35) / 1.1);
        x = -8.2 + 5.6 * smooth(k); bz = 0.55 + 1.1 * smooth(k); yaw = 0;
        Object.assign(p, zeroPose());
        if (k < 1) runCycle(p, st.clock * 13, 0.8);
        cheerPose(p, st.clock, k < 1 ? 0.3 : 1);
      } else if (bout === '6' && world.post > 0.7) {
        Object.assign(p, zeroPose(), { lsh: 2.7, rsh: 2.7, lel: 2.15, rel: 2.15, lab: 0.35, rab: 0.35, head: 0.35, lean: 0.1 });
        x = -8.2; yaw = 0;
      }
      r.position.set(x, 0, bz);
      r.rotation.y = yaw;
    } else {
      Object.assign(p, zeroPose(), { head: -0.3, lsh: -0.15, rsh: -0.15 });
      r.position.set(slot === 0 ? -6 : 6, 0, -22);
      r.rotation.y = Math.PI / 2;
    }
    if (world.ended && world.winner != null) {
      if (world.winner === slot) { Object.assign(p, zeroPose()); cheerPose(p, st.clock); if (role === 1) p.rsh = 3.0; } else slumpPose(p);
    }
    // ease toward the target pose (smooths discrete jumps between phases)
    lerpPose(st.cur, p, Math.min(1, rdt * 22), st.cur);
    droid.apply(st.cur);
  });
  return <primitive object={droid.root} />;
}

/* ---------------------------------------------------------------- ball + trail + fx driver */
const TRAIL = 28;
function Ball({ world, source, sparks, dust, onEvent, silent, fx }: { world: World; source: GameSource; sparks: React.RefObject<ParticlesHandle>; dust: React.RefObject<ParticlesHandle>; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>; silent: boolean; fx: VenueFx }) {
  const ball = useRef<THREE.Mesh>(null);
  const glow = useRef<THREE.Sprite>(null);
  const shadow = useRef<THREE.Mesh>(null);
  const b = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({ color: '#ff2d3a', emissive: new THREE.Color('#ff2030'), emissiveIntensity: 1.6, roughness: 0.3, metalness: 0.1 });
    const halo = new THREE.SpriteMaterial({ map: glowTex(), color: '#ff5a4a', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    const shadowMat = new THREE.MeshBasicMaterial({ map: glowTex(), color: '#000000', transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    // camera facing ribbon: two vertices per trail point
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL * 6), 3));
    tg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL * 6), 3));
    const idx: number[] = [];
    for (let i = 0; i < TRAIL - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    tg.setIndex(idx);
    const tm = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    const trail = new THREE.Mesh(tg, tm); trail.frustumCulled = false;
    return { mat, halo, shadowMat, tg, tm, trail };
  }, []);
  useDisposeLater(() => { b.mat.dispose(); b.halo.dispose(); b.shadowMat.dispose(); b.tg.dispose(); b.tm.dispose(); }, [b]);
  const hist = useMemo(() => ({ pts: Array.from({ length: TRAIL }, () => new THREE.Vector3()), n: 0, last: new THREE.Vector3(), fired: new Set<string>(), bounced: -1, rp: null as unknown }), []);
  const v = useMemo(() => ({ a: new THREE.Vector3(), c: new THREE.Color(), d: new THREE.Vector3(), e: new THREE.Vector3() }), []);
  const camera = useThree((st) => st.camera);
  useFrame(() => {
    // events: crowd + fx at the right moments (ball events arrive at the ball start, effects fire at impact)
    for (const e of source.drainEvents()) {
      onEvent.current?.(e);
      if (e.type === 'end') {
        const w = e.winner as number | null;
        world.ended = true;
        world.winner = w;
        world.bus.cue('victory', 1, w == null ? undefined : source.participants[w]?.team ?? w);
      } else if (e.type === 'innings_start' || e.type === 'super_start') world.bus.cue('applause', 0.6);
    }
    if (!world.ok) return;
    const f = world.frame;
    const tl = crGlobal(f, CG.BallClock);
    const key = crGlobal(f, CG.Innings) * 1000 + crGlobal(f, CG.Ball);
    const inBall = crGlobal(f, CG.Phase) === CricketPhase.Ball;
    if (key !== world.key || !world.flight || (world.flight.outcome < 0 && crGlobal(f, CG.Outcome) >= 0) || (world.flight.delivery < 0)) {
      if (key !== world.key) hist.n = 0;
      world.key = key;
      world.flight = flightOf(f);
    }
    const fl = world.flight;
    if (world.replay !== hist.rp) { hist.rp = world.replay; hist.n = 0; }
    // dust puff where the ball pitches
    if (fl && inBall && fl.delivery >= 0 && hist.bounced !== key) {
      const tb = bounceT(fl);
      if (tl >= tb && tl < tb + 0.4) {
        hist.bounced = key;
        dust.current?.emit({ n: 26, x: fl.bounceX, y: 0.05, z: fl.arriveZ * 0.6, jitter: 0.15, spread: 1.3, up: 0.9, life: 1.1, lifeVar: 0.4, size: 0.1, size1: 0.45, gravity: 0.4, drag: 3, color: v.c.set('#c9b38a'), colorVar: 0.15, alpha: 0.45 });
      }
    }
    if (world.replay && hist.bounced === key && tl < 1.3) hist.bounced = -1;
    const vis = !!fl && inBall && ballAt(fl, tl, v.a);
    world.ballVis = vis;
    if (vis) { world.ballSpeed = v.a.distanceTo(world.ballPos) / Math.max(1e-3, 1 / 60); world.ballPos.copy(v.a); }
    if (ball.current) { ball.current.visible = vis; ball.current.position.copy(world.ballPos); }
    if (glow.current) { glow.current.visible = vis; glow.current.position.copy(world.ballPos); }
    if (shadow.current) {
      const h = world.ballPos.y;
      shadow.current.visible = vis && h < 25;
      shadow.current.position.set(world.ballPos.x, 0.03, world.ballPos.z);
      shadow.current.scale.setScalar(1 + h * 0.25);
      b.shadowMat.opacity = 0.6 / (1 + h * 0.35);
    }
    // trail
    if (vis) {
      if (hist.n === 0 || hist.pts[0].distanceToSquared(world.ballPos) > 0.02) {
        for (let i = TRAIL - 1; i > 0; i--) hist.pts[i].copy(hist.pts[i - 1]);
        hist.pts[0].copy(world.ballPos); hist.n = Math.min(TRAIL, hist.n + 1);
      }
    } else hist.n = Math.max(0, hist.n - 1);
    const pa = b.tg.getAttribute('position') as THREE.BufferAttribute, ca = b.tg.getAttribute('color') as THREE.BufferAttribute;
    for (let i = 0; i < TRAIL; i++) {
      const p = hist.pts[Math.min(i, Math.max(0, hist.n - 1))];
      const pn = hist.pts[Math.max(0, Math.min(i - 1, hist.n - 1))], pp = hist.pts[Math.min(i + 1, Math.max(0, hist.n - 1))];
      v.d.subVectors(pn, pp);
      v.e.subVectors(camera.position, p);
      v.d.cross(v.e);
      const l = v.d.length();
      const w = 0.05 * (1 - i / TRAIL);
      if (l > 1e-6) v.d.multiplyScalar(w / l); else v.d.set(0, w, 0);
      pa.setXYZ(i * 2, p.x + v.d.x, p.y + v.d.y, p.z + v.d.z);
      pa.setXYZ(i * 2 + 1, p.x - v.d.x, p.y - v.d.y, p.z - v.d.z);
      const k = i < hist.n ? Math.pow(1 - i / TRAIL, 1.6) * 1.3 : 0;
      ca.setXYZ(i * 2, k, k * 0.5, k * 0.38); ca.setXYZ(i * 2 + 1, k, k * 0.5, k * 0.38);
    }
    pa.needsUpdate = true; ca.needsUpdate = true;
    b.trail.visible = hist.n > 1;
    // one shot fx per ball
    if (fl && fl.outcome >= 0 && inBall) {
      const o = OUTCOMES[fl.outcome];
      const team = (s: number) => source.participants[s]?.team ?? s;
      const batter = crGlobal(f, CG.Batter), bowler = crGlobal(f, CG.Bowler);
      const once = (tag: string, at: number, fn: () => void) => { const k = `${key}:${tag}`; if (tl >= at && tl < at + 0.6 && !hist.fired.has(k)) { hist.fired.add(k); fn(); } };
      once('hit', IMPACT_SEC, () => {
        if (o !== 'wicket' || fl.kind !== 'stumps') {
          v.a.set(BAT_X, fl.arriveY + 0.2, fl.arriveZ);
          sparks.current?.emit({ n: o === '6' || o === '4' ? 60 : 18, x: v.a.x, y: v.a.y, z: v.a.z, spread: o === '6' ? 7 : 3, up: 1, life: 0.4, size: 0.04, gravity: 5, drag: 1.5, color: v.c.set('#ffe0b0'), colorVar: 0.3 });
          if (!silent && fl.shot >= 0 && SHOTS[fl.shot] !== 'defend') battleAudio.impact(o === '6' ? 0.9 : 0.45, 1);
        }
        if (o === '6') { world.bus.cue('cheer', 1, team(batter)); world.shake = 0.5; source.slowmo(0.4, 0.8); fx.flash = 1; fx.flashRow = 5; }
        else if (o === '4') { world.bus.cue('cheer', 0.7, team(batter)); fx.flash = 0.8; fx.flashRow = 6; }
        else if (o === 'wicket') { world.bus.cue('gasp', 0.9); fx.flash = 1; fx.flashRow = 7; }
      });
      once('stumps', IMPACT_SEC + 0.14, () => {
        if (o === 'wicket' && fl.kind === 'stumps') {
          sparks.current?.emit({ n: 140, x: STUMP_X, y: 0.6, z: 0, spread: 6, up: 2.5, life: 0.9, size: 0.05, gravity: 7, drag: 1, color: v.c.set('#ff6a4a'), colorVar: 0.4 });
          world.shake = 0.8;
          source.slowmo(0.3, 0.9);
          if (!silent) battleAudio.ko();
        }
      });
      once('land', LAND_SEC, () => {
        if (o === 'wicket') world.bus.cue('cheer', 0.85, team(bowler));
        if (o === '6' || o === 'wicket') {
          // pyro: shells burst over the roof all around the bowl
          for (let k = 0; k < (o === '6' ? 7 : 4); k++) {
            const a = (k / 7) * Math.PI * 2 + key * 0.7, r = 70;
            const c = k % 2 ? '#ffd27a' : o === '6' ? crAccentGlobal : '#ff5a5a';
            sparks.current?.emit({ n: 70, x: Math.cos(a) * r, y: 44 + (k % 3) * 6, z: Math.sin(a) * r, spread: 14, up: 2, life: 1.8, lifeVar: 0.5, size: 0.55, gravity: 3, drag: 1.2, color: v.c.set(c), colorVar: 0.25 });
          }
        }
        if (o === '6') {
          sparks.current?.emit({ n: 120, x: fl.land.x, y: fl.land.y + 1, z: fl.land.z, spread: 8, up: 4, life: 1.2, size: 0.07, gravity: 4, drag: 0.8, color: v.c.set(crAccentGlobal), colorVar: 0.5 });
        }
        if (o === '4') sparks.current?.emit({ n: 50, x: fl.land.x, y: 0.4, z: fl.land.z, spread: 4, up: 2, life: 0.7, size: 0.05, gravity: 5, drag: 1, color: v.c.set('#bfe4ff') });
      });
      // last balls of a close chase: the crowd leans in
      const target = crGlobal(f, CG.Target);
      if (target > 0) {
        const needed = target - crField(f, batter, crGlobal(f, CG.Innings) >= 3 ? F.SuperRuns : F.Runs) + 0;
        const left = Math.max(1, (crGlobal(f, CG.Innings) >= 3 ? 1 : 12) - crGlobal(f, CG.Ball) + 1);
        world.bus.setTension(Math.max(0, Math.min(1, 1 - Math.abs(needed / left - 1.2) * 0.5)) * (left <= 6 ? 1 : 0.6));
      } else world.bus.setTension(0.15);
    }
  });
  return (
    <>
      <mesh ref={ball} material={b.mat} castShadow><sphereGeometry args={[0.11, 16, 12]} /></mesh>
      <sprite ref={glow} material={b.halo} scale={[0.9, 0.9, 1]} />
      <mesh ref={shadow} rotation-x={-Math.PI / 2} material={b.shadowMat} renderOrder={2}><circleGeometry args={[0.32, 20]} /></mesh>
      <primitive object={b.trail} />
    </>
  );
}
let crAccentGlobal = '#ffd27a';

/* ---------------------------------------------------------------- feeds the stadium video screens from the frame */
function ScreenFeed({ world, source, fx, names }: { world: World; source: GameSource; fx: VenueFx; names: string[] }) {
  useFrame(() => {
    if (!world.ok) return;
    const f = world.frame, sc = fx.screen;
    const innings = crGlobal(f, CG.Innings), phase = crGlobal(f, CG.Phase), tl = crGlobal(f, CG.BallClock);
    const batter = crGlobal(f, CG.Batter), bowler = crGlobal(f, CG.Bowler);
    const sup = innings >= 3;
    const balls = crGlobal(f, CG.Ball);
    const bowled = phase === CricketPhase.Ball && tl < 2.95 ? Math.max(0, balls - 1) : balls;
    const per = sup ? 1 : source.modeId === '1over' ? 6 : 12;
    sc.batSlot = batter; sc.batter = clean(names[batter]); sc.bowler = clean(names[bowler]);
    sc.runs = crField(f, batter, sup ? F.SuperRuns : F.Runs); sc.wkts = sup ? 0 : crField(f, batter, F.Wickets);
    sc.overs = `${Math.floor(bowled / 6)}.${bowled % 6}`;
    sc.target = crGlobal(f, CG.Target); sc.need = Math.max(0, sc.target - sc.runs); sc.left = Math.max(0, per - bowled);
    const o = crGlobal(f, CG.Outcome);
    const out = o >= 0 ? OUTCOMES[o] : null;
    if (world.ended || phase === CricketPhase.Ended) { sc.mode = 'result'; sc.headline = 'FULL TIME'; sc.sub = 'PROXPLAY CRICKET'; }
    else if (phase === CricketPhase.Ball && tl > IMPACT_SEC && (out === '6' || out === '4' || out === 'wicket')) sc.mode = out === '6' ? 'six' : out === '4' ? 'four' : 'wicket';
    else if (phase === CricketPhase.InningsBreak) { sc.mode = 'intro'; sc.headline = 'INNINGS BREAK'; sc.sub = `${sc.batter} ${sc.runs}/${sc.wkts}`; }
    else if (phase === CricketPhase.Intro) { sc.mode = 'intro'; sc.headline = 'PROXPLAY'; sc.sub = `${clean(names[0])}  V  ${clean(names[1])}`; }
    else sc.mode = 'score';
  });
  return null;
}
const clean = (n?: string) => (n ?? 'PLAYER').replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 16) || 'PLAYER';

/* ---------------------------------------------------------------- director cameras */
function Director({ mode, world, reduced, follow }: { mode: string; world: World; reduced: boolean; follow: number | null }) {
  const { camera, size } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const s = useMemo(() => ({ pos: new THREE.Vector3(-30, 6, 0), tgt: new THREE.Vector3(5, 1, 0), wp: new THREE.Vector3(), wt: new THREE.Vector3(), fov: 30, first: true, key: -1, cut: false, rp: null as unknown }), []);
  useFrame((state, rdt) => {
    const dt = Math.min(rdt, 0.05);
    const time = state.clock.elapsedTime;
    world.shake = Math.max(0, world.shake - dt * 1.5);
    if (mode === 'free' || !world.ok) return;
    const f = world.frame;
    const phase = crGlobal(f, CG.Phase);
    const tl = crGlobal(f, CG.BallClock);
    const portrait = size.width / size.height < 0.9;
    const fl = world.flight;
    let m = mode;
    if (m === 'auto') {
      if (phase !== CricketPhase.Ball) m = 'aerial';
      else if (tl < IMPACT_SEC + 0.15) m = 'end';
      else if (fl && fl.outcome >= 0 && (fl.kind === 'six' || fl.kind === 'air' || (fl.kind === 'ground' && fl.land.distanceTo(new THREE.Vector3(BAT_X, 0, 0)) > 14))) m = 'ball';
      else if (fl && fl.kind === 'stumps') m = 'stumps';
      else m = tl > 2.6 ? 'side' : 'end';
      const key = crGlobal(f, CG.Innings) * 1000 + crGlobal(f, CG.Ball);
      if (key !== s.key) { s.key = key; s.cut = true; }
    }
    let lambda = 3;
    if (world.replay && mode !== 'free') m = fl && (fl.kind === 'stumps' || fl.kind === 'keeper') ? 'rstumps' : 'rball';
    if (world.replay !== s.rp) { s.rp = world.replay; s.cut = true; }
    switch (m) {
      case 'rstumps': // replay: low, side on at the stumps
        s.wp.set(STUMP_X + 3.4, 0.75, -2.2); s.wt.set(STUMP_X - 0.3, 0.45, 0.1); s.fov = portrait ? 44 : 32; lambda = 6; break;
      case 'rball': { // replay: from the off side, tracking the ball
        const b = world.ballVis ? world.ballPos : s.tgt;
        s.wp.set(BAT_X - 4, 2.2 + Math.min(14, b.y * 0.45), 15 + Math.min(10, b.y * 0.3)); s.wt.copy(b); s.fov = portrait ? 56 : 36; lambda = 5; break;
      }
      case 'end': // long lens from behind the bowler's arm, the pitch stacked in the frame
        s.wp.set(-44, 11, 0.9); s.wt.set(2.5, 0.6, 0); s.fov = portrait ? 30 : 16.5; lambda = 4; break;
      case 'side': {
        const fx = follow != null && crField(f, follow, F.Role) === 2 ? -9 : BAT_X - 1;
        s.wp.set(fx - 3, 2.8, 14); s.wt.set(fx, 1.0, 0); s.fov = portrait ? 44 : 30; lambda = 2.5; break;
      }
      case 'ball': {
        const b = world.ballVis ? world.ballPos : s.tgt;
        const lx = fl ? fl.land.x : 0, lz = fl ? fl.land.z : 0;
        const dx = lx - BAT_X, dz = lz, dl = Math.hypot(dx, dz) || 1;
        s.wp.set(BAT_X - (dx / dl) * 9, 4 + Math.min(16, b.y * 0.55), -(dz / dl) * 9 + 2); s.wt.copy(b); s.fov = portrait ? 60 : 42; lambda = 3.5; break;
      }
      case 'stumps':
        s.wp.set(STUMP_X - 4, 1.2, 3.2); s.wt.set(STUMP_X, 0.5, 0); s.fov = 30; lambda = 4; break;
      case 'aerial': {
        const a = time * 0.05;
        s.wp.set(Math.cos(a) * 62, 34 + Math.sin(time * 0.07) * 6, Math.sin(a) * 62); s.wt.set(0, 2, 0); s.fov = portrait ? 66 : 48; lambda = 1; break;
      }
      default: s.wp.set(-44, 11, 0.9); s.wt.set(4, 0.6, 0); s.fov = 16;
    }
    const dc = import.meta.env.DEV ? (window as unknown as { __crCam?: { p: [number, number, number]; t: [number, number, number]; fov: number } }).__crCam : undefined;
    if (dc) { s.wp.set(...dc.p); s.wt.set(...dc.t); s.fov = dc.fov; lambda = 50; }
    if (s.first || (s.cut && !reduced)) { s.pos.copy(s.wp); s.tgt.copy(s.wt); s.first = false; s.cut = false; }
    s.pos.x = THREE.MathUtils.damp(s.pos.x, s.wp.x, lambda, dt); s.pos.y = THREE.MathUtils.damp(s.pos.y, s.wp.y, lambda, dt); s.pos.z = THREE.MathUtils.damp(s.pos.z, s.wp.z, lambda, dt);
    s.tgt.x = THREE.MathUtils.damp(s.tgt.x, s.wt.x, lambda * 1.6, dt); s.tgt.y = THREE.MathUtils.damp(s.tgt.y, s.wt.y, lambda * 1.6, dt); s.tgt.z = THREE.MathUtils.damp(s.tgt.z, s.wt.z, lambda * 1.6, dt);
    const k = reduced ? 0 : world.shake * world.shake * 0.12;
    cam.position.set(s.pos.x + Math.sin(time * 37) * k, s.pos.y + Math.sin(time * 41) * k, s.pos.z + Math.cos(time * 29) * k);
    cam.lookAt(s.tgt);
    const nf = THREE.MathUtils.damp(cam.fov, s.fov, 4, dt);
    if (Math.abs(nf - cam.fov) > 0.01) { cam.fov = nf; cam.updateProjectionMatrix(); }
  });
  return null;
}

/* ---------------------------------------------------------------- lights */
function Lights({ shadows, low, look }: { shadows: boolean; low: boolean; look: CricketLook }) {
  const key = useRef<THREE.DirectionalLight>(null);
  const fill = useRef<THREE.DirectionalLight>(null);
  const tgt = useMemo(() => { const o = new THREE.Object3D(); o.position.set(1, 0, 0); return o; }, []);
  useEffect(() => { if (key.current) key.current.target = tgt; if (fill.current) fill.current.target = tgt; }, [tgt]);
  const kd = new THREE.Vector3(...look.key.dir).normalize().multiplyScalar(60);
  const fd = new THREE.Vector3(...look.fill.dir).normalize().multiplyScalar(60);
  return (
    <>
      <primitive object={tgt} />
      <hemisphereLight args={[look.hemi.sky, look.hemi.ground, look.hemi.intensity]} />
      <directionalLight ref={key} position={[kd.x + 1, kd.y, kd.z]} intensity={look.key.intensity} color={look.key.color} castShadow={shadows}
        shadow-mapSize-width={low ? 1024 : 2048} shadow-mapSize-height={low ? 1024 : 2048} shadow-bias={-0.0003} shadow-normalBias={0.025} shadow-radius={3}
        shadow-camera-left={-24} shadow-camera-right={24} shadow-camera-top={14} shadow-camera-bottom={-14} shadow-camera-near={20} shadow-camera-far={110} />
      <directionalLight ref={fill} position={[fd.x + 1, fd.y, fd.z]} intensity={look.fill.intensity} color={look.fill.color} />
    </>
  );
}

/* ---------------------------------------------------------------- driver: sample the source each frame */
function Driver({ source, world, timeScale, reduced }: { source: GameSource; world: World; timeScale: { current: number }; reduced: boolean }) {
  useFrame((_, rdt) => {
    const dt = Math.min(rdt, 0.25);
    source.update(dt);
    markDriven(source);
    const L = world.live;
    world.ok = source.sample(L);
    world.t = source.t;
    world.rate = source.rate;
    if (!world.ok) { timeScale.current = source.rate; return; }
    const key = crGlobal(L, CG.Innings) * 1000 + crGlobal(L, CG.Ball);
    const tl = crGlobal(L, CG.BallClock), ph = crGlobal(L, CG.Phase), o = crGlobal(L, CG.Outcome);
    const out = o >= 0 ? OUTCOMES[o] : null;
    // remember sixes and wickets for the instant replay
    if (ph === CricketPhase.Ball && (out === '6' || out === 'wicket') && tl >= LAND_SEC + 0.35 && world.snap?.key !== key) world.snap = { key, frame: L.slice() };
    let r = world.replay;
    const pl = source as GameSource & { playing?: boolean };
    if (r && (key !== r.key || world.skip || r.t >= r.end)) {
      world.replayed.add(r.key); world.replay = r = null; world.skip = false;
      if (world.pausedPlayer) { pl.playing = true; world.pausedPlayer = false; }
    }
    if (!r && !reduced && world.snap && world.snap.key === key && !world.replayed.has(key) && ph === CricketPhase.Ball && tl >= BALL_SEC - 0.12 && !world.ended) {
      // replay only into a gap: a recorded match pauses locally, a live one waits for the decision window
      const canPause = !source.live && typeof pl.playing === 'boolean' && pl.playing;
      const stalled = source.live && (source.window != null || source.rate === 0);
      if (canPause || stalled) {
        if (canPause) { pl.playing = false; world.pausedPlayer = true; }
        world.replay = r = { key, t: IMPACT_SEC - 0.8, end: Math.min(BALL_SEC - 0.05, LAND_SEC + 0.5), speed: 0.42 };
      }
    }
    const F0 = world.frame;
    const src = r && world.snap ? world.snap.frame : L;
    F0.length = src.length;
    for (let i = 0; i < src.length; i++) F0[i] = src[i];
    if (r) {
      r.t += dt * r.speed;
      F0[CRICKET_GLOBAL_OFFSET + CG.BallClock] = r.t;
      world.post = Math.max(0, r.t - IMPACT_SEC);
      timeScale.current = r.speed;
    } else {
      if (key !== world.postKey) { world.postKey = key; world.post = 0; }
      if (ph === CricketPhase.Ball && tl >= IMPACT_SEC) world.post += dt * (source.rate || 1);
      timeScale.current = source.rate;
    }
  }, -1);
  return null;
}

/** REPLAY tag over the canvas, tap to skip back to live */
function ReplayBadge({ world }: { world: World }) {
  const [on, setOn] = useState(false);
  useEffect(() => { const id = window.setInterval(() => setOn(!!world.replay), 120); return () => window.clearInterval(id); }, [world]);
  if (!on) return null;
  return (
    <button type="button" onClick={() => { world.skip = true; }}
      className="absolute right-3 top-3 sm:top-4 z-10 flex items-center gap-2 bg-[#07090e]/85 border border-white/15 pl-2 pr-3 py-1.5 text-white pointer-events-auto"
      style={{ clipPath: 'polygon(8px 0, 100% 0, 100% 100%, 0 100%, 0 8px)' }}>
      <span className="grid place-items-center w-5 h-5 rounded-full bg-[#E04F5F] text-[11px] font-black animate-pulse">R</span>
      <span className="font-display font-black italic tracking-[0.12em] text-[14px]">REPLAY</span>
      <span className="text-[9px] tracking-[0.2em] text-[#8A93A3]">TAP TO SKIP</span>
    </button>
  );
}

/* ---------------------------------------------------------------- stage */
export function CricketStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#03060d' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/cricket.jpg" label="Lighting the oval…" />}>
      {(stage) => <CricketCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function CricketCanvas({ source, camera, follow, onEvent, muted = false, lite = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const shadows = !lite && !initialLow;
  const cfgs = useMemo(() => source.participants.slice(0, 2).map((p, i) => loadoutOf(p, i)), [source]);
  const colors = useMemo(() => cfgs.map((c, i) => crAccent(c, i)) as [string, string], [cfgs]);
  crAccentGlobal = colors[0];
  const world = useMemo<World>(() => ({
    frame: [], ok: false, t: 0, rate: 1, bus: createCrowdBus(), shake: 0, ballPos: new THREE.Vector3(), ballVis: false, ballSpeed: 0,
    key: -1, flight: null, players: [null, null], ended: false,
    live: [], post: 0, postKey: -1, replay: null, snap: null, replayed: new Set(), skip: false, pausedPlayer: false, winner: null,
  }), [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const seed = useMemo(() => matchSeed(source as GameSource & { replay?: { seed?: number } }), [source]);
  const sparks = useRef<ParticlesHandle>(null);
  const dust = useRef<ParticlesHandle>(null);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  useEffect(() => { battleAudio.muted = muted; }, [muted]);
  useEffect(() => {
    const unlock = () => battleAudio.unlock();
    window.addEventListener('pointerdown', unlock); window.addEventListener('keydown', unlock);
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, []);
  const formers = useMemo(() => [
    { intensity: 2.4, color: '#ffffff', position: [0, 30, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [40, 40, 1] as [number, number, number] },
    { intensity: 1.6, color: '#cfe0ff', position: [-40, 12, 0] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [30, 8, 1] as [number, number, number] },
    { intensity: 1.2, color: colors[0], position: [40, 10, 20] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [20, 6, 1] as [number, number, number] },
    { intensity: 1.2, color: colors[1], position: [10, 10, -40] as [number, number, number], scale: [20, 6, 1] as [number, number, number] },
  ], [colors]);
  const sparkTex = useMemo(() => dotTex(), []);
  const look = useMemo(() => cricketLook(source.venue), [source]);
  const fieldTeams = useMemo(() => cfgs.map((c, i) => ({ kit: c.kit, primary: c.colorPrimary, secondary: c.colorSecondary, accent: colors[i] })), [cfgs, colors]);
  const names = useMemo(() => source.participants.slice(0, 2).map((p, i) => p.name ?? `Player ${i + 1}`), [source]);
  const venueFx = useMemo<VenueFx>(() => ({ flash: 0, flashRow: 5, screen: emptyScreen(colors) }), [colors]);
  return (
    <>
    <Canvas
      shadows={shadows}
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [-34, 4.4, 1.6], fov: 17, near: 0.3, far: 1400 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <DeferredEnv k={`cricket-${look.id}`}><FormerSet bg={look.bg} formers={formers} /></DeferredEnv>
      </Suspense>
      <Driver source={source} world={world} timeScale={timeScale} reduced={stage.reducedMotion} />
      <Lights shadows={shadows} low={initialLow} look={look} />
      <CricketVenue look={look} bus={world.bus} seed={seed} teamColors={colors} names={names} low={initialLow} lite={lite} muted={muted} fx={venueFx} />
      <Stumps world={world} end={1} />
      <Stumps world={world} end={-1} />
      {cfgs.map((c, i) => <Player key={i} slot={i} cfg={c} world={world} shadows={shadows} />)}
      <Fielders world={world} teams={fieldTeams} shadows={shadows} low={initialLow || lite} />
      <Ball world={world} source={source} sparks={sparks} dust={dust} onEvent={onEventRef} silent={muted || lite} fx={venueFx} />
      <ScreenFeed world={world} source={source} fx={venueFx} names={names} />
      <Particles ref={sparks} max={low ? 500 : 1200} map={sparkTex} additive stretch={0.05} hot={1} floor={0.02} timeScale={timeScale} />
      <Particles ref={dust} max={low ? 160 : 320} map={sparkTex} floor={0.0} timeScale={timeScale} />
      <Director mode={camera} world={world} reduced={stage.reducedMotion} follow={follow} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[2, 1, 0]} minDistance={4} maxDistance={110} maxPolarAngle={1.45} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: look.bloom.intensity, luminanceThreshold: look.bloom.threshold, luminanceSmoothing: 0.2 }} vignette={{ offset: 0.3, darkness: 0.55 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
    <ReplayBadge world={world} />
    </>
  );
}

export default CricketStage;
