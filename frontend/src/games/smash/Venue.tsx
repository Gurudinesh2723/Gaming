/** ProxPlay Smash stadium: sky, ground, barrier wall, catch fence, stands + crowd, floodlights, venue props. */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useDisposeLater } from '../common/dispose';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SMASH_ARENA_RADIUS, type SmashObstacle } from '@vortrix/sim';
import { glowTex } from '../../three/materials';
import { Stadium, type CrowdBus } from '../common/stadium';
import { staticTex } from '../common/particles';
import type { VenueStyle } from './venues';

export const R = SMASH_ARENA_RADIUS;
const TEX = '/textures/games/';
export const venueTextureUrls = (v: VenueStyle) => [`${TEX}${v.tex}_albedo.jpg`, `${TEX}${v.tex}_normal.jpg`, `${TEX}${v.tex}_rough.jpg`, `${TEX}barrier.jpg`, `${TEX}clouds.png`, `${TEX}puff.png`];

/* ---------------------------------------------------------------- sky */
function Sky({ v }: { v: VenueStyle }) {
  const mat = useMemo(() => {
    const s = v.sky;
    const clouds = staticTex(`${TEX}clouds.png`, { srgb: false });
    clouds.wrapS = THREE.RepeatWrapping;
    return new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
      uniforms: {
        uTop: { value: new THREE.Color(s.top) }, uMid: { value: new THREE.Color(s.mid) }, uHor: { value: new THREE.Color(s.horizon) },
        uSun: { value: new THREE.Color(s.sun) }, uCloud: { value: new THREE.Color(s.clouds) }, uCloudA: { value: s.cloudAlpha },
        uSunDir: { value: new THREE.Vector3(...s.sunDir).normalize() }, uSunSize: { value: s.sunSize }, uMap: { value: clouds },
      },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position.z = gl_Position.w; }`,
      fragmentShader: `
        uniform vec3 uTop, uMid, uHor, uSun, uCloud; uniform float uCloudA, uSunSize; uniform vec3 uSunDir; uniform sampler2D uMap;
        varying vec3 vDir;
        void main(){
          vec3 d = normalize(vDir);
          float h = clamp(d.y, -0.2, 1.0);
          vec3 c = mix(uHor, uMid, smoothstep(0.0, 0.18, h));
          c = mix(c, uTop, smoothstep(0.15, 0.7, h));
          float sd = max(dot(d, uSunDir), 0.0);
          c += uSun * (pow(sd, 8.0) * 0.45 + pow(sd, 90.0) * 0.8) ;
          c += uSun * smoothstep(1.0 - uSunSize * 0.02, 1.0 - uSunSize * 0.015, sd) * 3.0 * step(0.001, uSunSize);
          float u = atan(d.z, d.x) / 6.2831853 + 0.5;
          float v = clamp(h / 0.55, 0.0, 1.0);
          float cl = texture2D(uMap, vec2(u * 2.0, 1.0 - v)).r * uCloudA;
          vec3 cc = mix(uCloud, uSun, pow(sd, 3.0) * 0.6) * (0.7 + 0.5 * v);
          c = mix(c, cc, cl);
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
  }, [v]);
  useDisposeLater(() => mat.dispose(), [mat]);
  return <mesh material={mat} renderOrder={-10} frustumCulled={false}><sphereGeometry args={[400, 32, 16]} /></mesh>;
}

