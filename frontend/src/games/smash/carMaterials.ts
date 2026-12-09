/**
 * Car materials with a shared vertex-shader DENT FIELD: four zone amounts (front/rear/left/right, straight from the
 * sim frame) crumple the body in place — inward push + noise wrinkles + faceted normals + scraped bare metal.
 * Every car material of a slot shares ONE program (customProgramCacheKey); only uniforms differ per car.
 */
import * as THREE from 'three';
import type { Livery } from '@vortrix/sim';

export interface CarUniforms {
  uDent: { value: THREE.Vector4 };
  uHalf: { value: THREE.Vector3 };
  uSeed: { value: number };
  uColA: { value: THREE.Color };
  uColB: { value: THREE.Color };
  uLivery: { value: number };
  uDirt: { value: THREE.Vector4 };  // rgb + amount
  uChar: { value: number };         // 0..1 burnt (wrecked)
  uGlow: { value: number };         // emissive multiplier (lights die when wrecked)
}

export const LIVERY_ID: Record<Livery, number> = { solid: 0, stripes: 1, flames: 2, checker: 3, camo: 4, number: 5 };

const NOISE = /* glsl */ `
float cHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float cNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(cHash(i), cHash(i + vec3(1,0,0)), f.x), mix(cHash(i + vec3(0,1,0)), cHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(cHash(i + vec3(0,0,1)), cHash(i + vec3(1,0,1)), f.x), mix(cHash(i + vec3(0,1,1)), cHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`;

const VERT_HEAD = /* glsl */ `
uniform vec4 uDent; uniform vec3 uHalf; uniform float uSeed;
varying vec3 vLocal; varying float vDentW;
${NOISE}
vec3 dentOffset(vec3 p, out float w) {
  float n = cNoise(p * 1.7 + uSeed) * 0.65 + cNoise(p * 4.1 + uSeed * 1.7) * 0.35;
  float fw = smoothstep(uHalf.x - 1.6, uHalf.x + 0.2, p.x) * uDent.x;
  float rw = smoothstep(-uHalf.x + 1.4, -uHalf.x - 0.2, p.x) * uDent.y;
  float bandL = 0.55 + 0.45 * cos(p.x * 1.1 + uSeed);
  float bandR = 0.55 + 0.45 * cos(p.x * 1.1 - uSeed);
  // sim convention: 'right' = +90deg from heading = local +Z, 'left' = local -Z
  float rtw = smoothstep(uHalf.z - 1.0, uHalf.z + 0.1, p.z) * uDent.w * bandR;
  float lw = smoothstep(-uHalf.z + 1.0, -uHalf.z - 0.1, p.z) * uDent.z * bandL;
  vec3 d = vec3(0.0);
  d.x += -fw * 0.62 * (0.45 + n) + rw * 0.5 * (0.45 + n);
  d.y += (fw + rw) * (n - 0.35) * 0.3 - (lw + rtw) * 0.06 * n;
  d.z += lw * 0.38 * (0.35 + n) - rtw * 0.38 * (0.35 + n);
  float tot = fw + rw + lw + rtw;
  d += (vec3(n, cNoise(p * 3.3 + 7.0), cNoise(p * 2.9 + 3.0)) - 0.5) * 0.16 * tot;
  w = clamp(tot * 1.6, 0.0, 1.0);
  return d;
}`;

const FRAG_HEAD = /* glsl */ `
uniform vec3 uColA; uniform vec3 uColB; uniform float uLivery; uniform vec4 uDirt; uniform float uChar; uniform float uGlow; uniform vec3 uHalf; uniform float uSeed;
varying vec3 vLocal; varying float vDentW;
${NOISE}
vec3 livery(vec3 p) {
  vec3 c = uColA;
  float L = uLivery;
  if (L > 0.5 && L < 1.5) {            // stripes: twin racing stripes + side flash
    float s = step(abs(abs(p.z) - 0.22), 0.11);
    float side = step(abs(p.y - uHalf.y * 0.52 + p.x * 0.05), 0.07) * step(uHalf.z * 0.75, abs(p.z));
    c = mix(c, uColB, max(s * step(uHalf.y * 0.62, p.y), side));
  } else if (L > 1.5 && L < 2.5) {     // flames licking back from the nose
    float n = cNoise(vec3(p.x * 2.2, p.y * 5.0, p.z * 0.5) + uSeed);
    float f = smoothstep(0.0, 0.9, (p.x + uHalf.x * 0.2) / uHalf.x + (n - 0.5) * 0.9 - abs(p.y - uHalf.y * 0.45) * 1.4);
    c = mix(c, mix(uColB, vec3(1.0, 0.75, 0.2), smoothstep(0.6, 1.0, f) * 0.6), step(0.35, f));
  } else if (L > 2.5 && L < 3.5) {     // checker on the rear half + roof
    float k = mod(floor(p.x * 3.5) + floor(p.z * 3.5) + floor(p.y * 3.5), 2.0);
    c = mix(c, uColB, k * step(p.x, -0.2));
  } else if (L > 3.5 && L < 4.5) {     // digital camo
    float n = cNoise(floor(p * 4.0) + uSeed) * 0.6 + cNoise(floor(p * 1.6) + uSeed) * 0.4;
    c = mix(c, uColB, step(0.58, n));
    c = mix(c, c * 0.45, step(0.78, cNoise(floor(p * 2.5) + 3.0)));
  } else if (L > 4.5) {                // roundel numbers on the doors + roof
    float d = length(vec2(p.x + 0.15, p.y - uHalf.y * 0.5));
    float ring = step(abs(d - 0.36), 0.05) * step(uHalf.z * 0.8, abs(p.z));
    float disc = step(d, 0.3) * step(uHalf.z * 0.8, abs(p.z));
    c = mix(c, uColB, max(ring, disc * 0.85));
    c = mix(c, uColB, step(abs(p.x), 0.18) * step(uHalf.y * 0.9, p.y));
  }
  return c;
}`;

