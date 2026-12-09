/** ProxPlay Knockout 3D stage: two procedural robot boxers driven by server frames + exchange events. */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { useDisposeLater } from '../common/dispose';
import {
  KNOCKOUT_FRAME_STRIDE as S, KnockoutAnim, KnockoutField as F, KnockoutGlobal as KG, KNOCKOUT_GLOBAL_OFFSET as GO, KnockoutPhase,
  type BoxerConfig, type BoxerFrame, type GameEvent,
} from '@vortrix/sim';
import { Stage, type StageApi } from '../../three/Stage';
import { ScreenToneMapping, SmoothDowngrade, Warmup } from '../../three/warmup';
import { BloomVignette } from '../../three/post';
import { useDeviceProfile } from '../../three/env';
import { glowTex } from '../../three/materials';
import { battleAudio } from '../../three/battle/audio';
import { DeferredEnv, FormerSet } from '../common/env';
import { Particles, dotTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import type { GameReplayPlayer, GameSource } from '../common/source';
import { CH, J, PUNCH_ANIMS, PUNCH_HAND, PUNCH_IMPACT, lerpPose, rigFor, samplePose } from './anim';
import { GLOVE_REACH, makeRobot, prebuildRobots, type RobotInstance } from './robot';
import { CORNER_COLORS, KnockoutVenue, RING_Y, ScreenFeed, koVenue } from './Ring';
import { createCrowdBus, matchSeed, type CrowdBus } from '../common/stadium';

export { KNOCKOUT_CAMERAS } from '../cameras';

interface World {
  frame: number[]; ok: boolean; t: number; rate: number; shake: number; excite: { current: number }; bus: CrowdBus; ended: boolean;
  /** latest heavy moment (for camera cuts) */
  impactAt: number; impactSlot: number; koCam: number; koSlot: number;
  /** hit-stop: seconds left of frozen fighter poses after a heavy blow */
  hold: number;
  robots: (RobotInstance | null)[];
}

function loadoutOf(p: { loadout: unknown }, i: number): BoxerConfig {
  const l = (p.loadout ?? {}) as Partial<BoxerConfig>;
  return { frame: (l.frame ?? 'slugger') as BoxerFrame, colorPrimary: l.colorPrimary ?? CORNER_COLORS[i % 2], colorSecondary: l.colorSecondary ?? '#252B36', name: l.name ?? `Boxer ${i + 1}` };
}

export function glowColorFor(cfg: BoxerConfig, slot: number) {
  const c = new THREE.Color(cfg.colorPrimary);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  if (hsl.s < 0.25) { const c2 = new THREE.Color(cfg.colorSecondary); c2.getHSL(hsl); if (hsl.s < 0.25) return new THREE.Color(CORNER_COLORS[slot % 2]); return c2; }
  return c.setHSL(hsl.h, Math.min(1, hsl.s * 1.1), Math.max(0.5, hsl.l));
}

/* ---------------------------------------------------------------- reach IK (shoulder aim + elbow law-of-cosines + lunge) */
const sm = (a: number, b: number, x: number) => { const u = Math.max(0, Math.min(1, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
const newIk = () => ({ t: new THREE.Vector3(), s: new THREE.Vector3(), g: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3(), q: new THREE.Quaternion(), pq: new THREE.Quaternion(), pqi: new THREE.Quaternion(), tq: new THREE.Quaternion(), fwd: new THREE.Vector3() });
type Ik = ReturnType<typeof newIk>;
function ikReach(r: RobotInstance, opp: RobotInstance, hand: -1 | 1, body: boolean, w: number, anim: KnockoutAnim, k: Ik) {
  const d = r.dims;
  const sh = r.bones[hand < 0 ? J.shL : J.shR], el = r.bones[hand < 0 ? J.elL : J.elR];
  if (body) opp.chestPos(k.t); else opp.headPos(k.t);
  r.root.updateMatrixWorld(true);
  sh.getWorldPosition(k.s);
  const a = d.ua, b = d.fa + GLOVE_REACH * d.glove;
  const maxReach = (a + b) * 0.985;
  let dist = k.s.distanceTo(k.t);
  // lunge the whole body in when the target is out of reach (never stretch the arm)
  if (dist > maxReach) {
    const lunge = Math.min(0.28, dist - maxReach) * w;
    k.fwd.set(1, 0, 0).applyQuaternion(r.root.quaternion);
    r.root.position.addScaledVector(k.fwd, lunge);
    r.root.updateMatrixWorld(true);
    sh.getWorldPosition(k.s);
    dist = k.s.distanceTo(k.t);
  }
  const straight = anim === KnockoutAnim.Jab || anim === KnockoutAnim.Cross;
  if (straight) {
    const D = Math.max(0.25, Math.min(maxReach, dist));
    const c = Math.max(-1, Math.min(1, (a * a + b * b - D * D) / (2 * a * b)));
    const need = Math.PI - Math.acos(c);
    el.rotation.z += (need - el.rotation.z) * w;
    el.updateMatrixWorld(true);
  }
  // aim: rotate the shoulder so the glove line points at the target (world delta → shoulder-parent space)
  r.glove(hand, k.g);
  k.a.subVectors(k.g, k.s).normalize();
  k.b.subVectors(k.t, k.s).normalize();
  k.q.setFromUnitVectors(k.a, k.b);
  (sh.parent as THREE.Object3D).getWorldQuaternion(k.pq);
  k.pqi.copy(k.pq).invert();
  k.tq.copy(k.pqi).multiply(k.q).multiply(k.pq).multiply(sh.quaternion);
  sh.quaternion.slerp(k.tq, w * (straight ? 1 : anim === KnockoutAnim.Hook ? 0.6 : 0.95));
}

/* ---------------------------------------------------------------- boxer */
function Boxer({ slot, cfg, world, shadows }: { slot: number; cfg: BoxerConfig; world: World; shadows: boolean }) {
  const mats = useMemo(() => {
    const glowC = glowColorFor(cfg, slot);
    // metallic car-paint look: coloured metal base + glossy clearcoat; secondary livery on trim; gunmetal chrome joints
    const prim = new THREE.Color(cfg.colorPrimary);
    const hsl = { h: 0, s: 0, l: 0 };
    prim.getHSL(hsl);
    if (hsl.l > 0.82) prim.setHSL(hsl.h, hsl.s, 0.78); // keep white liveries readable under the key light
    const sec = new THREE.Color(cfg.colorSecondary);
    if (cfg.colorSecondary.toLowerCase() === cfg.colorPrimary.toLowerCase()) sec.set('#22262e');
    return {
      paint: new THREE.MeshPhysicalMaterial({ color: prim, metalness: 0.62, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 1.25 }),
      trim: new THREE.MeshPhysicalMaterial({ color: sec, metalness: 0.7, roughness: 0.36, clearcoat: 0.8, clearcoatRoughness: 0.2, envMapIntensity: 1.2 }),
      mech: new THREE.MeshStandardMaterial({ color: '#4a4f58', metalness: 1, roughness: 0.24, envMapIntensity: 1.35 }),
      glow: new THREE.MeshBasicMaterial({ color: glowC.clone().multiplyScalar(4), toneMapped: false }),
    };
  }, [cfg, slot]);
  const robot = useMemo(() => makeRobot(cfg.frame, mats, shadows), [cfg.frame, mats, shadows]);
  useEffect(() => { world.robots[slot] = robot; return () => { world.robots[slot] = null; robot.dispose(); }; }, [robot, world, slot]);
  useDisposeLater(() => { mats.paint.dispose(); mats.trim.dispose(); mats.mech.dispose(); mats.glow.dispose(); }, [mats]);
  const rig = useMemo(() => rigFor(cfg.frame), [cfg.frame]);
  const ik = useMemo(() => newIk(), []);
  const st = useMemo(() => ({
    target: new Float32Array(CH), from: new Float32Array(CH), out: new Float32Array(CH),
    anim: -1, blend: 1, clock: slot * 1.7, lastX: 0, step: 0, init: false, react: 0,
  }), [slot]);

  useFrame((_, rdt) => {
    if (!world.ok) return;
    if (world.hold > 0 && st.init) return; // hit-stop: fighters freeze on the blow for a few frames
    const f = world.frame, o = slot * S;
    const dt = Math.min(rdt, 0.05);
    const sdt = dt * world.rate;
    const x = f[o + F.X], z = f[o + F.Z];
    robot.root.position.set(x, RING_Y, z);
    robot.root.rotation.y = -f[o + F.Facing];
    const anim = f[o + F.AnimState] as KnockoutAnim;
    const prog = f[o + F.AnimProgress];
    if (anim !== st.anim) {
      if (st.anim >= 0) { st.from.set(st.out); st.blend = 0; }
      st.anim = anim;
    }
    samplePose(rig, anim, prog, st.target);
    const p = st.target;
    st.clock += sdt;
    // footwork: bounce + steps from horizontal travel
    const vx = st.init ? (x - st.lastX) / Math.max(1e-4, sdt) : 0;
    st.lastX = x; st.init = true;
    const moving = Math.min(1, Math.abs(vx) * 1.5);
    const upright = anim !== KnockoutAnim.Down && anim !== KnockoutAnim.KO && anim !== KnockoutAnim.GetUp && f[o + F.KnockedDown] < 0.5;
    if (upright) {
      const tired = 1 - f[o + F.Stamina];
      const bounceHz = 4.6 - tired * 1.6;
      const b = Math.sin(st.clock * bounceHz * Math.PI);
      const idleW = anim === KnockoutAnim.Idle ? 1 : 0.35;
      p[CH - 3] += (Math.abs(b) * 0.035 - 0.02) * idleW * (1 - tired * 0.5);
      p[CH - 2] += Math.sin(st.clock * 1.3) * 0.025 * idleW;
      // shuffle: alternate knee/hip flex while travelling
      st.step += Math.abs(vx) * sdt * 6;
      const sw = Math.sin(st.step) * 0.22 * moving;
      p[11 * 3 + 2] += sw; p[14 * 3 + 2] -= sw; // hips L/R flex
      p[12 * 3 + 2] -= Math.max(0, sw) * 0.8; p[15 * 3 + 2] -= Math.max(0, -sw) * 0.8;
      // breathing / guard sway
      p[2 * 3 + 2] -= Math.sin(st.clock * 2.1) * 0.02 * (1 + tired * 2);
      p[5 * 3 + 2] += Math.sin(st.clock * 2.3) * 0.04 * idleW; p[8 * 3 + 2] += Math.sin(st.clock * 2.3 + 1) * 0.04 * idleW;
      // body shots: punches dip toward the body
      if (PUNCH_ANIMS.has(anim) && f[o + F.Target] > 0.5) {
        const hand = PUNCH_HAND[anim] ?? -1;
        const sh = hand < 0 ? 5 : 8;
        const k = Math.sin(Math.min(1, prog * 1.6) * Math.PI) ;
        p[CH - 3] -= 0.16 * k; p[sh * 3 + 2] -= 0.4 * k; p[2 * 3 + 2] -= 0.2 * k;
      }
    }
    // extra hit reaction (decaying intensity from the server)
    const react = f[o + F.HitReact];
    if (react > 0.01) {
      const j = Math.sin(st.clock * 40) * react;
      p[4 * 3 + 2] += 0.3 * react + j * 0.05; p[3 * 3 + 0] += j * 0.08; p[2 * 3 + 2] += 0.12 * react;
    }
    // cross-fade between clips (0.12 s)
    if (st.blend < 1) {
      st.blend = Math.min(1, st.blend + dt * Math.max(0.35, world.rate) / 0.12);
      const u = st.blend * st.blend * (3 - 2 * st.blend);
      lerpPose(st.from, p, u, st.out);
    } else st.out.set(p);
    robot.apply(st.out);
    // reach IK: the punching glove actually travels to the opponent's head / body at the impact frame
    const hand = PUNCH_HAND[anim];
    const opp = world.robots[1 - slot];
    if (hand && upright && opp) {
      const key = anim === KnockoutAnim.Jab ? 'jab' : anim === KnockoutAnim.Cross ? 'cross' : anim === KnockoutAnim.Hook ? 'hook' : 'uppercut';
      const imp = PUNCH_IMPACT[key];
      const w = sm(imp * 0.4, imp, prog) * (1 - sm(imp + 0.1, Math.min(0.97, imp + 0.42), prog));
      if (w > 0.002) ikReach(robot, opp, hand, f[o + F.Target] > 0.5, w, anim, ik);
    }
  });
  return <primitive object={robot.root} />;
}

/* ---------------------------------------------------------------- fx: impact flashes + shockwaves */
const FLASHES = 6, WAVES = 4;
function Driver({ source, world, sparks, smoke, onEvent, silent, timeScale, lite }: {
  source: GameSource; world: World; sparks: React.RefObject<ParticlesHandle>; smoke: React.RefObject<ParticlesHandle>;
  onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>; silent: boolean; timeScale: { current: number }; lite: boolean;
}) {
  const camera = useThree((s) => s.camera);
  const flashMats = useMemo(() => Array.from({ length: FLASHES }, () => new THREE.SpriteMaterial({ map: glowTex(), color: '#fff0e0', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false })), []);
  const waveMat = useMemo(() => Array.from({ length: WAVES }, () => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uA: { value: 0 }, uC: { value: new THREE.Color('#bfe0ff') } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform float uA; uniform vec3 uC; varying vec2 vUv; void main(){ float r = length(vUv - 0.5) * 2.0; float ring = smoothstep(0.62, 0.9, r) * (1.0 - smoothstep(0.9, 1.0, r)); gl_FragColor = vec4(uC * ring * uA * 2.5, 1.0); }',
  })), []);
  useDisposeLater(() => { flashMats.forEach((m) => m.dispose()); waveMat.forEach((m) => m.dispose()); }, [flashMats, waveMat]);
  const flashes = useRef<(THREE.Sprite | null)[]>([]);
  const waves = useRef<(THREE.Mesh | null)[]>([]);
  const fl = useMemo(() => ({ life: new Float32Array(FLASHES), size: new Float32Array(FLASHES), wl: new Float32Array(WAVES), ws: new Float32Array(WAVES), fc: 0, wc: 0 }), []);
  const light = useRef<THREE.PointLight>(null);
  const lightE = useRef(0);
  const pending = useRef<{ t: number; e: Record<string, unknown> }[]>([]);
  const v = useMemo(() => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Color() }), []);
  const lowHpT = useRef(0);

  const flash = (p: THREE.Vector3, size: number, color: string) => {
    const i = fl.fc; fl.fc = (fl.fc + 1) % FLASHES;
    const s = flashes.current[i]; if (!s) return;
    s.position.copy(p); fl.life[i] = 1; fl.size[i] = size; flashMats[i].color.set(color);
  };
  const wave = (p: THREE.Vector3, size: number, color: string) => {
    const i = fl.wc; fl.wc = (fl.wc + 1) % WAVES;
    const m = waves.current[i]; if (!m) return;
    m.position.copy(p); m.quaternion.copy(camera.quaternion); fl.wl[i] = 1; fl.ws[i] = size; waveMat[i].uniforms.uC.value.set(color);
  };

  const impact = (e: Record<string, unknown>) => {
    const moves = e.moves as { move: string; target?: string }[];
    const outcome = e.outcome as string[];
    const dmg = e.damage as number[];
    for (let i = 0; i < 2; i++) {
      const def = world.robots[1 - i], atk = world.robots[i];
      if (!def || !atk) continue;
      const mv = moves[i]?.move;
      if (!mv || !['jab', 'cross', 'hook', 'uppercut'].includes(mv)) continue;
      const hand = mv === 'jab' || mv === 'hook' ? -1 : 1;
      if (dmg[i] > 0.5) {
        const head = moves[i].target !== 'body';
        (head ? def.headPos(v.a) : def.chestPos(v.a));
        atk.glove(hand as -1 | 1, v.b);
        v.a.lerp(v.b, 0.5);
        const I = Math.min(1, dmg[i] / 16);
        const glowC = glowColorFor(loadoutCache.get(i)!, i);
        sparks.current?.emit({ n: Math.round(18 + 70 * I), x: v.a.x, y: v.a.y, z: v.a.z, spread: 3 + 5 * I, up: 1, life: 0.35 + 0.3 * I, size: 0.035, gravity: 6, drag: 1.5, color: v.c.set('#ffd2a0'), colorVar: 0.3 });
        sparks.current?.emit({ n: Math.round(10 + 30 * I), x: v.a.x, y: v.a.y, z: v.a.z, spread: 2 + 3 * I, life: 0.3, size: 0.03, gravity: 3, drag: 2, color: v.c.copy(glowC).multiplyScalar(1.5) });
        smoke.current?.emit({ n: Math.round(3 + 6 * I), x: v.a.x, y: v.a.y, z: v.a.z, spread: 0.6, life: 1.2, size: 0.25, size1: 0.9, drag: 2, color: v.c.set('#8a93a3'), alpha: 0.25 });
        flash(v.a, 0.8 + 2.2 * I, I > 0.7 ? '#ffffff' : '#ffe2c0');
        if (I > 0.55) wave(v.a, 1.2 + 2.5 * I, '#d8ecff');
        if (light.current) { light.current.position.copy(v.a); lightE.current = Math.max(lightE.current, 0.4 + I); }
        world.shake = Math.max(world.shake, 0.15 + I * 0.8);
        world.excite.current = Math.min(1, world.excite.current + 0.25 + I * 0.5);
        if (I > 0.3) world.bus.cue('cheer', 0.3 + I * 0.6, i);
        if (I > 0.35) world.hold = Math.max(world.hold, 0.035 + 0.05 * I); // 2–5 frame hit-stop
        if (I > 0.6) { world.impactAt = world.t; world.impactSlot = 1 - i; source.slowmo(0.3, 0.45); }
        if (!silent) battleAudio.impact(0.35 + I * 0.65, Math.max(0.4, source.rate));
      } else if (outcome[i] === 'blocked') {
        def.glove(-1, v.a); def.glove(1, v.b); v.a.lerp(v.b, 0.5);
        sparks.current?.emit({ n: 26, x: v.a.x, y: v.a.y, z: v.a.z, spread: 2.6, life: 0.3, size: 0.03, gravity: 4, drag: 2, color: v.c.set('#9fd0ff') });
        flash(v.a, 1.0, '#9fd0ff');
        wave(v.a, 1.0, '#7fb4ff');
        world.shake = Math.max(world.shake, 0.15);
        world.bus.cue('tension', 0.5);
        if (!silent) battleAudio.impact(0.25, Math.max(0.4, source.rate));
      }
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
    world.hold = Math.max(0, world.hold - dt);
    // seeking back before the end resets the audience
    if (world.ended && source.t < world.t - 1) { world.ended = false; world.bus.cue('idle'); }
    const evs = source.drainEvents();
    for (const e of evs) {
      onEvent.current?.(e);
      if (e.type === 'exchange') pending.current.push({ t: Number(e.impactT ?? e.t + 0.9), e });
      else if (e.type === 'knockdown') {
        const r = world.robots[Number(e.a)];
        if (r) { r.chestPos(v.a); sparks.current?.emit({ n: 120, x: v.a.x, y: v.a.y, z: v.a.z, spread: 6, up: 2, life: 0.8, size: 0.04, gravity: 7, drag: 1, color: v.c.set('#ffe0b0') }); wave(v.a, 2.6, '#ffffff'); flash(v.a, 2.8, '#ffffff'); }
        world.koCam = world.t; world.koSlot = Number(e.a);
        world.shake = 1; world.excite.current = 1;
        world.bus.cue('gasp', 1);
        window.setTimeout(() => world.bus.cue('cheer', 1, Number(e.by)), 450);
        if (!silent) battleAudio.ko();
        // slow-motion instant replay of the knockdown (replay mode only)
        const rp = source as GameReplayPlayer;
        if (!source.live && rp.instantReplay) {
          const kt = e.t;
          window.setTimeout(() => { rp.instantReplay(kt, kt - 1.25, kt + 0.75, 0.3); }, 900);
        }
      } else if (e.type === 'ko') {
        world.koCam = world.t; world.koSlot = Number(e.a);
        world.excite.current = 1;
        if (!world.ended) { world.ended = true; world.bus.cue('victory', 1, Number(e.by)); }
        const r = world.robots[Number(e.by)];
        if (r) { r.headPos(v.a); sparks.current?.emit({ n: 160, x: v.a.x, y: v.a.y + 0.5, z: v.a.z, spread: 7, up: 4, life: 1.2, size: 0.05, gravity: 5, drag: 0.8, color: v.c.set('#ffd28a') }); }
        if (!silent) battleAudio.ko();
      } else if (e.type === 'round_start' || e.type === 'round_end' || e.type === 'end') {
        world.excite.current = Math.min(1, world.excite.current + 0.5);
        if (e.type === 'round_start') world.bus.cue('cheer', 0.45);
        else if (e.type === 'round_end') world.bus.cue('applause', 0.6);
        else if (!world.ended) { world.ended = true; const w = Number(e.winner); world.bus.cue('victory', 0.9, Number.isFinite(w) && w >= 0 ? w : undefined); }
        if (!silent) battleAudio.impact(0.15, 0.5);
      }
    }
    // scheduled impacts (exchange events arrive at wind-up start)
    const pq = pending.current;
    for (let k = pq.length - 1; k >= 0; k--) {
      if (pq[k].t <= world.t + 1e-3) { impact(pq[k].e); pq.splice(k, 1); }
      else if (pq[k].t > world.t + 3) pq.splice(k, 1); // seeked backwards
    }
    // damaged robots leak sparks
    lowHpT.current += dt * world.rate;
    if (lowHpT.current > 0.35 && world.ok && !lite) {
      lowHpT.current = 0;
      for (let i = 0; i < 2; i++) {
        const hp = world.frame[i * S + F.Health], r = world.robots[i];
        if (r && hp < 0.35 && Math.random() < (0.35 - hp) * 3) { r.chestPos(v.a); sparks.current?.emit({ n: 6, x: v.a.x, y: v.a.y + 0.2, z: v.a.z, spread: 1.6, life: 0.4, size: 0.02, gravity: 8, color: v.c.set('#ffb070') }); }
      }
    }
    world.excite.current = Math.max(0.15, world.excite.current - dt * 0.35);
    // final whistle safety net (events can be skipped by a long frame): celebrate the result winner
    if (!world.ended && source.result && source.t >= source.duration - 0.05) {
      world.ended = true;
      const w = source.result.winnerTeam;
      world.bus.cue('victory', 0.9, w ?? undefined);
    }
    if (world.ok) {
      // sustained tension: rises as either boxer gets hurt and late in the round
      const hpMin = Math.min(world.frame[F.Health] ?? 1, world.frame[S + F.Health] ?? 1);
      world.bus.setTension(Math.min(1, (1 - hpMin) * 0.8 + world.excite.current * 0.25));
    }
    // decay flashes / waves
    const sdt = dt * Math.max(0.25, world.rate);
    for (let i = 0; i < FLASHES; i++) {
      const s = flashes.current[i]; if (!s) continue;
      const l = (fl.life[i] = Math.max(0, fl.life[i] - sdt * 6));
      s.visible = l > 0;
      if (l > 0) { s.scale.setScalar(fl.size[i] * (1.2 - l * 0.4)); flashMats[i].opacity = l * l; }
    }
    for (let i = 0; i < WAVES; i++) {
      const m = waves.current[i]; if (!m) continue;
      const l = (fl.wl[i] = Math.max(0, fl.wl[i] - sdt * 3));
      m.visible = l > 0;
      if (l > 0) { m.scale.setScalar(fl.ws[i] * (1.15 - l)); waveMat[i].uniforms.uA.value = l * l; }
    }
    lightE.current = Math.max(0, lightE.current - sdt * 5);
    if (light.current) light.current.intensity = lightE.current * lightE.current * 30;
  });
  return (
    <>
      {flashMats.map((m, i) => <sprite key={i} ref={(el) => { flashes.current[i] = el; }} material={m} renderOrder={20} />)}
      {waveMat.map((m, i) => <mesh key={i} ref={(el) => { waves.current[i] = el; }} material={m} renderOrder={19}><planeGeometry args={[1, 1]} /></mesh>)}
      <pointLight ref={light} color="#ffd8b0" intensity={0} distance={6} decay={2} />
    </>
  );
}
const loadoutCache = new Map<number, BoxerConfig>();

