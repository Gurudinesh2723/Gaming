/**
 * Shader warm-up. On ANGLE/D3D11 (most Windows laptops) a single MeshPhysicalMaterial program can take
 * 0.3–1.5 s to compile, and three.js compiles lazily on the first render — synchronously, on the main thread.
 * A product viewer has ~12 such programs, so the first frame froze the page for 5–9 s.
 *
 * <Warmup> compiles every program the scene needs with renderer.compileAsync (KHR_parallel_shader_compile:
 * the GPU process compiles on its own threads while we poll) BEFORE the first frame is rendered, then tells the
 * <Stage> it is ready. Programs differ by render target (tone-mapped screen vs. linear off-screen buffers used by
 * post-processing / reflectors), so callers say which variants they render.
 *
 * <SmoothDowngrade> wraps PerformanceMonitor: on a sustained FPS decline it first pre-compiles the programs the
 * cheaper configuration will need, and only then switches — so the downgrade itself can never cause a freeze.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useThree, type RootState } from '@react-three/fiber';
import { PerformanceMonitor } from '@react-three/drei';
import * as THREE from 'three';

export interface Variants {
  /** tone-mapped render straight to the canvas (no post-processing) */
  screen?: boolean;
  /** render into an off-screen target (EffectComposer, MeshReflectorMaterial, …) */
  offscreen?: boolean;
  /** extra materials that are not in the scene yet but will be (e.g. the low-quality floor) */
  extra?: THREE.Material[];
  /**
   * tone mapping the screen variant will use. @react-three/postprocessing's EffectComposer sets
   * gl.toneMapping = NoToneMapping while mounted and restores R3F's ACES on unmount, so a downgrade that removes
   * the composer must compile the screen variant with ACES, not with the current renderer value.
   */
  screenToneMapping?: THREE.ToneMapping;
}

let rt: THREE.WebGLRenderTarget | null = null;
const offscreenTarget = () => (rt ??= new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));

/** Compile (asynchronously where supported) every program `scene` needs for the given variants. */
export function precompile(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, v: Variants, timeoutMs = 10000): Promise<void> {
  const prev = gl.getRenderTarget();
  const jobs: Promise<unknown>[] = [];
  const before = new Set(gl.info.programs ?? []);
  let tmp: THREE.Scene | null = null;
  if (v.extra?.length) {
    tmp = new THREE.Scene();
    const g = new THREE.PlaneGeometry(1, 1);
    for (const m of v.extra) { const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true; tmp.add(mesh); }
  }
  try {
    const targets: (THREE.WebGLRenderTarget | null)[] = [];
    if (v.screen !== false) targets.push(null);
    if (v.offscreen) targets.push(offscreenTarget());
    const tm = gl.toneMapping;
    for (const t of targets) {
      gl.setRenderTarget(t);
      if (t === null && v.screenToneMapping !== undefined) gl.toneMapping = v.screenToneMapping;
      try {
        jobs.push(gl.compileAsync(scene, camera));
        if (tmp) jobs.push(gl.compileAsync(tmp, camera, scene));
      } finally { gl.toneMapping = tm; }
    }
  } catch (e) {
    console.warn('[3D] precompile failed', e);
  } finally {
    gl.setRenderTarget(prev);
  }
  // compileAsync polls material.currentProgram — while the live scene keeps rendering another variant (e.g. the
  // composer's NoToneMapping one) that pointer flips back to an already-linked program and the promise resolves
  // before the new variant has linked. Wait on the newly created programs themselves as well.
  const fresh = (gl.info.programs ?? []).filter((p) => !before.has(p)) as unknown as { isReady?: () => boolean; getUniforms?: () => unknown }[];
  const t0 = performance.now();
  const linked = new Promise<void>((resolve) => {
    const tick = () => {
      // released programs (material disposed meanwhile) are skipped; never wait longer than 4 s here
      const live = new Set(gl.info.programs ?? []);
      if (performance.now() - t0 > 4000 || fresh.every((p) => !live.has(p as never) || !p.isReady || p.isReady())) resolve();
      else setTimeout(tick, 16);
    };
    tick();
  }).then(async () => {
    // a program's first use runs synchronous GL queries (uniform reflection + info logs); doing that for ~20
    // programs in the frame that switches variants is a 0.3–0.7 s stall on ANGLE. Touch them one per task now.
    // A program that is still compiling would make that query block until it links (measured 0.2 to 0.85 s on
    // ANGLE), so keep waiting on stragglers (up to 8 s overall) instead of forcing them.
    for (const p of fresh) {
      while (p.isReady && !p.isReady() && performance.now() - t0 < 8000 && (gl.info.programs ?? []).includes(p as never)) await new Promise((r) => setTimeout(r, 16));
      if (!(gl.info.programs ?? []).includes(p as never)) continue;
      try { p.getUniforms?.(); } catch { /* reflected on first draw instead */ }
      await new Promise((r) => setTimeout(r, 0));
    }
  });
  return Promise.race([
    Promise.all([...jobs, linked]).then(() => undefined),
    new Promise<void>((r) => setTimeout(r, timeoutMs)),
  ]);
}

