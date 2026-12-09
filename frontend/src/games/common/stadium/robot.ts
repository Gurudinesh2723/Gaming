/**
 * Robot spectator: one merged geometry holding every body variant (three head types, antenna, light stick, sign).
 * Per instance attributes pick the variant and the vertex shader collapses the parts that are not used, so the
 * whole audience is ONE draw call per detail level. All motion (idle look around, lean in, cheer, clap, gasp,
 * standing ovation, stadium wave) is computed in the vertex shader from a handful of uniforms: zero CPU per robot.
 *
 * Vertex attribute aPart = (part, mask, emit, tone)
 *   part: 0 legs/pelvis (static) 1 torso 2 head 3/4 left/right upper arm 5/6 left/right forearm (+hand, props)
 *   mask: 0 always, 1..3 head type, 4 antenna, 5 light stick, 6 sign
 *   emit: 0 paint, 1 visor glow (iGlow), 2 team prop glow (iTeam)
 *   tone: paint multiplier (dark joints / bright trim)
 * Instance attributes: iCfg = (headType 1..3, prop 0|5|6, antenna 0|1, team -1..n), iRnd = (phase, delay, energy, shape),
 *   iGlow (visor colour), iTeam (prop colour), instanceColor (paint).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const SHOULDER_Y = 0.83, SHOULDER_X = 0.265, HIP_Y = 0.44, NECK_Y = 0.9, ELBOW_Y = SHOULDER_Y - 0.2;

function tag(g: THREE.BufferGeometry, part: number, mask: number, emit: number, tone: number) {
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { a[i * 4] = part; a[i * 4 + 1] = mask; a[i * 4 + 2] = emit; a[i * 4 + 3] = tone; }
  g.setAttribute('aPart', new THREE.BufferAttribute(a, 4));
  return g;
}

const geoCache = new Map<string, THREE.BufferGeometry>();

/** hi = near rows (rounder heads, chest light), lo = far rows (~45% of the vertices) */
export function robotGeometry(detail: 'hi' | 'lo'): THREE.BufferGeometry {
  const hit = geoCache.get(detail);
  if (hit) return hit;
  const hi = detail === 'hi';
  const parts: THREE.BufferGeometry[] = [];
  if (!hi) return finish(detail, loParts(parts));
  const seg = 7;
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; };
  const cyl = (rt: number, rb: number, h: number, s: number, x: number, y: number, z: number, open = false) => { const g = new THREE.CylinderGeometry(rt, rb, h, s, 1, open); g.translate(x, y, z); return g; };
  const sph = (r: number, w: number, h: number, x: number, y: number, z: number) => { const g = new THREE.SphereGeometry(r, w, h); g.translate(x, y, z); return g; };

  // legs + pelvis (static; mostly hidden by the row in front)
  parts.push(tag(box(0.26, 0.4, 0.12, 0, 0.2, 0.02), 0, 0, 0, 0.45));
  parts.push(tag(box(0.3, 0.14, 0.2, 0, HIP_Y, 0), 0, 0, 0, 0.6));
  // torso: tapered, slightly flattened front to back
  const torso = cyl(0.205, 0.15, 0.36, seg, 0, 0, 0); torso.scale(1, 1, 0.75); torso.translate(0, 0.66, 0);
  parts.push(tag(torso, 1, 0, 0, 1));
  if (hi) parts.push(tag(box(0.15, 0.028, 0.02, 0, 0.74, 0.128), 1, 0, 1, 1));
  for (const s of [-1, 1]) parts.push(tag(box(0.14, 0.09, 0.16, s * 0.22, SHOULDER_Y + 0.01, 0), 1, 0, 0, 1.3));
  // neck
  parts.push(tag(cyl(0.04, 0.045, 0.1, 5, 0, NECK_Y, 0, true), 2, 0, 0, 0.35));
  // head A: rounded helmet with wrap visor
  const ha = sph(0.152, seg, hi ? 5 : 4, 0, 0, 0); ha.scale(1.05, 0.9, 0.95); ha.translate(0, 1.0, 0);
  parts.push(tag(ha, 2, 1, 0, 1.1));
  const va = new THREE.CylinderGeometry(0.158, 0.158, 0.058, hi ? 6 : 4, 1, true, -0.95, 1.9); va.scale(1.05, 1, 0.97); va.translate(0, 1.01, 0);
  parts.push(tag(va, 2, 1, 1, 1));
  // head B: boxy unit with a slit visor
  parts.push(tag(box(0.29, 0.22, 0.24, 0, 1.01, 0), 2, 2, 0, 1));
  parts.push(tag(box(0.25, 0.055, 0.02, 0, 1.025, 0.122), 2, 2, 1, 1));
  // head C: tall cylinder with one round lens
  parts.push(tag(cyl(0.115, 0.125, 0.25, seg, 0, 1.03, 0), 2, 3, 0, 0.95));
  const lens = new THREE.CircleGeometry(0.05, hi ? 8 : 6); lens.translate(0, 1.05, 0.128);
  parts.push(tag(lens, 2, 3, 1, 1));
  // antenna with glowing tip
  parts.push(tag(cyl(0.012, 0.012, 0.17, 3, 0.07, 1.19, 0, true), 2, 4, 0, 0.4));
  parts.push(tag(sph(0.03, 4, 2, 0.07, 1.285, 0), 2, 4, 1, 1));
  // arms: upper arm (part 3/4) from the shoulder, forearm + hand (part 5/6) bends at the elbow
  const as = hi ? 5 : 4;
  for (const s of [-1, 1]) {
    const up = s < 0 ? 3 : 4, fo = s < 0 ? 5 : 6;
    parts.push(tag(cyl(0.048, 0.042, 0.2, as, s * SHOULDER_X, SHOULDER_Y - 0.1, 0, true), up, 0, 0, 0.85));
    parts.push(tag(sph(0.047, as, 3, s * SHOULDER_X, ELBOW_Y, 0), up, 0, 0, 0.4));
    parts.push(tag(cyl(0.04, 0.036, 0.2, as, s * SHOULDER_X, ELBOW_Y - 0.1, 0, true), fo, 0, 0, 0.9));
    parts.push(tag(sph(0.055, as, 3, s * SHOULDER_X, ELBOW_Y - 0.22, 0), fo, 0, 0, 0.45));
  }
  const HAND = ELBOW_Y - 0.22;
  // light stick in the right hand, continues the forearm line
  parts.push(tag(cyl(0.022, 0.022, 0.34, 4, SHOULDER_X, HAND - 0.2, 0), 6, 5, 2, 1));
  // sign: pole + board (thin box, readable from both sides) + a dark "lettering" band
  parts.push(tag(cyl(0.012, 0.012, 0.3, 3, SHOULDER_X, HAND - 0.18, 0, true), 6, 6, 0, 0.4));
  parts.push(tag(box(0.44, 0.28, 0.02, SHOULDER_X, HAND - 0.46, 0), 6, 6, 2, 1));
  parts.push(tag(box(0.3, 0.05, 0.026, SHOULDER_X, HAND - 0.46, 0), 6, 6, 0, 0.12));

  return finish(detail, parts);
}

