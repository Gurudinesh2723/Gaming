/**
 * Tank Riot battlefield diorama: a deformable heightmap slab cut out of the earth.
 *  - top surface: procedural topsoil shader per venue look (grass and moss, snow cover, or ash with ember veins),
 *    bare rock on steep slopes, scorch + cooling ember glow per crater (vertex attribute: scorch, birth time);
 *  - cut faces: layered rock strata shader (wavy bands, sediment lines, pebbles, glowing seams), topsoil and roots
 *    under the surface edge, occlusion towards the base;
 *  - steel display tray with corner posts, bolted rails, hazard band and a stencilled front plate;
 *  - instanced decor that follows the deforming ground: grass tufts or dead stalks, boulders, tank traps.
 * Columns follow the sim heightmap (TR_COLS x TR_DX); only dirty column ranges are rewritten after a crater.
 */
import * as THREE from 'three';
import { TR_COLS, TR_DX } from '@vortrix/sim';
import type { TrLook } from './look';

export const W = 128;
export const ZD = 7;
export const BOTTOM = -8;
const NZ = 13;

/** low relief across the depth of the slab (keeps the tank lane at z ~ 0 flat) */
export function bumpAt(x: number, z: number) {
  const n = Math.sin(x * 0.61 + z * 1.7) * 0.18 + Math.sin(x * 1.9 - z * 0.8) * 0.09 + Math.sin(x * 0.17 + z * 0.43) * 0.22;
  const lane = Math.max(0, Math.min(1, (Math.abs(z) - 2.4) / 2.4));
  const lip = Math.max(0, (Math.abs(z) - (ZD - 0.9)) / 0.9);
  return n * lane - lip * lip * 0.42;
}

const NOISE = /* glsl */`
  float th(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float tn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(th(i), th(i + vec2(1.0, 0.0)), f.x), mix(th(i + vec2(0.0, 1.0)), th(i + vec2(1.0, 1.0)), f.x), f.y); }
  float tfbm(vec2 p) { return tn(p) * 0.5 + tn(p * 2.03 + 7.1) * 0.27 + tn(p * 4.1 + 3.3) * 0.15 + tn(p * 8.3 + 1.7) * 0.08; }
  float tvor(vec2 p) { vec2 i = floor(p), f = fract(p); float d = 1.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)); vec2 o = vec2(th(i + g), th(i + g + 17.3)); d = min(d, length(g + o - f)); } return d; }
`;

