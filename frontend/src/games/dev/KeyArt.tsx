/**
 * DEV-ONLY key art stage: /dev/games/keyart?id=poker|chainburst|turbodrift&v=card|hero
 * Stages each game's own 3D assets (androids, card atlas, kart models, track + city, shared stadium) in a static
 * hero composition with a cinematic camera, depth of field, bloom, haze and grading. scripts/keyart.mjs captures it
 * (several sub frames for camera pan motion blur) and finishes the JPEGs with sharp. Never linked from production
 * navigation; only reachable through the DEV guarded /dev/games route.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import { useSearchParams } from 'react-router-dom';
import * as THREE from 'three';
import {
  BloomEffect, ChromaticAberrationEffect, DepthOfFieldEffect, Effect, EffectComposer, EffectPass, RenderPass,
  ToneMappingEffect, ToneMappingMode, VignetteEffect,
} from 'postprocessing';
import { TURBO_HALF_WIDTH as HW, getTurboTrack, turboTrackPose, type KartChassisId, type KartLivery } from '@vortrix/sim';
import { Stadium, createCrowdBus } from '../common/stadium';
import { androidMats, makeAndroid, zeroPose, type AndroidKit, type Pose } from '../cricket/android';
import { COLS, ROWS, buildAtlas, cellUV } from '../poker/cardArt';
import { TABLE_A, TABLE_B } from '../poker/frames';
import { kartModel, paintMaterial, wheelGeometries } from '../turbodrift/kartModel';
import { venueLook } from '../turbodrift/look';
import { Scenery } from '../turbodrift/Scenery';
import { roadTextures, trackGeo } from '../turbodrift/trackGeo';

type V3 = [number, number, number];
interface Shot { pos: V3; target: V3; fov: number; focus: number; range: number; bokeh: number; bloom: number; threshold: number; exposure: number }
interface KAWindow { __keyart?: string; __kaPhase?: (k: number) => void }
const W = window as unknown as KAWindow;

/** deterministic rng */
function rng(seed: number) { let t = seed >>> 0; return () => { t = (t + 0x6d2b79f5) >>> 0; let r = Math.imul(t ^ (t >>> 15), t | 1); r ^= r + Math.imul(r ^ (r >>> 7), r | 61); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }

/* ================================================================ shared: camera, post, phase */
function CamRig({ shot }: { shot: Shot }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  useLayoutEffect(() => {
    camera.position.set(...shot.pos);
    camera.fov = shot.fov; camera.near = 0.05; camera.far = 3000;
    camera.lookAt(...shot.target);
    camera.updateProjectionMatrix();
  }, [camera, shot]);
  return null;
}

/**
 * Bloom input guard. Some HDR pixels (extreme emissive / additive stacks) overflow the half float buffer to Inf, and the
 * mipmap bloom blur turns Inf into NaN that spreads over the whole frame (black render). Bit test for Inf/NaN (survives
 * fast math, unlike x != x) and clamp the rest to a sane HDR ceiling before DOF and bloom read the frame.
 */
class SanitizeEffect extends Effect {
  constructor() {
    super('Sanitize', `
      float kaFix(float v) { uint u = floatBitsToUint(v); return (u & 0x7f800000u) == 0x7f800000u ? 0.0 : clamp(v, 0.0, 24.0); }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        outputColor = vec4(kaFix(inputColor.r), kaFix(inputColor.g), kaFix(inputColor.b), 1.0);
      }`);
  }
}

function Post({ shot }: { shot: Shot }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const composer = useMemo(() => {
    const qp = new URLSearchParams(location.search);
    const c = new EffectComposer(gl, { multisampling: Number(qp.get('ms') ?? 0), frameBufferType: qp.get('hf') === '0' ? THREE.UnsignedByteType : THREE.HalfFloatType });
    c.addPass(new RenderPass(scene, camera));
    c.addPass(new EffectPass(camera, new SanitizeEffect()));
    if (qp.get('dof') !== '0') c.addPass(new EffectPass(camera, new DepthOfFieldEffect(camera, { focusDistance: shot.focus, focusRange: shot.range, bokehScale: shot.bokeh, resolutionScale: 1 })));
    const fx = [
      new ChromaticAberrationEffect({ offset: new THREE.Vector2(0.0007, 0.0005), radialModulation: true, modulationOffset: 0.35 }),
      new BloomEffect({ mipmapBlur: true, intensity: shot.bloom, luminanceThreshold: shot.threshold, luminanceSmoothing: 0.35, radius: 0.82 }),
      new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }),
      new VignetteEffect({ offset: 0.32, darkness: 0.55 }),
    ].filter((e) => qp.get('bloom') !== '0' || !(e instanceof BloomEffect));
    c.addPass(new EffectPass(camera, ...fx));
    return c;
  }, [gl, scene, camera, shot]);
  useEffect(() => () => composer.dispose(), [composer]);
  useEffect(() => { composer.setSize(size.width, size.height); }, [composer, size.width, size.height]);
  useEffect(() => { gl.toneMapping = THREE.NoToneMapping; gl.toneMappingExposure = shot.exposure; }, [gl, shot.exposure]);
  useFrame((_, dt) => { const ac = gl.autoClear; gl.autoClear = true; composer.render(dt); gl.autoClear = ac; }, 1);
  return null;
}

function Ready() {
  const frames = useRef(0);
  useFrame(() => { if (++frames.current === 50) W.__keyart = 'ready'; });
  return null;
}

/** camera pan motion blur: the capture script calls __kaPhase(k) for a few k in [-1, 1] and averages the frames */
function Phased({ dir, children }: { dir: V3; children: ReactNode }) {
  const g = useRef<THREE.Group>(null);
  useEffect(() => {
    W.__kaPhase = (k: number) => { g.current?.position.set(dir[0] * k, dir[1] * k, dir[2] * k); };
    return () => { W.__kaPhase = undefined; };
  }, [dir]);
  return <group ref={g}>{children}</group>;
}

function Spot({ pos, target, angle, intensity, color }: { pos: V3; target: V3; angle: number; intensity: number; color: string }) {
  const ref = useRef<THREE.SpotLight>(null);
  const tgt = useMemo(() => { const o = new THREE.Object3D(); o.position.set(...target); return o; }, [target]);
  useEffect(() => { if (ref.current) ref.current.target = tgt; }, [tgt]);
  return (
    <>
      <primitive object={tgt} />
      <spotLight ref={ref} position={pos} angle={angle} penumbra={0.9} intensity={intensity} decay={2} color={color} castShadow shadow-mapSize-width={2048} shadow-mapSize-height={2048} shadow-bias={-0.0002} />
    </>
  );
}

