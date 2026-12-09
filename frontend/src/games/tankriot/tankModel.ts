/**
 * Tank Riot vehicles: original "riot crawler" designs built procedurally (no assets), one silhouette per chassis:
 *  - vanguard: balanced battle tank, sloped glacis, angular turret with cupola, smoke dischargers, stowage basket;
 *  - bastion: heavy assault, tall hull, bolted side skirts, reactive armour blocks, short gun with a big brake;
 *  - strider: light raider, low wedge on four big wheels, compact offset turret, twin whips, long slim gun;
 *  - longbow: self propelled artillery, rear casemate, long gun with fume extractor, recoil spade.
 * Tracks are animated ribbons (tread texture scrolls with the distance driven, wheels spin), the gun recoils with a
 * muzzle flash, antennas sway, the hull idles on its suspension. Livery is painted once per tank into a canvas
 * with panel lines, rivets, chipped edges, mud and a stencilled hull number; team colour glow strips on hull and
 * turret. Wreck state chars the paint, pops the turret and droops the gun.
 */
import * as THREE from 'three';
import type { TankRiotLoadout, TrChassis } from '@vortrix/sim';
import { glowTex } from '../../three/materials';

interface Spec {
  len: number; deck: number; top: number; nose: number; width: number;
  tur: { len: number; h: number; w: number; x: number; y: number; slope: number };
  wheels: number; wheelR: number; barrelR: number; gun: number; brake: number;
  skirts: boolean; era: boolean; smoke: boolean; basket: boolean; antennas: number; casemate: boolean; spade: boolean; extractor: boolean;
}
const SPEC: Record<TrChassis, Spec> = {
  vanguard: { len: 3.9, deck: 0.8, top: 1.12, nose: 0.75, width: 2.2, tur: { len: 1.95, h: 0.5, w: 1.5, x: -0.2, y: 1.08, slope: 0.32 }, wheels: 5, wheelR: 0.3, barrelR: 0.095, gun: 1.95, brake: 0.3, skirts: false, era: false, smoke: true, basket: true, antennas: 1, casemate: false, spade: false, extractor: true },
  bastion: { len: 4.0, deck: 0.84, top: 1.25, nose: 0.5, width: 2.45, tur: { len: 2.05, h: 0.6, w: 1.75, x: -0.25, y: 1.18, slope: 0.22 }, wheels: 6, wheelR: 0.27, barrelR: 0.125, gun: 1.8, brake: 0.42, skirts: true, era: true, smoke: true, basket: false, antennas: 1, casemate: false, spade: false, extractor: false },
  strider: { len: 3.7, deck: 0.76, top: 0.98, nose: 1.05, width: 2.0, tur: { len: 1.4, h: 0.42, w: 1.2, x: 0.05, y: 0.98, slope: 0.45 }, wheels: 4, wheelR: 0.36, barrelR: 0.075, gun: 2.05, brake: 0.18, skirts: false, era: false, smoke: false, basket: false, antennas: 2, casemate: false, spade: false, extractor: false },
  longbow: { len: 4.1, deck: 0.8, top: 1.05, nose: 0.6, width: 2.2, tur: { len: 2.25, h: 0.78, w: 1.62, x: -0.5, y: 1.0, slope: 0.12 }, wheels: 5, wheelR: 0.3, barrelR: 0.1, gun: 2.35, brake: 0.38, skirts: false, era: false, smoke: false, basket: true, antennas: 1, casemate: true, spade: true, extractor: true },
};
const Z_AXIS = new THREE.Vector3(0, 0, 1);
export const PIVOT_Y = 1.4;
export const BARREL_LEN = 1.8;

function shade(hex: string, k: number) {
  const c = new THREE.Color(hex);
  if (k >= 0) c.lerp(new THREE.Color('#ffffff'), k); else c.multiplyScalar(1 + k);
  return `#${c.getHexString()}`;
}

