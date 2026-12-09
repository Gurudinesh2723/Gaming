/**
 * ProxPlay Storm Isle 3D stage: floating archipelagos (one per board; cup100 plays both qualifier lobbies side
 * by side, then the Final Storm) inside a giant sky stadium full of robot spectators, the storm wall, the airship
 * drop, loot, supply drops, the vault, collapsing islands and up to 100 instanced robots posed from server frames.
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
import { stormSetOf } from './boards';
import { direct, newCam } from './director';
import { agentColors } from './frames';
import { LOOKS } from './looks';
import type { Particles2 } from './reactions';
import { StormScene, type World } from './scene';
import { makeLights, type SceneLights } from './sky';
import { LOD } from './agentPose';

export { STORM_CAMERAS } from './cameras';

function Rig({ source, world, parts, onEvent, timeScale, bus, low, follow, lights, muted }: {
  source: GameSource; world: World; parts: Particles2; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>; timeScale: { current: number };
  bus: CrowdBus; low: boolean; follow: number | null; lights: SceneLights; muted: boolean;
}) {
  const scene = useThree((s) => s.scene), gl = useThree((s) => s.gl), camera = useThree((s) => s.camera);
  const sc = useMemo(() => new StormScene(source, parts, bus, low, scene, lights, world), [source, parts, bus, scene, lights, world]); // eslint-disable-line react-hooks/exhaustive-deps
  useDisposeLater(() => sc.dispose(), [sc]);
  world.scene = sc;
  LOD.lite = low; LOD.far = low ? 55 : 110;
  sc.muted = muted;
  world.follow = follow ?? -1;
  useEffect(() => { const a = window.setTimeout(() => sc.prewarm(gl, camera), 2500); return () => window.clearTimeout(a); }, [sc, gl, camera]);
  useFrame((st, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    timeScale.current = Math.max(0.05, source.rate || 0.0001);
    for (const e of source.drainEvents()) { onEvent.current?.(e); sc.onEvent(e); }
    sc.update(Math.min(0.05, rdt) * (source.rate > 0 ? Math.min(3, source.rate) : 0), st.clock.elapsedTime, st.camera);
  });
  return <primitive object={sc.root} />;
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

/** sky stands of the current stage, plus the next one mounted hidden (prebuilt before the cut) */
function Stands({ source, world, bus, seed, colors, muted, lite }: { source: GameSource; world: World; bus: CrowdBus; seed: number; colors: string[]; muted: boolean; lite: boolean }) {
  const [stage, setStage] = useState(0);
  useFrame(() => { if (world.stage !== stage) setStage(world.stage); });
  const set = stormSetOf(source);
  return (
    <>
      {set.bounds.map((b, k) => (k === stage || k === stage + 1) && (
        <group key={k} visible={k === stage} position={[0, -14, 0]}>
          <Stadium bus={bus} game="stormisle" venue={LOOKS[set.boards[set.show[k]?.[0] ?? 0]?.kind ?? 'sky-archipelago'].venue} seed={seed + k} layout="bowl" bounds={b}
            scale={Math.max(b.w, b.d) / 100} teamColors={colors.slice(0, 4)} muted={muted} lite={lite} backdrop={false} lights={false} />
        </group>
      ))}
    </>
  );
}

const FORMERS = [
  { intensity: 2.2, color: '#ffffff', position: [0, 9, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [10, 10, 1] as [number, number, number] },
  { intensity: 1.0, color: '#bfe0ff', position: [-9, 3, 4] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
  { intensity: 0.9, color: '#ffd9a8', position: [9, 3, -4] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
];

export function StormStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#0a1424' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/stormisle.jpg" label="Charging the storm" />}>
      {(stage) => <StormCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function StormCanvas({ source, camera, follow, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const world = useMemo<World>(() => ({ frame: [], stage: 0, phase: 0, follow: -1, shake: 0, action: null, ready: false, scene: null }), []);
  const sparksRef = useRef<ParticlesHandle>(null), dustRef = useRef<ParticlesHandle>(null);
  const parts = useMemo<Particles2>(() => ({ get sparks() { return sparksRef.current; }, get dust() { return dustRef.current; } }) as Particles2, []);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const tex = useMemo(() => dotTex(), []);
  const bus = useMemo(() => createCrowdBus(), [source]);
  const seed = useMemo(() => matchSeed(source as unknown as Parameters<typeof matchSeed>[0]), [source]);
  const colors = useMemo(() => agentColors(source), [source]);
  const lights = useMemo(() => makeLights(), []);
  return (
    <Canvas frameloop={stage.frameloop} dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : Math.min(1.75, dev.maxDpr)]} eventSource={stage.eventSource} onCreated={stage.onCreated}
      camera={{ position: [0, 300, 420], fov: 50, near: 0.5, far: 9000 }} gl={{ antialias: !initialLow, powerPreference: 'high-performance', logarithmicDepthBuffer: false }} style={{ position: 'absolute', inset: 0 }}>
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <Stands source={source} world={world} bus={bus} seed={seed} colors={colors} muted={muted} lite={lite || low} />
      </Suspense>
      <Suspense fallback={null}>
        <DeferredEnv k="stormisle"><FormerSet bg="#0d1726" formers={FORMERS} /></DeferredEnv>
      </Suspense>
      <primitive object={lights.amb} />
      <primitive object={lights.key} />
      <primitive object={lights.fill} />
      <primitive object={lights.hemi} />
      <Rig source={source} world={world} parts={parts} onEvent={onEventRef} timeScale={timeScale} bus={bus} low={low} follow={follow ?? null} lights={lights} muted={muted} />
      <Particles ref={sparksRef} max={low ? 900 : 2600} map={tex} additive stretch={0.04} hot={0.6} floor={-200} timeScale={timeScale} />
      <Particles ref={dustRef} max={low ? 300 : 900} map={tex} floor={-200} timeScale={timeScale} />
      <Director mode={camera} follow={follow ?? null} world={world} source={source} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 0, 0]} minDistance={8} maxDistance={2400} maxPolarAngle={1.52} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.7, luminanceThreshold: 0.92, luminanceSmoothing: 0.15 }} vignette={{ offset: 0.3, darkness: 0.5 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default StormStage;