function topMaterial(look: TrLook) {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, metalness: 0, envMapIntensity: 0.5 });
  const u = {
    uSoil0: { value: new THREE.Color(look.soil[0]) }, uSoil1: { value: new THREE.Color(look.soil[1]) }, uGrowth: { value: new THREE.Color(look.growth) },
    uRock: { value: new THREE.Color(look.rock) }, uCover: { value: look.cover }, uSeam: { value: new THREE.Color(look.seam) }, uSeamI: { value: look.seamI }, uT: { value: 0 },
  };
  m.userData.u = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aHeat; varying vec2 vHeat; varying vec3 vLP; varying vec3 vWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeat = aHeat; vLP = transformed; vWN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vHeat; varying vec3 vLP; varying vec3 vWN;
        uniform vec3 uSoil0, uSoil1, uGrowth, uRock, uSeam; uniform float uCover, uSeamI, uT;
        ${NOISE}
        vec3 gEmit; float gRough;
      `)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec2 p = vLP.xz;
        float up = clamp(vWN.y, 0.0, 1.0);
        float slope = 1.0 - smoothstep(0.55, 0.9, up);
        float n1 = tfbm(p * 0.35), n2 = tfbm(p * 1.7 + 4.0), g = th(floor(p * 14.0));
        vec3 c = mix(uSoil0, uSoil1, n1) * (0.85 + 0.3 * n2);
        // pebbles
        float pv = tvor(p * 2.6);
        c = mix(c, uRock * (0.8 + 0.4 * g), (1.0 - smoothstep(0.12, 0.2, pv)) * 0.6);
        float rough = 0.95;
        float sc = clamp(vHeat.x, 0.0, 1.0);
        float edge = smoothstep(${(ZD - 0.5).toFixed(2)}, ${ZD.toFixed(2)}, abs(vLP.z));
        if (uCover < 0.5) {
          // grass and moss in patches, thinner on slopes and on the worn tank lane
          float lane = 1.0 - (1.0 - smoothstep(0.6, 2.2, abs(vLP.z))) * 0.55;
          float gr = smoothstep(0.38, 0.62, tfbm(p * 0.22 + 2.0) + n2 * 0.25) * (1.0 - slope * 0.85) * lane;
          vec3 gc = uGrowth * (0.6 + 0.6 * tfbm(p * 3.1)) * mix(vec3(1.0), vec3(1.25, 1.1, 0.55), smoothstep(0.5, 0.8, n1));
          c = mix(c, gc, gr * (1.0 - sc));
        } else if (uCover < 1.5) {
          // snow: settles on flat ground, wind scoured on slopes, trodden on the lane
          float sn = smoothstep(0.62, 0.86, up + n2 * 0.18) * (1.0 - (1.0 - smoothstep(0.4, 1.6, abs(vLP.z))) * 0.35 * n1);
          vec3 snow = uGrowth * (0.9 + 0.1 * n2) + vec3(-0.06, -0.02, 0.04) * (1.0 - up);
          c = mix(c, snow, sn * (1.0 - sc * 0.9));
          rough = mix(rough, 0.55, sn);
        } else {
          // ash crust with glowing ember veins
          float ash = smoothstep(0.3, 0.7, n1 + n2 * 0.3);
          c = mix(c, uGrowth * (0.8 + 0.3 * n2), ash * (1.0 - slope));
          float crack = 1.0 - smoothstep(0.0, 0.06, abs(tfbm(p * 0.5 + vec2(3.0, 1.0)) - 0.5));
          gEmit += uSeam * crack * uSeamI * 0.35 * (0.6 + 0.4 * sin(uT * 1.3 + p.x * 0.4));
        }
        // bare rock on steep slopes
        float rk = smoothstep(0.2, 0.7, slope + (n2 - 0.5) * 0.4);
        c = mix(c, uRock * (0.75 + 0.5 * tfbm(p * vec2(0.6, 2.4))), rk);
        // scorch + embers in fresh craters (cool in ~6 s)
        float age = uT - vHeat.y;
        float hot = sc * (vHeat.y > 0.0 && age >= 0.0 ? exp(-age / 3.5) : 0.0);
        c = mix(c, vec3(0.025, 0.02, 0.018) * (0.7 + 0.6 * n2), sc * 0.92);
        float cracks = pow(1.0 - tvor(p * 3.0), 3.0);
        gEmit += vec3(1.0, 0.36, 0.08) * hot * (0.4 + 2.6 * cracks) * 1.6;
        rough = mix(rough, 0.8, sc);
        c *= 1.0 - edge * 0.25;
        diffuseColor.rgb = c;
        gRough = rough;
      }`)
      .replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive;\n')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += gEmit;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;');
    sh.fragmentShader = sh.fragmentShader.replace('vec3 gEmit; float gRough;', 'vec3 gEmit = vec3(0.0); float gRough = 0.95;');
  };
  m.customProgramCacheKey = () => `sax-tr-top-v1-${look.cover}`;
  return m;
}