/* ---------------------------------------------------------------- ground */
function Ground({ v, low }: { v: VenueStyle; low: boolean }) {
  const mat = useMemo(() => {
    const rep = v.repeat * 3.2;
    const map = staticTex(`${TEX}${v.tex}_albedo.jpg`, { repeat: rep, aniso: 8 });
    const normalMap = staticTex(`${TEX}${v.tex}_normal.jpg`, { srgb: false, repeat: rep, aniso: 8 });
    const roughnessMap = staticTex(`${TEX}${v.tex}_rough.jpg`, { srgb: false, repeat: rep });
    const m = new THREE.MeshStandardMaterial({
      map, normalMap: low ? null : normalMap, roughnessMap, color: v.groundTint, roughness: v.roughness, metalness: v.metalness, envMapIntensity: v.envIntensity,
      normalScale: new THREE.Vector2(v.normalScale, v.normalScale),
    });
    // break up tiling with a large-scale tint variation; wet venues get standing puddles (mirror-smooth, flat normal,
    // dark albedo) ringed by darker damp patches — procedural mask on top of the baked mud maps, no runtime textures
    const wet = v.id === 'mudpit' ? 1 : v.id === 'asphalt' ? 0.7 : 0;
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
float gWet = 0.0; float gDamp = 0.0;`)
        .replace('#include <map_fragment>', `#include <map_fragment>
  { vec2 q = vMapUv * 0.071; float n = sin(q.x * 6.1 + sin(q.y * 4.3)) * sin(q.y * 5.3 + sin(q.x * 3.7));
    diffuseColor.rgb *= 0.86 + 0.14 * n;
    float pud = sin(q.x * 5.3 + 1.7 + sin(q.y * 3.1) * 1.3) * sin(q.y * 4.7 + 0.6 + sin(q.x * 2.9) * 1.4) + 0.22 * sin(q.x * 17.0 + q.y * 13.0) * sin(q.y * 11.0 - q.x * 5.0);
    gWet = smoothstep(0.58, 0.68, pud) * ${wet.toFixed(2)};
    gDamp = smoothstep(0.15, 0.6, pud) * ${wet.toFixed(2)};
    diffuseColor.rgb *= mix(1.0, 0.72, gDamp);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.6 + vec3(0.025, 0.02, 0.018), gWet); }`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.55, gDamp);
  roughnessFactor = mix(roughnessFactor, 0.12, gWet);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  normal = normalize(mix(normal, nonPerturbedNormal, gWet));`);
    };
    m.customProgramCacheKey = () => `sax-ground-${low ? 'l' : 'h'}-${wet}`;
    return m;
  }, [v, low]);
  useDisposeLater(() => mat.dispose(), [mat]);
  return (
    <mesh rotation-x={-Math.PI / 2} material={mat} receiveShadow>
      <circleGeometry args={[110, 64]} />
    </mesh>
  );
}

/* ---------------------------------------------------------------- barrier wall + fence */
function Wall({ v }: { v: VenueStyle }) {
  const { mesh, mat, posts, postMat, cables, topMat, top } = useMemo(() => {
    // jersey barrier profile extruded 2.4 m
    const sh = new THREE.Shape();
    sh.moveTo(-0.45, 0); sh.lineTo(0.45, 0); sh.lineTo(0.42, 0.25); sh.lineTo(0.18, 0.5); sh.lineTo(0.15, 1.05); sh.lineTo(-0.15, 1.05); sh.lineTo(-0.18, 0.5); sh.lineTo(-0.42, 0.25); sh.closePath();
    const seg = 2.4;
    const g = new THREE.ExtrudeGeometry(sh, { depth: seg - 0.06, bevelEnabled: false });
    g.translate(0, 0, -(seg - 0.06) / 2);
    // uv: map the barrier texture along the length
    const p = g.getAttribute('position'), uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getZ(i) / seg + 0.5), p.getY(i) / 1.05);
    const tex = staticTex(`${TEX}barrier.jpg`);
    const tint = v.neon ? '#6a6a7a' : v.id === 'ice' ? '#e8f0ff' : '#ffffff';
    const mat = new THREE.MeshStandardMaterial({ map: tex, color: tint, roughness: 0.85, metalness: 0.05 });
    const n = Math.floor((Math.PI * 2 * (R + 0.5)) / seg);
    const mesh = new THREE.InstancedMesh(g, mat, n);
    const o = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      o.position.set(Math.cos(a) * (R + 0.5), 0, Math.sin(a) * (R + 0.5));
      o.rotation.set(0, -a, 0);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
    }
    mesh.castShadow = true; mesh.receiveShadow = true;
    // fence posts + cables
    const pn = Math.floor(n / 2);
    const pg = new THREE.CylinderGeometry(0.07, 0.07, 4.2, 6); pg.translate(0, 2.1 + 1.0, 0);
    const postMat = new THREE.MeshStandardMaterial({ color: '#3a3d44', metalness: 0.8, roughness: 0.4 });
    const posts = new THREE.InstancedMesh(pg, postMat, pn);
    for (let i = 0; i < pn; i++) {
      const a = (i / pn) * Math.PI * 2;
      o.position.set(Math.cos(a) * (R + 1.1), 0, Math.sin(a) * (R + 1.1)); o.rotation.set(0, 0, 0); o.updateMatrix();
      posts.setMatrixAt(i, o.matrix);
    }
    const cg: THREE.BufferGeometry[] = [];
    for (const h of [2.2, 3.4, 4.6, 5.1]) { const t = new THREE.TorusGeometry(R + 1.1, 0.025, 4, 160); t.rotateX(Math.PI / 2); t.translate(0, h, 0); cg.push(t); }
    const cables = mergeGeometries(cg)!;
    // neon / accent strip on top of the wall
    const topMat = new THREE.MeshBasicMaterial({ color: v.neon ? '#ff2ad4' : v.id === 'ice' ? '#7fd0ff' : '#ff3a2a', toneMapped: false });
    topMat.color.multiplyScalar(v.neon ? 3 : 1.4);
    const top = new THREE.TorusGeometry(R + 0.5, 0.04, 4, 200); top.rotateX(Math.PI / 2); top.translate(0, 1.08, 0);
    return { mesh, mat, posts, postMat, cables, topMat, top };
  }, [v]);
  useDisposeLater(() => { mesh.dispose(); mat.dispose(); posts.dispose(); postMat.dispose(); cables.dispose(); topMat.dispose(); top.dispose(); }, [mesh, mat, posts, postMat, cables, topMat, top]);
  return (
    <>
      <primitive object={mesh} />
      <primitive object={posts} />
      <mesh geometry={cables} material={postMat} />
      <mesh geometry={top} material={topMat} />
      {v.neon && <NeonRing />}
    </>
  );
}

