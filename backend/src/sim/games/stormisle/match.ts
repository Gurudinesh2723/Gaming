/**
 * STORM ISLE GameMatch. REAL TIME windows (GameDef.realtimeWindows): a decision tick every SI_TICK_SEC, the server never
 * waits, a submitted plan stays in effect until replaced (or SI_PLAN_TTL passes, then the built in driver plays), and
 * every tick records the plan each EXTERNAL agent used (house agents are reproduced from the seed), so a replay or a
 * crash resume reproduces the match exactly. Windows only store externals to keep 100 agent replays small.
 */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r2, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { siDrive } from './ai';
import { STORM_PLANS, siLobbyKeep, stormKindFor, toStormLoadout, toStormStrategy } from './catalog';
import type { SiMap } from './map';
import {
  SI_FRAME_STRIDE, SI_GRAPPLE_RANGE, SI_ITEM_KINDS, SI_MAP_LABEL, SI_PLAN_TTL, SI_RULES_VERSION, SI_SCAN_RANGE, SI_SIGHT, SI_SIM_HZ, SI_STANCES,
  SI_TICK_SEC, SI_USES, SI_WEAPONS, siReplayHz, type SiPlan, type SiStance, type SiStrategy, type SiUse,
} from './types';
import { siView } from './view';
import { NEUTRAL_PLAN, StormWorld, type SiBoard, type SiBoardSpec } from './world';

const STEPS_PER_TICK = Math.round(SI_TICK_SEC * SI_SIM_HZ);
export const SI_EXAMPLE_PLAN = { goto: [12, -30], stance: 'fight', target: null, use: 'none' };
const COORD_LIMIT = 500;

export function parseStormPlan(raw: unknown, ctx: { slots: number; self?: number }): { ok: true; plan: SiPlan } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object (a plan) like {"goto":[12,-30],"stance":"fight","target":null,"use":"none"}' };
  const KEYS = ['goto', 'stance', 'target', 'use', 'use_at', 'weapon', 'land'];
  const uk = unknownKeys(raw, KEYS);
  if (uk) return { ok: false, error: uk };
  if (!KEYS.some((k) => k in raw)) return { ok: false, error: 'a plan needs at least one of goto, stance, target, use, use_at, weapon, land (for example {"goto":[12,-30],"stance":"fight"})' };
  const pair = (k: string): [number, number] | null | string => {
    const v = raw[k];
    if (v === undefined || v === null) return null;
    if (!Array.isArray(v) || v.length !== 2 || v.some((n) => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > COORD_LIMIT)) return `${k} must be [x, z] with numbers in -${COORD_LIMIT}..${COORD_LIMIT} or null`;
    return [r2(v[0] as number), r2(v[1] as number)];
  };
  const go = pair('goto'), at = pair('use_at'), land = pair('land');
  for (const p of [go, at, land]) if (typeof p === 'string') return { ok: false, error: p };
  if (raw.stance !== undefined && (typeof raw.stance !== 'string' || !(SI_STANCES as string[]).includes(raw.stance))) return { ok: false, error: `stance must be one of ${SI_STANCES.join('|')}` };
  let target: number | null = null;
  if (raw.target !== undefined && raw.target !== null) {
    if (typeof raw.target !== 'number' || !Number.isInteger(raw.target) || raw.target < 0 || raw.target >= ctx.slots) return { ok: false, error: `target must be an agent slot 0..${ctx.slots - 1} or null` };
    if (raw.target === ctx.self) return { ok: false, error: 'target cannot be yourself' };
    target = raw.target;
  }
  if (raw.use !== undefined && (typeof raw.use !== 'string' || !(SI_USES as string[]).includes(raw.use))) return { ok: false, error: `use must be one of ${SI_USES.join('|')}` };
  let weapon: number | null = null;
  if (raw.weapon !== undefined && raw.weapon !== null) {
    if (typeof raw.weapon !== 'number' || !Number.isInteger(raw.weapon) || raw.weapon < 0 || raw.weapon > 2) return { ok: false, error: 'weapon must be an item slot 0..2 holding a spare weapon, or null' };
    weapon = raw.weapon;
  }
  return { ok: true, plan: { goto: go as [number, number] | null, stance: (raw.stance ?? 'fight') as SiStance, target, use: (raw.use ?? 'none') as SiUse, use_at: at as [number, number] | null, weapon, land: land as [number, number] | null } };
}

