/**
 * Spire of Rings stage venues inside the temple valley stadium: the plaza floor and its living details per spire.
 * - Jungle Stone Spire: mossy flagstone plaza with painted vines, jade pools ringed by broken columns, low ruins, ferns
 *   and jade glow lamps along the terrace edge, fireflies, a sun disc mosaic in the centre.
 * - Frozen Crystal Spire: polished ice floor with frost cracks, low crystal clusters on the terrace, snow, aurora.
 * Nothing taller than about a metre stands between the stands and the spires.
 * - Volcanic Sky Temple: a lava sea far below basalt islands that carry the spires, drifting clouds and rising embers.
 * Everything animates on the GPU from one time uniform; the torch flames (foundation braziers and ring torches) are a
 * single point cloud whose flare per spire follows the climbs.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SpireKind } from '@vortrix/sim';

function rngOf(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; }; }
function cv(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')!]; }

export interface Look {
  bg: string; fog: string; fogNear: number; fogFar: number;
  amb: number; ambColor: string; key: number; keyColor: string; rim: string; hemiTop: string; hemiBottom: string; env: number;
}
export const LOOKS: Record<SpireKind, Look> = {
  jungle: { bg: '#2b3f3a', fog: '#4e6a58', fogNear: 60, fogFar: 260, amb: 0.5, ambColor: '#f2e6c8', key: 2.6, keyColor: '#ffe0a8', rim: '#7fe0b0', hemiTop: '#bfe0c8', hemiBottom: '#3a3020', env: 0.55 },
  frozen: { bg: '#0d1a2e', fog: '#16283e', fogNear: 60, fogFar: 260, amb: 0.3, ambColor: '#bcd8ff', key: 1.7, keyColor: '#d8ecff', rim: '#8ff0ff', hemiTop: '#7fb8ff', hemiBottom: '#0e1a2c', env: 0.6 },
  volcanic: { bg: '#1a0d10', fog: '#3a1a14', fogNear: 50, fogFar: 240, amb: 0.38, ambColor: '#ffd0b0', key: 2.0, keyColor: '#ffc890', rim: '#ff7a3a', hemiTop: '#c89070', hemiBottom: '#ff4a10', env: 0.45 },
};

const TIME_VERT = /* glsl */ `
varying vec2 vUv; varying vec3 vW;
void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
`;
const NOISE = /* glsl */ `
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*vn(p); p*=2.03; a*=0.5; } return s; }
`;

