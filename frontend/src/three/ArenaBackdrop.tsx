/** Canvas half of the AI Arena hero backdrop: stadium bowl with three original tops orbiting. */
import { Suspense, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { TopConfig } from '@vortrix/sim';
import { SpinningTop } from './SpinFX';
import { StudioEnv, useDeviceProfile } from './env';
import { Warmup } from './warmup';
import type { StageApi } from './Stage';

const TRIO: TopConfig[] = [
  { topClass: 'attack', blade: 'razor', core: 'titan', weight: 'rim', tip: 'sharp', finish: 'polished', colorPrimary: '#2478FF', colorSecondary: '#C8D0DC', trail: 'none', decal: 'arena-1' },
  { topClass: 'stamina', blade: 'tempest', core: 'flux', weight: 'rim', tip: 'ball', finish: 'brushed', colorPrimary: '#d9dee6', colorSecondary: '#2478FF', trail: 'none', decal: 'arena-2' },
  { topClass: 'defense', blade: 'bastion', core: 'aegis', weight: 'centered', tip: 'flat', finish: 'anodized', colorPrimary: '#FF632D', colorSecondary: '#151922', trail: 'none', decal: 'arena-3' },
];

function Orbiters({ reduced }: { reduced: boolean }) {
  const gs = useRef<(THREE.Group | null)[]>([]);
  const sweep = useRef<THREE.Mesh>(null);
  const t = useRef(0);
  useFrame((state, dt) => {
    if (!reduced) t.current += Math.min(dt, 0.1);
    const T = t.current;
    gs.current.forEach((g, i) => {
      if (!g) return;
      const a = T * (0.45 + i * 0.12) + (i * Math.PI * 2) / 3;
      const r = 1.05 + 0.25 * Math.sin(T * 0.6 + i * 2);
      g.position.set(Math.cos(a) * r, 0, Math.sin(a) * r * 0.85);
    });
    if (sweep.current) sweep.current.rotation.z = -T * 0.5;
    state.camera.position.set(Math.sin(T * 0.05) * 1.2, 3.1, 4.3);
    state.camera.lookAt(0, 0.1, 0);
  });
  return (
    <>
      {/* stadium bowl: engraved rings + sweeping arc */}
      <mesh rotation-x={-Math.PI / 2}><circleGeometry args={[2.4, 96]} /><meshStandardMaterial color="#10131a" metalness={0.6} roughness={0.5} /></mesh>
      {[0.6, 1.2, 1.8, 2.35].map((r, i) => (
        <mesh key={r} rotation-x={-Math.PI / 2} position-y={0.003}>
          <ringGeometry args={[r, r + (i === 3 ? 0.03 : 0.008), 128]} />
          <meshBasicMaterial color={i === 3 ? '#2478FF' : '#C8D0DC'} transparent opacity={i === 3 ? 0.55 : 0.12} />
        </mesh>
      ))}
      <mesh ref={sweep} rotation-x={-Math.PI / 2} position-y={0.004}>
        <ringGeometry args={[2.36, 2.42, 96, 1, 0, Math.PI * 0.4]} />
        <meshBasicMaterial color="#7fb0ff" transparent opacity={0.9} toneMapped={false} />
      </mesh>
      {TRIO.map((c, i) => (
        <group key={i} ref={(g) => { gs.current[i] = g; }} scale={0.62}>
          <SpinningTop config={c} rate={reduced ? 0.05 : 1} speed={30} dir={i === 1 ? -1 : 1} />
        </group>
      ))}
    </>
  );
}

export function ArenaBackdropCanvas({ stage }: { stage: StageApi }) {
  const dev = useDeviceProfile();
  return (
    <Canvas frameloop={stage.frameloop} dpr={[1, dev.maxDpr]} camera={{ position: [0, 3.1, 4.3], fov: 34 }}
      eventSource={stage.eventSource} onCreated={stage.onCreated}
      gl={{ antialias: !dev.lowEnd, alpha: true, powerPreference: 'high-performance' }} style={{ position: 'absolute', inset: 0 }}>
      <Suspense fallback={null}><StudioEnv deferred intensity={0.8} /></Suspense>
      <ambientLight intensity={0.2} />
      <spotLight position={[0, 6, 2]} angle={0.8} penumbra={0.9} intensity={90} />
      <pointLight position={[3, 0.6, 1]} intensity={4} color="#ff7a3d" distance={8} />
      <directionalLight position={[-3, 2, -3]} intensity={1.2} color="#4f86ff" />
      <Orbiters reduced={dev.reducedMotion} />
      <Warmup onReady={stage.onReady} variants={{ screen: true }} />
    </Canvas>
  );
}
