/**
 * Tank Riot effect rigs (battlefield coordinates, all pooled, no allocations per shot):
 *  - Booms: noisy fireball (displaced icosphere, temperature ramp), flash billboard, ground shock ring and a camera
 *    facing shock front;
 *  - Debris: instanced rock / metal chunks with simple CPU ballistics that bounce on the ground;
 *  - Tracers: per projectile slot a tapered additive ribbon trailing the shell, coloured per weapon;
 *  - ProjMeshes: shell, heavy shell, rocket with flame, cluster canister, mine puck;
 *  - Weather: looping dust motes, snowfall or rising embers drifting with the wind (one Points draw).
 */
import * as THREE from 'three';
import { glowTex } from '../../three/materials';

/* ---------------------------------------------------------------- explosions */
const NOISE3 = /* glsl */`
  float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float n3(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }`;
const FIRE_VS = /* glsl */`
  uniform float uT; uniform float uSeed;
  varying vec3 vP; varying vec3 vNrm; varying vec3 vV;
  ${NOISE3}
  void main() {
    vec3 p = position;
    float n = n3(p * 1.8 + vec3(uSeed, uT * 1.2, uSeed * 0.7)) * 0.7 + n3(p * 4.2 - vec3(0.0, uT * 2.5, uSeed)) * 0.3;
    p *= 0.62 + n * 0.8;
    p.y += max(0.0, p.y) * uT * 0.6;
    vP = position + vec3(uSeed);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vNrm = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`;
/** per pixel billows: temperature ramp from a white core through flame to soot, dissolving into smoke over its life */
const FIRE_FS = /* glsl */`
  uniform float uT; uniform float uA; uniform vec3 uTint;
  varying vec3 vP; varying vec3 vNrm; varying vec3 vV;
  ${NOISE3}
  void main() {
    vec3 q = vP * 2.6 + vec3(0.0, -uT * 2.2, 0.0);
    float n = n3(q) * 0.55 + n3(q * 2.3 + 7.1) * 0.3 + n3(q * 5.1 - 3.3) * 0.15;
    float fr = clamp(dot(vNrm, vV), 0.0, 1.0);
    float heat = clamp(1.0 - uT * 1.55 + fr * 0.45 + (n - 0.5) * 1.6, 0.0, 1.4);
    vec3 col = mix(vec3(0.06, 0.045, 0.04), uTint * 1.1, smoothstep(0.15, 0.5, heat));
    col = mix(col, uTint * vec3(1.8, 1.3, 0.8) + vec3(0.25, 0.12, 0.0), smoothstep(0.5, 0.9, heat));
    col = mix(col, vec3(2.5, 2.0, 1.25), smoothstep(1.1, 1.38, heat));
    float edge = smoothstep(0.05, 0.5, fr + (n - 0.5) * 0.9);
    float dissolve = smoothstep(uT * 0.95 - 0.12, uT * 0.95 + 0.12, n + fr * 0.25);
    float a = uA * edge * dissolve;
    if (a < 0.01) discard;
    gl_FragColor = vec4(col, a);
  }`;
const RING_FS = /* glsl */`
  uniform float uA; uniform vec3 uColor; varying vec2 vUv;
  void main() { float r = length(vUv - 0.5) * 2.0; float k = smoothstep(0.62, 0.92, r) * (1.0 - smoothstep(0.92, 1.0, r)); gl_FragColor = vec4(uColor * k * uA, k * uA); }`;
const RING_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';

interface Boom { t: number; life: number; r: number; fire: THREE.Mesh; flash: THREE.Sprite; ring: THREE.Mesh; front: THREE.Sprite; fm: THREE.ShaderMaterial; rm: THREE.ShaderMaterial; flm: THREE.SpriteMaterial; frm: THREE.SpriteMaterial }