/* ---------------------------------------------------------------- director */
const AX = { ux: 1, uz: 0, mx: 0, mz: 0 };
/** point `along` the fighters' axis and `d` out on its perpendicular (no per-frame closures) */
function side(out: THREE.Vector3, along: number, y: number, d: number) {
  // far lenses (portrait / wide fits) rise so the ring apron never blocks the fighters' legs
  return out.set(AX.mx + AX.ux * along - AX.uz * d, y + Math.max(0, Math.abs(d) - 3.2) * 0.42, AX.mz + AX.uz * along + AX.ux * d);
}
function Director({ mode, follow, world, reduced }: { mode: string; follow: number | null; world: World; reduced: boolean }) {
  const { camera, size } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const s = useMemo(() => ({
    pos: new THREE.Vector3(0, 3, 9), tgt: new THREE.Vector3(0, 2.2, 0), wp: new THREE.Vector3(), wt: new THREE.Vector3(), fov: 34,
    mid: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3(), first: true, shot: 0, shotT: 0, lastCut: 0, cut: false, prevKo: -1, prevImpact: -1,
  }), []);
  useFrame((state, rdt) => {
    const dt = Math.min(rdt, 0.05);
    const time = state.clock.elapsedTime;
    world.shake = Math.max(0, world.shake - dt * 2.5);
    if (mode === 'free' || !world.ok) return;
    const f = world.frame;
    const ax = f[F.X], az = f[F.Z], bx = f[S + F.X], bz = f[S + F.Z];
    s.mid.set((ax + bx) / 2, RING_Y + 1.15, (az + bz) / 2);
    const portrait = size.width / size.height < 1;
    const aspect = size.width / Math.max(1, size.height);
    const aspectK = portrait ? Math.pow(size.height / size.width, 1.1) : 1;
    const sep = Math.hypot(ax - bx, az - bz);
    // distance that frames both fighters (with glove/arm margin) horizontally AND full height vertically
    const fit = (fovDeg: number, margin: number) => {
      const tv = Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);
      const halfW = sep / 2 + margin;
      return Math.max(halfW / (tv * aspect), 1.25 / tv);
    };
    // camera placement relative to the fighters' axis (perpendicular, +z side when d > 0): never behind / inside a fighter
    const ux = sep > 1e-3 ? (bx - ax) / sep : 1, uz = sep > 1e-3 ? (bz - az) / sep : 0;
    const nsgn = ux >= 0 ? 1 : -1; // perpendicular that points toward +z for the default orientation
    AX.ux = ux * nsgn; AX.uz = uz * nsgn; AX.mx = s.mid.x * 0.85; AX.mz = s.mid.z;
    const phase = f[GO + KG.Phase];
    let lambda = 3;
    let m = mode;
    // TV director: rotate through shots, cut to KO cinematic / impact close-ups
    if (m === 'auto') {
      if (world.koCam > 0 && world.t - world.koCam < 5 && world.t >= world.koCam) m = 'ko';
      else if (phase === KnockoutPhase.RoundBreak || phase === KnockoutPhase.Intro) m = 'wide';
      else {
        if (time - s.lastCut > 7) { s.shot = (s.shot + 1) % 4; s.lastCut = time; s.cut = true; }
        if (world.impactAt !== s.prevImpact && world.t - world.impactAt < 0.2) { s.prevImpact = world.impactAt; if (!reduced) { s.shot = 2; s.lastCut = time - 4; s.cut = true; } }
        m = ['broadcast', 'ringside', 'close', 'broadcast'][s.shot];
      }
    }
    switch (m) {
      case 'wide': {
        const d = Math.max(9, fit(36, 2.4));
        s.wp.set(s.mid.x + Math.sin(time * 0.08) * 3, RING_Y + 3.6, s.mid.z + d); s.wt.set(s.mid.x, RING_Y + 1.0, s.mid.z); s.fov = 36; lambda = 1.2; break;
      }
      case 'broadcast': {
        // TV two-shot: side-on, lens just above the top rope, near ropes fade (Ring.tsx) — both fighters fill the frame
        const d = Math.max(4.6, fit(32, 1.05));
        side(s.wp, Math.sin(time * 0.11) * 0.6, RING_Y + 1.85, d); s.wt.copy(s.mid).setY(RING_Y + 1.2); s.fov = 32; break;
      }
      case 'ringside': {
        const d = Math.max(3.6, fit(44, 0.9));
        side(s.wp, -1.3, RING_Y + 0.85, d); s.wt.copy(s.mid).setY(RING_Y + 1.35); s.fov = 44; break;
      }
      case 'close': {
        // tight low two-shot from the side opposite the broadcast camera (concept angle)
        const d = Math.max(3.3, fit(40, 0.8));
        side(s.wp, 0.9, RING_Y + 1.2, -d); s.wt.copy(s.mid).setY(RING_Y + 1.45); s.fov = 40; lambda = 4; break;
      }
      case 'shoulder': {
        const me = follow ?? 0, op = 1 - me;
        const mx = f[me * S + F.X], mz = f[me * S + F.Z], ox = f[op * S + F.X], oz = f[op * S + F.Z];
        const dx = ox - mx, dz = oz - mz, l = Math.hypot(dx, dz) || 1;
        s.wp.set(mx - (dx / l) * 1.25 + (dz / l) * 0.55, RING_Y + 2.05, mz - (dz / l) * 1.25 - (dx / l) * 0.55);
        s.wt.set(ox, RING_Y + 1.5, oz); s.fov = 44; lambda = 5; break;
      }
      case 'overhead':
        s.wp.set(s.mid.x, 9.5 * aspectK, 2.2); s.wt.set(s.mid.x, RING_Y, 0); s.fov = 40; break;
      case 'ko': {
        const r = world.robots[world.koSlot];
        if (r) r.chestPos(s.a); else s.a.copy(s.mid);
        // orbit from the perpendicular of the fighters' axis, so the standing fighter never blocks the lens
        const ang = Math.atan2(AX.ux, -AX.uz) + (world.t - world.koCam) * 0.3 - 0.5;
        s.wp.set(s.a.x + Math.cos(ang) * 3.2, RING_Y + 0.7 + (world.t - world.koCam) * 0.12, s.a.z + Math.sin(ang) * 3.2);
        s.wt.set(s.a.x, RING_Y + 0.5, s.a.z); s.fov = 32; lambda = 2.2; break;
      }
      default:
        s.wp.set(s.mid.x, 2.75, 7.2); s.wt.copy(s.mid); s.fov = 30;
    }
    if (s.first || s.cut) { s.pos.copy(s.wp); s.tgt.copy(s.wt); s.first = false; s.cut = false; }
    s.pos.x = THREE.MathUtils.damp(s.pos.x, s.wp.x, lambda, dt); s.pos.y = THREE.MathUtils.damp(s.pos.y, s.wp.y, lambda, dt); s.pos.z = THREE.MathUtils.damp(s.pos.z, s.wp.z, lambda, dt);
    s.tgt.x = THREE.MathUtils.damp(s.tgt.x, s.wt.x, lambda * 1.4, dt); s.tgt.y = THREE.MathUtils.damp(s.tgt.y, s.wt.y, lambda * 1.4, dt); s.tgt.z = THREE.MathUtils.damp(s.tgt.z, s.wt.z, lambda * 1.4, dt);
    // never let the lens sit inside / right behind a fighter: push it out horizontally
    if (m !== 'shoulder') for (let i = 0; i < 2; i++) {
      const fx = f[i * S + F.X], fz = f[i * S + F.Z];
      const dx = s.pos.x - fx, dz = s.pos.z - fz, dd = Math.hypot(dx, dz);
      if (dd < 1.4 && dd > 1e-4 && s.pos.y < RING_Y + 2.6) { const k2 = 1.4 / dd; s.pos.x = fx + dx * k2; s.pos.z = fz + dz * k2; }
    }
    const k = reduced ? 0 : world.shake * world.shake * 0.08;
    const tt = time * 41;
    cam.position.set(s.pos.x + Math.sin(tt) * k, s.pos.y + Math.sin(tt * 1.3) * k, s.pos.z + Math.cos(tt * 0.8) * k);
    cam.lookAt(s.tgt);
    const nf = THREE.MathUtils.damp(cam.fov, s.fov, 3, dt);
    if (Math.abs(nf - cam.fov) > 0.01) { cam.fov = nf; cam.updateProjectionMatrix(); }
  });
  return null;
}

