/**
 * STORM ISLE authoritative world: one or several boards (maps) in one match, fixed 10 Hz physics, seeded randomness
 * only. Every agent acts from its current plan (external or the built in driver); the world never reads anything else.
 * Performance: a per board agent grid (16 m cells) for neighbours and sight, a static geometry grid for cover / line of
 * sight / walkability (map.ts), staggered perception (each agent looks around every 0.5 s), no O(n^2) loops per tick.
 */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { SiGeo, siMap, type SiContents, type SiMap } from './map';
import {
  SI_AIRSHIP_Y, SI_BOARD_FIELDS, SI_CELL_SEC, SI_CELL_SHIELD, SI_CLOSE, SI_COLLAPSE_WARN, SI_DOWN_SEC, SI_DROP_REACH, SI_END_SEC, SI_FLIGHT_SEC,
  SI_FRAME_STRIDE, SI_GLIDE_SEC, SI_GLOBAL_FIELDS, SI_GRAPPLE_RANGE, SI_HP, SI_INTERLUDE_SEC, SI_INTRO_SEC, SI_ITEM_SLOTS, SI_ITEM_STACK,
  SI_MEDKIT_HP, SI_MEDKIT_SEC, SI_PICK_R, SI_RADIUS, SI_SCAN_RANGE, SI_SHIELD_MAX, SI_SIGHT, SI_SIGHT_MAX, SI_SIM_HZ, SI_SMOKE_R, SI_SMOKE_SEC,
  SI_SMOKE_SIGHT, SI_SPEED, SI_STORM_DPS, SI_SUPPLY_FALL, SI_TIER_MULT, SI_WAIT, SI_WEAPONS, SI_ZONE_FRAC, SiFlag, SiPhase, SiState, siWeaponCode,
  type SiMapKind, type SiPlan, type SiPresetId,
} from './types';

export const DT = 1 / SI_SIM_HZ;
export interface SiEvent { t: number; type: string; [k: string]: unknown }
const r1 = (v: number) => Math.round(v * 10) / 10 || 0;
const r2 = (v: number) => Math.round(v * 100) / 100 || 0;

/** an item slot: k 1..5 an item (n = count), k 11..14 a spare weapon of kind k - 10 (n = tier), k 0 empty */
export interface SiSlotItem { k: number; n: number }
export interface SiAgent {
  idx: number; name: string; preset: SiPresetId; skill: number; external: boolean;
  board: number; inMatch: boolean; alive: boolean; waiting: boolean;
  x: number; z: number; y: number; yaw: number; vx: number; vz: number; state: SiState;
  hp: number; shield: number; wk: number; wt: number; items: SiSlotItem[];
  cool: number; fireT: number; hitT: number; healT: number; cellT: number; swapT: number; scanT: number; lootT: number;
  grapple: { x0: number; z0: number; y0: number; x1: number; z1: number; y1: number; t0: number; dur: number } | null;
  plan: SiPlan; planAt: number; planSrc: 'you' | 'fallback'; useDone: boolean; swapDone: boolean; lastUse: { use: string; ok: boolean; reason?: string } | null;
  land: [number, number] | null; suggested: [number, number]; jumped: boolean; jumpT: number; jumpX: number; jumpZ: number; landed: boolean;
  route: [number, number][]; routeI: number; dest: [number, number] | null; unreachable: boolean; stuckT: number; lastX: number; lastZ: number;
  target: number; seen: number[]; scanned: number[]; tower: number; lastBy: number; hpBefore: number;
  kills: number; elimSeq: number; elimT: number; lobbyPlace: number; downT: number; cause: string;
  stats: { damageDealt: number; damageTaken: number; shots: number; hits: number; chests: number; heals: number; stormDamage: number; grapples: number; smokes: number; scans: number; landX: number; landZ: number; landT: number; survived: number; bountyClaims: number };
}
export interface SiLoot { id: number; kind: 'chest' | 'tower' | 'vault' | 'supply' | 'cache'; island: number; x: number; z: number; y: number; tier: number; contents: SiContents; opened: boolean; empty: boolean; readyAt: number }
export interface SiSmoke { x: number; z: number; r: number; until: number }

export const NEUTRAL_PLAN: SiPlan = { goto: null, stance: 'loot', target: null, use: 'none', use_at: null, weapon: null, land: null };

/** timing scale of the storm per board size */
export interface SiBoardSpec { kind: SiMapKind; slots: number[]; keep: number; scale: number; mapN: number }

export class SiBoard {
  readonly map: SiMap;
  readonly geo: SiGeo;
  status: 0 | 1 | 2 = 0;
  t0 = -1;
  alive = 0;
  bounty = -1;
  loot: SiLoot[] = [];
  smokes: SiSmoke[] = [];
  warned = new Map<number, number>();
  collapsed: { island: number; t: number }[] = [];
  /** relative to t0: [t, cx, cz, r] */
  zoneKeys: [number, number, number, number][] = [];
  /** relative to t0: per phase k = 1..7 the wait start, close start and close end */
  phases: { k: number; wait: number; close: number; end: number; dps: number; cx: number; cz: number; r: number }[] = [];
  supplies: { id: number; x: number; z: number; y: number; announce: number; land: number }[] = [];
  vaultId = -1;
  vaultOpen = 0;
  flight: { ax: number; az: number; bx: number; bz: number } = { ax: 0, az: 0, bx: 0, bz: 0 };
  goRel = SI_INTRO_SEC + SI_FLIGHT_SEC + SI_GLIDE_SEC;
  capRel = 0;
  stormPhaseSeen = 0;
  stormClosingSeen = -1;
  shotBuf: number[][] = [];
  rng: Rng;
  // agent grid
  readonly gMin: number; readonly gDim: number;
  head: Int32Array; next: Int32Array;
  private zi = 0;

  constructor(readonly idx: number, readonly spec: SiBoardSpec, seed: number, nAgents: number) {
    this.map = siMap((seed + idx * 7919) >>> 0, spec.kind, spec.mapN);
    this.geo = new SiGeo(this.map);
    this.rng = mulberry32(parseInt(fnv1a(`si-board|${seed >>> 0}|${idx}`), 16) >>> 0);
    this.gMin = -this.map.R - 40;
    this.gDim = Math.ceil((2 * (this.map.R + 40)) / 16);
    this.head = new Int32Array(this.gDim * this.gDim).fill(-1);
    this.next = new Int32Array(nAgents).fill(-1);
    this.buildSchedule();
    this.buildLoot();
  }
  get keep() { return this.spec.keep; }
  get slots() { return this.spec.slots; }