/* ---------------------------------------------------------------- environment hand-off */
/**
 * A deferred <StudioEnv> registers the promise of its async set-up here (compile its light-former programs and
 * the PMREM programs, then render the cube once and assign scene.environment). Warmup waits for it: every
 * envMap'd material needs the env present at compile time, and PMREM must never compile synchronously.
 */
export function setEnvJob(scene: THREE.Scene, job: Promise<unknown>) { scene.userData.__envJob = job; }
function envJob(scene: THREE.Scene): Promise<unknown> { return (scene.userData.__envJob as Promise<unknown> | undefined) ?? Promise.resolve(); }

const pmremWarm = new WeakMap<THREE.WebGLRenderer, Map<number, Promise<void>>>();
/**
 * Start compiling (in parallel) the two PMREM programs three.js will need to pre-filter a `size`² cube env map.
 * three only offers a synchronous compile path for them (PMREMGenerator → renderer.compile + immediate use), which
 * costs 150–300 ms on ANGLE. We create identical programs early (same ShaderMaterial source + defines ⇒ same
 * program-cache key) and wait for KHR_parallel_shader_compile; the real PMREM pass then reuses them.
 * Uses PMREMGenerator internals (three r170); any failure just falls back to the default behaviour.
 */
export function warmPMREM(gl: THREE.WebGLRenderer, size: number): Promise<void> {
  let m = pmremWarm.get(gl);
  if (!m) pmremWarm.set(gl, (m = new Map()));
  const hit = m.get(size);
  if (hit) return hit;
  let job: Promise<void> = Promise.resolve();
  try {
    type PM = THREE.PMREMGenerator & { _setSize(n: number): void; _allocateTargets(): THREE.WebGLRenderTarget; _lodPlanes: THREE.BufferGeometry[]; _cubemapMaterial: THREE.Material | null; _blurMaterial: THREE.Material | null; _pingPongRenderTarget: THREE.WebGLRenderTarget | null };
    const pm = new THREE.PMREMGenerator(gl) as PM;
    pm._setSize(size);
    const target = pm._allocateTargets();
    const prev = gl.getRenderTarget();
    const s = new THREE.Scene();
    try {
      gl.setRenderTarget(target);
      pm.compileCubemapShader();
      if (pm._cubemapMaterial && pm._blurMaterial) {
        for (const mat of [pm._cubemapMaterial, pm._blurMaterial]) { const mesh = new THREE.Mesh(pm._lodPlanes[0], mat); mesh.frustumCulled = false; s.add(mesh); }
        job = gl.compileAsync(s, new THREE.OrthographicCamera()).then(() => undefined);
      }
    } finally { gl.setRenderTarget(prev); }
    // keep the materials (and therefore the programs) alive; drop only the scratch targets
    job = job.then(() => { target.dispose(); pm._pingPongRenderTarget?.dispose(); });
  } catch (e) {
    console.warn('[3D] PMREM warm-up skipped', e);
  }
  m.set(size, job);
  return job;
}

/* ---------------------------------------------------------------- shadow-map programs */
const SHADOW_SIDE: Record<number, THREE.Side> = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };
type Caster = THREE.Mesh & { customDepthMaterial?: THREE.Material; customDistanceMaterial?: THREE.Material };
/**
 * The shadow pass renders every caster with an internal MeshDepthMaterial / MeshDistanceMaterial variant (side,
 * map, alpha…) that renderer.compile never sees — so its programs compiled synchronously inside the first frame.
 * Build look-alike proxies (same parameters ⇒ same program-cache key) and compile them asynchronously.
 */
