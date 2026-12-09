/**
 * Turbo Drift venues around the circuit: sky dome, ground, and original set dressing per track
 *   neon-city: night skyline of glowing towers (instanced, procedural window shader) + neon grid ground
 *   canyon:    sunset sky, sand floor, layered mesas and boulders (instanced)
 *   orbital:   starfield, a planet below the ring, distant station rings
 * Everything is instanced / procedural (no downloads) and placed deterministically, never on the racing surface.
 */
import { useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useDisposeLater } from '../common/dispose';
import type { TurboTrack } from '@vortrix/sim';
import type { VenueLook } from './look';

function rng(seed: number) { let t = seed >>> 0; return () => { t = (t + 0x6d2b79f5) >>> 0; let r = Math.imul(t ^ (t >>> 15), t | 1); r ^= r + Math.imul(r ^ (r >>> 7), r | 61); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }

/** squared distance from (x,z) to the track centre line (coarse, 6 m samples) */
function trackDist(t: TurboTrack, x: number, z: number) {
  let best = Infinity;
  for (let s = 0; s < t.length; s += 6) { const dx = t.x[s] - x, dz = t.z[s] - z; const d = dx * dx + dz * dz; if (d < best) best = d; }
  return Math.sqrt(best);
}

function SkyDome({ top, horizon, glow, stars }: { top: string; horizon: string; glow: string; stars: number }) {
  const mat = useMemo(() => new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uTop: { value: new THREE.Color(top) }, uHor: { value: new THREE.Color(horizon) }, uGlow: { value: new THREE.Color(glow) }, uStars: { value: stars } },
    vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }',
    fragmentShader: `uniform vec3 uTop; uniform vec3 uHor; uniform vec3 uGlow; uniform float uStars; varying vec3 vD;
      float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164))) * 43758.5453); }
      void main(){ float y = clamp(vD.y, -0.2, 1.0); vec3 c = mix(uHor, uTop, smoothstep(0.0, 0.55, y));
        c += uGlow * pow(1.0 - abs(y), 10.0) * 0.55;
        vec3 q = floor(vD * 380.0); float s = step(0.9975, h(q)) * smoothstep(0.05, 0.4, y) * uStars; c += vec3(s) * (0.6 + 0.4 * h(q + 3.0));
        gl_FragColor = vec4(c, 1.0); }`,
  }), [top, horizon, glow, stars]);
  useDisposeLater(() => mat.dispose(), [mat]);
  return <mesh material={mat} renderOrder={-10} frustumCulled={false}><sphereGeometry args={[1500, 32, 16]} /></mesh>;
}