  private buildSchedule() {
    const m = this.map, R = m.R, s = this.spec.scale, rng = this.rng;
    const core = m.islands[m.finalIsland];
    // airship line: through the map at a seeded angle, passing near the centre
    const th = rng() * Math.PI * 2, off = (rng() - 0.5) * 0.5 * R;
    const dx = Math.cos(th), dz = Math.sin(th), px = -dz, pz = dx;
    this.flight = { ax: r1(px * off - dx * R * 1.12), az: r1(pz * off - dz * R * 1.12), bx: r1(px * off + dx * R * 1.12), bz: r1(pz * off + dz * R * 1.12) };
    // storm circles: each phase moves toward the core island, never leaving the previous circle
    let cx = 0, cz = 0, cr = R * SI_ZONE_FRAC[0];
    const circles: [number, number, number][] = [[cx, cz, cr]];
    for (let k = 1; k <= 6; k++) {
      const r = R * SI_ZONE_FRAC[k];
      const jit = k <= 3 ? r * 0.5 : k <= 5 ? r * 0.25 : 0;
      const ja = rng() * Math.PI * 2, jd = Math.sqrt(rng()) * jit;
      let mx = core.x + Math.cos(ja) * jd - cx, mz = core.z + Math.sin(ja) * jd - cz;
      const ml = Math.hypot(mx, mz), lim = Math.max(0, (cr - r) * 0.9);
      if (ml > lim) { mx *= lim / ml; mz *= lim / ml; }
      cx += mx; cz += mz; cr = r;
      circles.push([r1(cx), r1(cz), r1(r)]);
    }
    let t = this.goRel;
    const keys: [number, number, number, number][] = [[0, circles[0][0], circles[0][1], circles[0][2]]];
    for (let k = 1; k <= 7; k++) {
      const wait = t, close = t + SI_WAIT[k] * s, end = close + SI_CLOSE[k] * s;
      const prev = circles[k - 1], tgt = k <= 6 ? circles[k] : [circles[6][0], circles[6][1], 0] as [number, number, number];
      this.phases.push({ k, wait: r2(wait), close: r2(close), end: r2(end), dps: SI_STORM_DPS[k], cx: tgt[0], cz: tgt[1], r: tgt[2] });
      if (k < 6) { keys.push([r2(close), prev[0], prev[1], prev[2]], [r2(end), tgt[0], tgt[1], tgt[2]]); }
      t = end;
    }
    // the final circles drift slowly (nobody camps one spot): from the phase 6 wait to the end of the final collapse
    const d0 = this.phases[5].wait, d1 = this.phases[6].end;
    const maxOff = Math.max(3, core.r * 0.4);
    let ox = 0, oz = 0, hd = rng() * Math.PI * 2;
    const at = (tt: number): [number, number] => {
      // base centre and radius between keyframes of phases 6 and 7 (no drift)
      const p6 = this.phases[5], p7 = this.phases[6], c5 = circles[5], c6 = circles[6];
      if (tt <= p6.close) return [c5[2], 0];
      if (tt <= p6.end) { const u = (tt - p6.close) / (p6.end - p6.close); return [c5[2] + (c6[2] - c5[2]) * u, u]; }
      if (tt <= p7.close) return [c6[2], 1];
      const u = Math.min(1, (tt - p7.close) / (p7.end - p7.close));
      return [c6[2] * (1 - u), 1];
    };
    for (let tt = d0; tt <= d1 + 1e-6; tt += 2) {
      hd += (rng() - 0.5) * 0.9;
      ox += Math.cos(hd) * 0.3 * 2; oz += Math.sin(hd) * 0.3 * 2;
      const l = Math.hypot(ox, oz);
      if (l > maxOff) { ox *= maxOff / l; oz *= maxOff / l; hd += Math.PI * 0.6; }
      const [r, u] = at(tt);
      const c5 = circles[5], c6 = circles[6];
      const bx = c5[0] + (c6[0] - c5[0]) * u, bz = c5[1] + (c6[1] - c5[1]) * u;
      keys.push([r2(tt), r1(bx + ox), r1(bz + oz), r1(r)]);
    }
    keys.sort((a, b) => a[0] - b[0]);
    this.zoneKeys = keys;
    this.capRel = this.phases[6].end + 45;
    // supply drops and the vault
    const which = this.spec.slots.length >= 40 ? [2, 3, 4] : [2, 4];
    for (const k of which) {
      const ph = this.phases[k - 1];
      const cand = m.islands.filter((i) => Math.hypot(i.x - ph.cx, i.z - ph.cz) < ph.r * 0.8 + i.r * 0.3);
      const isl = cand.length ? cand[Math.floor(rng() * cand.length)] : core;
      const a = rng() * Math.PI * 2, d = rng() * isl.r * 0.5;
      const announce = r2(ph.wait + 4);
      this.supplies.push({ id: -1, x: r1(isl.x + Math.cos(a) * d), z: r1(isl.z + Math.sin(a) * d), y: isl.y, announce, land: r2(announce + SI_SUPPLY_FALL) });
    }
    this.vaultOpen = this.phases[3].wait;
  }

  private buildLoot() {
    const m = this.map, rng = this.rng;
    for (const c of m.chests) this.loot.push({ id: this.loot.length, kind: c.kind, island: c.island, x: c.x, z: c.z, y: c.y, tier: c.tier, contents: { weapon: c.contents.weapon ? [c.contents.weapon[0], c.contents.weapon[1]] : null, items: c.contents.items.map((x) => [x[0], x[1]] as [number, number]), shield: 0 }, opened: false, empty: false, readyAt: 0 });
    this.vaultId = this.loot.length;
    this.loot.push({ id: this.vaultId, kind: 'vault', island: m.vault.island, x: m.vault.x, z: m.vault.z, y: m.vault.y, tier: 3, contents: { weapon: [3, 3], items: [[2, 2], [1, 2], [5, 1]], shield: 50 }, opened: false, empty: false, readyAt: 1e9 });
    for (const s of this.supplies) {
      s.id = this.loot.length;
      const wk = 1 + Math.floor(rng() * 3);
      this.loot.push({ id: s.id, kind: 'supply', island: this.geo.islandAt(s.x, s.z), x: s.x, z: s.z, y: s.y, tier: 3, contents: { weapon: [wk, 3], items: [[2, 2], [1, 1]], shield: 50 }, opened: false, empty: false, readyAt: 1e9 });
    }
  }

  /** zone circle at board relative time */
  zoneAt(rel: number): [number, number, number] {
    const K = this.zoneKeys;
    if (rel <= K[0][0]) return [K[0][1], K[0][2], K[0][3]];
    let i = Math.min(this.zi, K.length - 1);
    if (K[i][0] > rel) i = 0;
    while (i + 1 < K.length && K[i + 1][0] <= rel) i++;
    this.zi = i;
    if (i + 1 >= K.length) return [K[i][1], K[i][2], K[i][3]];
    const a = K[i], b = K[i + 1], u = (rel - a[0]) / Math.max(1e-6, b[0] - a[0]);
    return [a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, a[3] + (b[3] - a[3]) * u];
  }
  /** storm phase info at board relative time */
  stormAt(rel: number): { phase: number; closing: boolean; timer: number; dps: number; next: [number, number, number]; nextDps: number } {
    const P = this.phases;
    if (rel < P[0].wait) return { phase: 0, closing: false, timer: P[0].close - rel, dps: 0, next: this.zoneAt(P[0].end), nextDps: P[0].dps };
    for (const p of P) if (rel < p.end) {
      const closing = rel >= p.close;
      return { phase: p.k, closing, timer: closing ? p.end - rel : p.close - rel, dps: p.dps, next: this.zoneAt(p.end), nextDps: SI_STORM_DPS[Math.min(8, p.k + 1)] };
    }
    return { phase: 8, closing: false, timer: 0, dps: SI_STORM_DPS[8], next: this.zoneAt(rel), nextDps: SI_STORM_DPS[8] };
  }
  airshipAt(rel: number): { u: number; x: number; z: number } {
    const u = (rel - SI_INTRO_SEC) / SI_FLIGHT_SEC;
    const f = this.flight, c = Math.max(0, Math.min(1, u));
    return { u, x: f.ax + (f.bx - f.ax) * c, z: f.az + (f.bz - f.az) * c };
  }
  /** param 0..1 along the flight line of the point closest to (x, z) and the distance to it */
  lineProj(x: number, z: number): { s: number; d: number; px: number; pz: number } {
    const f = this.flight, dx = f.bx - f.ax, dz = f.bz - f.az, L = dx * dx + dz * dz;
    const s = Math.max(0, Math.min(1, ((x - f.ax) * dx + (z - f.az) * dz) / L));
    const px = f.ax + dx * s, pz = f.az + dz * s;
    return { s, d: Math.hypot(x - px, z - pz), px, pz };
  }
  /** clamp a landing wish to the glide reach and onto land */
  clampLand(x: number, z: number): [number, number] {
    const reach = this.map.R * SI_DROP_REACH;
    const p = this.lineProj(x, z);
    if (p.d > reach) { x = p.px + ((x - p.px) / p.d) * reach; z = p.pz + ((z - p.pz) / p.d) * reach; }
    const s = this.geo.snap(x, z);
    return [r1(s[0]), r1(s[1])];
  }

  /* ---------------------------------------------------------------- agent grid */
  gcell(x: number, z: number) {
    const i = Math.max(0, Math.min(this.gDim - 1, Math.floor((x - this.gMin) / 16)));
    const j = Math.max(0, Math.min(this.gDim - 1, Math.floor((z - this.gMin) / 16)));
    return j * this.gDim + i;
  }
  rebuildGrid(agents: SiAgent[]) {
    this.head.fill(-1);
    for (const s of this.slots) {
      const a = agents[s];
      if (!a.alive || !a.landed) continue;
      const c = this.gcell(a.x, a.z);
      this.next[s] = this.head[c];
      this.head[c] = s;
    }
  }
  /** visit agents in grid cells overlapping the circle (no distance filter) */
  near(x: number, z: number, r: number, f: (slot: number) => void) {
    const i0 = Math.max(0, Math.floor((x - r - this.gMin) / 16)), i1 = Math.min(this.gDim - 1, Math.floor((x + r - this.gMin) / 16));
    const j0 = Math.max(0, Math.floor((z - r - this.gMin) / 16)), j1 = Math.min(this.gDim - 1, Math.floor((z + r - this.gMin) / 16));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (let s = this.head[j * this.gDim + i]; s >= 0; s = this.next[s]) f(s);
  }
}

/* ======================================================================== world */
export interface SiStagePlan { boards: SiBoardSpec[] }

export class StormWorld {
  readonly agents: SiAgent[];
  readonly boards: SiBoard[];
  readonly stages: number[][];
  stage = 0;
  step = 0;
  interludeT = -1;
  endT = -1;
  ended: string | null = null;
  winner = -1;
  events: SiEvent[] = [];
  pending: SiEvent[] = [];
  highlights: { t: number; label: string; intensity: number }[] = [];
  private elimSeq = 0;
  private rng: Rng;
  private tmp: number[] = [];
  private cand: number[] = [];
  private candD: number[] = [];
  private firstBlood = false;

