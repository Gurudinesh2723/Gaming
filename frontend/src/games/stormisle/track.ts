/**
 * Storm Isle event tracker: the world state the frames do not carry (opened chests, caches, collapsed and warned
 * islands, supply drops, the vault, smokes, the killfeed), rebuilt incrementally from `eventsUntilNow()` so live,
 * replay, pause and seek always agree. A backwards seek rebuilds from scratch. No three.js (HUD safe).
 */
import type { GameEvent } from '@vortrix/sim';
import type { GameSource } from '../common/source';
import type { StormSet } from './boards';

export interface Kill { t: number; slot: number; by: number; w: number; cause: string; board: number; bounty: boolean; left: number }
export interface Smoke { board: number; x: number; z: number; y: number; r: number; t: number; until: number }
export interface Cache { board: number; id: number; x: number; z: number; y: number }
export interface BoardTrack {
  opened: Map<number, number>;
  collapsed: Map<number, number>;
  warned: Map<number, number>;
  supplyAnnounced: Map<number, { x: number; z: number; y: number; land: number; t: number }>;
  supplyLanded: Map<number, number>;
  vault: number | null;
  bounty: number;
  storm: { phase: number; closing: boolean; t: number } | null;
  caches: Cache[];
  cut: number | null;
}

const newBoard = (): BoardTrack => ({ opened: new Map(), collapsed: new Map(), warned: new Map(), supplyAnnounced: new Map(), supplyLanded: new Map(), vault: null, bounty: -1, storm: null, caches: [], cut: null });

export class Tracker {
  boards: BoardTrack[] = [];
  kills: Kill[] = [];
  smokes: Smoke[] = [];
  /** slot to elimination time */
  downAt = new Map<number, number>();
  winner = -1;
  winT = -1;
  /** carried item counts per slot (index 1 med kit, 2 shield cell, 3 smoke, 4 grapple, 5 scanner), from loot and use events */
  items = new Map<number, number[]>();
  /** bumped whenever something changed (cheap change detection for meshes and HUD) */
  version = 0;
  private cursor = 0;
  private first: GameEvent | null = null;

  constructor(private set: StormSet) { this.reset(); }

  private reset() {
    this.boards = this.set.boards.map(() => newBoard());
    if (!this.boards.length) this.boards.push(newBoard());
    this.kills = []; this.smokes = []; this.downAt.clear(); this.items.clear(); this.winner = -1; this.winT = -1; this.cursor = 0; this.version++;
    // live late join: seed from the live state snapshot
    this.set.boards.forEach((b, i) => {
      const T = this.boards[i];
      for (const id of b.opened ?? []) T.opened.set(id, -99);
      // replays carry every collapse of the match (future ones too): only a live snapshot seeds them
      if ('status' in b) for (const c of b.collapsed ?? []) T.collapsed.set(c.island, c.t);
      for (const c of b.caches ?? []) T.caches.push({ board: i, id: c.id, x: c.x, z: c.z, y: c.y });
    });
  }

  sync(source: GameSource) {
    const evs = source.eventsUntilNow();
    if (evs.length < this.cursor || (evs.length && this.first && evs[0] !== this.first)) this.reset();
    this.first = evs[0] ?? null;
    if (this.cursor === evs.length) return;
    for (let k = this.cursor; k < evs.length; k++) this.apply(evs[k]);
    this.cursor = evs.length;
    this.version++;
  }

  private bt(b: unknown) { return this.boards[Number(b) | 0] ?? this.boards[0]; }

  private inv(slot: number) { let v = this.items.get(slot); if (!v) { v = [0, 0, 0, 0, 0, 0]; this.items.set(slot, v); } return v; }
  private use(slot: number, k: number) { const v = this.inv(slot); v[k] = Math.max(0, v[k] - 1); }

  private apply(e: GameEvent) {
    switch (e.type) {
      case 'loot': {
        this.bt(e.board).opened.set(e.id as number, e.t);
        const v = this.inv(e.slot as number);
        for (const [k, n] of (e.items as [number, number][] | undefined) ?? []) if (k >= 1 && k <= 5) v[k] += n;
        break;
      }
      case 'heal': this.use(e.slot as number, e.kind === 'shield' ? 2 : 1); break;
      case 'grapple': this.use(e.slot as number, 4); break;
      case 'scanner': this.use(e.slot as number, 5); break;
      case 'stage': if (Number(e.stage) > 0) this.items.clear(); break;
      case 'cache': this.bt(e.board).caches.push({ board: e.board as number, id: e.id as number, x: e.x as number, z: e.z as number, y: e.y as number }); break;
      case 'island_warn': this.bt(e.board).warned.set(e.island as number, e.at as number); break;
      case 'island_collapse': this.bt(e.board).collapsed.set(e.island as number, e.t); break;
      case 'supply': this.bt(e.board).supplyAnnounced.set(e.id as number, { x: e.x as number, z: e.z as number, y: e.y as number, land: e.land as number, t: e.t }); break;
      case 'supply_land': this.bt(e.board).supplyLanded.set(e.id as number, e.t); break;
      case 'vault': this.bt(e.board).vault = e.t; break;
      case 'bounty': this.bt(e.board).bounty = e.slot as number; break;
      case 'bounty_claim': this.bt(e.board).bounty = -1; break;
      case 'storm': this.bt(e.board).storm = { phase: e.phase as number, closing: !!e.closing, t: e.t }; break;
      case 'cut': this.bt(e.board).cut = e.t; break;
      case 'smoke': this.use(e.slot as number, 3); this.smokes.push({ board: e.board as number, x: e.x as number, z: e.z as number, y: (e.y as number) ?? 0, r: (e.r as number) ?? 8, t: e.t, until: e.until as number }); break;
      case 'down': {
        const s = e.slot as number;
        this.downAt.set(s, e.t);
        this.kills.push({ t: e.t, slot: s, by: (e.by as number) ?? -1, w: (e.w as number) ?? -1, cause: String(e.cause ?? 'shot'), board: e.board as number, bounty: !!e.bounty, left: (e.left as number) ?? 0 });
        const T = this.bt(e.board);
        if (T.bounty === s) T.bounty = -1;
        break;
      }
      case 'win': this.winner = e.slot as number; this.winT = e.t; break;
    }
  }
}
