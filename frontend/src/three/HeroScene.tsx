import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { MeshReflectorMaterial, Sparkles } from '@react-three/drei';
import * as THREE from 'three';
import type { TopConfig } from '@vortrix/sim';
import { TopModel } from './TopModel';
import { Sparks, type SparksHandle } from './Sparks';
import { SpinFX } from './SpinFX';
import { StudioEnv, useDeviceProfile } from './env';
import { glowTex } from './materials';
import { ScreenToneMapping, SmoothDowngrade, Warmup } from './warmup';
import { BloomVignette } from './post';
import type { StageApi } from './Stage';

const HERO_A: TopConfig = {
  topClass: 'attack', blade: 'fang', core: 'titan', weight: 'balanced', tip: 'sharp', finish: 'anodized',
  colorPrimary: '#2a6dff', colorSecondary: '#C8D0DC', trail: 'none', decal: 'vx-prime',
};
const HERO_B: TopConfig = {
  topClass: 'balance', blade: 'razor', core: 'flux', weight: 'rim', tip: 'ball', finish: 'polished',
  colorPrimary: '#d9dee6', colorSecondary: '#FF632D', trail: 'none', decal: 'ember-9',
};

/** Where (as canvas fractions) the duel should be framed: centre x/y and the box w/h it should fit. */
export interface HeroFocus { x: number; y: number; w: number; h: number }

// Looping duel: B circles A (camera-aligned ellipse), strikes at IMPACT each cycle, rebounds.
const PERIOD = 6.4;
const STRIKE_START = 3.3;
const IMPACT = 4.25;
const CONTACT = 0.97;
const smooth = THREE.MathUtils.smoothstep;

interface Duel { a: THREE.Vector3; b: THREE.Vector3; n: THREE.Vector2; strike: number }

function duel(T: number, right: THREE.Vector2, fwd: THREE.Vector2, rx: number, rz: number, out: Duel) {
  const cyc = Math.floor(T / PERIOD);
  const p = T - cyc * PERIOD;
  const q = p - IMPACT;
  // orbit angle with a kick on every impact
  const kick = 0.75 * (cyc + (q > 0 ? 1 - Math.exp(-3 * q) : 0));
  const th = 0.9 + T * 1.25 + kick;
  // A drifts gently around the centre
  const ax = Math.sin(T * 0.55) * 0.16, az = Math.cos(T * 0.41) * 0.12;
  const c = Math.cos(th), s = Math.sin(th);
  let ox = right.x * c * rx + fwd.x * s * rz;
  let oz = right.y * c * rx + fwd.y * s * rz;
  const ol = Math.hypot(ox, oz) || 1;
  const nx = ox / ol, nz = oz / ol;
  // radial distance from A
  let r: number, strike = 0;
  if (q < 0) {
    const u = THREE.MathUtils.clamp((p - STRIKE_START) / (IMPACT - STRIKE_START), 0, 1);
    strike = Math.pow(u, 2.4);
    r = ol - (ol - CONTACT) * strike;
  } else {
    const back = ol + 0.35 * Math.exp(-q * 1.6);
    r = CONTACT + (back - CONTACT) * (1 - Math.exp(-q * 4.2));
    strike = Math.exp(-q * 3);
  }
  ox = nx * r; oz = nz * r;
  // A recoils on impact
  const rec = q > 0 ? 0.32 * (1 - Math.exp(-q * 7)) * Math.exp(-q * 1.3) : 0;
  out.a.set(ax - nx * rec, 0, az - nz * rec);
  out.b.set(ax + ox, 0, az + oz);
  out.n.set(nx, nz);
  out.strike = strike;
  return p;
}