  constructor(readonly seed: number, names: string[], presets: { preset: SiPresetId; skill: number }[], specs: SiBoardSpec[], stages: number[][]) {
    this.rng = mulberry32((seed ^ 0x5f3759df) >>> 0);
    const n = names.length;
    this.agents = names.map((name, idx) => ({
      idx, name, preset: presets[idx].preset, skill: presets[idx].skill, external: false,
      board: -1, inMatch: true, alive: false, waiting: false,
      x: 0, z: 0, y: SI_AIRSHIP_Y, yaw: 0, vx: 0, vz: 0, state: SiState.Airship,
      hp: SI_HP, shield: 0, wk: 0, wt: 0, items: [{ k: 0, n: 0 }, { k: 0, n: 0 }, { k: 0, n: 0 }],
      cool: 0, fireT: 0, hitT: 0, healT: 0, cellT: 0, swapT: 0, scanT: -1, lootT: 0, grapple: null,
      plan: { ...NEUTRAL_PLAN }, planAt: -1e9, planSrc: 'fallback', useDone: true, swapDone: true, lastUse: null,
      land: null, suggested: [0, 0], jumped: false, jumpT: 0, jumpX: 0, jumpZ: 0, landed: false,
      route: [], routeI: 0, dest: null, unreachable: false, stuckT: 0, lastX: 0, lastZ: 0,
      target: -1, seen: [], scanned: [], tower: -1, lastBy: -1, hpBefore: SI_HP,
      kills: 0, elimSeq: 0, elimT: -1, lobbyPlace: 0, downT: 0, cause: '',
      stats: { damageDealt: 0, damageTaken: 0, shots: 0, hits: 0, chests: 0, heals: 0, stormDamage: 0, grapples: 0, smokes: 0, scans: 0, landX: 0, landZ: 0, landT: -1, survived: 0, bountyClaims: 0 },
    }));
    this.boards = specs.map((s, i) => new SiBoard(i, s, seed, n));
    this.stages = stages;
    this.startStage(0);
  }

  get t() { return this.step * DT; }
  ev(e: Omit<SiEvent, 't'>) { const x = { t: Math.round(this.t * 100) / 100, ...e } as SiEvent; this.events.push(x); this.pending.push(x); }
  tieKey(i: number) { return Math.imul(((i + 1) * 2654435761) ^ this.seed ^ (this.stage * 7919), 2246822519) >>> 0; }
  get finalBoard() { return this.boards[this.boards.length - 1]; }
  private aliveAt = -1;
  private aliveN = 0;
  /** agents still in the match (waiting qualifiers included), cached per step */
  aliveTotal() {
    if (this.aliveAt !== this.step) { let k = 0; for (const a of this.agents) if (a.inMatch) k++; this.aliveN = k; this.aliveAt = this.step; }
    return this.aliveN;
  }

  /* ---------------------------------------------------------------- stages */
  private startStage(st: number) {
    this.stage = st;
    this.interludeT = -1;
    const t = this.t;
    for (const bi of this.stages[st]) {
      const b = this.boards[bi];
      b.status = 1; b.t0 = t; b.alive = b.slots.length;
      for (const s of b.slots) {
        const a = this.agents[s];
        Object.assign(a, {
          board: bi, alive: true, waiting: false, hp: SI_HP, shield: 0, wk: 0, wt: 0, items: [{ k: 0, n: 0 }, { k: 0, n: 0 }, { k: 0, n: 0 }],
          cool: 0, fireT: 0, hitT: 0, healT: 0, cellT: 0, swapT: 0, scanT: -1, lootT: 0, grapple: null,
          plan: { ...NEUTRAL_PLAN }, useDone: true, swapDone: true, land: null, jumped: false, landed: false, route: [], routeI: 0, dest: null,
          target: -1, seen: [], scanned: [], tower: -1, lastBy: -1, state: SiState.Airship, x: b.flight.ax, z: b.flight.az, y: SI_AIRSHIP_Y, yaw: Math.round(Math.atan2(b.flight.bz - b.flight.az, b.flight.bx - b.flight.ax) * 180 / Math.PI),
        });
      }
      this.assignLandings(b);
    }
    this.ev({
      type: 'stage', stage: st,
      boards: this.stages[st].map((bi) => { const b = this.boards[bi]; return { board: bi, kind: b.spec.kind, slots: b.slots, keep: b.keep, t0: r2(b.t0) }; }),
    });
    for (const bi of this.stages[st]) {
      const b = this.boards[bi];
      this.ev({ type: 'airship', board: bi, from: [b.flight.ax, b.flight.az], to: [b.flight.bx, b.flight.bz], start: r2(b.t0 + SI_INTRO_SEC), dur: SI_FLIGHT_SEC, y: SI_AIRSHIP_Y });
    }
    this.highlights.push({ t, label: st === 0 && this.stages.length > 1 ? 'Qualifier lobbies' : st > 0 ? 'Final Storm' : 'Drop', intensity: 0.5 });
  }

