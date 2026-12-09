/**
 * ProxPlay Chess pieces: an original sculpted set built procedurally (lathe bodies + extruded knight head),
 * each piece split in two geometries: the BODY (lit material in the player's finish) and the CORE (emissive accent:
 * hover ring at the base, collar band and crown details) so the glow blooms in the owner's colour.
 * Units: one board square = 1. Pieces stand on y = 0.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type PieceType = 1 | 2 | 3 | 4 | 5 | 6;
export interface PieceGeo { body: THREE.BufferGeometry; core: THREE.BufferGeometry; height: number }

const V = (r: number, y: number) => new THREE.Vector2(r, y);
function arc(cy: number, r: number, from: number, to: number, n: number, sy = 1): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  for (let i = 0; i <= n; i++) { const a = from + ((to - from) * i) / n; out.push(V(Math.max(0.0005, Math.cos(a) * r), cy + Math.sin(a) * r * sy)); }
  return out;
}
const BASE = (w: number) => [V(0, 0), V(w, 0), V(w + 0.01, 0.035), V(w - 0.02, 0.075), V(w - 0.07, 0.1), V(w - 0.09, 0.13)];

function lathe(pts: THREE.Vector2[], seg: number) {
  const g = new THREE.LatheGeometry(pts, seg);
  g.deleteAttribute('uv');
  return g;
}
function ring(y: number, r: number, tube: number, seg: number, tilt = 0) {
  const g = new THREE.TorusGeometry(r, tube, 6, Math.max(12, seg * 2));
  g.rotateX(Math.PI / 2);
  if (tilt) g.rotateZ(tilt);
  g.translate(0, y, 0);
  g.deleteAttribute('uv');
  return g;
}
function box(w: number, h: number, d: number, x: number, y: number, z: number, ry = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  g.deleteAttribute('uv');
  return g;
}
function sphere(r: number, x: number, y: number, z: number, d = 1) {
  const g = new THREE.IcosahedronGeometry(r, d);
  g.translate(x, y, z);
  g.deleteAttribute('uv');
  return g;
}
const merge = (gs: THREE.BufferGeometry[]) => {
  const ng = gs.map((g) => (g.index ? g.toNonIndexed() : g));
  for (const g of ng) for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const m = mergeGeometries(ng)!;
  m.computeBoundingSphere();
  return m;
};

/** Faceted (low segment) or smooth bodies. */
export function buildPieces(faceted: boolean): Record<PieceType, PieceGeo> {
  const seg = faceted ? 8 : 30;
  const out = {} as Record<PieceType, PieceGeo>;

  // ---- pawn: hover base, tapered stem, collar disc, orb head
  out[1] = {
    height: 0.6,
    body: merge([lathe([...BASE(0.29), V(0.15, 0.26), V(0.12, 0.31), V(0.19, 0.33), V(0.19, 0.355), V(0.1, 0.375), ...arc(0.47, 0.115, -Math.PI / 2.6, Math.PI / 2, 8)], seg)]),
    core: merge([ring(0.02, 0.28, 0.012, seg), ring(0.345, 0.19, 0.012, seg)]),
  };

  // ---- rook: tower with a split crown of four blocks and a light slot ring
  {
    const body = lathe([...BASE(0.31), V(0.19, 0.45), V(0.25, 0.49), V(0.25, 0.56), V(0.2, 0.56), V(0.2, 0.52), V(0.0005, 0.52)], seg);
    const blocks = [0, 1, 2, 3].map((k) => box(0.13, 0.12, 0.09, Math.cos(k * Math.PI / 2 + Math.PI / 4) * 0.18, 0.62, Math.sin(k * Math.PI / 2 + Math.PI / 4) * 0.18, -(k * Math.PI / 2 + Math.PI / 4)));
    out[4] = { height: 0.7, body: merge([body, ...blocks]), core: merge([ring(0.02, 0.3, 0.012, seg), ring(0.5, 0.245, 0.013, seg), ring(0.3, 0.205, 0.008, seg)]) };
  }

  // ---- bishop: slim body, elongated mitre with a slanted light visor
  out[3] = {
    height: 0.86,
    body: merge([
      lathe([...BASE(0.29), V(0.12, 0.42), V(0.19, 0.46), V(0.19, 0.49), V(0.1, 0.51), ...arc(0.645, 0.13, -Math.PI / 2.2, Math.PI / 2, 10, 1.3)], seg),
      sphere(0.04, 0, 0.84, 0),
    ]),
    core: merge([ring(0.02, 0.28, 0.012, seg), ring(0.475, 0.19, 0.011, seg), ring(0.66, 0.128, 0.012, seg, 0.6)]),
  };

  // ---- queen: tall waist, flared crown with eight beads, crown orb
  {
    const body = lathe([...BASE(0.32), V(0.13, 0.55), V(0.22, 0.6), V(0.22, 0.63), V(0.14, 0.65), V(0.2, 0.8), V(0.16, 0.83), V(0.0005, 0.85)], seg);
    const beads = Array.from({ length: 8 }, (_, k) => sphere(0.034, Math.cos((k * Math.PI) / 4) * 0.185, 0.83, Math.sin((k * Math.PI) / 4) * 0.185, 0));
    out[5] = { height: 0.98, body: merge([body, sphere(0.055, 0, 0.92, 0)]), core: merge([ring(0.02, 0.31, 0.012, seg), ring(0.615, 0.22, 0.013, seg), ...beads]) };
  }

  // ---- king: tallest, broad collar, crown cap and a light cross
  {
    const body = lathe([...BASE(0.33), V(0.14, 0.6), V(0.23, 0.65), V(0.23, 0.68), V(0.15, 0.7), V(0.21, 0.86), V(0.17, 0.885), V(0.0005, 0.9)], seg);
    out[6] = {
      height: 1.1,
      body: merge([body, box(0.07, 0.06, 0.07, 0, 0.92, 0)]),
      core: merge([ring(0.02, 0.32, 0.012, seg), ring(0.665, 0.235, 0.014, seg), box(0.055, 0.2, 0.055, 0, 1.02, 0), box(0.17, 0.05, 0.055, 0, 1.04, 0)]),
    };
  }

  // ---- knight: lathe base + extruded angular head facing +x
  {
    const s = new THREE.Shape();
    const P: [number, number][] = [[-0.17, 0.13], [0.15, 0.13], [0.11, 0.3], [0.2, 0.4], [0.25, 0.47], [0.23, 0.54], [0.09, 0.53], [0.06, 0.63], [0.015, 0.74], [-0.04, 0.64], [-0.13, 0.61], [-0.19, 0.5], [-0.2, 0.32]];
    s.moveTo(P[0][0], P[0][1]);
    for (const [x, y] of P.slice(1)) s.lineTo(x, y);
    s.closePath();
    const head = new THREE.ExtrudeGeometry(s, { depth: 0.15, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.022, bevelSegments: 1, steps: 1 });
    head.translate(0, 0, -0.075);
    head.deleteAttribute('uv');
    const base = lathe([...BASE(0.3), V(0.17, 0.16), V(0.0005, 0.16)], seg);
    const mane = box(0.035, 0.34, 0.06, -0.165, 0.47, 0, 0);
    const eyes = [box(0.05, 0.025, 0.02, 0.12, 0.5, 0.1), box(0.05, 0.025, 0.02, 0.12, 0.5, -0.1)];
    out[2] = { height: 0.78, body: merge([base, head]), core: merge([ring(0.02, 0.29, 0.012, seg), ring(0.15, 0.2, 0.011, seg), mane, ...eyes]) };
  }
  return out;
}