/* ---------------------------------------------------------------- lights */
function Lights({ shadows, accent, low }: { shadows: boolean; accent: [string, string]; low: boolean }) {
  const key = useRef<THREE.SpotLight>(null);
  const tgt = useMemo(() => { const o = new THREE.Object3D(); o.position.set(0, RING_Y, 0); return o; }, []);
  useEffect(() => { if (key.current) key.current.target = tgt; }, [tgt]);
  return (
    <>
      <primitive object={tgt} />
      <hemisphereLight args={['#9fb4dc', '#0a0b10', 0.35]} />
      <spotLight ref={key} position={[0.5, 11, 1.5]} angle={0.42} penumbra={0.7} intensity={260} decay={2} color="#f2f5ff" castShadow={shadows}
        shadow-mapSize-width={low ? 1024 : 2048} shadow-mapSize-height={low ? 1024 : 2048} shadow-bias={-0.0004} shadow-normalBias={0.02} shadow-camera-near={5} shadow-camera-far={16} />
      <spotLight position={[-7, 4.5, 3]} angle={0.55} penumbra={0.8} intensity={70} decay={2} color={accent[0]} target={tgt} />
      <spotLight position={[7, 4.5, -3]} angle={0.55} penumbra={0.8} intensity={70} decay={2} color={accent[1]} target={tgt} />
    </>
  );
}