const wire = (p: SiPlan) => ({ ...(p.goto ? { goto: p.goto } : {}), stance: p.stance, target: p.target, use: p.use, ...(p.use_at ? { use_at: p.use_at } : {}), ...(p.weapon !== null ? { weapon: p.weapon } : {}), ...(p.land ? { land: p.land } : {}) });

/** the static map of a board for viewers (no chest contents) */
export function siMapExport(m: SiMap) {
  return {
    kind: m.kind, label: SI_MAP_LABEL[m.kind], seed: m.seed, n: m.n, R: m.R, finalIsland: m.finalIsland, vault: m.vault,
    islands: m.islands, bridges: m.bridges, towers: m.towers,
    cover: m.cover.map((c) => (c.r > 0 ? { id: c.id, kind: c.kind, island: c.island, x: c.x, z: c.z, y: c.y, h: c.h, r: c.r } : { id: c.id, kind: c.kind, island: c.island, x: c.x, z: c.z, y: c.y, h: c.h, w: c.w, d: c.d, rot: c.rot })),
    chests: m.chests.map((c) => ({ id: c.id, kind: c.kind, island: c.island, x: c.x, z: c.z, y: c.y, tier: c.tier })),
  };
}
function boardExport(b: SiBoard, title: string) {
  return {
    board: b.idx, title, kind: b.spec.kind, slots: b.slots, keep: b.keep, t0: b.t0 >= 0 ? r2(b.t0) : null, scale: b.spec.scale,
    map: siMapExport(b.map),
    airship: { from: [b.flight.ax, b.flight.az], to: [b.flight.bx, b.flight.bz], startRel: 5, dur: 20, y: 80 },
    zone: { keys: b.zoneKeys, phases: b.phases, goRel: b.goRel, capRel: r2(b.capRel) },
    supplies: b.supplies, vault: { id: b.vaultId, openRel: b.vaultOpen },
    loot: b.loot.map((l) => ({ id: l.id, kind: l.kind, x: l.x, z: l.z, y: l.y, tier: l.tier, island: l.island })),
  };
}

