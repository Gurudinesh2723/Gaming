/**
 * Tank Riot venue: a circular military stadium bowl built procedurally (no assets), local coords centred on the
 * bowl (the stage offsets it so the battlefield sits near the back stand):
 *  - blast wall with LED fascia and hazard band, two tiers with aisles, command boxes under an overhanging upper
 *    tier, cantilever roof with lit underside and trusses, lit facade fins;
 *  - lattice floodlight towers with lamp banks (glows / beams / flares are added by the React layer);
 *  - two giant video screens (fixtures only) and crowd cards for every row the instanced robots do not take;
 *  - arena floor shader (packed earth, tread marks, painted range grid) and a sky dome with layered terrain.
 * About ten draw calls for the whole venue.
 */
import * as THREE from 'three';
import type { LayoutSpec } from '../common/stadium/layout';
import type { VenueTheme } from '../common/stadium/venues';
import { GeoBuilder, TAU, beamAt, boxAt, latticeMast, polar, sweepRing } from '../common/stadium/build';
import { bowlCardRows } from '../common/stadium/cards';
import type { TrLook } from './look';

/** inner radius of the stands, bowl centre offset (world z) and crowd scale */
export const BOWL_R = 86;
export const BOWL_Z = 30;
export const CROWD_S = 2.2;
export const AISLES = 32;

const deg = (d: number) => (d * Math.PI) / 180;
export const TOWER_ANGLES = [-152, -108, -72, -28, 52, 128].map(deg);
const SCREEN_ANGLES = [-128, -52].map(deg);
const angDist = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

export interface TowerHead { pos: THREE.Vector3; dir: THREE.Vector3; lamps: THREE.Vector3[] }
export interface ScreenFix { pos: THREE.Vector3; normal: THREE.Vector3; w: number; h: number }
export interface ArenaBuild {
  concrete: THREE.BufferGeometry; metal: THREE.BufferGeometry; emit: THREE.BufferGeometry; lampFaces: THREE.BufferGeometry;
  led: THREE.BufferGeometry; cards: THREE.BufferGeometry;
  towers: TowerHead[]; screens: ScreenFix[];
  aisleHalf: number; segs: number; top: number; back: number;
}

/** robots should not sit in the aisles */
export function seatInAisle(x: number, z: number, aisleHalf: number) {
  const f = (Math.atan2(z, x) / TAU) * AISLES;
  return Math.abs(f - Math.round(f)) * (TAU / AISLES) < aisleHalf * 1.25;
}