function NeonRing() {
  const { g, m } = useMemo(() => {
    const t = new THREE.TorusGeometry(R + 1.1, 0.05, 4, 200); t.rotateX(Math.PI / 2); t.translate(0, 5.6, 0);
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color('#21e6ff').multiplyScalar(3), toneMapped: false });
    return { g: t, m };
  }, []);
  useDisposeLater(() => { g.dispose(); m.dispose(); }, [g, m]);
  return <mesh geometry={g} material={m} />;
}

/* ---------------------------------------------------------------- stands + robot crowd (shared stadium) */
const STAND_R0 = R + 6, ROWS = 14, ROW_D = 1.1, ROW_H = 0.62, STAND_Y0 = 1.4;
export interface SmashCrowdProps { bus: CrowdBus; seed: number; teamColors: string[]; muted: boolean; lite: boolean }
const STAND_BOUNDS = { w: (STAND_R0 - 0.4) * 2, d: (STAND_R0 - 0.4) * 2 };
function Stands({ v, crowd }: { v: VenueStyle; crowd: SmashCrowdProps }) {
  return <Stadium bus={crowd.bus} game="smash" venue={v.id} seed={crowd.seed} layout="bowl" bounds={STAND_BOUNDS} scale={1.1}
    teamColors={crowd.teamColors} muted={crowd.muted} lite={crowd.lite} backdrop={false} />;
}

