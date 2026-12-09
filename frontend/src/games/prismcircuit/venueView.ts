/**
 * Prism Circuit stage venues inside the night city stadium: the glossy floor the light tracks float over and its
 * living details per stage.
 * - Classic Neon Oval: a black mirror floor with a faint neon grid, tall light towers with LED heads and soft beams, a
 *   city skyline of lit towers beyond the stands.
 * - Figure Eight Interchange: a wet rooftop: puddles that mirror the tracks, rain rings on the floor, falling rain,
 *   rooftop units, antenna masts with blinkers and the skyline close around.
 * - Triple Ring Megadome: a holo floor of slow concentric rings under a geodesic light dome, two halo rings turning in
 *   the sky and the skyline through the lattice.
 * Championships put the Prism, a tall light pylon crowned by a turning crystal, at the hub between the tracks.
 * Everything animates on the GPU from one time uniform.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PrismKind } from '@vortrix/sim';
import { floorMat } from './venueFloor';
import { eightProps, ovalProps, tripleProps, type PropSet } from './venueProps';

function rngOf(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; }; }

const SWEEP = new THREE.Quaternion(), AXZ = new THREE.Vector3(0, 0, 1);

export interface Look {
  bg: string; fog: string; fogNear: number; fogFar: number;
  amb: number; ambColor: string; key: number; keyColor: string; rim: string; hemiTop: string; hemiBottom: string; env: number;
}
export const LOOKS: Record<PrismKind, Look> = {
  oval: { bg: '#0d0818', fog: '#2a1636', fogNear: 160, fogFar: 820, amb: 0.95, ambColor: '#ffe0f0', key: 2.3, keyColor: '#fff0f6', rim: '#ff3dcb', hemiTop: '#ffa0d8', hemiBottom: '#3a1a30', env: 1.25 },
  eight: { bg: '#04070d', fog: '#0c1624', fogNear: 120, fogFar: 680, amb: 0.4, ambColor: '#c0dcff', key: 1.3, keyColor: '#d8ecff', rim: '#21e6ff', hemiTop: '#5a9aff', hemiBottom: '#0a1a2a', env: 0.85 },
  triple: { bg: '#06040e', fog: '#140c26', fogNear: 140, fogFar: 760, amb: 0.42, ambColor: '#dccfff', key: 1.4, keyColor: '#ffe8c0', rim: '#ffd25a', hemiTop: '#8a70ff', hemiBottom: '#2a1a08', env: 0.85 },
};
export const SKIES: Record<PrismKind, { top: string; hor: string; glow: string; stars: number }> = {
  oval: { top: '#050212', hor: '#4a1240', glow: '#ff7a3d', stars: 0.45 },
  eight: { top: '#02050b', hor: '#0e2638', glow: '#21e6ff', stars: 0.05 },
  triple: { top: '#04020b', hor: '#2a1a50', glow: '#ffd25a', stars: 0.9 },
};

/** lit city towers (instanced, procedural windows) in a ring beyond the stands */
function skyline(A: number, count: number, seed: number, palette: string[], near: number) {
  const r = rngOf(seed);
  const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
  const mat = new THREE.MeshStandardMaterial({ color: '#0d0c16', roughness: 0.55, metalness: 0.6, envMapIntensity: 0.5 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW2; varying vec3 vN2; varying vec3 vTint; varying vec3 vScale;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvW2 = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz; vN2 = normal;\n#ifdef USE_INSTANCING_COLOR\nvTint = instanceColor;\n#else\nvTint = vec3(1.0);\n#endif\nvScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW2; varying vec3 vN2; varying vec3 vTint; varying vec3 vScale;\nfloat wh(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = vec3(0.04, 0.04, 0.07);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          float side = step(abs(vN2.y), 0.5);
          vec2 uvw = abs(vN2.x) > 0.5 ? vec2(vW2.z, vW2.y) : vec2(vW2.x, vW2.y);
          vec2 cell = floor(uvw / vec2(2.2, 3.0));
          vec2 f = fract(uvw / vec2(2.2, 3.0));
          float win = step(0.2, f.x) * step(f.x, 0.8) * step(0.3, f.y) * step(f.y, 0.7);
          float rr = wh(cell + floor(vW2.x * 0.02) * 13.0);
          float lit = step(0.7, rr) * (0.35 + 0.65 * wh(cell * 1.7));
          vec3 wc = mix(vec3(1.0, 0.85, 0.6), vTint, 0.4 + 0.4 * wh(cell + 5.0));
          float crown = smoothstep(vScale.y - 3.0, vScale.y - 0.4, vW2.y + 0.3) * side;
          float band = step(0.965, fract(vW2.y / 18.0)) * 0.5;
          totalEmissiveRadiance += (wc * win * lit * 0.45 + vTint * (crown * 2.2 + band)) * side;
        }`);
  };
  mat.customProgramCacheKey = () => 'pc-city';
  const im = new THREE.InstancedMesh(geo, mat, count);
  const pal = palette.map((c) => new THREE.Color(c));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < count; i++) {
    const a = r() * Math.PI * 2, rad = A + near + r() * 230;
    const far = (rad - A - near) / 230;
    const w = 12 + r() * 22, d = 12 + r() * 22, h = 40 + r() * 70 + far * r() * 150;
    e.set(0, -a + (r() - 0.5) * 0.3, 0); q.setFromEuler(e);
    m.compose(new THREE.Vector3(Math.cos(a) * rad, -2, Math.sin(a) * rad), q, new THREE.Vector3(w, h, d));
    im.setMatrixAt(i, m); im.setColorAt(i, pal[Math.floor(r() * pal.length)]);
  }
  im.frustumCulled = false;
  return { im, geo, mat };
}

export interface Site { x: number; z: number; r: number; scale: number; yaw: number }

/** one stage venue (built once per kind) */
export class VenueView {
  readonly group = new THREE.Group();
  readonly look: Look;
  readonly textures: THREE.Texture[] = [];
  private timed: THREE.ShaderMaterial[] = [];
  private disp: { dispose(): void }[] = [];
  private spin: THREE.Object3D[] = [];
  private beacon: THREE.Object3D | null = null;
  private blinkMat: THREE.MeshBasicMaterial | null = null;
  private beams: THREE.Mesh[] = [];
  private props: PropSet;
  private floorM: THREE.ShaderMaterial;
  constructor(readonly kind: PrismKind, readonly A: number, sites: Site[], low: boolean) {
    this.look = LOOKS[kind];
    const rand = rngOf(kind.length * 977 + Math.round(A));
    const floorR = A + 3;
    const fm = floorMat(kind, floorR); this.timed.push(fm); this.floorM = fm;
    const floor = new THREE.Mesh(new THREE.CircleGeometry(floorR, 96), fm); floor.rotation.x = -Math.PI / 2; floor.position.y = 0; floor.renderOrder = 1;
    this.group.add(floor); this.disp.push(floor.geometry, fm);
    const clear = (x: number, z: number, pad: number) => sites.every((s) => Math.hypot(x - s.x, z - s.z) > s.r * s.scale + pad);
    const solid: THREE.BufferGeometry[] = [], glow: THREE.BufferGeometry[] = [];
    const T = (g: THREE.BufferGeometry, x: number, y: number, z: number, ry = 0) => { g.rotateY(ry); g.translate(x, y, z); return g; };
    const pal = kind === 'eight' ? ['#21e6ff', '#3d7bff', '#ff3dcb', '#ffffff'] : kind === 'triple' ? ['#b88cff', '#21e6ff', '#ffd25a', '#ffffff'] : ['#ff3dcb', '#21e6ff', '#ffb020', '#ffffff'];
    // light towers around the floor (all venues; taller in the oval)
    const towers = kind === 'eight' ? 6 : 8;
    const beamGeo = new THREE.CylinderGeometry(0.6, 7, 1, 20, 1, true); beamGeo.translate(0, -0.5, 0);
    const beamTex = (() => { const c = document.createElement('canvas'); c.width = 4; c.height = 128; const g = c.getContext('2d')!; const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 4, 128); return new THREE.CanvasTexture(c); })();
    this.textures.push(beamTex); this.disp.push(beamTex, beamGeo);
    for (let i = 0; i < towers; i++) {
      const a = (i / towers) * Math.PI * 2 + Math.PI / towers;
      const r = floorR + 1.4, x = Math.cos(a) * r, z = Math.sin(a) * r;
      const face = -a + Math.PI / 2 + Math.PI;
      // low rim pylon (never in the crowd's line of sight); its beam hangs from the stadium rim far above
      solid.push(T(new THREE.BoxGeometry(2.6, 1.4, 1.0), x, 0.7, z, face));
      const panel = new THREE.BoxGeometry(2.2, 0.18, 0.08); panel.translate(0, 0, 0.52); glow.push(T(panel, x, 1.1, z, face));
      const H = 34;
      const bm = new THREE.MeshBasicMaterial({ color: pal[i % pal.length], map: beamTex, transparent: true, opacity: low ? 0.05 : 0.08, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false });
      const beam = new THREE.Mesh(beamGeo, bm);
      const len = Math.hypot(x, z) * 0.9 + H;
      beam.scale.set(1, len, 1);
      beam.position.set(x * 1.12, H, z * 1.12);
      beam.lookAt(x * 0.15, 0, z * 0.15); beam.rotateX(-Math.PI / 2);
      beam.renderOrder = 9; beam.userData.q = beam.quaternion.clone();
      this.group.add(beam); this.disp.push(bm); this.beams.push(beam);
    }
    if (kind === 'eight') {
      // rooftop units, water tanks and antenna masts with blinkers around the edge
      const blinkGeo: THREE.BufferGeometry[] = [];
      for (let i = 0; i < (low ? 10 : 18); i++) {
        const a = rand() * Math.PI * 2, r = A - 2 + rand() * 4, x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (!clear(x, z, 2.5)) continue;
        const t = rand();
        if (t < 0.45) { solid.push(T(new THREE.BoxGeometry(2 + rand() * 2, 1 + rand(), 1.5 + rand() * 1.5), x, 0.6, z, rand() * 3)); glow.push(T(new THREE.BoxGeometry(0.9, 0.06, 0.06), x, 1.25, z, rand() * 3)); }
        else if (t < 0.75) { solid.push(T(new THREE.CylinderGeometry(1, 1, 2.2, 14), x, 2.4, z)); for (const d of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) solid.push(T(new THREE.BoxGeometry(0.1, 1.3, 0.1), x + d[0], 0.65, z + d[1])); }
        else { const h = 6 + rand() * 6; solid.push(T(new THREE.CylinderGeometry(0.06, 0.12, h, 6), x, h / 2, z)); blinkGeo.push(T(new THREE.SphereGeometry(0.16, 8, 6), x, h + 0.1, z)); }
      }
      if (blinkGeo.length) {
        const bg = mergeGeometries(blinkGeo, false); blinkGeo.forEach((g) => g.dispose());
        this.blinkMat = new THREE.MeshBasicMaterial({ color: '#ff2d55', toneMapped: false });
        this.group.add(new THREE.Mesh(bg, this.blinkMat)); this.disp.push(bg, this.blinkMat);
      }
      // rain
      const N = low ? 700 : 1800;
      const pos = new Float32Array(N * 3), ph = new Float32Array(N);
      for (let i = 0; i < N; i++) { pos[i * 3] = (rand() * 2 - 1) * (A + 8); pos[i * 3 + 1] = rand() * 34; pos[i * 3 + 2] = (rand() * 2 - 1) * (A + 8); ph[i] = rand(); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aPh', new THREE.BufferAttribute(ph, 1));
      const m = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 } },
        vertexShader: /* glsl */ `attribute float aPh; uniform float uTime; varying float vA;
          void main(){ vec3 p = position; p.y = mod(p.y - uTime * (20.0 + aPh * 8.0), 34.0); p.x += p.y * 0.08;
            vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv; vA = 0.35 + aPh * 0.4; gl_PointSize = min(90.0 / -mv.z * 6.0, 18.0); }`,
        fragmentShader: /* glsl */ `varying float vA; void main(){ vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.05, 0.0, abs(d.x + d.y * 0.08)) * smoothstep(0.5, 0.1, abs(d.y)); if (a < 0.01) discard; gl_FragColor = vec4(vec3(0.7, 0.85, 1.0) * 1.2, a * vA); }`,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      });
      const rain = new THREE.Points(g, m); rain.frustumCulled = false; rain.renderOrder = 12;
      this.group.add(rain); this.timed.push(m); this.disp.push(g, m);
    }
    if (kind === 'triple') {
      // geodesic light dome (upper half) and two halo rings in the sky
      const R = A + 95;
      const ico = new THREE.IcosahedronGeometry(R, low ? 3 : 4);
      const pos = ico.getAttribute('position') as THREE.BufferAttribute;
      const seg: number[] = [];
      for (let i = 0; i < pos.count; i += 3) {
        for (let k = 0; k < 3; k++) {
          const a = i + k, b = i + ((k + 1) % 3);
          const ya = pos.getY(a), yb = pos.getY(b);
          if (ya < R * 0.12 || yb < R * 0.12) continue;
          seg.push(pos.getX(a), ya, pos.getZ(a), pos.getX(b), yb, pos.getZ(b));
        }
      }
      ico.dispose();
      const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
      const lm = new THREE.LineBasicMaterial({ color: new THREE.Color('#7a6aff').multiplyScalar(0.9), transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
      const dome = new THREE.LineSegments(lg, lm); dome.position.y = -R * 0.1; dome.renderOrder = -3; dome.frustumCulled = false;
      this.group.add(dome); this.disp.push(lg, lm);
      for (let k = 0; k < 2; k++) {
        const tg = new THREE.TorusGeometry(A * (0.9 + k * 0.35), 0.18, 6, 96);
        const tm = new THREE.MeshBasicMaterial({ color: new THREE.Color(k ? '#21e6ff' : '#b88cff').multiplyScalar(1.4), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
        const ring = new THREE.Mesh(tg, tm); ring.position.y = 34 + k * 9; ring.rotation.x = Math.PI / 2 + (k ? 0.08 : -0.06);
        this.group.add(ring); this.spin.push(ring); this.disp.push(tg, tm);
      }
    }
    // the Prism: hub pylon between the tracks (championship stages)
    if (sites.length > 1) {
      const big = sites.length > 2;
      const H = big ? 5.5 : 4.5;
      solid.push(T(new THREE.CylinderGeometry(big ? 2.2 : 1.4, big ? 2.8 : 1.8, 0.6, 6), 0, 0.3, 0));
      solid.push(T(new THREE.CylinderGeometry(big ? 0.8 : 0.5, big ? 1.3 : 0.9, H, 6), 0, H / 2 + 0.5, 0));
      for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + Math.PI / 6; glow.push(T(new THREE.BoxGeometry(0.08, H * 0.92, 0.08), Math.cos(a) * (big ? 1.02 : 0.68), H / 2 + 0.5, Math.sin(a) * (big ? 1.02 : 0.68))); }
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(big ? 1.5 : 1.1, 0), new THREE.MeshStandardMaterial({ color: '#f2f8ff', emissive: '#c8b0ff', emissiveIntensity: 0.9, roughness: 0.05, metalness: 0.2, flatShading: true, envMapIntensity: 2 }));
      crystal.scale.set(1, 1.5, 1); crystal.position.y = H + (big ? 2.8 : 2.2);
      this.group.add(crystal); this.beacon = crystal; this.disp.push(crystal.geometry, crystal.material as THREE.Material);
      for (let k = 0; k < 3; k++) {
        const tg = new THREE.TorusGeometry((big ? 2.6 : 1.7) + k * 0.7, 0.06, 6, 64);
        const tm = new THREE.MeshBasicMaterial({ color: new THREE.Color(['#ff3dcb', '#21e6ff', '#ffd25a'][k]).multiplyScalar(2), toneMapped: false });
        const ring = new THREE.Mesh(tg, tm); ring.position.y = H * (0.45 + k * 0.22) + 0.5; ring.rotation.x = Math.PI / 2;
        this.group.add(ring); this.spin.push(ring); this.disp.push(tg, tm);
      }
    }
    this.props = kind === 'oval' ? ovalProps(A, low) : kind === 'eight' ? eightProps(A, low) : tripleProps(A, low);
    this.group.add(...this.props.objs); this.disp.push(...this.props.disp);
    const city = skyline(A, low ? 70 : 150, kind.length * 31 + 5, pal, kind === 'eight' ? 70 : 110);
    this.group.add(city.im); this.disp.push(city.geo, city.mat, city.im);
    if (solid.length) {
      const g = mergeGeometries(solid.map((x) => (x.index ? x.toNonIndexed() : x)), false); solid.forEach((x) => x.dispose());
      const m = new THREE.MeshStandardMaterial({ color: '#171a26', roughness: 0.35, metalness: 0.8, envMapIntensity: 1 });
      this.group.add(new THREE.Mesh(g, m)); this.disp.push(g, m);
    }
    if (glow.length) {
      const g = mergeGeometries(glow.map((x) => (x.index ? x.toNonIndexed() : x)), false); glow.forEach((x) => x.dispose());
      const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(pal[0]).lerp(new THREE.Color('#ffffff'), 0.4).multiplyScalar(1.8), toneMapped: false });
      this.group.add(new THREE.Mesh(g, m)); this.disp.push(g, m);
    }
  }
  /** wall time, crowd beat 0..1 and up to four floor ripples (x, z, radius, strength) with colours */
  update(wall: number, beat = 0, rips?: THREE.Vector4[], ripC?: THREE.Color[]) {
    for (const m of this.timed) m.uniforms.uTime.value = wall;
    const u = this.floorM.uniforms;
    u.uBeat.value += (beat - u.uBeat.value) * 0.1;
    if (rips && ripC) for (let k = 0; k < 4; k++) { (u.uRip.value as THREE.Vector4[])[k].copy(rips[k]); (u.uRipC.value as THREE.Color[])[k].copy(ripC[k]); }
    this.props.tick(wall, u.uBeat.value);
    for (let i = 0; i < this.beams.length; i++) { const b = this.beams[i]; b.quaternion.copy(b.userData.q as THREE.Quaternion).multiply(SWEEP.setFromAxisAngle(AXZ, Math.sin(wall * 0.4 + i * 1.3) * 0.22)); }
    this.spin.forEach((o, k) => { o.rotation.z = wall * (0.12 + k * 0.05) * (k % 2 ? -1 : 1); });
    if (this.beacon) { this.beacon.rotation.y = wall * 0.5; this.beacon.position.y += Math.sin(wall * 1.3) * 0.002; }
    if (this.blinkMat) this.blinkMat.color.setScalar(0).setRGB(Math.sin(wall * 3) > 0.3 ? 2.2 : 0.25, 0.1, 0.2);
  }
  dispose() { this.disp.forEach((d) => d.dispose()); }
}
