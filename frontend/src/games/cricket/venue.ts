/**
 * ProxPlay Cricket venue: a floodlit oval bowl built procedurally (no assets).
 *  - two tier stands with aisles, hospitality glass, an overhanging upper tier, a cantilevered roof with a lit
 *    underside, LED fascia ribbons, outer facade fins;
 *  - six lattice floodlight towers with lamp banks (glows, beams and flares are added by the React layer);
 *  - sight screens, dugouts, LED perimeter boards (canvas atlas), two giant video screens (fixtures only);
 *  - "crowd cards": every seat row the instanced robots do not cover is painted by a shader that draws seated robot
 *    silhouettes per seat cell and animates them from the shared crowd uniforms (cheer, wave, ovation...);
 *  - the ground: one procedural shader for outfield stripes, rings, wear, the 22 yard strip, creases, 30 yard dots.
 * Everything merges into a handful of geometries: about ten draw calls for the whole venue.
 */
import * as THREE from 'three';
import type { LayoutSpec } from '../common/stadium/layout';
import type { VenueTheme } from '../common/stadium/venues';
import type { CricketLook } from './look';

export const ROPE_R = 40;
export const BOARD_R = 42.6;
export const FIELD_R = 47;
export const AISLES = 28;
export const STUMP_X = 10.06;
const TAU = Math.PI * 2;

type V3 = [number, number, number];

/* ---------------------------------------------------------------- geometry builder (vertex colour, optional extra attribute) */
class B {
  p: number[] = []; n: number[] = []; c: number[] = []; i: number[] = []; e: number[] = [];
  constructor(public ex = 0) {}
  private v(x: number, y: number, z: number, n: V3, col: THREE.Color, k: number, e?: number[]) {
    this.p.push(x, y, z); this.n.push(n[0], n[1], n[2]); this.c.push(col.r * k, col.g * k, col.b * k);
    for (let j = 0; j < this.ex; j++) this.e.push(e?.[j] ?? 0);
  }
  quad(a: V3, b: V3, c: V3, d: V3, n: V3, col: THREE.Color, k: [number, number, number, number] = [1, 1, 1, 1], e?: number[][]) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const pts = [a, b, c, d];
    const order = cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] >= 0 ? [0, 1, 2, 3] : [0, 3, 2, 1];
    const base = this.p.length / 3;
    for (const o of order) this.v(pts[o][0], pts[o][1], pts[o][2], n, col, k[o], e?.[o]);
    this.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  /** append any three geometry (consumed) with a flat colour */
  push(g: THREE.BufferGeometry, col: THREE.Color, k = 1) {
    const ni = g.index ? g.toNonIndexed() : g;
    if (!ni.getAttribute('normal')) ni.computeVertexNormals();
    const pa = ni.getAttribute('position').array as ArrayLike<number>, na = ni.getAttribute('normal').array as ArrayLike<number>;
    const base = this.p.length / 3, cnt = pa.length / 3;
    for (let j = 0; j < cnt; j++) { this.v(pa[j * 3], pa[j * 3 + 1], pa[j * 3 + 2], [na[j * 3], na[j * 3 + 1], na[j * 3 + 2]], col, k); this.i.push(base + j); }
    if (ni !== g) ni.dispose();
    g.dispose();
  }
  geometry(exName?: string) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (this.ex && exName) g.setAttribute(exName, new THREE.Float32BufferAttribute(this.e, this.ex));
    g.setIndex(this.p.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere();
    return g;
  }
}

const at = (r: number, y: number, th: number): V3 => [r * Math.cos(th), y, r * Math.sin(th)];
/** sweep a (radius, height) profile around the ring; per profile edge colour + ambient occlusion at both ends */
function ring(
  b: B, prof: [number, number][], N: number,
  col: (edge: number, seg: number, th: number) => THREE.Color | null,
  ao: (edge: number) => [number, number] = () => [1, 1],
  extra?: (edge: number, seg: number, th0: number, th1: number) => number[][] | undefined,
) {
  for (let e = 0; e < prof.length - 1; e++) {
    const [ra, ya] = prof[e], [rb, yb] = prof[e + 1];
    const dr = rb - ra, dy = yb - ya, l = Math.hypot(dr, dy);
    if (l < 1e-5) continue;
    const [ka, kb] = ao(e);
    for (let i = 0; i < N; i++) {
      const t0 = ((i - 0.5) / N) * TAU, t1 = ((i + 0.5) / N) * TAU, tm = (i / N) * TAU;
      const c = col(e, i, tm);
      if (!c) continue;
      const n: V3 = [(-dy / l) * Math.cos(tm), dr / l, (-dy / l) * Math.sin(tm)];
      b.quad(at(ra, ya, t0), at(ra, ya, t1), at(rb, yb, t1), at(rb, yb, t0), n, c, [ka, ka, kb, kb], extra?.(e, i, t0, t1));
    }
  }
}
function boxAt(b: B, w: number, h: number, d: number, pos: THREE.Vector3, q: THREE.Quaternion, col: THREE.Color, k = 1) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.applyQuaternion(q); g.translate(pos.x, pos.y, pos.z);
  b.push(g, col, k);
}
const UP = new THREE.Vector3(0, 1, 0);
function beam(b: B, p: THREE.Vector3, q: THREE.Vector3, w: number, col: THREE.Color, k = 1) {
  const d = new THREE.Vector3().subVectors(q, p);
  const len = d.length();
  const g = new THREE.BoxGeometry(w, len, w);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()));
  g.translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
  b.push(g, col, k);
}

/* ---------------------------------------------------------------- the bowl */
export interface TowerHead { pos: THREE.Vector3; dir: THREE.Vector3; lamps: THREE.Vector3[] }
export interface ScreenFix { pos: THREE.Vector3; normal: THREE.Vector3; w: number; h: number }
export interface VenueBuild {
  concrete: THREE.BufferGeometry;
  metal: THREE.BufferGeometry;
  emit: THREE.BufferGeometry;
  lampFaces: THREE.BufferGeometry;
  led: THREE.BufferGeometry;
  cards: THREE.BufferGeometry;
  boards: THREE.BufferGeometry;
  towers: TowerHead[];
  screens: ScreenFix[];
  /** tier geometry facts for the robot seat filter */
  robotRows: number;
  lowerRows: number;
  aisleHalf: number;
  segs: number;
  top: number;
  back: number;
}

export const TOWER_ANGLES = [35, 90, 145, 215, 270, 325].map((d) => (d * Math.PI) / 180);
const SCREEN_ANGLES = [22, 202].map((d) => (d * Math.PI) / 180);
const angDist = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** true for seats the robots should NOT take: aisles, seats behind the sight screens */
export function seatBlocked(x: number, z: number, lowerTier: boolean, aisleHalf: number) {
  const ang = Math.atan2(z, x);
  const f = (ang / TAU) * AISLES;
  if (Math.abs(f - Math.round(f)) * (TAU / AISLES) < aisleHalf * 1.25) return true;
  if (lowerTier && Math.abs(z) < 10.5) return true;
  return false;
}