export class Booms {
  root = new THREE.Group();
  private pool: Boom[] = [];
  private idx = 0;
  private fireGeo: THREE.BufferGeometry;
  private ringGeo = new THREE.PlaneGeometry(2, 2);
  private ringTex: THREE.CanvasTexture;
  constructor(n: number, low: boolean) {
    this.fireGeo = new THREE.IcosahedronGeometry(1, low ? 2 : 3);
    // shock front texture: thin bright ring
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(64, 64, 30, 64, 64, 63);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.75, 'rgba(255,255,255,0.08)'); gr.addColorStop(0.9, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    this.ringTex = new THREE.CanvasTexture(c);
    for (let i = 0; i < n; i++) {
      const fm = new THREE.ShaderMaterial({ vertexShader: FIRE_VS, fragmentShader: FIRE_FS, transparent: true, depthWrite: false, toneMapped: false,
        uniforms: { uT: { value: 0 }, uA: { value: 0 }, uSeed: { value: i * 3.7 }, uTint: { value: new THREE.Color('#ff8a2a') } } });
      const fire = new THREE.Mesh(this.fireGeo, fm); fire.renderOrder = 7; fire.frustumCulled = false; // particles and smoke draw over the ball
      const flm = new THREE.SpriteMaterial({ map: glowTex(), color: new THREE.Color('#ffd9a0').multiplyScalar(3), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const flash = new THREE.Sprite(flm); flash.renderOrder = 12;
      const rm = new THREE.ShaderMaterial({ vertexShader: RING_VS, fragmentShader: RING_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide,
        uniforms: { uA: { value: 0 }, uColor: { value: new THREE.Color('#ffd9a0').multiplyScalar(1.6) } } });
      const ring = new THREE.Mesh(this.ringGeo, rm); ring.rotation.x = -Math.PI / 2; ring.renderOrder = 8;
      const frm = new THREE.SpriteMaterial({ map: this.ringTex, color: new THREE.Color('#fff0d8').multiplyScalar(1.4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const front = new THREE.Sprite(frm); front.renderOrder = 12;
      for (const o of [fire, flash, ring, front]) { o.visible = false; this.root.add(o); }
      this.pool.push({ t: 99, life: 1, r: 1, fire, flash, ring, front, fm, rm, flm, frm });
    }
  }
  /** prewarm: keep one of each visible (off screen) so the programs compile with the scene */
  warm(on: boolean) { const b = this.pool[0]; for (const o of [b.fire, b.flash, b.ring, b.front]) { o.visible = on; if (on) o.position.set(0, -400, 0); } }
  trigger(x: number, y: number, ground: number, r: number, tint: string) {
    const b = this.pool[this.idx];
    this.idx = (this.idx + 1) % this.pool.length;
    b.t = 0; b.r = r; b.life = 0.9 + r * 0.08;
    b.fire.position.set(x, y + r * 0.15, 0.4);
    b.flash.position.set(x, y + 0.4, 1.2);
    b.front.position.set(x, y + 0.3, 1.0);
    b.ring.position.set(x, ground + 0.15, 0);
    (b.fm.uniforms.uTint.value as THREE.Color).set(tint);
    b.flm.color.set(tint).lerp(new THREE.Color('#ffffff'), 0.45).multiplyScalar(2.2);
    for (const o of [b.fire, b.flash, b.ring, b.front]) o.visible = true;
  }
  update(dt: number) {
    for (const b of this.pool) {
      if (b.t > 50) continue;
      b.t += dt;
      const u = b.t / b.life;
      if (u >= 1) { b.t = 99; for (const o of [b.fire, b.flash, b.ring, b.front]) o.visible = false; continue; }
      const r = b.r;
      const grow = 1 - Math.pow(1 - Math.min(1, u * 2.4), 3);
      b.fire.scale.setScalar(r * (0.35 + 0.75 * grow));
      b.fm.uniforms.uT.value = u;
      b.fm.uniforms.uA.value = u < 0.7 ? 1 : 1 - (u - 0.7) / 0.3;
      const fu = Math.min(1, b.t / 0.22);
      b.flash.scale.setScalar(r * (1.6 + 4 * fu));
      b.flm.opacity = (1 - fu) * (1 - fu);
      b.flash.visible = fu < 1;
      const ru = Math.min(1, b.t / 0.55);
      b.ring.scale.setScalar(r * (0.6 + 4.2 * (1 - Math.pow(1 - ru, 2))));
      b.rm.uniforms.uA.value = (1 - ru) * 0.9;
      b.ring.visible = ru < 1;
      const su = Math.min(1, b.t / 0.32);
      b.front.scale.setScalar(r * (1 + 7 * su));
      b.frm.opacity = (1 - su) * (1 - su) * 0.55;
      b.front.visible = su < 1;
    }
  }
  dispose() {
    this.fireGeo.dispose(); this.ringGeo.dispose(); this.ringTex.dispose();
    for (const b of this.pool) { b.fm.dispose(); b.rm.dispose(); b.flm.dispose(); b.frm.dispose(); }
  }
}

/* ---------------------------------------------------------------- debris chunks */
export class Debris {
  mesh: THREE.InstancedMesh;
  private geo = new THREE.DodecahedronGeometry(0.22, 0);
  private mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, metalness: 0.15, flatShading: true });
  private st: { x: number; y: number; z: number; vx: number; vy: number; vz: number; rx: number; ry: number; wx: number; wy: number; s: number; life: number }[] = [];
  private idx = 0;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler(); private p = new THREE.Vector3(); private sc = new THREE.Vector3();
  private any = false;
  constructor(private n: number, shadows: boolean) {
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, n);
    this.mesh.castShadow = shadows; this.mesh.frustumCulled = false;
    const col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      this.st.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, wx: 0, wy: 0, s: 1, life: 0 });
      this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      this.mesh.setColorAt(i, col.setRGB(1, 1, 1));
    }
  }
  burst(x: number, y: number, count: number, power: number, colA: THREE.Color, colB: THREE.Color) {
    const col = new THREE.Color();
    for (let k = 0; k < count; k++) {
      const i = this.idx; this.idx = (this.idx + 1) % this.n;
      const a = Math.random() * Math.PI, sp = power * (0.5 + Math.random() * 0.8);
      const s = this.st[i];
      s.x = x + (Math.random() - 0.5) * 0.8; s.y = y + 0.3; s.z = (Math.random() - 0.5) * 2;
      s.vx = Math.cos(a) * sp; s.vy = Math.sin(a) * sp * 1.3 + 2; s.vz = (Math.random() - 0.5) * sp * 0.8;
      s.rx = Math.random() * 6; s.ry = Math.random() * 6; s.wx = (Math.random() - 0.5) * 14; s.wy = (Math.random() - 0.5) * 14;
      s.s = 0.5 + Math.random() * 1.6; s.life = 2.2 + Math.random() * 1.2;
      this.mesh.setColorAt(i, col.copy(colA).lerp(colB, Math.random()).multiplyScalar(0.6 + Math.random() * 0.5));
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.any = true;
  }
  update(dt: number, ground: (x: number) => number) {
    if (!this.any) return;
    let alive = false;
    for (let i = 0; i < this.n; i++) {
      const s = this.st[i];
      if (s.life <= 0) continue;
      s.life -= dt;
      s.vy -= 24 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      s.rx += s.wx * dt; s.ry += s.wy * dt;
      const gy = Math.abs(s.z) < 7 && s.x > 0 && s.x < 128 ? ground(s.x) : -8;
      if (s.y < gy + 0.1 * s.s) { s.y = gy + 0.1 * s.s; s.vy = Math.abs(s.vy) > 3 ? -s.vy * 0.3 : 0; s.vx *= 0.55; s.vz *= 0.55; s.wx *= 0.5; s.wy *= 0.5; }
      const sc = s.s * Math.min(1, s.life * 2);
      this.e.set(s.rx, s.ry, 0); this.q.setFromEuler(this.e);
      this.mesh.setMatrixAt(i, this.m.compose(this.p.set(s.x, s.y, s.z), this.q, this.sc.set(sc, sc, sc)));
      if (s.life <= 0) this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      alive = true;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.any = alive;
  }
  dispose() { this.geo.dispose(); this.mat.dispose(); this.mesh.dispose(); }
}

/* ---------------------------------------------------------------- tracer ribbons */
const TRAIL_N = 26;
export class Tracer {
  mesh: THREE.Mesh;
  private geo = new THREE.BufferGeometry();
  private mat: THREE.ShaderMaterial;
  private hx = new Float32Array(TRAIL_N); private hy = new Float32Array(TRAIL_N);
  private count = 0;
  private fade = 0;
  constructor() {
    const pos = new Float32Array(TRAIL_N * 2 * 3), k = new Float32Array(TRAIL_N * 2);
    const idx: number[] = [];
    for (let i = 0; i < TRAIL_N; i++) { k[i * 2] = i / (TRAIL_N - 1); k[i * 2 + 1] = i / (TRAIL_N - 1); }
    for (let i = 0; i < TRAIL_N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aK', new THREE.BufferAttribute(k, 1));
    this.geo.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color('#ffd27a') }, uA: { value: 0 } },
      vertexShader: 'attribute float aK; varying float vK; void main(){ vK = aK; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 uColor; uniform float uA; varying float vK; void main(){ float a = pow(max(1.0 - vK, 0.0), 1.6) * uA; gl_FragColor = vec4(uColor * a * 2.2, a); }',
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 9; this.mesh.visible = false;
  }
  reset() { this.count = 0; }
  push(x: number, y: number, color: string, width: number) {
    if (this.count && Math.hypot(x - this.hx[0], y - this.hy[0]) < 0.05) return;
    this.hx.copyWithin(1, 0); this.hy.copyWithin(1, 0);
    this.hx[0] = x; this.hy[0] = y;
    this.count = Math.min(TRAIL_N, this.count + 1);
    this.mat.uniforms.uColor.value.set(color);
    this.fade = 1;
    this.write(width);
  }
  private write(width: number) {
    const pos = this.geo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < TRAIL_N; i++) {
      const j = Math.min(i, this.count - 1);
      const j2 = Math.min(j + 1, this.count - 1), j0 = Math.max(0, j - 1);
      let dx = this.hx[j0] - this.hx[j2], dy = this.hy[j0] - this.hy[j2];
      const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      const w = width * (1 - i / TRAIL_N);
      pos.setXYZ(i * 2, this.hx[j] - dy * w, this.hy[j] + dx * w, 0.25);
      pos.setXYZ(i * 2 + 1, this.hx[j] + dy * w, this.hy[j] - dx * w, 0.25);
    }
    pos.needsUpdate = true;
  }
  update(dt: number, live: boolean) {
    if (!live) this.fade = Math.max(0, this.fade - dt * 3);
    this.mat.uniforms.uA.value = this.fade;
    this.mesh.visible = this.fade > 0.01 && this.count > 1;
    if (!this.mesh.visible) this.count = live ? this.count : 0;
  }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}