function sideMaterial(look: TrLook) {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0, envMapIntensity: 0.4 });
  const strata = look.strata.map((h) => new THREE.Color(h));
  while (strata.length < 8) strata.push(strata[strata.length - 1]);
  const u = {
    uStrata: { value: strata }, uSoil0: { value: new THREE.Color(look.soil[0]) }, uGrowth: { value: new THREE.Color(look.growth) }, uCover: { value: look.cover },
    uSeam: { value: new THREE.Color(look.seam) }, uSeamI: { value: look.seamI }, uT: { value: 0 },
  };
  m.userData.u = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aTop; varying float vTop; varying vec3 vLP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTop = aTop; vLP = transformed;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vTop; varying vec3 vLP;
        uniform vec3 uStrata[8]; uniform vec3 uSoil0, uGrowth, uSeam; uniform float uCover, uSeamI, uT;
        ${NOISE}
        vec3 gEmit = vec3(0.0);
        vec3 band(float k) { int i = int(mod(k, 8.0)); vec3 c = uStrata[0]; for (int j = 1; j < 8; j++) if (j == i) c = uStrata[j]; return c; }
      `)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        // u runs along the face (x on the long faces, z on the ends)
        float u = abs(vLP.z) > ${(ZD - 0.01).toFixed(2)} ? vLP.x : vLP.z * 1.0 + vLP.x;
        float y = vLP.y;
        float depth = vTop - y;
        float warp = sin(u * 0.045 + 1.3) * 2.2 + sin(u * 0.13) * 0.7 + (tfbm(vec2(u * 0.05, y * 0.08)) - 0.5) * 2.4;
        float yy = y + warp;
        float bh = 3.1;
        float k = floor(yy / bh);
        float f = fract(yy / bh);
        vec3 c = mix(band(k), band(k + 1.0), smoothstep(0.82, 1.0, f) * 0.6);
        // sediment lines + grain
        float sed = tn(vec2(u * 0.6, yy * 7.0));
        c *= 0.82 + 0.3 * sed;
        c *= 0.85 + 0.3 * tfbm(vec2(u * 0.35, yy * 0.9));
        // pebbles and cobbles
        float pv = tvor(vec2(u, yy * 1.4) * 1.3);
        float peb = 1.0 - smoothstep(0.1, 0.22, pv);
        c = mix(c, band(k + 3.0) * 1.35, peb * step(0.45, th(floor(vec2(u, yy * 1.4) * 1.3))) * 0.8);
        // cracks
        float cr = 1.0 - smoothstep(0.0, 0.035, abs(tfbm(vec2(u * 0.18, y * 0.25)) - 0.5));
        c *= 1.0 - cr * 0.45;
        // glowing seams along some band boundaries
        float seam = (1.0 - smoothstep(0.0, 0.06, abs(f - 0.04))) * step(0.55, th(vec2(k, 3.0))) * smoothstep(0.35, 0.7, tn(vec2(u * 0.08, k)));
        gEmit += uSeam * seam * uSeamI * (0.7 + 0.3 * sin(uT * 1.7 + u * 0.3));
        // topsoil + roots under the surface edge
        float soil = 1.0 - smoothstep(0.35, 0.9 + 0.4 * tn(vec2(u * 0.7, 2.0)), depth);
        vec3 sc = uSoil0 * (0.6 + 0.4 * tn(vec2(u * 2.0, y * 4.0)));
        float root = (1.0 - smoothstep(0.0, 0.04, abs(fract(u * 0.9 + tn(vec2(u * 0.3, y * 2.0)) * 0.8) - 0.5))) * (1.0 - smoothstep(0.0, 1.6, depth)) * step(uCover, 0.5);
        sc = mix(sc, sc * 0.5, root);
        c = mix(c, sc, soil);
        if (uCover > 0.5 && uCover < 1.5) c = mix(c, uGrowth * 0.95, 1.0 - smoothstep(0.08, 0.22 + 0.1 * tn(vec2(u * 1.5, 0.0)), depth));
        if (uCover < 0.5) c = mix(c, uGrowth * 0.7, (1.0 - smoothstep(0.02, 0.12, depth)) * smoothstep(0.4, 0.6, tn(vec2(u * 0.9, 1.0))));
        // occlusion towards the steel tray
        c *= mix(0.45, 1.0, smoothstep(${BOTTOM.toFixed(1)}, ${(BOTTOM + 5).toFixed(1)}, y));
        diffuseColor.rgb = c;
      }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += gEmit;');
  };
  m.customProgramCacheKey = () => 'sax-tr-strata-v1';
  return m;
}

/** stencilled front plate of the display tray */
function plateTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, '#3a3f47'); gr.addColorStop(0.5, '#23272e'); gr.addColorStop(1, '#14171c');
  g.fillStyle = gr; g.fillRect(0, 0, 2048, 128);
  // hazard bands at both ends + thin top band
  const hz = (x0: number, w: number) => {
    g.save(); g.beginPath(); g.rect(x0, 18, w, 92); g.clip();
    g.fillStyle = '#d9a426'; g.fillRect(x0, 18, w, 92);
    g.fillStyle = '#121212';
    for (let x = x0 - 120; x < x0 + w + 40; x += 48) { g.beginPath(); g.moveTo(x, 110); g.lineTo(x + 24, 110); g.lineTo(x + 116, 18); g.lineTo(x + 92, 18); g.closePath(); g.fill(); }
    g.restore();
  };
  hz(40, 260); hz(2048 - 300, 260);
  g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(0, 6, 2048, 2);
  g.font = '900 54px "Arial Black", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = 'rgba(232,236,242,0.78)';
  g.fillText('PROXPLAY      TANK RIOT      LIVE FIRE ZONE', 1024, 66);
  // bolts
  for (let x = 24; x < 2048; x += 64) for (const y of [12, 116]) { g.fillStyle = '#0b0c0f'; g.beginPath(); g.arc(x, y, 5, 0, Math.PI * 2); g.fill(); g.fillStyle = '#6a707a'; g.beginPath(); g.arc(x - 1, y - 1, 3, 0, Math.PI * 2); g.fill(); }
  // grime
  let s = 77;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(0,0,0,${0.05 + r() * 0.12})`; g.fillRect(r() * 2048, 70 + r() * 58, 2 + r() * 14, 1 + r() * 4); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

