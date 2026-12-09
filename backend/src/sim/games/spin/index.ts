/**
 * PROXPLAY SPIN — GameDef adapter over the existing Spin sim (MatchSim / runMatch, unchanged).
 * Decision windows every 3 s of game time (t = 0, 3, 6, …). An external action {stance, target?, dash?}
 * overrides the participant's StrategyParams for the next 3 s; missing submissions keep the participant's
 * own StrategyConfig (fallback). The replay is the classic Spin `Replay` plus the generic GameReplay fields.
 */
import { FRAME_STRIDE, REPLAY_HZ, RULES_VERSION, SIM_HZ } from '../../types';
import type { AgentSpec, ArenaId, FormatId, PresetId, Replay, StrategyConfig, StrategyParams, TopClass, TopConfig } from '../../types';
import { ARENAS, FORMATS, PRESETS, defaultTop, presetStrategy, validateStrategy, validateTop } from '../../catalog';
import { MatchSim } from '../../sim';
import { baselineAgents } from '../../baseline';
import type { Body, World } from '../../state';
import { EventLog, FrameLog, isObj, placementsFromTeams, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameDef, GameEvent, GameMatch, GameReplay, ModeDef, Participant } from '../types';
import { SPIN_RULES } from './rules';

export const SPIN_WINDOW_SEC = 3;
export const SPIN_STANCES = ['attack', 'defend', 'conserve', 'evade', 'ring-control'] as const;
export type SpinStance = (typeof SPIN_STANCES)[number];
export interface SpinAction { stance: SpinStance; target?: number | null; dash?: boolean }

export const SPIN_MODES: ModeDef[] = [
  { id: '1v1', label: '1v1 Duel', teams: 2, perTeam: 1, ranked: true },
  { id: '2v2', label: '2 v 2', teams: 2, perTeam: 2, ranked: true },
  { id: '4v4', label: '4 v 4', teams: 2, perTeam: 4, ranked: false },
  { id: '5v5', label: '5 v 5', teams: 2, perTeam: 5, ranked: false },
];

/** Stance → StrategyParams overrides (applied on top of the participant's own params). */
const STANCE_PARAMS: Record<SpinStance, Partial<StrategyParams>> = {
  attack: { aggression: 0.92, defense: 0.2, conservation: 0.15, risk: 0.6, escape: 0.15 },
  defend: { aggression: 0.3, defense: 0.95, conservation: 0.55, risk: 0.15, escape: 0.4, positioning: 'center' },
  conserve: { aggression: 0.15, defense: 0.5, conservation: 0.95, risk: 0.1, escape: 0.65 },
  evade: { aggression: 0.05, defense: 0.6, conservation: 0.8, risk: 0.05, escape: 0.95, positioning: 'perimeter' },
  'ring-control': { aggression: 0.65, knockoutPreference: 0.95, risk: 0.7, positioning: 'center', targetSelection: 'edge-closest' },
};

interface SimInternals { w: World; stepCount: number; frames: number[][] }

function toStrategy(x: unknown): StrategyConfig {
  const s = x as StrategyConfig;
  if (s && validateStrategy(s).ok) return { preset: s.preset, params: { ...s.params }, teamTactic: s.teamTactic };
  if (typeof x === 'string' && x in PRESETS) return presetStrategy(x as PresetId);
  if (isObj(x) && typeof x.preset === 'string' && x.preset in PRESETS) return presetStrategy(x.preset as PresetId);
  return presetStrategy('balanced-tactician');
}

function toTop(x: unknown): TopConfig {
  return x && validateTop(x as TopConfig).ok ? { ...(x as TopConfig) } : defaultTop('balance');
}

export function validateSpinAction(raw: unknown, ctx: { teams: number[]; alive: boolean[]; me: number }): { ok: true; action: SpinAction } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object like {"stance":"attack"}' };
  const uk = unknownKeys(raw, ['stance', 'target', 'dash']);
  if (uk) return { ok: false, error: uk };
  if (typeof raw.stance !== 'string' || !(SPIN_STANCES as readonly string[]).includes(raw.stance)) {
    return { ok: false, error: `stance must be one of ${SPIN_STANCES.join('|')}` };
  }
  const a: SpinAction = { stance: raw.stance as SpinStance };
  if (raw.target !== undefined && raw.target !== null) {
    const t = raw.target;
    if (typeof t !== 'number' || !Number.isInteger(t) || t < 0 || t >= ctx.teams.length) return { ok: false, error: `target must be an enemy slot index 0..${ctx.teams.length - 1} or null` };
    if (ctx.teams[t] === ctx.teams[ctx.me]) return { ok: false, error: `target ${t} is on your team; choose an enemy slot` };
    if (!ctx.alive[t]) return { ok: false, error: `target ${t} is already knocked out` };
    a.target = t;
  }
  if (raw.dash !== undefined) {
    if (typeof raw.dash !== 'boolean') return { ok: false, error: 'dash must be a boolean' };
    a.dash = raw.dash;
  }
  return { ok: true, action: a };
}

