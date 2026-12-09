/**
 * Venue architecture as a few merged geometries: stepped stands (seat sectors in vertex colour), back wall,
 * roof canopy, pillars, floodlight towers, neon ribs and gates. Solid parts share one lit material, every light
 * strip shares one emissive LED material, so a whole venue is about four draw calls.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LayoutSpec, PathPt, Run } from './layout';
import type { StadiumLayout, VenueTheme } from './venues';

class Builder {
  pos: number[] = []; nor: number[] = []; col: number[] = []; uu: number[] = []; idx: number[] = [];
  quad(a: number[], b: number[], c: number[], d: number[], n: number[], color: THREE.Color, u = 0) {
    const i = this.pos.length / 3;
    // wind counter clockwise around the normal
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const pts = cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] >= 0 ? [a, b, c, d] : [a, d, c, b];
    for (const p of pts) { this.pos.push(p[0], p[1], p[2]); this.nor.push(n[0], n[1], n[2]); this.col.push(color.r, color.g, color.b); this.uu.push(u); }
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  /** append a (non indexed copy of a) geometry with a flat colour */
  push(g: THREE.BufferGeometry, color: THREE.Color, u = 0) {
    const ni = g.index ? g.toNonIndexed() : g;
    const pa = ni.getAttribute('position').array as ArrayLike<number>;
    const na = ni.getAttribute('normal')?.array as ArrayLike<number> | undefined;
    const n = pa.length / 3, base = this.pos.length / 3;
    for (let k = 0; k < n; k++) {
      this.pos.push(pa[k * 3], pa[k * 3 + 1], pa[k * 3 + 2]);
      if (na) this.nor.push(na[k * 3], na[k * 3 + 1], na[k * 3 + 2]); else this.nor.push(0, 1, 0);
      this.col.push(color.r, color.g, color.b); this.uu.push(u); this.idx.push(base + k);
    }
    if (ni !== g) ni.dispose();
    g.dispose();
  }
  geometry(withU = false) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (withU) g.setAttribute('aU', new THREE.Float32BufferAttribute(this.uu, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

const P = (): PathPt => ({ x: 0, z: 0, nx: 0, nz: 0 });

/** sweep a 2D profile (offset, height) along a run; each profile edge becomes its own flat shaded strip */
function sweep(b: Builder, run: Run, prof: [number, number][], N: number, color: (edge: number, u: number) => THREE.Color, u0 = 0, u1 = 1) {
  const p0 = P(), p1 = P();
  for (let e = 0; e < prof.length - 1; e++) {
    const [oa, ya] = prof[e], [ob, yb] = prof[e + 1];
    if (Math.abs(oa - ob) < 1e-5 && Math.abs(ya - yb) < 1e-5) continue;
    // normal of the edge in profile space (pointing to the viewer side: inward / up)
    const dx = ob - oa, dy = yb - ya;
    const l = Math.hypot(dx, dy) || 1;
    const pn = [-dy / l, dx / l]; // left of the traversal: (offset component, y component)
    for (let i = 0; i < N; i++) {
      const ua = u0 + ((u1 - u0) * i) / N, ub = u0 + ((u1 - u0) * (i + 1)) / N;
      run.at(ua, oa, p0); const ax = p0.x, az = p0.z, anx = p0.nx, anz = p0.nz;
      run.at(ub, oa, p1); const bx = p1.x, bz = p1.z;
      run.at(ua, ob, p0); const cx = p0.x, cz = p0.z;
      run.at(ub, ob, p1); const ddx = p1.x, ddz = p1.z;
      const n = [anx * pn[0], pn[1], anz * pn[0]];
      const c = color(e, (ua + ub) / 2);
      b.quad([ax, ya, az], [cx, yb, cz], [ddx, yb, ddz], [bx, ya, bz], n, c, (ua + ub) / 2);
    }
  }
}

function colorGeo(g: THREE.BufferGeometry, c: THREE.Color) {
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  const ni = g.index ? g.toNonIndexed() : g;
  return ni;
}

export interface Fixture { x: number; y: number; z: number; tx: number; ty: number; tz: number; size: number }
export interface ArchOut {
  solid: THREE.BufferGeometry;
  led: THREE.BufferGeometry;
  /** floodlight heads (glow sprites + optional beams) */
  lamps: Fixture[];
  /** big screens: centre, facing target, width */
  screens: Fixture[];
}

export function buildArch(layout: StadiumLayout, spec: LayoutSpec, th: VenueTheme, lite: boolean): ArchOut {
  const s = spec.s;
  const solid = new Builder();
  const led = new Builder();
  const extra: THREE.BufferGeometry[] = [];
  const stand = new THREE.Color(th.stand), trim = new THREE.Color(th.trim);
  const seatCols = th.seats.map((c) => new THREE.Color(c));
  const ledCols = th.led.map((c) => new THREE.Color(c));
  const dark = stand.clone().multiplyScalar(0.55);
  const N = (run: Run) => (run.closed ? (lite ? 96 : 160) : (lite ? 24 : 40));
  const sectors = 14;
  const top = spec.top;
  const roof = !!th.roof && layout !== 'table';
  const wallTop = top + (roof ? 3.2 : 1.5) * s;

  for (const run of spec.runs) {
    const prof: [number, number][] = [];
    const kinds: number[] = []; // per edge: 0 tread, 1 riser (seats), 2 fascia, 3 wall, 4 concourse
    let prevY = 0;
    spec.tiers.forEach((t, ti) => {
      if (ti === 0) prof.push([t.o0, 0]);
      else { prof.push([t.o0, prevY]); kinds.push(4); }
      for (let r = 0; r < t.rows; r++) {
        const y = t.y0 + r * t.rise, o = t.o0 + r * t.depth;
        prof.push([o, y]); kinds.push(r === 0 ? 2 : 1);
        prof.push([o + t.depth, y]); kinds.push(0);
      }
      prevY = t.y0 + (t.rows - 1) * t.rise;
    });
    prof.push([spec.back, wallTop]); kinds.push(3);
    prof.push([spec.back + 0.4 * s, wallTop]); kinds.push(3);
    prof.push([spec.back + 0.4 * s, 0]); kinds.push(3);
    // kinds is aligned to edges: edge e goes from prof[e] to prof[e+1]
    const seatCol = (u: number) => seatCols[Math.floor(u * sectors * (run.closed ? 1 : 0.5)) % seatCols.length];
    sweep(solid, run, prof, N(run), (e, u) => {
      const k = kinds[e];
      if (k === 1) return seatCol(u).clone().multiplyScalar(0.55);
      if (k === 2) return trim;
      if (k === 3) return dark;
      if (k === 4) return stand;
      return stand;
    });
    // seat rows: a low upholstered bench back along every row (robots sit behind it, stand up over it)
    spec.tiers.forEach((t) => {
      for (let r = 0; r < t.rows; r++) {
        const y = t.y0 + r * t.rise, o = t.o0 + r * t.depth + t.depth * 0.12;
        const bh = Math.min(0.34 * s, t.rise * 0.75);
        sweep(solid, run, [[o, y], [o, y + bh], [o + 0.12 * s, y + bh], [o + 0.12 * s, y]], N(run), (e, u) => (e === 1 ? trim : seatCol(u)));
      }
    });
    // LED fascia band on the front of every tier + rail line on balconies
    spec.tiers.forEach((t, ti) => {
      const y = t.y0;
      const band: [number, number][] = [[t.o0 - 0.01 * s, y - 0.2 * s], [t.o0 - 0.01 * s, y - 0.04 * s]];
      sweep(led, run, band, N(run), (_e, u) => ledCols[Math.floor(u * sectors * 2) % ledCols.length]);
      if (th.balcony && ti > 0) {
        const rail: [number, number][] = [[t.o0 + 0.05 * s, y + 0.42 * s], [t.o0 + 0.05 * s, y + 0.47 * s]];
        sweep(led, run, rail, N(run), () => ledCols[0]);
      }
    });
    if (roof) {
      const depth = Math.min(spec.back - spec.inner, 7 * s);
      const yi = wallTop + 0.2 * s, yo = wallTop + 0.9 * s;
      const r0 = spec.back - depth;
      const canopy: [number, number][] = [[r0, yi], [spec.back + 0.6 * s, yo], [spec.back + 0.6 * s, yo - 0.4 * s], [r0, yi - 0.35 * s], [r0, yi]];
      sweep(solid, run, canopy, N(run), (e) => (e === 0 ? trim : dark));
      sweep(led, run, [[r0 - 0.01 * s, yi - 0.32 * s], [r0 - 0.01 * s, yi - 0.05 * s]], N(run), () => ledCols[ledCols.length > 1 ? 1 : 0].clone().lerp(new THREE.Color('#ffffff'), 0.5));
    }
  }

  const p = P();
  const lamps: Fixture[] = [];
  const screens: Fixture[] = [];
  const closed = spec.runs[0].closed;

  // find path params where the outward normal points to given directions (closed runs)
  const findU = (fx: number, fz: number) => {
    let best = 0, bd = -2;
    for (let i = 0; i < 400; i++) { spec.runs[0].at(i / 400, 0, p); const d = p.nx * fx + p.nz * fz; if (d > bd + 1e-6) { bd = d; best = i / 400; } }
    return best;
  };

  // pillars behind the back wall
  if (th.pillars) {
    for (const run of spec.runs) {
      const L = run.length(spec.back);
      const n = Math.max(6, Math.round(L / (5.5 * s)));
      const h = wallTop + 3.6 * s;
      for (let i = 0; i < n; i++) {
        run.at((i + 0.5) / n, spec.back + 0.9 * s, p);
        const c = new THREE.CylinderGeometry(0.32 * s, 0.38 * s, h, lite ? 8 : 12);
        c.translate(p.x, h / 2, p.z);
        extra.push(colorGeo(c, trim));
        const cap = new THREE.BoxGeometry(1 * s, 0.3 * s, 1 * s); cap.translate(p.x, h + 0.15 * s, p.z);
        extra.push(colorGeo(cap, trim));
        // warm sconce facing in
        const sc = new THREE.BoxGeometry(0.22 * s, 0.5 * s, 0.05 * s);
        sc.rotateY(Math.atan2(p.nx, p.nz));
        sc.translate(p.x - p.nx * 0.42 * s, wallTop + 1.6 * s, p.z - p.nz * 0.42 * s);
        led.push(sc, ledCols[0], i / n);
      }
    }
  }

  // floodlight towers: four corners (closed) or both ends of each grandstand (track)
  if (th.towers) {
    const spots: { x: number; z: number }[] = [];
    if (closed) for (const [fx, fz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) { spec.runs[0].at(findU(fx, fz), spec.back + 2.2 * s, p); spots.push({ x: p.x, z: p.z }); }
    else for (const run of spec.runs) for (const u of [0.04, 0.96]) { run.at(u, spec.back + 1.8 * s, p); spots.push({ x: p.x, z: p.z }); }
    const H = top + 9 * s;
    for (const t of spots) {
      const mast = new THREE.CylinderGeometry(0.22 * s, 0.42 * s, H, 6); mast.translate(t.x, H / 2, t.z);
      extra.push(colorGeo(mast, trim));
      const dir = new THREE.Vector3(-t.x, -H, -t.z).normalize();
      const head = new THREE.BoxGeometry(3.4 * s, 2 * s, 0.4 * s);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      head.applyQuaternion(q); head.translate(t.x, H + 0.6 * s, t.z);
      extra.push(colorGeo(head, dark));
      // lamp grid on the face
      for (let gx = 0; gx < 4; gx++) for (let gy = 0; gy < 3; gy++) {
        const lp = new THREE.Vector3((gx - 1.5) * 0.8 * s, (gy - 1) * 0.6 * s, 0.22 * s).applyQuaternion(q).add(new THREE.Vector3(t.x, H + 0.6 * s, t.z));
        lamps.push({ x: lp.x, y: lp.y, z: lp.z, tx: 0, ty: 0, tz: 0, size: 1.1 * s });
      }
    }
  }

  // neon: gates over a track, ribs around a closed bowl
  if (th.arches) {
    const tube = (pts: THREE.Vector3[], r: number, c: THREE.Color, u: number) => {
      const curve = new THREE.CatmullRomCurve3(pts);
      const g = new THREE.TubeGeometry(curve, lite ? 16 : 28, r, 5, false);
      led.push(g, c, u);
    };
    if (!closed) {
      const half = spec.runs[0].length(0) / 2;
      const span = Math.abs(spec.runs[0].at(0, 0, p).z);
      for (let k = 0; k < 3; k++) {
        const x = (k - 1) * half * 0.75;
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI; pts.push(new THREE.Vector3(x, Math.sin(a) * (span * 0.55 + 3 * s) + 0.2, -Math.cos(a) * (span - 0.6 * s))); }
        tube(pts, 0.12 * s, ledCols[k % ledCols.length], k / 3);
      }
    } else {
      const n = lite ? 10 : 18;
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5) / n;
        const pts: THREE.Vector3[] = [];
        for (let k = 0; k <= 8; k++) {
          const f = k / 8;
          spec.runs[0].at(u, spec.back + (1.2 - f * 1.6) * s + Math.sin(f * Math.PI) * 1.4 * s, p);
          pts.push(new THREE.Vector3(p.x, f * (wallTop + 3 * s), p.z));
        }
        tube(pts, 0.07 * s, ledCols[i % ledCols.length], u);
      }
    }
  }

  // screens: two big boards facing the centre
  if (th.screens) {
    const w = Math.min(9 * s, Math.max(4 * s, (spec.back - spec.inner) * 1.1));
    const y = wallTop + (roof ? 1.2 : 1.8) * s + w * 0.28;
    if (closed) {
      const along = spec.runs[0].at(findU(1, 0), 0, p).x >= Math.abs(spec.runs[0].at(findU(0, 1), 0, P()).z);
      for (const sg of [1, -1]) {
        spec.runs[0].at(findU(along ? sg : 0, along ? 0 : sg), spec.back + 0.8 * s, p);
        screens.push({ x: p.x, y, z: p.z, tx: 0, ty: y * 0.35, tz: 0, size: w });
      }
    } else {
      for (const run of spec.runs) { run.at(0.5, spec.back + 0.6 * s, p); screens.push({ x: p.x, y, z: p.z, tx: p.x, ty: y * 0.4, tz: -p.z, size: w }); }
    }
    // screen frames
    for (const sc of screens) {
      const fr = new THREE.BoxGeometry(sc.size * 1.06, sc.size * 0.6, 0.3 * s);
      fr.lookAt(new THREE.Vector3(sc.tx - sc.x, sc.ty - sc.y, sc.tz - sc.z));
      fr.translate(sc.x, sc.y, sc.z);
      extra.push(colorGeo(fr, dark));
      const dir = new THREE.Vector3(sc.tx - sc.x, sc.ty - sc.y, sc.tz - sc.z).normalize().multiplyScalar(0.17 * s);
      sc.x += dir.x; sc.y += dir.y; sc.z += dir.z;
      const leg = new THREE.BoxGeometry(0.3 * s, sc.y, 0.3 * s); leg.translate(sc.x, sc.y / 2, sc.z);
      extra.push(colorGeo(leg, trim));
    }
  }

  let solidGeo = solid.geometry();
  if (extra.length) {
    const base = solidGeo.toNonIndexed();
    solidGeo.dispose();
    for (const e of extra) for (const k of Object.keys(e.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') e.deleteAttribute(k);
    solidGeo = mergeGeometries([base, ...extra])!;
    base.dispose(); extra.forEach((e) => e.dispose());
    solidGeo.computeBoundingSphere();
  }
  return { solid: solidGeo, led: led.geometry(true), lamps, screens };
}

/** LED material: vertex colour, slow colour chase at rest, fast pulses on hype, sweeps to the winner colour on victory */
export function ledMaterial(intensity: number) {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uHype: { value: 0 }, uI: { value: intensity }, uWin: { value: new THREE.Color('#ffffff') }, uWinK: { value: 0 } }]),
    vertexShader: /* glsl */`
      attribute float aU; varying vec3 vC; varying float vU;
      #include <common>
      #include <fog_pars_vertex>
      void main() { vC = color; vU = aU; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uHype, uI, uWinK; uniform vec3 uWin; varying vec3 vC; varying float vU;
      #include <common>
      #include <fog_pars_fragment>
      void main() {
        float slow = 0.75 + 0.25 * sin(vU * 40.0 - uTime * 1.2);
        float chase = smoothstep(0.6, 1.0, sin(vU * 160.0 - uTime * 14.0));
        float k = mix(slow, 0.55 + 0.9 * chase, uHype);
        vec3 c = mix(vC, uWin, uWinK * (0.6 + 0.4 * sin(vU * 90.0 - uTime * 6.0)));
        gl_FragColor = vec4(c * uI * k, 1.0);
        #include <fog_fragment>
      }`,
    vertexColors: true, fog: true, toneMapped: false,
  });
}