function finish(detail: string, parts: THREE.BufferGeometry[]) {
  for (const p of parts) for (const k of Object.keys(p.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'aPart') p.deleteAttribute(k);
  const g = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  g.computeBoundingSphere();
  geoCache.set(detail, g);
  return g;
}

/** far rows: same rig and variants, about a third of the vertices (one head shape, faceted limbs) */
function loParts(parts: THREE.BufferGeometry[]) {
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; };
  const cyl = (rt: number, rb: number, h: number, s: number, x: number, y: number, z: number, open = true) => { const g = new THREE.CylinderGeometry(rt, rb, h, s, 1, open); g.translate(x, y, z); return g; };
  parts.push(tag(box(0.28, 0.5, 0.18, 0, 0.27, 0.01), 0, 0, 0, 0.5));
  const torso = cyl(0.21, 0.15, 0.38, 5, 0, 0, 0, false); torso.scale(1, 1, 0.75); torso.translate(0, 0.66, 0);
  parts.push(tag(torso, 1, 0, 0, 1));
  parts.push(tag(box(0.27, 0.21, 0.23, 0, 1.0, 0), 2, 0, 0, 1.05));
  const visor = new THREE.PlaneGeometry(0.23, 0.06); visor.translate(0, 1.02, 0.118);
  parts.push(tag(visor, 2, 0, 1, 1));
  parts.push(tag(cyl(0.014, 0.014, 0.2, 3, 0.07, 1.2, 0), 2, 4, 1, 1));
  for (const s of [-1, 1]) {
    parts.push(tag(cyl(0.05, 0.045, 0.22, 3, s * SHOULDER_X, SHOULDER_Y - 0.1, 0), s < 0 ? 3 : 4, 0, 0, 0.85));
    parts.push(tag(cyl(0.045, 0.05, 0.25, 3, s * SHOULDER_X, ELBOW_Y - 0.12, 0, false), s < 0 ? 5 : 6, 0, 0, 0.7));
  }
  const HAND = ELBOW_Y - 0.22;
  parts.push(tag(cyl(0.024, 0.024, 0.34, 3, SHOULDER_X, HAND - 0.2, 0), 6, 5, 2, 1));
  parts.push(tag(box(0.44, 0.28, 0.02, SHOULDER_X, HAND - 0.46, 0), 6, 6, 2, 1));
  return parts;
}

