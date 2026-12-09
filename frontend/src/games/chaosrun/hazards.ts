/**
 * Knockdown Dash rules 1.1 hazards: conveyor belts, wind turbines and flood basins. Everything is instanced (a few
 * draw calls per hazard family, whatever the course) and animated from the SAME timing functions the sim uses
 * (crBeltSpeed, crGustAt, crTideFlooded, crTideLevel), so what viewers see is exactly what ran.
 * World mapping (as courseView): X = course z minus the course middle, Z = course x (right), Y = up.
 */
import * as THREE from 'three';
import { crBeltSpeed, crGustAt, crTideFlooded, crTideLevel, type CrCourse } from '@vortrix/sim';
import type { Theme } from './courseView';
import { BoxBatch } from './batch';

type Belt = NonNullable<CrCourse['belts']>[number];
type Fan = NonNullable<CrCourse['fans']>[number];
type Tide = NonNullable<CrCourse['tides']>[number];

export interface HazKit {
  rail: BoxBatch; side: BoxBatch; glow: BoxBatch; glow2: BoxBatch; stripe: BoxBatch; deck: BoxBatch;
  railMat: THREE.Material; hazMat: THREE.Material; deckTex: THREE.Texture; stripes: THREE.Texture;
}
export interface Splash { x: number; z: number; len: number; hw: number; color: string }

const TAU = Math.PI * 2;
const frac = (x: number) => x - Math.floor(x);
const GREEN = new THREE.Color('#38ff7a'), RED = new THREE.Color('#ff3030'), AMBER = new THREE.Color('#ffb000');

/* ---------------------------------------------------------------- generated textures (page lifetime, tiny) */
let TEX: { tread: THREE.CanvasTexture; grate: THREE.CanvasTexture; streak: THREE.CanvasTexture } | null = null;
function textures() {
  if (TEX) return TEX;
  // belt tread: u = along travel (1 repeat per metre), v = across the lane
  const c1 = document.createElement('canvas'); c1.width = 128; c1.height = 128;
  const g1 = c1.getContext('2d')!;
  g1.fillStyle = '#8a8a8a'; g1.fillRect(0, 0, 128, 128);
  for (let x = 0; x < 128; x += 32) {
    g1.fillStyle = '#2a2a2a'; g1.fillRect(x + 4, 10, 12, 108);
    g1.fillStyle = '#c8c8c8'; g1.fillRect(x + 16, 10, 3, 108);
  }
  g1.fillStyle = '#5a5a5a'; g1.fillRect(0, 0, 128, 8); g1.fillRect(0, 120, 128, 8);
  g1.fillStyle = '#e8e8e8'; for (let x = 0; x < 128; x += 16) { g1.fillRect(x, 2, 8, 3); g1.fillRect(x, 123, 8, 3); }
  const tread = new THREE.CanvasTexture(c1); tread.colorSpace = THREE.SRGBColorSpace; tread.wrapS = tread.wrapT = THREE.RepeatWrapping; tread.anisotropy = 8;
  // flood basin grate: 0.5 m cells (BoxBatch projects 4 m per texture repeat)
  const c2 = document.createElement('canvas'); c2.width = c2.height = 128;
  const g2 = c2.getContext('2d')!;
  g2.clearRect(0, 0, 128, 128); g2.fillStyle = '#ffffff';
  for (let k = 0; k < 128; k += 16) { g2.fillRect(k, 0, 3, 128); g2.fillRect(0, k, 128, 3); }
  const grate = new THREE.CanvasTexture(c2); grate.colorSpace = THREE.SRGBColorSpace; grate.wrapS = grate.wrapT = THREE.RepeatWrapping; grate.anisotropy = 4;
  // wind streak: soft at both ends
  const c3 = document.createElement('canvas'); c3.width = 64; c3.height = 8;
  const g3 = c3.getContext('2d')!;
  const im = g3.createImageData(64, 8);
  for (let x = 0; x < 64; x++) for (let y = 0; y < 8; y++) {
    const a = Math.pow(Math.sin((x / 63) * Math.PI), 1.5) * Math.sin(((y + 0.5) / 8) * Math.PI);
    const i = (y * 64 + x) * 4; im.data[i] = im.data[i + 1] = im.data[i + 2] = 255 * a; im.data[i + 3] = 255;
  }
  g3.putImageData(im, 0, 0);
  const streak = new THREE.CanvasTexture(c3);
  TEX = { tread, grate, streak };
  return TEX;
}

