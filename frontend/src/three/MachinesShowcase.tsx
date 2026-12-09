/**
 * Canvas half of the machines row: a row (desktop) / 2×2 grid (mobile) of spinning tops in ONE shared canvas.
 * The DOM half (labels, hover buttons) is the light MachinesShowcase in ./index.
 */
import { Suspense, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { TopConfig } from '@vortrix/sim';
import { SpinningTop } from './SpinFX';
import { StudioEnv } from './env';
import { Warmup } from './warmup';
import type { StageApi } from './Stage';

export interface MachineEntry { config: TopConfig; label: string; name: string; blurb?: string; accent?: string }

const TOP_ROW_FRAC = 0.62; // share of each cell height taken by the 3D stage

function Placed({ i, n, cols, entry, rate, hovered }: { i: number; n: number; cols: number; entry: MachineEntry; rate: { current: number }; hovered: { current: number } }) {
  const { viewport, camera, size } = useThree();
  const g = useRef<THREE.Group>(null);
  const rows = Math.ceil(n / cols);
  const origin = useMemo(() => new THREE.Vector3(), []);
  const vp = viewport.getCurrentViewport(camera, origin, size);
  const col = i % cols, row = Math.floor(i / cols);
  const fx = (col + 0.5) / cols;
  const fy = (row + TOP_ROW_FRAC * 0.6) / rows;
  const x = (fx - 0.5) * vp.width, y = (0.5 - fy) * vp.height;
  const cellW = vp.width / cols, cellH = (vp.height / rows) * TOP_ROW_FRAC;
  const s = Math.min(cellW * 0.78, cellH * 1.55);
  useFrame((st, dt) => {
    if (!g.current) return;
    const on = hovered.current === i;
    const k = THREE.MathUtils.damp(g.current.userData.k ?? 0, on ? 1 : 0, 5, Math.min(dt, 0.1));
    g.current.userData.k = k;
    g.current.scale.setScalar(s * (1 + 0.08 * k));
    g.current.rotation.x = 0.55 + k * 0.25;
    g.current.position.y = y + Math.sin(st.clock.elapsedTime * 1.3 + i) * 0.015 * s;
  });
  return (
    <group ref={g} position={[x, y, 0]} rotation={[0.55, 0, 0]} scale={s}>
      <group position-y={-0.25}>
        <SpinningTop config={entry.config} rate={rate} speed={32} dir={i % 2 ? -1 : 1} />
      </group>
    </group>
  );
}

function Lights() {
  return (
    <>
      <ambientLight intensity={0.25} />
      <spotLight position={[0, 6, 6]} angle={0.7} penumbra={0.9} intensity={160} color="#f2f5ff" />
      <directionalLight position={[-4, 2, -3]} intensity={1.2} color="#4f86ff" />
      <pointLight position={[5, 0, 2]} intensity={6} color="#ff7a3d" distance={12} />
    </>
  );
}

export function MachinesCanvas({ entries, cols, rates, hovered, stage, maxDpr }: {
  entries: MachineEntry[]; cols: number; rates: { current: number }[]; hovered: { current: number }; stage: StageApi; maxDpr: number;
}) {
  return (
    <Canvas
      frameloop={stage.frameloop}
      dpr={[1, maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [0, 0, 8], fov: 30, near: 0.1, far: 40 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <Suspense fallback={null}><StudioEnv deferred intensity={0.9} /></Suspense>
      <Lights />
      {entries.map((e, i) => (
        <Placed key={i} i={i} n={entries.length} cols={cols} entry={e} rate={rates[i]} hovered={hovered} />
      ))}
      <Warmup onReady={stage.onReady} variants={{ screen: true }} />
    </Canvas>
  );
}
