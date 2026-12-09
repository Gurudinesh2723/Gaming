/**
 * KART RIOT authoritative world: fixed 30 Hz steps, seeded randomness only. Every kart acts from its current plan
 * (external agent or built in driver); the world never reads anything else, so a replay reproduces the match exactly.
 */
import { mulberry32 } from '../../rng';
import { krBlocked, krBoxPush, krMap, krStagePlan, type KrMap } from './maps';
import {
  KR_ACCEL, KR_ARC, KR_BOOST_MUL, KR_BOOST_SEC, KR_BRAKE, KR_COUNTDOWN_SEC, KR_CRATE_RESPAWN, KR_CROWN_RETURN_SEC, KR_END_SEC, KR_FINAL_LIVES,
  KR_FLAG_POINTS, KR_FLAG_RETURN_SEC, KR_FLAG_LOCK_SEC, KR_CARRIER_SPEED, KR_FLAG_TARGET, KR_FRAME_STRIDE, KR_GATLING, KR_GLOBAL_FIELDS, KR_GRAVITY, KR_HP, KR_INTRO_SEC, KR_ITEM_WEIGHT,
  KR_ITEMS, KR_JUMP_VY, KR_MAX_SPEED, KR_MINE, KR_PAD_BOOST_SEC, KR_PICK_R, KR_PROJ_FIELDS, KR_PROJ_SLOTS, KR_RADIUS, KR_RAM_DMG, KR_REGEN,
  KR_REGEN_DELAY, KR_RESPAWN_SEC, KR_RESULTS_SEC, KR_ROCKET, KR_SEEKER, KR_SHIELD_SEC, KR_SIM_HZ, KR_SPAWN_GUARD_SEC, KR_TURN, KR_VOLLEY,
  KrFlag, KrFlagState, KrPhase, KrState, type KrItem, type KrMapId, type KrPlan, type KrStagePlan, type KrStageType,
} from './types';

export const DT = 1 / KR_SIM_HZ;
export interface KrEvent { t: number; type: string; [k: string]: unknown }
export const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
export const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;
const wrap = (a: number) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export interface Kart {
  idx: number; name: string; team: number; homeTeam: number;
  x: number; y: number; z: number; yaw: number; vx: number; vz: number; vy: number; air: boolean;
  hp: number; item: KrItem | null; itemCool: number; gatRounds: number; gatCool: number;
  shieldT: number; boostT: number; padT: number; spinT: number; spinDir: number; guardT: number; jumpCd: number;
  wreckT: number; lives: number;
  /** still in the match (Grand Prix cuts set this false) */
  inMatch: boolean;
  /** taking part in the current stage (false once out of lives in Last Kart) */
  alive: boolean;
  wrecked: boolean;
  fireT: number; brake: boolean; lastHitT: number; lastBy: number; lastByT: number;
  plan: KrPlan; planAt: number; external: boolean;
  score: number; kills: number; deaths: number; sdmg: number; streak: number;
  stuckT: number; reverseT: number; steer: number;
  elimStage: number; elimKey: number;
  stats: {
    kills: number; deaths: number; damageDealt: number; damageTaken: number; shots: number; hits: number; items: number; captures: number; returns: number;
    crownTime: number; stagesCleared: number; rams: number; jumps: number; bestStreak: number; place: number;
  };
}
interface Proj { id: number; kind: 'rocket' | 'volley' | 'seeker'; x: number; z: number; yaw: number; owner: number; life: number; target: number; slot: number }
interface Mine { id: number; x: number; z: number; owner: number; armT: number; life: number }
interface FlagS { x: number; z: number; state: KrFlagState; carrier: number; droppedAt: number; lockUntil: number }

export const NEUTRAL_PLAN: KrPlan = { goto: null, chase: null, throttle: 1, fire: 'auto' };
const ITEM_TOTAL = KR_ITEMS.reduce((s, k) => s + KR_ITEM_WEIGHT[k], 0);

export class KartWorld {
  readonly stages: KrStagePlan[];
  readonly karts: Kart[];
  readonly gp: boolean;
  readonly teamMode: boolean;
  step = 0;
  stage = 0;
  phase: KrPhase = KrPhase.Intro;
  phaseT0 = 0;
  goTimes: number[] = [];
  ended: string | null = null;
  winner = -1;
  winnerTeam: number | null = null;
  events: KrEvent[] = [];
  pending: KrEvent[] = [];
  highlights: { t: number; label: string; intensity: number }[] = [];
  projs: Proj[] = [];
  mines: Mine[] = [];
  crateAt: number[] = [];
  flags: FlagS[] = [];
  teamScore = [0, 0];
  teamKills = [0, 0];
  crown = { x: 0, z: 0, state: 0, carrier: -1, droppedAt: 0 };
  ringR = 999;
  lastOrder: number[] = [];
  finalReason = 'complete';
  private rng: () => number;
  private seq = 0;
  private elimSeq = 0;

  constructor(readonly seed: number, readonly modeId: string, names: string[], teams: number[], map: KrMapId) {
    this.rng = mulberry32((seed ^ 0x6b2f1d3a) >>> 0);
    this.gp = modeId.startsWith('gp');
    this.teamMode = modeId.startsWith('ctf');
    this.stages = krStagePlan(modeId, names.length, map);
    this.karts = names.map((name, idx) => ({
      idx, name, team: this.teamMode ? (teams[idx] ?? 0) & 1 : idx, homeTeam: this.teamMode ? (teams[idx] ?? 0) & 1 : idx,
      x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, vy: 0, air: false,
      hp: KR_HP, item: null, itemCool: 0, gatRounds: 0, gatCool: 0, shieldT: 0, boostT: 0, padT: 0, spinT: 0, spinDir: 1, guardT: 0, jumpCd: 0,
      wreckT: 0, lives: 99, inMatch: true, alive: true, wrecked: false, fireT: 0, brake: false, lastHitT: -99, lastBy: -1, lastByT: -99,
      plan: { ...NEUTRAL_PLAN }, planAt: -1e9, external: false,
      score: 0, kills: 0, deaths: 0, sdmg: 0, streak: 0, stuckT: 0, reverseT: 0, steer: 0, elimStage: -1, elimKey: 0,
      stats: { kills: 0, deaths: 0, damageDealt: 0, damageTaken: 0, shots: 0, hits: 0, items: 0, captures: 0, returns: 0, crownTime: 0, stagesCleared: 0, rams: 0, jumps: 0, bestStreak: 0, place: 0 },
    }));
    this.lastOrder = this.karts.map((k) => k.idx);
    this.startStage(0);
  }

