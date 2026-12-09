/**
 * TANK RIOT: GameMatch implementation. Strictly turn based: one decision window per turn, only the acting tank
 * decides (`actingSlots()`). A turn plays out as drive, aim, fire, flight, impacts, settle; the whole animation is
 * produced as 30 Hz frames when the window closes, so live viewers watch it in real time.
 */
import { fnv1a, mulberry32, type Rng } from '../../rng';
import { EventLog, FrameLog, isObj, r3, unknownKeys } from '../common';
import type { DecisionWindow, GameEvent, GameMatch, GameReplay, Participant } from '../types';
import { tankRiotDecide, type TrBotView } from './ai';
import { toTankRiotLoadout, toTankRiotStrategy } from './catalog';
import {
  TANKRIOT_FRAME_STRIDE, TANKRIOT_GLOBAL_FIELDS, TANKRIOT_REPLAY_HZ, TANKRIOT_RULES_VERSION, TankRiotPhase, TR_ANGLE_MAX, TR_ANGLE_MIN,
  TR_CHASSIS_DEFS, TR_CLUSTER_N, TR_CLUSTER_SPREAD, TR_COLS, TR_CRATE_PICK, TR_DIRECT_BONUS, TR_DRIVE_SPEED, TR_DX, TR_FALL_SAFE,
  TR_GRAVITY, TR_GUST, TR_HIT_R, TR_HIT_Y, TR_LASER_RANGE, TR_MAX_FLIGHT, TR_MAX_HEALTH, TR_MAX_PROJ, TR_MAX_SPEED, TR_MINE_TRIGGER,
  TR_PIVOT_Y, TR_BARREL, TR_POWER_JITTER, TR_SHIELD, TR_SIM_DT, TR_WEAPONS, TR_WEAPON_DEFS, TR_WIDTH, TR_WIND_ACCEL, TR_WIND_MAX,
  type TankRiotAction, type TankRiotStrategy, type TrChassisDef, type TrCrate, type TrCrateKind, type TrMine, type TrStructure,
  type TrWeaponDef, type TrWeaponId,
} from './types';
import { applyCrater, generateArena, launch, stepProjectile, surfaceAt, tiltAt, traceLaser, simulateDrive, type TrHit, type TrProjectile, type TrWorld } from './world';

const HZ = TANKRIOT_REPLAY_HZ;
const FRAME_DT = 1 / HZ;
const INTRO_SEC = 2.4, TURN_SEC = 1.2, AIM_SEC = 0.5, SHIELD_SEC = 0.9, LASER_SEC = 0.8, IMPACT_SEC = 0.35, END_SEC = 3;
const HAZARD_RISE = 1.5, HAZARD_DMG = 10;

const r1 = (x: number) => Math.round(x * 10) / 10 || 0;
const deg = (rad: number) => (rad * 180) / Math.PI;

interface Tank {
  x: number; y: number; tilt: number; health: number; shield: number; alive: boolean; aim: number;
  team: number; ch: TrChassisDef; ammo: Record<TrWeaponId, number>;
  diedAt: number; hpAtTurn: number; minHealth: number; hurt: boolean;
}
interface ShotRecord {
  turn: number; slot: number; weapon: TrWeaponId; angle: number; power: number; move: number; from_x: number; wind: number;
  landed: { x: number; y: number } | null; hits: { slot: number; damage: number }[];
}

/** Validates the raw action shape (not ammo / fuel vs state). */
export function parseTankRiotAction(raw: unknown): { ok: true; action: TankRiotAction } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'action must be a JSON object like {"move": 0, "weapon": "shell", "angle": 45, "power": 70}' };
  const uk = unknownKeys(raw, ['move', 'weapon', 'angle', 'power']);
  if (uk) return { ok: false, error: uk };
  if (typeof raw.weapon !== 'string' || !TR_WEAPONS.includes(raw.weapon as TrWeaponId)) return { ok: false, error: `weapon is required, one of ${TR_WEAPONS.join('|')}` };
  const weapon = raw.weapon as TrWeaponId;
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  if (raw.move !== undefined && !num(raw.move)) return { ok: false, error: 'move must be a number of metres (negative = toward x=0, positive = toward x=128)' };
  if (weapon !== 'shield') {
    if (!num(raw.angle)) return { ok: false, error: `angle is required: degrees from ${TR_ANGLE_MIN} to ${TR_ANGLE_MAX} (0 = toward +x, 90 = straight up, 180 = toward -x)` };
    if (!num(raw.power)) return { ok: false, error: 'power is required: 0..100 (percent of your max launch speed)' };
  } else {
    if (raw.angle !== undefined && !num(raw.angle)) return { ok: false, error: 'angle must be a number' };
    if (raw.power !== undefined && !num(raw.power)) return { ok: false, error: 'power must be a number' };
  }
  const angle = num(raw.angle) ? (raw.angle as number) : 90;
  const power = num(raw.power) ? (raw.power as number) : 0;
  if (angle < TR_ANGLE_MIN || angle > TR_ANGLE_MAX) return { ok: false, error: `angle must be between ${TR_ANGLE_MIN} and ${TR_ANGLE_MAX} degrees` };
  if (power < 0 || power > 100) return { ok: false, error: 'power must be between 0 and 100' };
  return { ok: true, action: { move: r1(num(raw.move) ? (raw.move as number) : 0), weapon, angle: r1(angle), power: r1(power) } };
}

/** Turn order: FFA in slot order, team modes interleave teams (A1, B1, A2, B2). */
export function tankRiotTurnOrder(teams: number[]): number[] {
  const ids = [...new Set(teams)];
  const by = ids.map((t) => teams.map((x, i) => (x === t ? i : -1)).filter((i) => i >= 0));
  if (by.every((g) => g.length === 1)) return teams.map((_, i) => i);
  const out: number[] = [];
  const max = Math.max(...by.map((g) => g.length));
  for (let k = 0; k < max; k++) for (const g of by) if (g[k] !== undefined) out.push(g[k]);
  return out;
}