export function buildVenue(spec: LayoutSpec, th: VenueTheme, look: CricketLook, opts: { low: boolean; robotRows: number }): VenueBuild {
  const { low } = opts;
  const s = spec.s;
  const A = FIELD_R; // inner radius of the stands (= field edge)
  const K = low ? 4 : 7; // segments per aisle bay
  const N = AISLES * K;
  const aisleHalf = Math.PI / N;
  const concrete = new B(), metal = new B(), emit = new B(), lampFaces = new B(), led = new B(1), cards = new B(4), boards = new B(3);
  const C = (h: string) => new THREE.Color(h);
  const stand = C(th.stand).lerp(C('#3a4250'), 0.35);
  const standDark = stand.clone().multiplyScalar(0.55);
  const aisleCol = stand.clone().lerp(C('#c8ccd4'), 0.35);
  const trim = C(th.trim);
  const steel = C('#59606c'), steelDark = C('#23272f'), glass = C('#121a26');
  const seatCols = th.seats.map((h) => C(h).lerp(C('#141822'), 0.35));
  const ledCols = th.led.map((h) => C(h));
  const [t0, t1] = spec.tiers;
  const R = (o: number) => A + o;
  const yW = t0.y0 - 0.3 * s; // wall top / front walkway
  const lowBack = t0.o0 + t0.rows * t0.depth, lowTop = t0.y0 + (t0.rows - 1) * t0.rise;
  const top = spec.top, back = spec.back;
  const isAisle = (seg: number) => seg % K === 0;
  const behindScreen = (thm: number) => Math.abs(Math.sin(thm)) * R(t0.o0) < 10.5 + 0.5;
  const seatCol = (seg: number, row: number) => {
    const sector = Math.floor(((seg + N / 24) / N) * 12) % 12;
    const c = seatCols[(sector + (row > 40 ? 1 : 0)) % seatCols.length];
    return c;
  };

  /* ---- field wall + front walkway + glass balustrade */
  ring(concrete, [[A, 0], [A, yW], [R(t0.o0) - 0.02, yW]], N, (e) => (e === 0 ? standDark : stand), (e) => (e === 0 ? [0.7, 1] : [1, 0.75]));
  ring(metal, [[A + 0.05, yW], [A + 0.05, yW + 1.05 * s * 0.75], [A + 0.12, yW + 1.05 * s * 0.75]], N, () => glass);
  // LED fascia on the field wall
  ring(led, [[A - 0.02, yW * 0.42], [A - 0.02, yW * 0.62]], N, (_e, i) => ledCols[Math.floor(i / (N / 48)) % ledCols.length].clone().multiplyScalar(0.55), undefined, (_e, i) => { const u = i / N; return [[u], [u + 1 / N], [u + 1 / N], [u]]; });

  /* ---- tiers: risers + treads with baked occlusion; aisles as lighter concrete stairs */
  const tierRows = (t: typeof t0, rowBase: number, y0prev: number) => {
    for (let r = 0; r < t.rows; r++) {
      const o = t.o0 + r * t.depth, y = t.y0 + r * t.rise, yp = r === 0 ? y0prev : y - t.rise;
      const gRow = rowBase + r;
      const prof: [number, number][] = [[R(o), yp], [R(o), y], [R(o + t.depth), y]];
      ring(concrete, prof, N, (e, i, thm) => {
        if (isAisle(i)) return e === 0 ? aisleCol.clone().multiplyScalar(0.8) : aisleCol;
        if (gRow < t0.rows && behindScreen(thm)) return e === 0 ? standDark : standDark.clone().multiplyScalar(0.7);
        return e === 0 ? standDark : seatCol(i, gRow);
      }, (e) => (e === 0 ? [0.62, 0.92] : [1, 0.58]));
      // seat backs (a low bench on every row; robots and crowd cards sit just behind it)
      if (!low && gRow < opts.robotRows + 1) {
        const ob = o + t.depth * 0.18, bh = Math.min(0.3 * s, t.rise * 0.9);
        ring(concrete, [[R(ob), y], [R(ob), y + bh], [R(ob + 0.1 * s), y + bh]], N, (e, i, thm) => {
          if (isAisle(i) || (gRow < t0.rows && behindScreen(thm))) return null;
          return e === 0 ? seatCol(i, gRow).clone().multiplyScalar(1.15) : trim;
        }, () => [0.85, 1]);
      }
    }
  };
  tierRows(t0, 0, yW);
  // lower tier back + hospitality facade (two glass levels under the upper tier)
  const soffitFront = t1.y0 - 1.5 * s;
  const slope = t1.rise / t1.depth;
  const ySoffitAt = (o: number) => soffitFront + (o - t1.o0) * slope;
  const facadeTop = ySoffitAt(lowBack);
  ring(concrete, [[R(lowBack), lowTop], [R(lowBack), facadeTop]], N, () => standDark, () => [0.5, 0.8]);
  // underside of the upper tier (soffit) from its front edge back to the facade, with strip lights
  ring(concrete, [[R(t1.o0), soffitFront], [R(lowBack), facadeTop]], N, () => standDark.clone().multiplyScalar(0.8));
  // hospitality windows: warm lit boxes, some dark
  {
    const levels = 2, gap = 0.18 * s;
    const h = (facadeTop - lowTop - 0.6 * s) / levels;
    for (let lv = 0; lv < levels; lv++) {
      const y0 = lowTop + 0.4 * s + lv * h + gap, y1 = y0 + h - gap * 2;
      for (let i = 0; i < N; i++) {
        const t0a = ((i - 0.42) / N) * TAU, t1a = ((i + 0.42) / N) * TAU, tm = (i / N) * TAU;
        const hsh = Math.sin(i * 12.9898 + lv * 78.233) * 43758.5453 % 1;
        const on = Math.abs(hsh);
        const warm = C(on > 0.85 ? '#7fb0ff' : '#ffcf9a').multiplyScalar((0.25 + on * 0.9) * (0.35 + look.night * 0.65));
        const rr = R(lowBack) - 0.05;
        emit.quad(at(rr, y0, t0a), at(rr, y0, t1a), at(rr, y1, t1a), at(rr, y1, t0a), [-Math.cos(tm), 0, -Math.sin(tm)], warm);
      }
    }
    // strip lights under the overhang
    for (let k = 0; k < 2; k++) {
      const o = t1.o0 + (lowBack - t1.o0) * (0.3 + k * 0.45), y = ySoffitAt(o) - 0.04;
      for (let i = 0; i < N; i += 2) {
        const t0a = ((i - 0.35) / N) * TAU, t1a = ((i + 0.35) / N) * TAU;
        emit.quad(at(R(o) - 0.12, y, t0a), at(R(o) - 0.12, y, t1a), at(R(o) + 0.12, y, t1a), at(R(o) + 0.12, y, t0a), [0, -1, 0], C('#eef4ff').multiplyScalar(1.6 + look.night * 1.2));
      }
    }
  }
  // upper tier front fascia + LED ribbon
  ring(concrete, [[R(t1.o0), soffitFront], [R(t1.o0), t1.y0 - t1.rise]], N, () => trim, () => [0.8, 1]);
  ring(led, [[R(t1.o0) - 0.03, soffitFront + 0.25 * s], [R(t1.o0) - 0.03, soffitFront + 0.85 * s]], N, (_e, i) => ledCols[(Math.floor(i / (N / 36)) + 1) % ledCols.length], undefined, (_e, i) => { const u = i / N; return [[u], [u + 1 / N], [u + 1 / N], [u]]; });
  tierRows(t1, t0.rows, t1.y0 - t1.rise);
  // rail on the upper tier front
  ring(metal, [[R(t1.o0) + 0.05, t1.y0 - t1.rise], [R(t1.o0) + 0.05, t1.y0 - t1.rise + 0.95 * s * 0.75], [R(t1.o0) + 0.12, t1.y0 - t1.rise + 0.95 * s * 0.75]], N, () => glass);

  /* ---- back wall, roof, outer facade */
  const roofBackY = top + 2.6 * s, roofFrontY = top + 6.2 * s;
  const roofFront = t1.o0 + 4.5 * s, roofBack = back + 1.2 * s;
  const inScreenGap = (thm: number) => SCREEN_ANGLES.some((a) => angDist(thm, a) < 0.2);
  ring(concrete, [[R(back), top], [R(back), roofBackY], [R(back) + 0.6, roofBackY]], N, (e) => (e === 0 ? standDark : stand), () => [0.7, 1]);
  // roof: top skin (metal), underside (dark panels), front fascia, gaps over the video screens
  const roofProf: [number, number][] = [[R(roofFront), roofFrontY + 0.5], [R(roofBack), roofBackY + 0.6], [R(roofBack), roofBackY - 0.4], [R(roofFront), roofFrontY - 0.7], [R(roofFront), roofFrontY + 0.5]];
  ring(metal, roofProf, N, (e, _i, thm) => (inScreenGap(thm) ? null : e === 0 ? steel : e === 2 ? steelDark.clone().multiplyScalar(0.7) : steelDark), (e) => (e === 2 ? [0.6, 0.9] : [1, 1]));
  ring(led, [[R(roofFront) - 0.02, roofFrontY - 0.62], [R(roofFront) - 0.02, roofFrontY - 0.1]], N, (_e, _i, thm) => (inScreenGap(thm) ? null : C('#ffffff').lerp(ledCols[1 % ledCols.length], 0.25)), undefined, (_e, i) => { const u = i / N; return [[u], [u + 1 / N], [u + 1 / N], [u]]; });
  // downlights in the roof underside
  for (let k = 0; k < 3; k++) {
    const f = 0.18 + k * 0.3;
    const rr = R(roofFront) + (R(roofBack) - R(roofFront)) * f, yy = roofFrontY - 0.7 + (roofBackY - 0.4 - roofFrontY + 0.7) * f - 0.05;
    for (let i = 0; i < N; i++) {
      const tm = (i / N) * TAU;
      if (inScreenGap(tm)) continue;
      const t0a = ((i - 0.18) / N) * TAU, t1a = ((i + 0.18) / N) * TAU;
      emit.quad(at(rr - 0.35, yy, t0a), at(rr - 0.35, yy, t1a), at(rr + 0.35, yy, t1a), at(rr + 0.35, yy, t0a), [0, -1, 0], C('#fff2dc').multiplyScalar(1.4 + 1.6 * look.night));
    }
  }
  // roof trusses: arched ribs on top (seen from the establishing crane)
  {
    const ribs = low ? AISLES : AISLES * 2;
    for (let i = 0; i < ribs; i++) {
      const tm = (i / ribs) * TAU;
      if (inScreenGap(tm)) continue;
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k <= 4; k++) {
        const f = k / 4;
        const rr = R(roofBack) + (R(roofFront) - R(roofBack)) * f;
        const yy = roofBackY + 0.6 + (roofFrontY + 0.5 - roofBackY - 0.6) * f + Math.sin(f * Math.PI) * 2.6 * s;
        pts.push(new THREE.Vector3(rr * Math.cos(tm), yy, rr * Math.sin(tm)));
      }
      for (let k = 0; k < 4; k++) beam(metal, pts[k], pts[k + 1], 0.35 * s, steel, 0.9);
      // ties down to the skin
      for (let k = 1; k < 4; k++) { const p = pts[k].clone(); p.y -= Math.sin((k / 4) * Math.PI) * 2.6 * s; beam(metal, p, pts[k], 0.14 * s, steel, 0.8); }
    }
  }
  // outer facade with vertical lit fins
  const outR = R(roofBack) + 0.4;
  ring(concrete, [[outR, roofBackY], [outR, 0]], N, () => standDark, () => [1, 0.6]);
  for (let i = 0; i < N; i += 2) {
    const tm = (i / N) * TAU;
    const t0a = ((i - 0.08) / N) * TAU, t1a = ((i + 0.08) / N) * TAU;
    const rr = outR + 0.06;
    emit.quad(at(rr, 0.6, t0a), at(rr, 0.6, t1a), at(rr, roofBackY - 0.6, t1a), at(rr, roofBackY - 0.6, t0a), [Math.cos(tm), 0, Math.sin(tm)], ledCols[0].clone().lerp(C('#ffffff'), 0.5).multiplyScalar(0.25 + 1.2 * look.night));
  }

  /* ---- floodlight towers: tapered lattice masts + tilted lamp heads */
  const towers: TowerHead[] = [];
  const rT = R(roofBack) + 9 * s * 0.75;
  const H = roofFrontY + 30;
  for (const ta of TOWER_ANGLES) {
    const base = new THREE.Vector3(rT * Math.cos(ta), 0, rT * Math.sin(ta));
    const radial = new THREE.Vector3(Math.cos(ta), 0, Math.sin(ta));
    const tang = new THREE.Vector3(-Math.sin(ta), 0, Math.cos(ta));
    const corner = (h: number, cx: number, cz: number) => {
      const half = 3.2 + (1.1 - 3.2) * (h / H);
      return base.clone().addScaledVector(radial, cx * half).addScaledVector(tang, cz * half).setY(h);
    };
    const cs: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    for (const [cx, cz] of cs) beam(metal, corner(0, cx, cz), corner(H, cx, cz), 0.42, steel);
    const levels = low ? 7 : 12;
    for (let l = 0; l < levels; l++) {
      const h0 = (l / levels) * H, h1 = ((l + 1) / levels) * H;
      for (let k = 0; k < 4; k++) {
        const [ax, az] = cs[k], [bx, bz] = cs[(k + 1) % 4];
        beam(metal, corner(h1, ax, az), corner(h1, bx, bz), 0.18, steel, 0.85);
        beam(metal, corner(h0, ax, az), corner(h1, bx, bz), 0.12, steel, 0.75);
        if (!low) beam(metal, corner(h0, bx, bz), corner(h1, ax, az), 0.12, steel, 0.75);
      }
    }
    // head frame aimed at the square
    const head = base.clone().setY(H + 4.5);
    const aim = new THREE.Vector3(-head.x * 0.08, 0, -head.z * 0.08).sub(head).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), aim);
    boxAt(metal, 15.5, 9.5, 0.5, head, q, steelDark);
    const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(q), ay = new THREE.Vector3(0, 1, 0).applyQuaternion(q), az = aim;
    // catwalk + frame rails
    boxAt(metal, 16.5, 0.25, 1.6, head.clone().addScaledVector(ay, -5.0).addScaledVector(az, 0.6), q, steel);
    boxAt(metal, 16.5, 0.18, 0.18, head.clone().addScaledVector(ay, -4.1).addScaledVector(az, 1.35), q, steel);
    beam(metal, corner(H, 0, 0), head.clone().addScaledVector(ay, -4.5), 0.8, steel);
    const lamps: THREE.Vector3[] = [];
    const cols = 8, rows = 4;
    for (let gx = 0; gx < cols; gx++) for (let gy = 0; gy < rows; gy++) {
      const lp = head.clone().addScaledVector(ax, (gx - (cols - 1) / 2) * 1.85).addScaledVector(ay, (gy - (rows - 1) / 2) * 2.1).addScaledVector(az, 0.65);
      boxAt(metal, 1.45, 1.45, 0.9, lp, q, steelDark, 1.2);
      const face = new THREE.CircleGeometry(0.58, low ? 8 : 12);
      face.applyQuaternion(q);
      const fp = lp.clone().addScaledVector(az, 0.47);
      face.translate(fp.x, fp.y, fp.z);
      lampFaces.push(face, C('#ffffff'));
      lamps.push(fp);
    }
    // aircraft warning beacon
    const bc = new THREE.SphereGeometry(0.35, 8, 6); bc.translate(head.x, head.y + 5.6, head.z);
    emit.push(bc, C('#ff3020').multiplyScalar(3));
    towers.push({ pos: head, dir: aim, lamps });
  }

  /* ---- giant video screens (fixtures) on frames in the roof gaps */
  const screens: ScreenFix[] = [];
  for (const sa of SCREEN_ANGLES) {
    const w = 26, h = 14.6;
    const rr = R(back) - 1.5;
    const pos = new THREE.Vector3(rr * Math.cos(sa), top + 3.4 * s + h / 2, rr * Math.sin(sa));
    const normal = new THREE.Vector3(-Math.cos(sa), -0.12, -Math.sin(sa)).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    boxAt(metal, w + 1.4, h + 1.4, 1.4, pos.clone().addScaledVector(normal, -0.75), q, steelDark);
    for (const sx of [-1, 1]) {
      const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
      const foot = pos.clone().addScaledVector(ax, sx * w * 0.32).addScaledVector(normal, -1.6);
      beam(metal, foot.clone().setY(top - 1), foot.clone().setY(pos.y), 1.1, steel);
    }
    screens.push({ pos: pos.clone().addScaledVector(normal, 0.02), normal, w, h });
  }

  /* ---- sight screens at both ends */
  for (const sx of [-1, 1]) {
    const x = sx * 44.7;
    const q = new THREE.Quaternion().setFromAxisAngle(UP, sx > 0 ? -Math.PI / 2 : Math.PI / 2);
    // matte panels (concrete material = no metal reflections), slight per panel tone, brushed frame
    for (let k = 0; k < 5; k++) for (let j = 0; j < 2; j++) {
      const tone = 0.85 + ((k * 7 + j * 3) % 5) * 0.06;
      boxAt(concrete, 3.0, 2.55, 0.3, new THREE.Vector3(x, 1.6 + j * 2.6, (k - 2) * 3.08), q, C('#1c2538'), tone);
    }
    boxAt(metal, 15.9, 0.3, 0.5, new THREE.Vector3(x, 5.75, 0), q, steel);
    boxAt(metal, 15.9, 0.3, 0.5, new THREE.Vector3(x, 0.25, 0), q, steel);
    for (const zz of [-7.85, 7.85]) boxAt(metal, 0.3, 5.8, 0.5, new THREE.Vector3(x, 2.9, zz), q, steel);
    for (let k = -2; k <= 1; k++) boxAt(metal, 0.08, 5.2, 0.36, new THREE.Vector3(x - sx * 0.02, 2.9, k * 3.08 + 1.54), q, C('#3a4458'));
    const strip = new THREE.BoxGeometry(15.4, 0.22, 0.42); strip.applyQuaternion(q); strip.translate(x, 5.45, 0);
    emit.push(strip, ledCols[0].clone().lerp(C('#ffffff'), 0.3).multiplyScalar(0.8 + 1.2 * look.night));
    for (let k = -3; k <= 3; k++) beam(metal, new THREE.Vector3(x + sx * 0.5, 0, k * 2.5), new THREE.Vector3(x + sx * 0.5, 5.7, k * 2.5), 0.22, steelDark);
    for (let k = -3; k <= 3; k += 2) beam(metal, new THREE.Vector3(x + sx * 2.2, 0, k * 2.5), new THREE.Vector3(x + sx * 0.5, 5.0, k * 2.5), 0.16, steelDark);
  }

  /* ---- dugouts on the +z side */
  for (const da of [78, 102].map((d) => (d * Math.PI) / 180)) {
    const c = new THREE.Vector3(45.2 * Math.cos(da), 0, 45.2 * Math.sin(da));
    const q = new THREE.Quaternion().setFromAxisAngle(UP, -da + Math.PI / 2);
    const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(q), az = new THREE.Vector3(0, 0, 1).applyQuaternion(q); // az points outwards
    boxAt(concrete, 6.4, 0.5, 2.6, c.clone().setY(0.25), q, standDark);
    boxAt(concrete, 6.4, 2.6, 0.25, c.clone().addScaledVector(az, 1.2).setY(1.3), q, steelDark);
    boxAt(concrete, 5.6, 0.45, 0.7, c.clone().addScaledVector(az, 0.7).setY(0.72), q, trim);
    for (const sx of [-1, 1]) boxAt(metal, 0.12, 2.5, 2.6, c.clone().addScaledVector(ax, sx * 3.15).setY(1.25), q, glass);
    const roof = new THREE.BoxGeometry(6.8, 0.14, 3.2);
    roof.rotateX(-0.12); roof.applyQuaternion(q);
    const rp = c.clone().addScaledVector(az, 0.1).setY(2.65);
    roof.translate(rp.x, rp.y, rp.z);
    metal.push(roof, glass);
    const strip = new THREE.BoxGeometry(5.8, 0.12, 0.05); strip.applyQuaternion(q);
    const sp = c.clone().addScaledVector(az, 1.05).setY(2.15);
    strip.translate(sp.x, sp.y, sp.z);
    emit.push(strip, ledCols[0].clone().multiplyScalar(2.2));
  }

  /* ---- LED perimeter boards: angled faces (uv + panel id), dark backs */
  {
    const P = low ? 30 : 36, sub = 6, h = 0.95, tilt = 0.22;
    for (let pi = 0; pi < P; pi++) {
      for (let k = 0; k < sub; k++) {
        const u0 = k / sub, u1 = (k + 1) / sub;
        const ta = ((pi + u0) / P) * TAU, tb = ((pi + u1) / P) * TAU, tm = (ta + tb) / 2;
        const rb = BOARD_R, rt = BOARD_R + h * Math.sin(tilt);
        const n: V3 = [-Math.cos(tm) * Math.cos(tilt), Math.sin(tilt), -Math.sin(tm) * Math.cos(tilt)];
        boards.quad(at(rb, 0.06, ta), at(rb, 0.06, tb), at(rt, 0.06 + h, tb), at(rt, 0.06 + h, ta), n, C('#ffffff'), [1, 1, 1, 1], [[u0, 0, pi], [u1, 0, pi], [u1, 1, pi], [u0, 1, pi]]);
      }
    }
    ring(metal, [[BOARD_R + h * Math.sin(tilt), 0.06 + h], [BOARD_R + 0.45, 0.06 + h], [BOARD_R + 0.45, 0], [BOARD_R - 0.02, 0], [BOARD_R - 0.02, 0.06]], N, (e) => (e === 0 ? steel : steelDark));
  }

  /* ---- crowd cards: one vertical strip per non robot row */
  {
    const NC = N;
    let gRow = 0;
    for (const t of spec.tiers) {
      for (let r = 0; r < t.rows; r++, gRow++) {
        if (gRow < opts.robotRows) continue;
        const o = t.o0 + r * t.depth + t.depth * 0.5, y = t.y0 + r * t.rise;
        const rr = R(o);
        const shade = gRow < t0.rows && o > t1.o0 ? 0.7 + 0.25 * look.night : gRow >= t0.rows && o > roofFront ? 0.9 + 0.3 * look.night : 1;
        const hgt = 1.75 * s;
        for (let i = 0; i < NC; i++) {
          if (isAisle(i)) continue;
          const tm = (i / NC) * TAU;
          if (gRow < t0.rows && behindScreen(tm)) continue;
          const ta = ((i - 0.5) / NC) * TAU, tb = ((i + 0.5) / NC) * TAU;
          const la = ta * rr, lb = tb * rr;
          cards.quad(at(rr, y - 0.05, ta), at(rr, y - 0.05, tb), at(rr, y + hgt, tb), at(rr, y + hgt, ta), [-Math.cos(tm), 0, -Math.sin(tm)], C('#ffffff'), [1, 1, 1, 1],
            [[la, -0.05, gRow, shade], [lb, -0.05, gRow, shade], [lb, hgt, gRow, shade], [la, hgt, gRow, shade]]);
        }
      }
    }
  }

  return {
    concrete: concrete.geometry(), metal: metal.geometry(), emit: emit.geometry(), lampFaces: lampFaces.geometry(), led: led.geometry('aU'),
    cards: cards.geometry('aCard'), boards: boards.geometry('aB'), towers, screens,
    robotRows: opts.robotRows, lowerRows: t0.rows, aisleHalf, segs: N, top: roofFrontY, back: R(roofBack),
  };
}

