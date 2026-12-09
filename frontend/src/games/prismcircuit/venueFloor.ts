/**
 * Prism Circuit reactive arena floors, one design per stage, all on one shader time base:
 * - Neon Oval: a black mirror with a synthwave grid that scrolls toward the hub, radial light spokes and sunset bands.
 * - Figure Eight: a wet rooftop of puddles with rain rings, painted road dashes and helipad circles.
 * - Triple Ring: a holo floor of slow concentric rings and hex cells breathing in violet and gold.
 * Every floor answers the race: uRip holds up to four world space rings (bumps, finishes, finish opens) that sweep out
 * over the floor, and uBeat swells the whole floor with the crowd's tension.
 */
import * as THREE from 'three';
import type { PrismKind } from '@vortrix/sim';

const VERT = /* glsl */ `varying vec3 vW;
void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const NOISE = /* glsl */ `
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*vn(p); p*=2.03; a*=0.5; } return s; }`;

export const FLOOR_COLS: Record<PrismKind, [string, string]> = { oval: ['#ff3dcb', '#21e6ff'], eight: ['#21e6ff', '#3d7bff'], triple: ['#b88cff', '#ffd25a'] };

const BODY: Record<PrismKind, string> = {
  oval: `
    vec2 g = abs(fract(vec2(p.x, p.y) / 3.0 + vec2(0.0, uTime * 0.0)) - 0.5);
    float rr = fract(r / 4.0 - uTime * 0.25);
    float grid = smoothstep(0.47, 0.5, max(g.x, g.y)) * 0.6 + smoothstep(0.06, 0.0, abs(rr - 0.5) - 0.44) * 0.8;
    float spokes = smoothstep(0.97, 1.0, cos(ang * 12.0)) * 0.5;
    col += vec3(0.075, 0.06, 0.11) * fade;
    col += mix(uA, uB, 0.5 + 0.5 * sin(r * 0.05 - uTime * 0.5)) * (grid * 0.2 + spokes * 0.12) * fade;
    col += mix(uA, vec3(1.0, 0.55, 0.2), 0.5) * smoothstep(0.7, 1.0, r / uR) * 0.08;`,
  eight: `
    float pud = smoothstep(0.46, 0.62, fbm(p * 0.07 + 3.0));
    a = mix(0.86, 0.45, pud);
    col += vec3(0.02, 0.03, 0.05) * (1.0 - pud);
    vec2 c = floor(p / 3.0); vec2 f = fract(p / 3.0) - 0.5;
    float ph = fract(uTime * 0.7 + h21(c) * 7.0);
    float rl = length(f - (vec2(h21(c + 1.7), h21(c + 3.1)) - 0.5) * 0.5);
    col += vec3(0.55, 0.8, 1.0) * smoothstep(0.03, 0.0, abs(rl - ph * 0.45)) * (1.0 - ph) * step(0.35, h21(c + 9.0)) * 0.35 * fade;
    float dash = step(0.5, fract(p.x / 4.0 + uTime * 0.2)) * smoothstep(0.18, 0.0, abs(fract(p.y / 14.0) - 0.5) * 14.0 - 6.8);
    col += vec3(1.0, 0.85, 0.3) * dash * 0.06 * fade;
    float pad = smoothstep(0.2, 0.0, abs(length(mod(p, 60.0) - 30.0) - 9.0));
    col += uA * pad * 0.07 * fade;`,
  triple: `
    float rings = smoothstep(0.05, 0.0, abs(fract(r / 3.2 - uTime * 0.08) - 0.5) - 0.44);
    col += mix(uA, uB, 0.5 + 0.5 * sin(r * 0.1 + uTime * 0.4)) * rings * 0.13 * fade;
    vec2 h = vec2(p.x + p.y * 0.577, p.y * 1.155) / 4.0; vec2 hf = abs(fract(h) - 0.5);
    float hex = smoothstep(0.46, 0.5, max(hf.x, hf.y)) * (0.5 + 0.5 * sin(uTime * 0.8 + h21(floor(h)) * 6.28));
    col += uA * hex * 0.06 * fade;`,
};

export function floorMat(kind: PrismKind, R: number) {
  const [ca, cb] = FLOOR_COLS[kind];
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uR: { value: R }, uA: { value: new THREE.Color(ca) }, uB: { value: new THREE.Color(cb) }, uBeat: { value: 0 }, uRip: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) }, uRipC: { value: Array.from({ length: 4 }, () => new THREE.Color()) } },
    vertexShader: VERT,
    fragmentShader: /* glsl */ `uniform float uTime, uR, uBeat; uniform vec3 uA, uB; uniform vec4 uRip[4]; uniform vec3 uRipC[4]; varying vec3 vW; ${NOISE}
      void main(){
        vec2 p = vW.xz; float r = length(p), ang = atan(p.y, p.x);
        vec3 col = vec3(0.010, 0.012, 0.026);
        float a = 0.8;
        float fade = 1.0 - smoothstep(uR * 0.6, uR, r);
        ${BODY[kind]}
        col *= 1.0 + uBeat * 1.4;
        for (int k = 0; k < 4; k++) {
          vec4 q = uRip[k]; if (q.w <= 0.0) continue;
          float d = length(p - q.xy);
          col += uRipC[k] * smoothstep(1.4, 0.0, abs(d - q.z)) * q.w * 0.45 * fade;
        }
        float edge = smoothstep(1.4, 0.0, abs(r - uR + 0.7));
        col += mix(uA, uB, 0.5 + 0.5 * sin(ang * 4.0 - uTime)) * edge * (1.4 + uBeat);
        gl_FragColor = vec4(col, a + edge * 0.2);
      }`,
    transparent: true, depthWrite: true, toneMapped: false,
  });
}
