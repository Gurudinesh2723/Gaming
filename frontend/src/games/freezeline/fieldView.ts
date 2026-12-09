/**
 * One stage's field: floor, knee high barrier rows (themed per venue), safe pads, petal slick carpets, the finish
 * light curtain and low LED edge rails. Nothing tall between the stands and the action. World X = field z - mid.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { FlField } from '@vortrix/sim';
import { floorMaterial } from './floorMat';
import { LOOKS } from './looks';

function curtainMat(color: string) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: { uC: { value: new THREE.Color(color) }, uT: { value: 0 }, uI: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 uC; uniform float uT, uI; varying vec2 vUv;
      void main(){ float a = (1.0 - vUv.y) * (0.35 + 0.25 * sin(vUv.x * 60.0 + uT * 3.0)) + (1.0 - smoothstep(0.0, 0.08, vUv.y)) * 0.8;
        gl_FragColor = vec4(uC * 1.6, a * 0.45 * uI); }`,
  });
}

export class FieldView {
  readonly group = new THREE.Group();
  readonly mid: number;
  private floorMat: THREE.ShaderMaterial;
  private curtain: THREE.ShaderMaterial;
  private padMeshes: THREE.Mesh[] = [];
  private padMats: THREE.MeshBasicMaterial[] = [];
  private disposables: { dispose(): void }[] = [];
  private padOn: boolean[] = [];

  constructor(readonly field: FlField, low: boolean) {
    const lk = LOOKS[field.kind];
    const L = field.length, W = field.width;
    this.mid = L / 2;
    const X = (z: number) => z - this.mid;
    const keep = <T extends { dispose(): void }>(d: T) => { this.disposables.push(d); return d; };
    // floor: field plus a skirt that reaches under the stands
    this.floorMat = keep(floorMaterial(field.kind, L, W));
    const fg = keep(new THREE.PlaneGeometry(L + 60, W + 40, 1, 1)); fg.rotateX(-Math.PI / 2);
    const floor = new THREE.Mesh(fg, this.floorMat);
    floor.position.set(X(L / 2) + 4, 0, 0);
    floor.renderOrder = -2;
    this.group.add(floor);
    // barriers: solid segments between the gaps, themed blocks with a glowing top strip
    const body = keep(new THREE.MeshStandardMaterial({ color: lk.barrier, roughness: 0.45, metalness: field.kind === 'cherry' || field.kind === 'salt' ? 0.05 : 0.6 }));
    const glow = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(lk.barrierGlow).multiplyScalar(1.8), toneMapped: false }));
    const hw = W / 2;
    for (const b of field.barriers) {
      const solids: [number, number][] = [];
      let x0 = -hw;
      for (const [a, c] of [...b.gaps].sort((p, q) => p[0] - q[0])) { if (a > x0 + 0.05) solids.push([x0, a]); x0 = Math.max(x0, c); }
      if (x0 < hw - 0.05) solids.push([x0, hw]);
      for (const [a, c] of solids) {
        const len = c - a;
        const h = field.kind === 'orbital' ? 0.8 : field.kind === 'cherry' ? 0.6 : 0.7;
        const geo = keep(new RoundedBoxGeometry(b.depth, h, len, 2, field.kind === 'salt' ? 0.08 : 0.16));
        const m = new THREE.Mesh(geo, body);
        m.position.set(X(b.z), h / 2, (a + c) / 2);
        this.group.add(m);
        const sg = keep(new THREE.BoxGeometry(b.depth * 0.5, 0.05, Math.max(0.1, len - 0.3)));
        const s = new THREE.Mesh(sg, glow);
        s.position.set(X(b.z), h + 0.02, (a + c) / 2);
        this.group.add(s);
        // cherry: stone lanterns on the wall, neon: hover pod lamps, orbital: hazard posts (all knee high)
        const nLamp = Math.floor(len / 2.6);
        for (let k = 0; k < nLamp && !low; k++) {
          const lg = keep(new THREE.BoxGeometry(0.22, 0.22, 0.22));
          const l = new THREE.Mesh(lg, glow);
          l.position.set(X(b.z), h + 0.16, a + 1.3 + k * 2.6);
          this.group.add(l);
        }
      }
    }
    // safe pads: a glowing disc with a ring and a centre glyph
    for (const p of field.pads) {
      const mat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(lk.pad).multiplyScalar(1.5), transparent: true, opacity: 0.85, toneMapped: false, depthWrite: false }));
      const ring = keep(new THREE.RingGeometry(p.r * 0.78, p.r, 40)); ring.rotateX(-Math.PI / 2);
      const disc = keep(new THREE.CircleGeometry(p.r * 0.55, 32)); disc.rotateX(-Math.PI / 2);
      const g = new THREE.Group();
      const rm = new THREE.Mesh(ring, mat), dm = new THREE.Mesh(disc, mat);
      dm.scale.setScalar(1); rm.renderOrder = dm.renderOrder = 3;
      g.add(rm, dm);
      g.position.set(X(p.z), 0.04, p.x);
      this.group.add(g);
      this.padMeshes.push(dm);
      this.padMats.push(mat);
      this.padOn.push(true);
    }
    // petal carpets (cherry slick zones)
    for (const s of field.slicks) {
      const geo = keep(new THREE.PlaneGeometry(s.z1 - s.z0, s.x1 - s.x0)); geo.rotateX(-Math.PI / 2);
      const mat = keep(new THREE.MeshBasicMaterial({ color: '#ffb0c8', transparent: true, opacity: 0.55, depthWrite: false }));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(X((s.z0 + s.z1) / 2), 0.03, (s.x0 + s.x1) / 2);
      m.renderOrder = 2;
      this.group.add(m);
    }
    // finish light curtain (2.4 m) and the start line light bar
    this.curtain = keep(curtainMat(lk.floor[1]));
    const cg = keep(new THREE.PlaneGeometry(W, 2.4)); cg.rotateY(Math.PI / 2);
    const cur = new THREE.Mesh(cg, this.curtain);
    cur.position.set(X(L), 1.2, 0);
    cur.renderOrder = 10;
    this.group.add(cur);
    // low LED edge rails along both long sides
    const railMat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(lk.floor[2]).multiplyScalar(1.4), toneMapped: false }));
    for (const side of [-1, 1]) {
      const rg = keep(new THREE.BoxGeometry(L + 12, 0.12, 0.12));
      const r = new THREE.Mesh(rg, railMat);
      r.position.set(X(L / 2) + 2, 0.32, side * (hw + 0.6));
      this.group.add(r);
    }
  }

  update(wall: number, used: Set<number>) {
    this.floorMat.uniforms.uTime.value = wall;
    this.curtain.uniforms.uT.value = wall;
    this.field.pads.forEach((p, k) => {
      const on = !used.has(p.id);
      const m = this.padMats[k];
      m.opacity = on ? 0.7 + 0.2 * Math.sin(wall * 3 + k) : 0.12;
      this.padMeshes[k].scale.setScalar(on ? 1 + 0.06 * Math.sin(wall * 4 + k) : 1);
      this.padOn[k] = on;
    });
  }

  setLight(color: THREE.Color) { this.floorMat.uniforms.uLight.value.copy(color); }

  dispose() { for (const d of this.disposables) d.dispose(); }
}