  /**
   * Fallback landing spots, spread with a seeded crowd penalty so agents never herd: hot droppers favour valuable
   * spots (core, towers, gold chests), edge runners the quiet rim, everyone else a mix.
   */
  private assignLandings(b: SiBoard) {
    const spots = b.map.spots.filter((p) => b.lineProj(p.x, p.z).d <= b.map.R * SI_DROP_REACH);
    const order = b.slots.slice();
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(b.rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const chosen: [number, number][] = [];
    const R = b.map.R;
    // crowd radius scales with the room each agent has on this map (never herd: a second agent at a spot costs a lot)
    const room = Math.max(22, Math.min(60, Math.sqrt((Math.PI * R * R) / Math.max(1, order.length)) * 0.75));
    for (const s of order) {
      const a = this.agents[s];
      let best = 0, bs = -1e9;
      for (let k = 0; k < spots.length; k++) {
        const p = spots[k];
        const dc = Math.hypot(p.x, p.z) / R;
        let sc = a.preset === 'hotdrop' ? p.value * 1.2 - dc : a.preset === 'edge' ? dc * 4 - p.value * 0.4 : a.preset === 'highground' ? (p.value >= 4 ? 3 : p.value * 0.6) : p.value * 0.6;
        sc += b.rng() * 3;
        let crowd = 0;
        for (const c of chosen) {
          const d = Math.hypot(c[0] - p.x, c[1] - p.z);
          if (d < room) crowd += ((room - d) / room) * ((room - d) / room) + (d < 8 ? 2 : 0);
        }
        sc -= crowd * (a.preset === 'hotdrop' ? 6 : 12);
        if (sc > bs) { bs = sc; best = k; }
      }
      const p = spots[best] ?? { x: 0, z: 0 };
      const jx = (b.rng() - 0.5) * 6, jz = (b.rng() - 0.5) * 6;
      const L = spots.length ? b.clampLand(p.x + jx, p.z + jz) : b.clampLand(0, 0);
      a.suggested = L;
      chosen.push(L);
    }
  }

  /* ---------------------------------------------------------------- step */
  tick() {
    if (this.ended) return;
    const t = this.t;
    if (this.endT >= 0) {
      for (const a of this.agents) this.downAnim(a);
      if (t - this.endT >= SI_END_SEC) this.ended = 'champion';
      this.step++;
      return;
    }
    if (this.interludeT >= 0) {
      for (const a of this.agents) this.downAnim(a);
      if (t - this.interludeT >= SI_INTERLUDE_SEC) this.startStage(this.stage + 1);
      this.step++;
      return;
    }
    for (const bi of this.stages[this.stage]) { const b = this.boards[bi]; if (b.status === 1) this.tickBoard(b); }
    for (const a of this.agents) if (!a.alive) this.downAnim(a);
    // stage done?
    if (this.endT < 0 && this.stages[this.stage].every((bi) => this.boards[bi].status === 2)) {
      if (this.stage + 1 < this.stages.length) {
        this.interludeT = t;
        // the qualifiers of every lobby meet on the next stage's board
        const q = this.agents.filter((a) => a.waiting && a.inMatch).map((a) => a.idx).sort((a, b) => a - b);
        for (const bi of this.stages[this.stage + 1]) this.boards[bi].spec.slots.push(...q);
        this.ev({ type: 'interlude', stage: this.stage, next: this.stage + 1, sec: SI_INTERLUDE_SEC });
      }
    }
    this.step++;
  }

  private downAnim(a: SiAgent) {
    if (a.downT > 0) { a.downT -= DT; if (a.downT <= 0) a.state = SiState.Out; }
  }

  private tickBoard(b: SiBoard) {
    const t = this.t, rel = t - b.t0, A = this.agents;
    const air = b.airshipAt(rel);
    // ----- airship and parachutes
    for (const s of b.slots) {
      const a = A[s];
      if (!a.alive || a.landed) continue;
      if (!a.jumped) {
        if (rel < SI_INTRO_SEC) { a.x = b.flight.ax; a.z = b.flight.az; a.y = SI_AIRSHIP_Y; continue; }
        a.x = air.x; a.z = air.z; a.y = SI_AIRSHIP_Y;
        const L = a.land ?? a.suggested;
        const p = b.lineProj(L[0], L[1]);
        if (air.u >= p.s || air.u >= 1) {
          // a landing point the airship already passed: the glide still covers at most the reach (plus a little)
          const reach = b.map.R * SI_DROP_REACH * 1.15, gd = Math.hypot(L[0] - air.x, L[1] - air.z);
          const to = gd > reach ? b.clampLand(air.x + ((L[0] - air.x) / gd) * reach, air.z + ((L[1] - air.z) / gd) * reach) : L;
          a.jumped = true; a.jumpT = t; a.jumpX = air.x; a.jumpZ = air.z; a.land = [to[0], to[1]];
          a.state = SiState.Glide;
          this.ev({ type: 'jump', slot: s, board: b.idx, x: r1(air.x), z: r1(air.z), to: a.land });
        }
        continue;
      }
      const u = Math.min(1, (t - a.jumpT) / SI_GLIDE_SEC), e = 1 - (1 - u) * (1 - u);
      const L = a.land!;
      a.x = a.jumpX + (L[0] - a.jumpX) * e; a.z = a.jumpZ + (L[1] - a.jumpZ) * e;
      const tw = b.geo.towerAt(L[0], L[1]);
      const gy = tw >= 0 ? b.map.towers[tw].y + b.map.towers[tw].h : b.geo.groundY(L[0], L[1]);
      a.y = SI_AIRSHIP_Y + (gy - SI_AIRSHIP_Y) * u;
      a.yaw = Math.atan2(L[1] - a.jumpZ, L[0] - a.jumpX);
      if (u >= 1) {
        a.landed = true; a.state = SiState.Idle; a.x = L[0]; a.z = L[1]; a.y = gy; a.tower = tw;
        a.stats.landX = r1(a.x); a.stats.landZ = r1(a.z); a.stats.landT = r2(t);
        this.ev({ type: 'land', slot: s, board: b.idx, x: r1(a.x), z: r1(a.z), y: r1(a.y) });
        this.applyPlan(a, b); // compile the current plan into a route at once
      }
    }
    b.rebuildGrid(A);
    // ----- timers, items, movement
    for (const s of b.slots) {
      const a = A[s];
      if (!a.alive || !a.landed) continue;
      a.hpBefore = a.hp;
      a.cool = Math.max(0, a.cool - DT); a.fireT = Math.max(0, a.fireT - DT); a.hitT = Math.max(0, a.hitT - DT); a.swapT = Math.max(0, a.swapT - DT); a.lootT = Math.max(0, a.lootT - DT);
      if (a.healT > 0) { a.healT -= DT; a.hp = Math.min(SI_HP, a.hp + (SI_MEDKIT_HP / SI_MEDKIT_SEC) * DT); }
      if (a.cellT > 0) { a.cellT -= DT; a.shield = Math.min(SI_SHIELD_MAX, a.shield + (SI_CELL_SHIELD / SI_CELL_SEC) * DT); }
      if (!a.useDone) this.doUse(a, b);
      if (!a.swapDone) this.doSwap(a);
      if (a.grapple) { this.grappleStep(a, b); continue; }
      this.move(a, b);
    }
    this.separate(b);
    // ----- perception (staggered: every agent looks around every 0.5 s)
    const ph = this.step % 5;
    for (const s of b.slots) if (s % 5 === ph) { const a = A[s]; if (a.alive && a.landed) this.perceive(a, b); }
    // ----- combat in a seeded order (no seat advantage in mutual kills)
    const order = this.cand; order.length = 0;
    for (const s of b.slots) { const a = A[s]; if (a.alive && a.landed && !a.grapple && a.healT <= 0 && a.swapT <= 0 && a.cool <= 0) order.push(s); }
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(b.rng() * (i + 1)); const x = order[i]; order[i] = order[j]; order[j] = x; }
    for (const s of order.slice()) { if (b.status !== 1) break; const a = A[s]; if (a.alive) this.fire(a, b); }
    if (b.status !== 1) return;
    // ----- loot pickups
    for (const s of b.slots) { const a = A[s]; if (a.alive && a.landed && !a.grapple) this.pickups(a, b); }
    // ----- smokes expire
    if (b.smokes.length) b.smokes = b.smokes.filter((m) => m.until > t);
    // ----- storm phases, supply drops, vault, bounty, collapses
    this.boardEvents(b, rel);
    if (b.status !== 1) return;
    // ----- storm damage (batched: same tick deaths ranked by the tiebreak)
    const z = b.zoneAt(rel), st = b.stormAt(rel);
    if (st.dps > 0) {
      const deaths: { a: SiAgent; by: number; cause: string }[] = [];
      for (const s of b.slots) {
        const a = A[s];
        if (!a.alive || !a.landed) continue;
        if (Math.hypot(a.x - z[0], a.z - z[1]) > z[2]) {
          const d = st.dps * DT;
          a.stats.stormDamage += d; a.stats.damageTaken += d;
          a.hp -= d;
          if (a.hp <= 0) deaths.push({ a, by: a.lastBy, cause: 'storm' });
        }
      }
      if (deaths.length) this.batchDeaths(b, deaths);
    }
    if (b.status === 1 && rel >= b.capRel) this.forceEnd(b);
    // ----- states
    for (const s of b.slots) {
      const a = A[s];
      if (!a.alive || !a.landed || a.grapple) continue;
      a.state = a.healT > 0 || a.cellT > 0 ? SiState.Heal : a.lootT > 0 ? SiState.Loot : a.fireT > 0 ? SiState.Shoot : Math.hypot(a.vx, a.vz) > 0.6 ? SiState.Run : SiState.Idle;
    }
    if (this.step % 5 === 4 && b.shotBuf.length) { this.ev({ type: 'shots', board: b.idx, s: b.shotBuf }); b.shotBuf = []; }
  }

  /* ---------------------------------------------------------------- plans -> routes */
  /** compile the agent's plan into a destination and a walking route (called every decision tick and on landing) */
  applyPlan(a: SiAgent, b: SiBoard) {
    if (!a.alive || !a.landed || a.grapple) return;
    const p = a.plan;
    let dest: [number, number] | null = null;
    if (p.goto) dest = b.geo.snap(p.goto[0], p.goto[1]);
    else dest = this.stanceDest(a, b);
    a.dest = dest;
    a.routeI = 0;
    if (!dest) { a.route = []; a.unreachable = false; return; }
    const r = b.geo.route(a.x, a.z, dest[0], dest[1]);
    a.unreachable = r === null;
    a.route = r ?? [];
  }

  /** destination for a plan without goto, from the stance */
  stanceDest(a: SiAgent, b: SiBoard): [number, number] | null {
    const p = a.plan, A = this.agents;
    const tgt = this.pickTarget(a, p.stance === 'fight' || p.stance === 'loot' ? 1e9 : 25);
    const threat = a.seen.length ? A[a.seen[0]] : null;
    const rel = this.t - b.t0;
    switch (p.stance) {
      case 'fight': {
        if (tgt < 0) return this.roamPoint(a, b, rel);
        const e = A[tgt], w = SI_WEAPONS[a.wk];
        const pref = a.wk === 0 || a.wk === 4 ? 1 : a.wk === 2 ? 8 : a.wk === 3 ? 50 : 24;
        const dx = a.x - e.x, dz = a.z - e.z, d = Math.hypot(dx, dz) || 1;
        if (d > pref + 3 || d > w.range) return b.geo.snap(e.x + (dx / d) * pref, e.z + (dz / d) * pref);
        const side = (a.idx + Math.floor(rel / 4)) % 2 ? 1 : -1;
        return b.geo.snap(a.x + (-dz / d) * 5 * side + (d < pref - 4 ? (dx / d) * 4 : 0), a.z + (dx / d) * 5 * side + (d < pref - 4 ? (dz / d) * 4 : 0));
      }
      case 'hide': {
        if (!threat) return null;
        let best: [number, number] | null = null, bd = 1e9;
        for (const k of b.geo.coverNear(a.x, a.z, 25, this.tmp)) {
          const c = b.map.cover[k];
          if (c.kind === 'tower') continue;
          const ext = (c.r > 0 ? c.r : Math.max(c.w, c.d) / 2) + 1.3;
          const dx = c.x - threat.x, dz = c.z - threat.z, d = Math.hypot(dx, dz) || 1;
          const px = c.x + (dx / d) * ext, pz = c.z + (dz / d) * ext;
          const dd = Math.hypot(px - a.x, pz - a.z);
          if (dd < bd && b.geo.walkable(px, pz)) { bd = dd; best = [px, pz]; }
        }
        return best;
      }
      case 'flee': {
        const z = b.zoneAt(rel);
        let fx = z[0] - a.x, fz = z[1] - a.z;
        const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
        if (threat) { const dx = a.x - threat.x, dz = a.z - threat.z, d = Math.hypot(dx, dz) || 1; fx = fx * 0.4 + (dx / d); fz = fz * 0.4 + (dz / d); }
        const l = Math.hypot(fx, fz) || 1;
        return b.geo.snap(a.x + (fx / l) * 25, a.z + (fz / l) * 25);
      }
      default: {
        const l = this.nearestLoot(a, b, 90);
        return l ? [l.x, l.z] : this.roamPoint(a, b, rel);
      }
    }
  }