function warmShadows(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): Promise<unknown> {
  if (!gl.shadowMap.enabled) return Promise.resolve();
  let spot = false, point = false;
  scene.traverseVisible((o) => { const l = o as THREE.Light; if (l.isLight && l.castShadow) { if ((l as THREE.PointLight).isPointLight) point = true; else spot = true; } });
  if (!spot && !point) return Promise.resolve();
  const tmp = new THREE.Scene();
  const seen = new Set<string>();
  const add = (o: Caster, mat: THREE.Material, kind: 'depth' | 'distance') => {
    const m = mat as THREE.MeshStandardMaterial;
    const side = m.shadowSide ?? SHADOW_SIDE[m.side] ?? THREE.BackSide;
    const inst = (o as unknown as THREE.InstancedMesh).isInstancedMesh === true;
    const key = [kind, side, !!m.map, !!m.alphaMap, m.alphaTest > 0, !!m.displacementMap, inst, inst && !!(o as unknown as THREE.InstancedMesh).instanceColor, (o as THREE.Mesh).isMesh, o.geometry?.uuid].join('|');
    if (seen.has(key)) return;
    seen.add(key);
    const d: THREE.Material = kind === 'depth' ? new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }) : new THREE.MeshDistanceMaterial();
    Object.assign(d, { side, map: m.map ?? null, alphaMap: m.alphaMap ?? null, alphaTest: m.alphaTest, displacementMap: m.displacementMap ?? null, displacementScale: m.displacementScale ?? 1, displacementBias: m.displacementBias ?? 0 });
    let proxy: THREE.Object3D;
    if (inst) {
      const im = new THREE.InstancedMesh(o.geometry, d, 1);
      im.instanceColor = (o as unknown as THREE.InstancedMesh).instanceColor;
      proxy = im;
    } else proxy = new THREE.Mesh(o.geometry, d);
    proxy.frustumCulled = false;
    tmp.add(proxy);
  };
  scene.traverse((obj) => {
    const o = obj as Caster;
    if (!o.castShadow || !o.material || !o.geometry) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const mat of mats) {
      if (spot) { if (o.customDepthMaterial) add(o, o.customDepthMaterial, 'depth'); else add(o, mat, 'depth'); }
      if (point) { if (o.customDistanceMaterial) add(o, o.customDistanceMaterial, 'distance'); else add(o, mat, 'distance'); }
    }
  });
  if (!tmp.children.length) return Promise.resolve();
  const prev = gl.getRenderTarget();
  try {
    gl.setRenderTarget(offscreenTarget());
    // proxies are never disposed: disposing would release the (shared) programs before the shadow pass uses them
    return gl.compileAsync(tmp, camera);
  } catch (e) {
    console.warn('[3D] shadow warm-up skipped', e);
    return Promise.resolve();
  } finally { gl.setRenderTarget(prev); }
}

/* ---------------------------------------------------------------- discovery frame */
/**
 * Runs one frame of the R3F loop (all useFrame subscribers: EffectComposer passes, MeshReflectorMaterial's mirror
 * render + blur, ContactShadows, …) with gl.render() swapped for "compile asynchronously what this call would
 * draw, for this render target / tone mapping". Nothing is drawn, so nothing compiles synchronously, and every
 * pass program — including ones three never exposes (bloom mip chain, reflector blur) — is compiled in parallel
 * before the first visible frame. Timestamp = current clock ⇒ delta 0, animations do not advance.
 */
function discoveryFrame(state: RootState): Promise<unknown>[] {
  const { gl } = state;
  const jobs: Promise<unknown>[] = [];
  const seen = new Set<string>();
  const real = gl.render;
  const tmpGeo = new THREE.PlaneGeometry(1, 1);
  gl.render = function discover(scene: THREE.Object3D, camera: THREE.Camera) {
    try {
      const target = gl.getRenderTarget();
      const mats = scene.children.map((c) => (c as THREE.Mesh).material as THREE.Material | undefined).filter(Boolean).map((m) => m!.uuid).join(',');
      const k = `${scene.uuid}|${target ? 'rt' : 'screen'}|${gl.toneMapping}|${mats}`;
      if (seen.has(k)) return;
      seen.add(k);
      jobs.push(gl.compileAsync(scene, camera));
      const override = (scene as THREE.Scene).overrideMaterial;
      if (override) {
        const s = new THREE.Scene();
        s.add(new THREE.Mesh(tmpGeo, override));
        jobs.push(gl.compileAsync(s, camera, scene as THREE.Scene));
      }
    } catch (e) {
      console.warn('[3D] discovery compile failed', e);
    }
  } as typeof gl.render;
  try {
    state.advance(state.clock.elapsedTime, true);
  } catch (e) {
    console.warn('[3D] discovery frame failed', e);
  } finally {
    gl.render = real;
  }
  return jobs;
}