function waterMat(deep: string, light: string) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uDeep: { value: new THREE.Color(deep) }, uLight: { value: new THREE.Color(light) } },
    vertexShader: TIME_VERT,
    fragmentShader: /* glsl */ `uniform float uTime; uniform vec3 uDeep, uLight; varying vec2 vUv; varying vec3 vW; ${NOISE}
      void main(){ vec2 p = vW.xz*0.35; float n = fbm(p + vec2(uTime*0.12, uTime*0.07)); float c = smoothstep(0.55, 0.8, fbm(p*1.7 - vec2(uTime*0.1, 0.0)));
        vec3 col = mix(uDeep, uLight, n*0.6) + c*0.25; gl_FragColor = vec4(col, 0.92); }`,
    transparent: true,
  });
}
function lavaMat() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: TIME_VERT,
    fragmentShader: /* glsl */ `uniform float uTime; varying vec2 vUv; varying vec3 vW; ${NOISE}
      void main(){ vec2 p = vW.xz*0.06; float n = fbm(p*3.0 + vec2(uTime*0.03, -uTime*0.02)); float m = fbm(p*7.0 - vec2(uTime*0.05, uTime*0.04));
        float crust = smoothstep(0.36, 0.56, n*0.7 + m*0.5);
        vec3 hot = mix(vec3(0.9,0.2,0.02), vec3(1.0,0.6,0.15), m*m);
        vec3 col = mix(hot*1.45, vec3(0.06,0.025,0.02), crust);
        gl_FragColor = vec4(col, 1.0); }`,
    toneMapped: false,
  });
}
function auroraMat() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: TIME_VERT,
    fragmentShader: /* glsl */ `uniform float uTime; varying vec2 vUv; ${NOISE}
      void main(){ float x = vUv.x*6.0; float band = fbm(vec2(x + uTime*0.05, uTime*0.04));
        float fall = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.35, vUv.y);
        float rays = 0.55 + 0.45*vn(vec2(vUv.x*60.0, uTime*0.3));
        vec3 col = mix(vec3(0.15,1.0,0.6), vec3(0.55,0.35,1.0), vUv.y + band*0.3);
        float a = fall * rays * (0.25 + band*0.75);
        gl_FragColor = vec4(col*a*1.6, a); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
  });
}
/** looping GPU particles in a box: snow (down), embers (up), fireflies (wander) */
function driftPoints(count: number, A: number, top: number, kind: 'snow' | 'ember' | 'firefly', seed: number) {
  const rand = rngOf(seed);
  const pos = new Float32Array(count * 3), ph = new Float32Array(count);
  for (let i = 0; i < count; i++) { pos[i * 3] = (rand() * 2 - 1) * A; pos[i * 3 + 1] = rand() * top; pos[i * 3 + 2] = (rand() * 2 - 1) * A; ph[i] = rand(); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aPh', new THREE.BufferAttribute(ph, 1));
  const col = kind === 'snow' ? '#f4fbff' : kind === 'ember' ? '#ff9a3a' : '#d8ff7a';
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uTop: { value: top }, uColor: { value: new THREE.Color(col) }, uSize: { value: kind === 'snow' ? 7 : kind === 'ember' ? 6 : 5 }, uDir: { value: kind === 'snow' ? -1 : kind === 'ember' ? 1 : 0 } },
    vertexShader: /* glsl */ `attribute float aPh; uniform float uTime, uTop, uSize, uDir; varying float vA;
      void main(){ vec3 p = position; float sp = uDir < 0.0 ? 1.4 : 2.0;
        if (uDir != 0.0) { p.y = mod(p.y + uDir*uTime*sp*(0.6+aPh), uTop); p.x += sin(uTime*0.7 + aPh*20.0)*0.8; p.z += cos(uTime*0.5 + aPh*13.0)*0.8; }
        else { p.x += sin(uTime*0.4 + aPh*30.0)*1.5; p.y = 0.6 + mod(p.y, 5.0) + sin(uTime*0.9 + aPh*9.0)*0.5; p.z += cos(uTime*0.35 + aPh*17.0)*1.5; }
        vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
        float tw = uDir > 0.5 ? 1.0 - p.y/uTop : uDir < -0.5 ? 1.0 : 0.5 + 0.5*sin(uTime*3.0 + aPh*40.0);
        vA = tw; gl_PointSize = min(uSize * (60.0 / -mv.z), uSize * 0.9); }`,
    fragmentShader: /* glsl */ `uniform vec3 uColor; varying float vA; void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard; float a = smoothstep(0.5, 0.0, r) * vA; gl_FragColor = vec4(uColor*1.6, a); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  });
  const p = new THREE.Points(g, m); p.frustumCulled = false; p.renderOrder = 12;
  return p;
}