/* ---------------------------------------------------------------- projectile meshes */
export class ProjMesh {
  root = new THREE.Group();
  private parts: Record<string, THREE.Object3D> = {};
  private flame: THREE.Mesh;
  constructor(kit: { geos: THREE.BufferGeometry[]; mats: THREE.Material[] }, color: (w: string) => THREE.Material) {
    const add = <T extends THREE.BufferGeometry>(g: T) => { kit.geos.push(g); return g; };
    const metal = new THREE.MeshStandardMaterial({ color: '#3a3e46', roughness: 0.35, metalness: 0.8, emissive: new THREE.Color('#ff7a2a'), emissiveIntensity: 0.25 });
    kit.mats.push(metal);
    const shellG = add(new THREE.CapsuleGeometry(0.16, 0.42, 4, 10)); shellG.rotateZ(-Math.PI / 2);
    const s = new THREE.Mesh(shellG, color('shell'));
    const heavy = new THREE.Group();
    const hb = new THREE.Mesh(shellG, metal); hb.scale.set(1.5, 1.5, 1.5);
    const hg = new THREE.Mesh(shellG, color('heavy')); hg.scale.set(0.9, 1.15, 1.15); hg.position.x = -0.18;
    heavy.add(hb, hg);
    const rocket = new THREE.Group();
    const rb = add(new THREE.CylinderGeometry(0.13, 0.13, 1.0, 10)); rb.rotateZ(-Math.PI / 2);
    const nose = add(new THREE.ConeGeometry(0.13, 0.35, 10)); nose.rotateZ(-Math.PI / 2); nose.translate(0.67, 0, 0);
    const fin = add(new THREE.BoxGeometry(0.28, 0.36, 0.03)); fin.translate(-0.42, 0, 0);
    rocket.add(new THREE.Mesh(rb, metal), new THREE.Mesh(nose, color('rocket')));
    const f1 = new THREE.Mesh(fin, metal); const f2 = new THREE.Mesh(fin, metal); f2.rotation.x = Math.PI / 2;
    rocket.add(f1, f2);
    const flameG = add(new THREE.ConeGeometry(0.16, 1.1, 10, 1, true)); flameG.rotateZ(Math.PI / 2); flameG.translate(-1.05, 0, 0);
    this.flame = new THREE.Mesh(flameG, color('flame'));
    rocket.add(this.flame);
    const cluster = new THREE.Group();
    const cb = add(new THREE.CylinderGeometry(0.22, 0.22, 0.6, 10)); cb.rotateZ(-Math.PI / 2);
    cluster.add(new THREE.Mesh(cb, metal));
    const band = add(new THREE.CylinderGeometry(0.235, 0.235, 0.12, 10)); band.rotateZ(-Math.PI / 2);
    cluster.add(new THREE.Mesh(band, color('cluster')));
    const mine = new THREE.Group();
    const mb = add(new THREE.CylinderGeometry(0.4, 0.45, 0.16, 12)); mb.rotateX(Math.PI / 2);
    mine.add(new THREE.Mesh(mb, metal));
    const led = add(new THREE.SphereGeometry(0.1, 8, 6)); const lm = new THREE.Mesh(led, color('mine')); lm.position.z = 0.1; mine.add(lm);
    this.parts = { shell: s, heavy, rocket, cluster, mine };
    for (const o of Object.values(this.parts)) { o.visible = false; this.root.add(o); }
    this.root.visible = false;
  }
  show(w: string | null, x: number, y: number, angle: number, t: number) {
    if (!w) { this.root.visible = false; return; }
    this.root.visible = true;
    this.root.position.set(x, y, 0.3);
    this.root.rotation.z = w === 'mine' ? t * 9 : angle;
    for (const [k, o] of Object.entries(this.parts)) o.visible = k === w || (w === 'laser' && k === 'shell') || (w === 'shield' && k === 'shell');
    if (w === 'rocket') this.flame.scale.set(0.8 + Math.random() * 0.5, 1, 1);
  }
}

