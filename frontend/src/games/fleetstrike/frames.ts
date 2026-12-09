/**
 * Fleet Strike frame readers, grid layout and the public board state rebuilt from events (no three.js).
 * Live viewers only ever get shot results and sunk ships; whole fleets appear with the final `reveal` event.
 */
import { useEffect, useState } from 'react';
import type { GameEvent } from '@vortrix/sim';
import type { FrameLerp, GameSource } from '../common/source';

/** mirrors packages/sim fleetstrike/types.ts */
export const FS_STRIDE = 8;
export const FSF = { Active: 0, ShipsLeft: 1, CellsLeft: 2, Shots: 3, Hits: 4, Place: 5, Out: 6, Salvo: 7 } as const;
export const FS_GLOBAL = 4;
export const FSG = { Phase: 0, Turn: 1, Size: 2, Deployed: 3 } as const;
export const FS_FLIGHT = 0.7;
export const FS_SHIP_LABEL: Record<string, string> = { titan: 'Titan', lancer: 'Lancer', warden: 'Warden', shade: 'Shade', skiff: 'Skiff' };
export const FS_SHIP_LEN: Record<string, number> = { titan: 5, lancer: 4, warden: 3, shade: 3, skiff: 2 };

export const fleetStrikeLerp: FrameLerp = (a, b, u, out) => {
  const src = u < 0.999 ? a : b;
  const n = src.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = src[i];
};
export const fsField = (f: number[], slot: number, k: number) => f[slot * FS_STRIDE + k] ?? 0;
export const fsGlobal = (f: number[], n: number, k: number) => f[n * FS_STRIDE + k] ?? 0;
export const fsOk = (f: number[], n: number) => f.length >= n * FS_STRIDE + FS_GLOBAL;