/* ---------------------------------------------------------------- shared textures (made once) */
let shared: { tread: THREE.CanvasTexture; wheel: THREE.CanvasTexture; users: number } | null = null;
function sharedTex() {
  if (shared) { shared.users++; return shared; }
  // tread: 4 links per tile, grousers, guide horns, worn shine
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#121418'; g.fillRect(0, 0, 256, 64);
  for (let k = 0; k < 4; k++) {
    const x = k * 64;
    const gr = g.createLinearGradient(x, 0, x + 64, 0); gr.addColorStop(0, '#2c3038'); gr.addColorStop(0.5, '#4a5058'); gr.addColorStop(1, '#25282e');
    g.fillStyle = gr; g.fillRect(x + 3, 3, 58, 58);
    g.fillStyle = '#0c0d10'; g.fillRect(x + 26, 6, 12, 52);
    g.fillStyle = '#6a707a'; g.fillRect(x + 6, 6, 4, 52); g.fillRect(x + 54, 6, 3, 52);
    g.fillStyle = '#1a1c20'; g.fillRect(x + 12, 28, 40, 8);
  }
  const tread = new THREE.CanvasTexture(c);
  tread.colorSpace = THREE.SRGBColorSpace; tread.wrapS = tread.wrapT = THREE.RepeatWrapping; tread.anisotropy = 4;
  // wheel face: rubber tyre, dished rim, six bolts, hub
  const w = document.createElement('canvas'); w.width = w.height = 128;
  const q = w.getContext('2d')!;
  q.fillStyle = '#16181c'; q.fillRect(0, 0, 128, 128);
  const rg = q.createRadialGradient(64, 64, 10, 64, 64, 54); rg.addColorStop(0, '#7a808a'); rg.addColorStop(0.55, '#4a5058'); rg.addColorStop(0.62, '#2a2e34'); rg.addColorStop(0.7, '#5a6068'); rg.addColorStop(1, '#3a3e44');
  q.fillStyle = rg; q.beginPath(); q.arc(64, 64, 52, 0, Math.PI * 2); q.fill();
  q.fillStyle = '#0e1012'; q.beginPath(); q.arc(64, 64, 64, 0, Math.PI * 2); q.arc(64, 64, 53, 0, Math.PI * 2, true); q.fill();
  for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; q.fillStyle = '#16181c'; q.beginPath(); q.arc(64 + Math.cos(a) * 32, 64 + Math.sin(a) * 32, 7, 0, Math.PI * 2); q.fill(); }
  q.fillStyle = '#9aa0a8'; q.beginPath(); q.arc(64, 64, 13, 0, Math.PI * 2); q.fill();
  for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + 0.5; q.fillStyle = '#2a2e34'; q.beginPath(); q.arc(64 + Math.cos(a) * 8, 64 + Math.sin(a) * 8, 2, 0, Math.PI * 2); q.fill(); }
  q.fillStyle = 'rgba(255,190,90,0.5)'; q.fillRect(60, 10, 8, 10);
  const wheel = new THREE.CanvasTexture(w);
  wheel.colorSpace = THREE.SRGBColorSpace; wheel.anisotropy = 4;
  shared = { tread, wheel, users: 1 };
  return shared;
}
function releaseShared() { if (shared && --shared.users <= 0) { shared.tread.dispose(); shared.wheel.dispose(); shared = null; } }

/** livery canvas for the hull and turret side faces; x left = rear, right = nose; shape coords map via repeat/offset */
function liveryTexture(l: TankRiotLoadout, accent: string, number: number): THREE.CanvasTexture {
  const W = 512, H = 256;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  const P = l.colorPrimary, S = l.colorSecondary;
  let seed = 1000 + number * 77 + P.charCodeAt(2);
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, shade(P, 0.16)); grd.addColorStop(0.5, P); grd.addColorStop(1, shade(P, -0.38));
  g.fillStyle = grd; g.fillRect(0, 0, W, H);
  g.fillStyle = S;
  switch (l.livery) {
    case 'stripe': g.fillRect(0, H * 0.46, W, H * 0.12); g.fillStyle = accent; g.fillRect(0, H * 0.6, W, 5); break;
    case 'chevron':
      for (let k = 0; k < 2; k++) { const x = W * (0.5 + k * 0.15); g.beginPath(); g.moveTo(x, H * 0.2); g.lineTo(x + 46, H * 0.52); g.lineTo(x, H * 0.84); g.lineTo(x - 26, H * 0.84); g.lineTo(x + 20, H * 0.52); g.lineTo(x - 26, H * 0.2); g.closePath(); g.fill(); }
      break;
    case 'split': g.beginPath(); g.moveTo(W * 0.56, 0); g.lineTo(W, 0); g.lineTo(W, H); g.lineTo(W * 0.42, H); g.closePath(); g.fill(); g.fillStyle = accent; g.fillRect(W * 0.47, H * 0.5, 8, H * 0.5); break;
    case 'digital':
      for (let i = 0; i < 140; i++) { const q = 8 + Math.floor(rnd() * 3) * 8; g.fillStyle = rnd() < 0.55 ? S : shade(P, -0.3); g.fillRect(Math.floor((rnd() * W) / 8) * 8, Math.floor((rnd() * H) / 8) * 8, q, q); }
      break;
    default: g.fillStyle = shade(P, -0.16); g.fillRect(0, H * 0.64, W, H * 0.36);
  }
  // panel lines, weld seams, rivets
  g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 2;
  for (const x of [0.18, 0.42, 0.66, 0.86]) { g.beginPath(); g.moveTo(W * x, H * 0.08); g.lineTo(W * x - 12, H * 0.96); g.stroke(); }
  g.beginPath(); g.moveTo(0, H * 0.3); g.lineTo(W, H * 0.3); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, H * 0.3 + 2); g.lineTo(W, H * 0.3 + 2); g.stroke();
  for (let x = 14; x < W; x += 28) { g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(x, H * 0.22, 4, 4); g.fillStyle = 'rgba(255,255,255,0.3)'; g.fillRect(x, H * 0.22, 3, 2); }
  // engine grille at the rear
  g.fillStyle = 'rgba(0,0,0,0.55)';
  for (let i = 0; i < 5; i++) g.fillRect(W * 0.04 + i * 12, H * 0.38, 7, H * 0.24);
  // hull number + small emblem
  g.font = '900 54px "Arial Black", Arial, sans-serif'; g.textBaseline = 'middle';
  g.fillStyle = 'rgba(245,247,250,0.82)'; g.fillText(String(number).padStart(2, '0'), W * 0.24, H * 0.5);
  g.fillStyle = accent; g.beginPath(); g.moveTo(W * 0.36, H * 0.4); g.lineTo(W * 0.4, H * 0.5); g.lineTo(W * 0.36, H * 0.6); g.lineTo(W * 0.35, H * 0.5); g.closePath(); g.fill();
  // wear: chipped edges, scratches, mud splatter, soot
  for (let i = 0; i < 160; i++) {
    const x = rnd() * W, y = rnd() < 0.5 ? rnd() * H * 0.12 : rnd() * H;
    g.fillStyle = rnd() < 0.6 ? 'rgba(160,160,155,0.55)' : 'rgba(20,18,16,0.6)';
    g.fillRect(x, y, 1 + rnd() * 5, 1 + rnd() * 2);
  }
  g.strokeStyle = 'rgba(220,220,215,0.22)'; g.lineWidth = 1;
  for (let i = 0; i < 30; i++) { const x = rnd() * W, y = rnd() * H; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 40, y + (rnd() - 0.5) * 10); g.stroke(); }
  const mud = g.createLinearGradient(0, H * 0.6, 0, H);
  mud.addColorStop(0, 'rgba(70,52,34,0)'); mud.addColorStop(1, 'rgba(70,52,34,0.75)');
  g.fillStyle = mud; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 120; i++) { g.fillStyle = `rgba(${60 + rnd() * 30},${44 + rnd() * 20},${28},${0.3 + rnd() * 0.4})`; const r = 1 + rnd() * 5; g.beginPath(); g.arc(rnd() * W, H * 0.62 + rnd() * H * 0.38, r, 0, Math.PI * 2); g.fill(); }
  const soot = g.createRadialGradient(0, H * 0.2, 4, 0, H * 0.2, W * 0.22);
  soot.addColorStop(0, 'rgba(10,10,10,0.6)'); soot.addColorStop(1, 'rgba(10,10,10,0)');
  g.fillStyle = soot; g.fillRect(0, 0, W, H);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** closed track path (sprocket rear, idler front raised) sampled as points with arc length */