/* ---------------------------------------------------------------- crowd card material */
export interface CardOpts { s: number; density: number; props: number; bodies: string[]; visors: string[]; teams: string[]; aisleHalf: number; a2c: boolean }
export function cardMaterial(o: CardOpts) {
  const bodies = Array.from({ length: 6 }, (_, i) => new THREE.Color(o.bodies[i % o.bodies.length]).lerp(new THREE.Color('#808890'), 0.18));
  const visors = Array.from({ length: 3 }, (_, i) => new THREE.Color(o.visors[i % o.visors.length]));
  const teams = [new THREE.Color(o.teams[0] ?? '#2478FF'), new THREE.Color(o.teams[1] ?? '#FF632D')];
  const m = new THREE.ShaderMaterial({
    fog: true, alphaToCoverage: o.a2c, transparent: false,
    defines: o.a2c ? { A2C: 1 } : {},
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 }, uTension: { value: 0 },
      uCheer: { value: new THREE.Vector4(-99, 0, -1, 0) }, uGasp: { value: new THREE.Vector4(-99, 0, -1, 0) }, uClap: { value: new THREE.Vector4(-99, 0, 2, -1) },
      uVic: { value: new THREE.Vector4(-99, 0, -1, 6) }, uWave: { value: new THREE.Vector4(-99, 0, 1.2, 0) },
      uS: { value: o.s }, uSp: { value: 0.72 * o.s }, uDensity: { value: o.density }, uProps: { value: o.props },
      uAisles: { value: AISLES }, uAisleHalf: { value: o.aisleHalf },
      uLight: { value: new THREE.Color('#ffffff') }, uAmb: { value: 0.25 }, uKey: { value: 0.9 }, uGlowI: { value: 2.2 }, uRim: { value: new THREE.Color('#cfe0ff') },
    }]),
    vertexShader: /* glsl */`
      attribute vec4 aCard;
      varying vec2 vC; varying float vRow; varying float vShade; varying vec3 vW;
      #include <common>
      #include <fog_pars_vertex>
      void main() {
        vC = aCard.xy; vRow = aCard.z; vShade = aCard.w;
        vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uTension, uS, uSp, uDensity, uProps, uAisles, uAisleHalf, uAmb, uKey, uGlowI;
      uniform vec4 uCheer, uGasp, uClap, uVic, uWave;
      uniform vec3 uLight, uRim;
      uniform vec3 uBodies[6]; uniform vec3 uVisors[3]; uniform vec3 uTeams[2];
      varying vec2 vC; varying float vRow; varying float vShade; varying vec3 vW;
      #include <common>
      #include <fog_pars_fragment>
      float h2(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
      float envl(float t, float a, float h, float r) { if (t <= 0.0) return 0.0; float k = t < a ? t / a : (t < a + h ? 1.0 : max(0.0, 1.0 - (t - a - h) / r)); return k * k * (3.0 - 2.0 * k); }
      float sideK(float side, float team) { return side < 0.0 ? 1.0 : (team < 0.0 ? 0.6 : (abs(team - side) < 0.5 ? 1.0 : 0.0)); }
      float sdBox(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
      float sdSeg(vec2 p, vec2 a, vec2 b, float r) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h) - r; }
      void main() {
        float ang = atan(vW.z, vW.x);
        float cell = floor(vC.x / uSp);
        float h1 = h2(vec2(cell, vRow)), hb = h2(vec2(cell * 1.37 + 5.1, vRow * 3.1 + 1.7)), hc = h2(vec2(cell * 0.73 + 11.3, vRow * 1.9 + 7.7));
        if (h1 > uDensity) discard;
        float ph = h1 / uDensity;
        // supporters: team 0 on the -x end, mixed and neutral fans everywhere
        float end = floor(fract(ang / 6.2831853 + 1.75) * 2.0);
        float team = hb < 0.16 ? -1.0 : (hb < 0.3 ? floor(hc * 2.0) : end);
        float dly = hb * 0.45 + mod(vRow, 3.0) * 0.04, en = 0.55 + hc * 0.6;
        float T = uTime;
        float cheer = uCheer.y * envl(T - uCheer.x - dly, 0.16, 0.6 + ph * 0.8 + uCheer.w, 1.4) * sideK(uCheer.z, team) * en;
        float gasp = uGasp.y * envl(T - uGasp.x - dly * 0.5, 0.08, 0.35 + ph * 0.3, 1.0) * en;
        float clap = uClap.y * envl(T - uClap.x - dly, 0.3, uClap.z, 1.3) * sideK(uClap.w, team);
        float vAll = uVic.y * envl(T - uVic.x - dly * 1.6, 0.5, uVic.w + ph * 1.5, 2.6);
        float vic = vAll * sideK(uVic.z, team), sad = vAll - vic;
        float wAmp = uWave.y * envl(T - uWave.x, 0.6, 9.0, 1.2);
        float wPos = mod((T - uWave.x) * uWave.z, 6.2831853) - 3.1415927;
        float wave = wAmp * smoothstep(0.5, 0.05, abs(atan(sin(ang - wPos), cos(ang - wPos))));
        float ten = clamp(uTension * (0.55 + 0.45 * en), 0.0, 1.0);
        float hype = clamp(cheer * 1.3 + vic * 1.2 + wave, 0.0, 1.0);
        float stand = clamp(max(max(cheer * 1.5, vic * 1.8), max(wave * 1.2, gasp * 0.6)), 0.0, 1.0);
        float jump = abs(sin(T * (5.2 + 2.0 * en) + ph * 20.0)) * 0.11 * clamp(cheer * 1.2 + vic * 0.9 + wave * 0.5, 0.0, 1.0);
        float x = (fract(vC.x / uSp) - 0.5) * uSp / uS + (hc - 0.5) * 0.08;
        float y = vC.y / uS + 0.2 * (1.0 - stand) - jump - sad * 0.06;
        x -= (y - 0.44) * (sin(T * (0.5 + 0.3 * en) + ph * 12.0) * 0.04 + hype * 0.09 * sin(T * 5.0 + ph * 9.0) + ten * 0.0);
        x *= mix(0.9, 1.12, hc);
        // arms: down, clapping in front, or up and pumping
        float pump = sin(T * (6.5 + en * 2.0) + ph * 8.0);
        float up = clamp(cheer * 1.3 + vic + wave, 0.0, 1.0) * step(0.2, hc);
        float cw = clamp(clap + vic * step(hc, 0.2) + sad * 0.4, 0.0, 1.0) * (1.0 - up);
        float co = 0.5 + 0.5 * sin(T * (20.0 + 7.0 * en) + ph * 10.0);
        vec2 shL = vec2(-0.255, 0.82), shR = vec2(0.255, 0.82);
        vec2 hL = vec2(-0.27, 0.42 + ten * 0.18), hR = vec2(0.27, 0.42 + ten * 0.18);
        hL = mix(hL, vec2(-0.03 - 0.06 * co, 0.74), cw); hR = mix(hR, vec2(0.03 + 0.06 * co, 0.74), cw);
        hL = mix(hL, vec2(-0.36 - 0.05 * pump, 1.42 + 0.07 * pump), up); hR = mix(hR, vec2(0.36 + 0.05 * pump, 1.42 - 0.07 * pump), up);
        float gw = clamp(gasp * 1.4, 0.0, 1.0);
        hL = mix(hL, vec2(-0.14, 1.12), gw); hR = mix(hR, vec2(0.14, 1.12), gw);
        float head = floor(hc * 2.999);
        float dh = head < 1.0 ? length(vec2(x * 0.95, (y - 1.0) * 1.12)) - 0.152 : head < 2.0 ? sdBox(vec2(x, y - 1.01), vec2(0.135, 0.105)) - 0.012 : sdBox(vec2(x, y - 1.03), vec2(0.105, 0.125)) - 0.01;
        float dt = sdBox(vec2(x, y - 0.63), vec2(0.165 + (y - 0.63) * 0.12, 0.17)) - 0.035;
        dt = min(dt, sdBox(vec2(x, y - 0.83), vec2(0.26, 0.04)) - 0.025);
        dt = min(dt, sdBox(vec2(x, y - 0.91), vec2(0.04, 0.05)));
        float da = min(sdSeg(vec2(x, y), shL, hL, 0.046), sdSeg(vec2(x, y), shR, hR, 0.046));
        // antenna on some
        float dn = hb > 0.65 ? sdSeg(vec2(x, y), vec2(0.07, 1.12), vec2(0.07, 1.27), 0.012) : 1.0;
        // props: light sticks (and big flags for a few)
        float hp = h2(vec2(cell * 2.3 + 1.0, vRow * 0.7 + 9.0));
        float stick = 1.0, flag = 1.0;
        vec2 sd = normalize(hR - shR + vec2(0.0001));
        if (hp < uProps * 0.75) stick = sdSeg(vec2(x, y), hR, hR + sd * 0.3, 0.024);
        else if (hp < uProps) {
          vec2 tip = hR + vec2(0.0, 0.62);
          float pole = sdSeg(vec2(x, y), hR, tip, 0.012);
          vec2 fq = vec2(x, y) - (tip + vec2(0.3, -0.13));
          fq.y += sin(fq.x * 9.0 - T * (6.0 + 6.0 * hype)) * 0.04 * (fq.x + 0.3);
          flag = min(pole, sdBox(fq, vec2(0.28, 0.12)));
        }
        float d = min(min(min(dh, dt), min(da, dn)), min(stick, flag));
        float aa = max(fwidth(d), 1e-4) * 0.9;
        float alpha = smoothstep(aa, -aa, d);
        #ifdef A2C
          if (alpha < 0.02) discard;
        #else
          if (alpha < 0.5) discard;
        #endif
        int bi = int(floor(h1 / uDensity * 5.999));
        vec3 body = uBodies[0];
        for (int i = 1; i < 6; i++) if (i == bi) body = uBodies[i];
        vec3 tcol = team < 0.5 ? uTeams[0] : uTeams[1];
        if (team >= 0.0 && hb > 0.62) body = mix(body, tcol, 0.55);
        vec3 col = body * (da < min(dt, dh) ? 0.78 : (dh < dt ? 1.12 : 1.0));
        float lit = uAmb + uKey * (0.45 + 0.55 * clamp((y - 0.25) / 1.0, 0.0, 1.0)) * vShade;
        col *= lit * uLight;
        // rim light on the silhouette top edges
        float rim = smoothstep(-3.0 * aa - 0.02, 0.0, d) * (0.4 + 0.6 * clamp((y - 0.5), 0.0, 1.0));
        col += uRim * rim * 0.22 * vShade;
        float focus = clamp(ten * 1.4 + cheer + gasp + clap + vAll + wave, 0.0, 1.0);
        // visor glow
        if (dh < 0.0 && dn > 0.0) {
          int vi = int(floor(hc * 2.999));
          vec3 vc = vi == 0 ? uVisors[0] : (vi == 1 ? uVisors[1] : uVisors[2]);
          float vb = (1.0 - smoothstep(0.022, 0.034, abs(y - 1.02))) * step(abs(x), 0.115);
          col = mix(col, vc * uGlowI * (0.7 + 0.5 * focus), vb);
        }
        if (dn <= 0.0 && y > 1.24) col = uVisors[0] * uGlowI;
        if (stick < min(min(dh, dt), da) && stick < 0.0) col = tcol * uGlowI * (0.55 + 1.1 * clamp(hype + clap * 0.4 + ten * 0.3, 0.0, 1.0));
        if (flag < min(min(dh, dt), da) && flag < 0.0) col = mix(tcol, vec3(1.0), step(0.5, fract((x + 0.6) * 3.0)) * 0.25) * lit * 1.3;
        gl_FragColor = vec4(col, alpha);
        #include <fog_fragment>
      }`,
  });
  m.uniforms.uBodies = { value: bodies };
  m.uniforms.uVisors = { value: visors };
  m.uniforms.uTeams = { value: teams };
  return m;
}