  /** a spread out point inside the next safe circle (each agent its own seeded bearing) */
  roamPoint(a: SiAgent, b: SiBoard, rel: number): [number, number] {
    const st = b.stormAt(rel), n = st.next;
    const ang = ((this.tieKey(a.idx) % 6283) / 1000) + rel * 0.01;
    return b.geo.snap(n[0] + Math.cos(ang) * n[2] * 0.45, n[1] + Math.sin(ang) * n[2] * 0.45);
  }

  nearestLoot(a: SiAgent, b: SiBoard, maxD: number): SiLoot | null {
    let best: SiLoot | null = null, bd = maxD;
    const t = this.t;
    for (const l of b.loot) {
      if (l.empty || l.readyAt > t || !b.geo.islandAlive[l.island] && l.island >= 0) continue;
      const d = Math.hypot(l.x - a.x, l.z - a.z);
      if (d < bd && this.wantsLoot(a, l)) { bd = d; best = l; }
    }
    return best;
  }
  wantsLoot(a: SiAgent, l: SiLoot) {
    if (!l.opened) return true;
    const c = l.contents;
    if (c.shield > 0 && a.shield < SI_SHIELD_MAX) return true;
    if (c.weapon && this.wScore(c.weapon[0], c.weapon[1]) > this.wScore(a.wk, a.wt)) return true;
    for (const [k] of c.items) if (this.canTake(a, k)) return true;
    return false;
  }
  wScore(k: number, t: number) { return k <= 0 ? 0 : SI_WEAPONS[k].score + t * 1.5; }
  canTake(a: SiAgent, k: number) { return a.items.some((s) => s.k === 0 || (s.k === k && s.n < SI_ITEM_STACK[k])); }

  /** the combat target: the plan's target if visible and in reach, else the nearest visible within maxD */
  pickTarget(a: SiAgent, maxD: number): number {
    const A = this.agents;
    const p = a.plan.target;
    if (p !== null && p !== a.idx && A[p] && A[p].alive && A[p].board === a.board && (a.seen.includes(p) || a.scanned.includes(p))) return p;
    for (const s of a.seen) { const e = A[s]; if (e.alive && Math.hypot(e.x - a.x, e.z - a.z) <= maxD) return s; }
    return -1;
  }

  /* ---------------------------------------------------------------- movement */
  private move(a: SiAgent, b: SiBoard) {
    let mx = 0, mz = 0;
    while (a.routeI < a.route.length) {
      const w = a.route[a.routeI];
      const dx = w[0] - a.x, dz = w[1] - a.z, d = Math.hypot(dx, dz);
      if (d < (a.routeI < a.route.length - 1 ? 0.9 : 0.5)) { a.routeI++; continue; }
      mx = dx / d; mz = dz / d;
      break;
    }
    let sp = SI_SPEED * (a.healT > 0 || a.cellT > 0 ? 0.6 : 1) * (a.wk === 4 ? 1.12 : 1) * (a.plan.stance === 'hide' ? 0.85 : 1);
    if (mx === 0 && mz === 0) sp = 0;
    else if (b.geo.coverAhead(a.x, a.z, a.x + mx * 2.2, a.z + mz * 2.2, this.tmp)) {
      for (const ang of [0.6, -0.6, 1.2, -1.2, 1.7, -1.7]) {
        const c = Math.cos(ang), s = Math.sin(ang), nx = mx * c - mz * s, nz = mx * s + mz * c;
        if (!b.geo.coverAhead(a.x, a.z, a.x + nx * 2.2, a.z + nz * 2.2, this.tmp)) { mx = nx; mz = nz; break; }
      }
    }
    const k = Math.min(1, DT * 10);
    a.vx += (mx * sp - a.vx) * k; a.vz += (mz * sp - a.vz) * k;
    let nx = a.x + a.vx * DT, nz = a.z + a.vz * DT;
    if (!b.geo.walkable(nx, nz)) {
      if (b.geo.walkable(nx, a.z)) nz = a.z; else if (b.geo.walkable(a.x, nz)) nx = a.x; else { nx = a.x; nz = a.z; a.vx = 0; a.vz = 0; }
    }
    [nx, nz] = b.geo.pushOut(nx, nz, SI_RADIUS, this.tmp);
    if (b.geo.walkable(nx, nz)) { a.x = nx; a.z = nz; }
    // height: tower lift or the ground
    const tw = b.geo.towerAt(a.x, a.z);
    a.tower = tw;
    const gy = b.geo.groundY(a.x, a.z), ty = tw >= 0 ? b.map.towers[tw].y + b.map.towers[tw].h : gy;
    a.y = tw >= 0 || a.y > gy + 0.05 ? (a.y < ty ? Math.min(ty, a.y + 6 * DT) : Math.max(ty, a.y - 9 * DT)) : gy;
    if (tw < 0 && a.y < gy) a.y = gy;
    // facing: the combat target, else the walk direction
    if (a.target >= 0 && this.agents[a.target].alive) a.yaw = Math.atan2(this.agents[a.target].z - a.z, this.agents[a.target].x - a.x);
    else if (Math.hypot(a.vx, a.vz) > 0.5) a.yaw = Math.atan2(a.vz, a.vx);
    // stuck: no progress toward the route for 2 s -> sidestep and rebuild the route
    if (a.routeI < a.route.length) {
      if (Math.hypot(a.x - a.lastX, a.z - a.lastZ) < 0.05) a.stuckT += DT; else a.stuckT = 0;
      if (a.stuckT > 2) {
        a.stuckT = 0;
        const ang = (this.tieKey(a.idx + this.step) % 628) / 100;
        const sx = a.x + Math.cos(ang) * 3, sz = a.z + Math.sin(ang) * 3;
        if (b.geo.walkable(sx, sz)) a.route.splice(a.routeI, 0, [sx, sz]);
      }
    }
    a.lastX = a.x; a.lastZ = a.z;
  }

  private separate(b: SiBoard) {
    const A = this.agents, m = SI_RADIUS * 2;
    for (const s of b.slots) {
      const a = A[s];
      if (!a.alive || !a.landed || a.grapple) continue;
      b.near(a.x, a.z, m, (o) => {
        if (o <= s) return;
        const c = A[o];
        if (c.grapple || Math.abs(c.y - a.y) > 2) return;
        const dx = c.x - a.x, dz = c.z - a.z, d = Math.hypot(dx, dz);
        if (d >= m) return;
        const ux = d > 1e-6 ? dx / d : Math.cos(s + o), uz = d > 1e-6 ? dz / d : Math.sin(s + o), p = (m - d) / 2;
        const ax = a.x - ux * p, az = a.z - uz * p, cx = c.x + ux * p, cz = c.z + uz * p;
        if (b.geo.walkable(ax, az)) { a.x = ax; a.z = az; }
        if (b.geo.walkable(cx, cz)) { c.x = cx; c.z = cz; }
      });
    }
  }

  private grappleStep(a: SiAgent, b: SiBoard) {
    const g = a.grapple!;
    const u = Math.min(1, (this.t - g.t0) / g.dur);
    a.x = g.x0 + (g.x1 - g.x0) * u; a.z = g.z0 + (g.z1 - g.z0) * u;
    a.y = g.y0 + (g.y1 - g.y0) * u + Math.sin(u * Math.PI) * (4 + g.dur * 2);
    a.state = SiState.Grapple;
    if (u >= 1) {
      a.grapple = null; a.x = g.x1; a.z = g.z1; a.y = g.y1;
      if (!b.geo.walkable(a.x, a.z)) { this.batchDeaths(b, [{ a, by: a.lastBy, cause: 'fall' }]); return; }
      a.tower = b.geo.towerAt(a.x, a.z);
      this.applyPlan(a, b);
    }
  }

  /* ---------------------------------------------------------------- items */
  private slotOf(a: SiAgent, k: number) { return a.items.findIndex((s) => s.k === k && s.n > 0); }
  private consume(a: SiAgent, i: number) { const s = a.items[i]; s.n--; if (s.n <= 0) { s.k = 0; s.n = 0; } }