function Ground({ look, cx, cz }: { look: VenueLook; cx: number; cz: number }) {
  const mat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: look.ground, roughness: look.id === 'canyon' ? 0.95 : 0.6, metalness: look.id === 'canyon' ? 0 : 0.2, envMapIntensity: 0.4 });
    const grid = new THREE.Color(look.groundGrid);
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uGrid = { value: grid };
      sh.uniforms.uKind = { value: look.id === 'canyon' ? 1 : 0 };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform vec3 uGrid; uniform float uKind;\nfloat gh(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }\nfloat gn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(gh(i), gh(i+vec2(1,0)), f.x), mix(gh(i+vec2(0,1)), gh(i+vec2(1,1)), f.x), f.y); }')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          if (uKind < 0.5) { vec2 g = abs(fract(vW.xz / 24.0) - 0.5); float l = 1.0 - smoothstep(0.0, 0.02, min(g.x, g.y)); totalEmissiveRadiance += uGrid * l * 0.9; }
          else { float n = gn(vW.xz * 0.02) * 0.6 + gn(vW.xz * 0.11) * 0.4; diffuseColor.rgb *= 0.78 + 0.35 * n; }`);
    };
    m.customProgramCacheKey = () => 'td-ground';
    return m;
  }, [look]);
  useDisposeLater(() => mat.dispose(), [mat]);
  if (look.id === 'orbital') return null;
  return <mesh material={mat} rotation-x={-Math.PI / 2} position={[cx, -0.32, cz]} receiveShadow><planeGeometry args={[2600, 2600, 1, 1]} /></mesh>;
}

/* ---------------------------------------------------------------- neon city skyline */
function City({ track, look, low }: { track: TurboTrack; look: VenueLook; low: boolean }) {
  const { geo, mat, count, matrices, colors } = useMemo(() => {
    const r = rng(91);
    const b = track.bounds;
    const list: { x: number; z: number; w: number; d: number; h: number; c: THREE.Color }[] = [];
    const pal = [look.edgeA, look.edgeB, '#7a5cff', '#ffffff', '#ffb02d'].map((c) => new THREE.Color(c));
    const N = low ? 160 : 320;
    for (let i = 0; i < N * 4 && list.length < N; i++) {
      const x = b.minX - 260 + r() * (b.maxX - b.minX + 520), z = b.minZ - 260 + r() * (b.maxZ - b.minZ + 520);
      const td = trackDist(track, x, z);
      if (td < 34) continue;
      const far = Math.min(1, td / 260);
      const w = 14 + r() * 22, d = 14 + r() * 22;
      list.push({ x, z, w, d, h: 18 + r() * 40 + far * r() * 110, c: pal[Math.floor(r() * pal.length)] });
    }
    const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
    const matrices: THREE.Matrix4[] = [], colors: THREE.Color[] = [];
    for (const it of list) { matrices.push(new THREE.Matrix4().compose(new THREE.Vector3(it.x, -0.3, it.z), new THREE.Quaternion(), new THREE.Vector3(it.w, it.h, it.d))); colors.push(it.c); }
    const mat = new THREE.MeshStandardMaterial({ color: '#0d0c16', roughness: 0.55, metalness: 0.6, envMapIntensity: 0.8 });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vN; varying vec3 vTint; varying vec3 vScale;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz; vN = normal;\n#ifdef USE_INSTANCING_COLOR\nvTint = instanceColor;\n#else\nvTint = vec3(1.0);\n#endif\nvScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vN; varying vec3 vTint; varying vec3 vScale;\nfloat wh(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = vec3(0.05, 0.05, 0.08);')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          {
            float side = step(abs(vN.y), 0.5);
            vec2 uvw = abs(vN.x) > 0.5 ? vec2(vW.z, vW.y) : vec2(vW.x, vW.y);
            vec2 cell = floor(uvw / vec2(1.5, 2.2));
            vec2 f = fract(uvw / vec2(1.5, 2.2));
            float win = step(0.2, f.x) * step(f.x, 0.8) * step(0.3, f.y) * step(f.y, 0.7);
            float r = wh(cell + floor(vW.x * 0.02) * 13.0);
            float lit = step(0.72, r) * (0.35 + 0.65 * wh(cell * 1.7));
            vec3 wc = mix(vec3(1.0, 0.82, 0.55), vTint, 0.35 + 0.4 * wh(cell + 5.0));
            float crown = smoothstep(vScale.y - 1.6, vScale.y - 0.3, vW.y + 0.3) * side;
            float band = step(0.96, fract(vW.y / 14.0)) * 0.35;
            totalEmissiveRadiance += (wc * win * lit * 0.32 + vTint * (crown * 2.4 + band)) * side;
          }`);
    };
    mat.customProgramCacheKey = () => 'td-city';
    return { geo, mat, count: list.length, matrices, colors };
  }, [track, look, low]);
  useDisposeLater(() => { geo.dispose(); mat.dispose(); }, [geo, mat]);
  return (
    <instancedMesh args={[geo, mat, count]} frustumCulled={false} ref={(m) => {
      if (!m || m.userData.done) return;
      matrices.forEach((x, i) => { m.setMatrixAt(i, x); m.setColorAt(i, colors[i]); });
      m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; m.userData.done = true;
    }} />
  );
}

/* ---------------------------------------------------------------- canyon mesas */
function Canyon({ track, low }: { track: TurboTrack; low: boolean }) {
  const { geo, mat, items } = useMemo(() => {
    const r = rng(23);
    const b = track.bounds;
    const items: THREE.Matrix4[] = [];
    const N = low ? 90 : 170;
    for (let i = 0; i < N * 5 && items.length < N; i++) {
      const x = b.minX - 300 + r() * (b.maxX - b.minX + 600), z = b.minZ - 300 + r() * (b.maxZ - b.minZ + 600);
      const td = trackDist(track, x, z);
      if (td < 40) continue;
      const big = td > 120 ? 1 : 0.35;
      const s = (10 + r() * 30) * (0.5 + big);
      const h = s * (0.6 + r() * (td > 160 ? 2.4 : 0.8));
      items.push(new THREE.Matrix4().compose(new THREE.Vector3(x, -1, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r() * 6.28, 0)), new THREE.Vector3(s, h, s * (0.6 + r() * 0.8))));
    }
    const geo = new THREE.CylinderGeometry(0.42, 0.55, 1, 7, 4); geo.translate(0, 0.5, 0);
    const p = geo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i); const k = 1 + Math.sin(i * 12.9898) * 0.12 + (y > 0.95 ? -0.06 : 0); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: '#b5643a', roughness: 0.95, flatShading: true });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vY;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvY = position.y;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vY;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 0.72 + 0.28 * step(0.5, fract(vY * 7.0)) + 0.15 * smoothstep(0.9, 1.0, vY);');
    };
    mat.customProgramCacheKey = () => 'td-mesa';
    return { geo, mat, items };
  }, [track, low]);
  useDisposeLater(() => { geo.dispose(); mat.dispose(); }, [geo, mat]);
  return (
    <instancedMesh args={[geo, mat, items.length]} castShadow={false} receiveShadow frustumCulled={false} ref={(m) => {
      if (!m || m.userData.done) return;
      items.forEach((x, i) => m.setMatrixAt(i, x)); m.instanceMatrix.needsUpdate = true; m.userData.done = true;
    }} />
  );
}

