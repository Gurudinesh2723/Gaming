/**
 * Kart Riot arenas: four original themed battle floors built from the same KR_MAPS data the server simulates.
 *   docks    Neon Docks: wet night asphalt, shipping containers, crane towers with a gantry, neon walls
 *   quarry   Dune Quarry: rippled sand, layered sandstone mesas, boulders, sandbags, plank fence, golden hour
 *   rink     Frost Rink: glossy scratched ice with rink markings, dasher boards, glowing ice crystal pillars
 *   foundry  Sky Foundry: riveted tread plate, pumping presses, I beam girders, molten vats, conveyor belts
 * Static geometry is merged per material (one draw call each) and repeated props are instanced. Dynamic parts
 * (crates, flags, crown, ring, mines, presses, belts, boost strips) are animated from game time and events only.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { KrBox, KrCircle, KrMap, KrMapId } from '@vortrix/sim';
import { TEAM_HEX } from './frames';

export interface Look { sky: string; fog: string; amb: number; key: number; keyColor: string; rim: string; accent: string; hemiTop: string; hemiBottom: string }
export const LOOKS: Record<KrMapId, Look> = {
  docks: { sky: '#05070f', fog: '#0a0e18', amb: 0.36, key: 1.35, keyColor: '#a8bcff', rim: '#ffb020', accent: '#21e6ff', hemiTop: '#2a3a5a', hemiBottom: '#1a1410' },
  quarry: { sky: '#f0b070', fog: '#d8a878', amb: 0.42, key: 2.0, keyColor: '#ffd09a', rim: '#ff9a5a', accent: '#ffc21a', hemiTop: '#9ab8e0', hemiBottom: '#8a5a30' },
  rink: { sky: '#0e1a2a', fog: '#1a2a3c', amb: 0.36, key: 1.5, keyColor: '#eaf4ff', rim: '#7fd4ff', accent: '#9fe8ff', hemiTop: '#cfe4ff', hemiBottom: '#4a5a6a' },
  foundry: { sky: '#2a1420', fog: '#2a1418', amb: 0.45, key: 1.9, keyColor: '#ffb27a', rim: '#ff6a1c', accent: '#ff8a3a', hemiTop: '#6a5a8a', hemiBottom: '#3a1a10' },
};

export interface ArenaDyn {
  type: string;
  phase: number;
  wall: number;
  t: number;
  crateVisible: (id: number) => boolean;
  flags: { x: number; z: number; state: number }[];
  crown: { x: number; z: number; carried: boolean };
  ring: number;
  mines: { id: number; x: number; z: number; t: number }[];
}

type Disposable = { dispose(): void };
const MODE: Record<KrMapId, number> = { docks: 0, quarry: 1, rink: 2, foundry: 3 };
const MAX_MINES = 16;

/* ================================================================ floor shader (patched MeshStandardMaterial) */
const FLOOR_DECL = `
uniform float uMode; uniform vec2 uHalf; uniform float uRing; uniform float uTime; uniform vec3 uAccent;
varying vec2 vKP;
float kh(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float kn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(kh(i),kh(i+vec2(1.0,0.0)),f.x),mix(kh(i+vec2(0.0,1.0)),kh(i+vec2(1.0,1.0)),f.x),f.y); }
float kfbm(vec2 p){ return kn(p)*0.5 + kn(p*2.03)*0.25 + kn(p*4.01)*0.125 + kn(p*8.02)*0.0625; }
float kline(float d, float w){ return 1.0 - smoothstep(w*0.5, w*0.5 + 0.04, abs(d)); }
`;
const FLOOR_MAIN = `
vec2 p = vKP;
vec2 q = abs(p) - uHalf;
float edgeD = -max(q.x, q.y);
bool outside = edgeD < 0.0;
vec3 kc = vec3(0.5); float kRough = 0.8; float kMetal = 0.0; vec3 kEmit = vec3(0.0);
if (uMode < 0.5) {
  float n = kfbm(p*0.6);
  kc = vec3(0.075,0.08,0.09) * (0.75 + 0.5*n) + vec3(kh(floor(p*22.0)))*0.02;
  float puddle = smoothstep(0.56, 0.63, kfbm(p*0.11 + 3.1));
  kc *= 1.0 - puddle*0.5;
  kRough = mix(0.8, 0.08, puddle);
  float dash = step(0.45, fract(p.x/4.0));
  float wear = 0.55 + 0.45*kn(p*3.0);
  float lanes = (kline(p.y - 8.0, 0.18) + kline(p.y + 8.0, 0.18)) * dash;
  float edgeLine = kline(edgeD - 2.0, 0.22);
  vec2 hp = vec2(abs(p.x) - (uHalf.x - 6.0), p.y);
  float hatch = step(abs(hp.x), 3.0) * step(abs(hp.y), 5.0) * step(0.5, fract((p.x + p.y)*0.35));
  kc = mix(kc, vec3(0.82,0.84,0.8)*wear, lanes*0.85*(1.0 - puddle*0.6));
  kc = mix(kc, vec3(0.95,0.7,0.08)*wear, max(edgeLine, hatch*0.55)*0.9);
  float s1 = pow(max(0.0, sin(p.x*0.33 + kn(p*0.5)*2.0)), 22.0);
  float s2 = pow(max(0.0, sin(p.y*0.41 + 1.0 + kn(p*0.4))), 18.0);
  kEmit = puddle * (uAccent*0.28*s1 + vec3(0.05,0.45,0.6)*0.2*s2);
  if (outside) { kc = vec3(0.15,0.15,0.16)*(0.8+0.4*n); kRough = 0.9; kEmit = vec3(0.0); }
} else if (uMode < 1.5) {
  float n = kfbm(p*0.35);
  vec3 sandA = vec3(0.72,0.55,0.36), sandB = vec3(0.52,0.37,0.23);
  float rip = sin(dot(p, vec2(0.8,0.6))*3.4 + kn(p*0.4)*6.0)*0.5+0.5;
  kc = mix(sandB, sandA, n*0.7 + rip*0.3);
  float pa = p.y - 10.0*sin(p.x*0.11);
  float pb = p.y + 12.0*sin(p.x*0.09 + 1.0);
  float tr = kline(pa - 0.7, 0.36) + kline(pa + 0.7, 0.36) + kline(pb - 0.7, 0.36) + kline(pb + 0.7, 0.36);
  tr = min(tr, 1.0) * (0.65 + 0.35*step(0.5, fract(p.x*2.6)));
  kc *= 1.0 - 0.2*tr;
  kc *= 0.92 + 0.08*kh(floor(p*30.0));
  kRough = 0.97;
  if (outside) { kc = mix(vec3(0.5,0.36,0.24), vec3(0.62,0.46,0.3), n); }
} else if (uMode < 2.5) {
  float n = kfbm(p*0.8);
  kc = vec3(0.62,0.72,0.82)*(0.9 + 0.1*n);
  kc = mix(kc, vec3(0.42,0.58,0.76), 0.25*kn(p*0.12));
  float sc = kn(vec2(dot(p, vec2(0.94,0.34))*0.6, dot(p, vec2(-0.34,0.94))*16.0));
  float sc2 = kn(vec2(dot(p, vec2(0.3,-0.95))*0.5, dot(p, vec2(0.95,0.3))*13.0) + 9.0);
  float scratch = smoothstep(0.84,0.98,sc)*0.5 + smoothstep(0.86,0.98,sc2)*0.4;
  kc = mix(kc, vec3(0.86,0.9,0.94), scratch*0.45);
  vec3 red = vec3(0.8,0.08,0.1), blue = vec3(0.1,0.3,0.85);
  float centre = kline(p.x, 0.35);
  float blues = kline(abs(p.x) - uHalf.x/3.0, 0.35);
  float circ = kline(length(p) - 4.6, 0.16);
  vec2 fo = vec2(abs(p.x) - uHalf.x*0.62, abs(p.y) - uHalf.y*0.45);
  float face = kline(length(fo) - 3.4, 0.14) + (1.0 - smoothstep(0.3, 0.35, length(fo)));
  float goal = kline(abs(p.x) - (uHalf.x - 3.0), 0.12);
  kc = mix(kc, red, min(1.0, centre + face + goal)*0.85);
  kc = mix(kc, blue, min(1.0, blues + circ)*0.85);
  kRough = 0.06 + scratch*0.35 + n*0.05;
  kMetal = 0.05;
  if (outside) { kc = vec3(0.9,0.93,0.97)*(0.9+0.1*n); kRough = 0.9; kMetal = 0.0; }
} else {
  vec2 g = p/3.0; vec2 cell = floor(g); vec2 f = fract(g);
  vec2 e = min(f, 1.0 - f);
  float seam = 1.0 - smoothstep(0.0, 0.018, min(e.x, e.y));
  vec2 d = p*2.4;
  float chk = mod(floor(d.x) + floor(d.y), 2.0);
  vec2 fd = fract(d) - 0.5;
  vec2 rd = chk > 0.5 ? vec2(fd.x + fd.y, fd.x - fd.y) : vec2(fd.x - fd.y, fd.x + fd.y);
  float tread = (1.0 - smoothstep(0.3, 0.38, abs(rd.x))) * (1.0 - smoothstep(0.05, 0.11, abs(rd.y)));
  float tone = 0.82 + 0.28*kh(cell);
  kc = vec3(0.3,0.31,0.33)*tone*(0.85 + 0.3*kfbm(p*0.5));
  kc += tread*0.07;
  kc *= 1.0 - seam*0.65;
  vec2 rc = abs(f - 0.5);
  float riv = 1.0 - smoothstep(0.03, 0.045, length(rc - vec2(0.44)));
  kc += riv*0.14;
  float rust = smoothstep(0.62, 0.82, kfbm(p*0.22 + 7.0));
  kc = mix(kc, vec3(0.34,0.17,0.07), rust*0.55);
  kMetal = 0.7 - rust*0.5; kRough = 0.42 + rust*0.4 - tread*0.12;
  float band = step(edgeD, 1.7) * step(0.35, edgeD);
  float stripe = step(0.5, fract((p.x + p.y)*0.45));
  kc = mix(kc, mix(vec3(0.04), vec3(0.95,0.68,0.05), stripe), band*0.9);
  float glowL = kline(edgeD - 2.1, 0.08);
  kEmit = uAccent*glowL*0.6;
  if (outside) { kc = vec3(0.18,0.17,0.17)*(0.7 + 0.5*kfbm(p*1.5)); kMetal = 0.0; kRough = 0.95; kEmit = vec3(0.0); }
}
if (!outside) kc *= 0.62 + 0.38*smoothstep(0.0, 1.4, edgeD);
if (uRing < 90.0) {
  float r = length(p);
  float k = smoothstep(uRing, uRing + 1.6, r);
  kc = mix(kc, vec3(0.45,0.04,0.02) + kc*0.25, 0.6*k);
  kEmit += vec3(0.5,0.06,0.0)*k*(0.35 + 0.35*sin(uTime*4.0 - r*0.8)) + vec3(1.0,0.3,0.05)*kline(r - uRing, 0.25)*1.2;
}
diffuseColor.rgb *= kc;
`;

