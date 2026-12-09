/**
 * Island props from the map: rocks, pillars, crystals, walls, ruins (three walls round a spot) and climbable
 * watchtowers, styled per archipelago, plus seeded low decor (rocks, ruin stubs, lamps) that keeps clear of cover,
 * chests and towers. Solid parts go into the island's merged terrain geometry, glowing parts into its glow geometry.
 */
import type { SiIsland, SiMapKind, SiTower } from '@vortrix/sim';
import type { ChestInfo, CoverInfo } from './boards';
import { PRIM, type Parts } from './geoKit';
import type { IsleLook } from './looks';

export function coverProps(solid: Parts, glow: Parts, isl: SiIsland, cover: CoverInfo[], kind: SiMapKind, look: IsleLook, rnd: () => number) {
  for (const cv of cover) {
    if (cv.kind === 'tower') continue;
    const x = cv.x - isl.x, z = cv.z - isl.z, y = cv.y - isl.y, h = cv.h;
    const r = cv.r ?? 0;
    switch (cv.kind) {
      case 'rock': {
        const col = look.cliff[1 + Math.floor(rnd() * 2)];
        solid.add(PRIM.rock(), col, x, y + h * 0.4, z, rnd() * 6, r * 2.1, h * 1.15, r * 2.1, 0, 0, 0.18, rnd);
        if (kind === 'frozen-citadel') solid.add(PRIM.rock(), '#c8d4e2', x, y + h * 0.82, z, rnd() * 6, r * 1.6, h * 0.35, r * 1.6);
        if (kind === 'sky-archipelago' && rnd() < 0.5) solid.add(PRIM.rock(), '#5a9a44', x, y + h * 0.75, z, rnd() * 6, r * 1.7, h * 0.3, r * 1.7);
        break;
      }
      case 'pillar': {
        solid.add(PRIM.cyl(kind === 'desert-mesa' ? 10 : 8), look.ruin, x, y + h / 2, z, 0, r * 2, h, r * 2);
        solid.add(PRIM.box(), look.stone, x, y + h + 0.25, z, rnd() * 3, r * 2.6, 0.5, r * 2.6);
        solid.add(PRIM.box(), look.stone, x, y + 0.25, z, 0, r * 2.5, 0.5, r * 2.5);
        break;
      }
      case 'crystal': {
        solid.add(PRIM.rock(), look.cliff[2], x, y + 0.4, z, rnd() * 6, r * 2, 1, r * 2);
        glow.add(PRIM.oct(), look.crystal, x, y + h * 0.55, z, rnd() * 6, r * 1.2, h * 1.1, r * 1.2, 0, (rnd() - 0.5) * 0.4);
        glow.add(PRIM.oct(), look.crystal, x + r * 0.6, y + h * 0.3, z - r * 0.4, rnd() * 6, r * 0.6, h * 0.55, r * 0.6, 0.3, 0.2);
        break;
      }
      case 'wall': case 'ruin': {
        const w = cv.w ?? 4, d = cv.d ?? 1, ry = -(cv.rot ?? 0);
        const col = cv.kind === 'ruin' ? look.ruin : look.stone;
        if (cv.kind === 'ruin') {
          // broken top: two blocks of different height
          solid.add(PRIM.box(), col, x, y + h * 0.45, z, ry, w, h * 0.9, d, 0, 0, 0.1, rnd);
          const s = (rnd() - 0.5) * w * 0.5, cs = Math.cos(ry), sn = -Math.sin(ry);
          solid.add(PRIM.box(), col, x + cs * s, y + h * 0.95, z + sn * s, ry, w * 0.45, h * 0.2, d * 1.05);
          solid.add(PRIM.rock(), look.cliff[0], x + cs * w * 0.6, y + 0.3, z + sn * w * 0.6, rnd() * 6, 1.2, 0.7, 1.0);
        } else {
          solid.add(PRIM.box(), col, x, y + h / 2, z, ry, w, h, d, 0, 0, 0.08, rnd);
          solid.add(PRIM.box(), look.accent, x, y + h + 0.08, z, ry, w * 1.02, 0.16, d * 1.1);
        }
        break;
      }
    }
  }
}