export function buildArena(spec: LayoutSpec, th: VenueTheme, look: TrLook, opts: { low: boolean; robotRows: number }): ArenaBuild {
  const { low } = opts;
  const s = spec.s;
  const A = BOWL_R;
  const K = low ? 4 : 6;
  const N = AISLES * K;
  const aisleHalf = Math.PI / N;
  const concrete = new GeoBuilder(), metal = new GeoBuilder(), emit = new GeoBuilder(), lampFaces = new GeoBuilder(), led = new GeoBuilder(1), cards = new GeoBuilder(4);
  const C = (h: string) => new THREE.Color(h);
  const stand = C(th.stand).lerp(C('#3a3e44'), 0.4);
  const standDark = stand.clone().multiplyScalar(0.55);
  const aisleCol = stand.clone().lerp(C('#b8bcc4'), 0.3);
  const trim = C(th.trim);
  const steel = C('#545a62'), steelDark = C('#202328'), glass = C('#10161e');
  const seatCols = th.seats.map((h) => C(h).lerp(C('#141618'), 0.3));
  const ledCols = th.led.map((h) => C(h));
  const hazard = [C('#e8b931').multiplyScalar(0.8), C('#141414')];
  const [t0, t1] = spec.tiers;
  const R = (o: number) => A + o;
  const yW = t0.y0 - 0.3 * s;
  const lowBack = t0.o0 + t0.rows * t0.depth, lowTop = t0.y0 + (t0.rows - 1) * t0.rise;
  const top = spec.top, back = spec.back;
  const isAisle = (seg: number) => seg % K === 0;
  const seatCol = (seg: number, row: number) => seatCols[(Math.floor(((seg + N / 24) / N) * 12) + (row > 26 ? 1 : 0)) % seatCols.length];
  const uvExtra = (_e: number, i: number) => { const u = i / N; return [[u], [u + 1 / N], [u + 1 / N], [u]]; };

  /* ---- blast wall: hazard band, LED fascia, steel cap; front walkway + glass balustrade */
  sweepRing(concrete, [[A, 0], [A, yW * 0.28]], N, (_e, i) => hazard[Math.floor(i / 2) % 2], () => [0.6, 0.9]);
  sweepRing(concrete, [[A, yW * 0.28], [A, yW], [R(t0.o0) - 0.02, yW]], N, (e) => (e === 0 ? standDark : stand), (e) => (e === 0 ? [0.8, 1] : [1, 0.75]));
  sweepRing(led, [[A - 0.03, yW * 0.42], [A - 0.03, yW * 0.8]], N, (_e, i) => ledCols[Math.floor(i / (N / 32)) % ledCols.length].clone().multiplyScalar(0.6), undefined, uvExtra);
  sweepRing(metal, [[A - 0.1, yW], [A - 0.1, yW + 0.3], [A + 0.6, yW + 0.3]], N, () => steel);
  sweepRing(metal, [[A + 0.4, yW + 0.3], [A + 0.4, yW + 0.85 * s * 0.75], [A + 0.46, yW + 0.85 * s * 0.75]], N, () => glass);

  /* ---- tiers: risers + treads with baked occlusion; aisles as lighter stairs */
  const tierRows = (t: typeof t0, rowBase: number, y0prev: number) => {
    for (let r = 0; r < t.rows; r++) {
      const o = t.o0 + r * t.depth, y = t.y0 + r * t.rise, yp = r === 0 ? y0prev : y - t.rise;
      const gRow = rowBase + r;
      sweepRing(concrete, [[R(o), yp], [R(o), y], [R(o + t.depth), y]], N, (e, i) => {
        if (isAisle(i)) return e === 0 ? aisleCol.clone().multiplyScalar(0.8) : aisleCol;
        return e === 0 ? standDark : seatCol(i, gRow);
      }, (e) => (e === 0 ? [0.62, 0.92] : [1, 0.58]));
      if (!low && gRow < opts.robotRows + 1) {
        const ob = o + t.depth * 0.18, bh = Math.min(0.3 * s, t.rise * 0.9);
        sweepRing(concrete, [[R(ob), y], [R(ob), y + bh], [R(ob + 0.1 * s), y + bh]], N, (e, i) => (isAisle(i) ? null : e === 0 ? seatCol(i, gRow).clone().multiplyScalar(1.15) : trim), () => [0.85, 1]);
      }
    }
  };
  tierRows(t0, 0, yW);
  const soffitFront = t1.y0 - 1.5 * s;
  const slope = t1.rise / t1.depth;
  const ySoffitAt = (o: number) => soffitFront + (o - t1.o0) * slope;
  const facadeTop = ySoffitAt(lowBack);
  sweepRing(concrete, [[R(lowBack), lowTop], [R(lowBack), facadeTop]], N, () => standDark, () => [0.5, 0.8]);
  sweepRing(concrete, [[R(t1.o0), soffitFront], [R(lowBack), facadeTop]], N, () => standDark.clone().multiplyScalar(0.8));
  // command boxes: glazed observation rooms, warm or tactical green inside, some dark
  {
    const levels = 2, gap = 0.18 * s;
    const h = (facadeTop - lowTop - 0.6 * s) / levels;
    for (let lv = 0; lv < levels; lv++) {
      const y0 = lowTop + 0.4 * s + lv * h + gap, y1 = y0 + h - gap * 2;
      for (let i = 0; i < N; i++) {
        const t0a = ((i - 0.42) / N) * TAU, t1a = ((i + 0.42) / N) * TAU, tm = (i / N) * TAU;
        const on = Math.abs((Math.sin(i * 12.9898 + lv * 78.233) * 43758.5453) % 1);
        const warm = C(on > 0.86 ? '#7fffb0' : on > 0.7 ? '#9fc4ff' : '#ffcf9a').multiplyScalar((0.2 + on * 0.85) * (0.3 + look.night * 0.7));
        const rr = R(lowBack) - 0.05;
        emit.quad(polar(rr, y0, t0a), polar(rr, y0, t1a), polar(rr, y1, t1a), polar(rr, y1, t0a), [-Math.cos(tm), 0, -Math.sin(tm)], warm);
      }
    }
    for (let k = 0; k < 2; k++) {
      const o = t1.o0 + (lowBack - t1.o0) * (0.3 + k * 0.45), y = ySoffitAt(o) - 0.04;
      for (let i = 0; i < N; i += 2) {
        const t0a = ((i - 0.35) / N) * TAU, t1a = ((i + 0.35) / N) * TAU;
        emit.quad(polar(R(o) - 0.12, y, t0a), polar(R(o) - 0.12, y, t1a), polar(R(o) + 0.12, y, t1a), polar(R(o) + 0.12, y, t0a), [0, -1, 0], C('#eef4ff').multiplyScalar(1.4 + look.night * 1.2));
      }
    }
  }
  // upper tier fascia + LED ribbon + rail
  sweepRing(concrete, [[R(t1.o0), soffitFront], [R(t1.o0), t1.y0 - t1.rise]], N, () => trim, () => [0.8, 1]);
  sweepRing(led, [[R(t1.o0) - 0.03, soffitFront + 0.25 * s], [R(t1.o0) - 0.03, soffitFront + 0.85 * s]], N, (_e, i) => ledCols[(Math.floor(i / (N / 24)) + 1) % ledCols.length], undefined, uvExtra);
  tierRows(t1, t0.rows, t1.y0 - t1.rise);
  sweepRing(metal, [[R(t1.o0) + 0.05, t1.y0 - t1.rise], [R(t1.o0) + 0.05, t1.y0 - t1.rise + 0.95 * s * 0.75], [R(t1.o0) + 0.12, t1.y0 - t1.rise + 0.95 * s * 0.75]], N, () => glass);

  /* ---- back wall, roof, facade */
  const roofBackY = top + 2.6 * s, roofFrontY = top + 6.2 * s;
  const roofFront = t1.o0 + 5 * s, roofBack = back + 1.2 * s;
  const inScreenGap = (thm: number) => SCREEN_ANGLES.some((a) => angDist(thm, a) < 0.15);
  sweepRing(concrete, [[R(back), top], [R(back), roofBackY], [R(back) + 0.6, roofBackY]], N, (e) => (e === 0 ? standDark : stand), () => [0.7, 1]);
  const roofProf: [number, number][] = [[R(roofFront), roofFrontY + 0.5], [R(roofBack), roofBackY + 0.6], [R(roofBack), roofBackY - 0.4], [R(roofFront), roofFrontY - 0.7], [R(roofFront), roofFrontY + 0.5]];
  const roofTop = look.id === 'tundra-range' ? C('#e6ecf2') : steel;
  sweepRing(metal, roofProf, N, (e, _i, thm) => (inScreenGap(thm) ? null : e === 0 ? roofTop : e === 2 ? steelDark.clone().multiplyScalar(0.7) : steelDark), (e) => (e === 2 ? [0.6, 0.9] : [1, 1]));
  sweepRing(led, [[R(roofFront) - 0.02, roofFrontY - 0.62], [R(roofFront) - 0.02, roofFrontY - 0.1]], N, (_e, _i, thm) => (inScreenGap(thm) ? null : C('#ffffff').lerp(ledCols[0], 0.35)), undefined, uvExtra);
  for (let k = 0; k < 3; k++) {
    const f = 0.18 + k * 0.3;
    const rr = R(roofFront) + (R(roofBack) - R(roofFront)) * f, yy = roofFrontY - 0.7 + (roofBackY - 0.4 - roofFrontY + 0.7) * f - 0.05;
    for (let i = 0; i < N; i++) {
      const tm = (i / N) * TAU;
      if (inScreenGap(tm)) continue;
      const t0a = ((i - 0.18) / N) * TAU, t1a = ((i + 0.18) / N) * TAU;
      emit.quad(polar(rr - 0.35, yy, t0a), polar(rr - 0.35, yy, t1a), polar(rr + 0.35, yy, t1a), polar(rr + 0.35, yy, t0a), [0, -1, 0], C('#fff2dc').multiplyScalar(1.2 + 1.6 * look.night));
    }
  }
  {
    const ribs = low ? AISLES : AISLES * 2;
    for (let i = 0; i < ribs; i++) {
      const tm = (i / ribs) * TAU;
      if (inScreenGap(tm)) continue;
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k <= 4; k++) {
        const f = k / 4;
        const rr = R(roofBack) + (R(roofFront) - R(roofBack)) * f;
        const yy = roofBackY + 0.6 + (roofFrontY + 0.5 - roofBackY - 0.6) * f + Math.sin(f * Math.PI) * 2.4 * s;
        pts.push(new THREE.Vector3(rr * Math.cos(tm), yy, rr * Math.sin(tm)));
      }
      for (let k = 0; k < 4; k++) beamAt(metal, pts[k], pts[k + 1], 0.32 * s, steel, 0.9);
      for (let k = 1; k < 4; k++) { const p = pts[k].clone(); p.y -= Math.sin((k / 4) * Math.PI) * 2.4 * s; beamAt(metal, p, pts[k], 0.12 * s, steel, 0.8); }
    }
  }
  const outR = R(roofBack) + 0.4;
  sweepRing(concrete, [[outR, roofBackY], [outR, 0]], N, () => standDark, () => [1, 0.6]);
  for (let i = 0; i < N; i += 2) {
    const tm = (i / N) * TAU;
    const t0a = ((i - 0.08) / N) * TAU, t1a = ((i + 0.08) / N) * TAU;
    emit.quad(polar(outR + 0.06, 0.6, t0a), polar(outR + 0.06, 0.6, t1a), polar(outR + 0.06, roofBackY - 0.6, t1a), polar(outR + 0.06, roofBackY - 0.6, t0a), [Math.cos(tm), 0, Math.sin(tm)], ledCols[0].clone().lerp(C('#ffffff'), 0.4).multiplyScalar(0.25 + 1.2 * look.night));
  }

  /* ---- floodlight towers */
  const towers: TowerHead[] = [];
  const rT = R(roofBack) + 7 * s;
  const H = roofFrontY + 26;
  for (const ta of TOWER_ANGLES) {
    const base = new THREE.Vector3(rT * Math.cos(ta), 0, rT * Math.sin(ta));
    latticeMast(metal, base, H, 3.0, 1.0, low ? 7 : 11, steel, 0.42, 0.13, -ta);
    const head = base.clone().setY(H + 4.2);
    const aim = new THREE.Vector3(-head.x * 0.15, 0, -head.z * 0.15 - 20).sub(head).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), aim);
    boxAt(metal, 14, 9, 0.5, head, q, steelDark);
    const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(q), ay = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    boxAt(metal, 15, 0.25, 1.6, head.clone().addScaledVector(ay, -4.8).addScaledVector(aim, 0.6), q, steel);
    beamAt(metal, base.clone().setY(H), head.clone().addScaledVector(ay, -4.4), 0.8, steel);
    const lamps: THREE.Vector3[] = [];
    const cols = 7, rows = 4;
    for (let gx = 0; gx < cols; gx++) for (let gy = 0; gy < rows; gy++) {
      const lp = head.clone().addScaledVector(ax, (gx - (cols - 1) / 2) * 1.85).addScaledVector(ay, (gy - (rows - 1) / 2) * 2.0).addScaledVector(aim, 0.65);
      boxAt(metal, 1.45, 1.45, 0.9, lp, q, steelDark, 1.2);
      const face = new THREE.CircleGeometry(0.58, low ? 8 : 12);
      face.applyQuaternion(q);
      const fp = lp.clone().addScaledVector(aim, 0.47);
      face.translate(fp.x, fp.y, fp.z);
      lampFaces.push(face, C('#ffffff'));
      lamps.push(fp);
    }
    const bc = new THREE.SphereGeometry(0.4, 8, 6); bc.translate(head.x, head.y + 5.4, head.z);
    emit.push(bc, C('#ff3020').multiplyScalar(3));
    towers.push({ pos: head, dir: aim, lamps });
  }

  /* ---- giant video screens on frames in the roof gaps */
  const screens: ScreenFix[] = [];
  for (const sa of SCREEN_ANGLES) {
    const w = 30, h = 16.9;
    const rr = R(back) - 1.5;
    const pos = new THREE.Vector3(rr * Math.cos(sa), top + 3.4 * s + h / 2, rr * Math.sin(sa));
    const normal = new THREE.Vector3(-Math.cos(sa), -0.1, -Math.sin(sa)).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    boxAt(metal, w + 1.4, h + 1.4, 1.4, pos.clone().addScaledVector(normal, -0.75), q, steelDark);
    const axs = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    for (const sx of [-1, 1]) {
      const foot = pos.clone().addScaledVector(axs, sx * w * 0.32).addScaledVector(normal, -1.6);
      beamAt(metal, foot.clone().setY(top - 1), foot.clone().setY(pos.y), 1.1, steel);
    }
    const strip = new THREE.BoxGeometry(w + 1.2, 0.35, 0.3); strip.applyQuaternion(q);
    const sp = pos.clone().addScaledVector(normal, -0.02).addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(q), -h / 2 - 0.55);
    strip.translate(sp.x, sp.y, sp.z);
    emit.push(strip, ledCols[0].clone().multiplyScalar(1.6));
    screens.push({ pos: pos.clone().addScaledVector(normal, 0.02), normal, w, h });
  }

  /* ---- crowd cards */
  bowlCardRows(cards, A, N, spec.tiers, s, opts.robotRows, (seg) => !isAisle(seg), (gRow, o) => (gRow < t0.rows && o > t1.o0 ? 0.7 + 0.25 * look.night : gRow >= t0.rows && o > roofFront ? 0.85 + 0.3 * look.night : 1));

  return {
    concrete: concrete.geometry(), metal: metal.geometry(), emit: emit.geometry(), lampFaces: lampFaces.geometry(), led: led.geometry('aU'), cards: cards.geometry('aCard'),
    towers, screens, aisleHalf, segs: N, top: roofFrontY, back: R(roofBack),
  };
}

