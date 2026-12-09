/** Stackdown frame readers, interpolation (all fields discrete) and the shared "director view" toggle. No three.js. */
import { useEffect, useState } from 'react';
import type { FrameLerp, GameSource } from '../common/source';

/** mirrors packages/sim stackdown/types.ts */
export const SD_STRIDE = 4;
export const SDF = { HandCount: 0, CalledLast: 1, Active: 2, Place: 3 } as const;
export const SDG = { Direction: 0, Color: 1, TopCard: 2, DrawPile: 3, DiscardSize: 4, Turn: 5, Phase: 6 } as const;
export const SD_COLOR_IDS = ['blue', 'orange', 'green', 'gold'] as const;
export const SD_COLOR_LABEL: Record<string, string> = { blue: 'Volt Blue', orange: 'Molten Orange', green: 'Emerald', gold: 'Gold' };
export const SD_COLOR_HEXES: Record<string, string> = { blue: '#2478FF', orange: '#FF632D', green: '#19C37D', gold: '#E8B931' };

export const stackdownLerp: FrameLerp = (a, b, u, out) => {
  const src = u < 0.999 ? a : b;
  const n = src.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = src[i];
};

export const sdField = (f: number[], slot: number, k: number) => f[slot * SD_STRIDE + k] ?? 0;
export const sdGlobal = (f: number[], n: number, k: number) => f[n * SD_STRIDE + k] ?? 0;

const SEAT_ACCENTS = ['#2478FF', '#FF632D', '#19C37D', '#E8B931', '#B07CFF', '#F5F7FA'];
export function accentOf(loadout: unknown, slot: number): string {
  const a = (loadout as { accent?: string } | null)?.accent;
  return typeof a === 'string' && /^#[0-9a-fA-F]{6}$/.test(a) ? a : SEAT_ACCENTS[slot % SEAT_ACCENTS.length];
}
export function backOf(loadout: unknown): string {
  const b = (loadout as { cardBack?: string } | null)?.cardBack;
  return typeof b === 'string' ? b : 'obsidian';
}

/** slot at each seat position (clockwise). Replays carry `extra.seats`; live falls back to slot order. */
export function seatsOf(source: GameSource): number[] {
  const n = source.participants.length;
  const s = source.extra?.seats;
  if (Array.isArray(s) && s.length === n && s.every((x) => Number.isInteger(x))) return s as number[];
  return Array.from({ length: n }, (_, i) => i);
}

type HandSnap = { t: number; hands: number[][] };
/** Hands (card indices per slot) at time t, replay only. */
export function handsAt(source: GameSource, t: number): number[][] | null {
  if (source.live) return null;
  const hs = source.extra?.hands as HandSnap[] | undefined;
  if (!Array.isArray(hs) || !hs.length) return null;
  let lo = 0, hi = hs.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (hs[m].t <= t + 1e-6) lo = m + 1; else hi = m; }
  return lo > 0 ? hs[lo - 1].hands : null;
}
export const hasHands = (source: GameSource) => !source.live && Array.isArray(source.extra?.hands) && (source.extra!.hands as unknown[]).length > 0;

/* ---------------------------------------------------------------- director view (shared by HUD button and 3D stage) */
const director = new WeakMap<object, boolean>();
const subs = new Set<() => void>();
export const getDirector = (s: GameSource) => !s.live && !!director.get(s);
export function setDirector(s: GameSource, on: boolean) { director.set(s, on); subs.forEach((f) => f()); }
export function useDirector(s: GameSource): [boolean, (on: boolean) => void] {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return [getDirector(s), (on) => setDirector(s, on)];
}