class SpinMatch implements GameMatch {
  readonly hz = REPLAY_HZ;
  readonly stride = FRAME_STRIDE;
  private sim: MatchSim;
  private specs: AgentSpec[];
  private base: StrategyConfig[];
  private active: (SpinAction | null)[];
  private pending = new Map<number, SpinAction>();
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private nextWindowStep = 0;
  private windows: GameReplay['windows'] = [];
  private extra = new EventLog();
  private frameLog = new FrameLog();
  private replay: GameReplay | null = null;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    const mode = SPIN_MODES.find((m) => m.id === cfg.modeId) ?? SPIN_MODES[0];
    const arena = (cfg.venue && cfg.venue in ARENAS ? cfg.venue : 'titanium') as ArenaId;
    this.base = cfg.participants.map((p) => toStrategy(p.strategy));
    this.specs = cfg.participants.map((p, i) => ({
      id: p.id, name: p.name, ownerId: p.kind, ownerName: p.ownerName, team: p.team | 0,
      top: toTop(p.loadout),
      // the sim keeps this object by reference: we mutate .params/.teamTactic per window
      strategy: { ...this.base[i], params: { ...this.base[i].params } },
      policy: { kind: 'rule' as const },
    }));
    this.active = this.specs.map(() => null);
    this.sim = new MatchSim({ seed: cfg.seed >>> 0, format: mode.id as FormatId, arena, rulesVersion: RULES_VERSION }, this.specs);
    // the constructor pushed the initial frame
    this.internals.frames.forEach((f) => this.frameLog.push(f));
  }

  private get internals(): SimInternals { return this.sim as unknown as SimInternals; }
  get done() { return this.sim.done; }
  get time() { return this.sim.time; }
  get window() { return this.win; }

  advance(): void {
    if (this.win || this.sim.done) return;
    const it = this.internals;
    while (!this.sim.done && it.stepCount < this.nextWindowStep) this.stepOnce();
    if (this.sim.done) return;
    this.win = { index: this.winIndex, gameTime: r3(this.sim.time) };
    this.pending.clear();
    this.extra.push({ t: r3(this.sim.time), type: 'window', index: this.winIndex });
  }

  private stepOnce() {
    const it = this.internals;
    const w = it.w;
    // dash:false → keep dash on cooldown during this window
    for (const b of w.bodies) {
      const a = this.active[b.idx];
      if (a && a.dash === false && b.alive) b.dashCd = Math.max(b.dashCd, 0.1);
    }
    const n0 = it.frames.length;
    const decided = it.stepCount % (SIM_HZ / 10) === 0;
    this.sim.step();
    // target preference: after the policy decided, steer toward the requested enemy for the rest of the tick
    if (decided) for (const b of w.bodies) this.applyTarget(w, b);
    for (let i = n0; i < it.frames.length; i++) this.frameLog.push(it.frames[i]);
  }

  private applyTarget(w: World, b: Body) {
    const a = this.active[b.idx];
    if (!a || a.target == null || !b.alive) return;
    const t = w.bodies[a.target];
    if (!t || !t.alive || t.team === b.team) return;
    if (a.stance === 'evade' || a.stance === 'conserve') { b.targetIdx = t.idx; return; }
    if (b.targetIdx === t.idx) return;
    b.targetIdx = t.idx;
    const lead = Math.min(0.4, Math.hypot(t.x - b.x, t.z - b.z) / 6);
    let dx = t.x + t.vx * lead - b.x, dz = t.z + t.vz * lead - b.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    b.action = { ...b.action, moveX: dx, moveZ: dz, thrust: Math.max(b.action.thrust, 0.45 + 0.4 * b.spec.strategy.params.aggression) };
  }

  observe(slot: number): Record<string, unknown> {
    const w = this.internals.w;
    const me = w.bodies[slot];
    if (!me) return { error: 'unknown slot' };
    const pub = (b: Body) => ({ slot: b.idx, name: b.spec.name, team: b.team, alive: b.alive, x: r3(b.x), z: r3(b.z), vx: r3(b.vx), vz: r3(b.vz), spin: r3(Math.max(0, b.spin)), guarding: b.guard, mass: r3(b.stats.mass) });
    return {
      game: 'spin', mode: this.cfg.modeId, t: r3(w.t), timeLimit: w.timeLimit, window: this.win?.index ?? null, windowSec: SPIN_WINDOW_SEC,
      arenaRadius: 5, scores: [...w.scores],
      you: { ...pub(me), stats: me.stats, dashReady: me.dashCd <= 0, stance: this.active[slot]?.stance ?? null, preset: this.base[slot].preset },
      allies: w.bodies.filter((b) => b.team === me.team && b !== me).map(pub),
      enemies: w.bodies.filter((b) => b.team !== me.team).map(pub),
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    const w = this.internals.w;
    const me = w.bodies[slot];
    return {
      stance: [...SPIN_STANCES],
      target: me ? w.bodies.filter((b) => b.alive && b.team !== me.team).map((b) => b.idx) : [],
      dash: [true, false],
      example: { stance: 'attack', target: me ? (w.bodies.find((b) => b.alive && b.team !== me.team)?.idx ?? null) : null, dash: true },
    };
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision window is open' };
    const w = this.internals.w;
    if (!Number.isInteger(slot) || slot < 0 || slot >= w.bodies.length) return { ok: false, error: 'unknown slot' };
    if (!w.bodies[slot].alive) return { ok: false, error: 'your top is knocked out' };
    const v = validateSpinAction(raw, { teams: w.bodies.map((b) => b.team), alive: w.bodies.map((b) => b.alive), me: slot });
    if (!v.ok) return v;
    this.pending.set(slot, v.action);
    return { ok: true };
  }

  closeWindow(): void {
    if (!this.win) return;
    const actions: Record<number, unknown> = {};
    const fallback: number[] = [];
    const w = this.internals.w;
    for (let i = 0; i < this.specs.length; i++) {
      const a = this.pending.get(i) ?? null;
      const strat = this.specs[i].strategy;
      if (a) {
        this.active[i] = a;
        const p: StrategyParams = { ...this.base[i].params, ...STANCE_PARAMS[a.stance] };
        if (a.dash === true) { p.conservation = Math.max(0, p.conservation - 0.3); p.aggression = Math.min(1, p.aggression + 0.1); }
        strat.params = p;
        actions[i] = a;
      } else {
        this.active[i] = null;
        strat.params = { ...this.base[i].params };
        if (w.bodies[i].alive) fallback.push(i);
        actions[i] = { strategy: this.base[i].preset };
      }
    }
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions, fallback });
    this.win = null;
    this.winIndex++;
    this.nextWindowStep = this.internals.stepCount + SPIN_WINDOW_SEC * SIM_HZ;
    this.pending.clear();
  }

  frame(): number[] { return this.sim.frame(); }
  drainFrames(): number[][] { return this.frameLog.drain(); }
  drainEvents(): GameEvent[] {
    const simEv = this.sim.drainEvents() as unknown as GameEvent[];
    const ex = this.extra.drain();
    return [...simEv, ...ex].sort((a, b) => a.t - b.t);
  }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.sim.done && guard++ < 100000) {
      this.advance();
      if (this.win) this.closeWindow();
    }
    const rep: Replay = this.sim.finish();
    const teams = this.specs.map((s) => s.team);
    const nTeams = Math.max(2, ...teams.map((t) => t + 1));
    const teamPlace = Array.from({ length: nTeams }, (_, t) => (rep.result.winnerTeam === null ? 1 : t === rep.result.winnerTeam ? 1 : 2));
    const out = {
      ...rep,
      game: 'spin' as const,
      modeId: this.cfg.modeId,
      venue: rep.config.arena,
      seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: p.team | 0, kind: p.kind, loadout: this.specs[i].top })),
      stride: FRAME_STRIDE,
      events: [...(rep.events as unknown as GameEvent[]), ...this.extra.all].sort((a, b) => a.t - b.t),
      windows: this.windows,
      result: {
        ...rep.result,
        placements: placementsFromTeams(teams, teamPlace),
        stats: rep.result.agentStats.map((s, i) => ({
          survived: s.survived, koKind: s.koKind ?? '', eliminations: s.eliminations, damageDealt: s.damageDealt, damageTaken: s.damageTaken,
          collisions: s.collisions, dashes: s.dashes, finalSpin: s.finalSpin, energyEfficiency: s.energyEfficiency,
          fallbackWindows: this.windows.filter((wd) => wd.fallback.includes(i)).length,
        })),
      },
    };
    this.replay = out as unknown as GameReplay;
    return this.replay;
  }
}

