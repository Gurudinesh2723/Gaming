/**
 * Knockdown Dash theme dressing around the floating course: aurora + ice cliffs + snow (Glacier Fortress), canopy +
 * temple ruins + mist + god rays + pollen (Jungle Temple), station spine + solar wings (Orbital Station).
 * All generated (no assets), instanced, a handful of draw calls; shaders animate on the GPU from one time uniform.
 */
import * as THREE from 'three';
import type { Theme } from './courseView';

const rng = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

export class Backdrop {
  readonly group = new THREE.Group();
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private timed: THREE.ShaderMaterial[] = [];
  private motes: THREE.ShaderMaterial | null = null;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private v = new THREE.Vector3(); private s = new THREE.Vector3(); private e = new THREE.Euler();

  /** voidY: height of the void floor; span: course length along X */
  constructor(readonly theme: Theme, voidY: number, span: number, low: boolean) {
    const k = theme.voidKind;
    if (k === 3) this.glacier(voidY, span, low);
    else if (k === 4) this.jungle(voidY, span, low);
    else if (k === 5) this.orbital(span);
  }

  private add<T extends THREE.Object3D>(o: T, geo: THREE.BufferGeometry, mat: THREE.Material) { this.geos.push(geo); this.mats.push(mat); this.group.add(o); return o; }

  /** scatter instances over the void, outside the course corridor (|Z| > minZ) */
  private scatter(geo: THREE.BufferGeometry, mat: THREE.Material, n: number, seed: number, span: number, minZ: number, maxZ: number, place: (r: () => number, i: number) => { y: number; sx: number; sy: number; sz: number; ry?: number; color?: THREE.Color }) {
    const im = new THREE.InstancedMesh(geo, mat, n);
    const r = rng(seed);
    for (let i = 0; i < n; i++) {
      const x = (r() - 0.5) * (span + 60);
      const z = (r() < 0.5 ? -1 : 1) * (minZ + r() * (maxZ - minZ));
      const p = place(r, i);
      this.m.compose(this.v.set(x, p.y, z), this.q.setFromEuler(this.e.set(0, p.ry ?? r() * Math.PI * 2, 0)), this.s.set(p.sx, p.sy, p.sz));
      im.setMatrixAt(i, this.m);
      if (p.color) im.setColorAt(i, p.color);
    }
    im.computeBoundingSphere();
    return this.add(im, geo, mat);
  }

  private glacier(voidY: number, span: number, low: boolean) {
    // ice cliffs: faceted boulders and spires rising from the crevasse field
    const rock = new THREE.IcosahedronGeometry(1, 0);
    const iceMat = new THREE.MeshStandardMaterial({ color: '#93bfe2', roughness: 0.18, metalness: 0.35, emissive: '#123c66', emissiveIntensity: 0.14, flatShading: true, envMapIntensity: 1.2 });
    this.scatter(rock, iceMat, low ? 26 : 48, 11, span, 13, 36, (r) => { const s = 2.2 + r() * 4; return { y: voidY + s * 0.3, sx: s * (0.8 + r() * 0.8), sy: s * (0.7 + r() * 1.1), sz: s * (0.8 + r() * 0.6) }; });
    const spire = new THREE.ConeGeometry(1, 1, 5); spire.translate(0, 0.5, 0);
    this.scatter(spire, iceMat, low ? 18 : 36, 23, span, 12, 34, (r) => { const h = 5 + r() * 6; return { y: voidY, sx: 0.8 + r() * 1.2, sy: h, sz: 0.8 + r() * 1.2 }; });
    // aurora curtains high in the sky
    for (const [a0, len, y, seed] of [[-0.6, 2.4, 150, 0], [2.2, 1.9, 175, 7]] as const) {
      const g = new THREE.CylinderGeometry(420, 420, 150, 72, 1, true, a0, len);
      const m = auroraMaterial(seed);
      const mesh = new THREE.Mesh(g, m); mesh.position.y = y; mesh.renderOrder = -6; mesh.frustumCulled = false;
      this.add(mesh, g, m); this.timed.push(m);
    }
    this.addMotes(low ? 500 : 1400, '#ffffff', 0.09, 2.2, 1.4, 0.9);
  }