  private doUse(a: SiAgent, b: SiBoard) {
    a.useDone = true;
    const u = a.plan.use;
    if (u === 'none') return;
    const kind = ({ medkit: 1, shield: 2, smoke: 3, grapple: 4, scanner: 5 } as const)[u];
    const i = this.slotOf(a, kind);
    const fail = (reason: string) => { a.lastUse = { use: u, ok: false, reason }; };
    if (i < 0) return fail(`you carry no ${u}`);
    if (a.grapple) return fail('busy grappling');
    if (u === 'medkit') {
      if (a.hp >= SI_HP) return fail('health is full');
      if (a.healT > 0) return fail('already healing');
      this.consume(a, i); a.healT = SI_MEDKIT_SEC; a.stats.heals++;
      this.ev({ type: 'heal', slot: a.idx, kind: 'medkit' });
    } else if (u === 'shield') {
      if (a.shield >= SI_SHIELD_MAX) return fail('shield is full');
      if (a.cellT > 0) return fail('already charging');
      this.consume(a, i); a.cellT = SI_CELL_SEC; a.stats.heals++;
      this.ev({ type: 'heal', slot: a.idx, kind: 'shield' });
    } else if (u === 'smoke') {
      let x = a.x, z = a.z;
      if (a.plan.use_at) { const dx = a.plan.use_at[0] - a.x, dz = a.plan.use_at[1] - a.z, d = Math.hypot(dx, dz); const k = d > 20 ? 20 / d : 1; x = a.x + dx * k; z = a.z + dz * k; }
      this.consume(a, i); a.stats.smokes++;
      b.smokes.push({ x: r1(x), z: r1(z), r: SI_SMOKE_R, until: this.t + SI_SMOKE_SEC });
      this.ev({ type: 'smoke', slot: a.idx, board: b.idx, x: r1(x), z: r1(z), y: r1(b.geo.groundY(x, z)), r: SI_SMOKE_R, until: r2(this.t + SI_SMOKE_SEC) });
    } else if (u === 'grapple') {
      const at = a.plan.use_at ?? this.autoGrapple(a, b);
      if (!at) return fail('no grapple point within 35 m');
      let [x, z] = b.geo.snap(at[0], at[1]);
      if (Math.hypot(x - at[0], z - at[1]) > 6) return fail('grapple point is not on an island or bridge');
      const d = Math.hypot(x - a.x, z - a.z);
      if (d > SI_GRAPPLE_RANGE) return fail('grapple point is farther than 35 m');
      if (d < 3) return fail('grapple point is too close');
      x = r1(x); z = r1(z);
      const tw = b.geo.towerAt(x, z);
      const y1 = tw >= 0 ? b.map.towers[tw].y + b.map.towers[tw].h : b.geo.groundY(x, z);
      this.consume(a, i); a.stats.grapples++;
      const dur = r2(0.5 + d / 22);
      a.grapple = { x0: a.x, z0: a.z, y0: a.y, x1: x, z1: z, y1, t0: this.t, dur };
      a.route = []; a.routeI = 0;
      this.ev({ type: 'grapple', slot: a.idx, board: b.idx, from: [r1(a.x), r1(a.z), r1(a.y)], to: [x, z, r1(y1)], dur });
    } else if (u === 'scanner') {
      this.consume(a, i); a.stats.scans++;
      a.scanT = this.t + 1.2;
      const found: number[] = [];
      b.near(a.x, a.z, SI_SCAN_RANGE, (s) => { const e = this.agents[s]; if (s !== a.idx && e.alive && Math.hypot(e.x - a.x, e.z - a.z) <= SI_SCAN_RANGE) found.push(s); });
      found.sort((p, q) => p - q);
      a.scanned = found;
      this.ev({ type: 'scanner', slot: a.idx, board: b.idx, x: r1(a.x), z: r1(a.z), r: SI_SCAN_RANGE, found });
    }
    a.lastUse = { use: u, ok: true };
  }

  /** grapple target when none was given: toward the safe circle, onto the best island edge within reach */
  autoGrapple(a: SiAgent, b: SiBoard): [number, number] | null {
    const rel = this.t - b.t0, z = b.stormAt(rel).next;
    let best: [number, number] | null = null, bs = 1e9;
    const here = b.geo.islandAt(a.x, a.z);
    for (const s of b.map.islands) {
      if (!b.geo.islandAlive[s.id] || s.id === here || b.warned.has(s.id)) continue;
      const d = Math.hypot(s.x - a.x, s.z - a.z) || 1;
      const reach = Math.min(SI_GRAPPLE_RANGE - 1, d);
      if (d - s.r > SI_GRAPPLE_RANGE - 2) continue;
      const px = a.x + ((s.x - a.x) / d) * reach, pz = a.z + ((s.z - a.z) / d) * reach;
      const inner = Math.hypot(px - s.x, pz - s.z) <= s.r - 1 ? [px, pz] as [number, number] : [s.x + ((a.x - s.x) / d) * (s.r - 1.5), s.z + ((a.z - s.z) / d) * (s.r - 1.5)] as [number, number];
      if (Math.hypot(inner[0] - a.x, inner[1] - a.z) > SI_GRAPPLE_RANGE) continue;
      const sc = Math.hypot(inner[0] - z[0], inner[1] - z[1]);
      if (sc < bs) { bs = sc; best = inner; }
    }
    return best;
  }

  private doSwap(a: SiAgent) {
    a.swapDone = true;
    const i = a.plan.weapon;
    if (i === null) return;
    const s = a.items[i];
    if (!s || s.k < 11) { a.lastUse = { use: 'weapon', ok: false, reason: `item slot ${i} holds no spare weapon` }; return; }
    const nk = s.k - 10, nt = s.n;
    if (a.wk > 0) { s.k = 10 + a.wk; s.n = a.wt; } else { s.k = 0; s.n = 0; }
    a.wk = nk; a.wt = nt; a.swapT = 0.5; a.cool = Math.max(a.cool, 0.5);
    this.ev({ type: 'equip', slot: a.idx, w: siWeaponCode(a.wk, a.wt), swap: true });
  }

  /* ---------------------------------------------------------------- loot */
  private pickups(a: SiAgent, b: SiBoard) {
    if (this.step % 2 !== a.idx % 2) return; // every 0.2 s
    const t = this.t;
    for (const l of b.loot) {
      if (l.empty || l.readyAt > t) continue;
      const dx = l.x - a.x, dz = l.z - a.z;
      if (dx * dx + dz * dz > SI_PICK_R * SI_PICK_R || Math.abs(l.y - a.y) > 3) continue;
      this.takeLoot(a, b, l);
    }
  }

  private takeLoot(a: SiAgent, b: SiBoard, l: SiLoot) {
    const c = l.contents;
    const got: Record<string, unknown> = {};
    const first = !l.opened;
    if (first) { l.opened = true; if (l.kind !== 'cache') a.stats.chests++; }
    if (c.shield > 0 && a.shield < SI_SHIELD_MAX) { const add = Math.min(c.shield, SI_SHIELD_MAX - a.shield); a.shield += add; c.shield -= add; got.shield = add; }
    if (c.weapon) {
      const [k, tr] = c.weapon;
      if (this.wScore(k, tr) > this.wScore(a.wk, a.wt)) {
        const old: [number, number] | null = a.wk > 0 ? [a.wk, a.wt] : null;
        a.wk = k; a.wt = tr; c.weapon = null; got.w = siWeaponCode(k, tr);
        this.ev({ type: 'equip', slot: a.idx, w: siWeaponCode(k, tr) });
        if (old) {
          const free = a.items.findIndex((s) => s.k === 0);
          if (free >= 0 && old[0] !== k) a.items[free] = { k: 10 + old[0], n: old[1] }; else c.weapon = old; // spare in a free slot, else left behind
        }
      } else if (k !== a.wk && !a.items.some((s) => s.k === 10 + k)) {
        const free = a.items.findIndex((s) => s.k === 0);
        if (free >= 0 && a.items.filter((s) => s.k === 0).length >= 2) { a.items[free] = { k: 10 + k, n: tr }; c.weapon = null; got.spare = siWeaponCode(k, tr); }
      }
    }
    const left: [number, number][] = [];
    const items: [number, number][] = [];
    for (const [k, n0] of c.items) {
      let n = n0;
      for (const s of a.items) { if (n <= 0) break; if (s.k === k && s.n < SI_ITEM_STACK[k]) { const m = Math.min(n, SI_ITEM_STACK[k] - s.n); s.n += m; n -= m; } }
      for (const s of a.items) { if (n <= 0) break; if (s.k === 0) { const m = Math.min(n, SI_ITEM_STACK[k]); s.k = k; s.n = m; n -= m; } }
      if (n < n0) items.push([k, n0 - n]);
      if (n > 0) left.push([k, n]);
    }
    c.items = left;
    if (items.length) got.items = items;
    l.empty = !c.weapon && !c.items.length && c.shield <= 0;
    if (first || Object.keys(got).length) {
      a.lootT = 0.6;
      this.ev({ type: 'loot', slot: a.idx, board: b.idx, id: l.id, kind: l.kind, ...got, empty: l.empty });
    }
  }

  /* ---------------------------------------------------------------- perception */
  /** who can `a` see: grid neighbours within sight, nearest first, line of sight checked (capped), plus scanner hits */
  perceive(a: SiAgent, b: SiBoard) {
    const A = this.agents;
    const inSmoke = b.smokes.some((m) => Math.hypot(m.x - a.x, m.z - a.z) < m.r);
    const sight = inSmoke ? SI_SMOKE_SIGHT : Math.min(SI_SIGHT_MAX, SI_SIGHT + Math.max(0, a.y - b.geo.groundY(a.x, a.z)) * 2 + Math.max(0, a.y - 8));
    const cand = this.cand, cd = this.candD;
    cand.length = 0; cd.length = 0;
    b.near(a.x, a.z, sight, (s) => {
      if (s === a.idx) return;
      const e = A[s];
      if (!e.alive) return;
      const d = Math.hypot(e.x - a.x, e.z - a.z);
      if (d <= sight) { cand.push(s); cd.push(d); }
    });
    const idx = cand.map((_, i) => i).sort((p, q) => cd[p] - cd[q] || cand[p] - cand[q]);
    const seen: number[] = [];
    let checks = 0;
    for (const i of idx) {
      if (seen.length >= 10 || checks >= 24) break;
      const e = A[cand[i]];
      checks++;
      if (cd[i] <= SI_SMOKE_SIGHT || b.geo.los(a.x, a.z, a.y + 1.6, e.x, e.z, e.y + 1.2, b.smokes)) seen.push(cand[i]);
    }
    a.seen = seen;
    if (a.scanT < this.t) a.scanned = [];
  }