/* ================================================================ shared: fx primitives */
/** camera facing streaks (sparks, trails, flames): a → b, head at b. Colours are HDR. */
interface Streak { a: V3; b: V3; w: number; c: THREE.Color; tail?: number }
function Streaks({ items, blending = THREE.AdditiveBlending }: { items: Streak[]; blending?: THREE.Blending }) {
  const { geo, mat } = useMemo(() => {
    const n = items.length;
    const A = new Float32Array(n * 12), B = new Float32Array(n * 12), S = new Float32Array(n * 4), E = new Float32Array(n * 4), Wd = new Float32Array(n * 4), C = new Float32Array(n * 12), T = new Float32Array(n * 4);
    const idx: number[] = [];
    items.forEach((it, i) => {
      for (let k = 0; k < 4; k++) {
        const o = i * 4 + k;
        A.set(it.a, o * 3); B.set(it.b, o * 3);
        S[o] = k % 2 ? 1 : -1; E[o] = k < 2 ? 0 : 1; Wd[o] = it.w; T[o] = it.tail ?? 0.15;
        C.set([it.c.r, it.c.g, it.c.b], o * 3);
      }
      const b = i * 4; idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(A, 3));
    geo.setAttribute('aB', new THREE.BufferAttribute(B, 3));
    geo.setAttribute('aSide', new THREE.BufferAttribute(S, 1));
    geo.setAttribute('aEnd', new THREE.BufferAttribute(E, 1));
    geo.setAttribute('aW', new THREE.BufferAttribute(Wd, 1));
    geo.setAttribute('aTail', new THREE.BufferAttribute(T, 1));
    geo.setAttribute('aCol', new THREE.BufferAttribute(C, 3));
    geo.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending, side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        attribute vec3 aB; attribute float aSide; attribute float aEnd; attribute float aW; attribute float aTail; attribute vec3 aCol;
        varying float vS; varying float vE; varying vec3 vC;
        void main() {
          vec4 va = modelViewMatrix * vec4(position, 1.0);
          vec4 vb = modelViewMatrix * vec4(aB, 1.0);
          vec2 d = vb.xy - va.xy; float l = length(d); d = l > 1e-5 ? d / l : vec2(1.0, 0.0);
          vec2 n = vec2(-d.y, d.x);
          vec4 p = mix(va, vb, aEnd);
          float w = aW * mix(aTail, 1.0, aEnd);
          p.xy += n * aSide * w;
          p.xy += d * (aEnd * 2.0 - 1.0) * w * 0.8;
          vS = aSide; vE = aEnd; vC = aCol;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader: /* glsl */`
        varying float vS; varying float vE; varying vec3 vC;
        void main() {
          float a = pow(1.0 - abs(vS), 1.6) * mix(0.05, 1.0, pow(vE, 1.4));
          gl_FragColor = vec4(vC * a, a);
        }`,
    });
    return { geo, mat };
  }, [items, blending]);
  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={20} />;
}

/** world sized soft points: kind 0 = glow, 1 = bokeh disc, 2 = smoke puff (normal blending) */
interface Dot { p: V3; s: number; c: THREE.Color; a?: number }
function Dots({ items, kind = 0 }: { items: Dot[]; kind?: 0 | 1 | 2 }) {
  const gl = useThree((s) => s.gl);
  const size = useThree((s) => s.size);
  const { geo, mat } = useMemo(() => {
    const P = new Float32Array(items.length * 3), Sz = new Float32Array(items.length), C = new Float32Array(items.length * 4);
    items.forEach((d, i) => { P.set(d.p, i * 3); Sz[i] = d.s; C.set([d.c.r, d.c.g, d.c.b, d.a ?? 1], i * 4); });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(Sz, 1));
    geo.setAttribute('aCol', new THREE.BufferAttribute(C, 4));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: kind === 2 ? THREE.NormalBlending : THREE.AdditiveBlending,
      uniforms: { uH: { value: 1000 }, uKind: { value: kind } },
      vertexShader: /* glsl */`
        attribute float aSize; attribute vec4 aCol; uniform float uH; varying vec4 vC;
        void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = min(1000.0, aSize * projectionMatrix[1][1] * uH * 0.5 / max(0.05, -mv.z)); vC = aCol; }`,
      fragmentShader: /* glsl */`
        uniform float uKind; varying vec4 vC;
        void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard;
          float a;
          if (uKind < 0.5) a = exp(-d * d * 5.0);
          else if (uKind < 1.5) a = smoothstep(1.0, 0.86, d) * (0.55 + 0.45 * smoothstep(0.55, 0.95, d));
          else a = exp(-d * d * 3.0);
          if (uKind > 1.5) gl_FragColor = vec4(vC.rgb, a * vC.a); else gl_FragColor = vec4(vC.rgb * a * vC.a, a * vC.a);
        }`,
    });
    return { geo, mat };
  }, [items, kind]);
  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);
  useFrame(() => { mat.uniforms.uH.value = size.height * gl.getPixelRatio(); });
  return <points geometry={geo} material={mat} frustumCulled={false} renderOrder={kind === 2 ? 15 : 21} />;
}