/* ---------------------------------------------------------------- floodlights */
function Floodlights({ v }: { v: VenueStyle }) {
  const { geo, mat, lampGeo, lampMat, glowMat, heads, coneGeo, coneMat } = useMemo(() => {
    const n = 6;
    const rr = STAND_R0 + ROWS * ROW_D + 6;
    const parts: THREE.BufferGeometry[] = [];
    const lamps: THREE.BufferGeometry[] = [];
    const heads: THREE.Vector3[] = [];
    const H = 30;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.PI / n;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      const mast = new THREE.CylinderGeometry(0.35, 0.6, H, 6); mast.translate(x, H / 2, z); parts.push(mast.toNonIndexed());
      for (let k = 0; k < 6; k++) { const b = new THREE.BoxGeometry(1.4, 0.08, 0.08); b.rotateZ(0.6 * (k % 2 ? 1 : -1)); b.rotateY(-a); b.translate(x, 3 + k * 4.4, z); parts.push(b.toNonIndexed()); }
      const frame = new THREE.BoxGeometry(5.2, 3.4, 0.4); frame.rotateX(-0.45); frame.rotateY(-a + Math.PI / 2); frame.translate(x, H + 1.4, z); parts.push(frame.toNonIndexed());
      // 4×3 lamp grid facing the arena
      const inward = new THREE.Vector3(-Math.cos(a), 0, -Math.sin(a));
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
        const l = new THREE.CircleGeometry(0.42, 10);
        l.rotateX(-0.45); l.rotateY(-a - Math.PI / 2);
        const off = new THREE.Vector3((c - 1.5) * 1.15, (r - 1) * 1.0, 0);
        off.applyAxisAngle(new THREE.Vector3(0, 1, 0), -a + Math.PI / 2);
        l.translate(x + off.x + inward.x * 0.25, H + 1.4 + off.y * 0.9, z + off.z + inward.z * 0.25);
        lamps.push(l.toNonIndexed());
      }
      heads.push(new THREE.Vector3(x + inward.x * 0.8, H + 1.4, z + inward.z * 0.8));
    }
    for (const p of parts) p.deleteAttribute('uv');
    for (const p of lamps) p.deleteAttribute('uv');
    const geo = mergeGeometries(parts)!;
    const lampGeo = mergeGeometries(lamps)!;
    const mat = new THREE.MeshStandardMaterial({ color: '#2a2d33', metalness: 0.7, roughness: 0.5 });
    const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff6e8').multiplyScalar(2 + 4 * v.flood), toneMapped: false, side: THREE.DoubleSide });
    const glowMat = new THREE.SpriteMaterial({ map: glowTex(), color: '#fff2dc', transparent: true, opacity: 0.55 * v.flood, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    // volumetric-looking light cones from each lamp head onto the pit (additive, fresnel-faded)
    const cones: THREE.BufferGeometry[] = [];
    for (const h of heads) {
      const tgt = new THREE.Vector3(h.x * 0.12, 0, h.z * 0.12);
      const dir = tgt.clone().sub(h); const len = dir.length();
      const c = new THREE.CylinderGeometry(1.4, 11, len, 24, 1, true);
      c.translate(0, -len / 2, 0);
      c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize()));
      c.translate(h.x, h.y, h.z);
      const n = c.getAttribute('position').count; const along = new Float32Array(n);
      const pp = c.getAttribute('position');
      for (let i = 0; i < n; i++) along[i] = Math.min(1, Math.hypot(pp.getX(i) - h.x, pp.getY(i) - h.y, pp.getZ(i) - h.z) / len);
      c.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
      c.deleteAttribute('uv');
      cones.push(c);
    }
    const coneGeo = mergeGeometries(cones)!;
    const coneMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: { uColor: { value: new THREE.Color(v.neon ? '#b8c8ff' : '#ffe2b8') }, uI: { value: 0.07 * v.flood } },
      vertexShader: 'attribute float aAlong; varying float vA; varying vec3 vN; varying vec3 vV; void main(){ vA = aAlong; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform vec3 uColor; uniform float uI; varying float vA; varying vec3 vN; varying vec3 vV; void main(){ float edge = pow(abs(dot(vN, vV)), 2.0); float f = (1.0 - vA) * (1.0 - vA) * smoothstep(0.0, 0.05, vA); gl_FragColor = vec4(uColor * uI * edge * f * 3.0, 1.0); }',
    });
    return { geo, mat, lampGeo, lampMat, glowMat, heads, coneGeo, coneMat };
  }, [v]);
  useDisposeLater(() => { geo.dispose(); mat.dispose(); lampGeo.dispose(); lampMat.dispose(); glowMat.dispose(); coneGeo.dispose(); coneMat.dispose(); }, [geo, mat, lampGeo, lampMat, glowMat, coneGeo, coneMat]);
  return (
    <>
      <mesh geometry={geo} material={mat} />
      <mesh geometry={lampGeo} material={lampMat} />
      {v.flood > 0.2 && <mesh geometry={coneGeo} material={coneMat} renderOrder={7} frustumCulled={false} />}
      {v.flood > 0.2 && heads.map((h, i) => <sprite key={i} position={h} scale={[22, 22, 1]} material={glowMat} />)}
    </>
  );
}