export interface CrowdUniforms {
  uTime: { value: number };
  uTension: { value: number };
  uCheer: { value: THREE.Vector4 };
  uGasp: { value: THREE.Vector4 };
  uClap: { value: THREE.Vector4 };
  uVic: { value: THREE.Vector4 };
  uWave: { value: THREE.Vector4 };
  uGlowI: { value: number };
  uAmbient: { value: number };
  uRim: { value: THREE.Color };
  uRimI: { value: number };
}

export function crowdUniforms(): CrowdUniforms {
  return {
    uTime: { value: 0 }, uTension: { value: 0 },
    uCheer: { value: new THREE.Vector4(-99, 0, -1, 0) }, uGasp: { value: new THREE.Vector4(-99, 0, -1, 0) },
    uClap: { value: new THREE.Vector4(-99, 0, 2, -1) }, uVic: { value: new THREE.Vector4(-99, 0, -1, 6) },
    uWave: { value: new THREE.Vector4(-99, 0, 1.2, 0) },
    uGlowI: { value: 2.2 }, uAmbient: { value: 0.2 }, uRim: { value: new THREE.Color('#8aa8ff') }, uRimI: { value: 0.5 },
  };
}

const VERT_PARS = /* glsl */`
attribute vec4 aPart;
attribute vec4 iCfg;
attribute vec4 iRnd;
attribute vec3 iGlow;
attribute vec3 iTeam;
uniform float uTime, uTension, uGlowI;
uniform vec4 uCheer, uGasp, uClap, uVic, uWave;
varying vec3 vEmit;
float envl(float t, float a, float h, float r) {
  if (t <= 0.0) return 0.0;
  float k = t < a ? t / a : (t < a + h ? 1.0 : max(0.0, 1.0 - (t - a - h) / r));
  return k * k * (3.0 - 2.0 * k);
}
vec3 rX(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x, v.y * c - v.z * s, v.y * s + v.z * c); }
vec3 rY(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c); }
vec3 rZ(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x * c - v.y * s, v.x * s + v.y * c, v.z); }
float sideK(float side, float team) { return side < 0.0 ? 1.0 : (team < 0.0 ? 0.6 : (abs(team - side) < 0.5 ? 1.0 : 0.0)); }
`;