  get t() { return this.step * DT; }
  get plan() { return this.stages[this.stage]; }
  get type(): KrStageType { return this.plan.type; }
  get map(): KrMap { return krMap(this.plan.map); }
  get pt() { return this.t - this.phaseT0; }
  /** seconds since the current stage's go (negative before) */
  get rt() { const g = this.goTimes[this.stage]; return g === undefined ? -1 : this.t - g; }
  get teamStage() { return this.type === 'flag'; }
  inStage() { return this.karts.filter((k) => k.alive); }
  enemy(a: Kart, b: Kart) { return a !== b && (!this.teamStage || a.team !== b.team); }
  active(k: Kart) { return k.alive && !k.wrecked; }

  ev(e: Omit<KrEvent, 't'>) { const x = { t: Math.round(this.t * 1000) / 1000, ...e } as KrEvent; this.events.push(x); this.pending.push(x); }

  /* ---------------------------------------------------------------- stages */
  private startStage(s: number) {
    this.stage = s;
    this.phase = KrPhase.Intro;
    this.phaseT0 = this.t;
    this.projs = []; this.mines = [];
    const m = this.map;
    this.crateAt = m.crates.map(() => 0);
    this.teamScore = [0, 0]; this.teamKills = [0, 0];
    this.flags = m.bases.map((b) => ({ x: b.x, z: b.z, state: KrFlagState.Home, carrier: -1, droppedAt: 0, lockUntil: 0 }));
    this.crown = { x: m.crown.x, z: m.crown.z, state: 0, carrier: -1, droppedAt: 0 };
    this.ringR = 999;
    const ins = this.karts.filter((k) => k.inMatch);
    // Grand Prix Flag Raid: snake draft from the previous stage standings so both teams are even
    if (this.type === 'flag' && this.gp) {
      const order = this.lastOrder.filter((i) => this.karts[i].inMatch);
      order.forEach((slot, k) => { this.karts[slot].team = k % 4 === 0 || k % 4 === 3 ? 0 : 1; });
    } else if (!this.teamMode) for (const k of this.karts) k.team = k.idx;
    // seats: shuffled so nobody keeps the same spawn every stage
    const order = ins.map((k) => k.idx);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const teamSeat = [0, 0];
    order.forEach((slot, n) => {
      const k = this.karts[slot];
      const sp = this.teamStage ? m.teamSpawns[k.team][teamSeat[k.team]++ % m.teamSpawns[k.team].length] : m.spawns[n % m.spawns.length];
      this.resetKart(k, sp.x, sp.z, sp.yaw);
      k.alive = true; k.score = 0; k.kills = 0; k.deaths = 0; k.sdmg = 0; k.streak = 0;
      k.lives = this.type === 'final' ? KR_FINAL_LIVES : 99;
      k.guardT = 0;
      k.plan = { ...NEUTRAL_PLAN };
    });
    for (const k of this.karts) if (!k.inMatch) { k.alive = false; k.wrecked = false; }
    this.ev({ type: 'stage', stage: s, kind: this.type, map: this.plan.map, entrants: ins.length, keep: this.plan.keep, teams: this.teamStage ? this.karts.map((k) => (k.inMatch ? k.team : -1)) : null });
    this.highlights.push({ t: this.t, label: this.gp ? `Stage ${s + 1}` : 'Kickoff', intensity: 0.4 });
  }

  private resetKart(k: Kart, x: number, z: number, yaw: number) {
    k.x = x; k.z = z; k.y = 0; k.yaw = yaw; k.vx = 0; k.vz = 0; k.vy = 0; k.air = false;
    k.hp = KR_HP; k.item = null; k.itemCool = 0; k.gatRounds = 0; k.gatCool = 0; k.shieldT = 0; k.boostT = 0; k.padT = 0; k.spinT = 0; k.jumpCd = 0;
    k.wreckT = 0; k.wrecked = false; k.fireT = 0; k.brake = false; k.lastHitT = -99; k.lastBy = -1; k.lastByT = -99; k.stuckT = 0; k.reverseT = 0; k.steer = 0;
  }

  private go() {
    this.phase = KrPhase.Play;
    this.phaseT0 = this.t;
    this.goTimes[this.stage] = this.t;
    this.ev({ type: 'go', stage: this.stage, kind: this.type });
  }

  /** ranking key inside the current stage (higher is better) */
  stageKey(k: Kart): number {
    const dmg = Math.min(999, k.sdmg);
    switch (this.type) {
      case 'brawl': return k.kills * 1e7 - k.deaths * 1e4 + dmg;
      case 'flag': return k.score * 1e7 + k.kills * 1e4 + dmg;
      case 'crown': return Math.floor(k.score * 10) * 1e6 + k.kills * 1e3 + dmg;
      default: return k.alive ? k.lives * 1e7 + Math.max(0, k.hp) * 1e4 + dmg : -1e9 + k.elimKey;
    }
  }
  tieKey(i: number) { return Math.imul(((i + 1) * 2654435761) ^ this.seed ^ (this.stage * 7919), 2246822519) >>> 0; }
  /** standings of the stage's karts (still in the match), best first */
  standings(): number[] {
    return this.karts.filter((k) => k.inMatch && (k.alive || this.type === 'final' || !this.gp)).map((k) => k.idx)
      .sort((p, q) => this.stageKey(this.karts[q]) - this.stageKey(this.karts[p]) || this.tieKey(p) - this.tieKey(q));
  }

  private endStage(reason: string) {
    const keep = this.plan.keep;
    // Flag Raid: the winning team earns a bonus that counts for the Grand Prix cut
    let winTeam: number | null = null;
    if (this.type === 'flag') {
      winTeam = this.teamScore[0] !== this.teamScore[1] ? (this.teamScore[0] > this.teamScore[1] ? 0 : 1)
        : this.teamKills[0] !== this.teamKills[1] ? (this.teamKills[0] > this.teamKills[1] ? 0 : 1) : null;
      if (winTeam !== null && this.gp) for (const k of this.inStage()) if (k.team === winTeam) k.score += 4;
    }
    const order = this.standings();
    let keepers = order;
    if (this.gp && order.length > keep) {
      order.slice(keep).forEach((s, n) => {
        const k = this.karts[s];
        if (k.inMatch) { k.inMatch = false; k.elimStage = this.stage; k.elimKey = 1e6 - n; }
        k.alive = false;
        this.ev({ type: 'cut', slot: s, stage: this.stage });
      });
      keepers = order.slice(0, keep);
    }
    for (const s of keepers) { const k = this.karts[s]; k.stats.stagesCleared++; }
    this.lastOrder = order;
    this.ev({ type: 'stage_end', stage: this.stage, reason, survivors: keepers, order, team: winTeam, score: this.teamStage ? [...this.teamScore] : null });
    this.phase = KrPhase.Results;
    this.phaseT0 = this.t;
    const last = this.stage === this.stages.length - 1;
    if (last) {
      this.finalReason = this.type === 'brawl' ? 'most-wrecks' : this.type === 'crown' ? 'crown-points' : this.type === 'flag' ? (winTeam === null ? 'flag-draw' : reason === 'captures' ? 'flag-captures' : 'flag-time') : reason === 'last-kart' ? 'last-kart' : 'final-time';
      if (this.teamMode) {
        this.winnerTeam = winTeam;
        this.winner = winTeam === null ? -1 : (order.find((s) => this.karts[s].homeTeam === winTeam) ?? -1);
        this.ev({ type: 'winner', slot: this.winner, team: winTeam, reason });
        this.highlights.push({ t: this.t, label: winTeam === null ? 'Draw' : winTeam === 0 ? 'Red team wins' : 'Blue team wins', intensity: 1 });
      } else {
        this.winner = order[0] ?? -1;
        this.winnerTeam = this.winner >= 0 ? this.winner : null;
        this.ev({ type: 'winner', slot: this.winner, reason });
        this.highlights.push({ t: this.t, label: this.gp ? 'Grand Prix champion' : 'Riot winner', intensity: 1 });
      }
    }
  }

