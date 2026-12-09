/**
 * Per stage sky dome and far scenery, always BEYOND the stands (never between the crowd and the field):
 * neon skyline towers with lit windows, distant pagoda roofs and pink hills, salt flat mountains under a hard sun,
 * the blue planet and stars under the Orbital Deck. Everything is a handful of meshes animated on the GPU.
 */
import * as THREE from 'three';
import type { FlStageKind } from '@vortrix/sim';
import { LOOKS } from './looks';

function skyMat(kind: FlStageKind) {
  const s = LOOKS[kind].sky;
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false,
    uniforms: { uTop: { value: new THREE.Color(s.top) }, uHor: { value: new THREE.Color(s.hor) }, uGlow: { value: new THREE.Color(s.glow) }, uStars: { value: s.stars }, uT: { value: 0 } },
    vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }',
    fragmentShader: `uniform vec3 uTop, uHor, uGlow; uniform float uStars, uT; varying vec3 vD;
      float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
      void main(){
        float y = max(vD.y, -0.05);
        vec3 c = mix(uHor, uTop, pow(smoothstep(-0.02, 0.7, y), 0.7));
        c += uGlow * pow(1.0 - abs(y), 6.0) * 0.35;
        vec3 q = floor(vD * 420.0); float s = step(0.9965, h(q)) * smoothstep(0.05, 0.4, y);
        c += vec3(s) * uStars * (0.6 + 0.4 * sin(uT * 2.0 + h(q) * 40.0));
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; }; }

export class Backdrop {
  readonly group = new THREE.Group();
  private sky: THREE.ShaderMaterial;
  private spin: THREE.Object3D | null = null;
  private disposables: { dispose(): void }[] = [];

  constructor(kind: FlStageKind, radius: number, low: boolean) {
    const keep = <T extends { dispose(): void }>(d: T) => { this.disposables.push(d); return d; };
    this.sky = keep(skyMat(kind));
    const dome = new THREE.Mesh(keep(new THREE.SphereGeometry(800, 32, 16)), this.sky);
    dome.renderOrder = -10; dome.frustumCulled = false;
    this.group.add(dome);
    const R = rng(kind.length * 977 + 13);
    const ring = (n: number, r0: number, r1: number, make: (a: number, r: number, k: number) => THREE.Object3D | null) => {
      for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2 + R() * 0.2; const o = make(a, r0 + R() * (r1 - r0), k); if (o) this.group.add(o); }
    };
    if (kind === 'neon') {
      const body = keep(new THREE.MeshStandardMaterial({ color: '#0c0d18', roughness: 0.6, metalness: 0.5, emissive: '#1a0c30', emissiveIntensity: 0.6 }));
      const win = keep(new THREE.MeshBasicMaterial({ color: '#ff8ae8', toneMapped: false }));
      const win2 = keep(new THREE.MeshBasicMaterial({ color: '#7ff6e0', toneMapped: false }));
      const box = keep(new THREE.BoxGeometry(1, 1, 1));
      ring(low ? 40 : 90, radius * 1.4, radius * 2.4, (a, r, k) => {
        const g = new THREE.Group();
        const h = 30 + R() * 120, w = 12 + R() * 18;
        const m = new THREE.Mesh(box, body); m.scale.set(w, h, w); m.position.y = h / 2; g.add(m);
        const s = new THREE.Mesh(box, k % 2 ? win : win2); s.scale.set(w * 1.02, 1.2, w * 1.02); s.position.y = h * (0.3 + R() * 0.6); g.add(s);
        g.position.set(Math.cos(a) * r, -2, Math.sin(a) * r);
        return g;
      });
    } else if (kind === 'cherry') {
      const hill = keep(new THREE.MeshStandardMaterial({ color: '#b89aa8', roughness: 1, fog: true }));
      const roof = keep(new THREE.MeshStandardMaterial({ color: '#4a2a2e', roughness: 0.7 }));
      const cone = keep(new THREE.ConeGeometry(1, 1, 18));
      const pag = keep(new THREE.ConeGeometry(1, 0.35, 4));
      ring(26, radius * 3.2, radius * 4.4, (a, r) => { const m = new THREE.Mesh(cone, hill); const h = 50 + R() * 70; m.scale.set(h * 1.1, h, h * 1.6); m.position.set(Math.cos(a) * r, h / 2 - 6, Math.sin(a) * r); return m; });
      ring(low ? 6 : 12, radius * 1.5, radius * 1.9, (a, r) => {
        const g = new THREE.Group();
        for (let t = 0; t < 4; t++) { const m = new THREE.Mesh(pag, roof); const w = 14 - t * 2.6; m.scale.set(w, w, w); m.position.y = 8 + t * 7; m.rotation.y = Math.PI / 4; g.add(m); }
        g.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
        return g;
      });
    } else if (kind === 'salt') {
      const mtn = keep(new THREE.MeshStandardMaterial({ color: '#9a8aa0', roughness: 1 }));
      const cone = keep(new THREE.ConeGeometry(1, 1, 7));
      ring(30, radius * 4.5, radius * 6.5, (a, r) => { const m = new THREE.Mesh(cone, mtn); const h = 40 + R() * 70; m.scale.set(h * 1.6, h, h * 2.5); m.position.set(Math.cos(a) * r, h / 2 - 4, Math.sin(a) * r); return m; });
      const sun = new THREE.Mesh(keep(new THREE.CircleGeometry(40, 32)), keep(new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff6d8').multiplyScalar(2.5), toneMapped: false, fog: false })));
      sun.position.set(500, 380, 200); sun.lookAt(0, 0, 0);
      this.group.add(sun);
    } else {
      const planet = new THREE.Mesh(keep(new THREE.SphereGeometry(420, 48, 32)), keep(new THREE.MeshStandardMaterial({ color: '#2a6ad8', emissive: '#0a2a6a', emissiveIntensity: 0.6, roughness: 0.8, fog: false })));
      planet.position.set(-200, -520, -300);
      this.spin = planet;
      this.group.add(planet);
      const atm = new THREE.Mesh(keep(new THREE.SphereGeometry(436, 48, 32)), keep(new THREE.MeshBasicMaterial({ color: '#7fc0ff', transparent: true, opacity: 0.18, side: THREE.BackSide, toneMapped: false, fog: false })));
      atm.position.copy(planet.position);
      this.group.add(atm);
      const truss = keep(new THREE.MeshStandardMaterial({ color: '#5b6372', metalness: 0.8, roughness: 0.4 }));
      const beam = keep(new THREE.BoxGeometry(1, 1, 1));
      ring(low ? 8 : 16, radius * 1.5, radius * 1.9, (a, r) => { const m = new THREE.Mesh(beam, truss); m.scale.set(3, 3, 90); m.position.set(Math.cos(a) * r, 30 + R() * 30, Math.sin(a) * r); m.lookAt(0, 20, 0); return m; });
    }
  }

  update(wall: number) {
    this.sky.uniforms.uT.value = wall;
    if (this.spin) this.spin.rotation.y = wall * 0.01;
  }

  dispose() { for (const d of this.disposables) d.dispose(); }
}