const FALLBACK = ['#2EE6D6', '#FF5A5F', '#FFB627', '#8B7BFF', '#5BE37D', '#FF8FD1'];
const hexRgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const dist = (a: string, b: string) => { const x = hexRgb(a), y = hexRgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
const okHex = (x: unknown): x is string => typeof x === 'string' && /^#[0-9a-fA-F]{6}$/.test(x);

/** Fleet colour per slot, made distinct from every earlier slot. */
export function fleetColors(source: GameSource): string[] {
  const out: string[] = [];
  source.participants.forEach((p, i) => {
    let c = okHex((p.loadout as { color?: unknown } | null)?.color) ? String((p.loadout as { color: string }).color) : FALLBACK[i % FALLBACK.length];
    for (let k = 0; out.some((o) => dist(o, c) < 90) && k < FALLBACK.length; k++) c = FALLBACK[(i + k + 1) % FALLBACK.length];
    out.push(c);
  });
  return out;
}
export function hullOf(loadout: unknown): 'stealth' | 'carbon' | 'ivory' | 'ember' {
  const h = (loadout as { hull?: string } | null)?.hull;
  return h === 'carbon' || h === 'ivory' || h === 'ember' ? h : 'stealth';
}

/** turn order (slots) */
export function fsOrder(source: GameSource): number[] {
  const n = source.participants.length;
  const s = source.extra?.seats;
  if (Array.isArray(s) && s.length === n && s.every((x) => Number.isInteger(x))) return s as number[];
  for (const e of source.eventsUntilNow()) if (e.type === 'setup' && Array.isArray(e.order)) return e.order as number[];
  return Array.from({ length: n }, (_, i) => i);
}

export function gridSize(source: GameSource): number {
  const g = source.extra?.grid as { size?: number } | undefined;
  if (g?.size) return g.size;
  for (const e of source.eventsUntilNow()) if (e.type === 'setup') return Number(e.size) || 10;
  return source.participants.length === 2 ? 10 : 8;
}

/** Grid placement on the table, by slot: 1v1 side by side; 4 players in a 2x2 square (2v2: one team per side). */
export function gridLayout(source: GameSource, size: number): { cell: number; span: number; pos: { x: number; z: number }[] } {
  const n = source.participants.length;
  const cell = size >= 10 ? 0.6 : 0.7;
  const span = size * cell;
  const gap = n === 2 ? 2.2 : 1.3;
  const pos: { x: number; z: number }[] = [];
  if (n === 2) {
    const order = fsOrder(source);
    order.forEach((s, k) => (pos[s] = { x: (k === 0 ? -1 : 1) * (span / 2 + gap / 2), z: 0 }));
  } else {
    const teams = [...new Set(source.participants.map((p) => p.team))];
    const twoTeams = teams.length === 2;
    const spots = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    const used = new Set<number>();
    source.participants.forEach((p, s) => {
      let k: number;
      if (twoTeams) {
        const side = teams.indexOf(p.team);
        k = [side === 0 ? 0 : 1, side === 0 ? 2 : 3].find((x) => !used.has(x)) ?? s;
      } else k = s % 4;
      used.add(k);
      const [sx, sz] = spots[k] ?? [0, 0];
      pos[s] = { x: sx * (span / 2 + gap / 2), z: sz * (span / 2 + gap / 2) };
    });
  }
  return { cell, span, pos };
}

/**
 * Events up to now. A live viewer who joined mid match also gets the public shot history from the server's
 * `extra.shotLog` (shot results and knockouts only, never ship positions), merged in front of the streamed events.
 */
const merged = new WeakMap<object, { k: string; out: readonly GameEvent[] }>();
const evKey = (e: GameEvent) => `${e.type}|${e.t}|${String(e.player)}|${String(e.target)}|${String(e.x)}|${String(e.y)}`;
export function fsEvents(source: GameSource): readonly GameEvent[] {
  const evs = source.eventsUntilNow();
  const log = source.live ? (source.extra?.shotLog as GameEvent[] | undefined) : undefined;
  if (!Array.isArray(log) || !log.length) return evs;
  const k = `${evs.length}|${Math.floor(source.t * 4)}`;
  const c = merged.get(source);
  if (c && c.k === k) return c.out;
  // history only: entries already streamed are skipped, entries ahead of the viewer clock arrive as live events
  const seen = new Set(evs.map(evKey));
  const until = Math.min(source.t, evs.length ? evs[0].t : Infinity);
  const pre = log.filter((e) => e.t <= until + 1e-6 && !seen.has(evKey(e)));
  const out = pre.length ? [...pre, ...evs] : evs;
  merged.set(source, { k, out });
  return out;
}

export interface ShotRec { e: GameEvent; impact: number }
/** public board knowledge at time t: cell states per target slot, sunk ships, eliminated, revealed fleets */
export interface BoardState {
  marks: Map<number, Map<number, 'miss' | 'hit' | 'sunk'>>;
  sunk: { player: number; ship: string; cells: [number, number][]; t: number }[];
  out: Set<number>;
  reveal: { player: number; ships: { ship: string; cells: [number, number][]; sunk: boolean }[] }[] | null;
}
export function boardAt(evs: readonly GameEvent[], t: number, size: number): BoardState {
  const st: BoardState = { marks: new Map(), sunk: [], out: new Set(), reveal: null };
  for (const e of evs) {
    if (e.type === 'shot' && e.t + FS_FLIGHT <= t + 1e-6) {
      const tg = Number(e.target);
      if (!st.marks.has(tg)) st.marks.set(tg, new Map());
      const m = st.marks.get(tg)!;
      const r = String(e.result) as 'miss' | 'hit' | 'sunk';
      m.set(Number(e.y) * size + Number(e.x), r === 'miss' ? 'miss' : 'hit');
      if (r === 'sunk') {
        const cells = (e.cells as [number, number][]) ?? [];
        for (const [x, y] of cells) m.set(y * size + x, 'sunk');
        st.sunk.push({ player: tg, ship: String(e.ship), cells, t: e.t + FS_FLIGHT });
      }
    } else if (e.type === 'eliminated') st.out.add(Number(e.player));
    else if (e.type === 'reveal') st.reveal = e.fleets as BoardState['reveal'];
  }
  return st;
}

/* ---------------------------------------------------------------- director view (replays only: shows every fleet) */
const director = new WeakMap<object, boolean>();
const subs = new Set<() => void>();
export const getFsDirector = (s: GameSource) => !s.live && !!director.get(s);
export function setFsDirector(s: GameSource, on: boolean) { director.set(s, on); subs.forEach((f) => f()); }
export function useFsDirector(s: GameSource): [boolean, (on: boolean) => void] {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return [getFsDirector(s), (on) => setFsDirector(s, on)];
}
/** fleets known to a replay (from its final reveal event); null live (never shown before the end) */
export function replayFleets(source: GameSource): BoardState['reveal'] {
  if (source.live) return null;
  const evs = (source as unknown as { replay?: { events?: GameEvent[] } }).replay?.events;
  if (!evs) return null;
  for (let i = evs.length - 1; i >= 0; i--) if (evs[i].type === 'reveal') return evs[i].fleets as BoardState['reveal'];
  return null;
}