/* ---------------------------------------------------------------- arena floor: packed earth, tread marks, range grid */
export function floorMaterial(look: TrLook) {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, metalness: 0, envMapIntensity: 0.4 });
  const u = { uFloor: { value: new THREE.Color(look.floor) }, uSnow: { value: look.cover === 1 ? 1 : 0 }, uLine: { value: new THREE.Color(look.cover === 2 ? '#ff6a2a' : '#e8d6a0') }, uLineI: { value: look.cover === 2 ? 1.6 : 0.6 } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLPos = transformed;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vLPos; uniform vec3 uFloor, uLine; uniform float uSnow, uLineI;
        float fh(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float fn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(fh(i), fh(i + vec2(1.0, 0.0)), f.x), mix(fh(i + vec2(0.0, 1.0)), fh(i + vec2(1.0, 1.0)), f.x), f.y); }
        float ffbm(vec2 p) { return fn(p) * 0.55 + fn(p * 2.03 + 7.1) * 0.3 + fn(p * 4.1 + 3.3) * 0.15; }
        float fline(float d, float w) { float fw = max(fwidth(d), 1e-4); return 1.0 - smoothstep(w * 0.5 - fw, w * 0.5 + fw, abs(d)); }
        vec3 gEmit;
      `)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        // local bowl coords: x right, z towards the camera side (the battlefield sits at z = -${BOWL_Z})
        vec2 p = vec2(vLPos.x, -vLPos.y);
        float n1 = ffbm(p * 0.05), n2 = fn(p * 0.6), g = fh(floor(p * 9.0));
        vec3 c = uFloor * (0.7 + 0.5 * n1) * (0.92 + 0.16 * n2) * (0.94 + 0.12 * g);
        // tread marks: arcs swept around the bowl
        float r = length(p);
        float tr = fline(fract(r / 7.3 + ffbm(p * 0.02) * 0.6) - 0.5, 0.05) + fline(fract(r / 7.3 + 0.04 + ffbm(p * 0.02) * 0.6) - 0.5, 0.05);
        c *= 1.0 - 0.18 * tr * smoothstep(0.3, 0.6, fn(p * 0.04 + 3.0));
        // painted range grid + distance rings
        float grid = max(fline(fract(p.x / 16.0) - 0.5, 0.012), fline(fract(p.y / 16.0) - 0.5, 0.012)) * 0.5;
        float ring = fline(fract(r / 20.0) - 0.5, 0.01);
        float paint = max(grid, ring) * smoothstep(0.25, 0.55, fn(p * 0.3)) * (1.0 - uSnow * 0.7);
        // apron around the battlefield plinth (darker, oily)
        vec2 q = abs(p - vec2(0.0, -${BOWL_Z}.0)) - vec2(68.0, 11.0);
        float dPl = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
        c *= mix(0.45, 1.0, smoothstep(0.0, 9.0, dPl));
        // snow drifts
        c = mix(c, vec3(0.86, 0.9, 0.95) * (0.85 + 0.2 * n2), uSnow * smoothstep(0.35, 0.7, ffbm(p * 0.07 + 1.3)) * smoothstep(1.0, 8.0, dPl));
        c = mix(c, uLine * 0.8, paint * 0.7);
        gEmit = uLine * paint * uLineI * 0.35;
        diffuseColor.rgb = c;
      }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += gEmit;');
  };
  m.customProgramCacheKey = () => 'sax-tr-floor-v1';
  return m;
}

/* ---------------------------------------------------------------- sky dome: gradient, sun, clouds, stars, layered terrain */
export function skyMaterial(look: TrLook) {
  const sun = look.sun;
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(look.sky.top) }, uMid: { value: new THREE.Color(look.sky.mid) }, uHor: { value: new THREE.Color(look.sky.hor) },
      uGlow: { value: new THREE.Color(look.sky.glow) }, uLand: { value: new THREE.Color(look.sky.land) }, uLandLit: { value: new THREE.Color(look.sky.landLit) },
      uCloudCol: { value: new THREE.Color(look.sky.cloudCol) }, uCloudLit: { value: new THREE.Color(look.sky.cloudLit) },
      uStars: { value: look.sky.stars }, uClouds: { value: look.sky.clouds }, uNight: { value: look.night }, uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(...(sun?.dir ?? [0.3, 0.3, -1])).normalize() }, uSun: { value: new THREE.Color(sun?.color ?? '#000000') }, uSunSize: { value: sun?.size ?? 0 },
      uEmber: { value: look.cover === 2 ? 1 : 0 }, uSnow: { value: look.cover === 1 ? 1 : 0 },
    },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w; }',
    fragmentShader: /* glsl */`
      uniform vec3 uTop, uMid, uHor, uGlow, uLand, uLandLit, uCloudCol, uCloudLit, uSun, uSunDir; uniform float uStars, uClouds, uNight, uTime, uSunSize, uEmber, uSnow;
      varying vec3 vDir;
      float hh(vec2 p) { p = fract(p * vec2(234.34, 435.345)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
      float nn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hh(i), hh(i + vec2(1, 0)), f.x), mix(hh(i + vec2(0, 1)), hh(i + vec2(1, 1)), f.x), f.y); }
      float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += nn(p) * a; p = p * 2.07 + 3.1; a *= 0.5; } return s; }
      float ridge(float x, float seed) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * (1.0 - abs(nn(vec2(x, seed)) * 2.0 - 1.0)); x *= 2.1; a *= 0.5; } return s; }
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        float sd = max(dot(d, uSunDir), 0.0);
        vec3 c = mix(uHor, uMid, smoothstep(-0.02, 0.25, h));
        c = mix(c, uTop, smoothstep(0.2, 0.9, h));
        c += uGlow * exp(-max(h, 0.0) * 8.0) * (0.14 + 0.2 * uNight);
        c += uSun * (pow(sd, 5.0) * 0.45 + pow(sd, 48.0) * 0.8) * step(0.001, uSunSize);
        c += uSun * smoothstep(0.9990, 0.9995, sd) * 10.0 * uSunSize;
        if (uClouds > 0.0 && h > 0.0) {
          vec2 cp = d.xz / (h + 0.16) * 1.5 + vec2(uTime * 0.004, 0.0);
          float cl = smoothstep(0.4, 0.82, fbm(cp));
          float lit = 0.55 + 0.45 * fbm(cp * 1.7 + 4.0);
          vec3 cc = mix(uCloudCol * lit, uCloudLit, pow(sd, 3.0) * 0.9 + (1.0 - smoothstep(0.0, 0.25, h)) * 0.25);
          c = mix(c, cc, cl * uClouds * smoothstep(0.0, 0.1, h) * 0.9);
        }
        if (uStars > 0.0 && h > 0.06) {
          vec3 q = floor(d * 720.0);
          float s = fract(sin(dot(q, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          c += vec3(step(1.0 - 0.004 * uStars, s) * (0.6 + 0.4 * sin(uTime * 2.0 + s * 60.0)) * smoothstep(0.06, 0.35, h));
        }
        // layered terrain: far ridges (hazy) and near mesas / crater rim, lit edges towards the sun
        float ang = atan(d.z, d.x);
        float far = 0.035 + 0.06 * ridge(ang * 2.2, 3.0);
        float near = 0.012 + 0.05 * ridge(ang * 3.7 + 1.0, 7.0);
        near = mix(near, max(near, 0.055 + 0.01 * nn(vec2(ang * 30.0, 1.0))), smoothstep(0.55, 0.62, nn(vec2(ang * 2.0, 5.0))) * (1.0 - uSnow));
        vec3 haze = mix(uHor, uLand, 0.35);
        if (h < far && h > -0.3) {
          float edge = smoothstep(far - 0.012, far, h);
          vec3 fc = mix(haze, uLandLit, edge * (0.25 + 0.6 * pow(sd, 2.0)) + uSnow * smoothstep(far - 0.03, far, h) * 0.7);
          c = mix(c, fc, 0.85);
        }
        if (h < near && h > -0.3) {
          float edge = smoothstep(near - 0.006, near, h);
          vec3 nc = uLand * (0.7 + 0.3 * nn(vec2(ang * 80.0, h * 300.0)));
          nc = mix(nc, uLandLit, edge * (0.15 + 0.85 * pow(sd, 2.0)) * (1.0 - uSnow) + uSnow * smoothstep(near - 0.025, near, h) * 0.85);
          nc += vec3(1.0, 0.3, 0.06) * uEmber * pow(nn(vec2(ang * 40.0, h * 90.0)), 6.0) * 2.5 * smoothstep(0.0, near, h);
          c = nc;
        }
        if (h < -0.01) c = mix(c, uLand * 0.4, smoothstep(-0.01, -0.06, h));
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}