/** base colour post-process shared by all opaque slots: dirt, scrapes in dents, charring */
const SURFACE = /* glsl */ `
  float dn = cNoise(vLocal * 3.0 + uSeed) * 0.6 + cNoise(vLocal * 9.0) * 0.4;
  float low = 1.0 - smoothstep(0.25, 1.15, vLocal.y);
  float dirtM = clamp(uDirt.w * (low * 1.1 + dn * 0.55 - 0.25), 0.0, 1.0);
  dirtM = smoothstep(0.25, 0.6, dirtM);
  diffuseColor.rgb = mix(diffuseColor.rgb, uDirt.rgb, dirtM * 0.92);
  float scrape = smoothstep(0.25, 0.75, vDentW * (0.6 + dn));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.42, 0.44) * (0.6 + dn * 0.6), scrape * 0.75);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.025, 0.02) + dn * 0.04, uChar * (0.65 + dn * 0.35));
`;

function patch(mat: THREE.Material, u: CarUniforms, slot: 'paint' | 'trim' | 'glass' | 'light') {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_HEAD}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  vLocal = transformed;
  float dentW;
  transformed += dentOffset(transformed, dentW);
  vDentW = dentW;`);
    let fs = sh.fragmentShader.replace('#include <common>', `#include <common>\n${FRAG_HEAD}`);
    if (slot === 'paint') fs = fs.replace('#include <color_fragment>', `#include <color_fragment>\n  diffuseColor.rgb = livery(vLocal);\n${SURFACE}`);
    else if (slot === 'trim' || slot === 'glass') fs = fs.replace('#include <color_fragment>', `#include <color_fragment>\n${SURFACE}`);
    if (slot !== 'light') {
      fs = fs.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  { float dn2 = cNoise(vLocal * 3.0 + uSeed); float low2 = 1.0 - smoothstep(0.25, 1.15, vLocal.y);
    roughnessFactor = mix(roughnessFactor, 0.95, clamp(uDirt.w * (low2 * 1.1 + dn2 * 0.5 - 0.3), 0.0, 1.0));
    roughnessFactor = mix(roughnessFactor, 0.9, uChar); }`);
      fs = fs.replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
  metalnessFactor = mix(metalnessFactor, 0.85, smoothstep(0.3, 0.8, vDentW)) * (1.0 - uChar * 0.7);`);
      // crumpled metal reads as facets: blend toward the screen-space face normal where dented
      fs = fs.replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
  { vec3 fdx = dFdx(vViewPosition); vec3 fdy = dFdy(vViewPosition); vec3 fn = normalize(cross(fdx, fdy));
    normal = normalize(mix(normal, fn, smoothstep(0.3, 0.85, vDentW) * 0.85)); }`);
    } else {
      fs = fs.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n  totalEmissiveRadiance *= uGlow * (1.0 - smoothstep(0.35, 0.7, vDentW) * 0.85);`);
    }
    sh.fragmentShader = fs;
  };
  mat.customProgramCacheKey = () => `axion-car-${slot}-v2`;
}

export interface CarMaterials { paint: THREE.MeshPhysicalMaterial; trim: THREE.MeshStandardMaterial; glass: THREE.MeshPhysicalMaterial; lights: THREE.MeshStandardMaterial; tail: THREE.MeshStandardMaterial; uniforms: CarUniforms }

export function makeCarMaterials(o: { primary: string; secondary: string; livery: Livery; seed: number; half: THREE.Vector3; dirt: THREE.Color; dirtAmount: number; headColor?: string }): CarMaterials {
  const uniforms: CarUniforms = {
    uDent: { value: new THREE.Vector4() }, uHalf: { value: o.half.clone() }, uSeed: { value: o.seed },
    uColA: { value: new THREE.Color(o.primary) }, uColB: { value: new THREE.Color(o.secondary) }, uLivery: { value: LIVERY_ID[o.livery] ?? 0 },
    uDirt: { value: new THREE.Vector4(o.dirt.r, o.dirt.g, o.dirt.b, o.dirtAmount) }, uChar: { value: 0 }, uGlow: { value: 1 },
  };
  const paint = new THREE.MeshPhysicalMaterial({ color: o.primary, metalness: 0.3, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 1.25 });
  const trim = new THREE.MeshStandardMaterial({ color: '#23262c', metalness: 0.75, roughness: 0.42, envMapIntensity: 0.9 });
  const glass = new THREE.MeshPhysicalMaterial({ color: '#06080c', metalness: 0.2, roughness: 0.06, clearcoat: 1, envMapIntensity: 1.6 });
  const lights = new THREE.MeshStandardMaterial({ color: '#0a0a0a', emissive: new THREE.Color(o.headColor ?? '#cfe6ff'), emissiveIntensity: 5, toneMapped: false });
  const tail = new THREE.MeshStandardMaterial({ color: '#0a0a0a', emissive: new THREE.Color('#ff1a2a'), emissiveIntensity: 4, toneMapped: false });
  patch(paint, uniforms, 'paint'); patch(trim, uniforms, 'trim'); patch(glass, uniforms, 'glass'); patch(lights, uniforms, 'light'); patch(tail, uniforms, 'light');
  return { paint, trim, glass, lights, tail, uniforms };
}
