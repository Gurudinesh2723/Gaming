/** Quad Drop frame readers, interpolation (discrete) and side colours. No three.js. */
import type { FrameLerp, GameSource } from '../common/source';

/** mirrors packages/sim quaddrop/types.ts */
export const QD_STRIDE = 5;
export const QDF = { Active: 0, PopsLeft: 1, Place: 2, Threes: 3, Discs: 4 } as const;
export const QD_GLOBAL = 6;
export const QDG = { Phase: 0, Turn: 1, Cols: 2, Rows: 3, LastCol: 4, LastKind: 5 } as const;
export const QD_EMPTY = -1;
export const QD_BLOCKER = -2;

export const quadDropLerp: FrameLerp = (a, b, u, out) => {
  const src = u < 0.999 ? a : b;
  const n = src.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = src[i];
};

export const qdField = (f: number[], slot: number, k: number) => f[slot * QD_STRIDE + k] ?? 0;
export const qdGlobal = (f: number[], n: number, k: number) => f[n * QD_STRIDE + k] ?? 0;
export function qdDims(f: number[], n: number): { cols: number; rows: number } | null {
  const cols = qdGlobal(f, n, QDG.Cols), rows = qdGlobal(f, n, QDG.Rows);
  if (!cols || !rows || f.length < n * QD_STRIDE + QD_GLOBAL + cols * rows) return null;
  return { cols, rows };
}
/** cell value (slot, QD_EMPTY or QD_BLOCKER); row 0 = floor */
export const qdCell = (f: number[], n: number, cols: number, c: number, r: number) => f[n * QD_STRIDE + QD_GLOBAL + r * cols + c];

const FALLBACK = ['#22D3EE', '#FF4FA3', '#FFC53D', '#7CFF6B', '#A78BFA', '#FF7A45'];
const hexRgb = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const dist = (a: string, b: string) => { const x = hexRgb(a), y = hexRgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
function lighten(h: string, k: number) {
  const [r, g, b] = hexRgb(h);
  const f = (v: number) => Math.round(v + (255 - v) * k).toString(16).padStart(2, '0');
  return `#${f(r)}${f(g)}${f(b)}`;
}
const okHex = (x: unknown): x is string => typeof x === 'string' && /^#[0-9a-fA-F]{6}$/.test(x);

/** Disc colour per slot: loadout colour, made distinct between sides; 2v2 partners share their side colour (partner lighter). */
export function sideColors(source: GameSource): string[] {
  const ps = source.participants;
  const teams = [...new Set(ps.map((p) => p.team))];
  const teamCol: string[] = [];
  for (const t of teams) {
    const first = ps.findIndex((p) => p.team === t);
    let c = okHex((ps[first]?.loadout as { color?: unknown } | null)?.color) ? String((ps[first].loadout as { color: string }).color) : FALLBACK[t % FALLBACK.length];
    for (let k = 0; teamCol.some((o) => dist(o, c) < 90) && k < FALLBACK.length; k++) c = FALLBACK[(t + k + 1) % FALLBACK.length];
    teamCol.push(c);
  }
  return ps.map((p, i) => {
    const base = teamCol[teams.indexOf(p.team)];
    const firstOfTeam = ps.findIndex((q) => q.team === p.team) === i;
    return firstOfTeam ? base : lighten(base, 0.35);
  });
}
export function styleOf(loadout: unknown): 'prism' | 'core' | 'ring' | 'nova' {
  const s = (loadout as { style?: string } | null)?.style;
  return s === 'core' || s === 'ring' || s === 'nova' ? s : 'prism';
}

/** turn order (slots). Replays carry `extra.seats`; live init carries `seats` too. */
export function orderOf(source: GameSource): number[] {
  const n = source.participants.length;
  const s = source.extra?.seats;
  if (Array.isArray(s) && s.length === n && s.every((x) => Number.isInteger(x))) return s as number[];
  for (const e of source.eventsUntilNow()) if (e.type === 'setup' && Array.isArray(e.order)) return e.order as number[];
  return Array.from({ length: n }, (_, i) => i);
}
