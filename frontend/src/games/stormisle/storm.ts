/**
 * The storm: a glowing wall of churning energy round the safe circle (a shader on an open cylinder), a storm ceiling
 * of dark swirling cloud over everything outside it, a dashed ring marking the next circle and lightning that forks
 * down the wall. One instance per board; radius and centre follow the frame header every frame.
 */
import * as THREE from 'three';
import type { IsleLook } from './looks';

const NOISE = /* glsl */`
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int k = 0; k < 4; k++) { v += a * vn(p); p *= 2.03; a *= 0.5; } return v; }`;

function wallMaterial(a: string, b: string) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uA: { value: new THREE.Color(a) }, uB: { value: new THREE.Color(b) }, uRep: { value: 20 }, uFlash: { value: 0 }, uAlpha: { value: 1 } },
    vertexShader: /* glsl */`varying vec2 vUv; varying vec3 vN; varying vec3 vW;
      void main(){ vUv = uv; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */`uniform float uTime; uniform vec3 uA; uniform vec3 uB; uniform float uRep; uniform float uFlash; uniform float uAlpha;
      varying vec2 vUv; varying vec3 vN; varying vec3 vW; ${NOISE}
      void main(){
        vec2 p = vec2(vUv.x * uRep, vUv.y * 6.0);
        float n = fbm(p + vec2(uTime * 0.12, -uTime * 0.35));
        float m = fbm(p * 2.3 + vec2(-uTime * 0.2, uTime * 0.18) + n);
        float band = smoothstep(0.45, 0.95, m);
        float vein = pow(1.0 - abs(fract(m * 3.0 + uTime * 0.25) - 0.5) * 2.0, 18.0);
        vec3 col = mix(uA * 1.1, uB * 1.2, band) + vec3(0.9, 0.95, 1.0) * vein * 0.8;
        float fadeTop = 1.0 - smoothstep(0.55, 1.0, vUv.y);
        float fadeLow = smoothstep(0.0, 0.08, vUv.y);
        vec3 V = normalize(cameraPosition - vW);
        float rim = 1.0 - abs(dot(normalize(vN), V));
        float a = (0.16 + 0.34 * band + 0.25 * rim * rim + vein * 0.3) * fadeTop * fadeLow * uAlpha;
        if (gl_FrontFacing) a *= 0.4;
        gl_FragColor = vec4(col * (1.1 + uFlash * 1.2), clamp(a, 0.0, 0.85));
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  });
}

function ceilingMaterial(a: string) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uA: { value: new THREE.Color(a) }, uIn: { value: 100 }, uOut: { value: 400 }, uFlash: { value: 0 }, uC: { value: new THREE.Vector2() } },
    vertexShader: /* glsl */`varying vec3 vL; void main(){ vL = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`uniform float uTime; uniform vec3 uA; uniform float uIn; uniform float uOut; uniform float uFlash; varying vec3 vL; uniform vec2 uC; ${NOISE}
      void main(){
        float d = length(vL.xz);
        float ang = atan(vL.z, vL.x);
        vec2 p = vec2(ang * 3.0 + d * 0.004 - uTime * 0.05, d * 0.012 - uTime * 0.03);
        float n = fbm(p * 2.0);
        float edge = smoothstep(uIn, uIn + 60.0, d) * (1.0 - smoothstep(uOut * 0.8, uOut, length(vL.xz + uC)));
        vec3 col = mix(vec3(0.05, 0.03, 0.1), uA * 0.6, n) * (1.0 + uFlash * 1.5);
        gl_FragColor = vec4(col, (0.18 + 0.32 * n) * edge);
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
}

