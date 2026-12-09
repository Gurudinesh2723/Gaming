/**
 * Prism Circuit stage set pieces. Everything tall lives in the sky beyond the stands or as light (beams, lasers, holo
 * panels), so nothing blocks the crowd's or the cameras' view of the tracks.
 * - Neon Oval: twin striped sunset discs on the horizon and laser fans sweeping over the arena from the floor rim.
 * - Figure Eight: floating holo billboards over the stands with scrolling light bars, and searchlights in the rain.
 * - Triple Ring: a light column rising from the heart of the rings and gold shards orbiting high over the dome.
 */
import * as THREE from 'three';

export interface PropSet { objs: THREE.Object3D[]; disp: { dispose(): void }[]; tick(wall: number, beat: number): void }

const add = (o: Partial<THREE.MeshBasicMaterialParameters>) => new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, fog: false, ...o });

function panelMat(a: string, b: string, mode: number) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uA: { value: new THREE.Color(a) }, uB: { value: new THREE.Color(b) }, uBeat: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `uniform float uTime, uBeat; uniform vec3 uA, uB; varying vec2 vUv;
      void main(){
        vec2 q = vUv - 0.5; float a = 0.0; vec3 c = uA;
        ${mode === 0 ? `float r = length(q) * 2.0; float disc = smoothstep(1.0, 0.98, r);
          float band = step(0.5, fract(vUv.y * 9.0 - uTime * 0.15)) + step(0.55, vUv.y);
          a = disc * min(1.0, band) * (0.55 + 0.45 * vUv.y); c = mix(uB, uA, vUv.y) * 1.6;
          a += smoothstep(1.35, 0.9, r) * (1.0 - disc) * 0.25;` : `
          float frame = step(0.46, max(abs(q.x), abs(q.y) * 2.1)) * step(max(abs(q.x), abs(q.y)), 0.5);
          float bars = step(0.5, fract(vUv.x * 14.0)) * step(vUv.y, 0.2 + 0.6 * fract(sin(floor(vUv.x * 14.0) * 12.9 + floor(uTime * 3.0)) * 43758.5));
          float scan = smoothstep(0.02, 0.0, abs(fract(vUv.y - uTime * 0.3) - 0.5));
          a = frame * 0.9 + bars * 0.5 + scan * 0.2; c = mix(uA, uB, vUv.x) * (1.4 + uBeat);`}
        gl_FragColor = vec4(c * a, a);
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, fog: false,
  });
}

export function ovalProps(A: number, low: boolean): PropSet {
  const objs: THREE.Object3D[] = [], disp: { dispose(): void }[] = [];
  const sun = panelMat('#ffb020', '#ff3dcb', 0); disp.push(sun);
  const sg = new THREE.PlaneGeometry(1, 1); disp.push(sg);
  for (const a of [0.35, 0.35 + Math.PI]) {
    const m = new THREE.Mesh(sg, sun); const R = A + 330;
    m.position.set(Math.cos(a) * R, 70, Math.sin(a) * R); m.scale.setScalar(170); m.lookAt(0, 70, 0); m.renderOrder = -4;
    objs.push(m);
  }
  // laser fans: thin light blades rising from the floor rim, swinging slowly
  const lg = new THREE.PlaneGeometry(0.5, 1); lg.translate(0, 0.5, 0); disp.push(lg);
  const lasers = new THREE.Group(); const n = low ? 8 : 16;
  const cols = ['#ff3dcb', '#21e6ff'];
  const lm = cols.map((c) => add({ color: new THREE.Color(c).multiplyScalar(1.6), opacity: 0.35 })); disp.push(...lm);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, m = new THREE.Mesh(lg, lm[i % 2]);
    m.position.set(Math.cos(a) * (A + 2), 0.2, Math.sin(a) * (A + 2)); m.scale.set(1, A * 2.6, 1);
    m.rotation.set(0, -a, 0); m.userData.a = a; m.renderOrder = 10;
    lasers.add(m);
  }
  objs.push(lasers);
  return {
    objs, disp,
    tick(wall, beat) {
      sun.uniforms.uTime.value = wall;
      lasers.children.forEach((m, i) => { m.rotation.z = 0.55 + Math.sin(wall * 0.5 + i * 0.9) * 0.35; m.rotation.x = Math.sin(wall * 0.37 + i) * 0.25; });
      for (const m of lm) m.opacity = 0.22 + beat * 0.35;
    },
  };
}

export function eightProps(A: number, low: boolean): PropSet {
  const objs: THREE.Object3D[] = [], disp: { dispose(): void }[] = [];
  const pm = panelMat('#21e6ff', '#ff3dcb', 1); disp.push(pm);
  const pg = new THREE.PlaneGeometry(1, 0.45); disp.push(pg);
  const n = low ? 4 : 6;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + 0.3, R = A + 110;
    const m = new THREE.Mesh(pg, pm); m.position.set(Math.cos(a) * R, 62 + (i % 2) * 12, Math.sin(a) * R); m.scale.setScalar(70); m.lookAt(0, 30, 0);
    objs.push(m);
  }
  const bg = new THREE.CylinderGeometry(0.4, 5, 1, 16, 1, true); bg.translate(0, 0.5, 0); disp.push(bg);
  const bm = add({ color: new THREE.Color('#bfe8ff'), opacity: 0.06 }); disp.push(bm);
  const lights = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4, m = new THREE.Mesh(bg, bm);
    m.position.set(Math.cos(a) * (A + 6), 0, Math.sin(a) * (A + 6)); m.scale.set(1, 150, 1); m.userData.a = a; m.renderOrder = 9;
    lights.add(m);
  }
  objs.push(lights);
  return { objs, disp, tick(wall, beat) { pm.uniforms.uTime.value = wall; pm.uniforms.uBeat.value = beat; lights.children.forEach((m, i) => { m.rotation.x = Math.sin(wall * 0.3 + i * 1.7) * 0.5; m.rotation.z = Math.cos(wall * 0.23 + i) * 0.5; }); } };
}

export function tripleProps(A: number, low: boolean): PropSet {
  const objs: THREE.Object3D[] = [], disp: { dispose(): void }[] = [];
  const cg = new THREE.CylinderGeometry(2.2, 3.4, 1, 32, 1, true); cg.translate(0, 0.5, 0); disp.push(cg);
  const cm = add({ color: new THREE.Color('#c8a8ff').multiplyScalar(1.2), opacity: 0.1 }); disp.push(cm);
  const col = new THREE.Mesh(cg, cm); col.scale.set(1, 120, 1); col.renderOrder = 9; objs.push(col);
  const shards = new THREE.Group();
  const og = new THREE.OctahedronGeometry(1.1, 0); og.scale(1, 1.8, 1); disp.push(og);
  const om = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd25a').multiplyScalar(1.8), toneMapped: false }); disp.push(om);
  const n = low ? 14 : 28;
  const im = new THREE.InstancedMesh(og, om, n); disp.push(im);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, R = A + 70 + (i % 3) * 25;
    e.set(i, i * 2, 0); m4.compose(v.set(Math.cos(a) * R, 85 + (i % 4) * 12, Math.sin(a) * R), q.setFromEuler(e), s.setScalar(3 + (i % 3) * 1.5));
    im.setMatrixAt(i, m4);
  }
  shards.add(im); objs.push(shards);
  return { objs, disp, tick(wall, beat) { shards.rotation.y = wall * 0.05; cm.opacity = 0.07 + beat * 0.12 + 0.02 * Math.sin(wall * 2); } };
}
