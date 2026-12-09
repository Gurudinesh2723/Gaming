/**
 * GPU particle pools. Every particle is integrated analytically in the vertex shader from its spawn state
 * (position, velocity, drag, gravity, birth time), so a frame costs exactly one draw call per pool and ZERO CPU work
 * besides writing freshly emitted particles into a ring buffer (partial attribute uploads).
 *
 * The pool clock (`uTime`) is advanced by real dt × playback rate, so slow motion / pause apply to all effects.
 */
import { forwardRef, useEffect, useImperativeHandle, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useDisposeLater } from './dispose';

export interface EmitOpts {
  /** count of particles */
  n: number;
  x: number; y: number; z: number;
  /** spawn jitter radius (xz) / height */
  jitter?: number; jitterY?: number;
  /** base velocity + random cone */
  vx?: number; vy?: number; vz?: number;
  spread?: number; // random velocity magnitude added in all directions
  up?: number;     // random extra +y velocity
  life?: number; lifeVar?: number;
  size?: number; size1?: number; sizeVar?: number;
  gravity?: number; drag?: number;
  color: THREE.Color; colorVar?: number; alpha?: number;
  spin?: number;
}

export interface ParticlesHandle {
  emit(o: EmitOpts): void;
  /** current pool time */
  readonly time: number;
}

const vert = /* glsl */ `
attribute vec4 aStart;   // xyz, birth
attribute vec4 aVel;     // xyz, life
attribute vec4 aParams;  // size0, size1, gravity, drag
attribute vec4 aColor;   // rgb, alpha
attribute vec2 aSpin;    // rot0, rotSpeed
uniform float uTime;
uniform float uFloor;
uniform float uStretch;
varying vec2 vUv;
varying vec4 vColor;
varying float vAge;
void main() {
  float age = uTime - aStart.w;
  float life = aVel.w;
  if (age < 0.0 || age > life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vColor = vec4(0.0); return; }
  float k = aParams.w;
  float disp = k > 0.0001 ? (1.0 - exp(-k * age)) / k : age;
  vec3 p = aStart.xyz + aVel.xyz * disp;
  p.y -= 0.5 * aParams.z * age * age;
  vec3 vel = aVel.xyz * exp(-k * age) - vec3(0.0, aParams.z * age, 0.0);
  if (p.y < uFloor) { p.y = uFloor; vel.y = 0.0; }
  float u = age / life;
  float size = mix(aParams.x, aParams.y, u);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vec2 c = position.xy;
  if (uStretch > 0.0) {
    vec3 vv = (modelViewMatrix * vec4(vel, 0.0)).xyz;
    float sp = length(vv.xy);
    vec2 dir = sp > 0.0001 ? vv.xy / sp : vec2(0.0, 1.0);
    vec2 side = vec2(-dir.y, dir.x);
    float len = size + sp * uStretch;
    mv.xy += side * c.x * size + dir * (c.y - 0.5) * len;
  } else {
    float r = aSpin.x + aSpin.y * age;
    float cs = cos(r), sn = sin(r);
    mv.xy += vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs) * size;
  }
  gl_Position = projectionMatrix * mv;
  vUv = uv;
  float fin = smoothstep(0.0, 0.08, u);
  float fout = 1.0 - smoothstep(0.55, 1.0, u);
  vColor = vec4(aColor.rgb, aColor.a * fin * fout);
  vAge = u;
}`;

const frag = /* glsl */ `
uniform sampler2D uMap;
uniform float uHot;
varying vec2 vUv;
varying vec4 vColor;
varying float vAge;
void main() {
  float a = texture2D(uMap, vUv).a * vColor.a;
  if (a < 0.004) discard;
  // hot particles (fire / sparks) cool down from white-yellow to their colour
  vec3 col = mix(vColor.rgb, vColor.rgb * vec3(1.6, 1.3, 1.0) + vec3(0.6, 0.45, 0.2), uHot * (1.0 - vAge) * (1.0 - vAge));
  gl_FragColor = vec4(col, a);
}`;

export interface ParticlesProps {
  max: number;
  map: THREE.Texture;
  additive?: boolean;
  /** velocity stretch (sparks) — 0 = round billboards */
  stretch?: number;
  hot?: number;
  floor?: number;
  timeScale: { current: number };
  renderOrder?: number;
}