  /* ---------------------------------------------------------------- combat */
  private fire(a: SiAgent, b: SiBoard) {
    const st = a.plan.stance;
    const tgt = this.pickTarget(a, st === 'fight' ? 1e9 : 20);
    a.target = tgt;
    if (tgt < 0) return;
    const e = this.agents[tgt];
    if (!e.landed || e.grapple && Math.abs(e.y - a.y) > 10) return;
    const w = SI_WEAPONS[a.wk];
    const d = Math.hypot(e.x - a.x, e.z - a.z);
    if (d > w.range) return;
    if (d > SI_SMOKE_SIGHT && !b.geo.los(a.x, a.z, a.y + 1.6, e.x, e.z, e.y + 1.2, b.smokes)) { a.cool = 0.3; return; }
    a.yaw = Math.atan2(e.z - a.z, e.x - a.x);
    a.cool = w.interval; a.fireT = 0.3; a.stats.shots++;
    const dy = a.y - e.y;
    let acc = w.acc * (1 - Math.pow(d / w.range, 2) * w.falloff);
    if (dy >= 3) acc += 0.1; else if (dy <= -3) acc -= 0.05;
    if (Math.hypot(e.vx, e.vz) > 3) acc -= 0.08;
    if (a.wk !== 0 && a.wk !== 4 && Math.hypot(a.vx, a.vz) > 3) acc -= 0.05;
    acc *= 0.85 + 0.15 * a.skill;
    const hit = b.rng() < Math.max(0.05, Math.min(0.97, acc));
    let dmg = 0;
    if (hit) {
      dmg = w.dmg * SI_TIER_MULT[a.wt || 1];
      if (a.wk === 2) dmg *= 1 - 0.5 * (d / w.range);
      if (dy >= 3) dmg *= a.wk === 3 ? 1.25 : 1.15;
      dmg = Math.round(dmg);
      a.stats.hits++;
    }
    b.shotBuf.push([a.idx, tgt, siWeaponCode(a.wk, a.wt), dmg]);
    if (dmg > 0) this.damage(b, e, dmg, a.idx);
  }

  damage(b: SiBoard, v: SiAgent, raw: number, by: number) {
    if (!v.alive) return;
    let d = raw;
    if (v.shield > 0) { const ab = Math.min(v.shield, d); v.shield -= ab; d -= ab; }
    v.hp -= d; v.hitT = 0.25; v.stats.damageTaken += raw;
    if (by >= 0) { v.lastBy = by; this.agents[by].stats.damageDealt += raw; }
    if (v.hp <= 0) { v.hp = 0; this.eliminate(b, v, by, 'shot'); }
  }

  /**
   * Same tick deaths (storm, falls): ranked by the tiebreak (more HP before the tick, then more eliminations, then more
   * damage dealt, then a seeded draw), eliminated worst first; if fewer than `keep` would remain, the best of them hang
   * on with 1 HP (the round ends at once).
   */
  batchDeaths(b: SiBoard, deaths: { a: SiAgent; by: number; cause: string }[]) {
    const key = (x: SiAgent) => [x.hpBefore, x.kills, x.stats.damageDealt, -this.tieKey(x.idx)];
    deaths.sort((p, q) => { const a = key(p.a), c = key(q.a); for (let i = 0; i < 4; i++) if (a[i] !== c[i]) return c[i] - a[i]; return 0; });
    const spare = Math.max(0, b.keep - (b.alive - deaths.length));
    const live = deaths.slice(0, spare), die = deaths.slice(spare).reverse();
    for (const x of live) { x.a.hp = Math.max(1, x.a.hp); if (x.cause === 'fall' && !b.geo.walkable(x.a.x, x.a.z)) { const s = b.geo.snap(x.a.x, x.a.z); x.a.x = s[0]; x.a.z = s[1]; } }
    for (const x of die) { if (b.status !== 1) break; x.a.hp = 0; this.eliminate(b, x.a, x.by, x.cause); }
  }

  eliminate(b: SiBoard, v: SiAgent, by: number, cause: string) {
    if (!v.alive) return;
    const killer = by >= 0 && by !== v.idx ? this.agents[by] : null;
    v.alive = false; v.inMatch = false; this.aliveAt = -1; v.elimSeq = ++this.elimSeq; v.elimT = this.t; v.cause = cause;
    v.lobbyPlace = b.alive; v.stats.survived = r2(this.t - b.t0);
    v.state = cause === 'fall' ? SiState.Fall : SiState.Down; v.downT = SI_DOWN_SEC; v.grapple = null;
    b.alive--;
    if (killer) killer.kills++;
    // the fallen agent's gear stays behind as a cache
    if (cause !== 'fall' && (v.wk > 0 || v.items.some((s) => s.k > 0))) {
      const items: [number, number][] = v.items.filter((s) => s.k > 0 && s.k < 11).map((s) => [s.k, s.n]);
      const spare = v.items.find((s) => s.k >= 11);
      const weapon: [number, number] | null = v.wk > 0 ? [v.wk, v.wt] : spare ? [spare.k - 10, spare.n] : null;
      const id = b.loot.length;
      b.loot.push({ id, kind: 'cache', island: b.geo.islandAt(v.x, v.z), x: r1(v.x), z: r1(v.z), y: r1(v.y), tier: v.wt || 1, contents: { weapon, items, shield: 0 }, opened: true, empty: false, readyAt: 0 });
      this.ev({ type: 'cache', board: b.idx, id, x: r1(v.x), z: r1(v.z), y: r1(v.y), from: v.idx });
    }
    const bountyKill = b.bounty === v.idx && !!killer;
    this.ev({ type: 'down', slot: v.idx, by: killer ? killer.idx : -1, w: killer ? siWeaponCode(killer.wk, killer.wt) : -1, cause, board: b.idx, x: r1(v.x), z: r1(v.z), y: r1(v.y), left: b.alive, bounty: bountyKill });
    if (!this.firstBlood && killer) { this.firstBlood = true; this.highlights.push({ t: this.t, label: 'First elimination', intensity: 0.6 }); }
    if (bountyKill && killer) {
      killer.shield = SI_SHIELD_MAX; killer.stats.bountyClaims++;
      this.ev({ type: 'bounty_claim', board: b.idx, slot: killer.idx, from: v.idx });
      this.highlights.push({ t: this.t, label: 'Bounty claimed', intensity: 0.8 });
    }
    if (b.bounty === v.idx) b.bounty = -1;
    for (const s of b.slots) { const a = this.agents[s]; if (a.target === v.idx) a.target = -1; }
    if (b.alive <= b.keep) this.endBoard(b);
  }

  private endBoard(b: SiBoard) {
    if (b.status !== 1) return;
    b.status = 2;
    const left = b.slots.filter((s) => this.agents[s].alive);
    if (b.shotBuf.length) { this.ev({ type: 'shots', board: b.idx, s: b.shotBuf }); b.shotBuf = []; }
    const isFinal = b === this.finalBoard;
    if (!isFinal) {
      for (const s of left) { const a = this.agents[s]; a.waiting = true; a.alive = false; a.state = SiState.Waiting; a.stats.survived = r2(this.t - b.t0); a.lobbyPlace = 0; }
      this.ev({ type: 'cut', board: b.idx, qualified: left, keep: b.keep });
      this.highlights.push({ t: this.t, label: `Lobby ${b.idx + 1} decided`, intensity: 0.7 });
      return;
    }
    this.winner = left[0] ?? -1;
    if (this.winner >= 0) {
      const w = this.agents[this.winner];
      w.state = SiState.Victory; w.stats.survived = r2(this.t - b.t0);
      this.ev({ type: 'win', slot: this.winner, board: b.idx, kills: w.kills });
      this.highlights.push({ t: this.t, label: 'Storm Isle champion', intensity: 1 });
    }
    this.endT = this.t;
  }

  /** hard cap safety net (the storm normally ends every board first) */
  private forceEnd(b: SiBoard) {
    const al = b.slots.filter((s) => this.agents[s].alive).map((s) => this.agents[s]);
    for (const a of al) a.hpBefore = a.hp;
    this.batchDeaths(b, al.map((a) => ({ a, by: a.lastBy, cause: 'storm' })));
  }