const NAME_CLASS: TopClass[] = ['attack', 'defense', 'stamina', 'balance'];

export const SPIN: GameDef = {
  id: 'spin',
  name: 'ProxPlay Spin',
  tagline: 'Precision engineered spinning tops clash in a bowl arena: spin outs, ring outs and bursts.',
  modes: SPIN_MODES,
  windowEveryGameSec: SPIN_WINDOW_SEC,
  venues: (Object.keys(ARENAS) as ArenaId[]).map((id) => ({ id, label: ARENAS[id].label, description: ARENAS[id].description })),
  defaultLoadout: (variant?: string) => defaultTop((NAME_CLASS.includes(variant as TopClass) ? variant : 'balance') as TopClass),
  validateLoadout: (x: unknown) => validateTop(x as TopConfig),
  defaultStrategy: (preset?: string) => presetStrategy((preset && preset in PRESETS ? preset : 'balanced-tactician') as PresetId),
  strategyPresets: (Object.keys(PRESETS) as PresetId[]).map((id) => ({ id, label: PRESETS[id].label, description: PRESETS[id].description })),
  houseParticipants(modeId: string, team: number, seed: number): Participant[] {
    const fmt = (modeId in FORMATS ? modeId : '1v1') as FormatId;
    return baselineAgents(fmt, team, seed).map((a) => ({
      id: a.id, name: a.name, ownerName: a.ownerName, team: a.team, kind: 'house' as const, loadout: a.top, strategy: a.strategy,
    }));
  },
  createMatch: (cfg) => new SpinMatch(cfg),
  rulesMarkdown: SPIN_RULES,
};