function floorMaterial(mode: number, half: [number, number], accent: string) {
  const uniforms = {
    uMode: { value: mode }, uHalf: { value: new THREE.Vector2(half[0], half[1]) }, uRing: { value: 999 }, uTime: { value: 0 }, uAccent: { value: new THREE.Color(accent) },
  };
  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.8, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = 'varying vec2 vKP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vKP = position.xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FLOOR_DECL)
      .replace('#include <map_fragment>', FLOOR_MAIN)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = kRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = kMetal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += kEmit;');
  };
  mat.customProgramCacheKey = () => 'kartriot-floor';
  return { mat, uniforms };
}

/* ================================================================ other shaders */
const ringVert = `varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;
const ringFrag = `
uniform float uTime; varying vec2 vU;
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
void main(){
  float y = vU.y;
  float hexes = abs(sin(vU.x*260.0 + y*3.0)) * abs(sin(y*22.0 - uTime*3.0));
  float scan = smoothstep(0.92, 1.0, sin(y*40.0 - uTime*6.0));
  float flick = h(vec2(floor(vU.x*120.0), floor(uTime*10.0)))*0.25;
  float a = (1.0 - y)*0.5 + scan*0.35*(1.0 - y) + hexes*0.18*(1.0 - y) + flick*(1.0 - y)*0.3;
  a *= smoothstep(0.0, 0.03, y);
  vec3 c = mix(vec3(1.0,0.22,0.05), vec3(1.0,0.62,0.12), scan);
  gl_FragColor = vec4(c*(1.3 + hexes), a);
}`;
const moltenVert = `varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;
const moltenFrag = `
uniform float uTime; varying vec2 vP;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
void main(){
  vec2 p = vP*1.6;
  float a = n(p + vec2(uTime*0.35, uTime*0.2)) * 0.6 + n(p*2.3 - vec2(uTime*0.5, -uTime*0.3))*0.4;
  float crust = smoothstep(0.55, 0.75, a);
  vec3 hot = mix(vec3(1.6,0.55,0.08), vec3(2.2,1.3,0.35), n(p*3.0 + uTime));
  vec3 c = mix(hot, vec3(0.12,0.04,0.02), crust);
  gl_FragColor = vec4(c, 1.0);
}`;

/* ================================================================ canvas textures */
function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}
const rnd = (seed: number) => { let s = (seed * 16807) % 2147483647 || 1; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };

const texCorrugated = () => canvasTex(256, 128, (g, w, h) => {
  g.fillStyle = '#d6d6d6'; g.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 8) { const gr = g.createLinearGradient(x, 0, x + 8, 0); gr.addColorStop(0, '#f0f0f0'); gr.addColorStop(0.5, '#bdbdbd'); gr.addColorStop(1, '#e4e4e4'); g.fillStyle = gr; g.fillRect(x, 8, 8, h - 16); }
  g.fillStyle = '#8a8a8a'; g.fillRect(0, 0, w, 8); g.fillRect(0, h - 8, w, 8); g.fillRect(0, 0, 6, h); g.fillRect(w - 6, 0, 6, h);
  const r = rnd(5); g.fillStyle = 'rgba(90,50,30,0.25)';
  for (let k = 0; k < 120; k++) { g.beginPath(); g.arc(r() * w, r() * h, 1 + r() * 3, 0, 7); g.fill(); }
  g.fillStyle = 'rgba(0,0,0,0.18)'; for (let k = 0; k < 40; k++) g.fillRect(r() * w, h - 10 - r() * 30, 1.5, 10 + r() * 30);
});
const texLogo = () => canvasTex(512, 128, (g, w, h) => {
  g.clearRect(0, 0, w, h);
  g.strokeStyle = 'rgba(255,255,255,0.92)'; g.lineWidth = 7;
  g.beginPath(); for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + Math.PI / 6; const x = 64 + Math.cos(a) * 44, y = 64 + Math.sin(a) * 44; if (k) g.lineTo(x, y); else g.moveTo(x, y); } g.closePath(); g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.92)'; g.beginPath(); g.moveTo(70, 34); g.lineTo(50, 70); g.lineTo(64, 70); g.lineTo(58, 96); g.lineTo(80, 58); g.lineTo(66, 58); g.closePath(); g.fill();
  g.font = '900 54px Inter, Arial, sans-serif'; g.textBaseline = 'middle'; g.fillText('PX LINES', 128, 52);
  g.font = '600 22px Inter, Arial, sans-serif'; g.fillText('PROXPLAY FREIGHT', 132, 96);
});
const texPlank = (vertical: boolean) => canvasTex(256, 256, (g, w, h) => {
  const r = rnd(vertical ? 11 : 3);
  const N = 6;
  for (let k = 0; k < N; k++) {
    const base = 120 + r() * 40;
    g.fillStyle = `rgb(${base},${base * 0.68},${base * 0.42})`;
    if (vertical) g.fillRect((k * w) / N, 0, w / N, h); else g.fillRect(0, (k * h) / N, w, h / N);
    g.strokeStyle = 'rgba(40,24,12,0.35)'; g.lineWidth = 1;
    for (let j = 0; j < 7; j++) { g.beginPath(); if (vertical) { const x = (k * w) / N + r() * (w / N); g.moveTo(x, 0); g.bezierCurveTo(x + 4, h / 3, x - 4, (2 * h) / 3, x + 2, h); } else { const y = (k * h) / N + r() * (h / N); g.moveTo(0, y); g.bezierCurveTo(w / 3, y + 3, (2 * w) / 3, y - 3, w, y + 1); } g.stroke(); }
    g.fillStyle = 'rgba(25,14,6,0.7)'; if (vertical) g.fillRect((k * w) / N, 0, 2, h); else g.fillRect(0, (k * h) / N, w, 2);
  }
  g.fillStyle = '#2a2a2a'; for (let k = 0; k < N; k++) for (const t of [0.15, 0.85]) { const x = vertical ? (k + 0.5) * (w / N) : t * w, y = vertical ? t * h : (k + 0.5) * (h / N); g.beginPath(); g.arc(x, y, 2.4, 0, 7); g.fill(); }
});
const texHazard = () => canvasTex(128, 64, (g, w, h) => {
  g.fillStyle = '#f2b51a'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#141414';
  for (let x = -h; x < w + h; x += 32) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 16, h); g.lineTo(x + 16 + h, 0); g.lineTo(x + h, 0); g.closePath(); g.fill(); }
  g.fillStyle = 'rgba(0,0,0,0.25)'; const r = rnd(9); for (let k = 0; k < 60; k++) g.fillRect(r() * w, r() * h, 2, 2);
});
const texCrate = () => canvasTex(256, 256, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#2c313c'); gr.addColorStop(1, '#171a21'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#0c0e12'; g.lineWidth = 6; g.strokeRect(22, 22, w - 44, h - 44);
  g.strokeStyle = '#3c4250'; g.lineWidth = 2; g.strokeRect(30, 30, w - 60, h - 60);
});
const texCrateGlow = () => canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#fff'; g.lineWidth = 9; g.strokeRect(6, 6, w - 12, h - 12);
  g.lineWidth = 8; g.beginPath();
  for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + Math.PI / 6; const x = 128 + Math.cos(a) * 62, y = 128 + Math.sin(a) * 62; if (k) g.lineTo(x, y); else g.moveTo(x, y); }
  g.closePath(); g.stroke();
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(140, 84); g.lineTo(106, 136); g.lineTo(128, 136); g.lineTo(116, 176); g.lineTo(152, 118); g.lineTo(130, 118); g.closePath(); g.fill();
}, false);
const texChevron = () => canvasTex(128, 64, (g, w, h) => {
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#fff';
  for (const x0 of [8, 72]) { g.beginPath(); g.moveTo(x0, 6); g.lineTo(x0 + 22, 6); g.lineTo(x0 + 48, h / 2); g.lineTo(x0 + 22, h - 6); g.lineTo(x0, h - 6); g.lineTo(x0 + 26, h / 2); g.closePath(); g.fill(); }
}, false);
const texBelt = () => canvasTex(128, 64, (g, w, h) => {
  g.fillStyle = '#1a1b1e'; g.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 16) { g.fillStyle = '#34363b'; g.fillRect(x, 0, 5, h); g.fillStyle = '#0c0c0e'; g.fillRect(x + 5, 0, 2, h); }
  g.fillStyle = '#f2b51a'; g.fillRect(0, 0, w, 4); g.fillRect(0, h - 4, w, 4);
});
const texBoards = () => canvasTex(512, 64, (g, w, h) => {
  g.fillStyle = '#f4f6f8'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#e8c21a'; g.fillRect(0, h - 10, w, 10);
  for (let k = 0; k < 2; k++) {
    const x = 40 + k * 256; g.fillStyle = k ? '#1d3f8a' : '#c8202a'; g.fillRect(x, 10, 176, 36);
    g.fillStyle = '#ffffff'; g.font = '900 22px Inter, Arial, sans-serif'; g.textBaseline = 'middle'; g.fillText(k ? 'PROXPLAY' : 'KART RIOT', x + 14, 29);
  }
});
const texBands = () => canvasTex(64, 256, (g, w, h) => {
  for (let k = 0; k < 8; k++) { g.fillStyle = k % 2 ? '#e8e8e8' : '#b8281e'; g.fillRect(0, (k * h) / 8, w, h / 8); }
  g.fillStyle = 'rgba(0,0,0,0.3)'; const r = rnd(4); for (let k = 0; k < 80; k++) g.fillRect(r() * w, r() * 40, 2, 4 + r() * 10);
});
const texCloth = (hex: string) => canvasTex(128, 80, (g, w, h) => {
  g.fillStyle = hex; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, 0, w, 6); g.fillRect(0, h - 6, w, 6);
  g.strokeStyle = '#ffffff'; g.lineWidth = 5; g.beginPath();
  for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + Math.PI / 6; const x = 64 + Math.cos(a) * 24, y = 40 + Math.sin(a) * 24; if (k) g.lineTo(x, y); else g.moveTo(x, y); }
  g.closePath(); g.stroke();
  g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(68, 22); g.lineTo(54, 44); g.lineTo(64, 44); g.lineTo(58, 60); g.lineTo(74, 36); g.lineTo(64, 36); g.closePath(); g.fill();
});

