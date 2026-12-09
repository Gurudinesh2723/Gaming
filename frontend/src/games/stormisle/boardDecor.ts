/**
 * What lies below and around one board: a drifting cloud sea under the Sky Archipelago (with waterfalls pouring off
 * the island rims into it and little floating rocks), a warm canyon floor with distant mesas under the Desert Ruins
 * Mesa, and a cracked ice sea ringed by snow peaks under the Frozen Peaks Citadel. Waterfalls share one shader.
 */
import * as THREE from 'three';
import type { SiIsland, SiMapKind } from '@vortrix/sim';
import { PRIM, Parts, ringNoise, loft, seeded } from './geoKit';
import type { IsleLook } from './looks';
import { TINT_GLSL, type ZoneUniforms } from './stormTint';

function seaMaterial(kind: SiMapKind, look: IsleLook, U: ZoneUniforms) {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, uTime: { value: 0 }, uA: { value: new THREE.Color(look.sea) }, uB: { value: new THREE.Color(look.seaGlow) }, uFog: { value: new THREE.Color(look.fog) }, uKind: { value: kind === 'sky-archipelago' ? 0 : kind === 'desert-mesa' ? 1 : 2 }, uFade: { value: 1 } },
    vertexShader: /* glsl */`varying vec2 vP; varying float vD; varying vec3 vSiW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vP = w.xz; vSiW = w.xyz; vD = length(position.xz); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */`uniform float uTime; uniform vec3 uA; uniform vec3 uB; uniform vec3 uFog; uniform float uKind; uniform float uFade; varying vec2 vP; varying float vD; ${TINT_GLSL}
      float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
      float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int k = 0; k < 5; k++) { v += a * vn(p); p *= 2.07; a *= 0.5; } return v; }
      void main(){
        vec3 col;
        if (uKind < 0.5) {
          float n = fbm(vP * 0.008 + vec2(uTime * 0.01, uTime * 0.004));
          float m = fbm(vP * 0.02 - vec2(uTime * 0.006, 0.0) + n);
          col = mix(uA * 0.78, uB, smoothstep(0.3, 0.8, m)) + vec3(0.05, 0.06, 0.1) * (1.0 - n);
        } else if (uKind < 1.5) {
          float n = fbm(vP * 0.01);
          float dune = sin(vP.x * 0.05 + n * 6.0) * 0.5 + 0.5;
          col = mix(uA * 0.8, uB, n * 0.6 + dune * 0.25);
        } else {
          float n = fbm(vP * 0.012);
          float crack = smoothstep(0.02, 0.0, abs(fract(fbm(vP * 0.03) * 5.0) - 0.5) - 0.47);
          col = mix(uA, uB, n) + vec3(0.4, 0.7, 0.9) * crack * 0.35;
        }
        float fade = smoothstep(0.55, 1.0, vD / 2400.0) * uFade;
        col = siTint(col);
        gl_FragColor = vec4(mix(col, uFog, fade), 1.0);
      }`,
  });
}

function fallMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`uniform float uTime; varying vec2 vUv;
      void main(){
        float s = fract(vUv.y * 6.0 + uTime * 1.4 + sin(vUv.x * 40.0) * 0.08);
        float streak = smoothstep(0.2, 0.9, s) * (0.6 + 0.4 * sin(vUv.x * 63.0));
        float edge = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
        float fade = smoothstep(0.0, 0.35, vUv.y);
        vec3 col = mix(vec3(0.62, 0.84, 0.98), vec3(1.0), streak);
        gl_FragColor = vec4(col, (0.45 + 0.45 * streak) * edge * fade);
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
}