function plazaTex(kind: SpireKind, size: number, A: number): THREE.CanvasTexture {
  const [c, g] = cv(size, size);
  const rand = rngOf(kind.length * 31 + 7);
  const base = kind === 'jungle' ? '#6c6a56' : kind === 'frozen' ? '#2a5070' : '#2a201e';
  g.fillStyle = base; g.fillRect(0, 0, size, size);
  const px = size / (2 * A);
  // flagstones in rings around the centre
  for (let ring = 0; ring * 2.2 < A * 1.45; ring++) {
    const r0 = ring * 2.2, r1 = r0 + 2.2;
    const n = Math.max(6, Math.round((2 * Math.PI * (r0 + 1.1)) / 2.4));
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * Math.PI * 2 + ring * 0.37, a1 = ((k + 1) / n) * Math.PI * 2 + ring * 0.37;
      g.beginPath(); g.arc(size / 2, size / 2, r1 * px - 2, a0, a1); g.arc(size / 2, size / 2, Math.max(0, r0 * px + 2), a1, a0, true); g.closePath();
      const v = rand();
      g.fillStyle = kind === 'jungle' ? `hsl(${45 + v * 30}, ${12 + v * 10}%, ${36 + v * 10}%)` : kind === 'frozen' ? `hsl(${198 + v * 14}, ${42 + v * 18}%, ${34 + v * 16}%)` : `hsl(${10 + v * 12}, ${14 + v * 8}%, ${12 + v * 8}%)`;
      g.fill();
      g.strokeStyle = kind === 'frozen' ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.45)'; g.lineWidth = 2; g.stroke();
    }
  }
  if (kind === 'jungle') {
    for (let i = 0; i < 380; i++) { g.globalAlpha = 0.12 + rand() * 0.25; g.fillStyle = rand() < 0.6 ? '#4f7f34' : '#2f5a22'; g.beginPath(); g.ellipse(rand() * size, rand() * size, 6 + rand() * 40, 4 + rand() * 18, rand() * 3, 0, Math.PI * 2); g.fill(); }
    // creeping vines painted across the flagstones, with small leaves along each stem
    g.lineCap = 'round';
    for (let i = 0; i < 70; i++) {
      let x = rand() * size, y = rand() * size, dir = rand() * Math.PI * 2;
      g.globalAlpha = 0.45 + rand() * 0.3; g.strokeStyle = rand() < 0.5 ? '#2f5a22' : '#3d6e2a'; g.lineWidth = 2 + rand() * 2.5;
      g.beginPath(); g.moveTo(x, y);
      const pts: [number, number][] = [];
      for (let k = 0; k < 14; k++) { dir += (rand() - 0.5) * 0.9; x += Math.cos(dir) * 14; y += Math.sin(dir) * 14; g.lineTo(x, y); pts.push([x, y]); }
      g.stroke();
      g.fillStyle = '#4f8f36';
      for (const [lx, ly] of pts) if (rand() < 0.6) { g.beginPath(); g.ellipse(lx + (rand() - 0.5) * 8, ly + (rand() - 0.5) * 8, 5 + rand() * 4, 2.5, rand() * 3, 0, Math.PI * 2); g.fill(); }
    }
  } else if (kind === 'frozen') {
    g.strokeStyle = '#ffffff';
    for (let i = 0; i < 140; i++) { g.globalAlpha = 0.18 + rand() * 0.25; g.lineWidth = 1 + rand() * 1.5; g.beginPath(); let x = rand() * size, y = rand() * size; g.moveTo(x, y); for (let k = 0; k < 4; k++) { x += (rand() - 0.5) * 90; y += (rand() - 0.5) * 90; g.lineTo(x, y); } g.stroke(); }
  } else {
    g.strokeStyle = '#ff6a1a';
    for (let i = 0; i < 90; i++) { g.globalAlpha = 0.35 + rand() * 0.4; g.lineWidth = 1 + rand() * 2; g.beginPath(); let x = rand() * size, y = rand() * size; g.moveTo(x, y); for (let k = 0; k < 4; k++) { x += (rand() - 0.5) * 70; y += (rand() - 0.5) * 70; g.lineTo(x, y); } g.stroke(); }
  }
  g.globalAlpha = 1;
  // central mosaic: a sun disc with the brand gold and jade
  const cx = size / 2, R = 4.2 * px;
  g.fillStyle = kind === 'frozen' ? 'rgba(255,255,255,0.35)' : 'rgba(10,8,6,0.55)'; g.beginPath(); g.arc(cx, cx, R * 1.18, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#E8B04A'; g.lineWidth = px * 0.18; g.beginPath(); g.arc(cx, cx, R, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = '#3FD0B4'; g.lineWidth = px * 0.1; g.beginPath(); g.arc(cx, cx, R * 0.72, 0, Math.PI * 2); g.stroke();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    g.fillStyle = i % 2 ? '#E8B04A' : '#3FD0B4';
    g.beginPath(); g.moveTo(cx + Math.cos(a) * R * 0.78, cx + Math.sin(a) * R * 0.78); g.lineTo(cx + Math.cos(a + 0.12) * R * 0.95, cx + Math.sin(a + 0.12) * R * 0.95); g.lineTo(cx + Math.cos(a - 0.12) * R * 0.95, cx + Math.sin(a - 0.12) * R * 0.95); g.closePath(); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/* ---------------------------------------------------------------- vertex coloured decor merge */
const TC = new THREE.Color();
function vc(geo: THREE.BufferGeometry, color: string, m: THREE.Matrix4, k = 1) {
  geo.applyMatrix4(m);
  if (geo.getAttribute('uv')) geo.deleteAttribute('uv');
  const n = geo.getAttribute('position').count, a = new Float32Array(n * 3);
  TC.set(color).multiplyScalar(k);
  for (let i = 0; i < n; i++) { a[i * 3] = TC.r; a[i * 3 + 1] = TC.g; a[i * 3 + 2] = TC.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo.index ? geo.toNonIndexed() : geo;
}
const T = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);

export interface SpireSite { x: number; z: number; r: number; scale: number }

/** one stage venue (built once per spire kind) */
export class VenueView {
  readonly group = new THREE.Group();
  readonly look: Look;
  private timed: THREE.ShaderMaterial[] = [];
  private disp: { dispose(): void }[] = [];
  /** foundations float over the lava in the volcanic final */
  readonly islands: boolean;
  constructor(readonly kind: SpireKind, readonly A: number, sites: SpireSite[], low: boolean) {
    this.look = LOOKS[kind];
    this.islands = kind === 'volcanic';
    const rand = rngOf(kind.length * 977 + Math.round(A));
    const floorR = A + 2.5;
    const decor: THREE.BufferGeometry[] = [];
    const clear = (x: number, z: number, pad: number) => sites.every((s) => Math.hypot(x - s.x, z - s.z) > s.r * s.scale + pad);
    if (kind === 'volcanic') {
      const lava = lavaMat(); this.timed.push(lava);
      const sea = new THREE.Mesh(new THREE.CircleGeometry(floorR + 40, 64), lava); sea.rotation.x = -Math.PI / 2; sea.position.y = -6; this.group.add(sea);
      this.disp.push(sea.geometry, lava);
      // basalt islands under each spire, a ring of rim rocks
      for (const s of sites) {
        const isl = new THREE.CylinderGeometry(s.r * 1.05, s.r * 0.25, 5.4, 18, 3);
        const pos = isl.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) { const y = pos.getY(i); if (y < 2.6) { pos.setX(i, pos.getX(i) * (0.85 + rand() * 0.3)); pos.setZ(i, pos.getZ(i) * (0.85 + rand() * 0.3)); pos.setY(i, y + (rand() - 0.5) * 0.6); } }
        isl.computeVertexNormals();
        decor.push(vc(isl, '#2a1c18', new THREE.Matrix4().makeScale(s.scale, s.scale, s.scale).premultiply(T(s.x, -2.72 * s.scale, s.z))));
        const glowRing = new THREE.TorusGeometry(s.r * 0.9, 0.08, 6, 48); glowRing.rotateX(Math.PI / 2);
        decor.push(vc(glowRing, '#ff6a1a', new THREE.Matrix4().makeScale(s.scale, s.scale, s.scale).premultiply(T(s.x, -1.0 * s.scale, s.z)), 2.2));
      }
      // central floating altar
      const alt = new THREE.CylinderGeometry(3.6, 1.2, 3.2, 10, 2); decor.push(vc(alt, '#30221e', T(0, -1.6, 0)));
      const altTop = new THREE.CylinderGeometry(3.8, 3.8, 0.2, 32); decor.push(vc(altTop, '#3a2c28', T(0, 0.02, 0)));
      // clouds: soft discs drifting low around the islands
      const cloudTex = (() => { const [c, g] = cv(128, 128); const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64); gr.addColorStop(0, 'rgba(255,230,210,0.85)'); gr.addColorStop(0.5, 'rgba(220,170,150,0.35)'); gr.addColorStop(1, 'rgba(200,140,120,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
      const cm = new THREE.MeshBasicMaterial({ map: cloudTex, transparent: true, depthWrite: false, opacity: 0.55, fog: true });
      this.disp.push(cloudTex, cm);
      this.textures.push(cloudTex);
      const cg = new THREE.PlaneGeometry(1, 1); cg.rotateX(-Math.PI / 2); this.disp.push(cg);
      const clouds = new THREE.InstancedMesh(cg, cm, low ? 18 : 40); clouds.renderOrder = 7;
      const m = new THREE.Matrix4();
      for (let i = 0; i < clouds.count; i++) { const a = rand() * Math.PI * 2, r = A * (0.5 + rand() * 0.9), s = 9 + rand() * 14; m.makeScale(s, 1, s * 0.6).premultiply(new THREE.Matrix4().makeRotationY(rand() * 3)).premultiply(T(Math.cos(a) * r, -3.2 - rand() * 2, Math.sin(a) * r)); clouds.setMatrixAt(i, m); }
      this.group.add(clouds); this.cloud = clouds;
      const emb = driftPoints(low ? 260 : 700, A, 26, 'ember', 3); emb.position.y = -6; this.group.add(emb); this.timed.push(emb.material as THREE.ShaderMaterial); this.disp.push(emb.geometry, emb.material as THREE.Material);
    } else {
      const tex = plazaTex(kind, low ? 1024 : 2048, floorR);
      const fm = new THREE.MeshStandardMaterial({ map: tex, roughness: kind === 'frozen' ? 0.12 : 0.9, metalness: kind === 'frozen' ? 0.25 : 0.02, envMapIntensity: kind === 'frozen' ? 1.3 : 0.4 });
      const floor = new THREE.Mesh(new THREE.CircleGeometry(floorR, 96), fm); floor.rotation.x = -Math.PI / 2; floor.position.y = -0.01; this.group.add(floor);
      this.disp.push(tex, fm, floor.geometry);
      this.textures.push(tex);
      // outer terrace step
      const step = new THREE.RingGeometry(floorR - 0.02, floorR + 1.6, 96, 1); step.rotateX(-Math.PI / 2);
      decor.push(vc(step, kind === 'jungle' ? '#5a5642' : '#7aa6c4', T(0, 0.35, 0)));
      const stepWall = new THREE.CylinderGeometry(floorR, floorR, 0.36, 96, 1, true); decor.push(vc(stepWall, kind === 'jungle' ? '#4a4636' : '#6a94b0', T(0, 0.17, 0)));
    }
    if (kind === 'jungle') {
      // nothing tall may stand between the stands and the spires: jade pools sunk in the plaza, low broken ruins, moss
      // mounds, ferns and jade glow lamps along the terrace edge; the vines are painted on the flagstones
      const wm = waterMat('#0e3a34', '#3fd0b4'); this.timed.push(wm);
      this.disp.push(wm);
      const stub = (x: number, z: number, h: number, r: number) => {
        decor.push(vc(new THREE.CylinderGeometry(r * 0.9, r, h, 9), '#7a7460', T(x, h / 2, z), 0.9 + rand() * 0.2));
        decor.push(vc(new THREE.CylinderGeometry(r * 1.02, r * 1.02, 0.08, 9), '#4d7a36', T(x, h + 0.02, z)));
      };
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        const r = A - 1.6, x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (!clear(x, z, 3)) continue;
        const pool = new THREE.Mesh(new THREE.CircleGeometry(2.6, 40), wm); pool.rotation.x = -Math.PI / 2; pool.position.set(x, 0.05, z); this.group.add(pool); this.disp.push(pool.geometry);
        const rim = new THREE.TorusGeometry(2.7, 0.2, 6, 40); rim.rotateX(Math.PI / 2); decor.push(vc(rim, '#7a765e', T(x, 0.1, z)));
        // a ring of knee high broken columns around the pool
        for (let k = 0; k < 5; k++) { const b = a + (k / 5) * Math.PI * 2; stub(x + Math.cos(b) * 3.3, z + Math.sin(b) * 3.3, 0.35 + rand() * 0.55, 0.26); }
      }
      // terrace edge: ruins, fallen blocks, moss mounds and glow lamps, all below one metre
      const fern = new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
      const n = low ? 26 : 54;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rand() * 0.08, r = A + 2.6 + rand() * 1.1, x = Math.cos(a) * r, z = Math.sin(a) * r;
        const kind2 = i % 4;
        if (kind2 === 0) stub(x, z, 0.4 + rand() * 0.6, 0.3 + rand() * 0.12);
        else if (kind2 === 1) decor.push(vc(new THREE.BoxGeometry(0.9 + rand() * 0.6, 0.35, 0.5 + rand() * 0.3), '#6e6a54', new THREE.Matrix4().makeRotationY(rand() * 3).premultiply(T(x, 0.35 + 0.17, z))));
        else if (kind2 === 2) { const s = 0.5 + rand() * 0.5; for (let m = 0; m < 3; m++) decor.push(vc(fern.clone(), m % 2 ? '#3d8a32' : '#2f6a2a', new THREE.Matrix4().makeScale(s * (1 - m * 0.2), s * 0.42, s * (1 - m * 0.2)).premultiply(T(x + (rand() - 0.5) * 0.9, 0.35, z + (rand() - 0.5) * 0.9)), 0.8 + rand() * 0.3)); }
        else {
          decor.push(vc(new THREE.CylinderGeometry(0.07, 0.09, 0.8, 6), '#3a3428', T(x, 0.35 + 0.4, z)));
          decor.push(vc(new THREE.SphereGeometry(0.17, 10, 8), '#5fffe0', T(x, 0.35 + 0.9, z), 2.4));
        }
      }
      fern.dispose();
      const ff = driftPoints(low ? 90 : 220, A, 6, 'firefly', 5); this.group.add(ff); this.timed.push(ff.material as THREE.ShaderMaterial); this.disp.push(ff.geometry, ff.material as THREE.Material);
    } else if (kind === 'frozen') {
      // low crystal clusters on the outer terrace step, never between the stands and the spires
      for (let i = 0; i < (low ? 16 : 34); i++) {
        const a = rand() * Math.PI * 2, r = floorR + 0.2 + rand() * 1.2, x = Math.cos(a) * r, z = Math.sin(a) * r;
        for (let k = 0; k < 4; k++) {
          const h = 0.4 + rand() * 0.8;
          const c = new THREE.ConeGeometry(0.16 + rand() * 0.18, h, 6);
          decor.push(vc(c, k % 2 ? '#bfefff' : '#8fd8ff', new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((rand() - 0.5) * 0.7, rand() * 3, (rand() - 0.5) * 0.7)).premultiply(T(x + (rand() - 0.5) * 0.9, 0.35 + h * 0.42, z + (rand() - 0.5) * 0.9)), 1.15));
        }
      }
      const au = auroraMat(); this.timed.push(au); this.disp.push(au);
      for (let i = 0; i < 3; i++) {
        const g = new THREE.CylinderGeometry(A * 2.6 + i * 14, A * 2.6 + i * 14, 34, 64, 1, true, i * 1.7, 2.4);
        const m = new THREE.Mesh(g, au); m.position.y = 52 + i * 8; m.renderOrder = -4; this.group.add(m); this.disp.push(g);
      }
      const sn = driftPoints(low ? 500 : 1400, A + 6, 34, 'snow', 9); this.group.add(sn); this.timed.push(sn.material as THREE.ShaderMaterial); this.disp.push(sn.geometry, sn.material as THREE.Material);
    }
    // pillars with braziers around the plaza rim (all venues)
    const pillar = kind === 'frozen' ? '#a8d4ea' : kind === 'volcanic' ? '#2a1e1a' : '#7a7460';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + Math.PI / 12;
      const r = A + (kind === 'volcanic' ? -1.5 : 0.6), x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (!clear(x, z, 1.2)) continue;
      const y0 = kind === 'volcanic' ? -0.2 : 0.35;
      // low stone torch posts: a flame at the arena edge without hiding any spire from the stands
      decor.push(vc(new THREE.CylinderGeometry(0.4, 0.55, 1.3, 10), pillar, T(x, y0 + 0.65, z)));
      decor.push(vc(new THREE.CylinderGeometry(0.62, 0.36, 0.34, 12), '#E8B04A', T(x, y0 + 1.47, z), 0.9));
      this.braziers.push(new THREE.Vector3(x, y0 + 1.8, z));
    }
    if (kind === 'volcanic') for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + Math.PI / 12, r = A - 1.5;
      decor.push(vc(new THREE.CylinderGeometry(1.0, 0.3, 3.2, 8), '#2a1c18', T(Math.cos(a) * r, -1.8, Math.sin(a) * r)));
    }
    // central obelisk (cups): carved gold and jade
    if (sites.length > 2) {
      decor.push(vc(new THREE.CylinderGeometry(2.4, 2.8, 0.5, 8), kind === 'frozen' ? '#cfeaf8' : '#5a5444', T(0, 0.25, 0)));
      // a low carved altar stone instead of a tall obelisk, so the far spires stay in clear view
      decor.push(vc(new THREE.CylinderGeometry(0.9, 1.3, 1.4, 8), kind === 'frozen' ? '#e8f8ff' : '#3a3428', T(0, 1.2, 0)));
      decor.push(vc(new THREE.CylinderGeometry(1.15, 1.15, 0.14, 16), '#E8B04A', T(0, 1.95, 0), 1.1));
      decor.push(vc(new THREE.TorusGeometry(1.5, 0.09, 6, 32), '#3FD0B4', new THREE.Matrix4().makeRotationX(Math.PI / 2).premultiply(T(0, 0.6, 0)), 1.6));
      this.braziers.push(new THREE.Vector3(0, 2.3, 0));
    }
    if (decor.length) {
      const geo = mergeGeometries(decor, false);
      decor.forEach((d) => d.dispose());
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: kind === 'frozen' ? 0.2 : 0.78, metalness: kind === 'frozen' ? 0.2 : 0.1, envMapIntensity: kind === 'frozen' ? 1.2 : 0.5 });
      const mesh = new THREE.Mesh(geo, mat);
      this.group.add(mesh);
      this.disp.push(geo, mat);
    }
  }
  readonly textures: THREE.Texture[] = [];
  /** fixed flame anchors of the venue (plaza braziers) */
  readonly braziers: THREE.Vector3[] = [];
  private cloud: THREE.InstancedMesh | null = null;
  update(wall: number) {
    for (const m of this.timed) m.uniforms.uTime.value = wall;
    if (this.cloud) this.cloud.position.x = Math.sin(wall * 0.05) * 2;
  }
  dispose() { this.disp.forEach((d) => d.dispose()); this.cloud?.dispose(); }
}