  /* ---------------------------------------------------------------- step */
  tick() {
    if (this.ended) return;
    const pt = this.pt;
    switch (this.phase) {
      case KrPhase.Intro:
        if (pt >= KR_INTRO_SEC) { this.phase = KrPhase.Countdown; this.phaseT0 = this.t; this.ev({ type: 'countdown', stage: this.stage }); }
        break;
      case KrPhase.Countdown:
        if (pt >= KR_COUNTDOWN_SEC) this.go();
        break;
      case KrPhase.Play: this.play(); break;
      case KrPhase.Results:
        this.coast();
        if (pt >= (this.stage === this.stages.length - 1 ? KR_END_SEC : KR_RESULTS_SEC)) {
          if (this.stage === this.stages.length - 1) { this.phase = KrPhase.Ended; this.ended = this.finalReason; }
          else this.startStage(this.stage + 1);
        }
        break;
    }
    this.step++;
  }

  /** after the whistle: karts roll to a stop */
  private coast() {
    for (const k of this.karts) {
      if (!k.alive || k.wrecked) continue;
      const f = Math.exp(-2.2 * DT);
      k.vx *= f; k.vz *= f;
      k.x += k.vx * DT; k.z += k.vz * DT;
      if (k.air) { k.y += k.vy * DT; k.vy -= KR_GRAVITY * DT; if (k.y <= 0) { k.y = 0; k.vy = 0; k.air = false; } }
      this.collide(k);
      k.spinT = 0; k.boostT = 0; k.gatRounds = 0; k.fireT = Math.max(0, k.fireT - DT);
    }
  }