/** volumetric light cone (additive, view fresnel + length fade) from apex `top` down to `bottom` */
function LightCone({ top, bottom, r0, r1, color, intensity }: { top: V3; bottom: V3; r0: number; r1: number; color: string; intensity: number }) {
  const { geo, mat, q, mid, len } = useMemo(() => {
    const t = new THREE.Vector3(...top), b = new THREE.Vector3(...bottom);
    const len = t.distanceTo(b);
    const geo = new THREE.CylinderGeometry(r0, r1, len, 64, 24, true);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uC: { value: new THREE.Color(color).multiplyScalar(intensity) }, uL: { value: len } },
      vertexShader: /* glsl */`varying float vY; varying vec3 vN; varying vec3 vV; uniform float uL;
        void main(){ vY = position.y / uL + 0.5; vec4 w = modelMatrix * vec4(position,1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */`varying float vY; varying vec3 vN; varying vec3 vV; uniform vec3 uC;
        void main(){ float f = pow(abs(dot(normalize(vN), normalize(vV))), 2.2); float a = f * smoothstep(0.0, 0.35, vY) * pow(vY, 0.6) * 0.5; gl_FragColor = vec4(uC * a, a); }`,
    });
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), t.clone().sub(b).normalize());
    return { geo, mat, q, mid: t.clone().add(b).multiplyScalar(0.5), len };
  }, [top, bottom, r0, r1, color, intensity]);
  void len;
  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);
  return <mesh geometry={geo} material={mat} position={mid} quaternion={q} renderOrder={18} />;
}

/** soft low lying haze layers (additive noise sheets) */
function hazeTex(seed: number) {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d')!;
  const r = rng(seed);
  g.fillStyle = '#000'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 90; i++) {
    const x = r() * 512, y = r() * 512, rad = 40 + r() * 140;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, `rgba(255,255,255,${0.05 + r() * 0.08})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // fade the sheet edges
  const e = g.createRadialGradient(256, 256, 120, 256, 256, 256);
  e.addColorStop(0, 'rgba(0,0,0,0)'); e.addColorStop(1, 'rgba(0,0,0,1)');
  g.fillStyle = e; g.fillRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function Haze({ layers }: { layers: { p: V3; s: number; c: string; o: number; rot?: number; seed?: number; upright?: boolean }[] }) {
  const mats = useMemo(() => layers.map((l, i) => new THREE.MeshBasicMaterial({ map: hazeTex(l.seed ?? i * 7 + 3), color: new THREE.Color(l.c).multiplyScalar(l.o), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })), [layers]);
  useEffect(() => () => mats.forEach((m) => { m.map?.dispose(); m.dispose(); }), [mats]);
  return (
    <>
      {layers.map((l, i) => (
        <mesh key={i} material={mats[i]} position={l.p} rotation={l.upright ? [0, l.rot ?? 0, 0] : [-Math.PI / 2, 0, l.rot ?? 0]} renderOrder={16}>
          <planeGeometry args={[l.s, l.s]} />
        </mesh>
      ))}
    </>
  );
}

const hdr = (hex: string, k: number) => new THREE.Color(hex).multiplyScalar(k);

/* ================================================================ POKER */
const TOP = 0.8;
const RUBY = '#E5484D';
function feltTexture() {
  const c = document.createElement('canvas'); c.width = 2048; c.height = 1200;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(1024, 600, 60, 1024, 600, 1100);
  gr.addColorStop(0, '#125046'); gr.addColorStop(0.55, '#0b3531'); gr.addColorStop(1, '#05181a');
  g.fillStyle = gr; g.fillRect(0, 0, 2048, 1200);
  const img = g.getImageData(0, 0, 2048, 1200), d = img.data;
  let s = 913;
  for (let i = 0; i < d.length; i += 4) { s = (s * 1103515245 + 12345) & 0x7fffffff; const n = ((s >> 16) & 15) - 7; d[i] += n * 0.6; d[i + 1] += n * 1.1; d[i + 2] += n; }
  g.putImageData(img, 0, 0);
  g.strokeStyle = 'rgba(217,173,89,0.5)'; g.lineWidth = 5;
  g.beginPath(); g.ellipse(1024, 600, 760, 420, 0, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(217,173,89,0.2)'; g.lineWidth = 2;
  g.beginPath(); g.ellipse(1024, 600, 735, 398, 0, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(229,72,77,0.22)'; g.lineWidth = 3;
  g.beginPath(); g.ellipse(1024, 600, 300, 170, 0, 0, Math.PI * 2); g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
  return t;
}
function PokerTable() {
  const b = useMemo(() => {
    const felt = new THREE.MeshStandardMaterial({ map: feltTexture(), roughness: 0.92, metalness: 0 });
    const rim = new THREE.MeshPhysicalMaterial({ color: '#121419', roughness: 0.25, metalness: 0.7, clearcoat: 1, clearcoatRoughness: 0.06 });
    const leather = new THREE.MeshPhysicalMaterial({ color: '#2a1a16', roughness: 0.42, metalness: 0.05, clearcoat: 0.6, clearcoatRoughness: 0.3, sheen: 0.4, sheenColor: new THREE.Color('#ffb59a') });
    const led = new THREE.MeshBasicMaterial({ color: hdr(RUBY, 3.2), toneMapped: false });
    const gold = new THREE.MeshPhysicalMaterial({ color: '#d4ab5e', metalness: 1, roughness: 0.18 });
    const top = new THREE.CylinderGeometry(1, 1, 0.06, 160); top.scale(TABLE_A, 1, TABLE_B); top.translate(0, TOP - 0.03, 0);
    const rail = new THREE.TorusGeometry(1, 0.11, 24, 220); rail.rotateX(Math.PI / 2); rail.scale(TABLE_A + 0.1, 1, TABLE_B + 0.1); rail.translate(0, TOP + 0.02, 0);
    const strip = new THREE.TorusGeometry(1, 0.012, 8, 220); strip.rotateX(Math.PI / 2); strip.scale(TABLE_A + 0.1, 1, TABLE_B + 0.1); strip.translate(0, TOP - 0.1, 0);
    const trim = new THREE.TorusGeometry(1, 0.01, 8, 220); trim.rotateX(Math.PI / 2); trim.scale(TABLE_A - 0.02, 1, TABLE_B - 0.02); trim.translate(0, TOP + 0.005, 0);
    const skirt = new THREE.CylinderGeometry(1, 0.8, 0.22, 128, 1, true); skirt.scale(TABLE_A + 0.05, 1, TABLE_B + 0.05); skirt.translate(0, TOP - 0.16, 0);
    return { felt, rim, leather, led, gold, top, rail, strip, trim, skirt };
  }, []);
  return (
    <group>
      <mesh geometry={b.top} material={b.felt} receiveShadow />
      <mesh geometry={b.rail} material={b.leather} castShadow receiveShadow />
      <mesh geometry={b.strip} material={b.led} />
      <mesh geometry={b.trim} material={b.gold} />
      <mesh geometry={b.skirt} material={b.rim} />
    </group>
  );
}

const CARD_W = 0.2, CARD_H = 0.28;
function PokerCards({ cards }: { cards: { cell: number; p: V3; yaw: number; tilt?: number }[] }) {
  const { tex, mat, geos } = useMemo(() => {
    const tex = new THREE.CanvasTexture(buildAtlas()); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16;
    const mat = new THREE.MeshPhysicalMaterial({ map: tex, color: '#cfc9bf', roughness: 0.55, metalness: 0, clearcoat: 0.25, clearcoatRoughness: 0.35 });
    const geos = new Map<number, THREE.PlaneGeometry>();
    for (const c of cards) {
      if (geos.has(c.cell)) continue;
      const g = new THREE.PlaneGeometry(CARD_W, CARD_H);
      const { ox, oy, rx, ry } = cellUV(c.cell);
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, ox + uv.getX(i) * rx, oy + uv.getY(i) * ry);
      geos.set(c.cell, g);
    }
    void COLS; void ROWS;
    return { tex, mat, geos };
  }, [cards]);
  useEffect(() => () => { tex.dispose(); mat.dispose(); geos.forEach((g) => g.dispose()); }, [tex, mat, geos]);
  return (
    <>
      {cards.map((c, i) => (
        <mesh key={i} geometry={geos.get(c.cell)} material={mat} position={c.p} rotation={[-Math.PI / 2 + (c.tilt ?? 0), 0, c.yaw]} castShadow receiveShadow />
      ))}
    </>
  );
}

/** clay chips: one instanced mesh per colour with a painted edge and face */
function chipMats(base: string) {
  const side = document.createElement('canvas'); side.width = 512; side.height = 32;
  const g = side.getContext('2d')!;
  g.fillStyle = base; g.fillRect(0, 0, 512, 32);
  g.fillStyle = '#f4efe6';
  for (let k = 0; k < 8; k++) g.fillRect(k * 64 + 20, 0, 24, 32);
  const face = document.createElement('canvas'); face.width = face.height = 256;
  const f = face.getContext('2d')!;
  f.fillStyle = base; f.fillRect(0, 0, 256, 256);
  f.save(); f.translate(128, 128);
  f.fillStyle = '#f4efe6';
  for (let k = 0; k < 8; k++) { f.save(); f.rotate((k / 8) * Math.PI * 2); f.fillRect(-12, -128, 24, 26); f.restore(); }
  f.strokeStyle = 'rgba(244,239,230,0.85)'; f.lineWidth = 5; f.beginPath(); f.arc(0, 0, 74, 0, Math.PI * 2); f.stroke();
  f.strokeStyle = 'rgba(0,0,0,0.25)'; f.lineWidth = 2; f.beginPath(); f.arc(0, 0, 62, 0, Math.PI * 2); f.stroke();
  f.fillStyle = 'rgba(255,255,255,0.08)'; f.beginPath(); f.arc(0, 0, 60, 0, Math.PI * 2); f.fill();
  f.restore();
  const ts = new THREE.CanvasTexture(side), tf = new THREE.CanvasTexture(face);
  ts.colorSpace = tf.colorSpace = THREE.SRGBColorSpace; ts.anisotropy = tf.anisotropy = 8;
  const m = { roughness: 0.38, metalness: 0.05, clearcoat: 0.7, clearcoatRoughness: 0.25 };
  return [new THREE.MeshPhysicalMaterial({ map: ts, ...m }), new THREE.MeshPhysicalMaterial({ map: tf, ...m }), new THREE.MeshPhysicalMaterial({ map: tf, ...m })];
}
interface Stack { x: number; z: number; h: number; color: number; lean?: number }
const CHIP_COLORS = [RUBY, '#d9ad59', '#15171d', '#ece4d4', '#6b3cff'];
function Chips({ stacks, loose }: { stacks: Stack[]; loose: { p: V3; r: V3; color: number }[] }) {
  const data = useMemo(() => {
    const geo = new THREE.CylinderGeometry(0.05, 0.05, 0.016, 40);
    return CHIP_COLORS.map((col, ci) => {
      const mats = chipMats(col);
      const list: THREE.Matrix4[] = [];
      const q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
      for (const s of stacks) if (s.color === ci) for (let k = 0; k < s.h; k++) {
        p.set(s.x + Math.sin(k * 7.1 + s.x * 9) * 0.0025 + (s.lean ?? 0) * k * 0.0015, TOP + 0.008 + k * 0.0163, s.z + Math.cos(k * 5.3 + s.z * 7) * 0.0025);
        list.push(new THREE.Matrix4().compose(p, q.setFromEuler(e.set(0, k * 0.9, 0)), one));
      }
      for (const l of loose) if (l.color === ci) list.push(new THREE.Matrix4().compose(p.set(...l.p), q.setFromEuler(e.set(...l.r)), one));
      const mesh = new THREE.InstancedMesh(geo, mats, Math.max(1, list.length));
      list.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.count = list.length;
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    });
  }, [stacks, loose]);
  return <>{data.map((m, i) => <primitive key={i} object={m} />)}</>;
}

function Bot({ kit, p, primary, secondary, glow, pose }: { kit: AndroidKit; p: [number, number]; primary: string; secondary: string; glow: string; pose: Partial<Pose> }) {
  const bot = useMemo(() => {
    const b = makeAndroid(kit, androidMats(primary, secondary, glow), true, { bust: true });
    b.apply(Object.assign(zeroPose(), { lean: 0.18, lsh: 1.05, rsh: 1.05, lel: 0.75, rel: 0.75, lab: 0.12, rab: 0.12, head: 0.12, y: -0.43 }, pose));
    return b;
  }, [kit, primary, secondary, glow, pose]);
  const yaw = Math.atan2(p[1], -p[0]);
  return (
    <group position={[p[0], 0, p[1]]}>
      <group rotation-y={yaw}><primitive object={bot.root} /></group>
      <mesh position-y={0.42} castShadow><cylinderGeometry args={[0.3, 0.26, 0.1, 32]} /><meshStandardMaterial color="#101318" roughness={0.35} metalness={0.8} /></mesh>
    </group>
  );
}

function PokerScene({ hero }: { hero: boolean }) {
  const bus = useMemo(createCrowdBus, []);
  const seat = (a: number): [number, number] => [Math.cos(a) * (TABLE_A + 0.62), Math.sin(a) * (TABLE_B + 0.62)];
  const cards = useMemo(() => [
    // board: aces full
    ...[12, 24, 50, 31, 0].map((cell, k) => ({ cell, p: [-0.05 + (k - 2) * 0.235, TOP + 0.003, -0.02] as V3, yaw: (k - 2) * 0.012 })),
    // the winning hand, turned up at the near rail
    { cell: 25, p: [0.5, TOP + 0.004, 0.86] as V3, yaw: 0.32 },
    { cell: 38, p: [0.66, TOP + 0.007, 0.9] as V3, yaw: 0.08 },
    // the beaten hand in front of the ruby android
    { cell: 37, p: [0.3, TOP + 0.003, -0.92] as V3, yaw: Math.PI - 0.2 },
    { cell: 11, p: [0.47, TOP + 0.005, -0.9] as V3, yaw: Math.PI + 0.1 },
  ], []);
  const { stacks, loose } = useMemo(() => {
    const r = rng(5);
    const st: Stack[] = [];
    // pot: a big mixed pile between board and the far seats
    const pot: [number, number][] = [[-0.12, -0.42], [0, -0.44], [0.12, -0.41], [-0.06, -0.33], [0.07, -0.32], [-0.18, -0.32], [0.19, -0.3], [-0.01, -0.54], [0.13, -0.53], [-0.14, -0.52]];
    pot.forEach(([x, z], i) => st.push({ x, z, h: 6 + Math.floor(r() * 14), color: i % 5, lean: r() - 0.5 }));
    // the winner's stacks at the near right rail
    const mine: [number, number, number][] = [[1.02, 0.78, 0], [1.13, 0.78, 0], [1.24, 0.76, 1], [1.075, 0.88, 2], [1.185, 0.88, 0], [1.3, 0.86, 3], [0.97, 0.9, 1]];
    mine.forEach(([x, z, c]) => st.push({ x, z, h: 10 + Math.floor(r() * 12), color: c }));
    // opponent stacks
    for (const [x, z] of [[-1.55, -0.82], [-1.44, -0.86], [1.42, -0.86], [1.53, -0.82], [2.15, -0.2], [2.2, -0.08]]) st.push({ x, z, h: 5 + Math.floor(r() * 10), color: Math.floor(r() * 5) });
    // all in shove: chips sliding across the felt
    const loose: { p: V3; r: V3; color: number }[] = [];
    for (let i = 0; i < 26; i++) {
      const x = 0.25 + r() * 0.55, z = -0.2 + r() * 0.5;
      const flat = r() < 0.7;
      loose.push({ p: [x, TOP + 0.009 + (flat ? 0 : 0.02), z], r: flat ? [0, r() * 3, 0] : [r() * 0.8, r() * 3, r() * 0.8], color: i % 3 === 0 ? 0 : i % 3 === 1 ? 1 : 2 });
    }
    return { stacks: st, loose };
  }, []);
  const bokeh = useMemo(() => {
    const r = rng(17);
    const out: Dot[] = [];
    const pal = ['#ffbf6b', '#ffd9a0', RUBY, '#ff7a5a', '#ffe9c8', RUBY];
    for (let i = 0; i < 90; i++) {
      const a = -Math.PI * 0.95 + r() * Math.PI * 0.9, rad = 7 + r() * 9;
      out.push({ p: [Math.cos(a) * rad * 1.3, 0.8 + r() * 4.5, Math.sin(a) * rad], s: 0.35 + r() * 0.9, c: hdr(pal[i % pal.length], 0.8 + r() * 2.2), a: 0.5 + r() * 0.5 });
    }
    return out;
  }, []);
  const motes = useMemo(() => {
    const r = rng(29);
    const out: Dot[] = [];
    for (let i = 0; i < 260; i++) {
      const y = 1.0 + r() * 4.8, rad = (0.3 + (y / 6.5) * 0.1) * 2.4 * Math.sqrt(r());
      const a = r() * Math.PI * 2;
      out.push({ p: [Math.cos(a) * rad, y, 0.3 + Math.sin(a) * rad * 0.7], s: 0.008 + r() * 0.02, c: hdr('#fff0d8', 2 + r() * 4), a: 0.6 });
    }
    return out;
  }, []);
  const key = useRef<THREE.SpotLight>(null);
  const tgt = useMemo(() => { const o = new THREE.Object3D(); o.position.set(0.1, TOP, 0); return o; }, []);
  useEffect(() => { if (key.current) key.current.target = tgt; }, [tgt]);
  const ruby = seat(-1.25), gold = seat(-2.15), chrome = seat(-0.2);
  void hero;
  return (
    <>
      <color attach="background" args={['#040304']} />
      <fogExp2 attach="fog" args={['#0a0607', 0.035]} />
      <Environment resolution={256} frames={1}>
        <Lightformer form="rect" intensity={2.4} color="#fff1da" position={[0, 6, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[6, 4, 1]} />
        <Lightformer form="rect" intensity={2.2} color={RUBY} position={[-7, 2, -2]} rotation={[0, Math.PI / 2, 0]} scale={[10, 2, 1]} />
        <Lightformer form="rect" intensity={1.2} color="#d9ad59" position={[7, 2, 1]} rotation={[0, -Math.PI / 2, 0]} scale={[10, 2, 1]} />
        <Lightformer form="ring" intensity={1.5} color={RUBY} position={[0, 3, -8]} scale={4} />
      </Environment>
      <primitive object={tgt} />
      <hemisphereLight args={['#c8b8b0', '#0a0606', 0.18]} />
      <spotLight ref={key} position={[0.1, 6.5, 0.4]} angle={0.5} penumbra={0.8} intensity={150} decay={2} color="#fff0d6" castShadow
        shadow-mapSize-width={4096} shadow-mapSize-height={4096} shadow-bias={-0.0002} shadow-normalBias={0.015} shadow-camera-near={2} shadow-camera-far={12} />
      <pointLight position={[0.6, 2.3, -3.9]} intensity={38} distance={9} decay={2} color={RUBY} />
      <pointLight position={[-3.6, 2.0, -2.8]} intensity={20} distance={9} decay={2} color={RUBY} />
      <pointLight position={[3.8, 1.6, 2.2]} intensity={8} distance={10} decay={2} color="#ffcf8f" />
      <pointLight position={[0.2, 1.05, 0.3]} intensity={1.4} distance={2.5} decay={2} color="#ffd9a8" />
      <Stadium bus={bus} game="poker" seed={4} layout="table" bounds={{ w: 2 * (TABLE_A + 2.6), d: 2 * (TABLE_B + 2.6) }} scale={0.75} teamColors={[RUBY, '#D9AD59']} muted lite={false} audio={false} backdrop={false} lights={false} />
      <PokerTable />
      <PokerCards cards={cards} />
      <Chips stacks={stacks} loose={loose} />
      <Bot kit="titan" p={ruby} primary="#1a1d24" secondary={RUBY} glow={RUBY} pose={{ lean: 0.34, head: 0.36, lsh: 1.25, rsh: 1.3, lel: 1.15, rel: 1.2, headTurn: 0.12 }} />
      <Bot kit="striker" p={gold} primary="#c9a35a" secondary="#14171d" glow="#ffcf7a" pose={{ lean: -0.1, lsh: 0.4, rsh: 0.35, lel: 0.5, rel: 0.45, head: -0.08, headTurn: 0.35 }} />
      <Bot kit="anchor" p={chrome} primary="#c8d0dc" secondary="#22262e" glow="#7fd3ff" pose={{ lean: 0.22, head: 0.2, headTurn: -0.4 }} />
      <LightCone top={[0.1, 6.4, 0.4]} bottom={[0.1, 0.8, 0.2]} r0={0.15} r1={2.6} color="#ffe2b8" intensity={0.55} />
      <Dots items={bokeh} kind={1} />
      <Dots items={motes} kind={0} />
      <Haze layers={[
        { p: [0, 1.3, -4.5], s: 14, c: RUBY, o: 0.5, upright: true, seed: 3 },
        { p: [0, 2.6, -6.5], s: 18, c: '#ffb070', o: 0.35, upright: true, seed: 9 },
      ]} />
    </>
  );
}

/* ================================================================ CHAIN BURST */
const CYAN = '#3FE0FF', AMBER = '#FF7A2E';
function ringTex() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const rg = g.createRadialGradient(128, 128, 60, 128, 128, 126);
  rg.addColorStop(0, 'rgba(255,255,255,0)'); rg.addColorStop(0.72, 'rgba(255,255,255,0.15)'); rg.addColorStop(0.86, 'rgba(255,255,255,1)'); rg.addColorStop(0.9, 'rgba(255,255,255,0.4)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rg; g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}
function seamTexture(R: number, C: number) {
  const px = 64, c = document.createElement('canvas');
  c.width = (C + 1) * px; c.height = (R + 1) * px;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  const o = px / 2;
  g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 2.5;
  for (let r = 0; r <= R; r++) { g.beginPath(); g.moveTo(o, o + r * px); g.lineTo(o + C * px, o + r * px); g.stroke(); }
  for (let k = 0; k <= C; k++) { g.beginPath(); g.moveTo(o + k * px, o); g.lineTo(o + k * px, o + R * px); g.stroke(); }
  g.fillStyle = '#fff';
  for (let r = 0; r <= R; r++) for (let k = 0; k <= C; k++) { g.beginPath(); g.arc(o + k * px, o + r * px, 4, 0, Math.PI * 2); g.fill(); }
  g.lineWidth = 6; g.strokeRect(o - 8, o - 8, C * px + 16, R * px + 16);
  const t = new THREE.CanvasTexture(c); t.anisotropy = 16;
  return t;
}
function plasmaMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */`varying vec3 vN; varying vec3 vV; varying vec3 vC;
      void main(){ vec4 wp = modelMatrix * instanceMatrix * vec4(position,1.0); vN = normalize(mat3(modelMatrix * instanceMatrix) * normal); vV = normalize(cameraPosition - wp.xyz);
        #ifdef USE_INSTANCING_COLOR
        vC = instanceColor;
        #else
        vC = vec3(1.0);
        #endif
        gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */`varying vec3 vN; varying vec3 vV; varying vec3 vC;
      void main(){ float f = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0); float core = pow(f, 3.0);
        vec3 col = vC * (0.55 + core * 1.5) + vec3(1.0) * pow(core, 8.0) * 0.9; col += vC * pow(1.0 - f, 2.0) * 1.1; gl_FragColor = vec4(col, 1.0); }`,
  });
}

function ChainScene({ hero }: { hero: boolean }) {
  const R = 9, C = 12;
  const bus = useMemo(createCrowdBus, []);
  const cx = (c: number) => c - (C - 1) / 2, cz = (r: number) => r - (R - 1) / 2;
  const scene = useMemo(() => {
    const r = rng(11);
    const ep = { r: 4, c: 8 };                      // epicentre
    const cyan = new THREE.Color(CYAN), amber = new THREE.Color(AMBER);
    const orbs: { p: V3; s: number; c: THREE.Color }[] = [];
    const tiles: { p: V3; own: number; burst: number }[] = [];
    const streaks: Streak[] = [], glows: Dot[] = [], rings: { p: V3; s: number; c: THREE.Color; o: number }[] = [];
    for (let row = 0; row < R; row++) for (let col = 0; col < C; col++) {
      const x = cx(col), z = cz(row);
      const dist = Math.hypot(row - ep.r, col - ep.c);
      // the cyan wave has swept in from the right and is tearing through amber territory
      const front = col + (row - 4) * 0.35 + (r() - 0.5) * 1.4;
      const own = dist < 3.2 ? 0 : front > 5.2 ? 0 : 1;
      const burst = dist < 0.5 ? 3 : dist < 1.5 ? 2 : dist < 2.3 && r() < 0.7 ? 1 : 0;
      tiles.push({ p: [x, 0, z], own, burst });
      const nb = (row > 0 ? 1 : 0) + (row < R - 1 ? 1 : 0) + (col > 0 ? 1 : 0) + (col < C - 1 ? 1 : 0);
      const n = burst ? 0 : Math.max(0, Math.min(nb - 1, Math.floor(r() * nb * 0.95)));
      const color = own ? amber : cyan;
      for (let k = 0; k < n; k++) {
        const a = (k / Math.max(1, n)) * Math.PI * 2 + row * 1.7 + col;
        const rad = n === 1 ? 0 : 0.15;
        orbs.push({ p: [x + Math.cos(a) * rad, 0.3 + (n === 3 && k === 2 ? 0.02 : 0), z + Math.sin(a) * rad], s: 0.13, c: color });
        glows.push({ p: [x + Math.cos(a) * rad, 0.3, z + Math.sin(a) * rad], s: 0.5, c: color.clone().multiplyScalar(0.7), a: 0.3 });
      }
      if (burst) {
        const big = burst === 3 ? 1 : burst === 2 ? 0.7 : 0.45;
        rings.push({ p: [x, 0.07, z], s: 1.4 + (3 - burst) * 1.5 + r() * 0.6, c: cyan.clone().multiplyScalar(2.2 + big * 2), o: 0.5 + big * 0.5 });
        if (burst >= 2) rings.push({ p: [x, 0.08, z], s: 0.7 + r() * 0.4, c: new THREE.Color('#e8fbff').multiplyScalar(3), o: 1 });
        glows.push({ p: [x, 0.35, z], s: 1.6 * big + 0.6, c: cyan.clone().multiplyScalar(2.5 * big), a: 1 });
        // orbs flung to the neighbours, mid flight on short arcs, with trails
        const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        for (const [dr, dc] of dirs) {
          const u = 0.35 + r() * 0.45 + (burst === 3 ? 0.1 : 0);
          const tx = x + dc * u, tz = z + dr * u, ty = 0.3 + Math.sin(Math.PI * Math.min(1, u)) * (0.55 + burst * 0.2);
          orbs.push({ p: [tx, ty, tz], s: 0.13, c: cyan });
          glows.push({ p: [tx, ty, tz], s: 0.7, c: cyan.clone().multiplyScalar(1.5), a: 0.9 });
          // trail: arc samples behind the orb
          let px = x, py = 0.3, pz = z;
          const steps = 7;
          for (let s = 1; s <= steps; s++) {
            const uu = (u * s) / steps;
            const nx = x + dc * uu, nz = z + dr * uu, ny = 0.3 + Math.sin(Math.PI * Math.min(1, uu)) * (0.55 + burst * 0.2);
            streaks.push({ a: [px, py, pz], b: [nx, ny, nz], w: 0.035 + (s / steps) * 0.05, c: cyan.clone().multiplyScalar(1.5 + (s / steps) * 3), tail: 0.6 });
            px = nx; py = ny; pz = nz;
          }
        }
        // sparks
        const ns = burst === 3 ? 70 : burst === 2 ? 26 : 10;
        for (let k = 0; k < ns; k++) {
          const a = r() * Math.PI * 2, el = 0.15 + r() * 1.2, sp = 0.4 + r() * (burst === 3 ? 2.4 : 1.2);
          const dx = Math.cos(a) * Math.cos(el), dy = Math.sin(el), dz = Math.sin(a) * Math.cos(el);
          const d0 = 0.15 + r() * 0.3;
          const sx = x + dx * d0, sy = 0.3 + dy * d0, sz = z + dz * d0;
          const L = 0.12 + r() * 0.35;
          streaks.push({ a: [sx + dx * sp * 0.6, sy + dy * sp * 0.6, sz + dz * sp * 0.6], b: [sx + dx * (sp * 0.6 + L), sy + dy * (sp * 0.6 + L), sz + dz * (sp * 0.6 + L)], w: 0.012 + r() * 0.014, c: (r() < 0.25 ? new THREE.Color('#ffffff') : cyan.clone()).multiplyScalar(3 + r() * 5), tail: 0.1 });
        }
      }
    }
    // amber counter sparks where the front meets
    for (let k = 0; k < 40; k++) {
      const x = cx(4 + r() * 2.5), z = cz(r() * (R - 1)), a = r() * Math.PI * 2, L = 0.1 + r() * 0.25;
      streaks.push({ a: [x, 0.25 + r() * 0.4, z], b: [x + Math.cos(a) * L, 0.3 + r() * 0.6, z + Math.sin(a) * L], w: 0.01, c: amber.clone().multiplyScalar(4), tail: 0.1 });
    }
    // ambient plasma motes over the reactor
    for (let k = 0; k < 220; k++) glows.push({ p: [cx(r() * (C - 1)) * 1.2, 0.4 + r() * 3.5, cz(r() * (R - 1)) * 1.2], s: 0.02 + r() * 0.04, c: (r() < 0.75 ? cyan : amber).clone().multiplyScalar(3), a: 0.8 });
    return { tiles, orbs, streaks, glows, rings, ep: [cx(ep.c), 0, cz(ep.r)] as V3 };
  }, []);
  const mats = useMemo(() => ({
    plat: new THREE.MeshStandardMaterial({ color: '#0a0e16', metalness: 0.85, roughness: 0.3 }),
    tile: new THREE.MeshPhysicalMaterial({ color: '#0f1522', metalness: 0.8, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.15 }),
    seam: new THREE.MeshBasicMaterial({ map: seamTexture(R, C), color: hdr(CYAN, 1.3), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    rim: new THREE.MeshBasicMaterial({ color: hdr(CYAN, 3) }),
    ring: ringTex(),
    plasma: plasmaMaterial(),
  }), []);
  const tileMesh = useMemo(() => {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(0.9, 0.1, 0.9), mats.tile, R * C);
    scene.tiles.forEach((t, i) => m.setMatrixAt(i, new THREE.Matrix4().makeTranslation(t.p[0], 0.01, t.p[2])));
    m.receiveShadow = true;
    return m;
  }, [mats, scene]);
  const glowTiles = useMemo(() => {
    // owner glow plates under the orbs
    const g = new THREE.PlaneGeometry(0.84, 0.84);
    const mat = new THREE.MeshBasicMaterial({ map: ringTexPlate(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const m = new THREE.InstancedMesh(g, mat, R * C);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)), s = new THREE.Vector3(1, 1, 1);
    scene.tiles.forEach((t, i) => {
      m.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(t.p[0], 0.065, t.p[2]), q, s));
      m.setColorAt(i, new THREE.Color(t.own ? AMBER : CYAN).multiplyScalar(t.burst ? 2.6 : 0.75));
    });
    return m;
  }, [scene]);
  const orbMesh = useMemo(() => {
    const m = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 4), mats.plasma, scene.orbs.length);
    scene.orbs.forEach((o, i) => { m.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(...o.p), new THREE.Quaternion(), new THREE.Vector3(o.s, o.s, o.s))); m.setColorAt(i, o.c); });
    return m;
  }, [mats, scene]);
  const ringMeshes = useMemo(() => scene.rings.map((rg) => {
    const mat = new THREE.MeshBasicMaterial({ map: mats.ring, color: rg.c.clone().multiplyScalar(rg.o), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    return { rg, mat };
  }), [mats, scene]);
  const [ex, , ez] = scene.ep;
  return (
    <>
      <color attach="background" args={['#020509']} />
      <fogExp2 attach="fog" args={['#03101a', 0.028]} />
      <Environment resolution={256} frames={1}>
        <Lightformer form="rect" intensity={2.5} color={CYAN} position={[0, 8, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[10, 6, 1]} />
        <Lightformer form="rect" intensity={1.6} color={AMBER} position={[-10, 2, -3]} rotation={[0, Math.PI / 2, 0]} scale={[12, 2, 1]} />
        <Lightformer form="rect" intensity={1.2} color="#9fd8ff" position={[10, 2, 3]} rotation={[0, -Math.PI / 2, 0]} scale={[12, 2, 1]} />
      </Environment>
      <hemisphereLight args={['#2a6a8a', '#020306', 0.25]} />
      <pointLight position={[ex, 1.4, ez]} intensity={60} distance={12} decay={2} color={CYAN} />
      <pointLight position={[ex - 0.5, 0.6, ez + 1]} intensity={18} distance={6} decay={2} color="#c8f6ff" />
      <pointLight position={[-4, 1.2, -1]} intensity={14} distance={9} decay={2} color={AMBER} />
      <spotLight position={[4, 14, 6]} angle={0.5} penumbra={0.9} intensity={260} decay={2} color="#bfeaff" castShadow shadow-mapSize-width={2048} shadow-mapSize-height={2048} />
      <Stadium bus={bus} game="chainburst" venue="reactor-core" seed={2} layout="bowl" bounds={{ w: C + 3, d: R + 3 }} teamColors={[CYAN, AMBER]} muted audio={false} backdrop={false} lights={false} />
      <mesh material={mats.plat} position-y={-0.3} receiveShadow><boxGeometry args={[C + 1.6, 0.6, R + 1.6]} /></mesh>
      <mesh material={mats.plat} position-y={-0.6}><boxGeometry args={[C + 2.6, 0.4, R + 2.6]} /></mesh>
      {[-1, 1].map((s) => <mesh key={`x${s}`} material={mats.rim} position={[0, 0, s * (R + 1.6) / 2]}><boxGeometry args={[C + 1.7, 0.07, 0.07]} /></mesh>)}
      {[-1, 1].map((s) => <mesh key={`z${s}`} material={mats.rim} position={[s * (C + 1.6) / 2, 0, 0]}><boxGeometry args={[0.07, 0.07, R + 1.7]} /></mesh>)}
      <primitive object={tileMesh} />
      <mesh material={mats.seam} rotation-x={-Math.PI / 2} position-y={0.004}><planeGeometry args={[C + 1, R + 1]} /></mesh>
      <primitive object={glowTiles} />
      <primitive object={orbMesh} />
      {ringMeshes.map(({ rg, mat }, i) => (
        <mesh key={i} material={mat} position={rg.p} rotation-x={-Math.PI / 2} scale={[rg.s, rg.s, 1]} renderOrder={19}><planeGeometry args={[1, 1]} /></mesh>
      ))}
      <LightCone top={[ex, 9, ez]} bottom={[ex, 0, ez]} r0={1.6} r1={0.25} color={CYAN} intensity={2.2} />
      <LightCone top={[ex, 5, ez]} bottom={[ex, 0, ez]} r0={0.35} r1={0.08} color="#e8fbff" intensity={4} />
      <Streaks items={scene.streaks} />
      <Dots items={scene.glows} kind={0} />
      <Haze layers={[
        { p: [0, 0.25, 0], s: 22, c: CYAN, o: 0.18, seed: 4 },
        { p: [ex, 0.6, ez], s: 9, c: CYAN, o: 0.35, seed: 8, rot: 0.6 },
        { p: [-4, 0.45, -1], s: 9, c: AMBER, o: 0.3, seed: 13 },
        { p: [0, 3, -12], s: 34, c: '#1a6a8a', o: 0.5, upright: true, seed: 21 },
      ]} />
      {hero ? null : null}
    </>
  );
}
function ringTexPlate() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const rg = g.createRadialGradient(64, 64, 4, 64, 64, 60);
  rg.addColorStop(0, 'rgba(255,255,255,0.35)'); rg.addColorStop(0.6, 'rgba(255,255,255,0.08)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rg; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 4; g.beginPath(); g.arc(64, 64, 42, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.3)'; g.lineWidth = 1.5; g.beginPath(); g.arc(64, 64, 31, 0, Math.PI * 2); g.stroke();
  return new THREE.CanvasTexture(c);
}

/* ================================================================ TURBO DRIFT */
const MAGENTA = '#FF2ED1';
interface KartSpec { chassis: KartChassisId; c1: string; c2: string; livery: KartLivery; s: number; d: number; slip: number; boost: boolean }

function KartMesh({ spec, pose, dir }: { spec: KartSpec; pose: { x: number; y: number; z: number; yaw: number; roll: number }; dir: number }) {
  const model = useMemo(() => kartModel(spec.chassis), [spec.chassis]);
  const mats = useMemo(() => ({
    paint: paintMaterial(spec.c1, spec.c2, spec.livery),
    accent: new THREE.MeshPhysicalMaterial({ color: spec.c2, roughness: 0.25, metalness: 0.6, clearcoat: 0.8 }),
    carbon: new THREE.MeshPhysicalMaterial({ color: '#15161b', roughness: 0.3, metalness: 0.6, clearcoat: 0.5 }),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(spec.c1).lerp(new THREE.Color('#ffffff'), 0.3).multiplyScalar(spec.boost ? 5 : 3) }),
    tail: new THREE.MeshBasicMaterial({ color: hdr('#ff2a5a', 3) }),
    tyre: new THREE.MeshStandardMaterial({ color: '#111114', roughness: 0.85 }),
    rim: new THREE.MeshBasicMaterial({ color: hdr(spec.c1, 2.4) }),
  }), [spec]);
  const wg = useMemo(() => wheelGeometries(), []);
  return (
    <group position={[pose.x, pose.y + 0.02, pose.z]} rotation={new THREE.Euler(pose.roll, -pose.yaw, 0, 'YZX')}>
      <group rotation-x={dir * 0.05}>
        <mesh geometry={model.paint} material={mats.paint} castShadow />
        <mesh geometry={model.accent} material={mats.accent} castShadow />
        <mesh geometry={model.carbon} material={mats.carbon} castShadow />
        <mesh geometry={model.glow} material={mats.glow} />
        <mesh geometry={model.tail} material={mats.tail} />
      </group>
      {model.wheels.map((w, k) => (
        <group key={k} position={[w.x, w.r, w.z]} rotation-y={k < 2 ? dir * 0.38 : 0} scale={[w.r, w.r, w.w]}>
          <mesh geometry={wg.tyre} material={mats.tyre} castShadow />
          <mesh geometry={wg.rim} material={mats.rim} />
        </group>
      ))}
    </group>
  );
}

function TurboScene({ hero }: { hero: boolean }) {
  const look = useMemo(() => venueLook('neon-city'), []);
  const geo = useMemo(() => trackGeo('neon-city', look), [look]);
  const track = geo.track;
  // the tightest long corner of the loop
  const corner = useMemo(() => [...track.corners].sort((a, b) => b.angle / Math.max(8, b.minRadius) - a.angle / Math.max(8, a.minRadius))[0], [track]);
  const dir = corner.dir;
  const karts = useMemo<KartSpec[]>(() => [
    { chassis: 'razor', c1: MAGENTA, c2: '#F5F7FA', livery: 'chevron', s: corner.apex + 1.5, d: dir * 1.4, slip: dir * 0.42, boost: true },
    { chassis: 'volt', c1: '#21E6FF', c2: '#0b0c12', livery: 'split', s: corner.apex - 0.8, d: -dir * 2.3, slip: dir * 0.36, boost: true },
    { chassis: 'flux', c1: '#FFB02D', c2: '#1a1020', livery: 'pulse', s: corner.apex - 8.5, d: dir * 0.3, slip: dir * 0.3, boost: false },
  ], [corner, dir]);
  const poses = useMemo(() => karts.map((k) => {
    const p = { x: 0, y: 0, z: 0, h: 0, bank: 0 };
    turboTrackPose(track, k.s, k.d, p);
    return { x: p.x, y: p.y, z: p.z, yaw: p.h + k.slip, roll: p.bank * 0.5, h: p.h };
  }), [karts, track]);
  const fwd = useMemo(() => { const h = poses[0].h; return [Math.cos(h), 0, Math.sin(h)] as V3; }, [poses]);
  const fx = useMemo(() => {
    const r = rng(77);
    const streaks: Streak[] = [], glows: Dot[] = [], smoke: Dot[] = [];
    karts.forEach((k, i) => {
      const P = poses[i], m = kartModel(k.chassis);
      const ch = Math.cos(P.yaw), sh = Math.sin(P.yaw);
      const toW = (lx: number, ly: number, lz: number): V3 => [P.x + ch * lx - sh * lz, P.y + ly, P.z + sh * lx + ch * lz];
      const vh = P.h; const vx = Math.cos(vh), vz = Math.sin(vh);
      const nSpark = i === 2 ? 25 : 110;
      // drift sparks off the outside rear wheel (and some off the inside), flung back and outwards
      for (const w of [m.wheels[2], m.wheels[3]]) {
        const outside = Math.sign(w.z) === -Math.sign(dir) ? 1 : 0.35;
        const base = toW(w.x - 0.1, 0.06, w.z);
        for (let s = 0; s < nSpark * outside; s++) {
          const spread = (r() - 0.5) * 1.3, up = r() * 0.9;
          const back = 0.6 + r() * 3.2;
          const ox = -vx * back + (-vz) * spread * -dir * (0.6 + r()), oz = -vz * back + vx * spread * -dir * (0.6 + r());
          const a: V3 = [base[0] + ox * 0.55, base[1] + up * back * 0.25, base[2] + oz * 0.55];
          const L = 0.18 + r() * 0.5;
          const b: V3 = [a[0] + ox / back * L * 2.2, a[1] + up * 0.18, a[2] + oz / back * L * 2.2];
          const col = r() < 0.5 ? '#ffb02d' : r() < 0.6 ? '#ffe6a8' : i === 1 ? '#21E6FF' : MAGENTA;
          streaks.push({ a: b, b: a, w: 0.012 + r() * 0.014, c: hdr(col, 4 + r() * 6), tail: 0.05 });
        }
        glows.push({ p: base, s: 0.9, c: hdr('#ffb02d', 2.2), a: 0.9 });
        // tyre smoke
        for (let s = 0; s < (i === 2 ? 6 : 16); s++) {
          const back = 0.5 + r() * 5;
          smoke.push({ p: [base[0] - vx * back + (r() - 0.5) * 1.2, base[1] + 0.2 + r() * 0.9 + back * 0.08, base[2] - vz * back + (r() - 0.5) * 1.2], s: 0.9 + back * 0.55, c: new THREE.Color(i === 1 ? '#5a6a9a' : '#7a4a8a'), a: 0.09 + r() * 0.07 });
        }
      }
      // boost flames from the exhausts
      if (k.boost) for (const e of m.exhaust) {
        const p0 = toW(e.x, e.y, e.z), back: V3 = [-ch, 0, -sh];
        const hot = new THREE.Color(k.c1).lerp(new THREE.Color('#ffffff'), 0.35);
        streaks.push({ a: [p0[0] + back[0] * 1.9, p0[1] + 0.03, p0[2] + back[2] * 1.9], b: p0, w: 0.16, c: hot.clone().multiplyScalar(3.5), tail: 0.15 });
        streaks.push({ a: [p0[0] + back[0] * 1.0, p0[1], p0[2] + back[2] * 1.0], b: p0, w: 0.06, c: hdr('#ffffff', 8), tail: 0.2 });
        streaks.push({ a: [p0[0] + back[0] * 3.2, p0[1] + 0.08, p0[2] + back[2] * 3.2], b: p0, w: 0.3, c: new THREE.Color(k.c1).multiplyScalar(1.6), tail: 0.4 });
        glows.push({ p: p0, s: 1.1, c: hot.clone().multiplyScalar(4), a: 1 });
      }
      // under glow
      glows.push({ p: [P.x, P.y + 0.1, P.z], s: 3.4, c: new THREE.Color(k.c1).multiplyScalar(0.8), a: 0.7 });
    });
    // neon rain of light streaks along the corner (speed lines in the air)
    for (let s = 0; s < 60; s++) {
      const off = (r() - 0.5) * 30, side = (r() - 0.5) * 2 * (HW + 8), up = 0.5 + r() * 6;
      const p = { x: 0, y: 0, z: 0, h: 0, bank: 0 }; turboTrackPose(track, corner.apex + off, side, p);
      const L = 2 + r() * 5;
      streaks.push({ a: [p.x - Math.cos(p.h) * L, p.y + up, p.z - Math.sin(p.h) * L], b: [p.x, p.y + up, p.z], w: 0.01 + r() * 0.02, c: hdr(r() < 0.5 ? MAGENTA : '#21E6FF', 1.2), tail: 0.05 });
    }
    return { streaks, glows, smoke };
  }, [karts, poses, dir, track, corner]);
  void hero;
  const roadMats = useMemo(() => {
    const tex = roadTextures(look);
    return {
      road: new THREE.MeshPhysicalMaterial({ map: tex.map, emissiveMap: tex.emissive, emissive: '#ffffff', emissiveIntensity: 1.8, roughness: 0.22, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.12 }),
      kerb: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.1, emissive: '#ffffff', emissiveIntensity: 0.12, side: THREE.DoubleSide }),
      wall: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide }),
      glow: (() => { const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }); m.color.setScalar(3); return m; })(),
    };
  }, [look]);
  const k0 = poses[0];
  return (
    <>
      <color attach="background" args={[look.bg]} />
      <fogExp2 attach="fog" args={['#12081f', 0.0065]} />
      <Environment resolution={256} frames={1}>
        <Lightformer form="rect" intensity={2.4} color={MAGENTA} position={[-20, 6, 0]} rotation={[0, Math.PI / 2, 0]} scale={[30, 4, 1]} />
        <Lightformer form="rect" intensity={2.2} color="#21e6ff" position={[20, 6, 0]} rotation={[0, -Math.PI / 2, 0]} scale={[30, 4, 1]} />
        <Lightformer form="rect" intensity={1.4} color="#7a5cff" position={[0, 20, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[30, 30, 1]} />
      </Environment>
      <hemisphereLight args={[look.hemi.sky, look.hemi.ground, 0.7]} />
      <directionalLight position={[k0.x - 30, 60, k0.z + 20]} intensity={0.6} color="#b8a8ff" />
      <pointLight position={[k0.x, 3, k0.z]} intensity={80} distance={18} decay={2} color={MAGENTA} />
      <pointLight position={[poses[1].x, 2.5, poses[1].z]} intensity={50} distance={14} decay={2} color="#21E6FF" />
      <Spot pos={[k0.x + fwd[0] * 14, 12, k0.z + fwd[2] * 14]} target={[k0.x, 0, k0.z]} angle={0.5} intensity={900} color="#ffe6f8" />
      <Phased dir={[-fwd[0] * 0.5, 0, -fwd[2] * 0.5]}>
        <Scenery track={track} look={look} low={false} />
        <mesh geometry={geo.road} material={roadMats.road} receiveShadow />
        <mesh geometry={geo.kerbs} material={roadMats.kerb} receiveShadow />
        <mesh geometry={geo.walls} material={roadMats.wall} />
        <mesh geometry={geo.wallGlow} material={roadMats.glow} />
      </Phased>
      {karts.map((k, i) => <KartMesh key={i} spec={k} pose={poses[i]} dir={dir} />)}
      <Dots items={fx.smoke} kind={2} />
      <Streaks items={fx.streaks} />
      <Dots items={fx.glows} kind={0} />
    </>
  );
}

/** camera shots per game and variant (computed for the turbo corner) */
function useShot(id: string, hero: boolean): Shot {
  const turbo = useMemo(() => {
    if (id !== 'turbodrift') return null;
    const track = getTurboTrack('neon-city');
    const c = [...track.corners].sort((a, b) => b.angle / Math.max(8, b.minRadius) - a.angle / Math.max(8, a.minRadius))[0];
    const p = { x: 0, y: 0, z: 0, h: 0, bank: 0 };
    turboTrackPose(track, c.apex + 0.5, c.dir * 0.2, p);
    const tgt: V3 = [p.x, p.y + 0.55, p.z];
    const cam = { x: 0, y: 0, z: 0, h: 0, bank: 0 };
    turboTrackPose(track, c.apex + 11.5, -c.dir * 4.2, cam);
    return { pos: [cam.x, cam.y + 1.05, cam.z] as V3, tgt };
  }, [id, hero]);
  return useMemo<Shot>(() => {
    if (id === 'poker') return hero
      ? { pos: [1.7, 1.7, 4.4], target: [-0.35, 1.0, -0.6], fov: 40, focus: 4.3, range: 2.6, bokeh: 2.3, bloom: 0.9, threshold: 1.0, exposure: 1 }
      : { pos: [1.15, 1.16, 2.45], target: [-0.05, 0.98, -0.65], fov: 36, focus: 2.75, range: 1.9, bokeh: 2.4, bloom: 0.9, threshold: 1.0, exposure: 1 };
    if (id === 'chainburst') return hero
      ? { pos: [8.5, 4.6, 10.5], target: [-0.6, 0.0, -0.8], fov: 40, focus: 12.5, range: 7, bokeh: 3, bloom: 1.0, threshold: 0.95, exposure: 1 }
      : { pos: [6.2, 3.3, 7.6], target: [1.2, 0.1, -0.5], fov: 40, focus: 8.8, range: 5, bokeh: 3, bloom: 1.0, threshold: 0.95, exposure: 1 };
    const t = turbo!;
    return hero
      ? { pos: t.pos, target: t.tgt, fov: 40, focus: 11.5, range: 6, bokeh: 3.4, bloom: 1.4, threshold: 0.7, exposure: 1 }
      : { pos: t.pos, target: t.tgt, fov: 40, focus: 11.5, range: 6, bokeh: 3.4, bloom: 1.4, threshold: 0.7, exposure: 1 };
  }, [id, hero, turbo]);
}

export default function KeyArt() {
  const [q] = useSearchParams();
  const id = q.get('id') ?? 'poker';
  const hero = q.get('v') === 'hero';
  const shot = useShot(id, hero);
  useEffect(() => { W.__keyart = 'loading'; }, [id, hero]);
  return (
    <div className="fixed inset-0 bg-black">
      <Canvas shadows flat dpr={Number(q.get('dpr') ?? 1)} gl={{ antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' }}
        camera={{ fov: shot.fov, near: 0.05, far: 3000, position: shot.pos }}>
        <CamRig shot={shot} />
        {id === 'poker' && <PokerScene hero={hero} />}
        {id === 'chainburst' && <ChainScene hero={hero} />}
        {id === 'turbodrift' && <TurboScene hero={hero} />}
        {q.get('post') !== '0' && <Post shot={shot} />}
        <Ready />
      </Canvas>
    </div>
  );
}