/** finish per loadout style; `dark` = the black side's variant */
export function bodyMaterial(style: string, dark: boolean): THREE.MeshPhysicalMaterial {
  const F: Record<string, [string, string, number, number, number]> = {
    //            light      dark       rough metal clearcoat
    nova: ['#EEF3FA', '#1A2130', 0.28, 0.25, 1],
    monolith: ['#D7DBE2', '#0E1016', 0.55, 0.35, 0.2],
    prism: ['#DDF3FF', '#2B1F4A', 0.08, 0.1, 1],
    forge: ['#E8C98E', '#3B2216', 0.32, 0.9, 0.4],
  };
  const f = F[style] ?? F.nova;
  const m = new THREE.MeshPhysicalMaterial({
    color: dark ? f[1] : f[0], roughness: f[2], metalness: dark ? Math.max(f[3], 0.45) : f[3], clearcoat: f[4], clearcoatRoughness: 0.25,
    flatShading: style === 'monolith', envMapIntensity: dark ? 1.1 : 0.9,
  });
  if (style === 'prism') { m.transparent = true; m.opacity = dark ? 0.82 : 0.7; m.depthWrite = true; m.emissive.set(dark ? '#3a2a6a' : '#5aa8ff'); m.emissiveIntensity = 0.12; }
  return m;
}
export const isFaceted = (style: string) => style === 'monolith';