export class BoardDecor {
  readonly group = new THREE.Group();
  private mats: (THREE.ShaderMaterial)[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private other: THREE.Material[] = [];

  constructor(kind: SiMapKind, look: IsleLook, R: number, islands: SiIsland[], seed: number, low: boolean, U: ZoneUniforms, seaR = 2600) {
    const sea = new THREE.Mesh(new THREE.CircleGeometry(seaR, 64), seaMaterial(kind, look, U));
    sea.geometry.rotateX(-Math.PI / 2);
    sea.position.y = look.seaY - (kind === 'desert-mesa' ? 2 : 0);
    this.geos.push(sea.geometry); this.mats.push(sea.material as THREE.ShaderMaterial);
    this.group.add(sea);
    const rnd = seeded(seed ^ 0x5eed);
    const solid = new Parts();
    if (kind === 'sky-archipelago') {
      // waterfalls off the rims of the bigger islands
      const fm = fallMaterial();
      this.mats.push(fm);
      for (const isl of islands) {
        if (isl.r < 14 || rnd() < 0.35) continue;
        const a = rnd() * Math.PI * 2, w = 3 + rnd() * 4, h = isl.y - look.seaY + 4;
        const g = new THREE.PlaneGeometry(w, h, 1, 1);
        this.geos.push(g);
        const f = new THREE.Mesh(g, fm);
        f.position.set(isl.x + Math.cos(a) * (isl.r * 1.03), isl.y - h / 2 + 0.3, isl.z + Math.sin(a) * (isl.r * 1.03));
        f.rotation.y = -a + Math.PI / 2;
        f.renderOrder = 4;
        this.group.add(f);
      }
      // little floating rocks drifting round the archipelago
      for (let k = 0; k < (low ? 12 : 70); k++) {
        const a = rnd() * Math.PI * 2, d = R * (0.6 + rnd() * 0.9), s = 2 + rnd() * 7;
        solid.add(PRIM.rock(), look.cliff[1 + Math.floor(rnd() * 3)], Math.cos(a) * d, -10 - rnd() * 40, Math.sin(a) * d, rnd() * 6, s, s * 0.8, s, 0, 0, 0.2, rnd);
      }
    } else {
      // a ring of distant mesas / peaks round the board
      const count = low ? 18 : 32;
      for (let k = 0; k < count; k++) {
        const a = (k / count) * Math.PI * 2 + rnd() * 0.15, d = R * (1.06 + rnd() * 0.2), r = 14 + rnd() * 26, H = 30 + rnd() * 62;
        const nz = ringNoise(rnd, 4);
        const col = look.cliff.map((h) => new THREE.Color(h));
        const rings = kind === 'desert-mesa'
          ? [{ r: r * 0.85, y: H, color: new THREE.Color(look.top), noise: 0.08 }, { r, y: H - 2, color: col[0], noise: 0.08 }, { r: r * 1.05, y: H * 0.6, color: col[1], noise: 0.1 }, { r: r * 1.15, y: H * 0.3, color: col[2], noise: 0.12 }, { r: r * 1.4, y: 0, color: col[3], noise: 0.15 }]
          : [{ r: 0.5, y: H + 30, color: new THREE.Color('#ffffff'), noise: 0 }, { r: r * 0.45, y: H, color: new THREE.Color('#f4f8ff'), noise: 0.15 }, { r: r * 0.8, y: H * 0.6, color: col[0], noise: 0.18 }, { r: r * 1.3, y: 0, color: col[2], noise: 0.2 }];
        const g = loft(rings, 9, nz);
        g.translate(Math.cos(a) * d, look.seaY, Math.sin(a) * d);
        solid.raw(g);
        if (kind === 'desert-mesa') {
          const cap = new THREE.CircleGeometry(r * 0.86, 9); cap.rotateX(-Math.PI / 2);
          solid.add(cap, look.top, Math.cos(a) * d, look.seaY + H, Math.sin(a) * d);
        }
      }
    }
    const merged = solid.merge();
    if (merged) {
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, flatShading: true });
      this.other.push(mat); this.geos.push(merged);
      this.group.add(new THREE.Mesh(merged, mat));
    }
  }

  update(wall: number) { for (const m of this.mats) if (m.uniforms.uTime) m.uniforms.uTime.value = wall; }

  dispose() { for (const g of this.geos) g.dispose(); for (const m of this.mats) m.dispose(); for (const m of this.other) m.dispose(); }
}
