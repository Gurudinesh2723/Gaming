/**
 * Storm Isle sky: a gradient dome with a sun glow and drifting high cloud streaks, stars and a rippling aurora over the
 * Frozen Peaks Citadel. It follows the camera, so it never clips; its look switches with the stage's archipelago.
 * Also applies the scene fog, background and light rig of the look.
 */
import * as THREE from 'three';
import type { IsleLook } from './looks';

export interface SceneLights { amb: THREE.AmbientLight; key: THREE.DirectionalLight; fill: THREE.DirectionalLight; hemi: THREE.HemisphereLight }

export function makeLights(): SceneLights {
  const amb = new THREE.AmbientLight('#ffffff', 0.5);
  const key = new THREE.DirectionalLight('#ffffff', 2);
  const fill = new THREE.DirectionalLight('#9fc8ff', 0.5);
  fill.position.set(-300, 200, -400);
  const hemi = new THREE.HemisphereLight('#ffffff', '#404040', 0.6);
  return { amb, key, fill, hemi };
}

export function applyLook(scene: THREE.Scene, L: SceneLights, k: IsleLook) {
  scene.background = new THREE.Color(k.sky.horizon);
  scene.fog = new THREE.Fog(k.fog, k.fogNear, k.fogFar);
  L.amb.color.set(k.ambColor); L.amb.intensity = k.amb;
  L.key.color.set(k.keyColor); L.key.intensity = k.key; L.key.position.set(...k.keyPos);
  L.hemi.color.set(k.hemiTop); L.hemi.groundColor.set(k.hemiBottom); L.hemi.intensity = k.hemi;
}

export class SkyDome {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  constructor() {
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uTop: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uBot: { value: new THREE.Color() }, uSun: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0.5, 0.6, 0.3).normalize() }, uTime: { value: 0 }, uAurora: { value: 0 }, uStars: { value: 0 },
      },
      vertexShader: /* glsl */`varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: /* glsl */`uniform vec3 uTop; uniform vec3 uHor; uniform vec3 uBot; uniform vec3 uSun; uniform vec3 uSunDir; uniform float uTime; uniform float uAurora; uniform float uStars; varying vec3 vD;
        float h31(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
        void main(){
          float y = vD.y;
          vec3 col = y > 0.0 ? mix(uHor, uTop, pow(smoothstep(0.0, 0.75, y), 0.7)) : mix(uHor, uBot, smoothstep(0.0, -0.3, y));
          float sd = max(0.0, dot(vD, uSunDir));
          col += uSun * (pow(sd, 600.0) * 3.0 + pow(sd, 12.0) * 0.35);
          vec2 cp = vD.xz / max(0.08, y + 0.15);
          float cl = vn(cp * 1.4 + vec2(uTime * 0.01, 0.0)) * vn(cp * 3.1 - vec2(0.0, uTime * 0.007));
          col = mix(col, mix(uHor, vec3(1.0), 0.6), smoothstep(0.25, 0.6, cl) * smoothstep(0.02, 0.25, y) * (1.0 - uStars) * 0.5);
          if (uStars > 0.0) { vec3 q = floor(vD * 340.0); float s = step(0.997, h31(q)); col += vec3(s) * uStars * smoothstep(0.05, 0.4, y); }
          if (uAurora > 0.0) {
            float a = atan(vD.x, vD.z);
            float band = sin(a * 3.0 + uTime * 0.12 + sin(a * 7.0 + uTime * 0.2) * 0.6);
            float h = smoothstep(0.12, 0.3, y) * smoothstep(0.75, 0.35, y);
            float curtain = pow(max(0.0, 1.0 - abs(y - 0.32 - band * 0.08) * 7.0), 2.0) * (0.6 + 0.4 * vn(vec2(a * 18.0, uTime * 0.4)));
            col += mix(vec3(0.2, 1.0, 0.6), vec3(0.6, 0.4, 1.0), smoothstep(0.25, 0.45, y)) * curtain * h * uAurora * 1.3;
          }
          gl_FragColor = vec4(col, 1.0);
        }`,
      side: THREE.BackSide, depthWrite: false, fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }
  setLook(k: IsleLook, kind: string) {
    const u = this.mat.uniforms;
    u.uTop.value.set(k.sky.top); u.uHor.value.set(k.sky.horizon); u.uBot.value.set(k.sky.bottom); u.uSun.value.set(k.sky.sun);
    u.uSunDir.value.set(...k.keyPos).normalize();
    u.uAurora.value = kind === 'frozen-citadel' ? 1 : 0;
    u.uStars.value = kind === 'frozen-citadel' ? 1 : 0;
  }
  update(camera: THREE.Camera, wall: number) { this.mesh.position.copy(camera.position); this.mat.uniforms.uTime.value = wall; }
  dispose() { this.mesh.geometry.dispose(); this.mat.dispose(); }
}