/* ---------------------------------------------------------------- weather */
export function weatherPoints(kind: 0 | 1 | 2, n: number) {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(n * 3), seed = new Float32Array(n);
  for (let i = 0; i < n; i++) { pos[i * 3] = Math.random(); pos[i * 3 + 1] = Math.random(); pos[i * 3 + 2] = Math.random(); seed[i] = Math.random(); }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
  const col = kind === 1 ? new THREE.Color('#f4f8ff') : kind === 2 ? new THREE.Color('#ff7a2a').multiplyScalar(2.5) : new THREE.Color('#ffd9a8');
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: kind !== 2, blending: kind === 2 ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { uTime: { value: 0 }, uWind: { value: 0 }, uMap: { value: glowTex() }, uColor: { value: col }, uPx: { value: 600 },
      uBox: { value: new THREE.Vector3(200, 80, 120) }, uOrg: { value: new THREE.Vector3(-100, -10, -60) },
      uFall: { value: kind === 1 ? -3.2 : kind === 2 ? 2.2 : 0.15 }, uSize: { value: kind === 1 ? 0.22 : kind === 2 ? 0.16 : 0.12 }, uA: { value: kind === 1 ? 0.85 : kind === 2 ? 0.9 : 0.4 } },
    vertexShader: /* glsl */`
      attribute float aSeed; uniform float uTime, uWind, uPx, uFall, uSize; uniform vec3 uBox, uOrg; varying float vA; varying float vS;
      void main() {
        vec3 p = position;
        float t = uTime * (0.6 + 0.8 * aSeed);
        vec3 q = vec3(p.x * uBox.x + t * uWind * 2.2 + sin(t * 0.7 + aSeed * 30.0) * 1.5, p.y * uBox.y + t * uFall * (0.7 + aSeed * 0.6), p.z * uBox.z + cos(t * 0.5 + aSeed * 17.0) * 1.2);
        q = mod(q, uBox) + uOrg;
        vec4 mv = modelViewMatrix * vec4(q, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(uPx * uSize * (0.6 + aSeed * 0.8) / max(1.0, -mv.z), 0.0, 14.0);
        vA = smoothstep(0.0, 0.1, p.y) * smoothstep(1.0, 0.9, p.y) * (0.6 + 0.4 * sin(uTime * 3.0 + aSeed * 40.0));
        vS = aSeed;
      }`,
    fragmentShader: 'uniform sampler2D uMap; uniform vec3 uColor; uniform float uA; varying float vA; varying float vS; void main(){ float a = texture2D(uMap, gl_PointCoord).a * uA * vA; if (a < 0.01) discard; gl_FragColor = vec4(uColor * (0.8 + 0.4 * vS), a); }',
  });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  p.renderOrder = 7;
  return p;
}