/* ================================================================ geometry helpers */
function uvScale(geo: THREE.BufferGeometry, su: number, sv: number) {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
  if (!uv) return geo;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  return geo;
}
const bx = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const cyl = (rt: number, rb: number, h: number, seg: number, x = 0, y = 0, z = 0) => new THREE.CylinderGeometry(rt, rb, h, seg).translate(x, y, z);
/** rotate a local part like the sim box (local +x turned by rot toward +z) and move it to (x, z) */
const place = (g: THREE.BufferGeometry, x: number, z: number, rot: number) => g.rotateY(-rot).translate(x, 0, z);
const M4 = (x: number, y: number, z: number, ry = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(sx, sy, sz));
const smoothN = (x: number, y: number, z: number) => (Math.sin(x * 1.7 + z * 0.9) * 0.5 + Math.sin(z * 2.3 - y * 1.1 + x * 0.4) * 0.3 + Math.sin(y * 3.1 + x * 2.2) * 0.2) * 0.5 + 0.5;

/** static geometry grouped by material, merged into one mesh per material at the end */
class Buckets {
  private m = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[]; colors: boolean; shadow: boolean }>();
  def(key: string, mat: THREE.Material, colors = false, shadow = true) { if (!this.m.has(key)) this.m.set(key, { mat, geos: [], colors, shadow }); }
  has(key: string) { return this.m.has(key); }
  add(key: string, geo: THREE.BufferGeometry, color?: THREE.Color) {
    const b = this.m.get(key);
    if (!b) throw new Error(`bucket ${key}`);
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) g.deleteAttribute(name);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    if (b.colors) {
      if (!g.getAttribute('color')) { const n = g.getAttribute('position').count, c = color ?? new THREE.Color('#ffffff'), a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); }
    } else if (g.getAttribute('color')) g.deleteAttribute('color');
    g.morphAttributes = {};
    b.geos.push(g);
    return g;
  }
  build(parent: THREE.Object3D, own: <T extends Disposable>(x: T) => T) {
    for (const [, b] of this.m) {
      if (!b.geos.length) continue;
      const merged = mergeGeometries(b.geos, false);
      for (const g of b.geos) g.dispose();
      if (!merged) continue;
      own(merged);
      const mesh = new THREE.Mesh(merged, b.mat);
      mesh.castShadow = b.shadow; mesh.receiveShadow = true;
      parent.add(mesh);
    }
  }
}

/* ================================================================ the arena */
export class ArenaView {
  readonly group = new THREE.Group();
  readonly look: Look;
  private trash: Disposable[] = [];
  private floorU: ReturnType<typeof floorMaterial>['uniforms'];
  private crateMesh: THREE.InstancedMesh;
  private crateRing: THREE.InstancedMesh;
  private crateState: { shown: boolean; since: number }[];
  private scrollTex: { tex: THREE.Texture; speed: number; period: number }[] = [];
  private presses: { mesh: THREE.InstancedMesh; rods: THREE.InstancedMesh; items: { x: number; z: number; rot: number; top: number; bottom: number; w: number; d: number; phase: number }[] } | null = null;
  private moltenMat: THREE.ShaderMaterial | null = null;
  private flagGroup = new THREE.Group();
  private flags: { obj: THREE.Group; cloth: THREE.Mesh; base0: Float32Array; beacon: THREE.Mesh; beaconMat: THREE.MeshBasicMaterial; home: THREE.Vector2 }[] = [];
  private crownGroup = new THREE.Group();
  private crownObj = new THREE.Group();
  private crownBeacon: THREE.Mesh;
  private ringMesh: THREE.Mesh;
  private ringMat: THREE.ShaderMaterial;
  private mineBody: THREE.InstancedMesh;
  private mineLight: THREE.InstancedMesh;
  private beacons: THREE.InstancedMesh | null = null;
  private wallT = 0;

