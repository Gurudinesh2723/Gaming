/**
 * Prism Circuit hover racers, fully instanced (one InstancedMesh per part and chassis for every agent of the match).
 * Four chassis built from our own shapes: Glider (a flat delta wing pod), Blade (a long spear hull with a tail fin),
 * Orb (a sphere pod inside a light ring) and Spark (an angular arrow with side prongs). Each racer is a metallic body in
 * the agent colour with a dark glass canopy, glow strips and an engine core in the second colour, a hover glow on the
 * deck, a light trail that stretches on glides and boosts, and its colour tray as a small ring of floating prisms over
 * it (lit gems = collected colours; two per colour in the final). Acting racers get a pulsing deck ring, racers with the
 * finish unlocked a gold halo.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COLOUR_HEX, GOLD, trayCount, type Chassis } from './frames';
import { glowTex } from '../../three/materials';

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const CH: Chassis[] = ['glider', 'blade', 'orb', 'spark'];

function paint(g: THREE.BufferGeometry, k: number) {
  const n = g.getAttribute('position').count, a = new Float32Array(n * 3).fill(k);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  return g.index ? g.toNonIndexed() : g;
}
function merged(list: THREE.BufferGeometry[]) {
  const g = mergeGeometries(list, false);
  list.forEach((x) => x.dispose());
  g.computeVertexNormals();
  return g;
}
const canopy = (sx: number, sz: number, y: number, z: number) => { const c = new THREE.SphereGeometry(0.16, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2); c.scale(sx, 0.75, sz); c.translate(0, y, z); return paint(c, 0.05); };

/** body (white = agent colour, near black = glass) and accent (second colour glow) geometry per chassis */
function chassisGeo(c: Chassis): { body: THREE.BufferGeometry; accent: THREE.BufferGeometry } {
  if (c === 'glider') {
    const sh = new THREE.Shape();
    sh.moveTo(0, 0.6); sh.lineTo(0.17, 0.12); sh.lineTo(0.46, -0.26); sh.lineTo(0.34, -0.4); sh.lineTo(0.12, -0.3); sh.lineTo(-0.12, -0.3); sh.lineTo(-0.34, -0.4); sh.lineTo(-0.46, -0.26); sh.lineTo(-0.17, 0.12); sh.closePath();
    const hull = new THREE.ExtrudeGeometry(sh, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 2 });
    hull.rotateX(Math.PI / 2); hull.translate(0, 0.07, 0);
    const a1 = new THREE.BoxGeometry(0.035, 0.03, 0.42); a1.rotateY(0.72); a1.translate(0.3, 0.1, -0.2);
    const a2 = new THREE.BoxGeometry(0.035, 0.03, 0.42); a2.rotateY(-0.72); a2.translate(-0.3, 0.1, -0.2);
    const eng = new THREE.CylinderGeometry(0.07, 0.07, 0.06, 12); eng.rotateX(Math.PI / 2); eng.translate(0, 0.02, -0.33);
    return { body: merged([paint(hull, 1), canopy(1, 1.5, 0.1, 0.05)]), accent: merged([paint(a1, 1), paint(a2, 1), paint(eng, 1)]) };
  }
  if (c === 'blade') {
    const hull = new THREE.OctahedronGeometry(1, 0); hull.scale(0.19, 0.13, 0.66);
    const fin = new THREE.BoxGeometry(0.03, 0.24, 0.26); fin.translate(0, 0.16, -0.38);
    const pl = new THREE.CapsuleGeometry(0.05, 0.36, 3, 8); pl.rotateX(Math.PI / 2); pl.translate(0.24, -0.04, -0.1);
    const pr = new THREE.CapsuleGeometry(0.05, 0.36, 3, 8); pr.rotateX(Math.PI / 2); pr.translate(-0.24, -0.04, -0.1);
    const stripe = new THREE.BoxGeometry(0.03, 0.02, 0.8); stripe.translate(0, 0.125, -0.02);
    const eng = new THREE.SphereGeometry(0.06, 10, 8); eng.translate(0, 0, -0.64);
    const tips = [0.24, -0.24].map((x) => { const t = new THREE.SphereGeometry(0.045, 8, 6); t.translate(x, -0.04, -0.33); return paint(t, 1); });
    return { body: merged([paint(hull, 1), paint(fin, 1), paint(pl, 0.35), paint(pr, 0.35), canopy(0.7, 1.6, 0.06, 0.12)]), accent: merged([paint(stripe, 1), paint(eng, 1), ...tips]) };
  }
  if (c === 'orb') {
    const hull = new THREE.SphereGeometry(0.27, 20, 14); hull.scale(1, 0.82, 1.08);
    const ring = new THREE.TorusGeometry(0.37, 0.032, 6, 36); ring.rotateX(Math.PI / 2 - 0.25);
    const eng = new THREE.CylinderGeometry(0.08, 0.1, 0.08, 12); eng.rotateX(Math.PI / 2); eng.translate(0, 0, -0.3);
    const vis = new THREE.SphereGeometry(0.2, 14, 8, -0.9, 1.8, 0.9, 0.6); vis.translate(0, 0.02, 0.06);
    return { body: merged([paint(hull, 1), paint(vis, 0.05)]), accent: merged([paint(ring, 1), paint(eng, 1)]) };
  }
  const hull = new THREE.ConeGeometry(0.3, 0.8, 4, 1); hull.rotateY(Math.PI / 4); hull.rotateX(Math.PI / 2); hull.scale(1, 0.55, 1);
  const pr1 = new THREE.ConeGeometry(0.07, 0.42, 4); pr1.rotateX(Math.PI / 2); pr1.translate(0.3, -0.02, -0.12);
  const pr2 = new THREE.ConeGeometry(0.07, 0.42, 4); pr2.rotateX(Math.PI / 2); pr2.translate(-0.3, -0.02, -0.12);
  const t1 = new THREE.OctahedronGeometry(0.06); t1.translate(0.3, -0.02, 0.1);
  const t2 = new THREE.OctahedronGeometry(0.06); t2.translate(-0.3, -0.02, 0.1);
  const eng = new THREE.OctahedronGeometry(0.1); eng.scale(1, 0.6, 0.6); eng.translate(0, 0, -0.42);
  return { body: merged([paint(hull, 1), paint(pr1, 0.4), paint(pr2, 0.4), canopy(0.8, 1.2, 0.08, 0.02)]), accent: merged([paint(t1, 1), paint(t2, 1), paint(eng, 1)]) };
}