/* ---------------------------------------------------------------- texture upload */
/** Upload every texture the scene uses a few per frame (an uncompressed 1024² canvas upload is 5–30 ms). */
async function uploadTextures(gl: THREE.WebGLRenderer, scene: THREE.Scene, isDead: () => boolean) {
  const tex = new Set<THREE.Texture>();
  scene.traverse((o) => {
    const mm = (o as THREE.Mesh).material;
    if (!mm) return;
    for (const m of Array.isArray(mm) ? mm : [mm]) {
      for (const v of Object.values(m)) {
        const t = v as THREE.Texture;
        if (t && t.isTexture && !(t as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture && t.image) tex.add(t);
      }
      const u = (m as THREE.ShaderMaterial).uniforms;
      if (u) for (const k in u) { const t = u[k]?.value as THREE.Texture; if (t && t.isTexture && !(t as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture && t.image) tex.add(t); }
    }
  });
  let budget = 0;
  for (const t of tex) {
    if (isDead()) return;
    const a = performance.now();
    try { gl.initTexture(t); } catch { /* uploaded on first use instead */ }
    budget += performance.now() - a;
    if (budget > 12) { budget = 0; await new Promise((r) => requestAnimationFrame(r)); }
  }
}

/**
 * Everything a canvas needs before its first visible frame: env (deferred StudioEnv), the scene for the requested
 * variants, every pass program found by a discovery frame, shadow-map programs, then texture uploads.
 */
export async function warmScene(state: RootState, v: Variants, isDead: () => boolean = () => false, timeoutMs = 10000) {
  const { gl, scene, camera } = state;
  await Promise.race([envJob(scene), new Promise((r) => setTimeout(r, timeoutMs))]);
  if (isDead()) return;
  // transmissive materials are also drawn into three's linear transmission buffer
  let transmissive = false;
  scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshPhysicalMaterial | undefined; if (m && !Array.isArray(m) && m.transmission > 0) transmissive = true; });
  const jobs: Promise<unknown>[] = [precompile(gl, scene, camera, { ...v, offscreen: v.offscreen || transmissive }, timeoutMs)];
  jobs.push(...discoveryFrame(state));
  jobs.push(warmShadows(gl, scene, camera));
  await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, timeoutMs))]);
  if (isDead()) return;
  await uploadTextures(gl, scene, isDead);
}

/**
 * Place as the LAST child of a <Canvas>. After the scene has mounted it compiles all programs (see warmScene),
 * then calls onReady.
 */
export function Warmup({ onReady, variants }: { onReady: () => void; variants: Variants }) {
  const get = useThree((s) => s.get);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const cb = useRef(onReady);
  cb.current = onReady;
  const v = useRef(variants);
  v.current = variants;
  useEffect(() => {
    let dead = false;
    // one frame later so layout effects (env, lights, composer) have run
    const raf = requestAnimationFrame(() => {
      if (dead) return;
      warmScene(get(), v.current, () => dead)
        .catch((e) => console.warn('[3D] warm-up failed', e))
        .then(() => { if (!dead) cb.current(); });
    });
    return () => { dead = true; cancelAnimationFrame(raf); };
  }, [get, gl, scene, camera]);
  return null;
}

/** PerformanceMonitor that pre-compiles the cheaper configuration before switching to it. */
export function SmoothDowngrade({ enabled = true, onDecline, prepare }: { enabled?: boolean; onDecline: () => void; prepare: Variants }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const busy = useRef(false);
  const cb = useRef(onDecline);
  cb.current = onDecline;
  if (!enabled) return null;
  return (
    <PerformanceMonitor
      onDecline={() => {
        if (busy.current) return;
        busy.current = true;
        precompile(gl, scene, camera, prepare).then(() => cb.current());
      }}
    />
  );
}

/**
 * Keeps showing the previous children while new ones (different `k`) compile hidden, then swaps — so changing a
 * part/finish in the builder never blocks on synchronous shader compilation.
 */
export function AsyncSwap({ k, offscreen = false, children }: { k: string; offscreen?: boolean; children: ReactNode }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const [shown, setShown] = useState(k);
  const last = useRef<ReactNode>(children);
  if (k === shown) last.current = children;
  const pending = useRef<THREE.Group>(null);
  useEffect(() => {
    if (k === shown) return;
    const g = pending.current;
    if (!g) { setShown(k); return; }
    let dead = false;
    const prev = gl.getRenderTarget();
    const jobs: Promise<unknown>[] = [];
    try {
      gl.setRenderTarget(null);
      jobs.push(gl.compileAsync(g, camera, scene));
      if (offscreen) { gl.setRenderTarget(offscreenTarget()); jobs.push(gl.compileAsync(g, camera, scene)); }
    } catch { /* fall through: swap anyway */ } finally { gl.setRenderTarget(prev); }
    Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 8000))]).then(() => { if (!dead) setShown(k); });
    return () => { dead = true; };
  }, [k, shown, gl, scene, camera, offscreen]);
  if (k === shown) return <group key={k} visible>{children}</group>;
  return (
    <>
      <group key={shown} visible>{last.current}</group>
      <group key={k} ref={pending} visible={false}>{children}</group>
    </>
  );
}

/**
 * Render this when post-processing is OFF. @react-three/postprocessing's EffectComposer forces NoToneMapping while
 * mounted and its "restore" can capture a stale value (StrictMode / remounts), leaving the renderer without tone
 * mapping after a downgrade — which both changes the look and forces every material to recompile mid-animation.
 */
export function ScreenToneMapping({ value = THREE.ACESFilmicToneMapping }: { value?: THREE.ToneMapping }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => { gl.toneMapping = value; }, [gl, value]);
  return null;
}