  private play() {
    const m = this.map, rt = this.rt, K = this.karts;
    // ----- ring (Last Kart): closes after 35 s
    if (this.type === 'final') {
      const R0 = Math.hypot(m.W / 2, m.D / 2) + 2;
      this.ringR = rt < 35 ? R0 : rt < 80 ? R0 + (9 - R0) * ((rt - 35) / 45) : Math.max(4, 9 - (rt - 80) * (5 / 15));
    }
    // ----- per kart: timers, respawn, control, physics
    for (const k of K) {
      if (!k.alive) continue;
      if (k.wrecked) {
        k.wreckT -= DT;
        if (k.wreckT <= 0) this.respawn(k);
        continue;
      }
      k.itemCool = Math.max(0, k.itemCool - DT); k.shieldT = Math.max(0, k.shieldT - DT); k.boostT = Math.max(0, k.boostT - DT);
      k.padT = Math.max(0, k.padT - DT); k.guardT = Math.max(0, k.guardT - DT); k.jumpCd = Math.max(0, k.jumpCd - DT); k.fireT = Math.max(0, k.fireT - DT);
      this.drive(k);
      // regen after a quiet spell
      if (this.t - k.lastHitT > KR_REGEN_DELAY && k.hp < KR_HP) k.hp = Math.min(KR_HP, k.hp + KR_REGEN * DT);
    }
    // ----- kart against kart (index order, deterministic)
    const live = K.filter((k) => this.active(k));
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) this.bump(live[i], live[j]);
    // ----- items
    for (const k of live) if (this.active(k)) this.useItems(k);
    this.stepProjectiles();
    this.stepMines();
    // ----- crates
    for (const k of K) {
      if (!this.active(k) || k.item || k.gatRounds > 0) continue;
      for (let c = 0; c < m.crates.length; c++) {
        if (rt < this.crateAt[c]) continue;
        const sp = m.crates[c];
        if (Math.hypot(sp.x - k.x, sp.z - k.z) > KR_PICK_R + 0.4 || k.y > 2.2) continue;
        let roll = this.rng() * ITEM_TOTAL, item: KrItem = 'rocket';
        for (const it of KR_ITEMS) { roll -= KR_ITEM_WEIGHT[it]; if (roll <= 0) { item = it; break; } }
        k.item = item; k.itemCool = 0.3; k.stats.items++;
        this.crateAt[c] = rt + KR_CRATE_RESPAWN;
        this.ev({ type: 'crate', slot: k.idx, id: sp.id, item });
        break;
      }
    }
    // ----- objectives
    if (this.type === 'flag') this.stepFlags();
    if (this.type === 'crown') this.stepCrown();
    if (this.type === 'final') {
      const dmg = rt < 80 ? 10 : 18;
      for (const k of this.inStage()) if (!k.wrecked && Math.hypot(k.x, k.z) > this.ringR) this.damage(k, dmg * DT, -1, 'ring', true);
    }
    // ----- end of stage
    if (this.type === 'flag' && Math.max(this.teamScore[0], this.teamScore[1]) >= KR_FLAG_TARGET) { this.endStage('captures'); return; }
    if (this.type === 'final' && this.inStage().length <= 1) { this.endStage('last-kart'); return; }
    if (rt >= this.plan.cap) this.endStage('time-cap');
  }

  /* ---------------------------------------------------------------- driving */
  private drive(k: Kart) {
    const m = this.map, p = k.plan;
    // ---- steering target
    let tx: number | null = null, tz: number | null = null;
    if (p.chase !== null && p.chase !== undefined) {
      const c = this.karts[p.chase];
      if (c && c !== k && this.active(c)) {
        const d = Math.hypot(c.x - k.x, c.z - k.z), lead = Math.min(0.9, d / 30);
        tx = c.x + c.vx * lead; tz = c.z + c.vz * lead;
      }
    }
    if (tx === null && p.goto) { tx = p.goto[0]; tz = p.goto[1]; }
    let steer = 0, throttle = clamp(p.throttle ?? 1, 0, 1);
    const c = Math.cos(k.yaw), s = Math.sin(k.yaw);
    let vf = k.vx * c + k.vz * s, vl = -k.vx * s + k.vz * c;
    if (tx !== null && tz !== null) {
      tx = clamp(tx, -m.W / 2 + 2.5, m.W / 2 - 2.5); tz = clamp(tz, -m.D / 2 + 2.5, m.D / 2 - 2.5);
      let dx = tx - k.x, dz = tz - k.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.01) { dx /= dist; dz /= dist; }
      const look = Math.max(4, Math.min(dist, Math.abs(vf) * 0.5 + 3));
      const av = this.avoid(k, dx, dz, look);
      const want = Math.atan2(av[1], av[0]);
      const diff = wrap(want - k.yaw);
      steer = clamp(diff * 2.2, -1, 1);
      if (Math.abs(diff) > 1.3 && vf > 10) { throttle = -0.55; }
      else if (dist < 3) throttle = Math.min(throttle, 0.35);
      else if (Math.abs(diff) > 2.2 && vf < 6) throttle = Math.min(throttle, 0.6);
    } else { throttle = Math.min(throttle, 0.3); steer = 0; }
    // ---- unstick: reverse out of a wall
    if (k.reverseT > 0) { k.reverseT -= DT; throttle = -1; steer = -k.steer || 1; }
    else if (throttle > 0.25 && Math.abs(vf) < 1.2 && !k.air && k.spinT <= 0) { k.stuckT += DT; if (k.stuckT > 0.9) { k.stuckT = 0; k.reverseT = 0.7; k.steer = steer; } }
    else k.stuckT = 0;
    if (k.reverseT <= 0) k.steer = steer;
    k.brake = throttle < 0 && vf > 1;
    // ---- physics
    if (k.air) {
      k.y += k.vy * DT; k.vy -= KR_GRAVITY * DT;
      if (k.y <= 0) { if (k.vy < -6) this.ev({ type: 'land', slot: k.idx, x: r2(k.x), z: r2(k.z) }); k.y = 0; k.vy = 0; k.air = false; }
    } else {
      const carrier = this.carrying(k);
      let maxS = KR_MAX_SPEED * (k.boostT > 0 && !carrier ? KR_BOOST_MUL : 1) * (k.padT > 0 && !carrier ? 1.35 : 1);
      if (carrier) maxS *= KR_CARRIER_SPEED;
      if (k.spinT > 0) {
        k.spinT -= DT;
        k.yaw = wrap(k.yaw + 9 * k.spinDir * DT);
        vf *= Math.exp(-2.5 * DT); vl *= Math.exp(-2.5 * DT);
      } else {
        const gain = (KR_ACCEL / KR_MAX_SPEED) * (k.boostT > 0 || k.padT > 0 ? 2 : 1);
        if (throttle >= 0) vf += (maxS * throttle - vf) * gain * DT;
        else if (vf > 0) vf = Math.max(0, vf + throttle * KR_BRAKE * DT);
        else vf = Math.max(-7, vf + throttle * KR_ACCEL * 0.5 * DT);
        const turnF = 0.45 + 0.55 * Math.min(1, Math.abs(vf) / 8) - 0.18 * Math.max(0, (Math.abs(vf) - 14) / 8);
        const dir = vf >= -0.5 ? 1 : -1;
        k.yaw = wrap(k.yaw + KR_TURN * k.steer * turnF * dir * DT);
        vl *= Math.exp(-m.grip * DT);
      }
      const c2 = Math.cos(k.yaw), s2 = Math.sin(k.yaw);
      // the old velocity is re-expressed against the new heading: lateral slip is what makes the kart drift
      const nvx = vf * c + -vl * s, nvz = vf * s + vl * c;
      const nf = nvx * c2 + nvz * s2, nl = -nvx * s2 + nvz * c2;
      const blendL = nl * Math.exp(-m.grip * DT * 0.5);
      k.vx = nf * c2 - blendL * s2; k.vz = nf * s2 + blendL * c2;
    }
    k.x += k.vx * DT; k.z += k.vz * DT;
    // ---- pads and belts (ground only)
    if (!k.air) {
      for (const pd of m.pads) {
        if (Math.hypot(pd.x - k.x, pd.z - k.z) > pd.r) continue;
        if (pd.kind === 'jump' && k.jumpCd <= 0 && Math.hypot(k.vx, k.vz) > 5) {
          k.vy = KR_JUMP_VY; k.air = true; k.y = 0.01; k.jumpCd = 1.5; k.stats.jumps++;
          this.ev({ type: 'jump', slot: k.idx, x: r2(k.x), z: r2(k.z) });
        } else if (pd.kind === 'boost' && k.padT <= 0.2) {
          k.padT = KR_PAD_BOOST_SEC;
          this.ev({ type: 'pad', slot: k.idx, id: pd.id });
        }
      }
      for (const b of m.belts) if (Math.abs(k.x - b.x) < b.w / 2 && Math.abs(k.z - b.z) < b.d / 2) { k.x += b.px * DT; k.z += b.pz * DT; }
    }
    this.collide(k);
  }

  /** probe ahead and bend the wanted direction away from cover */
  private avoid(k: Kart, dx: number, dz: number, look: number): [number, number] {
    const m = this.map;
    if (krBlocked(m, k.x, k.z, k.x + dx * look, k.z + dz * look, KR_RADIUS * 0.8) === null) return [dx, dz];
    for (const a of [0.45, -0.45, 0.9, -0.9, 1.35, -1.35, 1.8, -1.8]) {
      const c = Math.cos(a), s = Math.sin(a);
      const nx = dx * c - dz * s, nz = dx * s + dz * c;
      if (krBlocked(m, k.x, k.z, k.x + nx * look, k.z + nz * look, KR_RADIUS * 0.8) === null) return [nx, nz];
    }
    return [dx, dz];
  }

  private collide(k: Kart) {
    const m = this.map, R = KR_RADIUS;
    const hitN = (nx: number, nz: number, push: number) => {
      k.x += nx * push; k.z += nz * push;
      const vn = k.vx * nx + k.vz * nz;
      if (vn < 0) {
        k.vx -= 1.35 * vn * nx; k.vz -= 1.35 * vn * nz; k.vx *= 0.85; k.vz *= 0.85;
        if (vn < -8) this.ev({ type: 'bump', slot: k.idx, x: r2(k.x - nx * R), z: r2(k.z - nz * R), power: r2(-vn) });
      }
    };
    for (const c of m.circles) {
      if (k.y > c.h - 0.2) continue;
      const dx = k.x - c.x, dz = k.z - c.z, d = Math.hypot(dx, dz), mm = c.r + R;
      if (d < mm && d > 1e-6) hitN(dx / d, dz / d, mm - d);
    }
    for (const b of m.boxes) {
      if (k.y > b.h - 0.2) continue;
      const p = krBoxPush(b, k.x, k.z);
      if (p.d < R) hitN(p.nx, p.nz, R - p.d);
    }
    const hx = m.W / 2 - R, hz = m.D / 2 - R;
    if (k.x > hx) hitN(-1, 0, k.x - hx); else if (k.x < -hx) hitN(1, 0, -hx - k.x);
    if (k.z > hz) hitN(0, -1, k.z - hz); else if (k.z < -hz) hitN(0, 1, -hz - k.z);
  }

  private bump(a: Kart, b: Kart) {
    if (Math.abs(a.y - b.y) > 1.2) return;
    const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz), mm = KR_RADIUS * 2;
    if (d >= mm || d < 1e-6) return;
    const nx = dx / d, nz = dz / d, push = (mm - d) / 2;
    a.x -= nx * push; a.z -= nz * push; b.x += nx * push; b.z += nz * push;
    const vrel = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
    if (vrel <= 0) return;
    const j = vrel * 0.85;
    a.vx -= j * nx; a.vz -= j * nz; b.vx += j * nx; b.vz += j * nz;
    if (vrel > 7) this.ev({ type: 'bump', slot: a.idx, other: b.idx, x: r2((a.x + b.x) / 2), z: r2((a.z + b.z) / 2), power: r2(vrel) });
    if (vrel > 6 && this.enemy(a, b)) {
      if (a.boostT > 0) { a.stats.rams++; this.ev({ type: 'ram', slot: a.idx, target: b.idx }); this.damage(b, KR_RAM_DMG, a.idx, 'ram'); b.spinT = Math.max(b.spinT, 0.5); b.spinDir = 1; }
      if (b.boostT > 0) { b.stats.rams++; this.ev({ type: 'ram', slot: b.idx, target: a.idx }); this.damage(a, KR_RAM_DMG, b.idx, 'ram'); a.spinT = Math.max(a.spinT, 0.5); a.spinDir = -1; }
    }
  }

  carrying(k: Kart) { return this.flags.some((f) => f.state === KrFlagState.Carried && f.carrier === k.idx) || (this.type === 'crown' && this.crown.carrier === k.idx); }

  /* ---------------------------------------------------------------- items */
  /** the forward cone check the engine uses for auto fire and aim assist (same rule for every kart) */
  private bestInCone(k: Kart, cone: number, range: number): Kart | null {
    let best: Kart | null = null, bs = 1e9;
    for (const o of this.karts) {
      if (!this.active(o) || !this.enemy(k, o)) continue;
      const dx = o.x - k.x, dz = o.z - k.z, d = Math.hypot(dx, dz);
      if (d > range || d < 0.5) continue;
      const a = Math.abs(wrap(Math.atan2(dz, dx) - k.yaw));
      if (a > cone) continue;
      const sc = d + a * 18;
      if (sc < bs && krBlocked(this.map, k.x, k.z, o.x, o.z) === null) { bs = sc; best = o; }
    }
    return best;
  }

  private nearestEnemy(k: Kart, range: number, behind = false): Kart | null {
    let best: Kart | null = null, bd = range;
    for (const o of this.karts) {
      if (!this.active(o) || !this.enemy(k, o)) continue;
      const dx = o.x - k.x, dz = o.z - k.z, d = Math.hypot(dx, dz);
      if (d >= bd) continue;
      if (behind && Math.abs(wrap(Math.atan2(dz, dx) - k.yaw)) < 2.3) continue;
      bd = d; best = o;
    }
    return best;
  }

  private autoFire(k: Kart, item: KrItem): boolean {
    switch (item) {
      case 'rocket': return !!this.bestInCone(k, 0.2, 40);
      case 'volley': return !!this.bestInCone(k, 0.32, 30);
      case 'seeker': return !!this.bestInCone(k, 0.9, 45);
      case 'gatling': return !!this.bestInCone(k, 0.3, 24);
      case 'mine': return !!this.nearestEnemy(k, 13, true) || (this.carrying(k) && !!this.nearestEnemy(k, 18, true));
      case 'arc': {
        let n = 0;
        for (const o of this.karts) if (this.active(o) && this.enemy(k, o) && Math.hypot(o.x - k.x, o.z - k.z) < KR_ARC.range - 1 && krBlocked(this.map, k.x, k.z, o.x, o.z) === null) n++;
        return n > 0;
      }
      case 'shield': {
        for (const p of this.projs) if (p.owner !== k.idx && this.enemy(this.karts[p.owner] ?? k, k) && Math.hypot(p.x - k.x, p.z - k.z) < 8) return true;
        return k.hp < 40 && !!this.nearestEnemy(k, 12);
      }
      case 'nitro': {
        const tgt = k.plan.chase !== null ? this.karts[k.plan.chase] : null;
        const gx = tgt ? tgt.x : k.plan.goto?.[0], gz = tgt ? tgt.z : k.plan.goto?.[1];
        if (gx === undefined || gz === undefined) return false;
        const d = Math.hypot(gx - k.x, gz - k.z), a = Math.abs(wrap(Math.atan2(gz - k.z, gx - k.x) - k.yaw));
        return a < 0.25 && (d > 18 || (!!tgt && d < 9)) && krBlocked(this.map, k.x, k.z, gx, gz) === null;
      }
    }
  }

  private useItems(k: Kart) {
    // gatling burst in progress
    if (k.gatRounds > 0) {
      k.gatCool -= DT;
      if (k.gatCool <= 0) { k.gatCool += KR_GATLING.interval; k.gatRounds--; this.gatShot(k); }
      return;
    }
    const it = k.item;
    if (!it || k.itemCool > 0 || k.plan.fire === 'hold' || k.spinT > 0) return;
    if (k.plan.fire !== 'now' && !this.autoFire(k, it)) return;
    k.item = null;
    k.guardT = 0;
    k.fireT = 0.3;
    const c = Math.cos(k.yaw), s = Math.sin(k.yaw);
    const fx = k.x + c * 1.7, fz = k.z + s * 1.7;
    this.ev({ type: 'use', slot: k.idx, item: it });
    switch (it) {
      case 'rocket': case 'volley': {
        const tgt = this.bestInCone(k, it === 'rocket' ? 0.14 : 0.25, 40);
        let yaw = k.yaw;
        if (tgt) { const d = Math.hypot(tgt.x - k.x, tgt.z - k.z), lead = d / KR_ROCKET.speed * 0.7; yaw = Math.atan2(tgt.z + tgt.vz * lead - k.z, tgt.x + tgt.vx * lead - k.x); }
        const yaws = it === 'rocket' ? [yaw] : [yaw - KR_VOLLEY.spread, yaw, yaw + KR_VOLLEY.spread];
        for (const y of yaws) this.spawnProj(k, it, fx, fz, y, -1);
        break;
      }
      case 'seeker': {
        const tgt = this.bestInCone(k, 1.1, 50) ?? this.nearestEnemy(k, 50);
        this.spawnProj(k, 'seeker', fx, fz, k.yaw, tgt ? tgt.idx : -1);
        break;
      }
      case 'gatling': k.gatRounds = KR_GATLING.rounds; k.gatCool = 0; break;
      case 'mine': {
        const id = ++this.seq;
        this.mines.push({ id, x: k.x - c * 2.2, z: k.z - s * 2.2, owner: k.idx, armT: KR_MINE.arm, life: KR_MINE.life });
        this.ev({ type: 'mine', id, slot: k.idx, x: r2(k.x - c * 2.2), z: r2(k.z - s * 2.2) });
        if (this.mines.length > 16) { const old = this.mines.shift()!; this.ev({ type: 'boom', id: old.id, kind: 'mine', x: r2(old.x), z: r2(old.z), quiet: true }); }
        k.stats.shots++;
        break;
      }
      case 'arc': {
        const hit: number[] = [];
        for (const o of this.karts) {
          if (!this.active(o) || !this.enemy(k, o)) continue;
          if (Math.hypot(o.x - k.x, o.z - k.z) > KR_ARC.range || krBlocked(this.map, k.x, k.z, o.x, o.z) !== null) continue;
          hit.push(o.idx);
        }
        this.ev({ type: 'arc', slot: k.idx, targets: hit, x: r2(k.x), z: r2(k.z) });
        k.stats.shots++;
        for (const s2 of hit) {
          const o = this.karts[s2];
          if (this.damage(o, KR_ARC.dmg, k.idx, 'arc')) { k.stats.hits++; o.spinT = Math.max(o.spinT, KR_ARC.spin); o.spinDir = (s2 % 2) * 2 - 1; }
        }
        break;
      }
      case 'shield': k.shieldT = KR_SHIELD_SEC; break;
      case 'nitro': k.boostT = KR_BOOST_SEC; break;
    }
  }

  private spawnProj(k: Kart, kind: Proj['kind'], x: number, z: number, yaw: number, target: number) {
    const used = new Set(this.projs.map((p) => p.slot));
    let slot = -1;
    for (let i = 0; i < KR_PROJ_SLOTS; i++) if (!used.has(i)) { slot = i; break; }
    const life = kind === 'rocket' ? KR_ROCKET.life : kind === 'volley' ? KR_VOLLEY.life : KR_SEEKER.life;
    const id = ++this.seq;
    this.projs.push({ id, kind, x, z, yaw, owner: k.idx, life, target, slot });
    k.stats.shots++;
    this.ev({ type: 'fire', id, slot: k.idx, item: kind, x: r2(x), z: r2(z), yaw: r3(yaw), target });
  }

  private gatShot(k: Kart) {
    const m = this.map;
    const tgt = this.bestInCone(k, 0.26, KR_GATLING.range);
    let yaw = tgt ? Math.atan2(tgt.z - k.z, tgt.x - k.x) : k.yaw;
    yaw += (this.rng() * 2 - 1) * KR_GATLING.spread;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    const ox = k.x + Math.cos(k.yaw) * 1.5, oz = k.z + Math.sin(k.yaw) * 1.5;
    let len: number = KR_GATLING.range;
    const b = krBlocked(m, ox, oz, ox + dx * len, oz + dz * len);
    if (b !== null) len *= b;
    let hit: Kart | null = null;
    for (const o of this.karts) {
      if (!this.active(o) || !this.enemy(k, o) || o.y > 2) continue;
      const px = o.x - ox, pz = o.z - oz, along = px * dx + pz * dz;
      if (along <= 0 || along > len) continue;
      if (Math.abs(px * dz - pz * dx) < KR_RADIUS) { len = along; hit = o; }
    }
    k.stats.shots++;
    k.fireT = 0.15;
    this.ev({ type: 'gat', slot: k.idx, x: r2(ox), z: r2(oz), yaw: r3(yaw), len: r2(len), hit: hit ? hit.idx : -1 });
    if (hit && this.damage(hit, KR_GATLING.dmg, k.idx, 'gatling')) k.stats.hits++;
  }

  private stepProjectiles() {
    const m = this.map;
    const keep: Proj[] = [];
    for (const p of this.projs) {
      const spec = p.kind === 'rocket' ? KR_ROCKET : p.kind === 'volley' ? KR_VOLLEY : KR_SEEKER;
      if (p.kind === 'seeker' && p.target >= 0) {
        const t = this.karts[p.target];
        if (t && this.active(t)) {
          const want = Math.atan2(t.z - p.z, t.x - p.x);
          const d = wrap(want - p.yaw);
          p.yaw = wrap(p.yaw + clamp(d, -KR_SEEKER.turn * DT, KR_SEEKER.turn * DT));
        }
      }
      const step = spec.speed * DT;
      const nx = p.x + Math.cos(p.yaw) * step, nz = p.z + Math.sin(p.yaw) * step;
      let hitAt: number | null = krBlocked(m, p.x, p.z, nx, nz);
      let victim: Kart | null = null;
      const owner = this.karts[p.owner];
      for (const o of this.karts) {
        if (!this.active(o) || o.idx === p.owner || (owner && !this.enemy(owner, o)) || o.y > 2.4) continue;
        const f = clamp(((o.x - p.x) * (nx - p.x) + (o.z - p.z) * (nz - p.z)) / (step * step), 0, 1);
        const qx = p.x + (nx - p.x) * f - o.x, qz = p.z + (nz - p.z) * f - o.z;
        if (qx * qx + qz * qz < (KR_RADIUS + 0.3) ** 2 && (hitAt === null || f < hitAt)) { hitAt = f; victim = o; }
      }
      const out = Math.abs(nx) > m.W / 2 || Math.abs(nz) > m.D / 2;
      p.life -= DT;
      if (hitAt !== null || out || p.life <= 0) {
        const f = hitAt ?? 1;
        const ex = p.x + (nx - p.x) * f, ez = p.z + (nz - p.z) * f;
        this.explode(p.owner, p.id, p.kind, ex, ez, victim, spec.dmg, spec.splashR, spec.splash);
        continue;
      }
      p.x = nx; p.z = nz;
      keep.push(p);
    }
    this.projs = keep;
  }

  private explode(owner: number, id: number, kind: string, x: number, z: number, victim: Kart | null, dmg: number, splashR: number, splash: number) {
    this.ev({ type: 'boom', id, kind, x: r2(x), z: r2(z), hit: victim ? victim.idx : -1 });
    const o = this.karts[owner];
    if (victim && this.damage(victim, dmg, owner, kind)) {
      if (o) o.stats.hits++;
      victim.spinT = Math.max(victim.spinT, 0.5); victim.spinDir = victim.idx % 2 ? 1 : -1;
      victim.vy = 3.4; victim.air = true; victim.y = Math.max(victim.y, 0.01);
    }
    for (const k of this.karts) {
      if (k === victim || !this.active(k) || k.idx === owner || (o && !this.enemy(o, k))) continue;
      const d = Math.hypot(k.x - x, k.z - z);
      if (d < splashR + KR_RADIUS) this.damage(k, splash * (1 - 0.5 * Math.max(0, d - KR_RADIUS) / splashR), owner, kind);
    }
  }

  private stepMines() {
    const keep: Mine[] = [];
    for (const mn of this.mines) {
      mn.armT -= DT; mn.life -= DT;
      if (mn.life <= 0) { this.ev({ type: 'boom', id: mn.id, kind: 'mine', x: r2(mn.x), z: r2(mn.z), quiet: true }); continue; }
      let trig: Kart | null = null;
      if (mn.armT <= 0) {
        const owner = this.karts[mn.owner];
        for (const k of this.karts) {
          if (!this.active(k) || k.idx === mn.owner || (owner && !this.enemy(owner, k)) || k.y > 1) continue;
          if (Math.hypot(k.x - mn.x, k.z - mn.z) < KR_MINE.triggerR) { trig = k; break; }
        }
      }
      if (trig) { this.explode(mn.owner, mn.id, 'mine', mn.x, mn.z, trig, KR_MINE.dmg, KR_MINE.splashR, KR_MINE.splash); continue; }
      keep.push(mn);
    }
    this.mines = keep;
  }

  /** returns true when damage landed (not blocked by a shield or spawn guard) */
  damage(v: Kart, raw: number, by: number, why: string, quiet = false): boolean {
    if (!this.active(v) || raw <= 0) return false;
    if (v.shieldT > 0 || v.guardT > 0) { if (!quiet) this.ev({ type: 'block', slot: v.idx, by, why }); return false; }
    v.hp -= raw; v.stats.damageTaken += raw; v.lastHitT = this.t;
    if (by >= 0 && by !== v.idx) { v.lastBy = by; v.lastByT = this.t; const o = this.karts[by]; o.stats.damageDealt += raw; o.sdmg += raw; }
    if (!quiet) this.ev({ type: 'hit', slot: v.idx, by, dmg: r2(raw), why });
    if (v.hp <= 0) this.wreck(v, by >= 0 ? by : (this.t - v.lastByT < 4 ? v.lastBy : -1), why);
    return true;
  }

  private wreck(v: Kart, killer: number, why: string) {
    v.hp = 0; v.wrecked = true; v.wreckT = KR_RESPAWN_SEC; v.deaths++; v.stats.deaths++; v.streak = 0;
    v.item = null; v.gatRounds = 0; v.boostT = 0; v.shieldT = 0; v.spinT = 0;
    const hadFlag = this.flags.findIndex((f) => f.state === KrFlagState.Carried && f.carrier === v.idx);
    let carrierKill = hadFlag >= 0 || this.crown.carrier === v.idx;
    if (killer >= 0 && killer !== v.idx) {
      const k = this.karts[killer];
      k.kills++; k.stats.kills++; k.streak++; k.stats.bestStreak = Math.max(k.stats.bestStreak, k.streak);
      if (this.type === 'brawl') k.score = k.kills;
      if (this.type === 'flag') { k.score += KR_FLAG_POINTS.kill + (carrierKill ? KR_FLAG_POINTS.carrierKill : 0); this.teamKills[k.team] += 1; }
      if (k.streak === 3 || k.streak === 5) { this.ev({ type: 'streak', slot: killer, n: k.streak }); this.highlights.push({ t: this.t, label: k.streak === 5 ? 'Riot rampage' : 'Triple wreck', intensity: k.streak === 5 ? 0.9 : 0.7 }); }
    } else carrierKill = false;
    if (this.type === 'final') v.lives--;
    this.ev({ type: 'wreck', slot: v.idx, by: killer, why, x: r2(v.x), z: r2(v.z), lives: this.type === 'final' ? v.lives : null, carrier: carrierKill });
    if (hadFlag >= 0) { const f = this.flags[hadFlag]; f.state = KrFlagState.Dropped; f.carrier = -1; f.x = v.x; f.z = v.z; f.droppedAt = this.t; this.ev({ type: 'flag_drop', flag: hadFlag, x: r2(v.x), z: r2(v.z) }); }
    if (this.crown.carrier === v.idx) { this.crown.carrier = -1; this.crown.state = 2; this.crown.x = v.x; this.crown.z = v.z; this.crown.droppedAt = this.t; this.ev({ type: 'crown_drop', x: r2(v.x), z: r2(v.z) }); }
    if (this.type === 'final' && v.lives <= 0) {
      v.alive = false;
      v.elimKey = ++this.elimSeq;
      if (this.gp) { v.inMatch = false; v.elimStage = this.stage; }
      this.ev({ type: 'out', slot: v.idx, stage: this.stage });
    }
  }

  private respawn(k: Kart) {
    const m = this.map;
    const pool = this.teamStage ? m.teamSpawns[k.team] : m.spawns;
    let best = pool[0], bs = -1;
    for (const sp of pool) {
      if (this.type === 'final' && Math.hypot(sp.x, sp.z) > this.ringR - 3) continue;
      let md = 1e9;
      for (const o of this.karts) if (o !== k && this.active(o)) md = Math.min(md, Math.hypot(o.x - sp.x, o.z - sp.z));
      if (md > bs) { bs = md; best = sp; }
    }
    if (bs < 0 && this.type === 'final') {
      // ring smaller than every spawn: drop in at the centre edge
      const a = (k.idx / Math.max(1, this.karts.length)) * Math.PI * 2;
      best = { x: Math.cos(a) * Math.max(1, this.ringR - 2), z: Math.sin(a) * Math.max(1, this.ringR - 2), yaw: a + Math.PI };
    }
    this.resetKart(k, best.x, best.z, best.yaw);
    k.guardT = KR_SPAWN_GUARD_SEC;
    this.ev({ type: 'respawn', slot: k.idx, x: r2(best.x), z: r2(best.z) });
  }

  /* ---------------------------------------------------------------- objectives */
  private stepFlags() {
    const m = this.map;
    this.flags.forEach((f, team) => {
      if (f.state === KrFlagState.Carried) {
        const c = this.karts[f.carrier];
        f.x = c.x; f.z = c.z;
        // capture: carrier reaches its own base while its own flag is home
        const own = m.bases[c.team];
        if (this.flags[c.team].state === KrFlagState.Home && Math.hypot(c.x - own.x, c.z - own.z) < 3.4) {
          this.teamScore[c.team]++;
          c.score += KR_FLAG_POINTS.capture; c.stats.captures++;
          f.state = KrFlagState.Home; f.carrier = -1; f.x = m.bases[team].x; f.z = m.bases[team].z; f.lockUntil = this.t + KR_FLAG_LOCK_SEC;
          this.ev({ type: 'capture', slot: c.idx, team: c.team, flag: team, score: [...this.teamScore] });
          this.highlights.push({ t: this.t, label: 'Flag captured', intensity: 0.85 });
        }
        return;
      }
      if (f.state === KrFlagState.Dropped && this.t - f.droppedAt > KR_FLAG_RETURN_SEC) {
        f.state = KrFlagState.Home; f.x = m.bases[team].x; f.z = m.bases[team].z;
        this.ev({ type: 'flag_return', flag: team, slot: -1 });
        return;
      }
      for (const k of this.karts) {
        if (!this.active(k) || k.y > 2) continue;
        if (Math.hypot(k.x - f.x, k.z - f.z) > KR_PICK_R + 0.6) continue;
        if (k.team === team) {
          if (f.state === KrFlagState.Dropped) {
            f.state = KrFlagState.Home; f.x = m.bases[team].x; f.z = m.bases[team].z;
            k.score += KR_FLAG_POINTS.return; k.stats.returns++;
            this.ev({ type: 'flag_return', flag: team, slot: k.idx });
            break;
          }
        } else if (!this.carrying(k) && !(f.state === KrFlagState.Home && this.t < f.lockUntil)) {
          f.state = KrFlagState.Carried; f.carrier = k.idx;
          this.ev({ type: 'flag_take', flag: team, slot: k.idx });
          break;
        }
      }
    });
  }

  private stepCrown() {
    const cr = this.crown, m = this.map;
    if (cr.carrier >= 0) {
      const c = this.karts[cr.carrier];
      cr.x = c.x; cr.z = c.z;
      const before = Math.floor(c.score);
      c.score += DT; c.stats.crownTime += DT;
      if (Math.floor(c.score) !== before && Math.floor(c.score) % 10 === 0) this.ev({ type: 'crown_points', slot: c.idx, points: Math.floor(c.score) });
      return;
    }
    if (cr.state === 2 && this.t - cr.droppedAt > KR_CROWN_RETURN_SEC) { cr.state = 0; cr.x = m.crown.x; cr.z = m.crown.z; this.ev({ type: 'crown_return' }); }
    for (const k of this.karts) {
      if (!this.active(k) || k.y > 2) continue;
      if (Math.hypot(k.x - cr.x, k.z - cr.z) < KR_PICK_R + 0.5) { cr.carrier = k.idx; cr.state = 1; this.ev({ type: 'crown_take', slot: k.idx }); break; }
    }
  }

  /* ---------------------------------------------------------------- results */
  /** final placements over the whole match, best first */
  finalOrder(): number[] {
    const idx = this.karts.map((k) => k.idx);
    if (!this.gp) {
      const st = this.lastOrder.slice();
      for (const i of idx) if (!st.includes(i)) st.push(i);
      return st;
    }
    return idx.sort((p, q) => {
      if (p === this.winner) return -1;
      if (q === this.winner) return 1;
      const A = this.karts[p], B = this.karts[q];
      const ra = A.inMatch ? 99 : A.elimStage, rb = B.inMatch ? 99 : B.elimStage;
      if (ra !== rb) return rb - ra;
      if (A.elimKey !== B.elimKey) return B.elimKey - A.elimKey;
      return this.tieKey(p) - this.tieKey(q);
    });
  }

  frame(): number[] {
    const f: number[] = [];
    const ts = this.teamStage;
    for (const k of this.karts) {
      const c = Math.cos(k.yaw), s = Math.sin(k.yaw);
      const vf = k.vx * c + k.vz * s, vl = -k.vx * s + k.vz * c;
      const state = !k.inMatch && !k.alive ? KrState.Out : !k.alive ? KrState.Out : k.wrecked ? KrState.Wrecked
        : this.phase >= KrPhase.Results && this.isWinnerSlot(k.idx) ? KrState.Victory
        : k.spinT > 0 ? KrState.Spin : k.air ? KrState.Air : this.phase === KrPhase.Play ? KrState.Drive : KrState.Idle;
      const flags = (k.fireT > 0 ? KrFlag.Firing : 0) | (k.shieldT > 0 ? KrFlag.Shield : 0) | (k.boostT > 0 || k.padT > 0 ? KrFlag.Boost : 0)
        | (this.flags.some((fl) => fl.state === KrFlagState.Carried && fl.carrier === k.idx) ? KrFlag.HasFlag : 0)
        | (this.type === 'crown' && this.crown.carrier === k.idx ? KrFlag.HasCrown : 0) | (!k.inMatch ? KrFlag.Eliminated : 0)
        | (k.gatRounds > 0 ? KrFlag.Gatling : 0) | (k.brake ? KrFlag.Braking : 0) | (k.guardT > 0 ? KrFlag.Guard : 0)
        | (this.type === 'final' && k.alive && Math.hypot(k.x, k.z) > this.ringR ? KrFlag.InRing : 0);
      const item = k.item ? KR_ITEMS.indexOf(k.item) + 1 : k.gatRounds > 0 ? KR_ITEMS.indexOf('gatling') + 1 : 0;
      f.push(r2(k.x), r2(k.y), r2(k.z), r3(k.yaw), r2(vf), r3(Math.atan2(vl, Math.max(2, Math.abs(vf)))), state, Math.max(0, Math.round(k.hp)), item,
        r2(this.type === 'final' ? k.lives : k.score), k.kills, k.deaths, flags, ts ? k.team : -1);
    }
    const st = this.phase === KrPhase.Play || this.phase === KrPhase.Results ? this.standings() : [];
    const fl = this.flags;
    const cap = this.plan.cap;
    const tl = this.phase === KrPhase.Play ? Math.max(0, cap - this.rt) : this.phase < KrPhase.Play ? cap : 0;
    const mode = this.gp ? 2 : this.teamMode ? 1 : 0;
    f.push(this.stage, this.phase, r2(this.pt), this.inStage().length, this.plan.keep,
      r2(fl[0]?.x ?? 0), r2(fl[0]?.z ?? 0), fl[0]?.state ?? 0, r2(fl[1]?.x ?? 0), r2(fl[1]?.z ?? 0), fl[1]?.state ?? 0,
      this.teamScore[0], this.teamScore[1], r2(this.crown.x), r2(this.crown.z), this.type === 'crown' ? this.crown.carrier : -2,
      r2(this.type === 'final' ? Math.min(this.ringR, 99) : 99), st[0] ?? -1, r2(tl), fl[0]?.carrier ?? -1, fl[1]?.carrier ?? -1, mode);
    const slots = new Array<number>(KR_PROJ_SLOTS * KR_PROJ_FIELDS).fill(0);
    for (const p of this.projs) {
      if (p.slot < 0) continue;
      const o = p.slot * KR_PROJ_FIELDS;
      slots[o] = p.kind === 'rocket' ? 1 : p.kind === 'volley' ? 2 : 3; slots[o + 1] = r2(p.x); slots[o + 2] = r2(p.z); slots[o + 3] = r3(p.yaw);
    }
    f.push(...slots);
    return f;
  }

  private isWinnerSlot(i: number): boolean {
    if (this.phase === KrPhase.Results && this.stage < this.stages.length - 1) return this.lastOrder.slice(0, this.plan.keep).includes(i) && this.karts[i].inMatch;
    if (this.teamMode) return this.winnerTeam !== null && this.karts[i].homeTeam === this.winnerTeam;
    return i === this.winner;
  }
}

export { KR_FRAME_STRIDE, KR_GLOBAL_FIELDS };
