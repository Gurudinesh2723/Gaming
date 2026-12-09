/**
 * Original Turbo Drift karts: low open wheel racers piloted by a glowing AI core under a halo. Built once per chassis
 * from extruded side profiles and primitives, merged into one geometry per material slot:
 *   paint (livery shader: primary + secondary pattern in object space), accent (secondary), carbon (dark trim),
 *   glow (core, LED strips; emissive in the kart colour), tail (rear light bar).
 * Kart local frame: +X forward, +Y up, +Z = right of travel (track d > 0).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { KartChassisId, KartLivery } from '@vortrix/sim';

export interface KartModel {
  paint: THREE.BufferGeometry; accent: THREE.BufferGeometry; carbon: THREE.BufferGeometry; glow: THREE.BufferGeometry; tail: THREE.BufferGeometry;
  wheels: { x: number; z: number; r: number; w: number }[];
  exhaust: THREE.Vector3[];
  /** nose top point + slope for the number decal */
  nose: { x: number; y: number; slope: number };
  len: number; wid: number;
}

interface Spec { L: number; W: number; H: number; pod: number; podW: number; wingW: number; wingH: number; fw: number; rF: number; rR: number; track: number }
const SPECS: Record<KartChassisId, Spec> = {
  volt: { L: 1, W: 1, H: 1, pod: 1, podW: 1, wingW: 1, wingH: 1, fw: 1, rF: 0.26, rR: 0.3, track: 0.7 },
  razor: { L: 1.08, W: 0.94, H: 0.9, pod: 0.9, podW: 0.85, wingW: 0.92, wingH: 0.86, fw: 0.95, rF: 0.25, rR: 0.29, track: 0.68 },
  flux: { L: 0.96, W: 1.06, H: 1.02, pod: 1.05, podW: 1.05, wingW: 1.1, wingH: 1.12, fw: 1.18, rF: 0.27, rR: 0.31, track: 0.73 },
  surge: { L: 1.02, W: 1.04, H: 1.06, pod: 1.25, podW: 1.2, wingW: 1.02, wingH: 1.05, fw: 1.0, rF: 0.26, rR: 0.32, track: 0.72 },
};

function profile(points: [number, number][], depth: number, bevel: number, z: number) {
  const s = new THREE.Shape();
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 3, curveSegments: 6 });
  g.translate(0, 0, z - depth / 2);
  return g.toNonIndexed();
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number, rz = 0, ry = 0) => {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rz) g.rotateZ(rz);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return g.toNonIndexed();
};
const norm = (g: THREE.BufferGeometry) => { g.deleteAttribute('uv'); if (!g.getAttribute('normal')) g.computeVertexNormals(); return g; };
const mergeN = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs.map((g) => norm(g.index ? g.toNonIndexed() : g)))!;

const cache = new Map<KartChassisId, KartModel>();

