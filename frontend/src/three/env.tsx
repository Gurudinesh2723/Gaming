import { useEffect, useLayoutEffect, useMemo } from 'react';
import { createPortal, useThree } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import * as THREE from 'three';
import { setEnvJob, warmPMREM } from './warmup';

interface EnvProps { accent?: string; warm?: string; intensity?: number }

function Formers({ accent = '#2478FF', warm = '#FF632D', intensity = 1 }: EnvProps) {
  return (
    <>
      <color attach="background" args={['#0c0e13']} />
      {/* large dim panels so polished metal never reflects pure black */}
      <Lightformer form="rect" intensity={0.55 * intensity} position={[0, 1.5, -6]} scale={[14, 5, 1]} color="#c9d3e6" />
      <Lightformer form="rect" intensity={0.4 * intensity} position={[-6, 1, 2]} rotation-y={Math.PI / 2} scale={[12, 4, 1]} color="#b9c6dc" />
      <Lightformer form="rect" intensity={0.25 * intensity} position={[0, -3, 0]} rotation-x={-Math.PI / 2} scale={[12, 12, 1]} color="#8d97a8" />
      {/* overhead softbox */}
      <Lightformer form="rect" intensity={3.2 * intensity} position={[0, 5, 0]} rotation-x={Math.PI / 2} scale={[6, 3, 1]} />
      {/* strip lights — give long crisp highlights on machined edges */}
      <Lightformer form="rect" intensity={2.4 * intensity} position={[-4, 1.2, -1]} rotation-y={Math.PI / 2} scale={[5, 0.35, 1]} />
      <Lightformer form="rect" intensity={2.0 * intensity} position={[4, 1.6, 1]} rotation-y={-Math.PI / 2} scale={[5, 0.3, 1]} />
      <Lightformer form="rect" intensity={1.2 * intensity} position={[0, 0.6, 5]} scale={[8, 0.25, 1]} />
      {/* subtle coloured kickers */}
      <Lightformer form="ring" intensity={1.1 * intensity} color={accent} position={[-3, 2, -5]} scale={2.2} />
      <Lightformer form="rect" intensity={0.8 * intensity} color={warm} position={[5, 0.4, -3]} rotation-y={-Math.PI / 3} scale={[2, 0.5, 1]} />
    </>
  );
}

const RES = 256;

/**
 * Offline studio environment built purely from Lightformers (no HDR downloads).
 * `deferred` (every <Stage> canvas): the light-former programs and the PMREM programs are compiled
 * asynchronously first, then the cube is rendered once and assigned to scene.environment; <Warmup> waits for that
 * (see setEnvJob). Without it (e.g. the /render route) drei's synchronous <Environment frames={1}> is used.
 */
export function StudioEnv({ deferred = false, ...props }: EnvProps & { deferred?: boolean }) {
  if (!deferred) {
    return (
      <Environment resolution={RES} frames={1}>
        <Formers {...props} />
      </Environment>
    );
  }
  return <DeferredEnv {...props} />;
}

function DeferredEnv(props: EnvProps) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const virtual = useMemo(() => new THREE.Scene(), []);
  const [fbo, cube] = useMemo(() => {
    const f = new THREE.WebGLCubeRenderTarget(RES);
    f.texture.type = THREE.HalfFloatType;
    return [f, new THREE.CubeCamera(1, 1000, f)] as const;
  }, []);
  useEffect(() => () => fbo.dispose(), [fbo]);
  const { accent, warm, intensity } = props;

  useLayoutEffect(() => {
    let dead = false;
    const job = (async () => {
      const jobs: Promise<unknown>[] = [warmPMREM(gl, RES)];
      const prev = gl.getRenderTarget();
      try {
        gl.setRenderTarget(fbo);
        jobs.push(gl.compileAsync(virtual, cube.children[0] as THREE.Camera));
      } finally { gl.setRenderTarget(prev); }
      await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 8000))]);
      if (dead) return;
      const ac = gl.autoClear;
      gl.autoClear = true;
      cube.update(gl, virtual);
      gl.autoClear = ac;
      scene.environment = fbo.texture;
    })();
    setEnvJob(scene, job);
    return () => { dead = true; if (scene.environment === fbo.texture) scene.environment = null; };
  }, [gl, scene, virtual, fbo, cube, accent, warm, intensity]);

  return createPortal(<Formers {...props} />, virtual);
}

export { useMediaQuery, useDeviceProfile } from './device';
