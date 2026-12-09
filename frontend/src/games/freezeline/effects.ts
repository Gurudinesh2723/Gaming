/**
 * Freeze Line effects: dust devils (spinning sand columns, knee to head high), transport beams that lift zapped
 * robots out of play up to the stands (a pool of light columns), and canvas name tags. No violence: a zap is light.
 */
import * as THREE from 'three';
import { cleanName } from '../common/hudkit';

function columnMat(color: string) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: { uC: { value: new THREE.Color(color) }, uT: { value: 0 }, uA: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 uC; uniform float uT, uA; varying vec2 vUv;
      void main(){ float e = 1.0 - abs(vUv.x - 0.5) * 2.0;
        float s = 0.6 + 0.4 * sin(vUv.y * 30.0 - uT * 14.0 + vUv.x * 12.0);
        gl_FragColor = vec4(uC * 1.8, pow(e, 1.5) * s * (1.0 - vUv.y * 0.7) * uA); }`,
  });
}

/** a pooled light column: lifts a zapped robot and fades */
interface Beam { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t0: number; life: number }

export class Effects {
  readonly group = new THREE.Group();
  private beams: Beam[] = [];
  private devils: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial }[] = [];
  private disposables: { dispose(): void }[] = [];

  constructor(devilCount: number, low: boolean) {
    const keep = <T extends { dispose(): void }>(d: T) => { this.disposables.push(d); return d; };
    const cg = keep(new THREE.CylinderGeometry(0.9, 0.9, 30, low ? 12 : 20, 1, true)); cg.translate(0, 15, 0);
    for (let k = 0; k < 10; k++) {
      const mat = keep(columnMat('#9ff6ff'));
      const mesh = new THREE.Mesh(cg, mat);
      mesh.visible = false; mesh.renderOrder = 11; mesh.frustumCulled = false;
      this.group.add(mesh);
      this.beams.push({ mesh, mat, t0: -99, life: 1.6 });
    }
    // dust devils: a twisted tapered funnel of sand light (2.8 m tall: below the stand sight lines)
    const dg = keep(new THREE.CylinderGeometry(1.6, 0.45, 2.8, low ? 10 : 18, 6, true)); dg.translate(0, 1.4, 0);
    for (let k = 0; k < devilCount; k++) {
      const mat = keep(new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        uniforms: { uT: { value: 0 } },
        vertexShader: 'varying vec2 vUv; uniform float uT; void main(){ vUv = uv; vec3 p = position; float a = uT * 6.0 + p.y * 1.4; p.x += sin(a) * 0.25 * p.y; p.z += cos(a) * 0.25 * p.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.0); }',
        fragmentShader: `uniform float uT; varying vec2 vUv;
          void main(){ float s = 0.5 + 0.5 * sin(vUv.x * 40.0 + vUv.y * 12.0 - uT * 20.0);
            float a = s * (0.25 + 0.35 * vUv.y) * (1.0 - smoothstep(0.7, 1.0, vUv.y));
            gl_FragColor = vec4(vec3(0.92, 0.84, 0.66), a); }`,
      }));
      const mesh = new THREE.Mesh(dg, mat);
      mesh.renderOrder = 7;
      this.group.add(mesh);
      this.devils.push({ mesh, mat });
    }
  }

  setDevil(k: number, x: number, z: number, wall: number, visible: boolean) {
    const d = this.devils[k];
    if (!d) return;
    d.mesh.visible = visible;
    d.mesh.position.set(x, 0, z);
    d.mesh.rotation.y = wall * 5;
    d.mat.uniforms.uT.value = wall;
  }

  /** a robot has been zapped at (x, z): start a light column */
  beam(x: number, z: number, wall: number, color = '#9ff6ff') {
    const b = this.beams.reduce((o, q) => (q.t0 < o.t0 ? q : o), this.beams[0]);
    b.t0 = wall; b.mesh.position.set(x, 0, z); b.mesh.visible = true;
    b.mat.uniforms.uC.value.set(color);
  }

  update(wall: number) {
    for (const b of this.beams) {
      const age = wall - b.t0;
      if (age > b.life) { b.mesh.visible = false; continue; }
      b.mat.uniforms.uT.value = wall;
      b.mat.uniforms.uA.value = Math.min(1, age * 6) * (1 - age / b.life);
      const w = 0.6 + Math.min(1, age * 3) * 0.6;
      b.mesh.scale.set(w, 1, w);
    }
  }

  dispose() { for (const d of this.disposables) d.dispose(); }
}

export function makeTag(name: string, color: string) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 56;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(7,9,14,0.8)';
  g.beginPath(); g.moveTo(10, 4); g.lineTo(252, 4); g.lineTo(244, 52); g.lineTo(2, 52); g.closePath(); g.fill();
  g.fillStyle = color; g.fillRect(10, 4, 8, 48);
  g.font = '600 26px Inter, system-ui, sans-serif'; g.fillStyle = '#F5F7FA'; g.textBaseline = 'middle';
  let s = cleanName(name);
  while (g.measureText(s).width > 214 && s.length > 3) s = s.slice(0, -2) + '…';
  g.fillText(s, 28, 29);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.renderOrder = 40;
  sp.scale.set(1.9, 0.42, 1);
  sp.visible = false;
  return { sp, tex, mat };
}
