/**
 * Hidden studio render route: /render/top/:id — full-bleed, transparent background, 3/4 hero angle, no UI.
 * Used by scripts/render-tops.mjs to produce the portrait PNGs in /public/tops. Sets window.__renderReady.
 */
import { Suspense, useEffect, useRef } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows } from '@react-three/drei';
import * as THREE from 'three';
import { COLLECTION_BY_ID, type TopConfig } from '@vortrix/sim';
import { TopModel } from '../../three/TopModel';
import { StudioEnv } from '../../three/env';

declare global { interface Window { __renderReady?: boolean } }

function Ready() {
  const n = useRef(0);
  const { gl } = useThree();
  useFrame(() => {
    n.current++;
    if (n.current === 10) { window.__renderReady = true; gl.domElement.dataset.ready = '1'; }
  });
  return null;
}

function Hero({ config, yaw, procedural }: { config: TopConfig; yaw: number; procedural: boolean }) {
  return (
    <group rotation={[0.1, yaw, -0.06]} position={[0, 0.02, 0]}>
      <TopModel config={config} procedural={procedural} />
    </group>
  );
}

export default function TopRender() {
  const { id = '' } = useParams();
  const [q] = useSearchParams();
  const sig = COLLECTION_BY_ID[id];
  const yaw = Number(q.get('yaw') ?? 0.6);
  // ?elev=<deg> raises the camera (e.g. 40 ≈ the product-render angle), same distance and azimuth
  const elev = q.has('elev') ? (Number(q.get('elev')) * Math.PI) / 180 : Math.asin(1.18 / Math.hypot(2.02, 1.18, 2.32));
  const camPos: [number, number, number] = [Math.cos(elev) * 3.29 * 0.6567, Math.sin(elev) * 3.29, Math.cos(elev) * 3.29 * 0.7541];
  useEffect(() => {
    window.__renderReady = false;
    const prev = [document.documentElement.style.background, document.body.style.background];
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    return () => { [document.documentElement.style.background, document.body.style.background] = prev; };
  }, []);
  if (!sig) return <div style={{ color: '#fff', padding: 24 }}>Unknown top “{id}”</div>;
  // rim light: a hint of the secondary colour, mostly white so it never swamps the primary
  const rim = new THREE.Color(sig.top.colorSecondary).lerp(new THREE.Color('#ffffff'), 0.65).getStyle();
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'transparent' }}>
      <Canvas
        dpr={1}
        camera={{ position: camPos, fov: 21, near: 0.05, far: 50 }}
        gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
        onCreated={({ gl, camera }) => { gl.setClearColor(0x000000, 0); camera.lookAt(0, 0.24, 0); }}
      >
        <Suspense fallback={null}>
          <StudioEnv accent="#9db6ff" warm={sig.top.colorPrimary} intensity={1.15} />
        </Suspense>
        <ambientLight intensity={0.2} />
        <spotLight position={[2.2, 4.2, 2.4]} angle={0.5} penumbra={0.9} intensity={46} />
        <directionalLight position={[-2.5, 1.6, -2.2]} intensity={1.6} color={rim} />
        <directionalLight position={[2.6, 0.5, -2.4]} intensity={1.4} color="#cfd8ff" />
        <pointLight position={[0, 0.9, 1.6]} intensity={1.2} color="#ffffff" />
        <Hero config={sig.top} yaw={yaw} procedural={q.has('procedural')} />
        <ContactShadows position={[0, 0.0, 0]} opacity={0.5} scale={1.7} blur={2.8} far={0.6} resolution={512} color="#000" />
        <Ready />
      </Canvas>
    </div>
  );
}
