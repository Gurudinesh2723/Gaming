/**
 * Bloom + vignette post-processing, built directly on `postprocessing` (same effects/look as
 * @react-three/postprocessing's <EffectComposer><Bloom/><Vignette/></EffectComposer>) but:
 *  - no throw-away WebGL context: the R3F wrapper calls three-stdlib's isWebGL2Available() on every mount,
 *    which creates (and later loses) a whole extra context — we read gl.capabilities instead;
 *  - its passes render through gl.render(), so <Warmup>'s discovery frame sees every pass program and
 *    compiles them asynchronously before the first visible frame (no 100–300 ms first-frame stall);
 *  - forces NoToneMapping only while mounted and restores ACES deterministically.
 */
import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { BlendFunction, BloomEffect, EffectComposer, EffectPass, RenderPass, VignetteEffect } from 'postprocessing';

export interface BloomVignetteProps {
  multisampling?: number;
  bloom?: { intensity?: number; luminanceThreshold?: number; luminanceSmoothing?: number; mipmapBlur?: boolean };
  vignette?: { offset?: number; darkness?: number };
  /** tone mapping to restore when unmounted (R3F default) */
  restoreToneMapping?: THREE.ToneMapping;
}

export function BloomVignette({ multisampling = 4, bloom = {}, vignette = {}, restoreToneMapping = THREE.ACESFilmicToneMapping }: BloomVignetteProps) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const { intensity = 1, luminanceThreshold = 0.9, luminanceSmoothing = 0.025, mipmapBlur = true } = bloom;
  const { offset = 0.5, darkness = 0.5 } = vignette;
  const composer = useMemo(() => {
    const c = new EffectComposer(gl, {
      multisampling: gl.capabilities.isWebGL2 && multisampling > 0 ? multisampling : 0,
      frameBufferType: THREE.HalfFloatType,
    });
    c.addPass(new RenderPass(scene, camera));
    c.addPass(new EffectPass(
      camera,
      new BloomEffect({ blendFunction: BlendFunction.ADD, mipmapBlur, intensity, luminanceThreshold, luminanceSmoothing }),
      new VignetteEffect({ offset, darkness }),
    ));
    return c;
  }, [gl, scene, camera, multisampling, mipmapBlur, intensity, luminanceThreshold, luminanceSmoothing, offset, darkness]);

  useEffect(() => () => composer.dispose(), [composer]);
  useEffect(() => { composer.setSize(size.width, size.height); }, [composer, size.width, size.height]);
  // the composer writes linear HDR into its buffers and the final effect pass handles output; the scene must not
  // be tone-mapped twice
  useEffect(() => {
    gl.toneMapping = THREE.NoToneMapping;
    return () => { gl.toneMapping = restoreToneMapping; };
  }, [gl, restoreToneMapping]);

  useFrame((_, dt) => {
    const ac = gl.autoClear;
    gl.autoClear = true;
    composer.render(dt);
    gl.autoClear = ac;
  }, 1);
  return null;
}