export function kartModel(chassis: KartChassisId): KartModel {
  const hit = cache.get(chassis);
  if (hit) return hit;
  const S = SPECS[chassis] ?? SPECS.volt;
  const L = S.L, H = S.H, W = S.W;
  // main tub: wedge nose rising to the cockpit and the airbox behind the core
  const tub = profile([
    [1.28 * L, 0.2 * H], [0.95 * L, 0.27 * H], [0.45 * L, 0.4 * H], [0.18 * L, 0.46 * H], [-0.28 * L, 0.5 * H], [-0.42 * L, 0.66 * H],
    [-0.72 * L, 0.62 * H], [-1.08 * L, 0.48 * H], [-1.16 * L, 0.24 * H], [-0.95 * L, 0.12], [0.9 * L, 0.12],
  ], 0.5 * W, 0.07, 0);
  // side pods (energy cells) on both sides
  const podPts: [number, number][] = [[0.42 * L, 0.14], [0.3 * L, 0.36 * H * S.pod], [-0.15 * L, 0.42 * H * S.pod], [-0.8 * L, 0.38 * H * S.pod], [-0.92 * L, 0.16]];
  const podL = profile(podPts, 0.3 * S.podW, 0.06, -0.47 * W - 0.04 * S.podW);
  const podR = profile(podPts, 0.3 * S.podW, 0.06, 0.47 * W + 0.04 * S.podW);
  // front wing (main plane carbon, end plates accent), rear wing (plane accent, struts carbon)
  const fwW = 1.46 * W * S.fw;
  const frontPlane = box(0.34, 0.035, fwW, 1.12 * L, 0.11, 0, -0.08);
  const frontFlap = box(0.2, 0.03, fwW * 0.92, 1.0 * L, 0.17, 0, -0.32);
  const endF = [-1, 1].map((sd) => box(0.42, 0.2, 0.03, 1.08 * L, 0.18, (sd * fwW) / 2));
  const rwY = 0.86 * S.wingH;
  const rearPlane = box(0.34, 0.05, 1.3 * W * S.wingW, -1.06 * L, rwY, 0, 0.12);
  const rearFlap = box(0.2, 0.04, 1.24 * W * S.wingW, -1.2 * L, rwY + 0.11, 0, 0.42);
  const endR = [-1, 1].map((sd) => box(0.5, 0.36, 0.035, -1.1 * L, rwY - 0.02, (sd * 1.3 * W * S.wingW) / 2));
  const struts = [-1, 1].map((sd) => box(0.08, rwY - 0.42, 0.05, -1.02 * L, (rwY + 0.42) / 2, sd * 0.16));
  // halo + core cradle
  const halo = new THREE.TorusGeometry(0.27, 0.035, 8, 24, Math.PI * 1.25);
  halo.rotateZ(Math.PI * -0.12); halo.rotateY(Math.PI / 2); halo.translate(-0.02 * L, 0.6 * H, 0);
  const haloPost = box(0.05, 0.22, 0.05, 0.25 * L, 0.55 * H, 0, -0.5);
  const floor = box(2.0 * L, 0.05, 0.9 * W + 0.5, -0.05, 0.1, 0);
  const diffuser = box(0.3, 0.12, 0.8 * W, -1.12 * L, 0.16, 0, 0.3);
  // suspension arms (carbon)
  const arms: THREE.BufferGeometry[] = [];
  for (const [x, r] of [[0.82 * L, S.rF], [-0.78 * L, S.rR]] as const) for (const sd of [-1, 1]) {
    const a = box(0.05, 0.03, S.track - 0.18, x + 0.06, 0.26, (sd * (S.track - 0.18)) / 2 + sd * 0.12, 0, 0.12 * sd);
    const b = box(0.05, 0.03, S.track - 0.18, x - 0.06, r + 0.04, (sd * (S.track - 0.18)) / 2 + sd * 0.12, 0, -0.12 * sd);
    arms.push(a, b);
  }
  // core (glow sphere) + LED strips along the pods + nose tip light
  const core = new THREE.SphereGeometry(0.16 * H, 20, 14); core.translate(-0.05 * L, 0.62 * H, 0);
  const coreRing = new THREE.TorusGeometry(0.2 * H, 0.016, 6, 28); coreRing.rotateX(Math.PI / 2); coreRing.translate(-0.05 * L, 0.6 * H, 0);
  const ledL = box(1.0 * L, 0.03, 0.03, -0.28 * L, 0.25, -0.47 * W - 0.04 * S.podW - 0.17 * S.podW);
  const ledR = box(1.0 * L, 0.03, 0.03, -0.28 * L, 0.25, 0.47 * W + 0.04 * S.podW + 0.17 * S.podW);
  const noseLed = box(0.04, 0.03, 0.34, 1.3 * L, 0.21 * H, 0);
  const tail = box(0.04, 0.06, 0.62 * W, -1.2 * L, 0.32 * H, 0);
  const tailWing = box(0.03, 0.03, 1.24 * W * S.wingW, -1.26 * L, rwY + 0.16, 0, 0.42);
  // exhausts (carbon pipes)
  const pipes = [-1, 1].map((sd) => { const g = new THREE.CylinderGeometry(0.05, 0.06, 0.18, 10); g.rotateZ(Math.PI / 2); g.translate(-1.18 * L, 0.42 * H, sd * 0.16); return g; });

  const m: KartModel = {
    paint: mergeN([tub]),
    accent: mergeN([podL, podR, ...endF, rearPlane, rearFlap, ...endR, frontFlap]),
    carbon: mergeN([frontPlane, ...struts, halo, haloPost, floor, diffuser, ...arms, ...pipes]),
    glow: mergeN([core, coreRing, ledL, ledR, noseLed]),
    tail: mergeN([tail, tailWing]),
    wheels: [
      { x: 0.82 * L, z: -S.track, r: S.rF, w: 0.24 }, { x: 0.82 * L, z: S.track, r: S.rF, w: 0.24 },
      { x: -0.78 * L, z: -S.track - 0.03, r: S.rR, w: 0.32 }, { x: -0.78 * L, z: S.track + 0.03, r: S.rR, w: 0.32 },
    ],
    exhaust: [new THREE.Vector3(-1.28 * L, 0.42 * H, -0.16), new THREE.Vector3(-1.28 * L, 0.42 * H, 0.16)],
    nose: { x: 0.7 * L, y: 0.34 * H, slope: Math.atan2(0.13 * H, 0.5 * L) },
    len: 2.5 * L, wid: 1.6 * W,
  };
  for (const g of [m.paint, m.accent, m.carbon, m.glow, m.tail]) g.computeBoundingSphere();
  cache.set(chassis, m);
  return m;
}