export class StormView {
  readonly group = new THREE.Group();
  private wall: THREE.Mesh;
  private ceiling: THREE.Mesh;
  private next: THREE.Mesh;
  private bolts: THREE.Line[] = [];
  private boltT: number[] = [];
  private wallMat: THREE.ShaderMaterial;
  private ceilMat: THREE.ShaderMaterial;
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private seq = 0;
  private nextBolt = 0;
  flash = 0;
  private maxR = 1e6;
  constructor(look: IsleLook, R: number, low: boolean) {
    const H = 260, y0 = look.seaY - 30;
    const wg = new THREE.CylinderGeometry(1, 1, H, low ? 72 : 128, 1, true);
    wg.translate(0, y0 + H / 2, 0);
    this.wallMat = wallMaterial(look.storm, look.storm2);
    this.wall = new THREE.Mesh(wg, this.wallMat);
    this.wall.renderOrder = 6;
    this.wall.frustumCulled = false;
    const cg = new THREE.RingGeometry(1, R * 2.6, low ? 48 : 96, 1);
    cg.rotateX(-Math.PI / 2);
    this.ceilMat = ceilingMaterial(look.storm);
    this.ceilMat.uniforms.uOut.value = R * 1.06;
    this.maxR = R + 18;
    this.ceiling = new THREE.Mesh(cg, this.ceilMat);
    this.ceiling.position.y = 150;
    this.ceiling.renderOrder = 5;
    const ng = new THREE.CylinderGeometry(1, 1, 1.6, 128, 1, true);
    const nm = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, toneMapped: false });
    this.next = new THREE.Mesh(ng, nm);
    this.geos.push(wg, cg, ng); this.mats.push(this.wallMat, this.ceilMat, nm);
    const bm = new THREE.LineBasicMaterial({ color: '#f0f4ff', transparent: true, opacity: 1, toneMapped: false });
    this.mats.push(bm);
    for (let k = 0; k < (low ? 2 : 4); k++) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(14 * 3), 3));
      this.geos.push(g);
      const l = new THREE.Line(g, bm.clone());
      this.mats.push(l.material as THREE.Material);
      l.visible = false; l.frustumCulled = false;
      this.bolts.push(l); this.boltT.push(-9);
    }
    this.group.add(this.wall, this.ceiling, this.next, ...this.bolts);
  }

  /** zone: current circle, next: target circle, closing: wall moving; wall: real seconds for animation */
  update(zx: number, zz: number, zr: number, nx: number, nz: number, nr: number, closing: boolean, active: boolean, wall: number, dt: number) {
    this.group.visible = active && zr > 0.5;
    if (!this.group.visible) return;
    // drawn inside the sky stands (islands all lie within R, so the wall never needs to reach the seats)
    const r = Math.max(1, Math.min(zr, this.maxR));
    this.wall.position.set(zx, 0, zz);
    this.wall.scale.set(r, 1, r);
    this.wallMat.uniforms.uTime.value = wall;
    this.wallMat.uniforms.uRep.value = Math.max(6, (r * Math.PI * 2) / 60);
    this.ceiling.position.x = zx; this.ceiling.position.z = zz;
    this.ceilMat.uniforms.uIn.value = r;
    this.ceilMat.uniforms.uC.value.set(zx, zz);
    this.ceilMat.uniforms.uTime.value = wall;
    const showNext = nr > 0.5 && Math.abs(nr - zr) > 1;
    this.next.visible = showNext;
    if (showNext) { this.next.position.set(nx, 3 + Math.sin(wall * 2) * 0.2, nz); this.next.scale.set(Math.min(nr, this.maxR), 1, Math.min(nr, this.maxR)); }
    // lightning: more often while the wall closes
    if (wall > this.nextBolt) {
      this.nextBolt = wall + (closing ? 0.35 : 1.1) + ((this.seq * 0.618) % 1) * (closing ? 0.6 : 1.6);
      this.strike(zx, zz, r, wall);
    }
    this.flash = Math.max(0, this.flash - dt * 4);
    this.wallMat.uniforms.uFlash.value = this.flash;
    this.wallMat.uniforms.uAlpha.value = closing ? 1 : 0.7;
    this.ceilMat.uniforms.uFlash.value = this.flash * 0.6;
    for (let k = 0; k < this.bolts.length; k++) {
      const age = wall - this.boltT[k];
      const l = this.bolts[k];
      l.visible = age < 0.32;
      if (l.visible) (l.material as THREE.LineBasicMaterial).opacity = (1 - age / 0.32) * (Math.sin(age * 90) > -0.3 ? 1 : 0.3);
    }
  }

  private strike(zx: number, zz: number, r: number, wall: number) {
    const k = this.seq % this.bolts.length;
    const s = this.seq++;
    const rnd = (i: number) => { const v = Math.sin(s * 91.7 + i * 47.3) * 43758.5453; return v - Math.floor(v); };
    const a = rnd(0) * Math.PI * 2;
    const pos = this.bolts[k].geometry.getAttribute('position') as THREE.BufferAttribute;
    let y = 150;
    for (let i = 0; i < 14; i++) {
      const rr = r + (rnd(i + 1) - 0.5) * 14, aa = a + (rnd(i + 30) - 0.5) * 0.04;
      pos.setXYZ(i, zx + Math.cos(aa) * rr, y, zz + Math.sin(aa) * rr);
      y -= 9 + rnd(i + 60) * 8;
    }
    pos.needsUpdate = true;
    this.boltT[k] = wall;
    this.flash = 1;
  }

  dispose() { for (const g of this.geos) g.dispose(); for (const m of this.mats) m.dispose(); }
}