function trackPath(len: number, wheelR: number) {
  const pts: { x: number; y: number; nx: number; ny: number; s: number }[] = [];
  const rr = 0.4, rf = 0.33;
  const cr = { x: -len / 2 + rr + 0.02, y: 0.48 }, cf = { x: len / 2 - rf - 0.04, y: 0.56 };
  const yb = 0.02, yt = Math.max(cr.y + rr, cf.y + rf);
  const raw: [number, number, number, number][] = [];
  // bottom run (rear -> front) under the road wheels
  const x0 = cr.x + 0.15, x1 = cf.x - 0.1;
  for (let i = 0; i <= 8; i++) { const x = x0 + ((x1 - x0) * i) / 8; raw.push([x, yb, 0, -1]); }
  // front: ramp up to the idler arc
  for (let i = 0; i <= 10; i++) { const a = -Math.PI / 2 + 0.55 + (i / 10) * (Math.PI - 0.55); raw.push([cf.x + Math.cos(a) * rf, cf.y + Math.sin(a) * rf, Math.cos(a), Math.sin(a)]); }
  // top run (front -> rear) with a little sag
  for (let i = 1; i < 8; i++) { const u = i / 8; raw.push([cf.x + (cr.x - cf.x) * u, yt - Math.sin(u * Math.PI) * 0.05, 0, 1]); }
  // rear sprocket arc down to the bottom run
  for (let i = 0; i <= 10; i++) { const a = Math.PI / 2 + (i / 10) * (Math.PI - 0.5); raw.push([cr.x + Math.cos(a) * rr, cr.y + Math.sin(a) * rr, Math.cos(a), Math.sin(a)]); }
  raw.push(raw[0]);
  let s = 0;
  for (let i = 0; i < raw.length; i++) {
    if (i) s += Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]);
    pts.push({ x: raw[i][0], y: raw[i][1], nx: raw[i][2], ny: raw[i][3], s });
  }
  void wheelR;
  return { pts, cr, cf, rr, rf, yb };
}