function Rig({ reduced, low, shadows, focus }: { reduced: boolean; low: boolean; shadows: boolean; focus: HeroFocus }) {
  const { camera, size, invalidate } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  // ?heroT=<sec> starts the timeline later (screenshots / QA)
  const T = useRef(reduced ? 3.0 : Number(new URLSearchParams(window.location.search).get('heroT')) || 0);
  const timeScale = useRef(1);
  const slowmo = useRef(0);
  const shake = useRef(0);
  const flash = useRef(0);
  const lastP = useRef(0);
  const grind = useRef(0);
  const A = useRef<THREE.Group>(null), B = useRef<THREE.Group>(null);
  const spinA = useRef<THREE.Group>(null), spinB = useRef<THREE.Group>(null);
  const key = useRef<THREE.SpotLight>(null);
  const flashLight = useRef<THREE.PointLight>(null);
  const flashSprite = useRef<THREE.Mesh>(null);
  const sparks = useRef<SparksHandle>(null);
  const fxA = useRef(reduced ? 0.6 : 1), fxB = useRef(reduced ? 0.6 : 1);
  const st = useMemo<Duel>(() => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), n: new THREE.Vector2(), strike: 0 }), []);
  const right = useMemo(() => new THREE.Vector2(1, 0), []), fwd = useMemo(() => new THREE.Vector2(0, 1), []);
  const target = useMemo(() => new THREE.Vector3(0, 0.22, 0), []);
  const glow = useMemo(() => new THREE.MeshBasicMaterial({ map: glowTex(), color: '#ffc58a', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0 }), []);
  useEffect(() => () => glow.dispose(), [glow]);

  const portrait = size.width / size.height < 0.9;
  // fit: ~1.45 units of half-width lateral and ~1.05 of half-height into the focus box
  const fov = portrait ? 42 : 30;
  const pxPerUnit = Math.min((focus.w * size.width) / 2 / 1.22, (focus.h * size.height) / 2 / 0.95);
  const dist = size.height / (2 * Math.tan(THREE.MathUtils.degToRad(fov / 2)) * Math.max(40, pxPerUnit));
  const rx = portrait ? 0.62 : 0.88, rz = portrait ? 1.15 : 1.3;

  useEffect(() => {
    const w = size.width, h = size.height;
    cam.fov = fov;
    cam.setViewOffset(w, h, -(focus.x - 0.5) * w, -(focus.y - 0.5) * h, w, h);
    cam.updateProjectionMatrix();
    invalidate();
    return () => { cam.clearViewOffset(); };
  }, [size.width, size.height, cam, invalidate, focus.x, focus.y, fov]);

  useEffect(() => {
    if (!reduced) return;
    const id = [60, 300, 900].map((ms) => setTimeout(() => invalidate(), ms));
    return () => id.forEach(clearTimeout);
  }, [reduced, invalidate]);

  useFrame((state, rdt) => {
    const realDt = Math.min(rdt, 0.1);
    if (!reduced) {
      if (slowmo.current > 0) { slowmo.current -= realDt; timeScale.current = 0.16; }
      else timeScale.current = THREE.MathUtils.damp(timeScale.current, 1, 3, realDt);
      T.current += realDt * timeScale.current;
    }
    const t = T.current;
    const dt = reduced ? 0 : realDt * timeScale.current;

    // camera azimuth drives the duel's lateral/depth axes so the orbit stays inside the frame
    const intro = reduced ? 1 : smooth(t, 0, 2.6);
    const az = 0.5 + t * 0.05;
    right.set(Math.cos(az), -Math.sin(az));
    fwd.set(Math.sin(az), Math.cos(az));
    const p = duel(t, right, fwd, rx, rz, st);

    // tops
    if (A.current && spinA.current) {
      A.current.position.copy(st.a);
      const hit = p > IMPACT ? 0.16 * Math.exp(-2.4 * (p - IMPACT)) : 0;
      const wob = 0.035 + hit;
      A.current.rotation.set(Math.sin(t * 11) * wob, 0, Math.cos(t * 11) * wob);
      spinA.current.rotation.y = reduced ? 0.6 : spinA.current.rotation.y + 38 * dt;
    }
    if (B.current && spinB.current) {
      B.current.position.copy(st.b);
      const hit = p > IMPACT ? 0.2 * Math.exp(-2 * (p - IMPACT)) : 0;
      const wob = 0.05 + hit;
      // lean into the strike
      const lean = st.strike * 0.12;
      B.current.rotation.set(Math.sin(t * 9 + 1) * wob - st.n.y * lean, 0, Math.cos(t * 9 + 1) * wob + st.n.x * lean);
      spinB.current.rotation.y = reduced ? 1.4 : spinB.current.rotation.y - 34 * dt;
    }

    // impact (phase crossed IMPACT)
    if (!reduced && lastP.current < IMPACT && p >= IMPACT) {
      const cx = st.a.x + st.n.x * 0.5, cz = st.a.z + st.n.y * 0.5;
      const tx = -st.n.y, tz = st.n.x;
      sparks.current?.emit(cx, 0.27, cz, low ? 60 : 120, { speed: 4.4, nx: tx * 1.5, nz: tz * 1.5, spread: 1.1, color: '#ffb067', life: 0.85 });
      sparks.current?.emit(cx, 0.27, cz, low ? 30 : 70, { speed: 3.2, nx: -tx * 1.3, nz: -tz * 1.3, spread: 1, color: '#ffe2b8', life: 0.6 });
      sparks.current?.emit(cx, 0.3, cz, 24, { speed: 1.6, color: '#9fc0ff', life: 0.5 });
      slowmo.current = 0.55;
      shake.current = 1;
      flash.current = 1;
      if (flashLight.current) flashLight.current.position.set(cx, 0.45, cz);
      if (flashSprite.current) flashSprite.current.position.set(cx, 0.3, cz);
    }
    lastP.current = p;
    // tip grind sparks — a constant trickle that sells contact with the floor
    grind.current += dt;
    if (!reduced && grind.current > 0.09) {
      grind.current = 0;
      sparks.current?.emit(st.a.x, 0.02, st.a.z, 2, { speed: 1.1, color: '#ffc488', life: 0.32, gravity: 6 });
      if (st.strike > 0.4) sparks.current?.emit(st.b.x, 0.02, st.b.z, 3, { speed: 1.4, color: '#ffd8b0', life: 0.3, gravity: 6 });
    }
    fxA.current = 1; fxB.current = 0.85 + st.strike * 0.15;

    flash.current = Math.max(0, flash.current - dt * 3.2);
    shake.current = Math.max(0, shake.current - realDt * 1.8);
    if (flashLight.current) flashLight.current.intensity = flash.current * flash.current * 6;
    glow.opacity = flash.current * flash.current * 0.6;
    if (flashSprite.current) { flashSprite.current.quaternion.copy(cam.quaternion); flashSprite.current.scale.setScalar(0.35 + (1 - flash.current) * 0.6); }

    if (key.current) {
      const reveal = reduced ? 1 : smooth(t, 0, 1.6);
      const ang = -1.2 + t * 0.07;
      key.current.position.set(Math.cos(ang) * 3.2, 3.6, Math.sin(ang) * 3.2 + 0.6);
      key.current.intensity = 95 * reveal;
    }

    // camera: gentle orbit, pushes in during each strike
    const elev = portrait ? 0.46 : 0.4;
    const d = dist * (1 + 0.35 * (1 - intro)) * (1 - 0.06 * st.strike);
    const sk = shake.current * shake.current * 0.05;
    const n = state.clock.elapsedTime * 40;
    // camera sits behind the duel, looking along +fwd
    cam.position.set(
      -fwd.x * Math.cos(elev) * d + Math.sin(n) * sk,
      Math.sin(elev) * d + 0.1 + Math.sin(n * 1.3) * sk,
      -fwd.y * Math.cos(elev) * d + Math.cos(n * 0.9) * sk,
    );
    target.set((st.a.x + st.b.x) * 0.25, 0.22, (st.a.z + st.b.z) * 0.25);
    cam.lookAt(target);
  });

  return (
    <>
      <spotLight ref={key} angle={0.55} penumbra={0.9} intensity={0} castShadow={shadows} shadow-mapSize={[1024, 1024]} shadow-bias={-0.0004} color="#f2f5ff" />
      <directionalLight position={[-1.5, 1.2, -4]} intensity={1.1} color="#4f86ff" />
      <pointLight position={[3, 0.4, 1.5]} intensity={3} color="#ff7a3d" distance={6} />
      <pointLight ref={flashLight} intensity={0} color="#ffb070" distance={4} decay={2} />
      <mesh ref={flashSprite} material={glow}><planeGeometry args={[1, 1]} /></mesh>
      <group ref={A}>
        <SpinFX amount={fxA} color="#4f8bff" dir={1} y={0.345} blades={3} timeScale={timeScale} />
        <group ref={spinA}><TopModel config={HERO_A} detail="high" castShadow={shadows} /></group>
      </group>
      <group ref={B}>
        <SpinFX amount={fxB} color="#ff9a5c" dir={-1} y={0.345} blades={4} timeScale={timeScale} />
        <group ref={spinB}><TopModel config={HERO_B} detail="high" castShadow={shadows} /></group>
      </group>
      <Sparks ref={sparks} max={500} timeScale={timeScale} />
      {!low && !reduced && <Sparkles count={40} scale={[6, 2, 6]} size={1.6} speed={0.2} opacity={0.22} color="#C8D0DC" position={[0, 1, 0]} />}
    </>
  );
}

