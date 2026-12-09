import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { BLADE_COUNT, SpinFX } from './SpinFX';
import { Canvas, useFrame } from '@react-three/fiber';
import { ContactShadows, MeshReflectorMaterial, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { TopConfig } from '@vortrix/sim';
import { TopModel } from './TopModel';
import { SPIN_FX_Y } from './geometry';
import { StudioEnv, useDeviceProfile } from './env';
import { AsyncSwap, SmoothDowngrade, Warmup } from './warmup';
import type { StageApi } from './Stage';

export interface TopShowcaseProps {
  config: TopConfig;
  exploded?: number;
  autoRotate?: boolean;
  spinning?: boolean;
  className?: string;
  /** static image shown while loading / as the no-WebGL fallback (e.g. /tops/<id>.png) */
  poster?: string;
}

function SpinningTop({ config, spinning, exploded }: { config: TopConfig; spinning: boolean; exploded: number }) {
  const wob = useRef<THREE.Group>(null);
  const rot = useRef<THREE.Group>(null);
  const spin = useRef(spinning ? 1 : 0);
  const fx = useRef(0);
  useFrame((s, dt) => {
    spin.current = THREE.MathUtils.damp(spin.current, spinning ? 1 : 0, spinning ? 1.6 : 0.9, Math.min(dt, 0.1));
    if (rot.current) rot.current.rotation.y += spin.current * 30 * Math.min(dt, 0.05);
    fx.current = spin.current * (1 - exploded);
    if (wob.current) {
      const t = s.clock.elapsedTime;
      const amp = spin.current * 0.04 * (1 - exploded);
      wob.current.rotation.x = Math.sin(t * 3.1) * amp;
      wob.current.rotation.z = Math.cos(t * 3.1) * amp;
    }
  });
  return (
    <group ref={wob}>
      <SpinFX amount={fx} color={config.colorPrimary} y={SPIN_FX_Y} blades={BLADE_COUNT[config.blade] ?? 4} />
      <group ref={rot}>
        <TopModel config={config} exploded={exploded} />
      </group>
    </group>
  );
}

/** Product viewer canvas (rendered inside a <Stage>; use the public TopShowcase from './index'). */
export function TopShowcaseCanvas({ config, exploded = 0, autoRotate = true, spinning = false, stage }: TopShowcaseProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const floorLow = useMemo(() => new THREE.MeshStandardMaterial({ color: '#14171e', roughness: 0.6, metalness: 0.4 }), []);
  useEffect(() => () => floorLow.dispose(), [floorLow]);
  // only program-affecting fields; colours/decals reuse the same shader programs
  const swapKey = `${config.finish}|${config.tip}|${config.blade}|${config.core}|${config.weight}|${config.colorPrimary}|${config.colorSecondary}|${config.decal}`;
  return (
    <Canvas
      shadows={!initialLow}
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [1.25, 0.95, 1.45], fov: 30, near: 0.05, far: 50 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, extra: [floorLow] }} />
      <color attach="background" args={['#12151c']} />
      <fog attach="fog" args={['#12151c', 3.5, 9]} />
      <Suspense fallback={null}>
        <StudioEnv deferred />
      </Suspense>
      <ambientLight intensity={0.15} />
      <spotLight position={[2.5, 4, 2]} angle={0.45} penumbra={0.8} intensity={40} castShadow={!initialLow} shadow-mapSize={[1024, 1024]} shadow-bias={-0.0004} />
      <directionalLight position={[-3, 2, -2]} intensity={0.8} color="#9fb8ff" />
      <AsyncSwap k={swapKey} offscreen={!low}>
        <SpinningTop config={config} spinning={spinning} exploded={exploded} />
      </AsyncSwap>
      <ContactShadows position={[0, 0.001, 0]} opacity={0.75} scale={2.4} blur={2.2} far={0.8} resolution={low ? 256 : 512} frames={low ? 1 : Infinity} color="#000" />
      <mesh rotation-x={-Math.PI / 2} position-y={-0.001} receiveShadow>
        <circleGeometry args={[6, 64]} />
        {low ? (
          <primitive object={floorLow} attach="material" />
        ) : (
          <MeshReflectorMaterial
            mirror={0.35} blur={[300, 80]} resolution={512} mixBlur={1} mixStrength={0.9} depthScale={0.6}
            minDepthThreshold={0.8} maxDepthThreshold={1.2} roughness={0.85} metalness={0.5} color="#151922"
          />
        )}
      </mesh>
      <OrbitControls
        makeDefault enablePan={false} enableDamping dampingFactor={0.08} autoRotate={autoRotate && !dev.reducedMotion}
        autoRotateSpeed={0.9} minDistance={0.9} maxDistance={4} target={[0, 0.25 + exploded * 0.18, 0]}
        minPolarAngle={0.2} maxPolarAngle={1.48}
      />
      <Warmup onReady={stage.onReady} variants={{ screen: true, offscreen: !low }} />
    </Canvas>
  );
}