/* ---------------------------------------------------------------- obstacles & venue props */
function Obstacles({ list }: { list: SmashObstacle[] }) {
  const built = useMemo(() => {
    const rust = new THREE.MeshStandardMaterial({ color: '#6a3a22', roughness: 0.85, metalness: 0.5 });
    const rubber = new THREE.MeshStandardMaterial({ color: '#141416', roughness: 0.95 });
    const steel = new THREE.MeshStandardMaterial({ color: '#2f5a7a', roughness: 0.6, metalness: 0.6 });
    const concrete = new THREE.MeshStandardMaterial({ color: '#8a8680', roughness: 0.95 });
    const items: { geo: THREE.BufferGeometry; mat: THREE.Material; pos: THREE.Vector3; ry: number }[] = [];
    list.forEach((o, i) => {
      const ry = (i * 2.3) % 6.28;
      const parts: THREE.BufferGeometry[] = [];
      let mat: THREE.Material = rust;
      if (o.kind === 'wreck-pile') {
        for (let k = 0; k < 3; k++) { const b = new THREE.BoxGeometry(o.r * 1.5, 0.7, o.r * 0.8); b.rotateY(k * 0.7); b.rotateZ((k - 1) * 0.15); b.translate((k - 1) * 0.3, 0.35 + k * 0.62, (k % 2) * 0.3); parts.push(b.toNonIndexed()); }
      } else if (o.kind === 'tyre-stack') {
        mat = rubber;
        const n = Math.max(1, Math.round(o.r / 0.8));
        for (let s = 0; s < n * n && s < 7; s++) for (let h = 0; h < 4; h++) {
          const t = new THREE.TorusGeometry(0.42, 0.2, 8, 14); t.rotateX(Math.PI / 2);
          const ang = (s / Math.max(1, Math.min(7, n * n))) * Math.PI * 2;
          t.translate(s === 0 ? 0 : Math.cos(ang) * o.r * 0.55, 0.2 + h * 0.38, s === 0 ? 0 : Math.sin(ang) * o.r * 0.55);
          parts.push(t.toNonIndexed());
        }
      } else if (o.kind === 'container') {
        mat = steel;
        const L = o.r * 1.9, W = Math.min(2.4, o.r * 1.2);
        const b = new THREE.BoxGeometry(L, 2.6, W); b.translate(0, 1.3, 0); parts.push(b.toNonIndexed());
        for (let k = 0; k < 14; k++) { const rb = new THREE.BoxGeometry(0.08, 2.5, W + 0.06); rb.translate(-L / 2 + 0.2 + (k * (L - 0.4)) / 13, 1.3, 0); parts.push(rb.toNonIndexed()); }
      } else {
        mat = concrete;
        const sh = new THREE.Shape(); sh.moveTo(-o.r, 0); sh.lineTo(o.r, 0); sh.lineTo(o.r, 1.1); sh.closePath();
        const e = new THREE.ExtrudeGeometry(sh, { depth: o.r * 1.4, bevelEnabled: false }); e.translate(0, 0, -o.r * 0.7); parts.push(e.toNonIndexed());
      }
      for (const p of parts) p.deleteAttribute('uv');
      items.push({ geo: mergeGeometries(parts)!, mat, pos: new THREE.Vector3(o.x, 0, o.z), ry });
    });
    return { items, mats: [rust, rubber, steel, concrete] };
  }, [list]);
  useDisposeLater(() => { built.items.forEach((i) => i.geo.dispose()); built.mats.forEach((m) => m.dispose()); }, [built]);
  return <>{built.items.map((it, i) => <mesh key={i} geometry={it.geo} material={it.mat} position={it.pos} rotation-y={it.ry} castShadow receiveShadow />)}</>;
}

/** Junk piles / dunes / snow banks outside the wall for silhouette. */
function Dressing({ v }: { v: VenueStyle }) {
  const built = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [];
    let color = '#5a4a3a';
    if (v.id === 'ice' || v.id === 'dunes' || v.id === 'mudpit') {
      color = v.id === 'ice' ? '#e6f0fa' : v.id === 'dunes' ? '#d8a868' : '#3a2616';
      for (let i = 0; i < 60; i++) {
        const a = (i / 60) * Math.PI * 2;
        const s = new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
        const r = 1.1 + Math.random() * 0.9;
        s.scale(r * 1.8, r * (v.id === 'ice' ? 0.55 : 0.4), r * 1.2);
        s.rotateY(-a);
        s.translate(Math.cos(a) * (R - 0.4), -0.05, Math.sin(a) * (R - 0.4));
        parts.push(s.toNonIndexed());
      }
    } else if (v.id === 'scrapyard') {
      color = '#5a3a26';
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * Math.PI * 2 + Math.random() * 0.1;
        for (let k = 0; k < 3; k++) {
          const b = new THREE.BoxGeometry(2 + Math.random() * 2, 0.8 + Math.random(), 1.2 + Math.random());
          b.rotateY(Math.random() * 3); b.rotateZ((Math.random() - 0.5) * 0.5);
          b.translate(Math.cos(a) * (R + 3.2 + Math.random()), 0.4 + k * 0.8, Math.sin(a) * (R + 3.2 + Math.random()));
          parts.push(b.toNonIndexed());
        }
      }
    }
    if (!parts.length) return null;
    for (const p of parts) p.deleteAttribute('uv');
    return { geo: mergeGeometries(parts)!, mat: new THREE.MeshStandardMaterial({ color, roughness: v.id === 'ice' ? 0.5 : 0.95, metalness: v.id === 'scrapyard' ? 0.4 : 0 }) };
  }, [v]);
  useDisposeLater(() => { if (built) { built.geo.dispose(); built.mat.dispose(); } }, [built]);
  if (!built) return null;
  return <mesh geometry={built.geo} material={built.mat} receiveShadow castShadow={v.id === 'scrapyard'} />;
}

export function Venue({ v, obstacles, low, crowd }: { v: VenueStyle; obstacles: SmashObstacle[]; low: boolean; crowd: SmashCrowdProps }) {
  return (
    <>
      <Sky v={v} />
      <Ground v={v} low={low} />
      <Wall v={v} />
      <Stands v={v} crowd={crowd} />
      <Floodlights v={v} />
      <Dressing v={v} />
      {obstacles.length > 0 && <Obstacles list={obstacles} />}
    </>
  );
}