const VERT_POSE = /* glsl */`
vec3 posedPos;
{
  float ph = iRnd.x, dly = iRnd.y, en = iRnd.z, shp = iRnd.w;
  float team = iCfg.w;
  float part = aPart.x, mask = aPart.y;
  float T = uTime;
  bool show = mask < 0.5 || (mask < 3.5 ? abs(mask - iCfg.x) < 0.5 : (mask < 4.5 ? iCfg.z > 0.5 : abs(mask - iCfg.y) < 0.5));
  vEmit = vec3(0.0);
  posedPos = vec3(0.0);
  // unused variant parts collapse to a point and skip all the maths (branch is coherent per part)
  if (show) {

  // ---- reaction envelopes, each robot with its own delay and temperament
  float cheer = uCheer.y * envl(T - uCheer.x - dly, 0.16, 0.6 + ph * 0.8 + uCheer.w, 1.4) * sideK(uCheer.z, team) * en;
  float gasp = uGasp.y * envl(T - uGasp.x - dly * 0.5, 0.08, 0.35 + ph * 0.3, 1.0) * en;
  float clap = uClap.y * envl(T - uClap.x - dly, 0.3, uClap.z, 1.3) * sideK(uClap.w, team);
  float vAll = uVic.y * envl(T - uVic.x - dly * 1.6, 0.5, uVic.w + ph * 1.5, 2.6);
  float fav = sideK(uVic.z, team);
  float vic = vAll * fav;
  float sad = vAll * (1.0 - fav);
  float ten = clamp(uTension * (0.55 + 0.45 * en), 0.0, 1.0);
  vec2 ip = vec2(instanceMatrix[3].x, instanceMatrix[3].z);
  float ang = atan(ip.y, ip.x);
  float wAmp = uWave.y * envl(T - uWave.x, 0.6, 9.0, 1.2);
  float wPos = mod((T - uWave.x) * uWave.z, 6.2831853) - 3.1415927;
  float wd = abs(atan(sin(ang - wPos), cos(ang - wPos)));
  float wave = wAmp * smoothstep(0.5, 0.05, wd);

  float focus = clamp(ten * 1.4 + cheer + gasp + clap + vAll + wave, 0.0, 1.0);
  float hype = clamp(cheer * 1.3 + vic * 1.2 + wave, 0.0, 1.0);
  float stand = clamp(max(max(cheer * 1.5, vic * 1.8), max(wave * 1.2, gasp * 0.6)) + ten * 0.1, 0.0, 1.0);

  // ---- idle life: look around, sway, breathe, occasional fidget
  float yaw = sin(T * (0.33 + 0.25 * ph) + ph * 31.0) * 0.5 * (0.5 + 0.5 * sin(T * 0.11 + ph * 17.0)) * (1.0 - 0.85 * focus);
  float hPitch = sin(T * 0.23 + ph * 9.0) * 0.08 - hype * 0.3 + sad * 0.55 + ten * 0.1;
  float fid = smoothstep(0.9, 1.0, sin(T * (0.13 + 0.08 * en) + ph * 40.0)) * (1.0 - focus);
  float lean = ten * 0.3 - gasp * 0.25 + sad * 0.28 + sin(T * 0.4 + ph * 4.0) * 0.03 - stand * 0.04;
  float roll = sin(T * (0.5 + 0.3 * en) + ph * 12.0) * 0.04 + hype * 0.09 * sin(T * 5.0 + ph * 9.0);
  float jump = abs(sin(T * (5.2 + 2.0 * en) + ph * 20.0)) * 0.11 * clamp(cheer * 1.2 + vic * 0.9 + wave * 0.5, 0.0, 1.0);
  vec3 p = position;
  vec3 nrm = objectNormal;
  if (part > 2.5) {
    float hasProp = step(4.5, iCfg.y);

    // ---- arm poses, blended by priority. per arm: pitch (forward/up at the shoulder), roll (outward),
    // yaw (swing the forearm inward), elbow (bend forward)
    vec4 aL = vec4(0.1 + sin(T * 0.7 + ph * 5.0) * 0.05, 0.1, 0.12, 0.35 + 0.1 * sin(T * 0.5 + ph * 3.0));
    vec4 aR = vec4(0.1 + sin(T * 0.6 + ph * 7.0) * 0.05, 0.1, 0.12, 0.35);
    aR = mix(aR, vec4(0.35, 0.05, 0.1, 1.25), hasProp);
    // idle fidget: scratch the head / tap the antenna
    aR = mix(aR, vec4(2.1 + 0.15 * sin(T * 3.0 + ph * 5.0), -0.25, 0.2, 1.7), fid);
    // tension: hands together in front, forearms up
    aL = mix(aL, vec4(0.45, -0.05, 0.62, 1.45), ten);
    aR = mix(aR, mix(vec4(0.45, -0.05, 0.62, 1.45), vec4(0.9, 0.15 + 0.25 * sin(T * 3.0 + ph * 8.0), 0.0, 0.9), hasProp), ten);
    // clapping (also half of the ovation and polite applause from some of the losing side)
    float vMode = step(0.42, fract(ph * 7.31 + floor(T / 2.6 + ph * 3.0) * 0.618));
    float cw = clamp(clap + vic * (1.0 - vMode) + sad * step(0.75, ph) * 0.7, 0.0, 1.0);
    float co = 0.5 + 0.5 * sin(T * (20.0 + 7.0 * en) + ph * 10.0);
    float cHigh = step(0.6, fract(ph * 3.7)) * clamp(vic + clap * 0.5, 0.0, 1.0); // some clap above the head
    vec4 clapP = vec4(mix(0.55, 2.3, cHigh), -0.05, 0.5 + 0.42 * co, mix(1.35, 0.7, cHigh));
    aL = mix(aL, clapP, cw); aR = mix(aR, clapP, cw);
    // cheering: arms up and pumping, prop holders wave wide
    float chw = clamp(cheer * 1.3 + vic * vMode + wave, 0.0, 1.0);
    float pump = sin(T * (6.5 + en * 2.0) + ph * 8.0);
    aL = mix(aL, vec4(2.75 + 0.22 * pump, 0.32 + 0.15 * pump, 0.0, 0.25 + 0.3 * max(pump, 0.0)), chw);
    aR = mix(aR, vec4(2.75 - 0.22 * pump, 0.32 + mix(0.15, 0.55, hasProp) * sin(T * 4.0 + ph * 3.0), 0.0, 0.25 + 0.3 * max(-pump, 0.0)), chw);
    // gasp: hands fly to the head
    float gw = clamp(gasp * 1.4, 0.0, 1.0);
    vec4 hoh = vec4(2.55, -0.05, 0.35, 2.05);
    aL = mix(aL, hoh, gw); aR = mix(aR, hoh, gw);
    // losing side: slumped, arms limp or hands on the head
    float sw = clamp(sad * 1.2, 0.0, 1.0) * step(ph, 0.75);
    vec4 slump = mix(vec4(0.05, 0.05, 0.1, 0.2), hoh, step(0.4, ph));
    aL = mix(aL, slump, sw); aR = mix(aR, slump, sw);


    float s = (part < 3.5 || (part > 4.5 && part < 5.5)) ? -1.0 : 1.0;
    vec4 A = s < 0.0 ? aL : aR;
    vec3 sh = vec3(s * ${SHOULDER_X.toFixed(3)}, ${SHOULDER_Y.toFixed(3)}, 0.0);
    if (part > 4.5) {
      vec3 el = vec3(sh.x, ${ELBOW_Y.toFixed(3)}, 0.0);
      p = rX(p - el, -A.w) + el;
      nrm = rX(nrm, -A.w);
    }
    p = rX(rY(rZ(p - sh, s * A.y), -s * A.z), -A.x) + sh;
    nrm = rX(rY(rZ(nrm, s * A.y), -s * A.z), -A.x);
  } else if (part > 1.5) {
    vec3 nk = vec3(0.0, ${NECK_Y.toFixed(3)}, 0.0);
    p = rX(rY(p - nk, yaw), hPitch) + nk;
    nrm = rX(rY(nrm, yaw), hPitch);
  }
  if (part > 0.5) {
    vec3 hp = vec3(0.0, ${HIP_Y.toFixed(3)}, 0.0);
    p = rZ(rX(p - hp, lean), roll) + hp;
    nrm = rZ(rX(nrm, lean), roll);
  }
  p.y += -0.2 * (1.0 - stand) + jump + sin(T * 1.7 + ph * 6.0) * 0.006;
  p.xz *= mix(0.88, 1.16, shp);
  p.y *= mix(0.92, 1.1, fract(shp * 7.0));
  posedPos = p;
  objectNormal = nrm;

  // emissive: visors flicker gently, props flare with the crowd
  float em = aPart.z;
  if (em > 0.5 && em < 1.5) vEmit = iGlow * uGlowI * (0.75 + 0.15 * sin(T * 2.0 + ph * 30.0) + 0.5 * focus);
  else if (em > 1.5) vEmit = iTeam * uGlowI * (0.55 + 1.1 * clamp(hype + clap * 0.4 + ten * 0.3, 0.0, 1.0));
  }
}
`;

const FRAG_PARS = /* glsl */`
varying vec3 vEmit;
uniform vec3 uRim;
uniform float uRimI, uAmbient;
`;
const FRAG_EMIT = /* glsl */`
#include <emissivemap_fragment>
{
  float fres = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.5);
  totalEmissiveRadiance += vEmit + uRim * (fres * uRimI) + diffuseColor.rgb * uAmbient;
}
`;

export function crowdMaterial(u: CrowdUniforms, lite: boolean) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: lite ? 0.3 : 0.55, envMapIntensity: 0.8 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <color_vertex>', `#include <color_vertex>\n#ifdef USE_INSTANCING_COLOR\nvColor.xyz *= aPart.z > 0.5 ? 0.12 : aPart.w;\n#endif`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${VERT_POSE}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = posedPos;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <emissivemap_fragment>', FRAG_EMIT);
  };
  mat.customProgramCacheKey = () => 'sax-robot-crowd-v1';
  return mat;
}
