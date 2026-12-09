/**
 * ProxPlay Freeze Line 3D stage: four venues (one per knockout stage), each with its own field, Beacon
 * Sentinel, sky and grandstands full of robot spectators. Up to 50 instanced robots posed from server frames.
 * The next stage's stadium is mounted (hidden) while the current one plays, so the venue cut never hitches.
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
import { Stadium, createCrowdBus, matchSeed, type CrowdBus } from '../common/stadium';
import { Arena, type World } from './arena';
import type { Fx } from './arenaEvents';
import { direct, newCam } from './director';
import { agentColors, fieldsOf } from './frames';
import { LOOKS } from './looks';
import { makeLights, type SceneLights } from './stageSet';

export { FREEZE_CAMERAS } from './cameras';

function Rig({ source, world, fx, onEvent, timeScale, bus, arenaRef, low, follow, lights, muted }: {
  source: GameSource; world: World; fx: Fx; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>; timeScale: { current: number };
  bus: CrowdBus; arenaRef: React.MutableRefObject<Arena | null>; low: boolean; follow: number | null; lights: SceneLights; muted: boolean;
}) {
  const scene = useThree((s) => s.scene), gl = useThree((s) => s.gl), camera = useThree((s) => s.camera);
  const tex = useMemo(() => dotTex(), []);
  const arena = useMemo(() => new Arena(source, fx, bus, low, tex, scene, lights), [source, fx, bus, scene, lights]); // eslint-disable-line react-hooks/exhaustive-deps
  useDisposeLater(() => arena.dispose(), [arena]);
  arenaRef.current = arena;
  arena.muted = muted;
  world.follow = follow ?? -1;
  useEffect(() => { const a = window.setTimeout(() => arena.prewarm(gl, camera), 2500); return () => window.clearTimeout(a); }, [arena, gl, camera]);
  useFrame((st, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    timeScale.current = Math.max(0.05, source.rate || 0.0001);
    const wall = st.clock.elapsedTime;
    for (const e of source.drainEvents()) { onEvent.current?.(e); arena.onEvent(e, world, wall); }
    arena.update(world, Math.min(0.05, rdt) * (source.rate > 0 ? Math.min(3, source.rate) : 0), wall, st.camera);
  });
  return <primitive object={arena.root} />;
}

function Director({ mode, follow, world, source }: { mode: string; follow: number | null; world: World; source: GameSource }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cam = useRef(newCam());
  useFrame((st, rdt) => {
    if (mode === 'free') return;
    direct(cam.current, camera, mode, follow, world, source, st.clock.elapsedTime, Math.min(0.05, rdt), size.width / Math.max(1, size.height) < 0.95);
  });
  return null;
}

/** grandstands of the current stage, plus the next one mounted hidden (prebuilt before the cut) */
function Stands({ source, world, bus, seed, colors, muted, lite }: { source: GameSource; world: World; bus: CrowdBus; seed: number; colors: string[]; muted: boolean; lite: boolean }) {
  const [round, setRound] = useState(0);
  useFrame(() => { if (world.round !== round) setRound(world.round); });
  const fields = fieldsOf(source).fields;
  return (
    <>
      {fields.map((f, k) => (k === round || k === round + 1) && (
        <group key={k} visible={k === round} position={[3, -0.35, 0]}>
          <Stadium bus={bus} game="freezeline" venue={LOOKS[f.kind].venue} seed={seed + k} layout="track" bounds={{ w: f.length + 34, d: f.width + 10 }}
            scale={1.5} teamColors={colors.slice(0, 4)} muted={muted} lite={lite} backdrop={false} lights={false} />
        </group>
      ))}
    </>
  );
}

const FORMERS = [
  { intensity: 2.2, color: '#ffffff', position: [0, 9, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [10, 10, 1] as [number, number, number] },
  { intensity: 1.1, color: '#ffd9e8', position: [-9, 3, 4] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
  { intensity: 1.0, color: '#8fd4ff', position: [9, 3, -4] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
];

export function FreezeStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#07080c' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/freezeline.jpg" label="Raising the Sentinel" />}>
      {(stage) => <FreezeCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function FreezeCanvas({ source, camera, follow, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const world = useMemo<World>(() => ({ frame: [], round: 0, phase: 0, pt: 0, light: 6, lightT: 0, set: null, follow: -1, lastAction: null, shake: 0 }), []);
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
  const lights = useMemo(() => makeLights(), []);
  return (
    <Canvas frameloop={stage.frameloop} dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]} eventSource={stage.eventSource} onCreated={stage.onCreated}
      camera={{ position: [-40, 18, 30], fov: 46, near: 0.3, far: 2400 }} gl={{ antialias: !initialLow, powerPreference: 'high-performance' }} style={{ position: 'absolute', inset: 0 }}>
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <Stands source={source} world={world} bus={bus} seed={seed} colors={colors} muted={muted} lite={lite || low} />
      </Suspense>
      <Suspense fallback={null}>
        <DeferredEnv k="freezeline"><FormerSet bg="#0b0d12" formers={FORMERS} /></DeferredEnv>
      </Suspense>
      <primitive object={lights.amb} />
      <primitive object={lights.key} />
      <primitive object={lights.fill} />
      <primitive object={lights.hemi} />
      <Rig source={source} world={world} fx={fx} onEvent={onEventRef} timeScale={timeScale} bus={bus} arenaRef={arenaRef} low={low} follow={follow ?? null} lights={lights} muted={muted} />
      <Particles ref={sparksRef} max={low ? 800 : 2200} map={tex} additive stretch={0.04} hot={0.6} floor={-1} timeScale={timeScale} />
      <Particles ref={debrisRef} max={low ? 300 : 900} map={tex} floor={0} timeScale={timeScale} />
      <Director mode={camera} follow={follow ?? null} world={world} source={source} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 0, 0]} minDistance={4} maxDistance={220} maxPolarAngle={1.52} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.75, luminanceThreshold: 0.9, luminanceSmoothing: 0.15 }} vignette={{ offset: 0.3, darkness: 0.55 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default FreezeStage;
