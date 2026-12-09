/**
 * Island terrain per archipelago: Sky Archipelago islands float on tapered rock roots over the cloud sea, Desert Ruins
 * Mesa islands are sandstone mesas with strata bands rising from the canyon floor, Frozen Peaks Citadel islands are
 * snow capped plateaus on mountain shoulders rising from the ice sea. Local space: island centre at (0, 0, 0) on its
 * surface height (the group is placed at x, y, z), so a collapse just moves the group.
 */
import * as THREE from 'three';
import type { SiIsland, SiMapKind } from '@vortrix/sim';
import { loft, ringNoise, topDisc, type Parts } from './geoKit';
import type { IsleLook } from './looks';

const c = (h: string) => new THREE.Color(h);

export function islandTerrain(parts: Parts, isl: SiIsland, kind: SiMapKind, look: IsleLook, rnd: () => number, seaY: number) {
  const r = isl.r;
  const seg = Math.max(18, Math.min(48, Math.round(r * 1.2)));
  const noise = ringNoise(rnd, 5);
  const amp = 0.07;
  const top = c(look.top), rim = c(look.topRim);
  if (isl.role === 'core' || isl.role === 'vault') top.lerp(c(look.stone), 0.18);
  parts.raw(topDisc(r * 1.02, 0, seg, noise, amp, top, rim));
  const C = look.cliff.map(c);
  const depth = isl.y - seaY;
  let rings: { r: number; y: number; color: THREE.Color; noise: number }[];
  if (kind === 'sky-archipelago') {
    const d = r * 1.1 + 18;
    rings = [
      { r: r * 1.02, y: 0, color: rim, noise: amp },
      { r: r * 1.04, y: -0.9, color: c('#4f8f3c'), noise: amp },
      { r: r * 0.98, y: -2.6, color: C[0], noise: amp * 1.2 },
      { r: r * 0.86, y: -d * 0.22, color: C[1], noise: 0.12 },
      { r: r * 0.66, y: -d * 0.45, color: C[2], noise: 0.16 },
      { r: r * 0.4, y: -d * 0.7, color: C[3], noise: 0.2 },
      { r: r * 0.16, y: -d * 0.9, color: c(look.tip), noise: 0.25 },
      { r: 0.3, y: -d, color: c(look.tip), noise: 0 },
    ];
  } else if (kind === 'desert-mesa') {
    rings = [{ r: r * 1.02, y: 0, color: rim, noise: amp }];
    const bands = 7;
    for (let k = 1; k <= bands; k++) {
      const f = k / bands, y = -depth * Math.pow(f, 1.15);
      rings.push({ r: r * (1.03 + f * f * 0.32) * (k % 2 ? 1.0 : 0.985), y, color: C[k % C.length].clone().multiplyScalar(0.95 + (k % 3) * 0.05), noise: amp + f * 0.08 });
    }
    rings.push({ r: r * 1.55, y: -depth - 2, color: c(look.tip), noise: 0.18 });
  } else {
    const snow = c('#c2cfdd');
    rings = [
      { r: r * 1.02, y: 0, color: rim, noise: amp },
      { r: r * 1.06, y: -1.4, color: snow, noise: amp * 1.3 },
      { r: r * 1.12, y: -5, color: c('#b8c6d6'), noise: 0.1 },
      { r: r * 1.24, y: -depth * 0.28, color: C[0], noise: 0.14 },
      { r: r * 1.45, y: -depth * 0.55, color: C[1], noise: 0.18 },
      { r: r * 1.7, y: -depth * 0.8, color: C[2], noise: 0.2 },
      { r: r * 1.95, y: -depth - 2, color: C[3], noise: 0.22 },
    ];
  }
  parts.raw(loft(rings, seg, noise));
}

/** stone plaza ring and path cross on the core / vault islands (flat, just above the surface) */
export function plaza(parts: Parts, isl: SiIsland, look: IsleLook) {
  if (isl.role !== 'core' && isl.role !== 'vault') return;
  const r = isl.r;
  const ring = new THREE.RingGeometry(r * 0.34, r * 0.42, 40, 1);
  ring.rotateX(-Math.PI / 2);
  parts.add(ring, look.stone, 0, 0.18, 0);
  const inner = new THREE.CircleGeometry(r * 0.12, 24);
  inner.rotateX(-Math.PI / 2);
  parts.add(inner, look.ruin, 0, 0.2, 0);
}