export class StormMatch implements GameMatch {
  readonly hz: number;
  readonly stride = SI_FRAME_STRIDE;
  readonly realtime = true;
  readonly w: StormWorld;
  private strats: SiStrategy[];
  private rngs: Rng[];
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private nextWindowStep = 0;
  private pending = new Map<number, SiPlan>();
  private windows: GameReplay['windows'] = [];
  private extra = new EventLog<GameEvent>();
  private frames = new FrameLog();
  private replay: GameReplay | null = null;
  private fallbackCount: number[];
  private venue: string;
  private frameEvery: number;
  private titles: string[];
  private acting: number[] = [];

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    const n = cfg.participants.length;
    if (n < 2) throw new Error('stormisle requires at least 2 agents');
    if (n > 100) throw new Error('stormisle supports at most 100 agents');
    const seed = cfg.seed >>> 0;
    const plan = STORM_PLANS[cfg.modeId] ?? STORM_PLANS.ffa50;
    this.strats = cfg.participants.map((p) => toStormStrategy(p.strategy));
    const all = cfg.participants.map((_, i) => i);
    const specs: SiBoardSpec[] = [];
    const stages: number[][] = [];
    if (plan.length === 1) {
      const kind = plan[0].kind ?? stormKindFor(cfg.venue, seed);
      specs.push({ kind, slots: all, keep: 1, scale: plan[0].scale, mapN: Math.max(plan[0].mapN, Math.min(100, n)) });
      stages.push([0]);
      this.venue = kind;
    } else {
      // championship: a seeded split into two lobbies, the last fifth of each meets in the final
      const order = all.slice();
      const rng = mulberry32((seed * 2654435761 + 0x77) >>> 0);
      for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      const half = Math.ceil(n / 2);
      const lobbies = [order.slice(0, half).sort((a, b) => a - b), order.slice(half).sort((a, b) => a - b)];
      const keeps = lobbies.map((l) => siLobbyKeep(l.length));
      specs.push({ kind: plan[0].kind!, slots: lobbies[0], keep: keeps[0], scale: plan[0].scale, mapN: plan[0].mapN });
      specs.push({ kind: plan[1].kind!, slots: lobbies[1], keep: keeps[1], scale: plan[1].scale, mapN: plan[1].mapN });
      specs.push({ kind: plan[2].kind!, slots: [], keep: 1, scale: plan[2].scale, mapN: plan[2].mapN });
      stages.push([0, 1], [2]);
      this.venue = plan[2].kind!;
    }
    this.titles = plan.map((p) => p.title);
    this.w = new StormWorld(seed, cfg.participants.map((p) => p.name), this.strats, specs, stages);
    cfg.participants.forEach((p, i) => { this.w.agents[i].external = p.kind === 'external'; });
    this.rngs = cfg.participants.map((_, i) => mulberry32((seed * 2654435761 + (i + 1) * 0x9e3779b9 + 0x5a) >>> 0));
    this.fallbackCount = cfg.participants.map(() => 0);
    this.hz = siReplayHz(n);
    this.frameEvery = Math.round(SI_SIM_HZ / this.hz);
    this.frames.push(this.w.frame());
  }

  get done() { return this.w.ended !== null; }
  get time() { return r3(this.w.t); }
  get window() { return this.win; }

  advance(): void {
    if (this.win || this.done) return;
    const w = this.w;
    while (!this.done && w.step < this.nextWindowStep) {
      w.tick();
      if (w.step % this.frameEvery === 0 || this.done) this.frames.push(w.frame());
    }
    if (this.done) return;
    this.win = { index: this.winIndex, gameTime: r3(w.t) };
    this.acting = w.agents.filter((a) => a.inMatch).map((a) => a.idx);
    this.pending.clear();
  }

  actingSlots(): number[] { return this.win ? this.acting : []; }

  liveExtra(): Record<string, unknown> {
    const w = this.w;
    return {
      stormisle: {
        mode: this.cfg.modeId, stage: w.stage, stages: w.stages, titles: this.titles,
        boards: w.boards.map((b, i) => ({
          ...boardExport(b, this.titles[i] ?? ''),
          status: b.status, alive: b.alive, bounty: b.bounty,
          opened: b.loot.filter((l) => l.opened).map((l) => l.id), empty: b.loot.filter((l) => l.empty).map((l) => l.id),
          caches: b.loot.filter((l) => l.kind === 'cache' && !l.empty).map((l) => ({ id: l.id, x: l.x, z: l.z, y: l.y })),
          warned: [...b.warned].map(([island, at]) => ({ island, at: r2(at) })), collapsed: b.collapsed,
          smokes: b.smokes.map((m) => ({ x: m.x, z: m.z, r: m.r, until: r2(m.until) })),
          supplyState: b.supplies.map((s) => ({ id: s.id, announced: b.loot[s.id].readyAt !== 1e9, opened: b.loot[s.id].opened })),
        })),
      },
      tickSec: SI_TICK_SEC, realtime: true, seed: w.seed,
    };
  }

  observe(slot: number): Record<string, unknown> {
    const w = this.w;
    const a = w.agents[slot];
    if (!a) return { error: 'unknown slot' };
    const v = siView(w, slot);
    const b = w.boards[v.board];
    const fb = w.finalBoard;
    const stageName = this.titles[v.board] ?? 'Storm';
    const islands = (v.phase === 'airship' || v.phase === 'intro' || v.phase === 'glide' ? b.map.islands : b.map.islands.filter((s) => Math.hypot(s.x - a.x, s.z - a.z) < 150).slice(0, 12))
      .filter((s) => b.geo.islandAlive[s.id]).map((s) => ({ id: s.id, x: s.x, z: s.z, r: s.r, y: s.y, role: s.role }));
    const place = !a.inMatch ? (b === fb || w.boards.length === 1 ? a.lobbyPlace : null) : null;
    return {
      game: 'stormisle', mode: this.cfg.modeId, venue: b.spec.kind, map: SI_MAP_LABEL[b.spec.kind], t: r3(w.t), window: this.win?.index ?? null,
      tick_sec: SI_TICK_SEC, realtime: true, plan_ttl: SI_PLAN_TTL,
      stage: { index: w.stage, of: w.stages.length, name: stageName, board: v.board, boards: w.boards.length, keep: b.keep, final: b === fb },
      phase: v.phase,
      you: {
        ...v.you, name: a.name, alive: a.alive, eliminated: !a.inMatch, qualified: a.waiting, state: siState(a.state),
        ...(place !== null ? { placement: place } : !a.inMatch ? { lobby_place: a.lobbyPlace } : {}),
        current_plan: wire(a.plan), plan_source: a.planSrc, last_use: a.lastUse,
        sight: SI_SIGHT, scan_range: SI_SCAN_RANGE, grapple_range: SI_GRAPPLE_RANGE,
      },
      drop: v.drop, zone: v.zone, enemies: v.enemies, loot: v.loot, bounty: v.bounty, warnings: v.warnings, cover: v.cover,
      grapple_points: v.grapple_points, islands, alive: v.alive, board_alive: v.board_alive,
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    const w = this.w, a = w.agents[slot];
    if (!a) return { error: 'unknown slot' };
    const held = a.items.filter((s) => s.k >= 1 && s.k <= 5).map((s) => SI_ITEM_KINDS[s.k] as string);
    const spares = a.items.map((s, i) => (s.k >= 11 ? i : -1)).filter((i) => i >= 0);
    const v = siView(w, slot);
    const example = !a.landed && a.alive
      ? { land: v.drop?.suggested ?? [0, 0], stance: 'loot' }
      : { goto: [v.zone.next_x, v.zone.next_z], stance: 'fight', target: v.enemies[0]?.slot ?? null, use: 'none' };
    return {
      realtime: true,
      goto: '[x, z] point to walk to (the server paths over islands and bridges) or null to let your stance choose',
      stance: SI_STANCES, target: 'a visible enemy slot (auto aim and fire) or null for the nearest threat',
      use: ['none', ...new Set(held)], use_at: '[x, z] for smoke (within 20 m) or grapple (within 35 m), or null',
      weapon: spares.length ? spares : 'no spare weapon carried (item slots holding a weapon swap into your hands)',
      land: !a.jumped && a.alive ? `[x, z] landing point within ${v.drop?.reach ?? 0} m of the airship line (airship and intro only)` : 'not used now',
      weapons: SI_WEAPONS.map((x) => ({ kind: x.kind, range: x.range, damage: x.dmg, interval: x.interval })),
      example,
    };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    const a = this.w.agents[slot];
    if (!a) return { ok: false, error: 'unknown slot' };
    if (!this.win) return { ok: false, error: 'no decision tick is open right now: send your plan at the next tick' };
    if (!a.inMatch) return { ok: false, error: 'you are eliminated: your plans no longer count' };
    const v = parseStormPlan(raw, { slots: this.w.agents.length, self: slot });
    if (!v.ok) return v;
    const p = v.plan;
    if (p.use !== 'none') {
      const k = SI_ITEM_KINDS.indexOf(p.use === 'shield' ? 'shield' : p.use);
      if (!a.items.some((s) => s.k === k && s.n > 0)) return { ok: false, error: `you carry no ${p.use} (your items: ${a.items.filter((s) => s.k > 0).map((s) => (s.k >= 11 ? 'spare weapon' : SI_ITEM_KINDS[s.k])).join(', ') || 'none'})` };
    }
    if (p.weapon !== null && !(a.items[p.weapon]?.k >= 11)) return { ok: false, error: `item slot ${p.weapon} holds no spare weapon` };
    this.pending.set(slot, p);
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win) return;
    const w = this.w;
    const actions: Record<number, unknown> = {};
    const fallback: number[] = [];
    for (const a of w.agents) {
      const rng = this.rngs[a.idx];
      if (!a.inMatch) { a.plan = { ...NEUTRAL_PLAN }; continue; }
      const sub = this.pending.get(a.idx);
      const keep = !sub && a.external && w.t - a.planAt <= SI_PLAN_TTL;
      // the driver draws exactly two numbers per call: skip the work but keep every agent's stream in step
      const auto = sub || keep ? (rng(), rng(), null) : siDrive(siView(w, a.idx), this.strats[a.idx], rng);
      if (sub) { a.plan = sub; a.planAt = w.t; a.planSrc = 'you'; a.useDone = sub.use === 'none'; a.swapDone = sub.weapon === null; }
      else if (keep || !auto) { /* keep the agent's last plan (its use already happened) */ }
      else {
        a.plan = auto; a.planSrc = 'fallback'; a.useDone = auto.use === 'none'; a.swapDone = auto.weapon === null;
        if (a.external) { fallback.push(a.idx); this.fallbackCount[a.idx]++; }
      }
      // a landing point the agent chose itself stays chosen (the fallback never moves it; without one it jumps at drop.suggested)
      if (sub && sub.land && a.alive && !a.jumped && a.board >= 0) a.land = w.boards[a.board].clampLand(sub.land[0], sub.land[1]);
      if (a.alive && a.landed && a.board >= 0) w.applyPlan(a, w.boards[a.board]);
      if (a.external) actions[a.idx] = wire(a.plan);
    }
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions, fallback });
    this.win = null;
    this.winIndex++;
    this.nextWindowStep = w.step + STEPS_PER_TICK;
    this.pending.clear();
  }

  frame(): number[] { return this.w.frame(); }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] {
    const a = this.w.pending as GameEvent[];
    this.w.pending = [];
    return [...a, ...this.extra.drain()];
  }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.done && guard++ < 20000) { this.advance(); if (this.win) this.closeWindow(); }
    const w = this.w;
    const order = w.finalOrder();
    const n = w.agents.length;
    const placements = new Array<number>(n);
    order.forEach((s, i) => { placements[s] = i + 1; });
    const fb = w.finalBoard;
    const stats = w.agents.map((a, i) => ({
      place: placements[i], kills: a.kills, damageDealt: Math.round(a.stats.damageDealt), damageTaken: Math.round(a.stats.damageTaken),
      shots: a.stats.shots, hits: a.stats.hits, accuracy: a.stats.shots ? r3(a.stats.hits / a.stats.shots) : 0, chests: a.stats.chests, heals: a.stats.heals,
      stormDamage: Math.round(a.stats.stormDamage), grapples: a.stats.grapples, smokes: a.stats.smokes, scans: a.stats.scans, bountyClaims: a.stats.bountyClaims,
      survived: a.stats.survived, landX: a.stats.landX, landZ: a.stats.landZ, cause: a.inMatch ? 'winner' : a.cause,
      eliminatedBy: -1, lobby: w.boards.length > 1 ? (fb.slots.includes(i) ? -1 : a.board) : 0, finalist: fb.slots.includes(i), fallbackWindows: this.fallbackCount[i],
    }));
    for (const e of w.events) if (e.type === 'down') stats[e.slot as number].eliminatedBy = e.by as number;
    if (w.boards.length > 1) w.agents.forEach((a, i) => { stats[i].lobby = w.boards[0].slots.includes(i) ? 0 : 1; });
    const stateStr = [r3(w.t), w.ended, w.winner, order.join(','), ...w.agents.map((a) => `${r3(a.x)},${r3(a.z)},${r3(a.hp)},${a.kills},${a.elimSeq}`), w.events.length].join('|');
    const events = [...(w.events as GameEvent[]), ...this.extra.all];
    events.push({ t: r3(w.t), type: 'end', placements });
    this.replay = {
      game: 'stormisle', rulesVersion: SI_RULES_VERSION, modeId: this.cfg.modeId, venue: this.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: p.team | 0, kind: p.kind, loadout: toStormLoadout(p.loadout, i) })),
      hz: this.hz, stride: SI_FRAME_STRIDE, frames: this.frames.all, events,
      highlights: w.highlights.slice().sort((x, y) => x.t - y.t), windows: this.windows,
      result: { winnerTeam: w.winner >= 0 ? (this.cfg.participants[w.winner].team | 0) : null, reason: w.ended ?? 'complete', placements, teamScores: placements.map((p) => n - p + 1), duration: r3(w.t), stats, checksum: fnv1a(stateStr) },
    };
    Object.assign(this.replay, {
      stormisle: { mode: this.cfg.modeId, stages: w.stages, titles: this.titles, boards: w.boards.map((b, i) => ({ ...boardExport(b, this.titles[i] ?? ''), collapsed: b.collapsed })) },
      tickSec: SI_TICK_SEC, realtime: true,
    });
    return this.replay;
  }
}

function siState(s: number) { return ['airship', 'glide', 'idle', 'run', 'shoot', 'heal', 'grapple', 'loot', 'down', 'out', 'victory', 'waiting', 'fall'][s] ?? 'idle'; }