/** track ribbon: outer belt surface + outer edge band, both with u = arc length (tread scrolls) */
function trackGeometry(path: ReturnType<typeof trackPath>['pts'], tw: number, thick: number) {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  const pitch = 0.18 * 4; // 4 links per texture tile
  const n = path.length;
  // belt surface
  for (const p of path) {
    for (const z of [-tw / 2, tw / 2]) { pos.push(p.x, p.y, z); nrm.push(p.nx, p.ny, 0); uv.push(p.s / pitch, z > 0 ? 1 : 0); }
  }
  for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  // outer edge band (z = +tw/2), inner edge (z = -tw/2)
  for (const side of [1, -1]) {
    const b0 = pos.length / 3;
    for (const p of path) {
      pos.push(p.x, p.y, (side * tw) / 2); nrm.push(0, 0, side); uv.push(p.s / pitch, 0.9);
      pos.push(p.x - p.nx * thick, p.y - p.ny * thick, (side * tw) / 2); nrm.push(0, 0, side); uv.push(p.s / pitch, 0.6);
    }
    for (let i = 0; i < n - 1; i++) { const a = b0 + i * 2; if (side > 0) idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); else idx.push(a, a + 2, a + 1, a + 2, a + 3, a + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Shared materials (one set for all tanks). */
export interface TankKit { metal: THREE.MeshStandardMaterial; dark: THREE.MeshStandardMaterial; rubber: THREE.MeshStandardMaterial; flash: THREE.MeshBasicMaterial; dispose(): void }
export function makeTankKit(): TankKit {
  const metal = new THREE.MeshStandardMaterial({ color: '#8d96a5', roughness: 0.32, metalness: 0.85 });
  const dark = new THREE.MeshStandardMaterial({ color: '#25282e', roughness: 0.5, metalness: 0.65 });
  const rubber = new THREE.MeshStandardMaterial({ color: '#141518', roughness: 0.9, metalness: 0.05 });
  const flash = new THREE.MeshBasicMaterial({ map: glowTex(), color: new THREE.Color('#ffc870').multiplyScalar(4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  return { metal, dark, rubber, flash, dispose() { metal.dispose(); dark.dispose(); rubber.dispose(); flash.dispose(); } };
}

export class TankModel {
  root = new THREE.Group();   // world position (x, y) + tilt
  body = new THREE.Group();   // flips to face the aim side
  hull = new THREE.Group();   // suspension bob
  turret = new THREE.Group();
  barrel = new THREE.Group(); // rotates around the pivot
  private tube = new THREE.Group(); // recoils inside the mantlet
  hullMat: THREE.MeshStandardMaterial;
  turretMat: THREE.MeshStandardMaterial;
  deckMat: THREE.MeshStandardMaterial;
  glowMat: THREE.MeshStandardMaterial;
  private treadMat: THREE.MeshStandardMaterial;
  private wheelMat: THREE.MeshStandardMaterial;
  private tread: THREE.Texture;
  private tex: THREE.CanvasTexture;
  private geos: THREE.BufferGeometry[] = [];
  private wheels: THREE.Mesh[] = [];
  private wheelR: number[] = [];
  private antennas: THREE.Group[] = [];
  private flash: THREE.Group;
  private spec: Spec;
  facing = 1;
  recoil = 0;
  dead = false;
  /** distance driven (for tread scroll), last x, smoothed speed */
  private dist = 0;
  private lastX = NaN;
  private speed = 0;
  private sway = 0;
  private t = Math.random() * 10;
  constructor(kit: TankKit, l: TankRiotLoadout, accent: string, shadows: boolean, number = 1) {
    const c = SPEC[l.chassis] ?? SPEC.vanguard;
    this.spec = c;
    const sh = sharedTex();
    this.tex = liveryTexture(l, accent, number);
    this.hullMat = new THREE.MeshStandardMaterial({ map: this.tex, roughness: 0.48, metalness: 0.35 });
    this.turretMat = new THREE.MeshStandardMaterial({ map: this.tex, roughness: 0.48, metalness: 0.35 });
    this.deckMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(l.colorPrimary).multiplyScalar(0.72), roughness: 0.6, metalness: 0.3 });
    this.deckMat.userData.base = this.deckMat.color.clone();
    this.glowMat = new THREE.MeshStandardMaterial({ color: '#000000', emissive: new THREE.Color(accent), emissiveIntensity: 2.4, roughness: 0.6 });
    this.tread = sh.tread.clone(); this.tread.needsUpdate = true;
    this.treadMat = new THREE.MeshStandardMaterial({ map: this.tread, roughness: 0.75, metalness: 0.45 });
    this.wheelMat = new THREE.MeshStandardMaterial({ map: sh.wheel, roughness: 0.55, metalness: 0.5 });
    const add = <T extends THREE.BufferGeometry>(g: T) => { this.geos.push(g); return g; };
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material | THREE.Material[], parent: THREE.Object3D, cast = true) => { const o = new THREE.Mesh(g, m); o.castShadow = shadows && cast; o.receiveShadow = shadows; parent.add(o); return o; };
    const box = (w: number, h: number, d: number, m: THREE.Material, parent: THREE.Object3D, x: number, y: number, z: number, cast = true) => { const o = mesh(add(new THREE.BoxGeometry(w, h, d)), m, parent, cast); o.position.set(x, y, z); return o; };
    const L = c.len, Wd = c.width;
    // livery uv: shape coords x in [-L/2-0.3, L/2+0.3], y in [0.2, 2.0]
    const ux0 = -L / 2 - 0.3, ux1 = L / 2 + 0.3, uy0 = 0.2, uy1 = 2.0;
    this.tex.repeat.set(1 / (ux1 - ux0), 1 / (uy1 - uy0));
    this.tex.offset.set(-ux0 / (ux1 - ux0), -uy0 / (uy1 - uy0));
    const extrude = (s: THREE.Shape, depth: number, bevel = 0.06) => {
      const g = add(new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, steps: 1 }));
      g.translate(0, 0, -depth / 2);
      return g;
    };
    this.body.add(this.hull);
    /* ---- hull: lower tub between the tracks + upper deck spanning the tracks */
    const trackW = 0.5;
    const tub = new THREE.Shape();
    tub.moveTo(-L / 2 + 0.3, 0.32); tub.lineTo(L / 2 - 0.3, 0.32); tub.lineTo(L / 2 - 0.05, c.deck); tub.lineTo(-L / 2 + 0.05, c.deck); tub.closePath();
    mesh(extrude(tub, Wd - 2 * trackW - 0.1, 0.03), this.deckMat, this.hull);
    const up = new THREE.Shape();
    const h = L / 2;
    up.moveTo(-h - 0.05, c.deck - 0.08);
    up.lineTo(h + 0.12, c.deck - 0.08);
    up.lineTo(h + 0.2, c.deck + 0.06);
    up.lineTo(h - c.nose, c.top);
    up.lineTo(-h + 0.35, c.top);
    up.lineTo(-h - 0.1, c.top - 0.18);
    up.closePath();
    const upper = mesh(extrude(up, Wd, 0.07), [this.hullMat, this.deckMat], this.hull);
    void upper;
    // glacis plate detail, headlights, tow hooks, rear exhaust grille, tool boxes on the deck
    box(0.08, 0.16, 0.22, kit.dark, this.hull, h + 0.14, c.deck + 0.02, Wd / 2 - 0.3);
    box(0.08, 0.16, 0.22, kit.dark, this.hull, h + 0.14, c.deck + 0.02, -Wd / 2 + 0.3);
    const lamp = box(0.04, 0.08, 0.14, this.glowMat, this.hull, h + 0.2, c.deck + 0.14, Wd / 2 - 0.3, false); lamp.scale.set(1, 1, 1);
    box(0.04, 0.08, 0.14, this.glowMat, this.hull, h + 0.2, c.deck + 0.14, -Wd / 2 + 0.3, false);
    box(0.7, 0.05, Wd * 0.6, kit.dark, this.hull, -h + 0.55, c.top + 0.02, 0);
    for (let i = 0; i < 5; i++) box(0.05, 0.03, Wd * 0.55, kit.metal, this.hull, -h + 0.3 + i * 0.12, c.top + 0.055, 0, false);
    box(0.6, 0.16, 0.28, kit.dark, this.hull, -0.4, c.top + 0.08, Wd / 2 - 0.22);
    // team glow strip along the deck edge + rear lights
    box(L * 0.82, 0.04, 0.03, this.glowMat, this.hull, -0.1, c.deck + 0.02, Wd / 2 + 0.08, false);
    box(L * 0.82, 0.04, 0.03, this.glowMat, this.hull, -0.1, c.deck + 0.02, -Wd / 2 - 0.08, false);
    box(0.04, 0.1, 0.3, this.glowMat, this.hull, -h - 0.12, c.top - 0.3, Wd / 2 - 0.35, false);
    // side skirts (bastion) with reactive armour bricks
    if (c.skirts) {
      const sk = new THREE.Shape();
      sk.moveTo(-h + 0.1, 0.38); sk.lineTo(h - 0.15, 0.38); sk.lineTo(h + 0.05, c.deck - 0.02); sk.lineTo(-h, c.deck - 0.02); sk.closePath();
      for (const side of [-1, 1]) { const m = mesh(extrude(sk, 0.08, 0.02), [this.hullMat, this.deckMat], this.hull); m.position.z = side * (Wd / 2 + 0.06); }
      for (let i = 0; i < 6; i++) box(0.5, 0.2, 0.08, kit.dark, this.hull, -h + 0.45 + i * 0.58, c.deck - 0.17, Wd / 2 + 0.14);
    }
    /* ---- tracks: sprocket, idler, road wheels, return rollers, belt */
    const tp = trackPath(L, c.wheelR);
    const belt = add(trackGeometry(tp.pts, trackW, 0.1));
    const wheelGeo = (r: number, w: number) => { const g = add(new THREE.CylinderGeometry(r, r, w, 18)); g.rotateX(Math.PI / 2); return g; };
    for (const side of [-1, 1]) {
      const zc = side * (Wd / 2 - trackW / 2);
      const b = mesh(belt, this.treadMat, this.hull);
      b.position.z = zc;
      const zf = zc + side * (trackW / 2 - 0.12);
      const spin = (g: THREE.BufferGeometry, x: number, y: number, r: number) => {
        const w = mesh(g, [kit.rubber, this.wheelMat, this.wheelMat], this.hull, false);
        w.position.set(x, y, zf);
        this.wheels.push(w); this.wheelR.push(r);
      };
      spin(wheelGeo(tp.rr * 0.82, 0.24), tp.cr.x, tp.cr.y, tp.rr * 0.82);
      spin(wheelGeo(tp.rf * 0.86, 0.24), tp.cf.x, tp.cf.y, tp.rf * 0.86);
      const rw = wheelGeo(c.wheelR, 0.26);
      const span = tp.cf.x - tp.cr.x - 0.7;
      for (let i = 0; i < c.wheels; i++) spin(rw, tp.cr.x + 0.35 + ((i + 0.5) * span) / c.wheels, c.wheelR + 0.03, c.wheelR);
      const roller = wheelGeo(0.08, 0.14);
      for (let i = 0; i < 3; i++) spin(roller, tp.cr.x + 0.6 + (i * span) / 2.4, 0.86, 0.08);
      // sprocket teeth ring
      const teeth = add(new THREE.TorusGeometry(tp.rr * 0.86, 0.04, 4, 12));
      const tm = mesh(teeth, kit.metal, this.hull, false); tm.position.set(tp.cr.x, tp.cr.y, zf + side * 0.13);
    }
    /* ---- turret */
    const T = c.tur;
    const ts = new THREE.Shape();
    if (c.casemate) {
      ts.moveTo(-T.len / 2, 0); ts.lineTo(T.len / 2, 0); ts.lineTo(T.len / 2 - 0.12, T.h * 0.85); ts.lineTo(T.len / 2 - 0.4, T.h); ts.lineTo(-T.len / 2 + 0.05, T.h); ts.lineTo(-T.len / 2 - 0.05, T.h * 0.4); ts.closePath();
    } else {
      ts.moveTo(-T.len / 2 + 0.1, 0); ts.lineTo(T.len / 2 - 0.15, 0); ts.lineTo(T.len / 2 + 0.05, T.h * 0.45); ts.lineTo(T.len / 2 - T.slope - 0.1, T.h); ts.lineTo(-T.len / 2 + 0.15, T.h); ts.lineTo(-T.len / 2 - 0.1, T.h * 0.5); ts.closePath();
    }
    const tg = extrude(ts, T.w, 0.06);
    // livery uvs on the turret: shift into hull coordinates so the paint continues from the hull
    { const uv = tg.getAttribute('uv'); for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + T.x, uv.getY(i) + T.y); }
    mesh(tg, [this.turretMat, this.deckMat], this.turret);
    // mantlet + turret ring
    box(0.36, T.h * 0.7, T.w * 0.42, kit.dark, this.turret, T.len / 2 - 0.05, PIVOT_Y - T.y, 0);
    const ring = add(new THREE.CylinderGeometry(T.w * 0.42, T.w * 0.46, 0.1, 20));
    const rm = mesh(ring, kit.dark, this.turret, false); rm.position.y = -0.02;
    box(T.len * 0.7, 0.035, 0.03, this.glowMat, this.turret, -0.05, T.h * 0.42, T.w / 2 + 0.07, false);
    box(T.len * 0.7, 0.035, 0.03, this.glowMat, this.turret, -0.05, T.h * 0.42, -T.w / 2 - 0.07, false);
    // cupola + hatch + periscopes
    if (!c.casemate) {
      const cup = add(new THREE.CylinderGeometry(0.24, 0.28, 0.2, 12));
      const cm = mesh(cup, this.deckMat, this.turret); cm.position.set(-T.len * 0.18, T.h + 0.1, -T.w * 0.18);
      const hatch = add(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 12));
      const hm = mesh(hatch, kit.dark, this.turret); hm.position.set(-T.len * 0.18, T.h + 0.22, -T.w * 0.18);
      box(0.12, 0.08, 0.08, kit.metal, this.turret, -T.len * 0.18 + 0.2, T.h + 0.16, -T.w * 0.18, false);
      // sight block
      box(0.32, 0.2, 0.24, kit.dark, this.turret, T.len * 0.18, T.h + 0.09, T.w * 0.26);
      box(0.02, 0.1, 0.14, this.glowMat, this.turret, T.len * 0.18 + 0.17, T.h + 0.1, T.w * 0.26, false);
    } else {
      box(T.len * 0.5, 0.14, T.w * 0.6, this.deckMat, this.turret, -0.1, T.h + 0.07, 0);
      box(0.24, 0.2, 0.24, kit.dark, this.turret, T.len * 0.2, T.h + 0.1, T.w * 0.25);
    }
    // smoke dischargers
    if (c.smoke) for (const side of [-1, 1]) for (let k = 0; k < 3; k++) {
      const sd = add(new THREE.CylinderGeometry(0.05, 0.05, 0.22, 8)); sd.rotateZ(Math.PI / 2 - 0.5);
      const m = mesh(sd, kit.dark, this.turret, false); m.position.set(T.len * 0.22, T.h * 0.7 + k * 0.02, side * (T.w / 2 + 0.05 + k * 0.08));
    }
    // reactive armour bricks
    if (c.era) for (const side of [-1, 1]) for (let k = 0; k < 4; k++) box(0.3, 0.16, 0.08, this.deckMat, this.turret, -T.len * 0.3 + k * 0.34, T.h * 0.6, side * (T.w / 2 + 0.07));
    // stowage basket
    if (c.basket) {
      const bx = -T.len / 2 - 0.25;
      box(0.45, 0.04, T.w * 0.9, kit.dark, this.turret, bx, T.h * 0.25, 0, false);
      box(0.45, 0.04, T.w * 0.9, kit.dark, this.turret, bx, T.h * 0.7, 0, false);
      for (const z of [-1, 1]) box(0.45, T.h * 0.5, 0.03, kit.dark, this.turret, bx, T.h * 0.48, z * T.w * 0.45, false);
      box(0.3, 0.22, T.w * 0.5, kit.rubber, this.turret, bx + 0.02, T.h * 0.42, -0.1);
    }
    // antennas (sway)
    for (let k = 0; k < c.antennas; k++) {
      const ag = new THREE.Group();
      ag.position.set(-T.len / 2 + 0.2 + k * 0.25, T.h, (k ? 1 : -1) * T.w * 0.36);
      const rod = add(new THREE.CylinderGeometry(0.012, 0.02, 1.6, 5)); rod.translate(0, 0.8, 0);
      mesh(rod, kit.dark, ag, false);
      const tip = add(new THREE.SphereGeometry(0.035, 6, 4)); tip.translate(0, 1.6, 0);
      mesh(tip, this.glowMat, ag, false);
      this.turret.add(ag);
      this.antennas.push(ag);
    }
    this.turret.position.set(T.x, T.y, 0);
    this.hull.add(this.turret);
    // recoil spade (longbow)
    if (c.spade) {
      const sp = new THREE.Shape(); sp.moveTo(0, 0); sp.lineTo(0.5, 0); sp.lineTo(0.42, 0.55); sp.lineTo(0.05, 0.6); sp.closePath();
      const m = mesh(extrude(sp, Wd * 0.7, 0.02), kit.dark, this.hull); m.position.set(-h - 0.35, 0.18, 0); m.rotation.z = 0.35;
    }
    /* ---- gun: sleeve, tube (recoils) with fume extractor + thermal rings + muzzle brake, muzzle flash */
    const R = c.barrelR;
    const sleeve = add(new THREE.CylinderGeometry(R * 2.0, R * 2.3, 0.55, 12)); sleeve.rotateZ(-Math.PI / 2);
    const sm = mesh(sleeve, kit.dark, this.barrel); sm.position.x = 0.3;
    const tube = add(new THREE.CylinderGeometry(R, R * 1.12, c.gun - 0.3, 14)); tube.rotateZ(-Math.PI / 2);
    const tbm = mesh(tube, this.deckMat, this.tube); tbm.position.x = (c.gun - 0.3) / 2 + 0.3;
    if (c.extractor) { const fe = add(new THREE.CylinderGeometry(R * 1.55, R * 1.55, 0.36, 14)); fe.rotateZ(-Math.PI / 2); const m = mesh(fe, this.deckMat, this.tube); m.position.x = c.gun * 0.5; }
    for (const f of [0.32, 0.72]) { const rg = add(new THREE.CylinderGeometry(R * 1.25, R * 1.25, 0.06, 12)); rg.rotateZ(-Math.PI / 2); const m = mesh(rg, kit.dark, this.tube, false); m.position.x = c.gun * f + 0.2; }
    const brake = add(new THREE.BoxGeometry(c.brake, R * 2.9, R * 2.9));
    const bm = mesh(brake, kit.dark, this.tube); bm.position.x = c.gun - c.brake / 2;
    for (const f of [0.3, 0.7]) { const slot = add(new THREE.BoxGeometry(c.brake * 0.14, R * 3.0, R * 1.2)); const m = mesh(slot, kit.rubber, this.tube, false); m.position.x = c.gun - c.brake * f; }
    const glowRing = add(new THREE.CylinderGeometry(R * 1.35, R * 1.35, 0.04, 12)); glowRing.rotateZ(-Math.PI / 2);
    const gr = mesh(glowRing, this.glowMat, this.tube, false); gr.position.x = c.gun - c.brake - 0.08;
    this.barrel.add(this.tube);
    // muzzle flash: crossed glow planes + a forward cone
    this.flash = new THREE.Group();
    const fp = add(new THREE.PlaneGeometry(1.6, 0.9));
    const f1 = new THREE.Mesh(fp, kit.flash); const f2 = new THREE.Mesh(fp, kit.flash); f2.rotation.x = Math.PI / 2;
    const fstar = add(new THREE.PlaneGeometry(1.1, 1.1)); const f3 = new THREE.Mesh(fstar, kit.flash); f3.rotation.y = Math.PI / 2;
    f1.position.x = f2.position.x = 0.6;
    this.flash.add(f1, f2, f3);
    this.flash.position.x = c.gun + 0.05;
    this.flash.visible = false;
    this.barrel.add(this.flash);
    this.barrel.position.set(0, PIVOT_Y, 0);
    this.root.add(this.body);
    this.root.add(this.barrel);
    this.body.scale.setScalar(1);
  }
  /** visual muzzle tip distance from the pivot */
  get gunLength() { return this.spec.gun; }

  /** aim = world angle (rad); faces the side the gun points to */
  pose(x: number, y: number, tilt: number, aim: number, dt: number) {
    this.t += dt;
    this.root.position.set(x, y, 0);
    const want = Math.cos(aim) >= -0.02 ? 1 : -1;
    this.facing += (want - this.facing) * Math.min(1, dt * 8);
    this.body.scale.x = Math.abs(this.facing) < 0.08 ? 0.08 * Math.sign(this.facing || 1) : this.facing;
    this.body.rotation.z = tilt;
    // drive: tread scroll + wheel spin from the distance driven (in the body's local frame)
    const dx = Number.isNaN(this.lastX) || this.dead ? 0 : x - this.lastX;
    this.lastX = x;
    const local = Math.abs(dx) > 3 ? 0 : dx * Math.sign(this.facing || 1);
    this.dist += local;
    this.speed += ((dt > 0 ? local / dt : 0) - this.speed) * Math.min(1, dt * 6);
    this.tread.offset.x = -this.dist / (0.18 * 4);
    for (let i = 0; i < this.wheels.length; i++) this.wheels[i].rotation.z = -this.dist / this.wheelR[i];
    // idle engine bob + drive pitch
    const drive = Math.min(1, Math.abs(this.speed) / 4);
    this.hull.position.y = this.dead ? 0 : Math.sin(this.t * 31) * 0.008 + Math.sin(this.t * 9.3) * 0.006 * drive;
    this.hull.rotation.z = this.dead ? 0 : -this.speed * 0.006 + Math.sin(this.t * 7) * 0.004 * drive;
    // antennas lag behind acceleration and wobble
    this.sway += (-this.speed * 0.06 - this.sway) * Math.min(1, dt * 3);
    for (let k = 0; k < this.antennas.length; k++) { const a = this.antennas[k]; a.rotation.z = this.sway + Math.sin(this.t * (3.1 + k) + k) * 0.05 * (0.4 + drive) - 0.08; }
    if (this.dead) { this.barrel.rotation.z = this.facing > 0 ? -0.32 : Math.PI + 0.32; this.flash.visible = false; return; }
    this.barrel.rotation.z = aim;
    this.recoil = Math.max(0, this.recoil - dt * 2.6);
    const r = this.recoil * this.recoil * 0.42;
    this.tube.position.x = -r;
    this.barrel.position.set(0, PIVOT_Y, 0);
    const fl = this.recoil > 0.82;
    this.flash.visible = fl;
    if (fl) { const s = 0.7 + Math.random() * 0.6; this.flash.scale.set(s * (1.2 - (1 - this.recoil) * 3), s, s); this.flash.rotation.x = Math.random() * 3; }
  }
  /** exhaust outlet in battlefield coordinates (rear deck) */
  exhaust(out: THREE.Vector3) {
    const c = this.spec;
    out.set((-c.len / 2 + 0.3) * Math.sign(this.facing || 1), c.top + 0.1, 0).applyAxisAngle(Z_AXIS, this.body.rotation.z).add(this.root.position);
    return out;
  }
  wreck(on: boolean) {
    this.dead = on;
    const char = new THREE.Color('#3a3430');
    this.hullMat.color.set(on ? char : '#ffffff');
    this.turretMat.color.set(on ? char : '#ffffff');
    this.deckMat.color.copy(on ? new THREE.Color('#1e1b19') : (this.deckMat.userData.base as THREE.Color));
    this.hullMat.roughness = this.turretMat.roughness = on ? 0.95 : 0.48;
    this.glowMat.emissiveIntensity = on ? 0 : 2.4;
    this.turret.rotation.z = on ? 0.22 : 0;
    this.turret.rotation.x = on ? 0.12 : 0;
    this.turret.position.y = this.spec.tur.y + (on ? 0.18 : 0);
    for (const a of this.antennas) a.visible = !on;
    this.lastX = NaN;
  }
  dispose() {
    this.tex.dispose(); this.tread.dispose();
    this.hullMat.dispose(); this.turretMat.dispose(); this.deckMat.dispose(); this.glowMat.dispose(); this.treadMat.dispose(); this.wheelMat.dispose();
    this.geos.forEach((g) => g.dispose());
    releaseShared();
  }
}
