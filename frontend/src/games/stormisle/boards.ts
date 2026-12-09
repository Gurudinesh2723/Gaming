/**
 * Storm Isle board model: the maps, airship lines, storm schedule, supplies and loot of each board, read from the
 * replay (`replay.stormisle`) or the live init (`liveExtra().stormisle`), plus the layout of the boards in the scene
 * (cup100 draws both qualifier lobbies side by side, then the Final Storm alone). No three.js (HUD safe).
 */
import type { SiBridge, SiIsland, SiMapKind, SiTower } from '@vortrix/sim';
import type { GameSource } from '../common/source';

export interface CoverInfo { id: number; kind: string; island: number; x: number; z: number; y: number; h: number; r?: number; w?: number; d?: number; rot?: number }
export interface ChestInfo { id: number; kind: string; island: number; x: number; z: number; y: number; tier: number }
export interface MapInfo {
  kind: SiMapKind; label: string; seed: number; n: number; R: number; finalIsland: number;
  vault: { island: number; x: number; z: number; y: number };
  islands: SiIsland[]; bridges: SiBridge[]; towers: SiTower[]; cover: CoverInfo[]; chests: ChestInfo[];
}
export interface PhaseInfo { k: number; wait: number; close: number; end: number; dps: number; cx: number; cz: number; r: number }
export interface SupplyInfo { id: number; x: number; z: number; y: number; announce: number; land: number }
export interface LootInfo { id: number; kind: string; x: number; z: number; y: number; tier: number; island: number }
export interface BoardInfo {
  board: number; title: string; kind: SiMapKind; slots: number[]; keep: number; t0: number | null; scale: number;
  map: MapInfo;
  airship: { from: [number, number]; to: [number, number]; startRel: number; dur: number; y: number };
  zone: { keys: [number, number, number, number][]; phases: PhaseInfo[]; goRel: number; capRel: number };
  supplies: SupplyInfo[]; vault: { id: number; openRel: number }; loot: LootInfo[];
  collapsed?: { island: number; t: number }[];
  /** live only */
  opened?: number[]; empty?: number[]; caches?: { id: number; x: number; z: number; y: number }[];
  smokes?: { x: number; z: number; r: number; until: number }[];
}
export interface StormSet {
  mode: string; stages: number[][]; titles: string[]; boards: BoardInfo[];
  /** scene offset (x) of each board; stage 0 of the cup puts the lobbies side by side */
  offset: number[];
  /** boards on screen per stage */
  show: number[][];
  /** stadium footprint per stage */
  bounds: { w: number; d: number }[];
  cup: boolean;
}

const cache = new WeakMap<object, StormSet>();

export function stormSetOf(source: GameSource): StormSet {
  const hit = cache.get(source);
  if (hit) return hit;
  const ex = (source.extra ?? {}) as Record<string, unknown>;
  const si = (ex.stormisle ?? {}) as Partial<StormSet>;
  const boards = Array.isArray(si.boards) ? (si.boards as BoardInfo[]) : [];
  const stages = Array.isArray(si.stages) && si.stages.length ? si.stages : [boards.map((_, i) => i)];
  const offset = boards.map(() => 0);
  const bounds: { w: number; d: number }[] = [];
  for (const st of stages) {
    if (st.length === 2) {
      const [a, b] = st.map((k) => boards[k]?.map.R ?? 250);
      const gap = 70;
      offset[st[0]] = -(a + gap / 2);
      offset[st[1]] = b + gap / 2;
      bounds.push({ w: 2 * (a + b) + gap + 60, d: 2 * Math.max(a, b) + 60 });
    } else {
      const R = boards[st[0]]?.map.R ?? 250;
      bounds.push({ w: 2 * R + 60, d: 2 * R + 60 });
    }
  }
  const set: StormSet = { mode: String(si.mode ?? source.modeId), stages, titles: (si.titles as string[]) ?? [], boards, offset, show: stages, bounds, cup: boards.length > 1 };
  cache.set(source, set);
  return set;
}

/** the stage a board belongs to */
export function stageOfBoard(set: StormSet, b: number) { return Math.max(0, set.stages.findIndex((s) => s.includes(b))); }

/** match time when a board starts: from the board export, else the `stage` event */
export function boardT0(set: StormSet, b: number, source: GameSource): number | null {
  const t0 = set.boards[b]?.t0;
  if (typeof t0 === 'number') return t0;
  const evs = source.eventsUntilNow();
  for (const e of evs) if (e.type === 'stage') {
    const list = e.boards as { board: number; t0: number }[] | undefined;
    const hit = list?.find((x) => x.board === b);
    if (hit) return hit.t0;
  }
  return null;
}

/** safe circle at board relative time from the keyframes */
export function zoneAt(info: BoardInfo, rel: number, out: { x: number; z: number; r: number }) {
  const K = info.zone.keys;
  if (!K.length) { out.x = 0; out.z = 0; out.r = info.map.R * 1.12; return out; }
  if (rel <= K[0][0]) { out.x = K[0][1]; out.z = K[0][2]; out.r = K[0][3]; return out; }
  for (let i = 1; i < K.length; i++) {
    if (rel <= K[i][0]) {
      const a = K[i - 1], b = K[i], u = (rel - a[0]) / Math.max(1e-6, b[0] - a[0]);
      out.x = a[1] + (b[1] - a[1]) * u; out.z = a[2] + (b[2] - a[2]) * u; out.r = a[3] + (b[3] - a[3]) * u;
      return out;
    }
  }
  const l = K[K.length - 1];
  out.x = l[1]; out.z = l[2]; out.r = l[3];
  return out;
}
