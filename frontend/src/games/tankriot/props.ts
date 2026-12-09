/**
 * Tank Riot destructible structures as proper battlefield props (procedural, merged per material):
 *  - pylon  -> comms tower: buried concrete footing, tapering steel lattice, equipment cabinet, grated platform,
 *              relay dish, whip antenna with a blinking beacon;
 *  - bunker -> concrete pillbox: chamfered casemate with a lit firing slit, armoured door, roof sandbags and
 *              periscope, sandbag wall at the foot, exposed rebar on a chipped corner.
 * Both keep the sim footprint (x0..x1, base..top). On destruction they topple and sink, leaving a rubble pile with
 * bent rebar. Three draw calls per structure plus the shared rubble.
 */
import * as THREE from 'three';
import { GeoBuilder, beamAt, boxAt, latticeMast } from '../common/stadium/build';
import type { TrLook } from './look';

export interface PropKit { concrete: THREE.MeshStandardMaterial; metal: THREE.MeshStandardMaterial; emit: THREE.MeshBasicMaterial; dispose(): void }

export function makePropKit(look: TrLook): PropKit {
  const concrete = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.02 });
  const tint = look.cover === 2 ? 0.55 : 1;
  concrete.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN2;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN2 = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWP; varying vec3 vWN2;
        float ch(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float cn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(ch(i), ch(i + vec2(1.0, 0.0)), f.x), mix(ch(i + vec2(0.0, 1.0)), ch(i + vec2(1.0, 1.0)), f.x), f.y); }
      `)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec3 an = abs(vWN2);
        vec2 uv = an.x > an.z ? vWP.zy : vWP.xy; if (an.y > 0.7) uv = vWP.xz;
        float n = cn(uv * 1.3) * 0.5 + cn(uv * 4.7) * 0.3 + ch(floor(uv * 30.0)) * 0.2;
        float streak = cn(vec2(uv.x * 3.0, uv.y * 0.25)) * smoothstep(0.7, 0.0, an.y);
        float pock = step(0.93, ch(floor(uv * 9.0)));
        diffuseColor.rgb *= (0.78 + 0.35 * n) * (1.0 - streak * 0.25) * (1.0 - pock * 0.35) * ${tint.toFixed(2)};
      }`);
  };
  concrete.customProgramCacheKey = () => `sax-tr-concrete-${tint}`;
  const metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.7 });
  const emit = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  return { concrete, metal, emit, dispose() { concrete.dispose(); metal.dispose(); emit.dispose(); } };
}

export interface PropBuild { group: THREE.Group; beacon: THREE.Mesh | null; geos: THREE.BufferGeometry[]; rubble: THREE.Group }

const C = (h: string) => new THREE.Color(h);
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function sandbag(b: GeoBuilder, x: number, y: number, z: number, rot: number, col: THREE.Color) {
  const g = new THREE.SphereGeometry(0.5, 8, 5);
  g.scale(0.72, 0.28, 0.42);
  g.rotateY(rot);
  g.translate(x, y, z);
  b.push(g, col, 0.85 + ((x * 13.1 + z * 7.7) % 0.3));
}