  /* ---------------------------------------------------------------- board events (storm, drops, vault, bounty, collapse) */
  private boardEvents(b: SiBoard, rel: number) {
    const t = this.t;
    const st = b.stormAt(rel);
    if (st.phase !== b.stormPhaseSeen || (st.closing ? 1 : 0) !== b.stormClosingSeen) {
      if (st.phase >= 1 && st.phase <= 7) {
        const p = b.phases[st.phase - 1];
        const z = b.zoneAt(rel);
        this.ev({ type: 'storm', board: b.idx, phase: st.phase, closing: st.closing, zone: [r1(z[0]), r1(z[1]), r1(z[2])], next: [r1(st.next[0]), r1(st.next[1]), r1(st.next[2])], dps: st.dps, until: r2(b.t0 + (st.closing ? p.end : p.close)) });
        if (st.phase === 6 && !st.closing) this.highlights.push({ t, label: 'Final circle', intensity: 0.8 });
      }
      b.stormPhaseSeen = st.phase; b.stormClosingSeen = st.closing ? 1 : 0;
    }
    if (this.step % SI_SIM_HZ !== 0) return; // the rest once per second
    for (const s of b.supplies) {
      const l = b.loot[s.id];
      if (rel >= s.announce && l.readyAt === 1e9) {
        l.readyAt = b.t0 + s.land;
        this.ev({ type: 'supply', board: b.idx, id: s.id, x: s.x, z: s.z, y: s.y, land: r2(b.t0 + s.land) });
        this.highlights.push({ t, label: 'Supply drop', intensity: 0.5 });
      }
      if (l.readyAt !== 1e9 && t >= l.readyAt && !(l as SiLoot & { landed?: boolean }).landed) {
        (l as SiLoot & { landed?: boolean }).landed = true;
        this.ev({ type: 'supply_land', board: b.idx, id: s.id, x: s.x, z: s.z, y: s.y });
      }
    }
    const v = b.loot[b.vaultId];
    if (v.readyAt === 1e9 && rel >= b.vaultOpen) {
      v.readyAt = t;
      this.ev({ type: 'vault', board: b.idx, id: v.id, x: v.x, z: v.z, y: v.y });
      this.highlights.push({ t, label: 'Vault open', intensity: 0.6 });
    }
    // bounty: the kill leader from storm phase 3 (two eliminations at least)
    if (st.phase >= 3) {
      let best = -1, bk = 1, bd = -1;
      for (const s of b.slots) {
        const a = this.agents[s];
        if (!a.alive) continue;
        if (a.kills > bk || (a.kills === bk && best >= 0 && (a.stats.damageDealt > bd || (a.stats.damageDealt === bd && this.tieKey(s) < this.tieKey(best))))) { best = s; bk = a.kills; bd = a.stats.damageDealt; }
      }
      if (best >= 0 && best !== b.bounty && (b.bounty < 0 || !this.agents[b.bounty].alive || this.agents[best].kills > this.agents[b.bounty].kills)) {
        b.bounty = best;
        this.ev({ type: 'bounty', board: b.idx, slot: best, kills: this.agents[best].kills });
        this.highlights.push({ t, label: 'Bounty marked', intensity: 0.5 });
      }
    }
    // island collapse: an island outside both the current and the next circle crumbles after a warning
    const z = b.zoneAt(rel), nz = st.next;
    for (const s of b.map.islands) {
      if (!b.geo.islandAlive[s.id] || s.id === b.map.finalIsland) continue;
      const w = b.warned.get(s.id);
      if (w === undefined) {
        if (st.phase >= 1 && Math.hypot(s.x - z[0], s.z - z[1]) > z[2] + s.r && Math.hypot(s.x - nz[0], s.z - nz[1]) > nz[2] + s.r) {
          b.warned.set(s.id, t + SI_COLLAPSE_WARN);
          this.ev({ type: 'island_warn', board: b.idx, island: s.id, at: r2(t + SI_COLLAPSE_WARN) });
        }
      } else if (t >= w) {
        const broken = b.geo.collapse(s.id);
        b.collapsed.push({ island: s.id, t: r2(t) });
        for (const l of b.loot) if (l.island === s.id) l.empty = true;
        const fallen: { a: SiAgent; by: number; cause: string }[] = [];
        for (const sl of b.slots) {
          const a = this.agents[sl];
          if (!a.alive || !a.landed || a.grapple) continue;
          if (!b.geo.walkable(a.x, a.z)) { a.hpBefore = a.hp; fallen.push({ a, by: a.lastBy, cause: 'fall' }); }
        }
        this.ev({ type: 'island_collapse', board: b.idx, island: s.id, bridges: broken, fallen: fallen.map((f) => f.a.idx) });
        if (b.collapsed.length <= 3) this.highlights.push({ t, label: 'Island collapse', intensity: 0.55 });
        if (fallen.length) this.batchDeaths(b, fallen);
        if (b.status !== 1) return;
        for (const sl of b.slots) { const a = this.agents[sl]; if (a.alive && a.landed) this.applyPlan(a, b); }
      }
    }
  }

  /* ---------------------------------------------------------------- results */
  /** final order over the whole match, best first */
  finalOrder(): number[] {
    const A = this.agents;
    const fb = this.finalBoard;
    const inFinal = new Set(fb.slots);
    const fin = fb.slots.slice().sort((p, q) => {
      const a = A[p], c = A[q];
      if (a.inMatch !== c.inMatch) return a.inMatch ? -1 : 1;
      if (a.inMatch) return (c.hp + c.shield) - (a.hp + a.shield) || this.tieKey(p) - this.tieKey(q);
      return c.elimSeq - a.elimSeq;
    });
    const rest = A.filter((a) => !inFinal.has(a.idx)).map((a) => a.idx).sort((p, q) => {
      const a = A[p], c = A[q];
      return a.lobbyPlace - c.lobbyPlace || c.kills - a.kills || c.stats.damageDealt - a.stats.damageDealt || this.tieKey(p) - this.tieKey(q);
    });
    return [...fin, ...rest];
  }

  /* ---------------------------------------------------------------- frames */
  frame(): number[] {
    const f: number[] = [];
    const A = this.agents;
    for (const a of A) {
      if (!a.inMatch && a.state === SiState.Out) { f.push(0, 0, 0, 0, SiState.Out, 0, 0, 0, 0, 0, a.kills); continue; }
      const b = a.board >= 0 ? this.boards[a.board] : null;
      let flags = 0;
      if (a.fireT > 0) flags |= SiFlag.Firing;
      if (a.hitT > 0) flags |= SiFlag.Hit;
      if (b && a.alive && a.landed) {
        const z = b.zoneAt(this.t - b.t0);
        if (Math.hypot(a.x - z[0], a.z - z[1]) > z[2] && b.stormAt(this.t - b.t0).dps > 0) flags |= SiFlag.InStorm;
        if (b.smokes.some((m) => Math.hypot(m.x - a.x, m.z - a.z) < m.r)) flags |= SiFlag.InSmoke;
        if (b.bounty === a.idx) flags |= SiFlag.Bounty;
      }
      if (a.tower >= 0 && a.landed) flags |= SiFlag.OnTower;
      if (a.scanT >= this.t) flags |= SiFlag.Scanning;
      if (!a.inMatch) flags |= SiFlag.Eliminated;
      if (a.waiting) flags |= SiFlag.Qualified;
      if (a.cellT > 0) flags |= SiFlag.Shielding;
      if (a.plan.stance === 'hide' && a.alive) flags |= SiFlag.Hiding;
      const yaw = Math.round(((a.yaw * 180) / Math.PI + 720) % 360) % 360;
      f.push(r1(a.x), r1(a.z), r1(a.y), yaw, a.state, Math.max(0, Math.ceil(a.hp)), Math.round(a.shield), siWeaponCode(a.wk, a.wt), flags, a.board, a.kills);
    }
    // header
    const cur = this.stages[this.stage].map((bi) => this.boards[bi]);
    const b0 = cur[0];
    const rel0 = this.t - b0.t0;
    const phase = this.endT >= 0 || this.ended ? SiPhase.Ended : this.interludeT >= 0 ? SiPhase.Interlude : rel0 < SI_INTRO_SEC ? SiPhase.Intro : rel0 < b0.goRel ? SiPhase.Flight : SiPhase.Play;
    f.push(this.stage, phase, this.aliveTotal(), this.boards.length);
    for (let i = 0; i < 3; i++) {
      const b = this.boards[i];
      if (!b || b.status === 0) { for (let k = 0; k < SI_BOARD_FIELDS; k++) f.push(0); continue; }
      const rel = this.t - b.t0;
      const z = b.zoneAt(rel), st = b.stormAt(rel), air = b.airshipAt(rel);
      f.push(b.status, Math.min(7, st.phase), st.closing ? 1 : 0, r1(Math.max(0, st.timer)), r1(z[0]), r1(z[1]), r1(z[2]), r1(st.next[0]), r1(st.next[1]), r1(st.next[2]), st.dps, b.alive, b.bounty, air.u < 0 || air.u > 1 ? -1 : r2(air.u));
    }
    return f;
  }
}

export { SI_FRAME_STRIDE, SI_GLOBAL_FIELDS };
