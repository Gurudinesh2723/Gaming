/**
 * Prism Circuit arena layout: which tracks each stage shows, where every board sits and how big the arena is. Tracks
 * are drawn TRACK_SCALE times their engine units so they dominate the stadium (the crowd and the stands keep their
 * size), the grand final a little bigger still. Boards sit close together so the overview is all track.
 */
import type { PrismKind, PrismStageInfo } from '@vortrix/sim';
import type { GameSource } from '../common/source';
import { TrackShape, variantOf } from './trackShape';

export const TRACK_SCALE = 1.65;
const GRAND = 1.22;
const TAU = Math.PI * 2;

export interface Site { x: number; z: number; r: number; scale: number; yaw: number }
export interface Plan { boards: number; kind: PrismKind; variant: number }

export function plansOf(source: GameSource, stages: PrismStageInfo[], seed: number): Plan[] {
  const mode = source.modeId;
  const p = (stage: number, boards: number, kind: PrismKind): Plan => ({ boards, kind, variant: variantOf(kind, seed, stage) });
  if (mode === 'cup36') return [p(0, 6, 'oval'), p(1, 2, 'eight'), p(2, 1, 'triple')];
  if (mode === 'cup12') return [p(0, 2, 'eight'), p(1, 1, 'triple')];
  return [p(0, 1, stages[0]?.kind ?? 'oval')];
}

const EXT = new Map<string, { hx: number; hz: number; r: number; top: number }>();
export function extOf(kind: PrismKind, variant: number) {
  const key = `${kind}${variant}`;
  let e = EXT.get(key);
  if (!e) {
    const s = new TrackShape(kind, 32, kind === 'eight' ? [8, 9, 24, 25] : [], variant);
    e = { hx: s.hx, hz: s.hz, r: s.radius, top: s.top };
    EXT.set(key, e);
  }
  return e;
}

export function sitesOf(kind: PrismKind, variant: number, boards: number, grand: boolean): Site[] {
  const e = extOf(kind, variant), S = TRACK_SCALE;
  if (boards <= 1) return [{ x: 0, z: 0, r: e.r, scale: S * (grand ? GRAND : 1.08), yaw: 0 }];
  if (boards === 2) { const d = (e.hz + 0.6) * S; return [{ x: 0, z: d, r: e.r, scale: S, yaw: 0 }, { x: 0, z: -d, r: e.r, scale: S, yaw: Math.PI }]; }
  // six heats in a ring around the hub, long axis along the ring
  const Rh = (e.hx * 2 + 1.4) * S;
  return Array.from({ length: boards }, (_, i) => {
    const a = Math.PI / 2 + (i * TAU) / boards;
    return { x: Math.cos(a) * Rh, z: Math.sin(a) * Rh, r: e.r, scale: S, yaw: Math.atan2(Math.cos(a), Math.sin(a)) };
  });
}

/** farthest corner of a board's track box from the arena centre */
export function siteReach(kind: PrismKind, variant: number, s: Site) {
  const e = extOf(kind, variant);
  let m = 0;
  for (const [cx, cz] of [[e.hx, e.hz], [-e.hx, e.hz], [e.hx, -e.hz], [-e.hx, -e.hz]]) {
    const x = (cx * Math.cos(s.yaw) + cz * Math.sin(s.yaw)) * s.scale + s.x, z = (-cx * Math.sin(s.yaw) + cz * Math.cos(s.yaw)) * s.scale + s.z;
    m = Math.max(m, Math.hypot(x, z));
  }
  return m;
}

export function arenaRadius(plans: Plan[], cup: boolean) {
  let A = 0;
  plans.forEach((p, i) => { for (const s of sitesOf(p.kind, p.variant, p.boards, cup && i === plans.length - 1)) A = Math.max(A, siteReach(p.kind, p.variant, s)); });
  return A + 3;
}