export const LIVERY_ID: Record<KartLivery, number> = { solid: 0, split: 1, chevron: 2, pulse: 3, circuit: 4 };

/** Paint with an object space livery pattern (shared program, per kart uniforms). */
export function paintMaterial(primary: string, secondary: string, livery: KartLivery) {
  const m = new THREE.MeshPhysicalMaterial({ color: primary, roughness: 0.28, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.2 });
  const u = { uB: { value: new THREE.Color(secondary) }, uLiv: { value: LIVERY_ID[livery] ?? 0 } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vObj; uniform vec3 uB; uniform float uLiv;
float livMask(vec3 p) {
  if (uLiv < 0.5) return 0.0;
  if (uLiv < 1.5) return step(p.y, 0.3);
  if (uLiv < 2.5) { float c = fract((p.x * 1.6 + abs(p.z) * 2.2)); return step(0.62, c) * step(p.x, 1.0) * step(-0.9, p.x); }
  if (uLiv < 3.5) { float w = 0.05 + 0.04 * sin(p.x * 9.0); return step(abs(p.z - 0.05 * sin(p.x * 6.0)), w); }
  float gx = step(0.9, fract(p.x * 4.0)), gz = step(0.9, fract(p.z * 5.0 + 0.5));
  return max(gx * step(abs(p.z), 0.22), gz * step(0.2, abs(p.z))) * step(0.3, p.y);
}`).replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, uB, livMask(vObj));');
  };
  m.customProgramCacheKey = () => 'td-paint';
  return m;
}

/** Race number decal texture. */
export function numberTexture(n: number, fg: string, bg: string) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = bg; g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.fill();
  g.lineWidth = 6; g.strokeStyle = fg; g.stroke();
  g.fillStyle = fg; g.font = '900 64px Bahnschrift, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(n).padStart(2, '0'), 64, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Wheel geometries (tyre + glowing rim ring), unit radius & width, axle along Z. */
export function wheelGeometries() {
  const tyre = new THREE.CylinderGeometry(1, 1, 1, 28, 1); tyre.rotateX(Math.PI / 2);
  const rim = new THREE.TorusGeometry(0.62, 0.08, 6, 24); // face ring, in XY plane (axle Z)
  const rimB = rim.clone(); rim.translate(0, 0, 0.51); rimB.translate(0, 0, -0.51);
  return { tyre, rim: mergeGeometries([rim, rimB])! };
}
