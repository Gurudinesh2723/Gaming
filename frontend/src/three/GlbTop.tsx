/**
 * Real textured top model (GLB) with the same motion contract as the procedural TopModel:
 * spinSpeed / wobble / SpinFX / burst KO. Normalised at load: centred on the spin axis, tip at the origin,
 * outer radius 0.5 (the procedural unit size). Programs + textures are compiled/uploaded asynchronously
 * BEFORE the model is shown (the procedural top stays on screen meanwhile), so swapping in a GLB never
 * causes a shader-compile stall.
 */
import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { DRACO_PATH, type ModelEntry } from './topAssets';
import { SpinFX } from './SpinFX';
import type { Detail } from './geometry';

/** Tuned materials, shared by every instance of the same url (bounded set, never disposed). */
const matCache = new Map<string, Map<THREE.Material, THREE.Material>>();

function tuneMaterial(src: THREE.Material, detail: Detail): THREE.Material {
  if (!(src instanceof THREE.MeshStandardMaterial)) return src;
  const maps = [src.map, src.emissiveMap, src.normalMap, src.roughnessMap, src.metalnessMap, src.aoMap];
  for (const t of maps) if (t) t.anisotropy = detail === 'high' ? 8 : 4;
  // scans bake shading into baseColor: keep some diffuse so it reads in dim arenas instead of mirroring the dark room
  if (!src.metalnessMap) src.metalness = Math.min(src.metalness, 0.6);
  if (detail === 'battle') {
    const m = src.clone();
    m.envMapIntensity = 1.15;
    return m;
  }
  // showcase: clear-coated anodized metal like the product renders
  const m = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(m, src);
  m.envMapIntensity = 1.3;
  m.clearcoat = 0.45;
  m.clearcoatRoughness = 0.12;
  m.needsUpdate = true;
  return m;
}

const MAX_H = 0.7;

let compileRT:THREE.WebGLRenderTarget | null = null;

/** compileAsync an object for both the screen and an off-screen (post-processing / reflector) target. */
function compileObject(gl: THREE.WebGLRenderer, obj: THREE.Object3D, camera: THREE.Camera, scene: THREE.Scene) {
  compileRT ??= new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const vis = obj.visible;
  obj.visible = true;
  const prev = gl.getRenderTarget();
  const jobs: Promise<unknown>[] = [];
  try {
    obj.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!m || !('map' in m)) return;
      for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.emissiveMap, m.aoMap]) if (t) gl.initTexture(t);
    });
    gl.setRenderTarget(null);
    jobs.push(gl.compileAsync(obj, camera, scene));
    gl.setRenderTarget(compileRT);
    jobs.push(gl.compileAsync(obj, camera, scene));
  } catch (e) {
    console.warn('[3D] GLB precompile failed', e);
  } finally {
    gl.setRenderTarget(prev);
    obj.visible = vis;
  }
  return Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 8000))]);
}

export interface GlbTopProps {
  url: string;
  entry: ModelEntry;
  detail: Detail;
  /** shown only when true AND compiled */
  show: boolean;
  spinSpeed: number;
  wobble: number;
  burstRef?: { current: number };
  castShadow: boolean;
  /** resolved SpinFX amount source (null = no FX) */
  fx: { current: number } | null;
  color: string;
  blades: number;
  onReady?: () => void;
}

export function GlbTop({ url, entry, detail, show, spinSpeed, wobble, burstRef, castShadow, fx, color, blades, onReady }: GlbTopProps) {
  const gltf = useGLTF(url, DRACO_PATH, true);
  const { gl, camera, scene } = useThree();
  const wobRef = useRef<THREE.Group>(null);
  const spinRef = useRef<THREE.Group>(null);
  const burstG = useRef<THREE.Group>(null);
  const [ready, setReady] = useState(false);

  const { model, height } = useMemo(() => {
    let cache = matCache.get(url);
    if (!cache) { cache = new Map(); matCache.set(url, cache); }
    const inner = gltf.scene.clone(true);
    inner.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.material as THREE.Material;
      let m = cache!.get(src);
      if (!m) { m = tuneMaterial(src, detail); cache!.set(src, m); }
      mesh.material = m;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
    });
    // normalise: optional rotation fix → centre on the spin axis, tip on y = 0, outer radius 0.5
    const rot = new THREE.Group();
    if (entry.rotate) rot.rotation.set(...entry.rotate);
    rot.add(inner);
    rot.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rot);
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
    // outer radius 0.5 like the procedural top, but never taller than MAX_H so cameras framed for the
    // procedural stack still fit (image-to-3D scans tend to come out tall)
    const s = Math.min(0.5 / Math.max(1e-6, Math.max(box.max.x - cx, box.max.z - cz)), MAX_H / Math.max(1e-6, box.max.y - box.min.y));
    const root = new THREE.Group();
    root.scale.setScalar(s);
    root.position.set(-cx * s, -box.min.y * s, -cz * s);
    root.add(rot);
    return { model: root, height: (box.max.y - box.min.y) * s };
  }, [gltf, url, detail, entry.rotate, castShadow]);

  useEffect(() => {
    let dead = false;
    const g = spinRef.current;
    if (!g) return;
    compileObject(gl, g, camera, scene).then(() => { if (!dead) { setReady(true); onReady?.(); } });
    return () => { dead = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, gl, camera, scene]);

  useFrame((_, dt) => {
    const d = Math.min(dt, 0.05);
    if (spinRef.current && spinSpeed) spinRef.current.rotation.y += spinSpeed * d;
    if (wobRef.current) {
      const t = performance.now() / 1000;
      const amp = spinSpeed ? wobble : 0;
      wobRef.current.rotation.x = Math.sin(t * 2.6) * amp;
      wobRef.current.rotation.z = Math.cos(t * 2.6) * amp;
    }
    const b = burstG.current;
    if (!b) return;
    const a = burstRef?.current ?? 0;
    if (a > 0) {
      // burst KO: the whole top pops up, tumbles, lands and shrinks away (no per-part rig on a scanned mesh)
      b.position.set(0, Math.max(0, 0.9 * a - 2.6 * a * a), 0);
      b.rotation.set(a * 6.5, 0, a * -4.2);
      b.scale.setScalar(Math.max(0.001, 1 - THREE.MathUtils.smoothstep(a, 0.9, 2.6)));
    } else if (b.scale.x !== 1 || b.position.y !== 0) {
      b.position.set(0, 0, 0); b.rotation.set(0, 0, 0); b.scale.setScalar(1);
    }
  });

  return (
    <group ref={wobRef} visible={show && ready}>
      <group ref={burstG}>
        {fx && <SpinFX amount={fx} color={color} dir={Math.sign(spinSpeed) || 1} y={entry.fxY ?? height * 0.72} blades={blades} />}
        <group ref={spinRef}>
          <primitive object={model} />
        </group>
      </group>
    </group>
  );
}

/** Swallows GLB load/decode errors so the procedural top simply stays on screen. */
export class GlbErrorBoundary extends Component<{ children: ReactNode; onError?: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.warn('[3D] GLB failed, using procedural model', e); this.props.onError?.(); }
  render() { return this.state.failed ? null : this.props.children; }
}