  private jungle(voidY: number, span: number, low: boolean) {
    // canopy crowns over the whole void
    const crown = new THREE.IcosahedronGeometry(1, 1);
    const leaf = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0, flatShading: true, envMapIntensity: 0.3 });
    const greens = ['#3f7a2c', '#4f8a32', '#5f9a3a', '#356a26', '#6aa042', '#7a9a3a'].map((c) => new THREE.Color(c));
    this.scatter(crown, leaf, low ? 140 : 320, 5, span, 7.5, 40, (r, i) => { const s = 2.4 + r() * 3; return { y: voidY + 4 + r() * 4, sx: s, sy: s * (0.55 + r() * 0.3), sz: s, color: greens[i % greens.length].clone().multiplyScalar(0.8 + r() * 0.4) }; });
    // mossy temple ruins: broken pillars and stepped blocks poking out of the trees
    const pillar = new THREE.CylinderGeometry(0.85, 1, 1, 8); pillar.translate(0, 0.5, 0);
    const stone = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, metalness: 0, flatShading: true, envMapIntensity: 0.3 });
    const stones = ['#8a8468', '#7a7a5a', '#6e7a52', '#948a6a'].map((c) => new THREE.Color(c));
    this.scatter(pillar, stone, low ? 14 : 26, 9, span, 9, 30, (r, i) => ({ y: voidY, sx: 1 + r() * 0.5, sy: 8 + r() * 6.5, sz: 1 + r() * 0.5, color: stones[i % 4] }));
    const block = new THREE.BoxGeometry(1, 1, 1); block.translate(0, 0.5, 0);
    this.scatter(block, stone, low ? 10 : 22, 17, span, 12, 34, (r, i) => { const s = 4 + r() * 6; return { y: voidY, sx: s, sy: 6 + r() * 5, sz: s * (0.6 + r() * 0.5), color: stones[(i + 1) % 4] }; });
    // mist layer above the canopy
    const mg = new THREE.PlaneGeometry(520, 520, 1, 1); mg.rotateX(-Math.PI / 2);
    const mm = mistMaterial('#d8e2bc');
    const mist = new THREE.Mesh(mg, mm); mist.position.y = voidY + 7.5; mist.renderOrder = 2;
    this.add(mist, mg, mm); this.timed.push(mm);
    // warm god rays slanting through the canopy gaps
    const rg = new THREE.PlaneGeometry(1, 1); rg.translate(0, -0.5, 0);
    const rm = rayMaterial('#ffd88a');
    const r = rng(31);
    for (let i = 0; i < (low ? 4 : 8); i++) {
      for (const turn of [0, Math.PI / 2]) {
        const ray = new THREE.Mesh(rg, rm);
        ray.position.set((r() - 0.5) * span, 34, (r() < 0.5 ? -1 : 1) * (4 + r() * 18));
        ray.rotation.set(0, turn + 0.6, -0.42);
        ray.scale.set(3 + r() * 5, 62, 1);
        ray.renderOrder = 9; ray.frustumCulled = false;
        this.group.add(ray);
        if (turn) r();
      }
    }
    this.geos.push(rg); this.mats.push(rm); this.timed.push(rm);
    this.addMotes(low ? 200 : 520, '#ffe6a0', 0.06, 0.25, 0.4, 0.55);
  }

  private orbital(span: number) {
    // station spine under the course, ribs, neon runners and solar wings
    // hull plating: a panel seam / rivet / vent texture (map + emissive vent slits) so the ribs read as station truss,
    // not plain dark bars
    const hc = document.createElement('canvas'); hc.width = 128; hc.height = 128;
    const hg = hc.getContext('2d')!;
    const hr = rng(41);
    hg.fillStyle = '#c8ced8'; hg.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 32) for (let x = 0; x < 128; x += 64) { const v = 180 + Math.floor(hr() * 50); hg.fillStyle = `rgb(${v},${v + 4},${v + 12})`; hg.fillRect(x + 2, y + 2, 60, 28); }
    hg.fillStyle = '#3a404c';
    for (let y = 0; y <= 128; y += 32) hg.fillRect(0, y - 1, 128, 2);
    for (let x = 0; x <= 128; x += 64) hg.fillRect(x - 1, 0, 2, 128);
    hg.fillStyle = '#5a6070';
    for (let y = 0; y < 128; y += 32) for (let x = 0; x < 128; x += 64) for (const [rx, ry] of [[5, 5], [58, 5], [5, 26], [58, 26]]) hg.fillRect(x + rx, y + ry, 2, 2);
    const hullMap = new THREE.CanvasTexture(hc); hullMap.colorSpace = THREE.SRGBColorSpace; hullMap.anisotropy = 4;
    const ec = document.createElement('canvas'); ec.width = 128; ec.height = 128;
    const eg = ec.getContext('2d')!;
    eg.fillStyle = '#000'; eg.fillRect(0, 0, 128, 128);
    eg.fillStyle = '#ffffff';
    for (let y = 0; y < 128; y += 32) if (hr() < 0.7) eg.fillRect(12 + Math.floor(hr() * 30), y + 14, 18, 3);
    eg.fillRect(0, 62, 128, 3); // trim band round every face
    const hullEm = new THREE.CanvasTexture(ec); hullEm.colorSpace = THREE.SRGBColorSpace;
    const metal = new THREE.MeshStandardMaterial({ color: '#7a8496', map: hullMap, roughness: 0.42, metalness: 0.8, envMapIntensity: 1, emissive: new THREE.Color(this.theme.edge), emissiveMap: hullEm, emissiveIntensity: 0.9 });
    const g = new THREE.BoxGeometry(1, 1, 1);
    const n = Math.ceil((span + 40) / 8);
    const spine = new THREE.InstancedMesh(g, metal, n * 3 + 2);
    let k = 0;
    const put = (x: number, y: number, z: number, sx: number, sy: number, sz: number) => { this.m.compose(this.v.set(x, y, z), this.q.identity(), this.s.set(sx, sy, sz)); spine.setMatrixAt(k++, this.m); };
    put(0, -7, 0, span + 40, 1.6, 1.6);
    put(0, -7, 0, 1.2, 1.2, 60);
    for (let i = 0; i < n; i++) { const x = -span / 2 - 20 + i * 8; put(x, -7, 0, 0.5, 0.5, 14); put(x, -5.2, 0, 0.3, 3.2, 0.3); put(x, -7, 0, 2.2, 2.2, 2.2); }
    spine.count = k;
    this.add(spine, g, metal);
    this.mats.push(hullMap as unknown as THREE.Material, hullEm as unknown as THREE.Material);
    const neon = new THREE.MeshBasicMaterial({ color: new THREE.Color(this.theme.edge).multiplyScalar(1.8), toneMapped: false });
    const ng = new THREE.BoxGeometry(span + 40, 0.12, 0.12);
    for (const z of [-0.86, 0.86]) { const s = new THREE.Mesh(ng, neon); s.position.set(0, -6.4, z); this.group.add(s); }
    this.geos.push(ng); this.mats.push(neon);
    // emissive trims: twin light strips along every rib, a warm collar round every truss node, a beacon on every strut
    const warm = new THREE.MeshBasicMaterial({ color: new THREE.Color(this.theme.edge2).multiplyScalar(1.6), toneMapped: false });
    const trims = new THREE.InstancedMesh(g, neon, n * 2);
    const collars = new THREE.InstancedMesh(g, warm, n * 2);
    let a = 0, b = 0;
    const at = (im: THREE.InstancedMesh, i: number, x: number, y: number, z: number, sx: number, sy: number, sz: number) => { this.m.compose(this.v.set(x, y, z), this.q.identity(), this.s.set(sx, sy, sz)); im.setMatrixAt(i, this.m); };
    for (let i = 0; i < n; i++) {
      const x = -span / 2 - 20 + i * 8;
      at(trims, a++, x - 0.27, -7, 0, 0.05, 0.08, 12.6); at(trims, a++, x + 0.27, -7, 0, 0.05, 0.08, 12.6);
      at(collars, b++, x, -7, 0, 2.26, 0.16, 2.26); at(collars, b++, x, -3.55, 0, 0.42, 0.14, 0.42);
    }
    trims.computeBoundingSphere(); collars.computeBoundingSphere();
    this.group.add(trims); this.add(collars, g, warm);
    // solar wings
    const pc = document.createElement('canvas'); pc.width = 64; pc.height = 64;
    const pg = pc.getContext('2d')!;
    pg.fillStyle = '#9ab0d8'; pg.fillRect(0, 0, 64, 64);
    pg.fillStyle = '#1a2a5a'; for (let y = 0; y < 64; y += 16) for (let x = 0; x < 64; x += 16) pg.fillRect(x + 1, y + 1, 14, 14);
    const pt = new THREE.CanvasTexture(pc); pt.colorSpace = THREE.SRGBColorSpace; pt.wrapS = pt.wrapT = THREE.RepeatWrapping; pt.repeat.set(6, 2);
    const pm = new THREE.MeshStandardMaterial({ color: '#ffffff', map: pt, roughness: 0.25, metalness: 0.7, emissive: '#0a1a4a', emissiveIntensity: 0.4, envMapIntensity: 1.2 });
    const wg = new THREE.BoxGeometry(14, 0.12, 6);
    const wings = new THREE.InstancedMesh(wg, pm, 8);
    for (let i = 0; i < 4; i++) for (const sz of [-1, 1]) {
      this.m.compose(this.v.set(-span / 2 + (i + 0.5) * (span / 4), -7, sz * 22), this.q.setFromEuler(this.e.set(sz * 0.3, 0, 0)), this.s.set(1, 1, 1));
      wings.setMatrixAt(i * 2 + (sz > 0 ? 1 : 0), this.m);
    }
    this.add(wings, wg, pm);
    this.mats.push(pt as unknown as THREE.Material);
  }

  /** drifting points around the camera (snow, pollen): wrap in a box, all motion on the GPU */
  private addMotes(n: number, color: string, size: number, fall: number, drift: number, alpha: number) {
    const pos = new Float32Array(n * 3), r = rng(77);
    for (let i = 0; i < n * 3; i++) pos[i] = r() * 60;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    const m = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uColor: { value: new THREE.Color(color) }, uSize: { value: size }, uFall: { value: fall }, uDrift: { value: drift }, uAlpha: { value: alpha }, uPx: { value: 800 } },
      vertexShader: /* glsl */ `
        uniform float uTime, uSize, uFall, uDrift, uPx; uniform vec3 uCam; varying float vA;
        void main(){
          vec3 p = position + vec3(uTime * uDrift + sin(uTime * 0.7 + position.y) * 0.6, -uTime * uFall, cos(uTime * 0.5 + position.x) * 0.6);
          p = mod(p - uCam + 30.0, 60.0) - 30.0 + uCam;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float d = -mv.z;
          vA = smoothstep(1.0, 4.0, d) * smoothstep(30.0, 18.0, d);
          gl_PointSize = uSize * uPx / max(1.0, d);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uAlpha; varying float vA;
        void main(){ vec2 c = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.1, length(c)) * vA * uAlpha; if (a < 0.01) discard; gl_FragColor = vec4(uColor * a, a); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.renderOrder = 10;
    this.add(pts, g, m);
    this.motes = m;
  }

  update(wall: number, cam: THREE.Camera | null, pxScale: number) {
    for (const m of this.timed) m.uniforms.uTime.value = wall;
    if (this.motes) {
      this.motes.uniforms.uTime.value = wall;
      if (cam) this.motes.uniforms.uCam.value.copy(cam.position);
      this.motes.uniforms.uPx.value = pxScale;
    }
  }

  dispose() {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) (m as { dispose?: () => void }).dispose?.();
    this.group.traverse((o) => { if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose(); });
  }
}

function auroraMaterial(seed: number) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uSeed: { value: seed } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uSeed; varying vec2 vUv;
      void main(){
        float u = vUv.x * 9.0 + uSeed;
        float wave = sin(u * 3.1 + uTime * 0.25) * 0.5 + sin(u * 7.3 - uTime * 0.4) * 0.25 + sin(u * 17.0 + uTime * 0.9) * 0.08;
        float base = 0.18 + wave * 0.1;
        float v = vUv.y - base;
        float curtain = smoothstep(0.0, 0.06, v) * exp(-v * 2.6);
        float rays = 0.55 + 0.45 * sin(u * 60.0 + sin(u * 5.0 + uTime) * 4.0);
        float edge = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
        vec3 col = mix(vec3(0.15, 1.0, 0.6), vec3(0.3, 0.6, 1.0), smoothstep(0.1, 0.5, v));
        col = mix(col, vec3(0.7, 0.3, 1.0), smoothstep(0.45, 0.8, v));
        float a = curtain * rays * edge * 0.55;
        gl_FragColor = vec4(col * a, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
}

function mistMaterial(color: string) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(color) } },
    vertexShader: /* glsl */ `varying vec2 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uColor; varying vec2 vW;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
      void main(){
        float m = n(vW * 0.03 + vec2(uTime * 0.02, 0.0)) * 0.6 + n(vW * 0.08 - vec2(0.0, uTime * 0.03)) * 0.4;
        float fade = smoothstep(260.0, 80.0, length(vW));
        float a = smoothstep(0.3, 0.8, m) * 0.55 * fade;
        gl_FragColor = vec4(uColor, a);
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false,
  });
}

function rayMaterial(color: string) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(color) } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uColor; varying vec2 vUv;
      void main(){
        float side = pow(sin(vUv.x * 3.14159), 2.0);
        float len = smoothstep(0.0, 0.5, vUv.y) * smoothstep(1.0, 0.85, vUv.y);
        float flick = 0.8 + 0.2 * sin(uTime * 0.6 + vUv.x * 3.0);
        float a = side * len * flick * 0.09;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
}