  constructor(readonly map: KrMap, low: boolean) {
    const m = map;
    this.look = LOOKS[m.id] ?? LOOKS.docks;
    const L = this.look;
    const own = <T extends Disposable>(x: T) => { this.trash.push(x); return x; };
    const W2 = m.W / 2, D2 = m.D / 2;
    const B = new Buckets();
    const std = (color: string, rough: number, metal: number, extra: THREE.MeshStandardMaterialParameters = {}) => own(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra }));
    const glow = (hex: string, k = 2) => own(new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), toneMapped: false }));
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], colors?: THREE.Color[]) => {
      own(geo);
      const im = new THREE.InstancedMesh(geo, mat, Math.max(1, mats.length));
      mats.forEach((x, i) => im.setMatrixAt(i, x));
      if (!mats.length) im.count = 0;
      if (colors) colors.forEach((c, i) => im.setColorAt(i, c));
      im.castShadow = true; im.receiveShadow = true;
      this.group.add(im);
      return im;
    };

    // ---------------------------------------------------------------- floor
    const fm = floorMaterial(MODE[m.id], [W2, D2], m.id === 'docks' ? '#ffb020' : L.accent);
    own(fm.mat);
    this.floorU = fm.uniforms;
    const floorGeo = own(new THREE.PlaneGeometry(m.W + 14, m.D + 14, 1, 1)); floorGeo.rotateX(-Math.PI / 2);
    const floor = new THREE.Mesh(floorGeo, fm.mat); floor.receiveShadow = true;
    this.group.add(floor);

    // shared buckets
    B.def('steelDark', std('#2a2e36', 0.45, 0.8));
    B.def('glowAccent', glow(L.accent, 2.2), false, false);
    B.def('glowAmber', glow('#ffb020', 2.4), false, false);
    B.def('glowWhite', glow('#ffffff', 2.2), false, false);
    B.def('rampSteel', std('#3a3f48', 0.5, 0.7));
    const chevTex = own(texChevron());
    B.def('chevron', own(new THREE.MeshBasicMaterial({ map: chevTex, color: new THREE.Color(L.accent).multiplyScalar(1.8), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })), false, false);

    // ---------------------------------------------------------------- perimeter walls
    this.walls(m, B, low, std, glow, own, inst);

    // ---------------------------------------------------------------- cover pieces
    const containers: THREE.Matrix4[] = [], contCols: THREE.Color[] = [];
    const CONT = ['#1f4f8a', '#8a2f1f', '#1f6f6a', '#c8641e', '#6a6f78'];
    for (const b of m.boxes) this.boxPiece(b, B, std, low, containers, contCols, CONT);
    for (const c of m.circles) this.circlePiece(c, B, std, low);
    // docks: gantry beams between paired crane towers
    if (m.id === 'docks') {
      const py = m.circles.filter((c) => c.kind === 'pylon');
      for (let i = 0; i < py.length; i++) for (let j = i + 1; j < py.length; j++) {
        const a = py[i], b = py[j];
        if (Math.abs(a.z - b.z) > 0.01 || Math.abs(a.x - b.x) > 9) continue;
        const cx = (a.x + b.x) / 2, len = Math.abs(a.x - b.x) + 3.2, H = 14;
        B.add('craneYellow', bx(len, 1.1, 1.5, cx, H + 0.55, a.z));
        B.add('craneYellow', bx(2.6, 1.6, 2.2, cx + len * 0.25, H + 1.9, a.z));
        B.add('steelDark', bx(1.4, 0.8, 1.6, cx, H - 0.4, a.z));
        for (const dz of [-0.35, 0.35]) B.add('steelDark', cyl(0.03, 0.03, 4.6, 4, cx, H - 3, a.z + dz));
        B.add('steelDark', bx(1.0, 0.25, 1.0, cx, H - 5.3, a.z));
        // a container hanging from the spreader
        containers.push(M4(cx, H - 6.8, a.z, 0, 6.1, 2.4, 2.4)); contCols.push(new THREE.Color(CONT[(i + j) % CONT.length]));
        B.add('glowAmber', new THREE.SphereGeometry(0.22, 8, 6).translate(cx - len / 2 + 0.4, H + 1.25, a.z));
        B.add('glowAmber', new THREE.SphereGeometry(0.22, 8, 6).translate(cx + len / 2 - 0.4, H + 1.25, a.z));
      }
    }

    // ---------------------------------------------------------------- pads
    for (const p of m.pads) {
      if (p.kind === 'jump') {
        const Lr = p.r * 2.3, Wd = p.r * 1.7, H = 1.0;
        const g = new THREE.BoxGeometry(Lr, 1, Wd, 1, 1, 1).translate(0, 0.5, 0);
        const pos = g.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0.5) pos.setY(i, pos.getX(i) < 0 ? 0.04 : H);
        g.computeVertexNormals();
        B.add('rampSteel', place(g, p.x, p.z, p.rot));
        const slope = Math.atan2(H - 0.04, Lr);
        const dec = new THREE.PlaneGeometry(Math.hypot(Lr, H) * 0.86, Wd * 0.62).rotateX(-Math.PI / 2).rotateZ(slope).translate(0, H / 2 + 0.05, 0);
        uvScale(dec, 2, 1);
        B.add('chevron', place(dec, p.x, p.z, p.rot));
        for (const s of [-1, 1]) {
          const e = new THREE.BoxGeometry(Math.hypot(Lr, H), 0.08, 0.08).rotateZ(slope).translate(0, H / 2 + 0.04, s * (Wd / 2 - 0.05));
          B.add('glowAccent', place(e, p.x, p.z, p.rot));
          const side = new THREE.BoxGeometry(0.12, 0.6, 0.12).translate(Lr / 2 - 0.06, 0.3, s * (Wd / 2 - 0.06));
          B.add('steelDark', place(side, p.x, p.z, p.rot));
        }
        B.add('glowAccent', place(new THREE.BoxGeometry(0.08, 0.08, Wd).translate(Lr / 2, H, 0), p.x, p.z, p.rot));
      }
    }
    const boosts = m.pads.filter((p) => p.kind === 'boost');
    if (boosts.length) {
      const tex = own(texChevron());
      tex.repeat.set(1, 1);
      const mat = own(new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color('#9be15d').multiplyScalar(2.2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      const geos: THREE.BufferGeometry[] = [];
      for (const p of boosts) {
        const Lb = p.r * 3.6, Wb = p.r * 1.6;
        const g = new THREE.PlaneGeometry(Lb, Wb).rotateX(-Math.PI / 2).translate(0, 0.035, 0);
        uvScale(g, 3, 1);
        geos.push(place(g, p.x, p.z, p.rot));
        const fr = new THREE.BoxGeometry(Lb + 0.3, 0.05, Wb + 0.3).translate(0, 0.012, 0);
        B.add('steelDark', place(fr, p.x, p.z, p.rot));
        for (const s of [-1, 1]) B.add('glowAccent', place(new THREE.BoxGeometry(Lb, 0.05, 0.08).translate(0, 0.05, s * (Wb / 2 + 0.1)), p.x, p.z, p.rot));
      }
      const merged = own(mergeGeometries(geos, false)!); for (const g of geos) g.dispose();
      const mesh = new THREE.Mesh(merged, mat); mesh.renderOrder = 2; this.group.add(mesh);
      this.scrollTex.push({ tex, speed: 1.6, period: 1 });
    }

    // ---------------------------------------------------------------- conveyor belts
    if (m.belts.length) {
      const tex = own(texBelt());
      const mat = std('#ffffff', 0.7, 0.2, { map: tex });
      const geos: THREE.BufferGeometry[] = [];
      if (!B.has('hazard')) B.def('hazard', std('#ffffff', 0.6, 0.2, { map: own(texHazard()) }));
      let speed = 1;
      for (const b of m.belts) {
        const sp = Math.hypot(b.px, b.pz) || 1, yaw = Math.atan2(b.pz, b.px);
        const along = Math.abs(Math.cos(yaw)) > 0.5 ? b.w : b.d, across = Math.abs(Math.cos(yaw)) > 0.5 ? b.d : b.w;
        const g = new THREE.PlaneGeometry(along, across).rotateX(-Math.PI / 2).translate(0, 0.06, 0);
        uvScale(g, along / 2, 1);
        geos.push(place(g, b.x, b.z, yaw));
        for (const s of [-1, 1]) {
          B.add('hazard', place(new THREE.BoxGeometry(along + 0.4, 0.22, 0.3).translate(0, 0.11, s * (across / 2 + 0.15)), b.x, b.z, yaw));
        }
        for (const s of [-1, 1]) B.add('steelDark', place(new THREE.CylinderGeometry(0.25, 0.25, across, 12).rotateX(Math.PI / 2).translate(s * along / 2, 0.1, 0), b.x, b.z, yaw));
        speed = sp;
      }
      this.scrollTex.push({ tex, speed, period: 2 });
      const merged = own(mergeGeometries(geos, false)!); for (const g of geos) g.dispose();
      const mesh = new THREE.Mesh(merged, mat); mesh.receiveShadow = true; this.group.add(mesh);
    }

    // ---------------------------------------------------------------- decorations outside the walls
    this.decor(m, B, low, std, glow, own, inst, containers, contCols, CONT);

    // containers (inside, outside and hanging): one instanced draw call
    if (containers.length) {
      const g = new THREE.BoxGeometry(1, 1, 1);
      const cm = std('#ffffff', 0.55, 0.45, { map: own(texCorrugated()) });
      const im = inst(g, cm, containers, contCols);
      im.instanceColor!.needsUpdate = true;
    }
    B.build(this.group, own);

    // ---------------------------------------------------------------- item crates (instanced)
    const crateGeo = own(new RoundedBoxGeometry(1.1, 1.1, 1.1, 2, 0.12));
    const crateMat = std('#ffffff', 0.35, 0.75, { map: own(texCrate()), emissiveMap: own(texCrateGlow()), emissive: new THREE.Color(L.accent), emissiveIntensity: 2.4 });
    this.crateMesh = new THREE.InstancedMesh(crateGeo, crateMat, Math.max(1, m.crates.length));
    this.crateMesh.castShadow = true;
    const ringGeo = own(new THREE.RingGeometry(0.85, 1.15, 40)); ringGeo.rotateX(-Math.PI / 2);
    const ringMatC = own(new THREE.MeshBasicMaterial({ color: new THREE.Color(L.accent).multiplyScalar(1.6), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.crateRing = new THREE.InstancedMesh(ringGeo, ringMatC, Math.max(1, m.crates.length));
    this.crateRing.renderOrder = 2;
    this.group.add(this.crateMesh, this.crateRing);
    this.crateState = m.crates.map(() => ({ shown: true, since: -10 }));

    // ---------------------------------------------------------------- flag bases and flags
    const padGeo = own(new THREE.CylinderGeometry(2.6, 2.9, 0.16, low ? 24 : 48)); padGeo.translate(0, 0.08, 0);
    const padMat = std('#1e2128', 0.4, 0.8);
    const poleGeo = own(new THREE.CylinderGeometry(0.06, 0.08, 3.4, 8)); poleGeo.translate(0, 1.7, 0);
    const poleMat = std('#d8dce4', 0.25, 0.9);
    const clothGeoBase = new THREE.PlaneGeometry(1.7, 1.05, 12, 6); clothGeoBase.translate(0.85, 2.8, 0);
    const beaconGeo = own(new THREE.CylinderGeometry(0.5, 1.2, 22, 16, 1, true)); beaconGeo.translate(0, 11, 0);
    m.bases.forEach((b, team) => {
      const hex = TEAM_HEX[team];
      const base = new THREE.Group(); base.position.set(b.x, 0, b.z);
      base.add(new THREE.Mesh(padGeo, padMat));
      const rg = own(new THREE.RingGeometry(2.2, 2.6, low ? 32 : 64)); rg.rotateX(-Math.PI / 2);
      const ring = new THREE.Mesh(rg, glow(hex, 2)); ring.position.y = 0.17; base.add(ring);
      const inner = own(new THREE.RingGeometry(0.9, 1.05, 32)); inner.rotateX(-Math.PI / 2);
      const ir = new THREE.Mesh(inner, glow(hex, 1.5)); ir.position.y = 0.17; base.add(ir);
      this.flagGroup.add(base);
      const flag = new THREE.Group(); flag.position.set(b.x, 0, b.z);
      flag.add(new THREE.Mesh(poleGeo, poleMat));
      const tip = new THREE.Mesh(own(new THREE.SphereGeometry(0.13, 10, 8)), glow(hex, 2.4)); tip.position.y = 3.45; flag.add(tip);
      const cg = own(clothGeoBase.clone());
      const cloth = new THREE.Mesh(cg, std('#ffffff', 0.85, 0, { map: own(texCloth(hex)), side: THREE.DoubleSide }));
      cloth.castShadow = true;
      flag.add(cloth);
      const bmat = own(new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
      const beacon = new THREE.Mesh(beaconGeo, bmat); beacon.visible = false; flag.add(beacon);
      this.flagGroup.add(flag);
      this.flags.push({ obj: flag, cloth, base0: Float32Array.from((cg.getAttribute('position') as THREE.BufferAttribute).array as Float32Array), beacon, beaconMat: bmat, home: new THREE.Vector2(b.x, b.z) });
    });
    clothGeoBase.dispose();
    this.flagGroup.visible = false;
    this.group.add(this.flagGroup);

    // ---------------------------------------------------------------- crown pedestal and crown
    const gold = std('#e0b44e', 0.22, 1, { emissive: new THREE.Color('#5a3a10'), emissiveIntensity: 0.5 });
    const ped = new THREE.Mesh(own(new THREE.CylinderGeometry(1.5, 1.9, 0.5, low ? 16 : 32)), std('#1c1f26', 0.35, 0.85)); ped.position.y = 0.25;
    const pedRingG = own(new THREE.TorusGeometry(1.7, 0.07, 6, low ? 32 : 64)); pedRingG.rotateX(Math.PI / 2);
    const pedRing = new THREE.Mesh(pedRingG, glow('#f5c542', 2.4)); pedRing.position.y = 0.42;
    this.crownGroup.position.set(m.crown.x, 0, m.crown.z);
    this.crownGroup.add(ped, pedRing);
    const parts: THREE.BufferGeometry[] = [];
    parts.push(new THREE.CylinderGeometry(0.62, 0.55, 0.34, 32, 1, true));
    parts.push(new THREE.TorusGeometry(0.6, 0.05, 6, 32).rotateX(Math.PI / 2).translate(0, -0.16, 0));
    parts.push(new THREE.TorusGeometry(0.63, 0.04, 6, 32).rotateX(Math.PI / 2).translate(0, 0.17, 0));
    for (let k = 0; k < 5; k++) { const a = (k / 5) * Math.PI * 2; parts.push(new THREE.ConeGeometry(0.14, 0.5, 6).translate(Math.cos(a) * 0.58, 0.42, Math.sin(a) * 0.58)); }
    const cm = own(mergeGeometries(parts.map((g) => g.index ? g.toNonIndexed() : g), false)!); parts.forEach((g) => g.dispose());
    const crownMesh = new THREE.Mesh(cm, own(new THREE.MeshStandardMaterial({ color: '#e0b44e', roughness: 0.2, metalness: 1, emissive: new THREE.Color('#5a3a10'), emissiveIntensity: 0.5, side: THREE.DoubleSide })));
    crownMesh.castShadow = true;
    this.crownObj.add(crownMesh);
    const gems: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 5; k++) { const a = (k / 5) * Math.PI * 2 + Math.PI / 5; gems.push(new THREE.OctahedronGeometry(0.09, 0).translate(Math.cos(a) * 0.62, 0, Math.sin(a) * 0.62)); }
    for (let k = 0; k < 5; k++) { const a = (k / 5) * Math.PI * 2; gems.push(new THREE.SphereGeometry(0.07, 8, 6).translate(Math.cos(a) * 0.58, 0.7, Math.sin(a) * 0.58)); }
    const gm = own(mergeGeometries(gems.map((g) => g.index ? g.toNonIndexed() : g).map((g) => { g.deleteAttribute('uv'); return g; }), false)!); gems.forEach((g) => g.dispose());
    this.crownObj.add(new THREE.Mesh(gm, glow('#ff3a5a', 2.2)));
    this.crownObj.scale.setScalar(1.5);
    void gold;
    this.crownBeacon = new THREE.Mesh(beaconGeo, own(new THREE.MeshBasicMaterial({ color: '#f5c542', transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })));
    this.crownGroup.add(this.crownObj, this.crownBeacon);
    this.crownGroup.visible = false;
    this.group.add(this.crownGroup);

    // ---------------------------------------------------------------- Last Kart ring
    this.ringMat = own(new THREE.ShaderMaterial({ vertexShader: ringVert, fragmentShader: ringFrag, uniforms: { uTime: { value: 0 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    const rgeo = own(new THREE.CylinderGeometry(1, 1, 9, low ? 96 : 160, 1, true)); rgeo.translate(0, 4.5, 0);
    this.ringMesh = new THREE.Mesh(rgeo, this.ringMat); this.ringMesh.renderOrder = 10; this.ringMesh.visible = false;
    this.group.add(this.ringMesh);

    // ---------------------------------------------------------------- mines
    const mineGeo = own(new THREE.CylinderGeometry(0.42, 0.5, 0.18, 14)); mineGeo.translate(0, 0.09, 0);
    this.mineBody = new THREE.InstancedMesh(mineGeo, std('#22252c', 0.4, 0.8), MAX_MINES); this.mineBody.count = 0;
    const lg = own(new THREE.SphereGeometry(0.12, 10, 8)); lg.translate(0, 0.22, 0);
    this.mineLight = new THREE.InstancedMesh(lg, glow('#ff2a2a', 3), MAX_MINES); this.mineLight.count = 0;
    this.group.add(this.mineBody, this.mineLight);
  }

  /* ---------------------------------------------------------------- perimeter walls per theme */
  private walls(m: KrMap, B: Buckets, low: boolean, std: (c: string, r: number, mt: number, e?: THREE.MeshStandardMaterialParameters) => THREE.MeshStandardMaterial, glow: (h: string, k?: number) => THREE.MeshBasicMaterial, own: <T extends Disposable>(x: T) => T, inst: (g: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[]) => THREE.InstancedMesh) {
    const W2 = m.W / 2, D2 = m.D / 2, T = 0.5, H = 1.2;
    // four segments: [centre x, centre z, length, along x]
    const segs: [number, number, number, boolean][] = [[0, D2 + T / 2, m.W + 2 * T, true], [0, -D2 - T / 2, m.W + 2 * T, true], [W2 + T / 2, 0, m.D, false], [-W2 - T / 2, 0, m.D, false]];
    const seg = (key: string, h: number, y: number, t: number, uvPeriod = 0, inset = 0, ledKey?: string) => {
      for (const [x, z, len, ax] of segs) {
        const g = ax ? new THREE.BoxGeometry(len, h, t) : new THREE.BoxGeometry(t, h, len);
        if (uvPeriod) uvScale(g, len / uvPeriod, 1);
        const ox = ax ? 0 : Math.sign(x) * inset, oz = ax ? Math.sign(z) * inset : 0;
        g.translate(x + ox, y, z + oz);
        B.add(ledKey ?? key, g);
      }
    };
    if (m.id === 'docks') {
      B.def('concrete', std('#8a8c90', 0.85, 0.05));
      seg('concrete', H, H / 2, T);
      // jersey style chamfer on the inner face
      seg('concrete', 0.35, 0.18, T + 0.3, 0, -0.1);
      B.def('ledCyan', glow('#21e6ff', 2.6), false, false);
      B.def('ledAmber', glow('#ffb020', 2.6), false, false);
      for (const [x, z, len, ax] of segs) {
        const g = ax ? new THREE.BoxGeometry(len - 1, 0.08, 0.06) : new THREE.BoxGeometry(0.06, 0.08, len - 1);
        g.translate(x - (ax ? 0 : Math.sign(x) * (T / 2 + 0.02)), H - 0.15, z - (ax ? Math.sign(z) * (T / 2 + 0.02) : 0));
        B.add(ax ? 'ledCyan' : 'ledAmber', g);
      }
    } else if (m.id === 'quarry') {
      B.def('fence', std('#ffffff', 0.9, 0, { map: own(texPlank(true)) }));
      seg('fence', H + 0.2, (H + 0.2) / 2, 0.22, 2.4);
      B.def('woodDark', std('#4a3220', 0.9, 0));
      const posts: THREE.Matrix4[] = [];
      for (const [x, z, len, ax] of segs) for (let s = -len / 2; s <= len / 2 + 0.01; s += 3) posts.push(ax ? M4(x + s, 0.8, z, 0, 1, 1, 1) : M4(x, 0.8, z + s, 0, 1, 1, 1));
      inst(new THREE.BoxGeometry(0.32, 1.6, 0.32), std('#4a3220', 0.9, 0), posts);
      B.def('ledWarm', glow('#ffcf7a', 1.8), false, false);
      for (const [x, z, len, ax] of segs) {
        const g = ax ? new THREE.BoxGeometry(len, 0.05, 0.05) : new THREE.BoxGeometry(0.05, 0.05, len);
        g.translate(x - (ax ? 0 : Math.sign(x) * 0.14), H + 0.25, z - (ax ? Math.sign(z) * 0.14 : 0));
        B.add('ledWarm', g);
      }
    } else if (m.id === 'rink') {
      B.def('boards', std('#ffffff', 0.35, 0.05, { map: own(texBoards()) }));
      seg('boards', H, H / 2, T, 8);
      B.def('capBlue', std('#1d4fb8', 0.3, 0.3));
      seg('capBlue', 0.1, H + 0.05, T + 0.12);
      B.def('glass', own(new THREE.MeshStandardMaterial({ color: '#cfe8ff', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.18, depthWrite: false })), false, false);
      seg('glass', 1.7, H + 0.95, 0.05);
      B.def('ledIce', glow('#7fd4ff', 2.2), false, false);
      for (const [x, z, len, ax] of segs) {
        const g = ax ? new THREE.BoxGeometry(len, 0.05, 0.05) : new THREE.BoxGeometry(0.05, 0.05, len);
        g.translate(x - (ax ? 0 : Math.sign(x) * (T / 2 + 0.07)), H + 0.04, z - (ax ? Math.sign(z) * (T / 2 + 0.07) : 0));
        B.add('ledIce', g);
      }
      if (!low) {
        const posts: THREE.Matrix4[] = [];
        for (const [x, z, len, ax] of segs) for (let s = -len / 2; s <= len / 2 + 0.01; s += 2.5) posts.push(ax ? M4(x + s, H + 0.95, z) : M4(x, H + 0.95, z + s));
        inst(new THREE.BoxGeometry(0.06, 1.7, 0.06), std('#c8d0dc', 0.3, 0.8), posts);
      }
    } else {
      B.def('hazard', std('#ffffff', 0.6, 0.2, { map: own(texHazard()) }));
      B.def('railSteel', std('#4a4e56', 0.4, 0.85));
      seg('railSteel', 0.35, 0.18, T);
      seg('hazard', 0.16, H - 0.1, 0.18, 1.6, 0.1);
      seg('hazard', 0.16, 0.65, 0.18, 1.6, 0.1);
      const posts: THREE.Matrix4[] = [];
      for (const [x, z, len, ax] of segs) for (let s = -len / 2; s <= len / 2 + 0.01; s += 2.4) posts.push(ax ? M4(x + s, H / 2, z) : M4(x, H / 2, z + s));
      inst(new THREE.BoxGeometry(0.16, H + 0.1, 0.16), std('#2a2e36', 0.45, 0.8), posts);
      B.def('ledOrange', glow('#ff7a2a', 2.4), false, false);
      for (const [x, z, len, ax] of segs) {
        const g = ax ? new THREE.BoxGeometry(len, 0.05, 0.05) : new THREE.BoxGeometry(0.05, 0.05, len);
        g.translate(x - (ax ? 0 : Math.sign(x) * 0.28), 0.38, z - (ax ? Math.sign(z) * 0.28 : 0));
        B.add('ledOrange', g);
      }
    }
  }

  /* ---------------------------------------------------------------- box shaped cover */
  private boxPiece(b: KrBox, B: Buckets, std: (c: string, r: number, mt: number, e?: THREE.MeshStandardMaterialParameters) => THREE.MeshStandardMaterial, low: boolean, containers: THREE.Matrix4[], contCols: THREE.Color[], CONT: string[]) {
    const pl = (g: THREE.BufferGeometry) => place(g, b.x, b.z, b.rot);
    switch (b.kind) {
      case 'container': {
        containers.push(new THREE.Matrix4().compose(new THREE.Vector3(b.x, b.h / 2, b.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -b.rot, 0)), new THREE.Vector3(b.w, b.h, b.d)));
        contCols.push(new THREE.Color(CONT[b.id % CONT.length]));
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [0.12, b.h - 0.12]) B.add('steelDark', pl(bx(0.26, 0.24, 0.26, sx * (b.w / 2 - 0.1), y, sz * (b.d / 2 - 0.1))));
        if (!B.has('logo')) B.def('logo', new THREE.MeshBasicMaterial({ map: texLogo(), transparent: true, depthWrite: false, opacity: 0.85 }), false, false);
        for (const s of [-1, 1]) {
          const g = new THREE.PlaneGeometry(3.4, 0.85);
          if (s < 0) g.rotateY(Math.PI);
          B.add('logo', pl(g.translate(0, b.h * 0.6, s * (b.d / 2 + 0.02))));
        }
        // door rods on one end
        for (const k of [-0.6, -0.2, 0.2, 0.6]) B.add('steelDark', pl(cyl(0.03, 0.03, b.h - 0.4, 5, b.w / 2 + 0.04, b.h / 2, k)));
        break;
      }
      case 'stack': {
        if (!B.has('wood')) B.def('wood', std('#ffffff', 0.85, 0, { map: texPlank(false) }));
        const s = b.w / 2 - 0.05, r = rnd(b.id + 3);
        for (let layer = 0; layer < 2; layer++) for (const ox of [-1, 1]) for (const oz of [-1, 1]) {
          const c = new THREE.BoxGeometry(s * 0.98, b.h / 2 - 0.02, s * 0.98).rotateY((r() - 0.5) * 0.12).translate(ox * s / 2, layer * (b.h / 2) + b.h / 4, oz * s / 2);
          B.add('wood', pl(c));
          B.add('steelDark', pl(new THREE.BoxGeometry(s * 1.0, 0.06, 0.08).translate(ox * s / 2, layer * (b.h / 2) + b.h / 4, oz * s / 2 + s * 0.5)));
        }
        break;
      }
      case 'barrier': {
        if (!B.has('hazard')) B.def('hazard', std('#ffffff', 0.6, 0.2, { map: texHazard() }));
        const g = new THREE.BoxGeometry(b.w, b.h * 0.55, b.d * 0.7).translate(0, b.h * 0.72, 0); uvScale(g, b.w / 1.6, 1);
        B.add('hazard', pl(g));
        for (const sx of [-0.4, 0, 0.4]) B.add('steelDark', pl(bx(0.22, b.h * 0.5, b.d, sx * b.w, b.h * 0.25)));
        if (!B.has('glowAmber')) return;
        for (const sx of [-0.5, 0.5]) B.add('glowAmber', pl(new THREE.SphereGeometry(0.12, 8, 6).translate(sx * b.w, b.h + 0.05, 0)));
        break;
      }
      case 'mesa': {
        if (!B.has('mesa')) B.def('mesa', std('#ffffff', 0.95, 0, { vertexColors: true, flatShading: true }), true);
        const g = new THREE.BoxGeometry(b.w, b.h, b.d, low ? 5 : 10, low ? 4 : 7, low ? 2 : 4).translate(0, b.h / 2, 0);
        const pos = g.getAttribute('position') as THREE.BufferAttribute;
        const cols = new Float32Array(pos.count * 3);
        const bands = [new THREE.Color('#c7884e'), new THREE.Color('#a86a3c'), new THREE.Color('#dba468'), new THREE.Color('#b87848')];
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          const n = smoothN(x * 0.9 + b.id, y * 1.3, z * 0.9);
          const ex = Math.abs(x) / (b.w / 2), ez = Math.abs(z) / (b.d / 2);
          if (y > 0.05) { pos.setX(i, x + Math.sign(x) * (n - 0.35) * 0.45 * ex); pos.setZ(i, z + Math.sign(z) * (n - 0.35) * 0.45 * ez); }
          if (y > b.h - 0.05) pos.setY(i, y + (n - 0.5) * 0.5);
          const k = Math.floor(y * 2.6 + n * 0.8) % bands.length;
          const c = bands[(k + bands.length) % bands.length].clone().multiplyScalar(0.82 + n * 0.3 - (y < 0.4 ? 0.15 : 0));
          cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
        }
        g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
        g.computeVertexNormals();
        B.add('mesa', pl(g));
        break;
      }
      case 'sandbag': {
        if (!B.has('sandbag')) B.def('sandbag', std('#8a7650', 0.95, 0, { vertexColors: true }), true);
        const r = rnd(b.id + 17);
        const L = b.w, rows = 3, per = Math.max(2, Math.round(L / 0.95));
        for (let row = 0; row < rows; row++) for (let k = 0; k < per; k++) for (const oz of [-0.24, 0.24]) {
          const off = row % 2 ? 0.45 : 0;
          const x = -L / 2 + 0.5 + k * ((L - 1) / Math.max(1, per - 1)) + off * (k < per - 1 ? 1 : 0);
          const g = new THREE.SphereGeometry(0.5, low ? 6 : 9, low ? 4 : 6).scale(0.56, 0.36 * (b.h / 1.1), 0.3).rotateY((r() - 0.5) * 0.3).translate(x, 0.18 + row * 0.34 * (b.h / 1.1), oz);
          B.add('sandbag', pl(g), new THREE.Color().setHSL(0.1, 0.32, 0.38 + r() * 0.1));
        }
        break;
      }
      case 'board': {
        if (!B.has('boards')) B.def('boards', std('#ffffff', 0.35, 0.05, { map: texBoards() }));
        if (!B.has('capBlue')) B.def('capBlue', std('#1d4fb8', 0.3, 0.3));
        const g = new THREE.BoxGeometry(b.w, b.h, b.d).translate(0, b.h / 2, 0); uvScale(g, Math.max(b.w, b.d) / 8, 1);
        B.add('boards', pl(g));
        B.add('capBlue', pl(bx(b.w + 0.1, 0.1, b.d + 0.1, 0, b.h + 0.05, 0)));
        break;
      }
      case 'press': {
        if (!B.has('pressBody')) B.def('pressBody', std('#3c4a5a', 0.45, 0.8));
        const H = b.h + 1.6;
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.add('pressBody', pl(bx(0.5, H, 0.5, sx * (b.w / 2 - 0.25), H / 2, sz * (b.d / 2 - 0.25))));
        B.add('pressBody', pl(bx(b.w, 0.6, b.d, 0, H - 0.3, 0)));
        B.add('steelDark', pl(bx(b.w - 0.5, 0.5, b.d - 0.5, 0, 0.25, 0)));
        B.add('steelDark', pl(cyl(0.55, 0.55, 0.9, 16, 0, H + 0.45, 0)));
        if (!B.has('glowAmber')) break;
        B.add('glowAmber', pl(new THREE.BoxGeometry(0.4, 0.15, 0.15).translate(0, H + 0.1, b.d / 2)));
        if (!this.presses) this.presses = { mesh: null as unknown as THREE.InstancedMesh, rods: null as unknown as THREE.InstancedMesh, items: [] };
        this.presses.items.push({ x: b.x, z: b.z, rot: b.rot, top: H - 0.95, bottom: 0.85, w: b.w - 0.9, d: b.d - 0.9, phase: b.id * 0.37 });
        break;
      }
      case 'girder': {
        if (!B.has('oxide')) B.def('oxide', std('#7a2e1c', 0.6, 0.55));
        const fl = 0.16;
        B.add('oxide', pl(bx(b.w, fl, b.d, 0, b.h - fl / 2, 0)));
        B.add('oxide', pl(bx(b.w, fl, b.d, 0, fl / 2, 0)));
        B.add('oxide', pl(bx(b.w, b.h - 2 * fl, 0.18, 0, b.h / 2, 0)));
        if (!low) for (let s = -b.w / 2 + 0.4; s < b.w / 2; s += 0.7) for (const y of [b.h + 0.01, fl + 0.01]) for (const z of [-b.d / 2 + 0.15, b.d / 2 - 0.15]) B.add('steelDark', pl(cyl(0.05, 0.05, 0.05, 6, s, y, z)));
        for (const sx of [-1, 1]) B.add('oxide', pl(bx(0.14, b.h - 2 * fl, b.d - 0.1, sx * (b.w / 2 - 0.3), b.h / 2, 0)));
        break;
      }
    }
  }

  /* ---------------------------------------------------------------- round cover */
  private circlePiece(c: KrCircle, B: Buckets, std: (col: string, r: number, mt: number, e?: THREE.MeshStandardMaterialParameters) => THREE.MeshStandardMaterial, low: boolean) {
    switch (c.kind) {
      case 'pylon': {
        if (!B.has('craneYellow')) B.def('craneYellow', std('#d9a21e', 0.5, 0.6));
        const H = 14, s = c.r * 1.7, lvl = 2.2;
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.add('craneYellow', bx(0.24, H, 0.24, c.x + sx * s / 2, H / 2, c.z + sz * s / 2));
        const diag = Math.hypot(s, lvl), ang = Math.atan2(lvl, s);
        for (let y = 0; y < H - 0.5; y += lvl) {
          for (let f = 0; f < 4; f++) {
            const ry = (f * Math.PI) / 2;
            const ring = new THREE.BoxGeometry(s, 0.12, 0.12).translate(0, y + lvl, s / 2).rotateY(ry).translate(c.x, 0, c.z);
            B.add('craneYellow', ring);
            if (!low) {
              const d = new THREE.BoxGeometry(diag, 0.09, 0.09).rotateZ((f % 2 ? 1 : -1) * ang).translate(0, y + lvl / 2, s / 2).rotateY(ry).translate(c.x, 0, c.z);
              B.add('craneYellow', d);
            }
          }
        }
        B.add('steelDark', bx(s + 0.8, 0.4, s + 0.8, c.x, 0.2, c.z));
        B.add('glowAmber', new THREE.SphereGeometry(0.2, 8, 6).translate(c.x, H + 0.3, c.z));
        break;
      }
      case 'tank': {
        if (!B.has('tankWhite')) B.def('tankWhite', std('#e4e6ea', 0.45, 0.4));
        const H = c.h;
        B.add('tankWhite', cyl(c.r, c.r, H, low ? 16 : 28, c.x, H / 2, c.z));
        B.add('tankWhite', new THREE.SphereGeometry(c.r, low ? 16 : 28, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.35, 1).translate(c.x, H, c.z));
        for (const y of [0.5, H - 0.6]) B.add('steelDark', new THREE.TorusGeometry(c.r + 0.02, 0.07, 6, low ? 16 : 28).rotateX(Math.PI / 2).translate(c.x, y, c.z));
        B.add('glowAmber', new THREE.TorusGeometry(c.r + 0.03, 0.04, 4, low ? 16 : 28).rotateX(Math.PI / 2).translate(c.x, H * 0.5, c.z));
        const lx = c.x + Math.sign(-c.x || 1) * (c.r + 0.12);
        for (const dz of [-0.25, 0.25]) B.add('steelDark', bx(0.06, H, 0.06, lx, H / 2, c.z + dz));
        for (let y = 0.3; y < H; y += 0.35) B.add('steelDark', bx(0.05, 0.04, 0.5, lx, y, c.z));
        break;
      }
      case 'rock': {
        if (!B.has('rock')) B.def('rock', std('#ffffff', 0.95, 0, { vertexColors: true, flatShading: true }), true);
        const g = new THREE.IcosahedronGeometry(1, low ? 1 : 2);
        const pos = g.getAttribute('position') as THREE.BufferAttribute;
        const cols = new Float32Array(pos.count * 3);
        const base = new THREE.Color('#a8784c');
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          const n = smoothN(x * 2.1 + c.x, y * 2.3, z * 2.1 + c.z);
          const k = 0.78 + n * 0.38;
          pos.setXYZ(i, x * k, y * k, z * k);
          const cc = base.clone().multiplyScalar(0.75 + n * 0.4 + (y > 0.5 ? 0.1 : 0));
          cols[i * 3] = cc.r; cols[i * 3 + 1] = cc.g; cols[i * 3 + 2] = cc.b;
        }
        g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
        g.scale(c.r * 1.08, c.h * 0.62, c.r * 1.0).rotateY(c.x * 0.7).translate(c.x, c.h * 0.42, c.z);
        g.computeVertexNormals();
        B.add('rock', g);
        break;
      }
      case 'pillar': {
        if (!B.has('ice')) B.def('ice', new THREE.MeshStandardMaterial({ color: '#a8dcff', roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.72, emissive: new THREE.Color('#1a6aa8'), emissiveIntensity: 0.35 }));
        if (!B.has('iceCore')) B.def('iceCore', new THREE.MeshBasicMaterial({ color: new THREE.Color('#7fe8ff').multiplyScalar(1.8), toneMapped: false }), false, false);
        B.add('ice', new THREE.CylinderGeometry(c.r * 0.92, c.r, c.h, 6).translate(c.x, c.h / 2, c.z));
        B.add('ice', new THREE.ConeGeometry(c.r * 0.92, 1.2, 6).translate(c.x, c.h + 0.6, c.z));
        B.add('iceCore', new THREE.CylinderGeometry(c.r * 0.3, c.r * 0.38, c.h * 0.86, 6).translate(c.x, c.h * 0.46, c.z));
        for (let k = 0; k < 3; k++) { const a = k * 2.1 + c.x; B.add('ice', new THREE.ConeGeometry(0.35, 1.6, 5).rotateZ(0.35).rotateY(a).translate(c.x + Math.cos(a) * c.r, 0.6, c.z + Math.sin(a) * c.r)); }
        if (!B.has('snow')) B.def('snow', std('#f2f6fb', 0.9, 0));
        B.add('snow', new THREE.SphereGeometry(c.r * 1.35, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.18, 1).translate(c.x, 0, c.z));
        break;
      }
      case 'vat': {
        if (!B.has('vatSteel')) B.def('vatSteel', std('#3a3d44', 0.4, 0.85));
        const Hb = 1.7;
        B.add('vatSteel', new THREE.CylinderGeometry(c.r, c.r * 0.9, Hb, low ? 16 : 28, 1, true).translate(c.x, Hb / 2, c.z));
        B.add('vatSteel', new THREE.TorusGeometry(c.r, 0.12, 8, low ? 16 : 28).rotateX(Math.PI / 2).translate(c.x, Hb, c.z));
        for (const y of [0.35, 1.0]) B.add('steelDark', new THREE.TorusGeometry(c.r * 0.96, 0.06, 6, low ? 16 : 28).rotateX(Math.PI / 2).translate(c.x, y, c.z));
        for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2 + 0.4; B.add('steelDark', bx(0.25, 0.5, 0.25, c.x + Math.cos(a) * c.r, 0.25, c.z + Math.sin(a) * c.r)); }
        if (!this.moltenMat) this.moltenMat = new THREE.ShaderMaterial({ vertexShader: moltenVert, fragmentShader: moltenFrag, uniforms: { uTime: { value: 0 } }, toneMapped: false });
        if (!B.has('molten')) B.def('molten', this.moltenMat, false, false);
        B.add('molten', new THREE.CircleGeometry(c.r * 0.94, low ? 16 : 28).rotateX(-Math.PI / 2).translate(c.x, Hb - 0.12, c.z));
        if (!B.has('heat')) B.def('heat', new THREE.MeshBasicMaterial({ color: '#ff7a2a', transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }), false, false);
        B.add('heat', new THREE.CylinderGeometry(c.r * 0.6, c.r * 0.9, 3.5, 16, 1, true).translate(c.x, Hb + 1.75, c.z));
        break;
      }
    }
  }

  /* ---------------------------------------------------------------- decorations in the apron */
  private decor(m: KrMap, B: Buckets, low: boolean, std: (c: string, r: number, mt: number, e?: THREE.MeshStandardMaterialParameters) => THREE.MeshStandardMaterial, glow: (h: string, k?: number) => THREE.MeshBasicMaterial, own: <T extends Disposable>(x: T) => T, inst: (g: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], colors?: THREE.Color[]) => THREE.InstancedMesh, containers: THREE.Matrix4[], contCols: THREE.Color[], CONT: string[]) {
    const W2 = m.W / 2, D2 = m.D / 2;
    const r = rnd(m.W * 7 + m.D);
    if (m.id === 'docks') {
      // container stacks behind the short walls
      for (const sx of [-1, 1]) for (let z = -D2 + 3.5; z <= D2 - 3.5; z += 7.2) {
        if (Math.abs(z) < 5) continue;
        const layers = 1 + Math.floor(r() * 3);
        for (let l = 0; l < layers; l++) { containers.push(M4(sx * (W2 + 3.2), 1.3 + l * 2.6, z + (r() - 0.5) * 0.4, Math.PI / 2, 6.1, 2.6, 2.44)); contCols.push(new THREE.Color(CONT[Math.floor(r() * CONT.length)])); }
      }
      // light poles along the long walls
      const poles: THREE.Matrix4[] = [], heads: THREE.Matrix4[] = [];
      for (const sz of [-1, 1]) for (let x = -W2 + 6; x <= W2 - 6; x += 12) { poles.push(M4(x, 5, sz * (D2 + 2.6))); heads.push(M4(x, 10.1, sz * (D2 + 2.0), 0)); }
      const pg = cyl(0.12, 0.18, 10, 8);
      inst(pg, std('#2a2e36', 0.4, 0.8), poles);
      inst(new THREE.BoxGeometry(1.3, 0.25, 0.6), glow('#ffcf7a', 2.6), heads);
      // bollards
      const bol: THREE.Matrix4[] = [];
      for (const sz of [-1, 1]) for (let x = -W2 + 3; x <= W2 - 3; x += 4) bol.push(M4(x, 0.4, sz * (D2 + 1.2)));
      inst(cyl(0.18, 0.22, 0.8, 10), std('#d9a21e', 0.5, 0.5), bol);
    } else if (m.id === 'quarry') {
      const sh: THREE.Matrix4[] = [], rk: THREE.Matrix4[] = [];
      const count = low ? 30 : 70;
      for (let k = 0; k < count; k++) {
        const side = Math.floor(r() * 4), t = r() * 2 - 1, off = 1.4 + r() * 4.4;
        const x = side < 2 ? t * (W2 + 4) : (side === 2 ? 1 : -1) * (W2 + off), z = side < 2 ? (side === 0 ? 1 : -1) * (D2 + off) : t * (D2 + 4);
        if (k % 3) sh.push(M4(x, 0.3, z, r() * 3, 0.5 + r() * 0.7, 0.4 + r() * 0.5, 0.5 + r() * 0.7)); else rk.push(M4(x, 0.25, z, r() * 3, 0.5 + r(), 0.35 + r() * 0.4, 0.5 + r()));
      }
      inst(new THREE.IcosahedronGeometry(0.6, 0), std('#6a6a3a', 0.95, 0, { flatShading: true }), sh);
      inst(new THREE.DodecahedronGeometry(0.8, 0), std('#9a7050', 0.95, 0, { flatShading: true }), rk);
      // quarry dump truck parked in a corner
      B.def('truck', std('#e0a020', 0.5, 0.4));
      const tx = W2 + 3.6, tz = -D2 + 6;
      B.add('truck', bx(2.6, 1.5, 6, tx, 2.2, tz));
      B.add('truck', bx(2.6, 1.6, 2, tx, 2.3, tz + 3.8));
      B.add('steelDark', bx(2.2, 0.6, 7.8, tx, 1.2, tz + 0.8));
      B.add('glowWhite', bx(2.2, 0.15, 0.05, tx, 2.2, tz + 4.82));
      for (const wz of [-1.8, 0.4, 3.6]) for (const sx of [-1, 1]) B.add('steelDark', new THREE.CylinderGeometry(0.75, 0.75, 0.5, 14).rotateZ(Math.PI / 2).translate(tx + sx * 1.3, 0.75, tz + wz));
    } else if (m.id === 'rink') {
      const snow: THREE.Matrix4[] = [];
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let k = 0; k < (low ? 2 : 4); k++) snow.push(M4(sx * (W2 + 2 + r() * 3), 0, sz * (D2 + 2 + r() * 3), r() * 3, 2 + r() * 1.5, 0.6 + r() * 0.5, 2 + r() * 1.5));
      inst(new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), std('#f2f6fb', 0.85, 0), snow);
      // floodlight towers at the corners
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const x = sx * (W2 + 4.5), z = sz * (D2 + 4.5);
        B.add('steelDark', bx(0.4, 16, 0.4, x, 8, z));
        const face = Math.atan2(-z, -x);
        const panel = new THREE.BoxGeometry(0.3, 1.6, 3.2).rotateY(-face).translate(x, 16.2, z);
        B.add('steelDark', panel);
        const lamp = new THREE.BoxGeometry(0.06, 1.3, 2.9).translate(-0.18, 0, 0).rotateY(-face).translate(x, 16.2, z);
        B.add('glowWhite', lamp);
      }
    } else {
      // smoke stacks with red and white bands
      const tex = own(texBands());
      B.def('stack', std('#ffffff', 0.7, 0.2, { map: tex }));
      for (const [sx, sz] of [[-1, -1], [1, 1], [1, -1]] as [number, number][]) {
        const x = sx * (W2 + 4), z = sz * (D2 - 7);
        B.add('stack', new THREE.CylinderGeometry(1.0, 1.3, 20, low ? 12 : 20, 1, true).translate(x, 10, z));
        B.add('steelDark', new THREE.TorusGeometry(1.0, 0.12, 6, 18).rotateX(Math.PI / 2).translate(x, 20, z));
        B.add('glowAmber', new THREE.CircleGeometry(0.9, 16).rotateX(-Math.PI / 2).translate(x, 19.6, z));
        B.add('glowAmber', new THREE.SphereGeometry(0.2, 8, 6).translate(x + 1.1, 18, z));
      }
      // pipe runs along the long sides
      B.def('pipe', std('#6a6e76', 0.4, 0.85));
      for (const sz of [-1, 1]) for (const y of [0.6, 1.4]) B.add('pipe', new THREE.CylinderGeometry(0.28, 0.28, m.W + 4, 12).rotateZ(Math.PI / 2).translate(0, y, sz * (D2 + 2.4)));
      for (const sz of [-1, 1]) for (let x = -W2; x <= W2; x += 8) B.add('steelDark', bx(0.3, 2, 0.8, x, 1, sz * (D2 + 2.4)));
    }
    void glow;
  }

  /* ---------------------------------------------------------------- per frame */
  update(d: ArenaDyn) {
    const m = this.map, wall = d.wall;
    const dt = Math.max(0, Math.min(0.1, wall - this.wallT)); this.wallT = wall; void dt;
    this.floorU.uTime.value = wall;
    const ringOn = d.type === 'final' && d.ring < 90;
    this.floorU.uRing.value = ringOn ? d.ring : 999;
    this.ringMesh.visible = ringOn;
    if (ringOn) { this.ringMesh.scale.set(d.ring, 1, d.ring); this.ringMat.uniforms.uTime.value = wall; }
    if (this.moltenMat) this.moltenMat.uniforms.uTime.value = wall;
    for (const s of this.scrollTex) s.tex.offset.x = -((wall * s.speed) / s.period) % 1;
    // ---- crates
    const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(), e = new THREE.Euler();
    m.crates.forEach((c, i) => {
      const st = this.crateState[i];
      const vis = d.crateVisible(c.id);
      if (vis && !st.shown) st.since = wall;
      st.shown = vis;
      const u = Math.min(1, (wall - st.since) / 0.35);
      const pop = vis ? (u >= 1 ? 1 : 1 + 2.2 * Math.pow(u - 1, 3) + 1.2 * Math.pow(u - 1, 2)) : 0;
      const s = Math.max(0, pop);
      e.set(0.25, wall * 1.4 + i, 0.15); q.setFromEuler(e);
      v.set(c.x, 1.05 + Math.sin(wall * 2.1 + i * 1.3) * 0.14, c.z); sc.setScalar(s * 1.0);
      this.crateMesh.setMatrixAt(i, mat.compose(v, q, sc));
      q.identity(); v.set(c.x, 0.04, c.z); sc.setScalar(vis ? 1 + Math.sin(wall * 3 + i) * 0.06 : 0.0001);
      this.crateRing.setMatrixAt(i, mat.compose(v, q, sc));
    });
    this.crateMesh.instanceMatrix.needsUpdate = true;
    this.crateRing.instanceMatrix.needsUpdate = true;
    // ---- presses
    if (this.presses) {
      if (!this.presses.mesh) this.buildPresses();
      const P = this.presses;
      P.items.forEach((it, i) => {
        const u = ((wall * 0.42 + it.phase) % 1 + 1) % 1;
        const k = u < 0.62 ? 0 : u < 0.68 ? (u - 0.62) / 0.06 : u < 0.78 ? 1 : 1 - (u - 0.78) / 0.22;
        const y = it.top - (it.top - it.bottom) * Math.max(0, Math.min(1, k * k * (3 - 2 * k)));
        q.setFromEuler(e.set(0, -it.rot, 0));
        P.mesh.setMatrixAt(i, mat.compose(v.set(it.x, y, it.z), q, sc.set(it.w, 0.7, it.d)));
        const len = Math.max(0.05, it.top + 0.95 - y);
        P.rods.setMatrixAt(i, mat.compose(v.set(it.x, y + len / 2, it.z), q, sc.set(1, len, 1)));
      });
      P.mesh.instanceMatrix.needsUpdate = true; P.rods.instanceMatrix.needsUpdate = true;
    }
    // ---- flags
    const flagOn = d.type === 'flag';
    this.flagGroup.visible = flagOn;
    if (flagOn) this.flags.forEach((f, team) => {
      const fs = d.flags[team];
      const state = fs?.state ?? 0;
      f.obj.visible = state !== 1;
      if (!f.obj.visible) return;
      if (state === 2) f.obj.position.set(fs.x, 0, fs.z); else f.obj.position.set(f.home.x, 0, f.home.y);
      f.beacon.visible = state === 2;
      f.beaconMat.opacity = 0.18 + 0.14 * Math.abs(Math.sin(wall * 4));
      const pos = f.cloth.geometry.getAttribute('position') as THREE.BufferAttribute;
      const b0 = f.base0;
      for (let i = 0; i < pos.count; i++) {
        const x = b0[i * 3], y = b0[i * 3 + 1];
        const k = x / 1.7;
        pos.setXYZ(i, x - k * k * 0.08, y + Math.sin(x * 2.5 - wall * 5.2 + team) * 0.04 * k, Math.sin(x * 3.2 - wall * 6.5 + team * 1.7) * 0.16 * k + Math.sin(y * 4 - wall * 4) * 0.03 * k);
      }
      pos.needsUpdate = true;
      f.cloth.geometry.computeVertexNormals();
    });
    // ---- crown
    const crownOn = d.type === 'crown';
    this.crownGroup.visible = crownOn;
    if (crownOn) {
      const home = Math.hypot(d.crown.x - m.crown.x, d.crown.z - m.crown.z) < 0.3;
      this.crownObj.visible = !d.crown.carried;
      this.crownBeacon.visible = !d.crown.carried;
      const cx = d.crown.x - m.crown.x, cz = d.crown.z - m.crown.z;
      this.crownObj.position.set(cx, (home ? 2.2 : 1.5) + Math.sin(wall * 1.8) * 0.15, cz);
      this.crownObj.rotation.y = wall * 0.9;
      this.crownBeacon.position.set(cx, 0, cz);
      (this.crownBeacon.material as THREE.MeshBasicMaterial).opacity = home ? 0.1 : 0.16 + 0.12 * Math.abs(Math.sin(wall * 4));
    }
    // ---- mines
    const n = Math.min(MAX_MINES, d.mines.length);
    for (let i = 0; i < n; i++) {
      const mn = d.mines[i];
      q.identity();
      this.mineBody.setMatrixAt(i, mat.compose(v.set(mn.x, 0, mn.z), q, sc.setScalar(1)));
      const armed = d.t - mn.t > 0.5;
      const on = armed ? Math.sin((d.t - mn.t) * 9) > 0 : true;
      this.mineLight.setMatrixAt(i, mat.compose(v.set(mn.x, 0, mn.z), q, sc.setScalar(on ? (armed ? 1.3 : 0.8) : 0.0001)));
    }
    this.mineBody.count = n; this.mineLight.count = n;
    this.mineBody.instanceMatrix.needsUpdate = true; this.mineLight.instanceMatrix.needsUpdate = true;
  }

  private buildPresses() {
    const P = this.presses!;
    const own = <T extends Disposable>(x: T) => { this.trash.push(x); return x; };
    const headGeo = own(new THREE.BoxGeometry(1, 1, 1));
    const tex = own(texHazard());
    const headMat = own(new THREE.MeshStandardMaterial({ color: '#ffffff', map: tex, roughness: 0.55, metalness: 0.4 }));
    P.mesh = new THREE.InstancedMesh(headGeo, headMat, P.items.length); P.mesh.castShadow = true;
    const rodGeo = own(new THREE.CylinderGeometry(0.28, 0.28, 1, 14));
    const rodMat = own(new THREE.MeshStandardMaterial({ color: '#d8dde6', roughness: 0.15, metalness: 1 }));
    P.rods = new THREE.InstancedMesh(rodGeo, rodMat, P.items.length);
    this.group.add(P.mesh, P.rods);
  }

  dispose() {
    for (const t of this.trash) t.dispose();
    this.crateMesh.dispose(); this.crateRing.dispose(); this.mineBody.dispose(); this.mineLight.dispose();
    this.presses?.mesh?.dispose(); this.presses?.rods?.dispose();
    this.beacons?.dispose();
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mt of mats) {
        const sm = mt as THREE.MeshStandardMaterial;
        if (sm.map) sm.map.dispose();
        if (sm.emissiveMap) sm.emissiveMap.dispose();
        mt.dispose();
      }
      mesh.geometry?.dispose();
    });
  }
}