/** Machined stadium floor: reflective disc + engraved rings with a slowly sweeping accent arc. */
function Floor({ low, lowMat }: { low: boolean; lowMat: THREE.Material }) {
  const sweep = useRef<THREE.Mesh>(null);
  useFrame((_, dt) => { if (sweep.current) sweep.current.rotation.z += Math.min(dt, 0.1) * 0.35; });
  return (
    <>
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <circleGeometry args={[14, 64]} />
        {low ? (
          <primitive object={lowMat} attach="material" />
        ) : (
          <MeshReflectorMaterial mirror={0.45} blur={[400, 120]} resolution={512} mixBlur={1} mixStrength={1.1} depthScale={0.8}
            minDepthThreshold={0.6} maxDepthThreshold={1.3} roughness={0.9} metalness={0.6} color="#0b0d12" />
        )}
      </mesh>
      {[1.75, 2.2, 3.6].map((r, i) => (
        <mesh key={r} rotation-x={-Math.PI / 2} position-y={0.002}>
          <ringGeometry args={[r, r + (i === 1 ? 0.02 : 0.006), 160]} />
          <meshBasicMaterial color="#C8D0DC" transparent opacity={i === 1 ? 0.14 : 0.07} />
        </mesh>
      ))}
      <mesh ref={sweep} rotation-x={-Math.PI / 2} position-y={0.003}>
        <ringGeometry args={[2.19, 2.235, 96, 1, 0, Math.PI * 0.35]} />
        <meshBasicMaterial color="#2478FF" transparent opacity={0.7} toneMapped={false} />
      </mesh>
    </>
  );
}