function chevronGeometry() {
  const s = new THREE.Shape();
  s.moveTo(-0.38, 0.42); s.lineTo(0.02, 0); s.lineTo(-0.38, -0.42); s.lineTo(-0.14, -0.42); s.lineTo(0.26, 0); s.lineTo(-0.14, 0.42); s.closePath();
  const g = new THREE.ShapeGeometry(s); g.rotateX(-Math.PI / 2);
  return g;
}

/** a duty cycle signal (on while frac(t/period + phase) < duty): seconds until it switches on (0 while on) */
const untilOn = (period: number, duty: number, phase: number, t: number) => { const u = frac(t / period + phase); return u < duty ? 0 : (1 - u) * period; };

export class HazardView {
  readonly group = new THREE.Group();
  readonly splashes: Splash[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private meshes: THREE.InstancedMesh[] = [];
  private lastT = NaN;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private v = new THREE.Vector3(); private s = new THREE.Vector3(); private e = new THREE.Euler(); private col = new THREE.Color();
  // belts
  private belts: Belt[] = [];
  private beltScroll: Float32Array = new Float32Array(0);
  private beltAttr: THREE.InstancedBufferAttribute | null = null;
  private beltMesh: THREE.InstancedMesh | null = null;
  private arrows: THREE.InstancedMesh | null = null;
  private rollers: THREE.InstancedMesh | null = null;
  private lamps: THREE.InstancedMesh | null = null;
  private beacons: THREE.InstancedMesh | null = null;
  private beaconOf: number[] = [];
  private accent = new THREE.Color();
  // fans
  private fans: Fan[] = [];
  private fanGeo: { cx: number; len: number; R: number; Zc: number; Yc: number; hw: number }[] = [];
  private fanAng: Float32Array = new Float32Array(0);
  private blades: THREE.InstancedMesh | null = null;
  private fanRings: THREE.InstancedMesh | null = null;
  private edges: THREE.InstancedMesh | null = null;
  private streaks: THREE.InstancedMesh | null = null;
  private streakSeed: Float32Array = new Float32Array(0);
  private streakPos: Float32Array = new Float32Array(0);
  private perFan = 0;
  private windCol = new THREE.Color(); private idleEdge = new THREE.Color();
  // tides
  private tides: Tide[] = [];
  private tideCx: number[] = [];
  private water: THREE.InstancedMesh | null = null;
  private waterAttr: THREE.InstancedBufferAttribute | null = null;
  private waterMat: THREE.ShaderMaterial | null = null;
  private lips: THREE.InstancedMesh | null = null;
  private flooded: boolean[] = [];
  private safeCol = new THREE.Color();

  constructor(private c: CrCourse, private th: Theme, private X: (z: number) => number, kit: HazKit, private low: boolean) {
    const tx = textures();
    if (c.belts?.length) this.buildBelts(c, th, kit, tx.tread);
    if (c.fans?.length) this.buildFans(c, th, kit, tx.streak);
    if (c.tides?.length) this.buildTides(c, th, kit, tx.grate);
  }

  private inst(geo: THREE.BufferGeometry, mat: THREE.Material, n: number, color = false) {
    const im = new THREE.InstancedMesh(geo, mat, n);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    if (color) { for (let i = 0; i < n; i++) im.setColorAt(i, this.col.setRGB(0, 0, 0)); im.instanceColor!.setUsage(THREE.DynamicDrawUsage); }
    this.geos.push(geo); this.mats.push(mat); this.meshes.push(im);
    this.group.add(im);
    return im;
  }

  /* ---------------------------------------------------------------- conveyor */
  private buildBelts(c: CrCourse, th: Theme, kit: HazKit, tread: THREE.Texture) {
    const X = this.X;
    const belts = (this.belts = c.belts!);
    const n = belts.length;
    this.beltScroll = new Float32Array(n);
    this.accent.set(th.beltAccent);
    const bg = new THREE.BoxGeometry(1, 0.1, 1);
    this.beltAttr = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2);
    this.beltAttr.setUsage(THREE.DynamicDrawUsage);
    bg.setAttribute('aBelt', this.beltAttr);
    const bm = new THREE.MeshStandardMaterial({ color: th.belt, map: tread, roughness: 0.72, metalness: 0.25, envMapIntensity: 0.5 });
    bm.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aBelt;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\nvMapUv.x = vMapUv.x * aBelt.y + aBelt.x;\n#endif');
    };
    bm.customProgramCacheKey = () => 'cr-belt-1';
    this.beltMesh = this.inst(bg, bm, n);
    const rg = new THREE.CylinderGeometry(0.17, 0.17, 1, 16); rg.rotateX(Math.PI / 2);
    const rm = new THREE.MeshStandardMaterial({ color: th.rail, map: kit.stripes, roughness: 0.35, metalness: 0.7, envMapIntensity: 0.9 });
    this.rollers = this.inst(rg, rm, n * 2);
    const am = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.arrows = this.inst(chevronGeometry(), am, n * 2, true);
    this.arrows.renderOrder = 4;
    const lm = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
    this.lamps = this.inst(new THREE.BoxGeometry(1, 1, 1), lm, n, true);
    const hw = Math.max(...belts.map((b) => Math.max(-b.x0, b.x1)));
    belts.forEach((b, i) => {
      const cx = X((b.z0 + b.z1) / 2), len = b.z1 - b.z0, cz = (b.x0 + b.x1) / 2, w = b.x1 - b.x0;
      this.m.compose(this.v.set(cx, -0.04, cz), this.q.identity(), this.s.set(len - 0.04, 1, w - 0.14));
      this.beltMesh!.setMatrixAt(i, this.m);
      this.m.compose(this.v.set(X(b.z0) + 0.2, 0.03, cz), this.q.identity(), this.s.set(0.16, 0.05, w * 0.78));
      this.lamps!.setMatrixAt(i, this.m);
      // lane curbs and panel joints (static)
      if (b.x1 < hw - 0.01) kit.rail.add(cx, 0.03, b.x1, len, 0.08, 0.1);
      kit.side.add(cx, -0.16, cz, len - 0.1, 0.12, w - 0.3);
      if (b.x0 <= -hw + 0.01 || b.x1 >= hw - 0.01) this.beaconOf.push(i);
    });
    const sg = new THREE.SphereGeometry(0.1, 12, 8);
    this.beacons = this.inst(sg, new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), this.beaconOf.length, true);
    this.beaconOf.forEach((bi, k) => {
      const b = belts[bi];
      const z = b.x0 <= -hw + 0.01 ? -hw + 0.05 : hw - 0.05;
      this.m.compose(this.v.set(X(b.z0) + 0.35, 1.1, z), this.q.identity(), this.s.setScalar(1));
      this.beacons!.setMatrixAt(k, this.m);
      kit.rail.add(X(b.z0) + 0.35, 1.0, z, 0.1, 0.12, 0.1);
    });
  }

  /* ---------------------------------------------------------------- wind */
  private buildFans(c: CrCourse, th: Theme, kit: HazKit, streakTex: THREE.Texture) {
    const X = this.X;
    const fans = (this.fans = c.fans!);
    const n = fans.length;
    this.fanAng = new Float32Array(n);
    this.windCol.set(th.wind);
    this.idleEdge.set(th.edge).multiplyScalar(0.35);
    for (const f of fans) {
      const seg = c.segments.find((s) => s.kind === 'wind' && f.z0 >= s.z0 - 0.01 && f.z1 <= s.z1 + 0.01);
      const hw = seg?.hw ?? 4;
      const len = f.z1 - f.z0, R = Math.min(2.5, len / 2 - 0.25), side = -f.dir;
      const Zc = side * (hw + 1.35), Yc = R - 0.25, cx = X((f.z0 + f.z1) / 2);
      this.fanGeo.push({ cx, len, R, Zc, Yc, hw });
      // pylon + mount arm (static)
      kit.side.add(cx, (Yc - 4.5) / 2, Zc + side * 0.45, 0.6, Yc + 4.5, 0.5);
      kit.rail.add(cx, -0.35, side * (hw + 0.6), 1.2, 0.3, 1.4);
      // downwind edge hazard stripe and an upwind deck mark
      kit.stripe.add(cx, 0.004, -side * (hw - 0.22), len, 0.012, 0.4);
    }
    const housingG = new THREE.TorusGeometry(1, 0.11, 10, 40);
    const housingM = new THREE.MeshStandardMaterial({ color: th.rail, roughness: 0.32, metalness: 0.85, envMapIntensity: 1 });
    const housing = this.inst(housingG, housingM, n);
    const hubG = new THREE.CylinderGeometry(0.16, 0.22, 0.45, 16); hubG.rotateX(Math.PI / 2);
    const hub = this.inst(hubG, (kit.railMat as THREE.MeshStandardMaterial).clone(), n);
    // five pitched blades in the XY plane (spin about Z)
    const parts: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 6; k++) {
      const sh = new THREE.Shape();
      sh.moveTo(-0.07, 0.14); sh.lineTo(0.07, 0.14); sh.quadraticCurveTo(0.3, 0.55, 0.22, 0.9); sh.quadraticCurveTo(0, 0.96, -0.2, 0.86); sh.quadraticCurveTo(-0.12, 0.5, -0.07, 0.14);
      const b = new THREE.ExtrudeGeometry(sh, { depth: 0.03, bevelEnabled: false, curveSegments: 4 });
      b.translate(0, 0, -0.015); b.rotateY(0.5); b.rotateZ((k / 6) * TAU);
      parts.push(b);
    }
    const bladeG = mergeGeos(parts);
    this.blades = this.inst(bladeG, (kit.hazMat as THREE.MeshStandardMaterial).clone(), n);
    // dark grille disc behind the blades so the rotor reads against any sky
    const backG = new THREE.CylinderGeometry(1, 1, 0.06, 40, 1); backG.rotateX(Math.PI / 2);
    const back = this.inst(backG, new THREE.MeshStandardMaterial({ color: th.side, roughness: 0.7, metalness: 0.5 }), n);
    fans.forEach((f, i) => { const g = this.fanGeo[i]; this.m.compose(this.v.set(g.cx, g.Yc, g.Zc - f.dir * 0.3), this.q.identity(), this.s.set(g.R * 0.97, g.R * 0.97, 1)); back.setMatrixAt(i, this.m); });
    const ringG = new THREE.TorusGeometry(1, 0.035, 6, 48);
    this.fanRings = this.inst(ringG, new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), n, true);
    this.edges = this.inst(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), n, true);
    fans.forEach((f, i) => {
      const g = this.fanGeo[i];
      const face = this.q.identity();
      this.m.compose(this.v.set(g.cx, g.Yc, g.Zc), face, this.s.setScalar(g.R)); housing.setMatrixAt(i, this.m);
      this.m.compose(this.v.set(g.cx, g.Yc, g.Zc), face, this.s.setScalar(1)); hub.setMatrixAt(i, this.m);
      this.m.compose(this.v.set(g.cx, g.Yc, g.Zc + f.dir * 0.12), face, this.s.setScalar(g.R * 1.02)); this.fanRings!.setMatrixAt(i, this.m);
      this.m.compose(this.v.set(g.cx, -0.08, f.dir * (g.hw + 0.02)), face, this.s.set(g.len, 0.14, 0.14)); this.edges!.setMatrixAt(i, this.m);
    });
    // gust streaks: two crossed quads stretched along Z
    const a = new THREE.PlaneGeometry(1, 0.07); a.rotateY(-Math.PI / 2);
    const b = new THREE.PlaneGeometry(1, 0.07); b.rotateX(-Math.PI / 2); b.rotateY(-Math.PI / 2);
    const sg = mergeGeos([a, b]);
    const sm = new THREE.MeshBasicMaterial({ color: '#ffffff', map: streakTex, toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.perFan = this.low ? 8 : 18;
    const ns = n * this.perFan;
    this.streaks = this.inst(sg, sm, ns, true);
    this.streaks.renderOrder = 7;
    this.streakSeed = new Float32Array(ns * 3);
    this.streakPos = new Float32Array(ns);
    let seed = 1234 + n;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < ns; i++) { this.streakSeed[i * 3] = rnd(); this.streakSeed[i * 3 + 1] = rnd(); this.streakSeed[i * 3 + 2] = 0.7 + rnd() * 0.6; this.streakPos[i] = rnd(); }
  }

  /* ---------------------------------------------------------------- tide */
  private buildTides(c: CrCourse, th: Theme, kit: HazKit, grateTex: THREE.Texture) {
    const X = this.X;
    const tides = (this.tides = c.tides!);
    const n = tides.length;
    this.flooded = tides.map(() => false);
    this.safeCol.set(th.edge).multiplyScalar(0.9);
    const grate = new BoxBatch();
    const island = new BoxBatch();
    for (const tb of tides) {
      const x0 = X(tb.z0), x1 = X(tb.z1), len = x1 - x0, cx = (x0 + x1) / 2, hw = tb.hw;
      this.tideCx.push(cx);
      kit.side.add(cx, -1.9, 0, len + 0.3, 0.2, hw * 2 + 0.5);
      for (const sg of [-1, 1]) kit.side.add(cx, -0.92, sg * (hw + 0.13), len + 0.3, 1.94, 0.26);
      for (const x of [x0, x1]) kit.side.add(x, -1.0, 0, 0.3, 1.8, hw * 2 + 0.5);
      grate.add(cx, -0.035, 0, len, 0.07, hw * 2);
      for (let x = x0 + 1; x < x1 - 0.5; x += 1.5) grate.add(x, -0.18, 0, 0.12, 0.22, hw * 2);
    }
    // dry islands: pads whose neighbours are basins become solid stone / metal platforms rising from the tank floor
    const segs = c.segments;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (s.kind !== 'pad' || !((segs[i - 1]?.kind === 'tide') && (segs[i + 1]?.kind === 'tide'))) continue;
      const x0 = X(s.z0), x1 = X(s.z1), len = x1 - x0, cx = (x0 + x1) / 2, hw = s.hw;
      kit.deck.add(cx, -0.06, 0, len, 0.12, hw * 2);
      island.add(cx, -1.05, 0, len - 0.06, 1.86, hw * 2 + 0.2);
      island.add(cx, -0.3, 0, len + 0.1, 0.36, hw * 2 + 0.5);
      for (const sx of [x0 + 0.3, x1 - 0.3]) for (const sz of [-1, 1]) {
        kit.rail.add(sx, 0.25, sz * (hw + 0.28), 0.36, 0.7, 0.36);
        kit.glow2.add(sx, 0.63, sz * (hw + 0.28), 0.3, 0.06, 0.3);
      }
      kit.glow.add(cx, -0.08, hw + 0.02, len, 0.07, 0.07); kit.glow.add(cx, -0.08, -hw - 0.02, len, 0.07, 0.07);
    }
    const gm = new THREE.MeshStandardMaterial({ color: th.rail, map: grateTex, alphaTest: 0.5, roughness: 0.4, metalness: 0.75, side: THREE.DoubleSide, envMapIntensity: 0.8 });
    const im = new THREE.MeshStandardMaterial({ color: th.island, map: kit.deckTex, roughness: 0.82, metalness: 0.15, envMapIntensity: 0.4 });
    for (const [b, mat] of [[grate, gm], [island, im]] as const) {
      this.mats.push(mat);
      if (b.empty) continue;
      const g = b.build(); this.geos.push(g);
      this.group.add(new THREE.Mesh(g, mat));
    }
    // water: one instanced quad per basin, level from crTideLevel
    const wg = new THREE.PlaneGeometry(1, 1); wg.rotateX(-Math.PI / 2);
    this.waterAttr = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    this.waterAttr.setUsage(THREE.DynamicDrawUsage);
    wg.setAttribute('aW', this.waterAttr);
    this.waterMat = waterMaterial(th);
    this.water = this.inst(wg, this.waterMat, n);
    this.water.renderOrder = 3;
    this.lips = this.inst(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), n * 2, true);
    tides.forEach((tb, i) => {
      const len = tb.z1 - tb.z0;
      for (const sg of [0, 1]) {
        this.m.compose(this.v.set(this.tideCx[i], 0.07, (sg ? 1 : -1) * (tb.hw + 0.13)), this.q.identity(), this.s.set(len + 0.3, 0.06, 0.3));
        this.lips!.setMatrixAt(i * 2 + sg, this.m);
      }
      this.waterAttr!.setXYZ(i, 0, len, tb.hw * 2 + 0.05);
    });
  }

  /** animate to game time t (wall = render clock for flashes) */
  update(t: number, wall: number) {
    let dt = t - this.lastT;
    if (!(dt >= 0 && dt < 0.5)) dt = 0;
    this.lastT = t;
    const flash = Math.sin(wall * 18) > 0;
    /* belts */
    if (this.beltMesh) {
      const X = this.X;
      this.belts.forEach((b, i) => {
        const v = crBeltSpeed(b, t);
        this.beltScroll[i] += v * dt;
        const s = this.beltScroll[i];
        this.beltAttr!.setXY(i, -s, b.z1 - b.z0);
        const len = b.z1 - b.z0, cz = (b.x0 + b.x1) / 2, w = b.x1 - b.x0;
        // rollers turn with the tread
        this.e.set(0, 0, -s / 0.17);
        this.q.setFromEuler(this.e);
        this.m.compose(this.v.set(X(b.z0) + 0.17, -0.11, cz), this.q, this.s.set(1, 1, w - 0.16)); this.rollers!.setMatrixAt(i * 2, this.m);
        this.m.compose(this.v.set(X(b.z1) - 0.17, -0.11, cz), this.q, this.s.set(1, 1, w - 0.16)); this.rollers!.setMatrixAt(i * 2 + 1, this.m);
        // chevrons ride the belt and point the way it runs
        const k = Math.abs(v) / Math.max(0.1, b.speed);
        this.q.setFromAxisAngle(UP, v >= 0 ? 0 : Math.PI);
        for (let a = 0; a < 2; a++) {
          const u = frac(a * 0.5 + s / len);
          const fade = Math.sin(u * Math.PI);
          this.m.compose(this.v.set(X(b.z0) + 0.5 + u * (len - 1), 0.022, cz), this.q, this.s.set(1.15, 1, w * 0.36));
          this.arrows!.setMatrixAt(i * 2 + a, this.m);
          this.arrows!.setColorAt(i * 2 + a, this.col.copy(this.accent).multiplyScalar(0.15 + 1.6 * k * fade));
        }
        // lamp: green forward, red backward, flashing amber in the last 1.2 s before a reversal
        const ang = b.omega * t + b.phase;
        const toFlip = (Math.PI - (((ang % Math.PI) + Math.PI) % Math.PI)) / Math.max(1e-3, Math.abs(b.omega));
        const warn = toFlip < 1.2;
        const lc = warn ? (flash ? AMBER : this.col.setRGB(0.08, 0.05, 0)) : v >= 0 ? GREEN : RED;
        this.col.copy(lc).multiplyScalar(warn ? 2.2 : 1.4);
        this.lamps!.setColorAt(i, this.col);
        const bi = this.beaconOf.indexOf(i);
        if (bi >= 0) this.beacons!.setColorAt(bi, this.col);
      });
      this.beltAttr!.needsUpdate = true;
      this.rollers!.instanceMatrix.needsUpdate = true;
      this.arrows!.instanceMatrix.needsUpdate = true;
      this.arrows!.instanceColor!.needsUpdate = true;
      this.lamps!.instanceColor!.needsUpdate = true;
      if (this.beacons?.instanceColor) this.beacons.instanceColor.needsUpdate = true;
    }
    /* fans */
    if (this.blades) {
      const P = this.perFan;
      this.fans.forEach((f, i) => {
        const g = this.fanGeo[i];
        const gust = crGustAt(f, t);
        this.fanAng[i] += dt * (1.2 + 15 * gust) * f.dir;
        this.e.set(0, 0, this.fanAng[i]); this.q.setFromEuler(this.e);
        this.m.compose(this.v.set(g.cx, g.Yc, g.Zc), this.q, this.s.setScalar(g.R * 0.98)); this.blades!.setMatrixAt(i, this.m);
        const pre = untilOn(f.period, f.duty, f.phase, t);
        const warn = gust <= 0 && pre < 1.2;
        if (gust > 0) this.col.copy(RED).multiplyScalar(0.8 + 1.6 * gust);
        else if (warn) this.col.copy(AMBER).multiplyScalar(flash ? 2 : 0.2);
        else this.col.copy(this.idleEdge);
        this.edges!.setColorAt(i, this.col);
        this.fanRings!.setColorAt(i, gust > 0 ? this.col.copy(this.windCol).multiplyScalar(0.6 + 1.6 * gust) : warn ? this.col.copy(AMBER).multiplyScalar(flash ? 1.8 : 0.3) : this.col.copy(this.idleEdge));
        const span = g.hw * 2 + 2.6, z0 = g.Zc + f.dir * 0.6;
        this.q.identity();
        for (let k = 0; k < P; k++) {
          const j = i * P + k;
          const sx = this.streakSeed[j * 3], sy = this.streakSeed[j * 3 + 1], sp = this.streakSeed[j * 3 + 2];
          this.streakPos[j] = frac(this.streakPos[j] + dt * (0.12 + 1.5 * gust) * sp);
          const p = this.streakPos[j];
          const L = 0.6 + 2.6 * gust * sp;
          this.m.compose(this.v.set(g.cx + (sx - 0.5) * g.len * 0.95, 0.2 + sy * (g.R * 1.7), z0 + f.dir * p * span), this.q, this.s.set(1, 1 + gust, L));
          this.streaks!.setMatrixAt(j, this.m);
          this.streaks!.setColorAt(j, this.col.copy(this.windCol).multiplyScalar((0.025 + 0.95 * gust) * Math.sin(p * Math.PI)));
        }
      });
      this.blades.instanceMatrix.needsUpdate = true;
      this.edges!.instanceColor!.needsUpdate = true;
      this.fanRings!.instanceColor!.needsUpdate = true;
      this.streaks!.instanceMatrix.needsUpdate = true;
      this.streaks!.instanceColor!.needsUpdate = true;
    }
    /* tides */
    if (this.water) {
      this.waterMat!.uniforms.uTime.value = wall;
      this.tides.forEach((tb, i) => {
        const len = tb.z1 - tb.z0;
        const lv = crTideLevel(tb, t);
        const churn = Math.min(1, Math.abs(crTideLevel(tb, t + 0.08) - lv) * 9);
        this.m.compose(this.v.set(this.tideCx[i], lv, 0), this.q.identity(), this.s.set(len + 0.25, 1, tb.hw * 2 + 0.2));
        this.water!.setMatrixAt(i, this.m);
        this.waterAttr!.setX(i, churn);
        const fl = crTideFlooded(tb, t);
        if (fl && !this.flooded[i] && dt > 0) this.splashes.push({ x: this.tideCx[i], z: 0, len, hw: tb.hw, color: this.th.water });
        this.flooded[i] = fl;
        const pre = untilOn(tb.period, tb.duty, tb.phase, t);
        const lc = fl ? this.col.copy(RED).multiplyScalar(1.6) : pre < 1.3 ? this.col.copy(AMBER).multiplyScalar(flash ? 2 : 0.25) : this.col.copy(this.safeCol);
        this.lips!.setColorAt(i * 2, lc); this.lips!.setColorAt(i * 2 + 1, lc);
      });
      this.water.instanceMatrix.needsUpdate = true;
      this.waterAttr!.needsUpdate = true;
      this.lips!.instanceColor!.needsUpdate = true;
    }
  }

  /** gust strength (0..1) at course position z for a runner (0 outside fan zones) */
  gustAtZ(z: number, t: number) {
    for (const f of this.fans) if (z >= f.z0 && z <= f.z1) return { g: crGustAt(f, t), dir: f.dir };
    return null;
  }

  dispose() {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const m of this.meshes) m.dispose();
  }
}
const UP = new THREE.Vector3(0, 1, 0);

