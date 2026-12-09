/**
 * Deferred, Lightformer-only environment (no HDR downloads) with game/venue-specific formers. Same pipeline as
 * three/env.tsx StudioEnv deferred: compile former + PMREM programs asynchronously, render the cube ONCE, assign
 * scene.environment, and hand the job to <Warmup> (setEnvJob) so no program ever compiles synchronously.
 */
import { useEffect, useLayoutEffect, useMemo, type ReactNode } from 'react';
import { createPortal, useThree } from '@react-three/fiber';
import { Lightformer } from '@react-three/drei';
import * as THREE from 'three';
import { useDisposeLater } from './dispose';
import { setEnvJob, warmPMREM } from '../../three/warmup';

const RES = 256;

export interface Former { form?: 'rect' | 'ring' | 'circle'; intensity: number; color?: string; position: [number, number, number]; rotation?: [number, number, number]; scale: [number, number, number] | number }

export function FormerSet({ bg, formers }: { bg: string; formers: Former[] }) {
  return (
    <>
      <color attach="background" args={[bg]} />
      {formers.map((f, i) => (
        <Lightformer key={i} form={f.form ?? 'rect'} intensity={f.intensity} color={f.color ?? '#ffffff'} position={f.position} rotation={f.rotation ?? [0, 0, 0]} scale={f.scale} />
      ))}
    </>
  );
}

export function DeferredEnv({ k, children }: { k: string; children: ReactNode }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const virtual = useMemo(() => new THREE.Scene(), []);
  const [fbo, cube] = useMemo(() => {
    const f = new THREE.WebGLCubeRenderTarget(RES);
    f.texture.type = THREE.HalfFloatType;
    return [f, new THREE.CubeCamera(1, 1000, f)] as const;
  }, []);
  useDisposeLater(() => fbo.dispose(), [fbo]);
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
  }, [gl, scene, virtual, fbo, cube, k]);
  return createPortal(children, virtual);
}