/* ---------------------------------------------------------------- the ground (outfield + square + pitch + creases + 30 yard dots) */
export function groundMaterial(look: CricketLook) {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0, envMapIntensity: 0.6 });
  const u = {
    uGDark: { value: new THREE.Color(look.grass[0]) }, uGLight: { value: new THREE.Color(look.grass[1]) },
    uSoil: { value: new THREE.Color(look.soil) }, uWet: { value: look.wet }, uRope: { value: ROPE_R }, uPool: { value: look.night >= 0.9 ? 1 : look.night * 0.4 },
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWPos;
        uniform vec3 uGDark, uGLight, uSoil; uniform float uWet, uRope, uPool;
        float gh(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float gn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(gh(i), gh(i + vec2(1.0, 0.0)), f.x), mix(gh(i + vec2(0.0, 1.0)), gh(i + vec2(1.0, 1.0)), f.x), f.y); }
        float gfbm(vec2 p) { return gn(p) * 0.55 + gn(p * 2.03 + 7.1) * 0.3 + gn(p * 4.1 + 3.3) * 0.15; }
        float lineAA(float d, float w) { float fw = max(fwidth(d), 1e-4); return 1.0 - smoothstep(w * 0.5 - fw, w * 0.5 + fw, abs(d)); }
        float gRough;
      `)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec2 p = vWPos.xz;
        float r = length(p);
        vec3 V = normalize(cameraPosition - vWPos);
        vec2 vd = normalize(V.xz + vec2(1e-4));
        float fw = clamp(fwidth(p.x) * 4.0, 0.0, 1.0);
        // mowing: bands parallel to the pitch, alternate mower direction -> view dependent sheen
        float bw = 3.05;
        float bf = p.y / bw + 0.5;
        float sgn = mod(floor(bf), 2.0) < 0.5 ? 1.0 : -1.0;
        float soft = smoothstep(0.0, 0.08, 0.5 - abs(fract(bf) - 0.5));
        float stripe = sgn * (0.35 + 0.65 * vd.x * (1.0 - V.y * 0.5)) * mix(0.6, 1.0, soft);
        // concentric passes around the edge
        float ringK = smoothstep(33.0, 34.0, r);
        float ri = floor((r - 34.0) / 2.4);
        float rs = mod(ri, 2.0) < 0.5 ? 1.0 : -1.0;
        vec2 tang = vec2(-p.y, p.x) / max(r, 1.0);
        stripe = mix(stripe, rs * (0.35 + 0.65 * dot(vd, tang) * (1.0 - V.y * 0.5)), ringK);
        // cross cut, very faint (checker)
        stripe += 0.18 * (mod(floor(p.x / 6.1 + 0.5), 2.0) < 0.5 ? 1.0 : -1.0) * (1.0 - ringK);
        vec3 g = mix(uGDark, uGLight, clamp(0.5 + stripe * 0.32, 0.0, 1.0));
        float n1 = gfbm(p * 0.07), n2 = gn(p * 0.9), grain = gh(floor(p * 34.0));
        g *= 0.84 + 0.3 * n1;
        g *= 0.94 + 0.12 * n2;
        g *= mix(0.9 + 0.2 * grain, 1.0, fw);
        // the square: closely mown, a touch paler; bowlers' run ups worn
        float sq = 1.0 - smoothstep(0.0, 1.2, max(abs(p.x) - 13.5, abs(p.y) - 8.5));
        g = mix(g, g * vec3(1.06, 1.08, 0.92), sq * 0.6);
        float run = (1.0 - smoothstep(0.6, 1.4, abs(p.y))) * smoothstep(23.0, 12.0, abs(p.x)) * step(11.3, abs(p.x));
        g = mix(g, uSoil * 0.55 + g * 0.4, run * smoothstep(0.35, 0.75, gfbm(p * 2.5)) * 0.8);
        // beyond the rope
        g *= mix(1.0, 0.86, smoothstep(uRope + 0.3, uRope + 1.5, r));
        float rough = 0.94 - uWet * 0.42 + (n2 - 0.5) * 0.08;
        // ---- the 22 yard strip
        float inP = 1.0 - smoothstep(-0.03, 0.03, max(abs(p.x) - 11.45, abs(p.y) - 1.525));
        if (inP > 0.0) {
          vec3 soil = uSoil * (0.82 + 0.26 * gfbm(p * vec2(2.6, 5.0)));
          soil = mix(soil, uGDark * 1.3, smoothstep(0.55, 0.85, gfbm(p * 1.7 + 3.0)) * 0.45);
          float ck = gn(p * 7.0 + gn(p * 3.0) * 1.5);
          soil *= 1.0 - (1.0 - smoothstep(0.0, 0.025, abs(ck - 0.5))) * 0.35 * (1.0 - fw);
          // footmarks + bowlers' landing holes
          float fm = step(7.0, abs(p.x)) * step(abs(p.x), 9.7) * step(0.15, abs(p.y)) * step(abs(p.y), 1.15) * smoothstep(0.5, 0.7, gfbm(p * 6.0));
          float bh = step(9.7, abs(p.x)) * step(abs(p.y), 0.75) * smoothstep(0.45, 0.65, gfbm(p * 5.0 + 9.0));
          soil *= 1.0 - 0.28 * max(fm, bh);
          float sheen = 1.0 - smoothstep(0.2, 1.4, abs(p.y));
          g = mix(g, soil, inP);
          rough = mix(rough, mix(0.72, 0.42, sheen) + max(fm, bh) * 0.25, inP);
        }
        // ---- floodlight pools: bright square, falloff to the boundary, lobes towards each tower
        if (uPool > 0.0) {
          float lob = 0.0;
          for (int k = 0; k < 6; k++) {
            float a = float[6](${TOWER_ANGLES.map((a) => a.toFixed(4)).join(', ')})[k];
            vec2 dd = vec2(cos(a), sin(a));
            float al = dot(p, dd);
            float pe = length(p - dd * al);
            lob += (1.0 - smoothstep(0.0, 13.0, pe)) * smoothstep(4.0, 42.0, al) * 0.16;
          }
          float pool = 1.08 - 0.62 * smoothstep(6.0, 46.0, r) + lob * 1.4;
          g *= mix(1.0, pool, uPool);
        }
        // ---- creases
        float L = 0.0;
        for (int k = 0; k < 2; k++) {
          float sx = k == 0 ? 1.0 : -1.0;
          L = max(L, lineAA(p.x - sx * ${STUMP_X.toFixed(2)}, 0.05) * step(abs(p.y), 1.32));
          L = max(L, lineAA(p.x - sx * ${(STUMP_X - 1.22).toFixed(2)}, 0.05) * step(abs(p.y), 1.83));
          float bx = sx * p.x;
          L = max(L, lineAA(abs(p.y) - 1.32, 0.05) * step(${(STUMP_X - 1.22).toFixed(2)}, bx) * step(bx, ${(STUMP_X + 1.22).toFixed(2)}));
          L = max(L, lineAA(abs(p.y) - 0.89, 0.04) * step(${(STUMP_X - 1.22).toFixed(2)}, bx) * step(bx, ${(STUMP_X - 0.92).toFixed(2)}));
        }
        // ---- 30 yard markers: discs on a capsule around both sets of stumps
        float cx = clamp(p.x, -${STUMP_X.toFixed(2)}, ${STUMP_X.toFixed(2)});
        float capR = 17.5;
        float dc = length(p - vec2(cx, 0.0)) - capR;
        float tpos = abs(p.x) <= ${STUMP_X.toFixed(2)} ? p.x : sign(p.x) * (${STUMP_X.toFixed(2)} + capR * abs(atan(p.y, abs(p.x) - ${STUMP_X.toFixed(2)}) - sign(p.y) * 1.5707963));
        float fd = (fract(tpos / 2.6 + 0.5) - 0.5) * 2.6;
        float dd = length(vec2(dc, fd)) - 0.14;
        float D = 1.0 - smoothstep(-max(fwidth(dd), 1e-4), max(fwidth(dd), 1e-4), dd);
        L = max(L, D);
        g = mix(g, vec3(0.86), L);
        rough = mix(rough, 0.6, L);
        diffuseColor.rgb = g;
        gRough = rough;
      }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;');
  };
  m.customProgramCacheKey = () => 'sax-cricket-ground-v2';
  return m;
}

/* ---------------------------------------------------------------- sky dome: gradient, haze, stars, clouds, sun, distant skyline */
export function skyMaterial(look: CricketLook) {
  const sun = look.sun;
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(look.sky.top) }, uMid: { value: new THREE.Color(look.sky.mid) }, uHor: { value: new THREE.Color(look.sky.hor) },
      uGlow: { value: new THREE.Color(look.sky.glow) }, uCity: { value: new THREE.Color(look.sky.city) }, uCloudCol: { value: new THREE.Color(look.sky.cloudCol) },
      uStars: { value: look.sky.stars }, uClouds: { value: look.sky.clouds }, uNight: { value: look.night }, uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(...(sun?.dir ?? [0, 1, 0])).normalize() }, uSun: { value: new THREE.Color(sun?.color ?? '#000000') }, uSunSize: { value: sun?.size ?? 0 },
    },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w; }',
    fragmentShader: /* glsl */`
      uniform vec3 uTop, uMid, uHor, uGlow, uCity, uCloudCol, uSun, uSunDir; uniform float uStars, uClouds, uNight, uTime, uSunSize;
      varying vec3 vDir;
      float hh(vec2 p) { p = fract(p * vec2(234.34, 435.345)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
      float nn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hh(i), hh(i + vec2(1, 0)), f.x), mix(hh(i + vec2(0, 1)), hh(i + vec2(1, 1)), f.x), f.y); }
      float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += nn(p) * a; p = p * 2.07 + 3.1; a *= 0.5; } return s; }
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 c = mix(uHor, uMid, smoothstep(-0.02, 0.22, h));
        c = mix(c, uTop, smoothstep(0.18, 0.85, h));
        // light pollution / floodlit haze hugging the horizon
        c += uGlow * exp(-max(h, 0.0) * 9.0) * (0.12 + 0.18 * uNight);
        float sd = max(dot(d, uSunDir), 0.0);
        c += uSun * (pow(sd, 6.0) * 0.35 + pow(sd, 60.0) * 0.6) * step(0.001, uSunSize);
        c += uSun * smoothstep(0.9993, 0.9996, sd) * 8.0 * uSunSize;
        // clouds: flattened fbm on the dome
        if (uClouds > 0.0 && h > 0.0) {
          vec2 cp = d.xz / (h + 0.18) * 1.6 + vec2(uTime * 0.004, 0.0);
          float cl = smoothstep(0.42, 0.85, fbm(cp));
          float lit = 0.6 + 0.4 * fbm(cp * 1.7 + 4.0) + pow(sd, 4.0) * 0.8;
          c = mix(c, uCloudCol * lit, cl * uClouds * smoothstep(0.0, 0.12, h) * 0.85);
        }
        // stars
        if (uStars > 0.0 && h > 0.06) {
          vec3 q = floor(d * 720.0);
          float s = fract(sin(dot(q, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          float tw = 0.6 + 0.4 * sin(uTime * 2.0 + s * 60.0);
          c += vec3(step(1.0 - 0.004 * uStars, s) * tw * smoothstep(0.06, 0.35, h)) * 1.1;
        }
        // distant city skyline with lit windows (seen from the high crane shots)
        float ang = atan(d.z, d.x);
        float bx = floor(ang * 70.0);
        float bh = 0.008 + 0.045 * hh(vec2(bx, 3.0)) * (0.25 + 0.75 * hh(vec2(bx * 0.37, 9.0)));
        if (h < bh && h > -0.2) {
          vec3 sil = mix(uHor * 0.25, uTop, 0.5) * (0.6 + 0.4 * (1.0 - uNight));
          vec2 wc = floor(vec2(ang * 1400.0, h * 900.0));
          float lit = step(0.72, hh(wc)) * step(mod(wc.y, 2.0), 0.5) * step(mod(wc.x, 3.0), 1.5) * uNight;
          c = sil + uCity * lit * 0.9;
        }
        if (h < -0.01) c = mix(c, uHor * 0.18, smoothstep(-0.01, -0.06, h));
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

/* ---------------------------------------------------------------- LED boards: canvas atlas of original messages */
export const BOARD_ROWS = 8;
/** rows: 0..4 rotating messages, 5 SIX, 6 FOUR, 7 WICKET */
export function boardAtlas(names: string[], colors: [string, string]) {
  // rows are 128 px tall with the text band in the middle 84 px (padding keeps mipmaps from mixing rows);
  // each row holds TWO identical centred copies, one board panel shows exactly one copy
  const W = 1024, Hh = 128, band = 84;
  const c = document.createElement('canvas'); c.width = W; c.height = Hh * BOARD_ROWS;
  const g = c.getContext('2d')!;
  const row = (i: number, bg: [string, string], fg: string, text: string, deco = '') => {
    const y = i * Hh;
    g.fillStyle = bg[1]; g.fillRect(0, y, W, Hh);
    const gr = g.createLinearGradient(0, y + (Hh - band) / 2, 0, y + (Hh + band) / 2); gr.addColorStop(0, bg[0]); gr.addColorStop(1, bg[1]);
    g.fillStyle = gr; g.fillRect(0, y + (Hh - band) / 2, W, band);
    g.font = `900 ${Math.round(band * 0.6)}px "Arial Black", Arial, sans-serif`;
    g.textBaseline = 'middle'; g.textAlign = 'center';
    const label = deco ? `${deco}  ${text}  ${deco}` : text;
    const tw = g.measureText(label).width;
    const sc = Math.min(1, 440 / tw);
    for (const cx of [256, 768]) {
      g.save(); g.translate(cx, y + Hh / 2 + 2); g.scale(sc, 1);
      g.fillStyle = fg; g.fillText(label, 0, 0);
      g.restore();
    }
  };
  const clean = (n: string) => n.replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 18) || 'PLAYER';
  row(0, ['#14204a', '#070b18'], '#ffffff', 'PROXPLAY');
  row(1, ['#e2b866', '#a77b2c'], '#0b0d12', 'AGENTS PLAY  HUMANS WATCH');
  row(2, [colors[0], '#0a0f1a'], '#ffffff', clean(names[0] ?? 'PLAYER ONE'));
  row(3, ['#f2f4f8', '#c8ced8'], '#0b0d12', 'LIVE CRICKET', '✦');
  row(4, [colors[1], '#0a0f1a'], '#ffffff', clean(names[1] ?? 'PLAYER TWO'));
  row(5, ['#ffd27a', '#d9ad59'], '#120c02', 'SIX', '★');
  row(6, ['#3a8bff', '#1a4ac8'], '#ffffff', 'FOUR', '▶');
  row(7, ['#ff4d5a', '#a8122a'], '#ffffff', 'WICKET', '✕');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.ClampToEdgeWrapping; t.anisotropy = 8;
  t.generateMipmaps = true;
  return t;
}
export function boardMaterial(atlas: THREE.Texture) {
  const m = new THREE.ShaderMaterial({
    fog: true, toneMapped: false,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uMap: { value: null }, uTime: { value: 0 }, uFlash: { value: 0 }, uFlashRow: { value: 5 }, uI: { value: 1.5 }, uHype: { value: 0 } }]),
    vertexShader: /* glsl */`
      attribute vec3 aB; varying vec3 vB;
      #include <common>
      #include <fog_pars_vertex>
      void main() { vB = aB; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMap; uniform float uTime, uFlash, uFlashRow, uI, uHype; varying vec3 vB;
      #include <common>
      #include <fog_pars_fragment>
      vec3 rowAt(float r, vec2 uv) { return texture2D(uMap, vec2(clamp(uv.x, 0.002, 0.998), (${(BOARD_ROWS - 1).toFixed(1)} - r + 0.5 + (clamp(uv.y, 0.0, 1.0) - 0.5) * 0.62) / ${BOARD_ROWS.toFixed(1)})).rgb; }
      void main() {
        float panel = vB.z;
        // each panel cycles messages with a vertical wipe, offset per panel so the ring ripples
        float cyc = uTime / 7.0 + panel * 0.37;
        float k = floor(cyc), f = fract(cyc);
        float r0 = mod(k + panel, 5.0), r1 = mod(k + 1.0 + panel, 5.0);
        vec2 uv = vec2(vB.x * 0.5, vB.y);
        float wipe = smoothstep(0.9, 1.0, f);
        vec3 c = mix(rowAt(r0, uv), rowAt(r1, uv), step(1.0 - wipe, vB.y) * step(0.001, wipe));
        // big moment: every board switches to the stinger with a strobe chase
        vec3 fl = rowAt(uFlashRow, vec2(vB.x * 0.5, vB.y));
        float strobe = 0.75 + 0.25 * step(0.5, fract(uTime * 5.0 + panel * 0.25));
        c = mix(c, fl * strobe * 1.25, uFlash);
        // LED pixel grid + slight scan
        vec2 px = fract(vec2(vB.x * 220.0, vB.y * 18.0));
        c *= 0.78 + 0.22 * smoothstep(0.5, 0.1, length(px - 0.5));
        c *= 1.0 + uHype * 0.25;
        c *= smoothstep(0.0, 0.012, vB.x) * smoothstep(1.0, 0.988, vB.x) * 0.85 + 0.15;
        gl_FragColor = vec4(c * uI, 1.0);
        #include <fog_fragment>
      }`,
  });
  m.uniforms.uMap.value = atlas;
  return m;
}