export function buildProp(kind: string, x0: number, x1: number, base: number, top: number, look: TrLook, kit: PropKit, shadows: boolean): PropBuild {
  const w = x1 - x0, h = top - base, cx = (x0 + x1) / 2;
  const conc = new GeoBuilder(), met = new GeoBuilder(), emi = new GeoBuilder();
  const concrete = C(look.cover === 1 ? '#8a9098' : '#7a7670');
  const concDark = concrete.clone().multiplyScalar(0.6);
  const steel = C('#4a5058'), steelDark = C('#23262b'), rust = C('#6a3a22');
  const bagCol = C(look.cover === 1 ? '#b8b4a6' : '#8a7a58');
  const amber = C('#ffb02d').multiplyScalar(2.2);
  const snow = C('#eef3f8');
  let beacon: THREE.Mesh | null = null;
  const group = new THREE.Group();
  const bx = (b: GeoBuilder, sx: number, sy: number, sz: number, x: number, y: number, z: number, col: THREE.Color, k = 1) => boxAt(b, sx, sy, sz, v3(x, y, z), null, col, k);

  if (kind === 'pylon') {
    // footing (buried 1 m), hazard banding
    bx(conc, w + 0.8, 2.2, 3.4, 0, -h / 2 + 0.6, 0, concrete);
    for (let k = 0; k < 6; k++) bx(met, (w + 0.84) / 6, 0.3, 3.44, -(w + 0.8) / 2 + ((k + 0.5) * (w + 0.8)) / 6, -h / 2 + 1.45, 0, k % 2 ? C('#141414') : C('#d9a426'));
    // lattice
    const lb = v3(0, -h / 2 + 1.7, 0);
    latticeMast(met, lb, h - 2.6, w * 0.46, w * 0.22, Math.max(4, Math.round(h / 1.6)), steel, 0.2, 0.07);
    // cabinet + platform
    bx(met, w * 0.7, 1.3, 1.0, 0, -h / 2 + 3.2, 1.05, steelDark);
    bx(emi, 0.5, 0.06, 0.02, -0.1, -h / 2 + 3.6, 1.56, amber);
    bx(emi, 0.08, 0.08, 0.02, 0.25, -h / 2 + 3.3, 1.56, C('#3dffb0').multiplyScalar(2));
    const py = -h / 2 + 1.7 + (h - 2.6) * 0.66;
    bx(met, w * 0.95, 0.12, w * 0.95, 0, py, 0, steelDark);
    for (const s of [-1, 1]) { bx(met, w * 0.95, 0.5, 0.05, 0, py + 0.3, s * w * 0.47, steel, 0.9); bx(met, 0.05, 0.5, w * 0.95, s * w * 0.47, py + 0.3, 0, steel, 0.9); }
    // relay dish facing the crowd
    const dish = new THREE.SphereGeometry(0.9, 14, 6, 0, Math.PI * 2, 0, 0.9);
    dish.rotateX(Math.PI / 2); dish.translate(0, py + 1.3, 0.55);
    met.push(dish, C('#c8ccd2'));
    beamAt(met, v3(0, py + 1.3, 0.1), v3(0, py + 1.3, 1.2), 0.06, steelDark);
    // whip antenna + beacon cap
    beamAt(met, v3(0, h / 2 - 1, 0), v3(0, h / 2 + 1.6, 0), 0.08, steelDark);
    bx(met, w * 0.5, 0.2, w * 0.5, 0, h / 2 - 0.95, 0, steel);
    if (look.cover === 1) { bx(conc, w + 0.9, 0.18, 3.5, 0, -h / 2 + 1.8, 0, snow); bx(conc, w * 0.97, 0.1, w * 0.97, 0, py + 0.11, 0, snow); }
    const bm = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff3020').multiplyScalar(4), toneMapped: false }));
    bm.position.set(0, h / 2 + 1.7, 0);
    group.add(bm);
    beacon = bm;
  } else {
    // casemate: chamfered profile extruded along z
    const dz = 5.4;
    const sh = new THREE.Shape();
    const hw = w / 2, tw = w * 0.36, yb = -h / 2, yt = h / 2;
    sh.moveTo(-hw, yb); sh.lineTo(hw, yb); sh.lineTo(hw, yb + h * 0.55); sh.lineTo(tw, yt); sh.lineTo(-tw * 0.8, yt); sh.lineTo(-hw + 0.5, yt - 0.6); sh.lineTo(-hw, yb + h * 0.5); sh.closePath();
    const body = new THREE.ExtrudeGeometry(sh, { depth: dz, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.12, bevelSegments: 1 });
    body.translate(0, 0, -dz / 2);
    conc.push(body, concrete);
    // firing slit (recess + warm interior)
    const sy = yb + h * 0.62;
    bx(conc, w * 0.55, 0.55, 0.3, -0.2, sy, dz / 2 + 0.05, concDark.clone().multiplyScalar(0.4));
    bx(emi, w * 0.5, 0.2, 0.05, -0.2, sy - 0.05, dz / 2 + 0.16, C('#ff9a3a').multiplyScalar(look.night > 0.5 ? 1.6 : 0.9));
    bx(conc, w * 0.62, 0.18, 0.5, -0.2, sy + 0.38, dz / 2 + 0.12, concrete, 1.1);
    // number stencil plate + amber lamp
    bx(met, 1.0, 0.6, 0.06, hw - 1.1, yb + h * 0.3, dz / 2 + 0.14, C('#c89a2a'));
    bx(emi, 0.25, 0.12, 0.08, hw - 1.1, yb + h * 0.48, dz / 2 + 0.16, amber);
    // armoured door on the end
    bx(met, 0.12, 2.0, 1.2, hw + 0.08, yb + 2.1, 0.6, steelDark);
    bx(met, 0.14, 0.12, 0.6, hw + 0.12, yb + 2.1, 0.6, steel);
    // roof sandbags + periscope
    for (let k = 0; k < 4; k++) sandbag(conc, -tw * 0.5 + k * 0.62, yt + 0.12, -dz / 2 + 0.9 + (k % 2) * 0.3, 0.2 * k, bagCol);
    beamAt(met, v3(tw * 0.4, yt, -0.6), v3(tw * 0.4, yt + 1.1, -0.6), 0.16, steelDark);
    bx(met, 0.3, 0.16, 0.3, tw * 0.4, yt + 1.15, -0.5, steelDark);
    // sandbag wall at the foot (two staggered rows)
    for (let row = 0; row < 2; row++) for (let k = 0; k < Math.ceil((w + 1.5) / 0.66); k++) sandbag(conc, -hw - 0.6 + k * 0.66 + row * 0.33, yb + 1.15 + row * 0.27, dz / 2 + 0.75, (k % 3) * 0.12, bagCol);
    // chipped corner with rebar
    for (let k = 0; k < 5; k++) {
      const rx = -tw * 0.8 - 0.1 + k * 0.18, rz = -dz / 2 + 0.4 + (k % 3) * 0.5;
      beamAt(met, v3(rx, yt - 0.3, rz), v3(rx + 0.15 * Math.sin(k * 2.1), yt + 0.6 + (k % 2) * 0.4, rz + 0.2 * Math.cos(k)), 0.05, rust);
    }
    if (look.cover === 1) { bx(conc, tw * 1.8, 0.16, dz - 0.2, -tw * 0.1, yt + 0.06, 0, snow); }
  }

  const geos: THREE.BufferGeometry[] = [];
  const meshOf = (b: GeoBuilder, m: THREE.Material, cast: boolean) => {
    if (b.empty) return;
    const g = b.geometry(); geos.push(g);
    const mesh = new THREE.Mesh(g, m); mesh.castShadow = shadows && cast; mesh.receiveShadow = shadows;
    group.add(mesh);
  };
  meshOf(conc, kit.concrete, true);
  meshOf(met, kit.metal, true);
  meshOf(emi, kit.emit, false);
  if (beacon) geos.push(beacon.geometry);
  group.position.set(cx, (base + top) / 2, 0);

  // rubble pile (shown after destruction): broken slabs, chunks, bent rebar
  const rb = new GeoBuilder(), rm = new GeoBuilder();
  let s = Math.round(cx * 100) + 7;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const n = kind === 'pylon' ? 10 : 18;
  for (let k = 0; k < n; k++) {
    const g = new THREE.DodecahedronGeometry(0.4 + r() * (kind === 'pylon' ? 0.5 : 0.9), 0);
    g.scale(1, 0.55 + r() * 0.4, 1); g.rotateY(r() * 6); g.rotateZ((r() - 0.5) * 0.8);
    g.translate((r() - 0.5) * (w + 1.5), r() * 0.6, (r() - 0.5) * 3.6);
    rb.push(g, concrete, 0.6 + r() * 0.5);
  }
  for (let k = 0; k < 6; k++) { const ax = (r() - 0.5) * w, az = (r() - 0.5) * 2.5; beamAt(rm, v3(ax, 0.2, az), v3(ax + (r() - 0.5) * 1.6, 0.9 + r() * 1.2, az + (r() - 0.5)), 0.06, kind === 'pylon' ? steel : rust); }
  if (kind === 'pylon') for (let k = 0; k < 3; k++) beamAt(rm, v3((r() - 0.5) * w, 0.3, (r() - 0.5) * 2), v3((r() - 0.5) * w * 2.5, 0.5 + r() * 0.8, (r() - 0.5) * 3), 0.16, steel);
  const rubble = new THREE.Group();
  for (const [b, m] of [[rb, kit.concrete], [rm, kit.metal]] as const) {
    if (b.empty) continue;
    const g = b.geometry(); geos.push(g);
    const mesh = new THREE.Mesh(g, m); mesh.castShadow = shadows; mesh.receiveShadow = shadows;
    rubble.add(mesh);
  }
  rubble.position.set(cx, base + 0.8, 0);
  rubble.visible = false;
  return { group, beacon, geos, rubble };
}