export class TankRiotMatch implements GameMatch {
  readonly hz = HZ;
  readonly stride = TANKRIOT_FRAME_STRIDE;
  readonly maxTurns: number;
  readonly suddenDeathTurn: number;
  private n: number;
  private teams: number[];
  private order: number[];
  private cur = 0;
  private strat: TankRiotStrategy[];
  private rng: Rng;
  private drng: Rng[];
  private h: number[];
  private h0: number[];
  private structures: TrStructure[];
  private s0: TrStructure[];
  private tanks: Tank[];
  private crates: TrCrate[] = [];
  private mines: TrMine[] = [];
  private proj: TrProjectile[] = [];
  private wind = 0;
  private turn = 0;
  private round = 1;
  private hazard = -3;
  private sd = false;
  private phase = TankRiotPhase.Intro;
  private weaponInFlight = -1;
  private t = 0;
  private frameK = 0;
  private seq = 0;
  private nextId = 1;
  private win: DecisionWindow | null = null;
  private winIndex = 0;
  private pending: TankRiotAction | null = null;
  private windows: GameReplay['windows'] = [];
  private ev = new EventLog<GameEvent>();
  private worldLog: GameEvent[] = [];
  private frames = new FrameLog();
  private highlights: GameReplay['highlights'] = [];
  private shots: ShotRecord[] = [];
  private shot: ShotRecord | null = null;
  private killsThisShot: number[] = [];
  private finished = false;
  private winnerTeam: number | null = null;
  private reason = 'last_standing';
  private place: number[];
  private st: { dealt: number; taken: number; shots: number; hits: number; direct: number; kills: number; longest: number; crates: number; shields: number }[];
  private replay: GameReplay | null = null;