export interface RacerPose {
  visible: boolean;
  x: number; y: number; z: number;
  yaw: number; pitch: number; roll: number;
  scale: number;
  /** deck height under the racer (hover glow) */
  deck: number;
  /** trail length (0 = none) and boost streak */
  trail: number;
  boost: boolean;
  acting: boolean;
  unlocked: boolean;
  /** tray code (base 3) and slots per colour; showTray false hides the gem ring */
  tray: number;
  need: number;
  showTray: boolean;
  /** collect pop of colour c (0..1, 0 = none) */
  pop: number; popColour: number;
}

export class RacerKit {
  readonly group = new THREE.Group();
  private body: THREE.InstancedMesh[] = [];
  private accent: THREE.InstancedMesh[] = [];
  private glow: THREE.InstancedMesh;
  private trail: THREE.InstancedMesh;
  private gems: THREE.InstancedMesh;
  private act: THREE.InstancedMesh;
  private halo: THREE.InstancedMesh;
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private texs: THREE.Texture[] = [];
  private ch: number[];
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private v = new THREE.Vector3(); private s = new THREE.Vector3(); private e = new THREE.Euler();
  private c = new THREE.Color();
  private gemCol: THREE.Color[] = COLOUR_HEX.map((h) => new THREE.Color(h));
  private prim: THREE.Color[] = [];
  private sec: THREE.Color[] = [];
  constructor(readonly n: number, chassis: Chassis[], colors: string[], secondary: string[], low: boolean) {
    this.ch = chassis.map((c) => Math.max(0, CH.indexOf(c)));
    const bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.26, metalness: 0.4, envMapIntensity: 1.3 });
    // self lit paint: the agent colour stays readable over the bright light tiles at night
    bodyMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * 0.42;'); };
    bodyMat.customProgramCacheKey = () => 'pc-racer';
    const accMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    this.mats.push(bodyMat, accMat);
    CH.forEach((c) => {
      const g = chassisGeo(c);
      this.geos.push(g.body, g.accent);
      const b = new THREE.InstancedMesh(g.body, bodyMat, n), a = new THREE.InstancedMesh(g.accent, accMat, n);
      for (let i = 0; i < n; i++) { b.setMatrixAt(i, ZERO); a.setMatrixAt(i, ZERO); b.setColorAt(i, this.c.set('#ffffff')); a.setColorAt(i, this.c); }
      b.frustumCulled = a.frustumCulled = false; b.renderOrder = 6; a.renderOrder = 6;
      this.body.push(b); this.accent.push(a); this.group.add(b, a);
    });
    const gt = glowTex(); // shared cached texture: never disposed here
    const gg = new THREE.PlaneGeometry(1.5, 1.5); gg.rotateX(-Math.PI / 2); this.geos.push(gg);
    const gm = new THREE.MeshBasicMaterial({ map: gt, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0.9 });
    this.mats.push(gm);
    this.glow = new THREE.InstancedMesh(gg, gm, n); this.glow.renderOrder = 5;
    // trail: a horizontal and a vertical ribbon from the tail backwards, fading out
    const tg = (() => {
      const h = new THREE.PlaneGeometry(0.36, 1, 1, 1); h.rotateX(-Math.PI / 2); h.translate(0, 0, -0.5);
      const v = new THREE.PlaneGeometry(0.22, 1, 1, 1); v.rotateX(-Math.PI / 2); v.rotateZ(Math.PI / 2); v.translate(0, 0, -0.5);
      const g = mergeGeometries([h, v], false); h.dispose(); v.dispose();
      return g;
    })();
    this.geos.push(tg);
    const tc = document.createElement('canvas'); tc.width = 8; tc.height = 128;
    const tx = tc.getContext('2d')!;
    const gr = tx.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    tx.fillStyle = gr; tx.fillRect(0, 0, 8, 128);
    const tt = new THREE.CanvasTexture(tc); this.texs.push(tt);
    const tm = new THREE.MeshBasicMaterial({ map: tt, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.mats.push(tm);
    this.trail = new THREE.InstancedMesh(tg, tm, n); this.trail.renderOrder = 7;
    const gem = new THREE.OctahedronGeometry(0.075, 0); gem.scale(1, 1.4, 1); this.geos.push(gem);
    const gemMat = new THREE.MeshBasicMaterial({ toneMapped: false }); this.mats.push(gemMat);
    this.gems = new THREE.InstancedMesh(gem, gemMat, n * 12); this.gems.renderOrder = 8;
    const ag = new THREE.RingGeometry(0.5, 0.6, low ? 24 : 40); ag.rotateX(-Math.PI / 2); this.geos.push(ag);
    const am = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }); this.mats.push(am);
    this.act = new THREE.InstancedMesh(ag, am, n); this.act.renderOrder = 5;
    const hg = new THREE.TorusGeometry(0.62, 0.03, 6, low ? 24 : 40); hg.rotateX(Math.PI / 2); this.geos.push(hg);
    const hm = new THREE.MeshBasicMaterial({ color: new THREE.Color(GOLD).multiplyScalar(2.2), toneMapped: false }); this.mats.push(hm);
    this.halo = new THREE.InstancedMesh(hg, hm, n); this.halo.renderOrder = 8;
    for (const im of [this.glow, this.trail, this.gems, this.act, this.halo]) {
      im.frustumCulled = false;
      for (let i = 0; i < im.count; i++) { im.setMatrixAt(i, ZERO); im.setColorAt(i, this.c.set('#ffffff')); }
      this.group.add(im);
    }
    this.setColors(colors, secondary);
  }
  setColors(colors: string[], secondary: string[]) {
    this.prim = colors.map((c) => new THREE.Color(c));
    this.sec = secondary.map((c) => new THREE.Color(c));
    for (let i = 0; i < this.n; i++) {
      const k = this.ch[i];
      this.body[k].setColorAt(i, this.prim[i]);
      this.accent[k].setColorAt(i, this.c.copy(this.sec[i]).multiplyScalar(2.2));
      this.glow.setColorAt(i, this.c.copy(this.prim[i]).multiplyScalar(0.9));
      this.trail.setColorAt(i, this.c.copy(this.prim[i]).multiplyScalar(1.6));
    }
    for (const im of [...this.body, ...this.accent, this.glow, this.trail]) if (im.instanceColor) im.instanceColor.needsUpdate = true;
  }

  pose(i: number, P: RacerPose, wall: number) {
    const k = this.ch[i];
    if (!P.visible) {
      this.body[k].setMatrixAt(i, ZERO); this.accent[k].setMatrixAt(i, ZERO); this.glow.setMatrixAt(i, ZERO); this.trail.setMatrixAt(i, ZERO);
      this.act.setMatrixAt(i, ZERO); this.halo.setMatrixAt(i, ZERO);
      for (let g = 0; g < 12; g++) this.gems.setMatrixAt(i * 12 + g, ZERO);
      return;
    }
    const sc = P.scale;
    this.e.set(P.pitch, P.yaw, P.roll, 'YXZ');
    this.q.setFromEuler(this.e);
    this.m.compose(this.v.set(P.x, P.y, P.z), this.q, this.s.setScalar(sc));
    this.body[k].setMatrixAt(i, this.m); this.accent[k].setMatrixAt(i, this.m);
    // hover glow on the deck
    const hov = Math.max(0.2, 1 - (P.y - P.deck) * 0.6);
    this.m.compose(this.v.set(P.x, P.deck + 0.03, P.z), this.q.setFromAxisAngle(this.v2.set(0, 1, 0), P.yaw), this.s.set(sc * hov * (P.boost ? 1.4 : 1), 1, sc * hov * (P.boost ? 1.9 : 1.25)));
    this.glow.setMatrixAt(i, this.m);
    if (P.trail > 0.02) {
      this.e.set(P.pitch, P.yaw, 0, 'YXZ'); this.q.setFromEuler(this.e);
      this.m.compose(this.v.set(P.x, P.y + 0.02 * sc, P.z), this.q, this.s.set(sc * (P.boost ? 1.4 : 1), sc, P.trail));
      this.trail.setMatrixAt(i, this.m);
    } else this.trail.setMatrixAt(i, ZERO);
    // acting ring
    if (P.acting) {
      const pu = 1 + 0.12 * Math.sin(wall * 6);
      this.m.compose(this.v.set(P.x, P.deck + 0.04, P.z), this.q.identity(), this.s.set(sc * pu, 1, sc * pu));
      this.act.setMatrixAt(i, this.m);
    } else this.act.setMatrixAt(i, ZERO);
    // tray ring of gems over the racer
    const gy = P.y + 0.78 * sc, slots = P.need > 1 ? 12 : 6;
    if (P.showTray) {
      const rr = (slots > 6 ? 0.5 : 0.42) * sc, spin = wall * 0.6 + i;
      for (let g = 0; g < 12; g++) {
        if (g >= slots) { this.gems.setMatrixAt(i * 12 + g, ZERO); continue; }
        const col = slots > 6 ? g >> 1 : g;
        const have = trayCount(P.tray, col) > (slots > 6 ? g & 1 : 0);
        const a = spin + (g / slots) * Math.PI * 2;
        let s = sc * (have ? 1.15 : 0.7);
        if (P.pop > 0 && P.popColour === col && have) s *= 1 + Math.sin(P.pop * Math.PI) * 1.4;
        this.m.compose(this.v.set(P.x + Math.sin(a) * rr, gy + (have ? Math.sin(wall * 3 + g) * 0.02 : 0), P.z + Math.cos(a) * rr), this.q.setFromAxisAngle(this.v2.set(0, 1, 0), a + wall), this.s.setScalar(s));
        this.gems.setMatrixAt(i * 12 + g, this.m);
        this.gems.setColorAt(i * 12 + g, this.c.copy(this.gemCol[col]).multiplyScalar(have ? 2.0 : 0.16));
      }
    } else for (let g = 0; g < 12; g++) this.gems.setMatrixAt(i * 12 + g, ZERO);
    if (P.unlocked) {
      this.m.compose(this.v.set(P.x, gy, P.z), this.q.setFromAxisAngle(this.v2.set(0, 1, 0), wall), this.s.setScalar(sc * (P.showTray ? 1.08 : 0.8) * (1 + 0.05 * Math.sin(wall * 5))));
      this.halo.setMatrixAt(i, this.m);
    } else this.halo.setMatrixAt(i, ZERO);
  }
  private v2 = new THREE.Vector3();
  commit() {
    for (const im of [...this.body, ...this.accent, this.glow, this.trail, this.gems, this.act, this.halo]) im.instanceMatrix.needsUpdate = true;
    if (this.gems.instanceColor) this.gems.instanceColor.needsUpdate = true;
  }
  dispose() {
    this.geos.forEach((g) => g.dispose()); this.mats.forEach((m) => m.dispose()); this.texs.forEach((t) => t.dispose());
    for (const im of [...this.body, ...this.accent, this.glow, this.trail, this.gems, this.act, this.halo]) im.dispose();
  }
}
