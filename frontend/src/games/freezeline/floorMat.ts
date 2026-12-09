/**
 * Freeze Line field floor: one procedural shader per stage (field metres: z along the run, x across).
 * Neon: wet asphalt with glowing crosswalk bands. Cherry: stone flags with petal drifts. Salt: cracked white salt
 * polygons. Orbital: deck plates with guide lights. Start and finish lines and distance ticks on every stage.
 */
import * as THREE from 'three';
import type { FlStageKind } from '@vortrix/sim';
import { LOOKS } from './looks';

const VERT = /* glsl */ `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const NOISE = /* glsl */ `
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*vn(p); p*=2.03; a*=0.5; } return s; }
vec2 vor(vec2 p){ vec2 i=floor(p), f=fract(p); float d1=8.0, d2=8.0; for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y); vec2 o=vec2(h21(i+g), h21(i+g+17.0)); float d=length(g+o-f); if(d<d1){d2=d1;d1=d;} else if(d<d2) d2=d; } return vec2(d1,d2); }`;

const BODY: Record<FlStageKind, string> = {
  neon: `
    float wet = smoothstep(0.45, 0.7, fbm(p * 0.12));
    col = uBase * (0.8 + 0.4 * vn(p * 3.0)) + vec3(0.02, 0.01, 0.04) * wet;
    float band = step(0.5, fract(p.y * 0.5)) * (1.0 - step(2.2, mod(p.x + 4.0, 11.0)));
    col += uA * band * 0.10 * (0.6 + 0.4 * sin(uTime * 2.0 + p.x * 0.3));
    float lane = smoothstep(0.47, 0.495, abs(fract(p.y / 6.0) - 0.5));
    col += uB * lane * 0.25;
    col += mix(uA, uB, 0.5 + 0.5 * sin(p.x * 0.05 + uTime * 0.4)) * wet * 0.07;`,
  cherry: `
    vec2 q = p / vec2(1.6, 1.1); q.x += step(1.0, mod(floor(q.y), 2.0)) * 0.5;
    vec2 g = abs(fract(q) - 0.5);
    float joint = smoothstep(0.46, 0.5, max(g.x, g.y));
    float tone = 0.85 + 0.3 * h21(floor(q));
    col = uBase * tone * (0.9 + 0.2 * fbm(p * 1.5)) * (1.0 - joint * 0.35);
    col = mix(col, uB * 0.75, joint * smoothstep(0.5, 0.8, fbm(p * 0.7)) * 0.6);
    float petal = smoothstep(0.82, 0.9, vn(p * 4.0 + 7.0)) * 0.6;
    col = mix(col, uA, petal * 0.5);`,
  salt: `
    vec2 v = vor(p * 0.55);
    float crack = 1.0 - smoothstep(0.0, 0.06, v.y - v.x);
    col = uBase * (0.94 + 0.08 * fbm(p * 0.8));
    col *= 1.0 - crack * 0.22;
    col += vec3(0.05) * smoothstep(0.6, 0.9, vn(p * 6.0));
    col += uB * 0.04 * sin(p.x * 0.4 + uTime * 3.0) * smoothstep(20.0, 60.0, length(vW.xz));`,
  orbital: `
    vec2 q = p / 3.0; vec2 g = abs(fract(q) - 0.5);
    float seam = smoothstep(0.47, 0.5, max(g.x, g.y));
    col = uBase * (0.85 + 0.25 * h21(floor(q))) * (1.0 - seam * 0.5);
    vec2 r = abs(fract(p / 0.5) - 0.5);
    col += vec3(0.02) * step(0.42, max(r.x, r.y));
    float guide = smoothstep(0.45, 0.49, abs(fract(p.y / 4.0) - 0.5)) * step(0.5, fract(p.x * 0.5 - uTime * 1.5));
    col += uA * guide * 0.4;`,
};

export function floorMaterial(kind: FlStageKind, L: number, W: number) {
  const lk = LOOKS[kind];
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uL: { value: L }, uW: { value: W }, uMid: { value: L / 2 },
      uBase: { value: new THREE.Color(lk.floor[0]) }, uLine: { value: new THREE.Color(lk.floor[1]) },
      uA: { value: new THREE.Color(lk.floor[2]) }, uB: { value: new THREE.Color(lk.floor[3]) }, uLight: { value: new THREE.Color('#3df58a') },
    },
    vertexShader: VERT,
    fragmentShader: /* glsl */ `uniform float uTime, uL, uW, uMid; uniform vec3 uBase, uLine, uA, uB, uLight; varying vec3 vW; ${NOISE}
      void main(){
        vec2 p = vec2(vW.x + uMid, vW.z); // field metres: p.x = z along the run, p.y = x across
        vec3 col = uBase;
        ${BODY[kind]}
        float inField = step(abs(p.y), uW * 0.5) * step(-3.0, p.x) * step(p.x, uL + 6.0);
        float edge = (1.0 - smoothstep(0.0, 0.12, abs(abs(p.y) - uW * 0.5))) * step(-3.0, p.x) * step(p.x, uL + 6.0);
        col += uLine * edge * 1.4;
        float start = (1.0 - smoothstep(0.0, 0.18, abs(p.x))) * inField;
        col += uLine * start * 1.2;
        float fin = (1.0 - smoothstep(0.0, 0.4, abs(p.x - uL))) * inField;
        float chk = step(0.5, fract(p.y * 0.5 + step(0.0, p.x - uL) * 0.5));
        col = mix(col, mix(vec3(0.05), vec3(1.0), chk) * 1.2 + uLight * 0.4, fin);
        float tick = smoothstep(0.49, 0.499, abs(fract(p.x / 10.0) - 0.5)) * inField * step(0.5, p.x) * step(p.x, uL - 0.5);
        col += uLine * tick * 0.25;
        col = mix(col * 0.55, col, inField * 0.6 + 0.4);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