/* ---------------------------------------------------------------- orbital: planet + rings */
function Orbital({ cx, cz }: { cx: number; cz: number }) {
  const planet = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 } }, fog: false,
    vertexShader: 'varying vec3 vN; varying vec3 vP; void main(){ vN = normalize(normalMatrix * normal); vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform float uT; varying vec3 vN; varying vec3 vP;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){ vec3 d = normalize(vP); float lat = d.y; vec2 uv = vec2(atan(d.z, d.x) * 3.0 + uT * 0.01, lat * 9.0);
        float bands = n(uv * vec2(1.0, 2.0)) * 0.6 + n(uv * 4.0) * 0.4;
        vec3 c = mix(vec3(0.05, 0.12, 0.32), vec3(0.2, 0.55, 0.85), bands); c = mix(c, vec3(0.75, 0.9, 1.0), smoothstep(0.62, 0.8, bands) * 0.5);
        float light = clamp(dot(d, normalize(vec3(0.6, 0.5, -0.4))) * 0.9 + 0.15, 0.0, 1.0);
        float rim = pow(1.0 - abs(dot(vN, vec3(0.0, 0.0, 1.0))), 3.0);
        gl_FragColor = vec4(c * light + vec3(0.3, 0.7, 1.0) * rim * 0.9, 1.0); }`,
  }), []);
  const ringMat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#5fe8ff', transparent: true, opacity: 0.35, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }), []);
  const hull = useMemo(() => new THREE.MeshStandardMaterial({ color: '#1a2234', metalness: 0.8, roughness: 0.35, emissive: '#0a1830' }), []);
  useDisposeLater(() => { planet.dispose(); ringMat.dispose(); hull.dispose(); }, [planet, ringMat, hull]);
  useFrame((_, dt) => { planet.uniforms.uT.value += dt; });
  return (
    <group position={[cx, 0, cz]}>
      <mesh material={planet} position={[260, -720, -620]}><sphereGeometry args={[620, 64, 32]} /></mesh>
      <mesh material={ringMat} position={[0, -40, 0]} rotation-x={Math.PI / 2}><ringGeometry args={[520, 528, 128]} /></mesh>
      <mesh material={ringMat} position={[0, -60, 0]} rotation-x={Math.PI / 2}><ringGeometry args={[600, 603, 128]} /></mesh>
      <mesh material={hull} position={[0, -46, 0]} rotation-x={Math.PI / 2}><torusGeometry args={[560, 9, 8, 96]} /></mesh>
    </group>
  );
}

export function Scenery({ track, look, low }: { track: TurboTrack; look: VenueLook; low: boolean }) {
  const b = track.bounds;
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const sky = look.id === 'neon-city' ? { top: '#020108', horizon: '#2a0c3a', glow: '#ff2ed1', stars: 0.5 }
    : look.id === 'canyon' ? { top: '#3a2a6a', horizon: '#ff9a5a', glow: '#ffd29a', stars: 0 }
      : { top: '#000105', horizon: '#06112a', glow: '#5fe8ff', stars: 1.4 };
  return (
    <>
      <SkyDome {...sky} />
      <Ground look={look} cx={cx} cz={cz} />
      {look.id === 'neon-city' && <City track={track} look={look} low={low} />}
      {look.id === 'canyon' && <Canyon track={track} low={low} />}
      {look.id === 'orbital' && <Orbital cx={cx} cz={cz} />}
    </>
  );
}