/* ---------------------------------------------------------------- screens */
function Screens({ feed, world, names, colors }: { feed: ScreenFeed; world: World; names: [string, string]; colors: [string, string] }) {
  const last = useRef(0);
  useFrame((state) => {
    const t = state.clock.elapsedTime;
    if (t - last.current < 0.5 || !world.ok) return;
    last.current = t;
    const f = world.frame;
    const ph = f[GO + KG.Phase];
    const label = ph === KnockoutPhase.Count ? `COUNT ${f[GO + KG.Count]}` : ph === KnockoutPhase.Ended ? 'FINAL' : ph === KnockoutPhase.RoundBreak ? 'ROUND BREAK' : '';
    feed.draw(names, colors, [f[F.Health], f[S + F.Health]], f[GO + KG.Round] || 1, label);
  });
  return null;
}

/* ---------------------------------------------------------------- stage */
export function KnockoutStage(props: GameStageProps) {
  const { className, active = true, source } = props;
  const frames = useMemo(() => source.participants.map((p, i) => loadoutOf(p, i).frame), [source]);
  return (
    <Stage className={className} style={{ background: '#06070c' }} active={active} eager keepMounted
      prepare={() => prebuildRobots(frames)}
      poster={<GamePoster src="/brand/games/knockout.jpg" label="Preparing the ring…" />}>
      {(stage) => <KnockoutCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function KnockoutCanvas({ source, camera, follow, onEvent, muted = false, lite = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const shadows = !lite && !initialLow;
  const venue = koVenue(source.venue);
  const cfgs = useMemo(() => source.participants.slice(0, 2).map((p, i) => loadoutOf(p, i)), [source]);
  useEffect(() => { cfgs.forEach((c, i) => loadoutCache.set(i, c)); }, [cfgs]);
  cfgs.forEach((c, i) => loadoutCache.set(i, c));
  const world = useMemo<World>(() => ({ frame: [], ok: false, t: 0, rate: 1, shake: 0, excite: { current: 0.3 }, bus: createCrowdBus(), ended: false, impactAt: -1, impactSlot: 0, koCam: -1, koSlot: 0, hold: 0, robots: [null, null] }), []);
  const sparks = useRef<ParticlesHandle>(null);
  const smoke = useRef<ParticlesHandle>(null);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const feed = useMemo(() => new ScreenFeed(), []);
  useDisposeLater(() => feed.dispose(), [feed]);
  const names: [string, string] = [source.participants[0]?.name ?? 'Blue', source.participants[1]?.name ?? 'Orange'];
  const colors: [string, string] = [`#${glowColorFor(cfgs[0], 0).getHexString()}`, `#${glowColorFor(cfgs[1], 1).getHexString()}`];
  useMemo(() => feed.draw(names, colors, [1, 1], 1, ''), [feed]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { battleAudio.muted = muted; }, [muted]);
  useEffect(() => {
    const unlock = () => battleAudio.unlock();
    window.addEventListener('pointerdown', unlock); window.addEventListener('keydown', unlock);
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  }, []);
  const formers = useMemo(() => [
    { intensity: 2.6, color: '#ffffff', position: [0, 6, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [5, 5, 1] as [number, number, number] },
    { intensity: 2.2, color: venue.accent[0], position: [-7, 1.5, 0] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [12, 2, 1] as [number, number, number] },
    { intensity: 2.2, color: venue.accent[1], position: [7, 1.5, 0] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [12, 2, 1] as [number, number, number] },
    { intensity: 0.8, color: '#c8d0ff', position: [0, 2, -8] as [number, number, number], scale: [12, 3, 1] as [number, number, number] },
    { intensity: 0.5, color: '#c8d0ff', position: [0, 2, 8] as [number, number, number], rotation: [0, Math.PI, 0] as [number, number, number], scale: [12, 3, 1] as [number, number, number] },
  ], [venue]);
  const sparkTex = useMemo(() => dotTex(), []);
  const seed = useMemo(() => matchSeed(source as never), [source]);

  return (
    <Canvas
      shadows={shadows}
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [0, 3, 9], fov: 32, near: 0.1, far: 120 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <DeferredEnv k={venue.id}><FormerSet bg="#05060a" formers={formers} /></DeferredEnv>
      </Suspense>
      <Driver source={source} world={world} sparks={sparks} smoke={smoke} onEvent={onEventRef} silent={muted || lite} timeScale={timeScale} lite={lite || low} />
      <Lights shadows={shadows} accent={venue.accent} low={initialLow} />
      <KnockoutVenue v={venue} low={initialLow || lite} screens={feed.tex} crowd={{ bus: world.bus, seed, teamColors: colors, muted, lite }} />
      {cfgs.map((c, i) => <Boxer key={i} slot={i} cfg={c} world={world} shadows={shadows} />)}
      <Screens feed={feed} world={world} names={names} colors={colors} />
      <Particles ref={sparks} max={low ? 600 : 1400} map={sparkTex} additive stretch={0.05} hot={1} floor={RING_Y + 0.01} timeScale={timeScale} />
      <Particles ref={smoke} max={160} map={sparkTex} timeScale={timeScale} floor={RING_Y} renderOrder={9} />
      <Director mode={camera} follow={follow} world={world} reduced={stage.reducedMotion} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, RING_Y + 1, 0]} minDistance={2.5} maxDistance={22} maxPolarAngle={1.5} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.75, luminanceThreshold: 0.85, luminanceSmoothing: 0.15 }} vignette={{ offset: 0.25, darkness: 0.7 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default KnockoutStage;