export const Particles = forwardRef<ParticlesHandle, ParticlesProps>(function Particles({ max, map, additive = false, stretch = 0, hot = 0, floor = 0, timeScale, renderOrder = 10 }, ref) {
  const st = useMemo(() => {
    const g = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    g.setAttribute('uv', quad.getAttribute('uv'));
    const mk = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage);
    const aStart = mk(4), aVel = mk(4), aParams = mk(4), aColor = mk(4), aSpin = mk(2);
    // everything starts "dead" (birth far in the future)
    for (let i = 0; i < max; i++) aStart.array[i * 4 + 3] = 1e9;
    g.setAttribute('aStart', aStart); g.setAttribute('aVel', aVel); g.setAttribute('aParams', aParams); g.setAttribute('aColor', aColor); g.setAttribute('aSpin', aSpin);
    g.instanceCount = max;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    const m = new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uTime: { value: 0 }, uMap: { value: map }, uFloor: { value: floor }, uStretch: { value: stretch }, uHot: { value: hot } },
    });
    return { g, m, aStart, aVel, aParams, aColor, aSpin, cursor: 0, lo: Infinity, hi: -1, time: 0 };
  }, [max, map, additive, stretch, hot, floor]);
  useDisposeLater(() => { st.g.dispose(); st.m.dispose(); }, [st]);

  useImperativeHandle(ref, () => ({
    get time() { return st.time; },
    emit(o) {
      const s = st.aStart.array as Float32Array, v = st.aVel.array as Float32Array, p = st.aParams.array as Float32Array, c = st.aColor.array as Float32Array, r = st.aSpin.array as Float32Array;
      const n = Math.min(o.n, max);
      const jit = o.jitter ?? 0, jy = o.jitterY ?? 0, spr = o.spread ?? 0, up = o.up ?? 0;
      const life = o.life ?? 1, lv = o.lifeVar ?? 0.3, size = o.size ?? 0.3, size1 = o.size1 ?? size, sv = o.sizeVar ?? 0.3;
      const cv = o.colorVar ?? 0.1, al = o.alpha ?? 1;
      for (let k = 0; k < n; k++) {
        const i = st.cursor;
        st.cursor = (st.cursor + 1) % max;
        if (i < st.lo) st.lo = i;
        if (i > st.hi) st.hi = i;
        const a = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random()) * jit;
        s[i * 4] = o.x + Math.cos(a) * rr; s[i * 4 + 1] = o.y + Math.random() * jy; s[i * 4 + 2] = o.z + Math.sin(a) * rr; s[i * 4 + 3] = st.time;
        // random direction in a sphere
        const u1 = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, sq = Math.sqrt(1 - u1 * u1), m = spr * (0.35 + Math.random() * 0.65);
        v[i * 4] = (o.vx ?? 0) + Math.cos(th) * sq * m;
        v[i * 4 + 1] = (o.vy ?? 0) + Math.abs(u1) * m * 0.6 + Math.random() * up;
        v[i * 4 + 2] = (o.vz ?? 0) + Math.sin(th) * sq * m;
        v[i * 4 + 3] = life * (1 - lv + Math.random() * lv * 2);
        const sz = 1 - sv + Math.random() * sv * 2;
        p[i * 4] = size * sz; p[i * 4 + 1] = size1 * sz; p[i * 4 + 2] = o.gravity ?? 0; p[i * 4 + 3] = o.drag ?? 0;
        const w = 1 - cv + Math.random() * cv * 2;
        c[i * 4] = o.color.r * w; c[i * 4 + 1] = o.color.g * w; c[i * 4 + 2] = o.color.b * w; c[i * 4 + 3] = al;
        r[i * 2] = Math.random() * 6.28; r[i * 2 + 1] = (Math.random() - 0.5) * (o.spin ?? 1.2);
      }
    },
  }), [st, max]);

  useFrame((_, rdt) => {
    st.time += Math.min(rdt, 0.05) * timeScale.current;
    st.m.uniforms.uTime.value = st.time;
    if (st.hi >= 0) {
      const lo = st.lo, cnt = st.hi - lo + 1;
      for (const [att, n] of [[st.aStart, 4], [st.aVel, 4], [st.aParams, 4], [st.aColor, 4], [st.aSpin, 2]] as const) {
        att.clearUpdateRanges();
        att.addUpdateRange(lo * n, cnt * n);
        att.needsUpdate = true;
      }
      st.lo = Infinity; st.hi = -1;
    }
  });

  return <mesh geometry={st.g} material={st.m} frustumCulled={false} renderOrder={renderOrder} />;
});

/* ---------------------------------------------------------------- sprite textures (static files / tiny canvas) */
const texCache = new Map<string, THREE.Texture>();
const loader = typeof window !== 'undefined' ? new THREE.TextureLoader() : null;

/** Load a static texture once (shared by every canvas on the page). */
export function staticTex(url: string, o: { srgb?: boolean; repeat?: number; aniso?: number } = {}): THREE.Texture {
  const key = `${url}|${o.srgb ?? true}|${o.repeat ?? 0}`;
  let t = texCache.get(key);
  if (!t) {
    t = loader!.load(url);
    if (o.srgb !== false) t.colorSpace = THREE.SRGBColorSpace;
    if (o.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(o.repeat, o.repeat); }
    t.anisotropy = o.aniso ?? 4;
    texCache.set(key, t);
  }
  return t;
}

/** Wait until every texture in the list has its image (so Warmup can upload them before the first frame). */
export function texturesReady(urls: string[]): Promise<void> {
  return Promise.all(urls.map((u) => new Promise<void>((res) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { (img.decode ? img.decode() : Promise.resolve()).catch(() => undefined).then(() => res()); };
    img.onerror = () => res();
    img.src = u;
  }))).then(() => undefined);
}

/** 64² soft dot (alpha), tiny → fine to make at runtime. */
export function dotTex(): THREE.Texture {
  let t = texCache.get('__dot');
  if (!t) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.35, 'rgba(255,255,255,0.6)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    t = new THREE.CanvasTexture(c);
    texCache.set('__dot', t);
  }
  return t;
}