/* ---------------------------------------------------------------- flames: one point cloud for every torch of the arena */
export class Flames {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private flare: Float32Array;
  private geo: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;
  count = 0;
  constructor(readonly max: number) {
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3);
    this.flare = new Float32Array(max);
    const seed = new Float32Array(max);
    for (let i = 0; i < max; i++) seed[i] = (i * 0.618) % 1;
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aFlare', new THREE.BufferAttribute(this.flare, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 1 }, uCold: { value: 0 } },
      vertexShader: /* glsl */ `attribute float aFlare; attribute float aSeed; uniform float uTime, uScale; varying float vF; varying float vS;
        void main(){ vec4 mv = modelViewMatrix * vec4(position + vec3(0.0, 0.12 + aFlare*0.2, 0.0), 1.0); gl_Position = projectionMatrix * mv;
          float fl = 0.85 + 0.15*sin(uTime*13.0 + aSeed*40.0) + 0.1*sin(uTime*23.0 + aSeed*17.0);
          vF = aFlare; vS = aSeed; gl_PointSize = uScale * (1.0 + aFlare*1.3) * fl * 340.0 / -mv.z; }`,
      fragmentShader: /* glsl */ `uniform float uTime, uCold; varying float vF; varying float vS;
        void main(){ vec2 p = gl_PointCoord - vec2(0.5, 0.62); p.x *= 1.6; float wob = sin(uTime*9.0 + vS*30.0 + p.y*8.0)*0.05; p.x += wob;
          float r = length(vec2(p.x, p.y < 0.0 ? p.y*0.55 : p.y*1.4)); float a = smoothstep(0.42, 0.0, r);
          vec3 hot = mix(vec3(1.0,0.45,0.08), vec3(1.0,0.92,0.6), smoothstep(0.25, 0.0, r));
          vec3 cold = mix(vec3(0.2,0.7,1.0), vec3(0.85,1.0,1.0), smoothstep(0.25, 0.0, r));
          gl_FragColor = vec4(mix(hot, cold, uCold) * (1.8 + vF*1.6), a); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false; this.points.renderOrder = 14;
  }
  set(i: number, x: number, y: number, z: number, flare: number) {
    if (i >= this.max) return;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z; this.flare[i] = flare;
  }
  commit(count: number, wall: number, cold: boolean, scale = 1) {
    this.count = Math.min(count, this.max);
    this.geo.setDrawRange(0, this.count);
    (this.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.getAttribute('aFlare') as THREE.BufferAttribute).needsUpdate = true;
    this.mat.uniforms.uTime.value = wall;
    this.mat.uniforms.uCold.value = cold ? 1 : 0;
    this.mat.uniforms.uScale.value = scale;
  }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