function mergeGeos(parts: THREE.BufferGeometry[]) {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  for (const p of parts) {
    const g = p;
    const base = pos.length / 3;
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
    for (let i = 0; i < P.count; i++) { pos.push(P.getX(i), P.getY(i), P.getZ(i)); nrm.push(N.getX(i), N.getY(i), N.getZ(i)); uv.push(U.getX(i), U.getY(i)); }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
    else for (let i = 0; i < P.count; i++) idx.push(base + i);
    p.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(idx);
  out.computeBoundingSphere();
  return out;
}

function waterMaterial(th: Theme) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uGlow: { value: th.waterGlow }, uShallow: { value: new THREE.Color(th.water) }, uDeep: { value: new THREE.Color(th.waterDeep) },
      uFoam: { value: new THREE.Color(th.waterGlow > 0.5 ? th.water : '#f4fbff').lerp(new THREE.Color('#ffffff'), th.waterGlow > 0.5 ? 0.5 : 0) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aW; varying vec2 vUv; varying vec3 vWp; varying vec3 vA;
      void main(){ vUv = uv; vA = aW; vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0); vWp = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uGlow; uniform vec3 uShallow, uDeep, uFoam; varying vec2 vUv; varying vec3 vWp; varying vec3 vA;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
      void main(){
        vec2 p = vWp.xz;
        float c1 = n(p * 1.1 + vec2(uTime * 0.35, uTime * 0.22));
        float c2 = n(p * 1.6 - vec2(uTime * 0.28, -uTime * 0.31));
        float caust = pow(max(0.0, 1.0 - abs(c1 - c2) * 2.6), 5.0);
        vec2 e2 = min(vUv, 1.0 - vUv) * vA.yz;
        float edge = min(e2.x, e2.y);
        float fn = n(p * 3.2 + vec2(uTime * 1.3, -uTime * 0.9));
        float foam = smoothstep(0.42 + vA.x * 0.6, 0.0, edge + fn * 0.28);
        float churn = vA.x * smoothstep(0.5, 0.82, n(p * 2.3 + vec2(0.0, uTime * 3.5)));
        vec3 col = mix(uDeep, uShallow, 0.3 + 0.55 * c1) + uShallow * caust * (0.55 + uGlow * 0.6);
        col = mix(col, uFoam, clamp(foam + churn, 0.0, 1.0) * 0.85);
        col *= 1.0 + uGlow * 0.9;
        gl_FragColor = vec4(col, 0.8 + 0.18 * clamp(foam + churn, 0.0, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false,
  });
}