interface Decor { kind: 0 | 1 | 2; x: number; z: number; s: number; rot: number; base: number }

export class Terrain {
  root = new THREE.Group();
  topGeo = new THREE.BufferGeometry();
  sideGeo = new THREE.BufferGeometry();
  top: THREE.Mesh; side: THREE.Mesh;
  topMat: THREE.MeshStandardMaterial; sideMat: THREE.MeshStandardMaterial;
  private heat: Float32Array; // per top vertex: scorch, birth time
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private tex: THREE.Texture[] = [];
  private decor: Decor[] = [];
  private decorMesh: THREE.InstancedMesh[] = [];
  private decorIdx: number[][] = [];
  private h: number[] = [];
  constructor(h: number[], private look: TrLook, shadows: boolean, low: boolean) {
    const N = TR_COLS;
    this.heat = new Float32Array(N * NZ * 2);
    const tp = new Float32Array(N * NZ * 3);
    const idx: number[] = [];
    for (let i = 0; i < N - 1; i++) for (let j = 0; j < NZ - 1; j++) { const a = i * NZ + j, b = a + NZ; idx.push(a, a + 1, b, b, a + 1, b + 1); }
    this.topGeo.setAttribute('position', new THREE.BufferAttribute(tp, 3).setUsage(THREE.DynamicDrawUsage));
    this.topGeo.setAttribute('aHeat', new THREE.BufferAttribute(this.heat, 2).setUsage(THREE.DynamicDrawUsage));
    this.topGeo.setIndex(idx);
    // sides: front (z+), back (z-), two ends
    const sv = N * 4 + NZ * 4;
    const sp = new Float32Array(sv * 3), st = new Float32Array(sv);
    const sidx: number[] = [];
    for (let i = 0; i < N - 1; i++) {
      const f = i * 2, b = N * 2 + i * 2;
      sidx.push(f, f + 1, f + 2, f + 2, f + 1, f + 3);
      sidx.push(b, b + 2, b + 1, b + 2, b + 3, b + 1);
    }
    const e0 = N * 4, e1 = N * 4 + NZ * 2;
    for (let j = 0; j < NZ - 1; j++) {
      const a = e0 + j * 2; sidx.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
      const b = e1 + j * 2; sidx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
    }
    this.sideGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3).setUsage(THREE.DynamicDrawUsage));
    this.sideGeo.setAttribute('aTop', new THREE.BufferAttribute(st, 1).setUsage(THREE.DynamicDrawUsage));
    this.sideGeo.setIndex(sidx);
    this.topMat = topMaterial(look);
    this.sideMat = sideMaterial(look);
    this.top = new THREE.Mesh(this.topGeo, this.topMat);
    this.side = new THREE.Mesh(this.sideGeo, this.sideMat);
    this.top.receiveShadow = shadows; this.top.castShadow = shadows;
    this.side.receiveShadow = shadows;
    this.top.frustumCulled = false; this.side.frustumCulled = false;
    this.root.add(this.top, this.side);
    this.buildTray(shadows);
    this.buildDecor(h, shadows, low);
    this.write(h, 0, N - 1);
  }

  /* ---- steel display tray: base box, front plate, corner posts, rails */
  private buildTray(shadows: boolean) {
    const add = <T extends THREE.BufferGeometry>(g: T) => { this.geos.push(g); return g; };
    const steel = new THREE.MeshStandardMaterial({ color: '#2a2e35', roughness: 0.38, metalness: 0.75 });
    const steelLight = new THREE.MeshStandardMaterial({ color: '#5a606a', roughness: 0.3, metalness: 0.85 });
    const pt = plateTex(); this.tex.push(pt);
    const plate = new THREE.MeshStandardMaterial({ map: pt, roughness: 0.5, metalness: 0.5 });
    const ledM = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffb02d').multiplyScalar(2.2), toneMapped: false });
    this.mats.push(steel, steelLight, plate, ledM);
    const base = new THREE.Mesh(add(new THREE.BoxGeometry(W + 4, 3.4, 2 * ZD + 3)), steel);
    base.position.set(W / 2, BOTTOM - 1.7, 0); base.receiveShadow = shadows;
    const front = new THREE.Mesh(add(new THREE.PlaneGeometry(W + 4, (W + 4) / 16)), plate);
    front.scale.y = 3.0 / ((W + 4) / 16);
    front.position.set(W / 2, BOTTOM - 1.75, ZD + 1.51);
    const led = new THREE.Mesh(add(new THREE.BoxGeometry(W + 4.05, 0.12, 0.08)), ledM);
    led.position.set(W / 2, BOTTOM - 3.3, ZD + 1.52);
    // lip rails around the cut edge (holds the earth)
    const railG = add(new THREE.BoxGeometry(W + 0.6, 0.45, 0.3));
    const railF = new THREE.Mesh(railG, steelLight); railF.position.set(W / 2, BOTTOM + 0.2, ZD + 0.12);
    const railB = new THREE.Mesh(railG, steelLight); railB.position.set(W / 2, BOTTOM + 0.2, -ZD - 0.12);
    const endG = add(new THREE.BoxGeometry(0.3, 0.45, 2 * ZD + 0.6));
    const endL = new THREE.Mesh(endG, steelLight); endL.position.set(-0.12, BOTTOM + 0.2, 0);
    const endR = new THREE.Mesh(endG, steelLight); endR.position.set(W + 0.12, BOTTOM + 0.2, 0);
    this.root.add(base, front, led, railF, railB, endL, endR);
    // corner posts (L profiles) with caps
    const postG = add(new THREE.BoxGeometry(0.5, 1, 0.5));
    this.posts = [];
    for (const [x, z] of [[0, ZD], [W, ZD], [0, -ZD], [W, -ZD]] as const) {
      const p = new THREE.Mesh(postG, steel); p.position.set(x + (x ? 0.15 : -0.15), 0, z + (z > 0 ? 0.15 : -0.15)); p.castShadow = shadows;
      this.root.add(p); this.posts.push(p);
    }
    // feet
    const footG = add(new THREE.BoxGeometry(5, 0.5, 2 * ZD + 4));
    for (const x of [8, W / 2, W - 8]) { const f = new THREE.Mesh(footG, steel); f.position.set(x, BOTTOM - 3.55, 0); this.root.add(f); }
  }
  private posts: THREE.Mesh[] = [];

  /* ---- decor: tufts / dead stalks, boulders, tank traps */
  private buildDecor(h: number[], shadows: boolean, low: boolean) {
    const look = this.look;
    let s = 9137;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    // tuft: a fan of thin tapered blades; dead stalks in ash, ice shards in snow
    const tuft = new THREE.BufferGeometry();
    {
      const pos: number[] = [];
      const blades = look.cover === 2 ? 4 : 7;
      for (let b = 0; b < blades; b++) {
        const a = (b / blades) * Math.PI * 2 + r() * 0.5, lean = 0.25 + r() * 0.35, hgt = (look.cover === 1 ? 0.35 : 0.55) + r() * 0.35, w = look.cover === 1 ? 0.12 : 0.06;
        const dx = Math.cos(a), dz = Math.sin(a), px = -dz * w, pz = dx * w;
        const tx = dx * lean * hgt, tz = dz * lean * hgt;
        pos.push(-px, 0, -pz, px, 0, pz, tx, hgt, tz);
      }
      tuft.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      tuft.computeVertexNormals();
      const nrm = tuft.getAttribute('normal');
      for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, nrm.getX(i) * 0.3, 1, nrm.getZ(i) * 0.3);
    }
    const rock = new THREE.DodecahedronGeometry(0.5, 0);
    { const p = rock.getAttribute('position'); for (let i = 0; i < p.count; i++) { const k = 0.8 + 0.4 * Math.abs(Math.sin(p.getX(i) * 12.9898 + p.getY(i) * 78.233 + p.getZ(i) * 37.719) * 43758.5453 % 1); p.setXYZ(i, p.getX(i) * k * 1.2, p.getY(i) * k * 0.7, p.getZ(i) * k); } rock.computeVertexNormals(); }
    // tank trap: three crossed angle beams
    const trap = new THREE.BufferGeometry();
    {
      const parts: THREE.BufferGeometry[] = [];
      for (const [rx, rz] of [[0.6, 0], [-0.6, 0.9], [0, -0.9]] as const) { const bgm = new THREE.BoxGeometry(0.16, 1.5, 0.16); bgm.rotateX(rx); bgm.rotateZ(rz); bgm.translate(0, 0.5, 0); parts.push(bgm.toNonIndexed()); bgm.dispose(); }
      const all: number[] = [], nn: number[] = [];
      for (const p of parts) { all.push(...(p.getAttribute('position').array as Float32Array)); nn.push(...(p.getAttribute('normal').array as Float32Array)); p.dispose(); }
      trap.setAttribute('position', new THREE.Float32BufferAttribute(all, 3));
      trap.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3));
    }
    this.geos.push(tuft, rock, trap);
    const tuftMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: look.cover === 1 ? 0.3 : 0.85, metalness: 0, side: THREE.DoubleSide, emissive: look.cover === 1 ? new THREE.Color('#9fd8ff').multiplyScalar(0.08) : new THREE.Color('#000000') });
    const rockMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, metalness: 0.05, flatShading: true });
    const trapMat = new THREE.MeshStandardMaterial({ color: '#3a3430', roughness: 0.55, metalness: 0.7 });
    this.mats.push(tuftMat, rockMat, trapMat);
    const nT = look.cover === 0 ? (low ? 260 : 620) : look.cover === 2 ? (low ? 60 : 140) : (low ? 70 : 160);
    const nR = low ? 60 : 120;
    const nH = 7;
    for (let i = 0; i < nT; i++) { const z = (r() * 2 - 1) * (ZD - 0.5); this.decor.push({ kind: 0, x: 0.5 + r() * (W - 1), z, s: 0.7 + r() * 0.9, rot: r() * 6.28, base: 0 }); }
    for (let i = 0; i < nR; i++) { let z = (r() * 2 - 1) * (ZD - 0.6); if (Math.abs(z) < 2.3) z = Math.sign(z || 1) * (2.3 + r() * 3); this.decor.push({ kind: 1, x: 0.5 + r() * (W - 1), z, s: 0.35 + Math.pow(r(), 3) * 1.6, rot: r() * 6.28, base: 0 }); }
    for (let i = 0; i < nH; i++) this.decor.push({ kind: 2, x: 6 + (i + r() * 0.6) * ((W - 12) / nH), z: -(4 + r() * 2), s: 0.8 + r() * 0.4, rot: r() * 6.28, base: 0 });
    for (const d of this.decor) d.base = h[Math.max(0, Math.min(TR_COLS - 1, Math.round(d.x / TR_DX)))];
    const geo = [tuft, rock, trap], mat = [tuftMat, rockMat, trapMat];
    const col = new THREE.Color();
    for (let k = 0; k < 3; k++) {
      const list = this.decor.map((d, i) => [d, i] as const).filter(([d]) => d.kind === k);
      const im = new THREE.InstancedMesh(geo[k], mat[k], Math.max(1, list.length));
      im.count = list.length;
      im.castShadow = shadows && k > 0; im.receiveShadow = shadows;
      im.frustumCulled = false;
      list.forEach((_, j) => {
        if (k === 0) col.set(look.growth).multiplyScalar(look.cover === 2 ? 0.5 : 0.7 + r() * 0.6);
        else if (k === 1) col.set(look.rock).multiplyScalar(0.7 + r() * 0.6);
        else col.set('#ffffff');
        if (k === 0 && look.cover === 0 && r() < 0.3) col.lerp(new THREE.Color('#b8a050'), 0.6);
        im.setColorAt(j, col);
      });
      this.decorMesh.push(im);
      this.decorIdx.push(list.map(([, i]) => i));
      this.root.add(im);
    }
  }

  private heightAt(x: number) {
    const h = this.h;
    const f = Math.max(0, Math.min(TR_COLS - 1.001, x / TR_DX));
    const i = Math.floor(f);
    return h[i] + (h[i + 1] - h[i]) * (f - i);
  }

  private placeDecor(x0: number, x1: number) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(), e = new THREE.Euler();
    for (let k = 0; k < 3; k++) {
      const im = this.decorMesh[k];
      let touched = false;
      this.decorIdx[k].forEach((di, j) => {
        const d = this.decor[di];
        if (d.x < x0 - 1 || d.x > x1 + 1) return;
        touched = true;
        const y = this.heightAt(d.x) + bumpAt(d.x, d.z);
        const ci = Math.max(0, Math.min(TR_COLS - 1, Math.round(d.x / TR_DX))) * NZ + Math.max(0, Math.min(NZ - 1, Math.round(((d.z + ZD) / (2 * ZD)) * (NZ - 1))));
        const burnt = this.heat[ci * 2] > 0.45;
        const gone = (k === 0 && (burnt || this.heightAt(d.x) < d.base - 0.35)) || (k === 2 && this.heightAt(d.x) < d.base - 2.5);
        const sl = (this.heightAt(d.x + 0.6) - this.heightAt(d.x - 0.6)) / 1.2;
        e.set(0, d.rot, k === 0 ? 0 : Math.atan(sl) * -0.6);
        q.setFromEuler(e);
        const s = gone ? 0.0001 : d.s;
        sc.set(s, s, s);
        p.set(d.x, y - (k === 1 ? 0.12 * d.s : 0), d.z);
        m.compose(p, q, sc);
        im.setMatrixAt(j, m);
      });
      if (touched) im.instanceMatrix.needsUpdate = true;
    }
  }

  /** rewrites columns i0..i1 (inclusive) from the heightmap */
  write(h: number[], i0: number, i1: number) {
    this.h = h;
    const N = TR_COLS;
    const tp = this.topGeo.getAttribute('position') as THREE.BufferAttribute;
    const sp = this.sideGeo.getAttribute('position') as THREE.BufferAttribute;
    const st = this.sideGeo.getAttribute('aTop') as THREE.BufferAttribute;
    for (let i = Math.max(0, i0); i <= Math.min(N - 1, i1); i++) {
      const x = i * TR_DX;
      for (let j = 0; j < NZ; j++) {
        const z = -ZD + (2 * ZD * j) / (NZ - 1);
        tp.setXYZ(i * NZ + j, x, h[i] + bumpAt(x, z), z);
      }
      const yf = h[i] + bumpAt(x, ZD), yb = h[i] + bumpAt(x, -ZD);
      sp.setXYZ(i * 2, x, yf, ZD); sp.setXYZ(i * 2 + 1, x, BOTTOM, ZD);
      st.setX(i * 2, yf); st.setX(i * 2 + 1, yf);
      sp.setXYZ(N * 2 + i * 2, x, yb, -ZD); sp.setXYZ(N * 2 + i * 2 + 1, x, BOTTOM, -ZD);
      st.setX(N * 2 + i * 2, yb); st.setX(N * 2 + i * 2 + 1, yb);
    }
    if (i0 <= 0 || i1 >= N - 1) {
      for (const [i, base] of [[0, N * 4], [N - 1, N * 4 + NZ * 2]] as const) {
        for (let j = 0; j < NZ; j++) {
          const z = -ZD + (2 * ZD * j) / (NZ - 1);
          const y = h[i] + bumpAt(i * TR_DX, z);
          sp.setXYZ(base + j * 2, i * TR_DX, y, z); sp.setXYZ(base + j * 2 + 1, i * TR_DX, BOTTOM, z);
          st.setX(base + j * 2, y); st.setX(base + j * 2 + 1, y);
        }
      }
      // corner posts follow the end heights
      const hl = h[0] + 0.6, hr = h[N - 1] + 0.6;
      this.posts.forEach((p, k) => { const top = k % 2 === 0 ? hl : hr; p.scale.y = top - BOTTOM + 0.2; p.position.y = (top + BOTTOM) / 2; });
    }
    tp.needsUpdate = true; sp.needsUpdate = true; st.needsUpdate = true;
    (this.topGeo.getAttribute('aHeat') as THREE.BufferAttribute).needsUpdate = true;
    this.topGeo.computeVertexNormals();
    this.sideGeo.computeVertexNormals();
    this.placeDecor(i0 * TR_DX, i1 * TR_DX);
  }
  addScorch(x: number, r: number, t: number) {
    const N = TR_COLS;
    for (let i = Math.max(0, Math.floor((x - r * 1.5) / TR_DX)); i <= Math.min(N - 1, Math.ceil((x + r * 1.5) / TR_DX)); i++) {
      const d = Math.abs(i * TR_DX - x) / (r * 1.5);
      for (let j = 0; j < NZ; j++) {
        const z = -ZD + (2 * ZD * j) / (NZ - 1);
        const k = Math.max(0, 1 - Math.hypot(d, Math.abs(z) / (r * 1.6)));
        if (k <= 0) continue;
        const c = (i * NZ + j) * 2;
        this.heat[c] = Math.min(1, this.heat[c] + k * 0.9);
        if (k > 0.25) this.heat[c + 1] = t;
      }
    }
    (this.topGeo.getAttribute('aHeat') as THREE.BufferAttribute).needsUpdate = true;
  }
  resetScorch() { this.heat.fill(0); (this.topGeo.getAttribute('aHeat') as THREE.BufferAttribute).needsUpdate = true; }
  setTime(t: number) { (this.topMat.userData.u as { uT: { value: number } }).uT.value = t; (this.sideMat.userData.u as { uT: { value: number } }).uT.value = t; }
  dispose() {
    this.topGeo.dispose(); this.sideGeo.dispose(); this.topMat.dispose(); this.sideMat.dispose();
    this.geos.forEach((g) => g.dispose()); this.mats.forEach((m) => m.dispose()); this.tex.forEach((t) => t.dispose());
    this.decorMesh.forEach((m) => m.dispose());
  }
}