export function tower(solid: Parts, glow: Parts, isl: SiIsland, t: SiTower, kind: SiMapKind, look: IsleLook) {
  const x = t.x - isl.x, z = t.z - isl.z, y = t.y - isl.y, h = t.h, r = t.r;
  if (kind === 'sky-archipelago') {
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2, lx = x + Math.cos(a) * r * 0.8, lz = z + Math.sin(a) * r * 0.8;
      solid.add(PRIM.box(), look.wood, lx, y + h / 2, lz, a, 0.5, h, 0.5);
    }
    for (let k = 1; k <= 3; k++) solid.add(PRIM.cyl(4), look.wood, x, y + (h * k) / 4, z, Math.PI / 4, r * 2.1, 0.25, r * 2.1);
    solid.add(PRIM.cyl(8), look.wood, x, y + h - 0.2, z, 0, r * 2.4, 0.4, r * 2.4);
    solid.add(PRIM.cone(8), look.accent, x, y + h + 3.4, z, 0, r * 2.9, 2.4, r * 2.9);
    for (let k = 0; k < 4; k++) { const a = (k * Math.PI) / 2; solid.add(PRIM.box(), look.wood, x + Math.cos(a) * r * 1.1, y + h + 1, z + Math.sin(a) * r * 1.1, a, 0.25, 2, 0.25); }
    glow.add(PRIM.ico(), look.accent2, x, y + h + 1.3, z, 0, 0.8, 0.8, 0.8);
  } else if (kind === 'desert-mesa') {
    solid.add(PRIM.cyl(10), look.ruin, x, y + h / 2, z, 0, r * 2, h, r * 2);
    solid.add(PRIM.cyl(10), look.stone, x, y + h - 0.3, z, 0, r * 2.5, 0.6, r * 2.5);
    for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4; solid.add(PRIM.box(), look.ruin, x + Math.cos(a) * r * 1.1, y + h + 0.5, z + Math.sin(a) * r * 1.1, -a, 0.8, 1, 0.6); }
    for (let k = 0; k < 3; k++) solid.add(PRIM.box(), look.cliff[1], x, y + (h * (k + 1)) / 4, z, (k * Math.PI) / 3, r * 2.06, 0.35, r * 2.06);
    glow.add(PRIM.box(), look.accent, x, y + h + 1.6, z, 0, 0.3, 1.2, 0.3);
  } else {
    solid.add(PRIM.cyl(6), look.cliff[1], x, y + h / 2, z, 0, r * 1.8, h, r * 1.8);
    solid.add(PRIM.cyl(6), look.stone, x, y + h - 0.25, z, 0, r * 2.4, 0.5, r * 2.4);
    glow.add(PRIM.oct(), look.crystal, x, y + h + 2.2, z, 0.3, 1.4, 3.2, 1.4);
    for (let k = 0; k < 6; k++) { const a = (k * Math.PI) / 3; glow.add(PRIM.box(), look.crystal, x + Math.cos(a) * r * 0.9, y + h * 0.5, z + Math.sin(a) * r * 0.9, -a, 0.12, h * 0.8, 0.12); }
  }
}

/** seeded decor clear of the cover, chests and towers (low rocks, ruin stubs, lamps; no trees) */
export function decor(solid: Parts, glow: Parts, isl: SiIsland, kind: SiMapKind, look: IsleLook, rnd: () => number, avoid: { x: number; z: number; r: number }[], low: boolean) {
  const want = Math.round((isl.r * isl.r) / (low ? 420 : 80));
  let placed = 0;
  for (let tries = 0; tries < want * 4 && placed < want; tries++) {
    const a = rnd() * Math.PI * 2, d = isl.r * (0.25 + 0.7 * Math.sqrt(rnd()));
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (avoid.some((o) => Math.hypot(o.x - isl.x - x, o.z - isl.z - z) < o.r + 3.5)) continue;
    placed++;
    const s = 0.55 + rnd() * 0.5;
    // low decor only (no trees or tall foliage, they hide the agents): rocks, broken ruin stubs and small lamps
    const pick = rnd();
    if (pick < 0.45) solid.add(PRIM.rock(), look.cliff[0], x, 0.4 * s, z, rnd() * 6, 2 * s, 1 * s, 1.6 * s);
    else if (pick < 0.75) {
      const a = rnd() * Math.PI;
      solid.add(PRIM.box(), look.ruin, x, 0.5 * s, z, a, 2.4 * s, 1 * s, 0.7 * s);
      solid.add(PRIM.box(), look.ruin, x + Math.cos(a) * 0.4 * s, 1.15 * s, z - Math.sin(a) * 0.4 * s, a + 0.2, 1 * s, 0.4 * s, 0.6 * s);
    } else {
      solid.add(PRIM.cyl(6), look.stone, x, 0.15, z, 0, 0.9 * s, 0.3, 0.9 * s);
      solid.add(PRIM.cyl(5), look.wood, x, 0.9 * s, z, 0, 0.18 * s, 1.6 * s, 0.18 * s);
      if (kind === 'frozen-citadel') glow.add(PRIM.cone(5), look.crystal, x, 2 * s, z, rnd() * 3, 0.5 * s, 0.9 * s, 0.5 * s);
      else glow.add(PRIM.oct(), look.crystal, x, 1.9 * s, z, rnd() * 3, 0.4 * s, 0.5 * s, 0.4 * s);
    }
  }
}

export function avoidList(isl: SiIsland, cover: CoverInfo[], chests: ChestInfo[], towers: SiTower[]) {
  const out: { x: number; z: number; r: number }[] = [];
  for (const c of cover) if (c.island === isl.id) out.push({ x: c.x, z: c.z, r: Math.max(c.r ?? 0, (c.w ?? 0) / 2) + 1 });
  for (const c of chests) if (c.island === isl.id) out.push({ x: c.x, z: c.z, r: 2 });
  for (const t of towers) if (t.island === isl.id) out.push({ x: t.x, z: t.z, r: t.r + 2 });
  return out;
}