/** frameloop 'demand' (reduced motion) needs a kick whenever the stage resumes */
function Kick({ dep }: { dep: string }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => { invalidate(); const id = setTimeout(() => invalidate(), 120); return () => clearTimeout(id); }, [dep, invalidate]);
  return null;
}

/** Cinematic homepage hero canvas (rendered inside a <Stage>; use the public HeroScene from './index'). */
export function HeroCanvas({ focus = { x: 0.5, y: 0.5, w: 1, h: 1 }, stage }: { focus?: HeroFocus; stage: StageApi }) {
  const dev = useDeviceProfile();
  // program-affecting choices (shadows, antialias) are fixed at mount; `low` only toggles things that are
  // pre-compiled by SmoothDowngrade before the switch
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const reduced = dev.reducedMotion;
  const floorLow = useMemo(() => new THREE.MeshStandardMaterial({ color: '#0b0d12', roughness: 0.55, metalness: 0.5 }), []);
  useEffect(() => () => floorLow.dispose(), [floorLow]);
  const frameloop = stage.frameloop === 'never' ? 'never' : reduced ? 'demand' : 'always';
  return (
    <Canvas
      shadows={!initialLow}
      dpr={[1, low ? 1 : dev.maxDpr]}
      frameloop={frameloop}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [1.2, 1.4, 4.5], fov: 30, near: 0.05, far: 60 }}
      // no default-framebuffer MSAA: the composer renders the scene into its own 4× MSAA buffer
      gl={{ antialias: false, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, extra: [floorLow], screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <color attach="background" args={['#090B10']} />
      <fog attach="fog" args={['#090B10', 5, 13]} />
      <Suspense fallback={null}><StudioEnv deferred intensity={0.75} /></Suspense>
      <ambientLight intensity={0.06} />
      <Rig reduced={reduced} low={low} shadows={!initialLow} focus={focus} />
      <Floor low={low} lowMat={floorLow} />
      {low && <ScreenToneMapping />}
      {!low && (
        <BloomVignette multisampling={4} bloom={{ mipmapBlur: true, intensity: 0.55, luminanceThreshold: 0.95, luminanceSmoothing: 0.2 }} vignette={{ offset: 0.28, darkness: 0.7 }} />
      )}
      <Kick dep={frameloop} />
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}