  constructor(private cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }) {
    const ps = cfg.participants;
    this.n = ps.length;
    if (this.n < 2 || this.n > 6) throw new Error('tankriot requires 2..6 participants');
    this.teams = ps.map((p, i) => (Number.isInteger(p.team) ? p.team : i));
    this.order = tankRiotTurnOrder(this.teams);
    this.strat = ps.map((p) => toTankRiotStrategy(p.strategy));
    const seed = cfg.seed >>> 0;
    this.rng = mulberry32(seed ^ 0x7a2e9c11);
    this.drng = ps.map((_, i) => mulberry32((seed * 2246822519 + 0x2000 * (i + 1)) >>> 0));
    this.maxTurns = this.n <= 2 ? 30 : 44;
    this.suddenDeathTurn = this.n <= 2 ? 17 : 25;
    const arena = generateArena(seed, this.teams);
    this.h = arena.h; this.h0 = arena.h.slice();
    this.structures = arena.structures; this.s0 = arena.structures.map((s) => ({ ...s }));
    this.tanks = ps.map((p, i) => {
      const ch = TR_CHASSIS_DEFS[toTankRiotLoadout(p.loadout).chassis];
      const ammo = {} as Record<TrWeaponId, number>;
      for (const w of TR_WEAPONS) ammo[w] = TR_WEAPON_DEFS[w].ammo === -1 ? -1 : TR_WEAPON_DEFS[w].ammo + (ch.bonus[w] ?? 0);
      const x = arena.spawns[i];
      const y = surfaceAt(this.world, x, 99);
      return { x, y, tilt: 0, health: TR_MAX_HEALTH, shield: 0, alive: true, aim: x < TR_WIDTH / 2 ? Math.PI / 4 : (3 * Math.PI) / 4, team: this.teams[i], ch, ammo, diedAt: -1, hpAtTurn: TR_MAX_HEALTH, minHealth: TR_MAX_HEALTH, hurt: false };
    });
    for (const tk of this.tanks) tk.tilt = tiltAt(this.world, tk.x, tk.y);
    this.place = ps.map(() => 0);
    this.st = ps.map(() => ({ dealt: 0, taken: 0, shots: 0, hits: 0, direct: 0, kills: 0, longest: 0, crates: 0, shields: 0 }));
    this.wind = r1((this.rng() * 2 - 1) * 5);
    this.frames.push(this.writeFrame()); this.frameK = 1;
    this.emit({ t: 0, type: 'arena', width: TR_WIDTH, tanks: this.n, structures: this.structures.length, wind: this.wind });
    this.span(INTRO_SEC, TankRiotPhase.Intro);
    this.beginTurn();
  }

  get done() { return this.finished; }
  get time() { return r3(this.t); }
  get window() { return this.win; }
  /** Slots that must act in the open window (turn based: only the acting tank). */
  actingSlots(): number[] { return this.win ? [this.actor] : []; }
  private get actor() { return this.order[this.cur]; }
  /** world view for the pure helpers */
  private get world(): TrWorld { return { h: this.h, structures: this.structures, tanks: this.tanks }; }

  /** Live viewers joining mid match: initial arena + every world change so far (craters, structures, crates, mines). */
  liveExtra(): Record<string, unknown> {
    return { terrain: { dx: TR_DX, heights: this.h0 }, structures: this.s0, worldLog: this.worldLog.slice(), order: this.order, maxTurns: this.maxTurns, suddenDeathTurn: this.suddenDeathTurn };
  }

  // ------------------------------------------------------------------ timeline
  private emit(e: GameEvent) { this.ev.push(e); }
  private worldEv(e: GameEvent) { e.n = this.seq++; this.worldLog.push(e); this.emit(e); }
  private writeFrame(): number[] {
    const S = TANKRIOT_FRAME_STRIDE;
    const f: number[] = new Array(this.n * S + TANKRIOT_GLOBAL_FIELDS).fill(0);
    const act = !this.finished && this.phase !== TankRiotPhase.Intro ? this.actor : -1;
    for (let s = 0; s < this.n; s++) {
      const k = this.tanks[s], o = s * S;
      f[o] = r3(k.x); f[o + 1] = r3(k.y); f[o + 2] = r3(k.tilt); f[o + 3] = r1(k.health); f[o + 4] = r1(k.shield);
      f[o + 5] = k.alive ? 1 : 0; f[o + 6] = r3(k.aim); f[o + 7] = s === act ? 1 : 0;
    }
    const g = this.n * S;
    f[g] = this.wind; f[g + 1] = this.turn; f[g + 2] = this.phase; f[g + 3] = r3(this.hazard); f[g + 4] = this.round; f[g + 5] = act; f[g + 6] = this.weaponInFlight;
    for (let i = 0; i < TR_MAX_PROJ; i++) {
      const p = this.proj[i];
      if (p) { f[g + 7 + i * 3] = r3(p.x); f[g + 8 + i * 3] = r3(p.y); f[g + 9 + i * 3] = TR_WEAPONS.indexOf(p.w.id) + 1; }
    }
    return f;
  }
  /** advance game time by dt, emitting frames at 30 Hz */
  private tick(dt: number, phase: TankRiotPhase) {
    this.phase = phase;
    this.t += dt;
    while (this.frameK * FRAME_DT <= this.t + 1e-9) { this.frames.push(this.writeFrame()); this.frameK++; }
  }
  private span(sec: number, phase: TankRiotPhase) {
    const steps = Math.max(1, Math.round(sec * HZ));
    for (let i = 0; i < steps; i++) this.tick(sec / steps, phase);
  }

  // ------------------------------------------------------------------ turns
  private beginTurn() {
    this.turn++;
    const slot = this.actor;
    const me = this.tanks[slot];
    if (me.shield > 0) { me.shield = 0; this.emit({ t: r3(this.t), type: 'shield_down', slot }); }
    me.hurt = me.health < me.hpAtTurn - 0.01;
    me.hpAtTurn = me.health;
    if (this.turn > 1) this.wind = r1(Math.max(-TR_WIND_MAX, Math.min(TR_WIND_MAX, this.wind * 0.55 + (this.rng() * 2 - 1) * 4.5)));
    if (this.turn >= this.suddenDeathTurn) {
      if (!this.sd) {
        this.sd = true;
        this.hazard = Math.max(this.hazard, Math.min(...this.h) - 1.5);
        this.emit({ t: r3(this.t), type: 'sudden_death', turn: this.turn });
        this.highlights.push({ t: r3(this.t), label: 'Sudden death: the plasma flood rises', intensity: 0.6 });
      }
      this.hazard = r3(this.hazard + HAZARD_RISE);
      this.emit({ t: r3(this.t), type: 'hazard', level: this.hazard });
    }
    if (this.turn >= 3 && this.crates.length < 3 && this.rng() < 0.35) this.spawnCrate();
    this.emit({ t: r3(this.t), type: 'turn', slot, turn: this.turn, round: this.round, wind: this.wind });
    this.span(TURN_SEC, TankRiotPhase.Turn);
  }

  private spawnCrate() {
    let x = 0;
    for (let k = 0; k < 6; k++) {
      x = r1(6 + this.rng() * (TR_WIDTH - 12));
      if (!this.tanks.some((t) => t.alive && Math.abs(t.x - x) < 5) && !this.structures.some((s) => s.hp > 0 && x > s.x0 - 1 && x < s.x1 + 1)) break;
    }
    const r = this.rng();
    const kind: TrCrateKind = r < 0.4 ? 'repair' : r < 0.85 ? 'ammo' : 'shield';
    const pool: TrWeaponId[] = ['heavy', 'rocket', 'cluster', 'laser', 'mine'];
    const c: TrCrate = { id: this.nextId++, x, y: r3(surfaceAt(this.world, x, 99)), kind, ...(kind === 'ammo' ? { weapon: pool[Math.floor(this.rng() * pool.length)] } : {}) };
    this.crates.push(c);
    this.worldEv({ t: r3(this.t), type: 'crate', id: c.id, x: c.x, y: c.y, kind: c.kind, ...(c.weapon ? { weapon: c.weapon } : {}) });
  }

  advance(): void {
    if (this.win || this.finished) return;
    this.win = { index: this.winIndex, gameTime: r3(this.t) };
    this.pending = null;
    this.emit({ t: r3(this.t), type: 'window', index: this.winIndex, slot: this.actor });
  }

  // ------------------------------------------------------------------ agent interface
  private shotView(s: ShotRecord) { return { ...s }; }
  observe(slot: number): Record<string, unknown> {
    if (slot < 0 || slot >= this.n || !Number.isInteger(slot)) return { error: 'unknown slot' };
    const me = this.tanks[slot];
    const terrain: number[] = [];
    for (let x = 0; x <= TR_WIDTH + 1e-9; x += 2) terrain.push(r1(this.h[Math.round(x / TR_DX)]));
    return {
      game: 'tankriot', mode: this.cfg.modeId, t: r3(this.t), window: this.win?.index ?? null,
      turn: this.turn, max_turns: this.maxTurns, round: this.round,
      your_turn: !this.finished && !!this.win && this.actor === slot, acting_slot: this.finished ? null : this.actor,
      turn_order: this.order.filter((s) => this.tanks[s].alive),
      wind: this.wind,
      sudden_death: { active: this.sd, from_turn: this.suddenDeathTurn, hazard_level: r1(this.hazard), rise_per_turn: HAZARD_RISE, damage_per_turn: HAZARD_DMG },
      physics: {
        world_width: TR_WIDTH, gravity: TR_GRAVITY, max_speed: TR_MAX_SPEED, wind_accel_per_unit: TR_WIND_ACCEL, gust_max: TR_GUST,
        pivot_height: TR_PIVOT_Y, barrel_length: TR_BARREL, tank_hit_radius: TR_HIT_R, tank_hit_center_height: TR_HIT_Y,
        weapons: Object.fromEntries(TR_WEAPONS.map((w) => { const d = TR_WEAPON_DEFS[w]; return [w, { speed: d.speed, wind: d.wind, gravity: d.gravity, damage: d.damage, radius: d.radius }]; })),
      },
      you: {
        slot, team: me.team, chassis: me.ch.id, x: r1(me.x), y: r1(me.y), health: r1(me.health), shield: r1(me.shield), alive: me.alive,
        fuel: me.ch.fuel, power_scale: me.ch.power, armor: me.ch.armor, ammo: { ...me.ammo }, aim_deg: r1(deg(me.aim)),
      },
      tanks: this.tanks.map((t, i) => ({
        slot: i, name: this.cfg.participants[i].name, team: t.team, chassis: t.ch.id, x: r1(t.x), y: r1(t.y), health: r1(t.health), shield: r1(t.shield),
        alive: t.alive, is_you: i === slot, is_ally: i !== slot && t.team === me.team, dx: r1(t.x - me.x), dy: r1(t.y - me.y),
      })),
      terrain: { x0: 0, step: 2, heights: terrain },
      structures: this.structures.filter((s) => s.hp > 0).map((s) => ({ id: s.id, kind: s.kind, x0: s.x0, x1: s.x1, base: r1(s.base), top: r1(s.top), hp: r1(s.hp) })),
      crates: this.crates.map((c) => ({ ...c, y: r1(c.y) })),
      mines: this.mines.map((m) => ({ ...m, y: r1(m.y) })),
      last_shots: this.shots.slice(-8).map((s) => this.shotView(s)),
      your_last_shot: (() => { for (let i = this.shots.length - 1; i >= 0; i--) if (this.shots[i].slot === slot) return this.shotView(this.shots[i]); return null; })(),
    };
  }

  legalActions(slot: number): Record<string, unknown> {
    if (this.finished || !this.win || slot !== this.actor) return { your_turn: false, actions: [], note: 'wait for your turn' };
    const me = this.tanks[slot];
    const weapons = TR_WEAPONS.filter((w) => me.ammo[w] === -1 || me.ammo[w] > 0);
    const foe = this.tanks.map((t, i) => ({ t, i })).filter(({ t, i }) => t.alive && i !== slot && t.team !== me.team).sort((a, b) => Math.abs(a.t.x - me.x) - Math.abs(b.t.x - me.x))[0];
    const right = foe ? foe.t.x >= me.x : me.x < TR_WIDTH / 2;
    return {
      your_turn: true,
      weapons, ammo: { ...me.ammo },
      move: { min: -me.ch.fuel, max: me.ch.fuel, unit: 'm' },
      angle: { min: TR_ANGLE_MIN, max: TR_ANGLE_MAX, unit: 'deg', note: '0 = toward +x, 90 = up, 180 = toward -x' },
      power: { min: 0, max: 100 },
      example: { move: 0, weapon: 'shell', angle: right ? 50 : 130, power: 70 },
    };
  }

  private check(slot: number, a: TankRiotAction): string | null {
    const me = this.tanks[slot];
    if (!me.alive) return 'your tank is destroyed';
    if (me.ammo[a.weapon] === 0) return `no ${a.weapon} ammo left (ammo: ${TR_WEAPONS.filter((w) => me.ammo[w] !== 0).join(', ')})`;
    if (Math.abs(a.move) > me.ch.fuel + 1e-9) return `move must be between -${me.ch.fuel} and ${me.ch.fuel} metres for your ${me.ch.label} chassis`;
    return null;
  }

  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string } {
    if (!this.win) return { ok: false, error: 'no decision window is open' };
    if (slot !== this.actor) return { ok: false, error: `it is not your turn (acting slot is ${this.actor})` };
    const v = parseTankRiotAction(raw);
    if (!v.ok) return v;
    const err = this.check(slot, v.action);
    if (err) return { ok: false, error: err };
    this.pending = v.action;
    return { ok: true };
  }

  private botView(slot: number): TrBotView {
    const me = this.tanks[slot];
    return {
      world: { h: this.h, structures: this.structures, tanks: this.tanks.map((t) => ({ x: t.x, y: t.y, alive: t.alive, team: t.team })) },
      slot, team: me.team, health: this.tanks.map((t) => t.health), shield: this.tanks.map((t) => t.shield), ammo: { ...me.ammo },
      fuel: me.ch.fuel, powerScale: me.ch.power, wind: this.wind, crates: this.crates.slice(), mines: this.mines.slice(), hurt: me.hurt,
    };
  }

  closeWindow(): void {
    if (!this.win) return;
    const slot = this.actor;
    // the acting slot's rng is consumed every window, so submissions never shift the streams
    let auto = tankRiotDecide(this.strat[slot].preset, this.botView(slot), this.drng[slot]);
    if (this.check(slot, auto)) auto = { move: 0, weapon: 'shell', angle: this.tanks[slot].x < TR_WIDTH / 2 ? 50 : 130, power: 65 };
    const sub = this.pending;
    const act = sub ?? auto;
    this.windows.push({ index: this.win.index, t: this.win.gameTime, actions: { [slot]: act }, fallback: sub ? [] : [slot] });
    this.win = null;
    this.winIndex++;
    this.pending = null;
    this.resolve(slot, act);
  }

  // ------------------------------------------------------------------ resolution
  private resolve(slot: number, a: TankRiotAction) {
    const me = this.tanks[slot];
    const fromX = me.x;
    this.killsThisShot = [];
    // 1. drive
    if (a.move !== 0 && me.alive) this.drive(slot, a.move);
    // 2. aim
    if (me.alive) {
      const target = (a.angle * Math.PI) / 180;
      const from = me.aim;
      if (a.weapon !== 'shield' || Math.abs(target - from) > 1e-6) {
        const steps = Math.round(AIM_SEC * HZ);
        this.emit({ t: r3(this.t), type: 'aim', slot, angle: a.angle, power: a.power, weapon: a.weapon });
        for (let i = 1; i <= steps; i++) { const u = i / steps; me.aim = from + (target - from) * (u * u * (3 - 2 * u)); this.tick(1 / HZ, TankRiotPhase.Aim); }
        me.aim = target;
      }
    }
    // 3. fire
    this.shot = { turn: this.turn, slot, weapon: a.weapon, angle: a.angle, power: a.power, move: r1(me.x - fromX), from_x: r1(me.x), wind: this.wind, landed: null, hits: [] };
    if (me.alive) {
      if (a.weapon !== 'shell') me.ammo[a.weapon] = Math.max(0, me.ammo[a.weapon] - 1);
      if (a.weapon === 'shield') {
        me.shield = TR_SHIELD; this.st[slot].shields++;
        this.emit({ t: r3(this.t), type: 'shield_up', slot, amount: TR_SHIELD });
        this.span(SHIELD_SEC, TankRiotPhase.Aim);
      } else if (a.weapon === 'laser') this.fireLaser(slot, a);
      else this.fireProjectile(slot, a);
    }
    // 4. settle + hazard
    this.settle();
    if (this.sd) {
      for (let s = 0; s < this.n; s++) {
        const t = this.tanks[s];
        if (t.alive && t.y < this.hazard) this.damage(s, HAZARD_DMG, -1, 'hazard', true);
      }
      this.reap(-1);
    }
    const rec = this.shot;
    if (rec && a.weapon !== 'shield') this.shots.push(rec);
    this.shot = null;
    if (this.killsThisShot.length >= 2) this.highlights.push({ t: r3(this.t), label: `Multi kill: ${this.nm(slot)} takes out ${this.killsThisShot.length} tanks`, intensity: 1 });
    // 5. result or next turn
    const aliveTeams = [...new Set(this.tanks.filter((t) => t.alive).map((t) => t.team))];
    if (aliveTeams.length === 1) return this.endMatch(aliveTeams[0], this.isTeamMode() ? 'team_wipe' : 'last_standing');
    if (aliveTeams.length === 0) { const w = this.lastStandingTeam(); return this.endMatch(w, w === null ? 'draw' : this.isTeamMode() ? 'team_wipe' : 'last_standing'); }
    if (this.turn >= this.maxTurns) return this.endTurnLimit();
    this.nextActor();
    this.beginTurn();
  }

  private nextActor() {
    for (let k = 1; k <= this.order.length; k++) {
      const i = (this.cur + k) % this.order.length;
      if (this.tanks[this.order[i]].alive) {
        if (i <= this.cur) this.round++;
        this.cur = i;
        return;
      }
    }
  }

  private drive(slot: number, dx: number) {
    const me = this.tanks[slot];
    const d = simulateDrive(this.world, slot, dx, me.ch.fuel);
    const from = me.x;
    this.emit({ t: r3(this.t), type: 'move', slot, from: r1(from), to: r1(d.x), blocked: d.blocked });
    const stepDt = 0.1 / TR_DRIVE_SPEED;
    let prevY = me.y;
    for (const p of d.path) {
      me.x = p.x; me.y = p.y; me.tilt = tiltAt(this.world, me.x, me.y);
      if (prevY - p.y > TR_FALL_SAFE) this.damage(slot, Math.min(35, Math.round((prevY - p.y - TR_FALL_SAFE) * 3)), -1, 'fall', true);
      prevY = p.y;
      this.tick(stepDt, TankRiotPhase.Move);
      this.pickCrates(slot);
      if (this.triggerMines()) break;
      if (!me.alive) break;
    }
    this.reap(-1);
  }

  private pickCrates(slot: number) {
    const me = this.tanks[slot];
    if (!me.alive) return;
    for (const c of this.crates.slice()) {
      if (Math.abs(c.x - me.x) > TR_CRATE_PICK || Math.abs(c.y - me.y) > 3) continue;
      this.crates.splice(this.crates.indexOf(c), 1);
      this.st[slot].crates++;
      if (c.kind === 'repair') me.health = Math.min(TR_MAX_HEALTH, me.health + 25);
      else if (c.kind === 'shield') me.ammo.shield++;
      else if (c.weapon) me.ammo[c.weapon] = me.ammo[c.weapon] === -1 ? -1 : me.ammo[c.weapon] + 1;
      this.worldEv({ t: r3(this.t), type: 'crate_pick', id: c.id, slot, kind: c.kind, ...(c.weapon ? { weapon: c.weapon } : {}), health: r1(me.health) });
    }
  }

  /** explodes every mine a living tank is standing near; returns true if any went off */
  private triggerMines(): boolean {
    let any = false;
    for (let guard = 0; guard < 10; guard++) {
      const m = this.mines.find((mm) => this.tanks.some((t) => t.alive && Math.abs(t.x - mm.x) < TR_MINE_TRIGGER && Math.abs(t.y - mm.y) < 3));
      if (!m) break;
      any = true;
      this.mineBoom(m);
    }
    return any;
  }
  private mineBoom(m: TrMine) {
    const i = this.mines.indexOf(m);
    if (i < 0) return;
    this.mines.splice(i, 1);
    this.worldEv({ t: r3(this.t), type: 'mine_boom', id: m.id, x: m.x, y: r3(m.y), owner: m.owner });
    this.explode(m.x, m.y + 0.3, TR_WEAPON_DEFS.mine, m.owner, null, null);
    this.span(IMPACT_SEC, this.phase === TankRiotPhase.Move ? TankRiotPhase.Move : TankRiotPhase.Settle);
  }

  private fireLaser(slot: number, a: TankRiotAction) {
    const me = this.tanks[slot];
    this.st[slot].shots++;
    const hit = traceLaser(this.world, slot, a.angle);
    this.weaponInFlight = TR_WEAPONS.indexOf('laser');
    this.emit({ t: r3(this.t), type: 'fire', slot, weapon: 'laser', angle: a.angle, power: a.power, x: r3(hit.x0), y: r3(hit.y0), wind: this.wind });
    this.emit({ t: r3(this.t), type: 'laser', slot, x0: r3(hit.x0), y0: r3(hit.y0), x1: r3(hit.x), y1: r3(hit.y), hit: hit.kind, ...(hit.tank !== undefined ? { tank: hit.tank } : {}) });
    this.shot!.landed = { x: r1(hit.x), y: r1(hit.y) };
    const w = TR_WEAPON_DEFS.laser;
    if (hit.kind === 'tank' && hit.tank !== undefined) {
      const dealt = this.damage(hit.tank, w.damage, slot, 'laser', false);
      this.noteHit(slot, hit.tank, dealt, true, Math.abs(this.tanks[hit.tank].x - me.x));
    } else if (hit.kind === 'structure' && hit.structure !== undefined) {
      this.hitStructure(this.structures[hit.structure], w.damage, slot);
    }
    if (hit.kind === 'terrain' || hit.kind === 'structure') { applyCrater(this.h, r3(hit.x), r3(hit.y), w.crater); this.worldEv({ t: r3(this.t), type: 'crater', x: r3(hit.x), y: r3(hit.y), r: w.crater, weapon: 'laser' }); }
    this.span(LASER_SEC, TankRiotPhase.Flight);
    this.weaponInFlight = -1;
    this.reap(slot);
  }

  private fireProjectile(slot: number, a: TankRiotAction) {
    const me = this.tanks[slot];
    const w = TR_WEAPON_DEFS[a.weapon];
    this.st[slot].shots++;
    const gust = (this.rng() * 2 - 1) * TR_GUST;
    const jitter = (this.rng() * 2 - 1) * TR_POWER_JITTER;
    const p = launch(w, me.x, me.y, a.angle, a.power, me.ch.power, slot, jitter);
    this.proj = [p];
    this.weaponInFlight = TR_WEAPONS.indexOf(a.weapon);
    this.emit({ t: r3(this.t), type: 'fire', slot, weapon: a.weapon, angle: a.angle, power: a.power, x: r3(p.x), y: r3(p.y), wind: this.wind });
    const wind = this.wind + gust;
    let split = false;
    let elapsed = 0;
    while (this.proj.length && elapsed < TR_MAX_FLIGHT + 1) {
      const done: { p: TrProjectile; hit: TrHit }[] = [];
      for (const q of this.proj) {
        const hit = stepProjectile(this.world, q, wind, TR_SIM_DT);
        if (hit) done.push({ p: q, hit });
      }
      if (a.weapon === 'cluster' && !split && this.proj[0] && !this.proj[0].bomblet && this.proj[0].vy <= 0 && !done.some((d) => d.p === this.proj[0])) {
        split = true;
        const c = this.proj[0];
        const bw: TrWeaponDef = { ...w, id: 'cluster' };
        this.proj = Array.from({ length: TR_CLUSTER_N }, (_, k) => ({ x: c.x, y: c.y, vx: c.vx + (k - (TR_CLUSTER_N - 1) / 2) * TR_CLUSTER_SPREAD, vy: c.vy, w: bw, age: c.age, owner: slot, bomblet: true }));
        this.emit({ t: r3(this.t), type: 'split', slot, x: r3(c.x), y: r3(c.y), n: TR_CLUSTER_N });
      }
      for (const d of done) {
        this.proj.splice(this.proj.indexOf(d.p), 1);
        this.impact(slot, d.p, d.hit, a.weapon === 'cluster' && !split);
      }
      elapsed += TR_SIM_DT;
      this.tick(TR_SIM_DT, TankRiotPhase.Flight);
    }
    this.proj = [];
    this.weaponInFlight = -1;
    this.span(IMPACT_SEC, TankRiotPhase.Flight);
  }

  private impact(slot: number, p: TrProjectile, hit: TrHit, unsplitCluster: boolean) {
    const rec = this.shot!;
    if (!rec.landed && hit.kind !== 'out' && hit.kind !== 'timeout') rec.landed = { x: r1(hit.x), y: r1(hit.y) };
    if (hit.kind === 'out' || hit.kind === 'timeout') {
      this.emit({ t: r3(this.t), type: 'out', slot, x: r3(hit.x), y: r3(hit.y) });
      return;
    }
    // a cluster that lands before its apex still bursts as one heavier blast
    const w = unsplitCluster ? { ...TR_WEAPON_DEFS.cluster, damage: 24, radius: 4.2, crater: 2.8 } : p.w;
    if (p.w.id === 'mine' && hit.kind !== 'tank') {
      const y = hit.kind === 'structure' ? this.structures[hit.structure!].top : surfaceAt(this.world, hit.x, hit.y + 0.5);
      const m: TrMine = { id: this.nextId++, x: r1(Math.max(0.5, Math.min(TR_WIDTH - 0.5, hit.x))), y: r3(y), owner: slot };
      this.mines.push(m);
      if (this.mines.length > 6) this.mines.shift();
      this.worldEv({ t: r3(this.t), type: 'mine', id: m.id, x: m.x, y: m.y, owner: slot });
      return;
    }
    this.explode(hit.x, hit.y, w, slot, hit.kind === 'tank' ? hit.tank! : null, hit.kind === 'structure' ? hit.structure! : null);
  }

  /** blast at (x, y): crater, falloff damage, knockback, structures, crates, chained mines */
  private explode(x: number, y: number, w: TrWeaponDef, by: number, directTank: number | null, directStructure: number | null) {
    const R = w.radius;
    this.emit({ t: r3(this.t), type: 'impact', slot: by, weapon: w.id, x: r3(x), y: r3(y), r: R, direct: directTank });
    applyCrater(this.h, r3(x), r3(y), w.crater);
    this.worldEv({ t: r3(this.t), type: 'crater', x: r3(x), y: r3(y), r: w.crater, weapon: w.id });
    const shooter = by >= 0 ? this.tanks[by] : null;
    for (let s = 0; s < this.n; s++) {
      const t = this.tanks[s];
      if (!t.alive) continue;
      const dist = Math.hypot(x - t.x, y - (t.y + TR_HIT_Y));
      const d = s === directTank ? 0 : Math.max(0, dist - TR_HIT_R);
      if (d < R) {
        const raw = w.damage * Math.pow(1 - d / R, 1.3) * (s === directTank ? TR_DIRECT_BONUS : 1);
        const dealt = this.damage(s, raw, by, s === directTank ? 'direct' : 'blast', false);
        if (by >= 0) this.noteHit(by, s, dealt, s === directTank, shooter ? Math.abs(t.x - shooter.x) : 0);
        if (w.knockback > 0 && t.alive) {
          const push = w.knockback * (1 - d / R) * (Math.sign(t.x - x) || 1);
          t.x = r3(t.x + push);
          if (t.x < 0 || t.x > TR_WIDTH) {
            this.emit({ t: r3(this.t), type: 'knockback', slot: s, x: r3(t.x), out: true });
            t.health = 0;
          } else {
            const g = surfaceAt(this.world, t.x, t.y + 1);
            if (g > t.y) t.y = g;
            this.emit({ t: r3(this.t), type: 'knockback', slot: s, x: r3(t.x), out: false });
          }
        }
      } else if (by >= 0 && s !== by && t.team !== this.teams[by] && dist < R + TR_HIT_R + 3) {
        this.emit({ t: r3(this.t), type: 'near_miss', slot: by, target: s, gap: r1(dist - R - TR_HIT_R) });
      }
    }
    for (const s of this.structures) {
      if (s.hp <= 0) continue;
      const dx = Math.max(s.x0 - x, 0, x - s.x1), dy = Math.max(s.base - y, 0, y - s.top);
      const d = s.id === directStructure ? 0 : Math.hypot(dx, dy);
      if (d < R) this.hitStructure(s, w.damage * (1 - d / R), by);
    }
    for (const c of this.crates.slice()) if (Math.hypot(c.x - x, c.y + 0.5 - y) < R) {
      this.crates.splice(this.crates.indexOf(c), 1);
      this.worldEv({ t: r3(this.t), type: 'crate_gone', id: c.id, x: c.x });
    }
    for (const m of this.mines.slice()) if (Math.hypot(m.x - x, m.y - y) < R + 0.5) this.mineBoom(m);
    this.reap(by);
  }

  private hitStructure(s: TrStructure, dmg: number, by: number) {
    s.hp = r1(s.hp - dmg);
    if (s.hp <= 0) {
      s.hp = 0;
      this.worldEv({ t: r3(this.t), type: 'structure', id: s.id, destroyed: true, by });
      this.highlights.push({ t: r3(this.t), label: `${s.kind === 'pylon' ? 'Pylon' : 'Bunker'} brought down`, intensity: 0.55 });
    } else this.emit({ t: r3(this.t), type: 'structure_hit', id: s.id, hp: s.hp, by });
  }

  /** applies armour + shield; returns health actually removed */
  private damage(slot: number, raw: number, by: number, kind: string, reap: boolean): number {
    const t = this.tanks[slot];
    if (!t.alive || raw <= 0) return 0;
    let amt = raw * t.ch.armor;
    const absorbed = Math.min(t.shield, amt);
    t.shield = r1(t.shield - absorbed);
    amt = r1(amt - absorbed);
    const before = t.health;
    t.health = r1(Math.max(0, t.health - amt));
    const lost = r1(before - t.health);
    t.minHealth = Math.min(t.minHealth, t.health);
    this.st[slot].taken += lost;
    if (by >= 0 && by !== slot && this.teams[by] !== t.team) this.st[by].dealt += lost;
    this.emit({ t: r3(this.t), type: 'damage', slot, by, amount: lost, absorbed: r1(absorbed), health: t.health, kind });
    if (this.shot && by === this.shot.slot) {
      const h = this.shot.hits.find((x) => x.slot === slot);
      if (h) h.damage = r1(h.damage + lost); else this.shot.hits.push({ slot, damage: lost });
    }
    if (reap) this.reap(by);
    return lost;
  }

  private noteHit(by: number, target: number, dealt: number, direct: boolean, range: number) {
    if (by === target || this.teams[by] === this.teams[target] || dealt + (direct ? 1 : 0) <= 0) return;
    const s = this.st[by];
    s.hits++;
    if (direct) {
      s.direct++;
      this.highlights.push({ t: r3(this.t), label: `Direct hit: ${this.nm(by)} on ${this.nm(target)} (${Math.round(dealt)})`, intensity: dealt >= 40 ? 0.85 : 0.7 });
    }
    if (range > s.longest) s.longest = r1(range);
    if (range >= 70 && dealt >= 10) this.highlights.push({ t: r3(this.t), label: `Long range snipe: ${Math.round(range)} m by ${this.nm(by)}`, intensity: 0.8 });
  }

  /** marks destroyed tanks (health 0) */
  private reap(by: number) {
    for (let s = 0; s < this.n; s++) {
      const t = this.tanks[s];
      if (!t.alive || t.health > 0) continue;
      t.alive = false; t.shield = 0; t.diedAt = this.t;
      const out = t.x < 0 || t.x > TR_WIDTH;
      const killer = by >= 0 && by !== s ? by : -1;
      if (killer >= 0 && this.teams[killer] !== t.team) { this.st[killer].kills++; this.killsThisShot.push(s); }
      this.emit({ t: r3(this.t), type: 'destroyed', slot: s, by: killer, reason: out ? 'out_of_bounds' : 'destroyed', x: r3(t.x), y: r3(t.y) });
      this.highlights.push({ t: r3(this.t), label: out ? `${this.nm(s)} knocked off the map` : killer >= 0 ? `${this.nm(killer)} destroys ${this.nm(s)}` : `${this.nm(s)} is destroyed`, intensity: 0.9 });
    }
  }

  /** tanks, crates and mines drop onto whatever is below them now */
  private settle() {
    const vy = this.tanks.map(() => 0);
    const startY = this.tanks.map((t) => t.y);
    let moving = true, k = 0;
    while (moving && k++ < 4 * HZ) {
      moving = false;
      for (let s = 0; s < this.n; s++) {
        const t = this.tanks[s];
        if (!t.alive) continue;
        const g = surfaceAt(this.world, t.x, t.y);
        if (t.y > g + 1e-3) {
          vy[s] = Math.min(28, vy[s] + TR_GRAVITY * FRAME_DT);
          t.y = Math.max(g, t.y - vy[s] * FRAME_DT);
          moving = true;
        } else { t.y = g; }
        t.tilt = tiltAt(this.world, t.x, t.y);
      }
      if (moving) this.tick(FRAME_DT, TankRiotPhase.Settle);
    }
    for (let s = 0; s < this.n; s++) {
      const t = this.tanks[s];
      if (!t.alive) continue;
      const fall = startY[s] - t.y;
      if (fall > 0.3) this.emit({ t: r3(this.t), type: 'fall', slot: s, height: r1(fall) });
      if (fall > TR_FALL_SAFE) this.damage(s, Math.min(35, (fall - TR_FALL_SAFE) * 3), -1, 'fall', false);
    }
    this.reap(-1);
    for (const c of this.crates) c.y = r3(surfaceAt(this.world, c.x, c.y + 0.2));
    for (const m of this.mines) m.y = r3(surfaceAt(this.world, m.x, m.y + 0.2));
    for (let s = 0; s < this.n; s++) this.pickCrates(s);
    this.triggerMines();
    this.span(0.8, TankRiotPhase.Settle);
  }

  // ------------------------------------------------------------------ end
  private isTeamMode() { return new Set(this.teams).size < this.n; }
  private nm(slot: number) { return this.cfg.participants[slot]?.name ?? `Tank ${slot}`; }
  /** everyone is gone: the side whose last tank fell last wins; same instant = draw */
  private lastStandingTeam(): number | null {
    const ids = [...new Set(this.teams)];
    const last = ids.map((t) => Math.max(...this.tanks.filter((k) => k.team === t).map((k) => k.diedAt)));
    const best = Math.max(...last);
    const top = ids.filter((_, i) => Math.abs(last[i] - best) < 1e-9);
    return top.length === 1 ? top[0] : null;
  }
  private teamHealth(team: number) { return this.tanks.filter((t) => t.team === team && t.alive).reduce((a, t) => a + t.health, 0); }

  private endTurnLimit() {
    const ids = [...new Set(this.teams)];
    const best = Math.max(...ids.map((t) => this.teamHealth(t)));
    const top = ids.filter((t) => Math.abs(this.teamHealth(t) - best) < 1e-6);
    this.endMatch(top.length === 1 ? top[0] : null, top.length === 1 ? 'turn_limit' : 'draw');
  }

  private endMatch(winnerTeam: number | null, reason: string) {
    this.winnerTeam = winnerTeam; this.reason = reason;
    const ids = [...new Set(this.teams)];
    const lastDeath = (team: number) => Math.max(...this.tanks.filter((t) => t.team === team).map((t) => (t.alive ? Infinity : t.diedAt)));
    const key = (team: number) => [team === winnerTeam ? 1 : 0, lastDeath(team), this.teamHealth(team)];
    const cmp = (a: number, b: number) => { const ka = key(a), kb = key(b); for (let i = 0; i < 3; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i] > 0 ? 1 : -1; return 0; };
    const tp: Record<number, number> = {};
    for (const t of ids) tp[t] = 1 + ids.filter((o) => cmp(o, t) < 0).length;
    this.place = this.teams.map((t) => tp[t]);
    if (winnerTeam !== null) {
      const comeback = this.tanks.some((t, i) => this.teams[i] === winnerTeam && t.minHealth <= 25);
      const names = this.tanks.map((_, i) => i).filter((i) => this.teams[i] === winnerTeam).map((i) => this.nm(i)).join(' + ');
      this.highlights.push({ t: r3(this.t), label: comeback ? `Comeback win for ${names}` : `${names} win${this.isTeamMode() ? '' : 's'}`, intensity: comeback ? 0.95 : 1 });
    }
    this.emit({ t: r3(this.t), type: 'win', team: winnerTeam, reason, slots: this.tanks.map((_, i) => i).filter((i) => this.teams[i] === winnerTeam) });
    this.emit({ t: r3(this.t), type: 'end', reason, winnerTeam });
    this.finished = true;
    this.span(END_SEC, TankRiotPhase.Ended);
  }

  frame(): number[] { const a = this.frames.all; return a.length ? a[a.length - 1].slice() : []; }
  drainFrames(): number[][] { return this.frames.drain(); }
  drainEvents(): GameEvent[] { return this.ev.drain(); }

  finish(): GameReplay {
    if (this.replay) return this.replay;
    let guard = 0;
    while (!this.finished && guard++ < 5000) { this.advance(); if (this.win) this.closeWindow(); }
    const teamIds = [...new Set(this.teams)].sort((a, b) => a - b);
    const teamScores = teamIds.map((t) => r1(this.teamHealth(t)));
    const stats = this.cfg.participants.map((_, i) => {
      const s = this.st[i], t = this.tanks[i];
      return {
        health: r1(t.health), survived: t.alive, damageDealt: r1(s.dealt), damageTaken: r1(s.taken), kills: s.kills, shots: s.shots, hits: s.hits,
        directHits: s.direct, accuracy: s.shots ? Math.round((s.hits / s.shots) * 1000) / 1000 : 0, longestHit: s.longest, crates: s.crates, shields: s.shields,
        chassis: t.ch.id, fallbackWindows: this.windows.filter((w) => w.fallback.includes(i)).length,
      };
    });
    const stateStr = [r3(this.t), this.reason, this.winnerTeam, this.turn, this.tanks.map((t) => `${r3(t.x)},${r3(t.y)},${t.health},${t.alive}`).join('/'), this.h.reduce((a, b) => a + b, 0).toFixed(3), this.ev.all.length, this.frames.all.length].join('|');
    this.replay = {
      game: 'tankriot', rulesVersion: TANKRIOT_RULES_VERSION, modeId: this.cfg.modeId, venue: this.cfg.venue, seed: this.cfg.seed >>> 0,
      participants: this.cfg.participants.map((p, i) => ({ id: p.id, name: p.name, ownerName: p.ownerName, team: this.teams[i], kind: p.kind, loadout: toTankRiotLoadout(p.loadout) })),
      hz: HZ, stride: TANKRIOT_FRAME_STRIDE, frames: this.frames.all, events: this.ev.all,
      highlights: this.highlights.slice().sort((a, b) => a.t - b.t), windows: this.windows,
      result: { winnerTeam: this.winnerTeam, reason: this.reason, placements: this.place, teamScores, duration: r3(this.t), stats, checksum: fnv1a(stateStr) },
    };
    const extra = this.replay as unknown as Record<string, unknown>;
    extra.terrain = { dx: TR_DX, heights: this.h0 };
    extra.structures = this.s0;
    extra.order = this.order;
    extra.turns = this.turn;
    extra.maxTurns = this.maxTurns;
    extra.suddenDeathTurn = this.suddenDeathTurn;
    void TR_COLS; void TR_LASER_RANGE; void TR_WIND_ACCEL;
    return this.replay;
  }
}
