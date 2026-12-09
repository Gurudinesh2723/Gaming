/**
 * PROXPLAY KNOCKOUT engine — exchange-based 1v1 robot boxing.
 *
 * Each exchange both boxers pick a move simultaneously (+ head/body target). Resolution (resolveExchange):
 *  - punches: jab (fast, light) < cross < hook (heavy, breaks guard) < uppercut (heaviest, slow)
 *  - block beats jab/cross (85% reduction at full guard on head shots, less on body) and earns a counter;
 *    hooks wrap around the guard (40% reduction) and crack it.
 *  - dodge beats hook (instant counter) and cross (counter ready), but a jab catches a dodger (+20%).
 *  - clinch smothers jab/cross/hook (30% get through) and saps the puncher's stamina; uppercut beats clinch (+40%).
 *  - recover regains stamina/guard but eats punches at +25%.
 *  - trades: both land; the slower punch lands at 75%; a jab stuffs an uppercut.
 *  - accuracy rolls (seeded), low stamina weakens punches, combo momentum, counter bonus.
 *  - knockdowns: chance from damage / health / chin; get-up chance from health, stamina and prior knockdowns.
 *    health 0 → KO, failing to beat the count → KO, 3 knockdowns → TKO.
 *  - 10-point must system per round; after 3 rounds the higher total wins (equal = draw).
 * Determinism: one mulberry32 stream for resolution, separate per-slot streams for builtin decisions.
 */
import { mulberry32, type Rng } from '../../rng';
import { clamp, clamp01, r3 } from '../common';
import {
  KNOCKOUT_EXCHANGE_SEC, KNOCKOUT_EXCHANGES_PER_ROUND, KNOCKOUT_FRAME_STRIDE, KNOCKOUT_GLOBAL_FIELDS, KNOCKOUT_GLOBAL_OFFSET,
  KNOCKOUT_REPLAY_HZ, KNOCKOUT_RING_HALF, KNOCKOUT_ROUNDS, KNOCKOUT_WINDUP_SEC, KnockoutAnim, KnockoutField, KnockoutPhase,
} from './types';
import type { BoxerConfig, BoxerFrame, KnockoutAction, KnockoutEvent, KnockoutMove, KnockoutOutcome, KnockoutPresetId, KnockoutTarget } from './types';

/** Global damage scale (tuning knob: fight length / KO rate). */
export const DMG_SCALE = 0.6;
export const MOVES: KnockoutMove[] = ['jab', 'cross', 'hook', 'uppercut', 'block', 'dodge', 'clinch', 'recover'];
export const PUNCHES: KnockoutMove[] = ['jab', 'cross', 'hook', 'uppercut'];
const isPunch = (m: KnockoutMove) => m === 'jab' || m === 'cross' || m === 'hook' || m === 'uppercut';

export const PUNCH: Record<string, { dmg: number; cost: number; speed: number; acc: number; guardDmg: number; windup: number }> = {
  jab: { dmg: 5, cost: 3, speed: 3, acc: 0.9, guardDmg: 0.05, windup: 0.25 },
  cross: { dmg: 9, cost: 6, speed: 2, acc: 0.8, guardDmg: 0.1, windup: 0.4 },
  hook: { dmg: 13, cost: 9, speed: 1, acc: 0.72, guardDmg: 0.3, windup: 0.55 },
  uppercut: { dmg: 15, cost: 11, speed: 1, acc: 0.66, guardDmg: 0.15, windup: 0.6 },
};

export interface FrameStats { power: number; speed: number; chin: number; staminaMax: number; regen: number; defense: number; counter: number; accuracy: number; body: number }
export const FRAMES: Record<BoxerFrame, { label: string; description: string; stats: FrameStats }> = {
  slugger: { label: 'Slugger', description: 'Heavy hands and a granite chin; slower, tires faster.', stats: { power: 1.12, speed: 0.92, chin: 1.1, staminaMax: 95, regen: 4, defense: 0.95, counter: 1.0, accuracy: 0.97, body: 1.0 } },
  outboxer: { label: 'Outboxer', description: 'Fast, accurate and slippery; lighter punches, fragile chin.', stats: { power: 0.96, speed: 1.1, chin: 1.0, staminaMax: 105, regen: 5, defense: 1.12, counter: 1.05, accuracy: 1.06, body: 0.95 } },
  swarmer: { label: 'Swarmer', description: 'Bottomless gas tank and punishing body work.', stats: { power: 1.0, speed: 1.0, chin: 1.0, staminaMax: 115, regen: 6, defense: 0.95, counter: 1.0, accuracy: 1.0, body: 1.22 } },
  counterpuncher: { label: 'Counterpuncher', description: 'Tight guard and devastating counters.', stats: { power: 0.97, speed: 1.0, chin: 1.0, staminaMax: 100, regen: 5, defense: 1.05, counter: 1.5, accuracy: 1.02, body: 1.0 } },
};

export interface Boxer {
  slot: number; cfg: BoxerConfig; st: FrameStats;
  health: number; stamina: number; guard: number; combo: number; counterReady: boolean;
  knockdowns: number; roundKD: number; history: KnockoutAction[];
  // per-round scoring tallies
  rDamage: number; rLanded: number; rDefended: number; rThrown: number;
  // match stats
  thrown: Record<string, number>; landed: Record<string, number>; damageDealt: number; damageTaken: number; counters: number; defended: number;
  // render state
  x: number; z: number; down: boolean;
}

export interface ExchangeResult {
  moves: [KnockoutAction, KnockoutAction];
  outcome: [KnockoutOutcome, KnockoutOutcome];
  damage: [number, number];       // damage DEALT by boxer i
  counter: number | null;         // boxer who scored a counter
  knockdown: number | null;       // boxer knocked down
  heavy: [boolean, boolean];      // boxer i took a heavy shot
}

/** Rough expected payoff (my damage − their damage) used by the Adaptive strategy. Rows: my move, cols: theirs. */
const PAYOFF: Record<KnockoutMove, number[]> = {
  //          jab cross hook upper block dodge clinch recover
  jab:      [0, -2, -5, 5, -1, 5, -1, 6],
  cross:    [2, 0, -3, 5, -2, -6, -2, 10],
  hook:     [5, 3, 0, 0, 5, -10, -3, 14],
  uppercut: [-5, -5, 0, 0, 3, -6, 18, 16],
  block:    [3, 4, -5, -3, 0, 0, 0, -1],
  dodge:    [-6, 6, 10, 4, 0, 0, 0, -1],
  clinch:   [1, 2, 4, -15, 0, 0, 0, 2],
  recover:  [-6, -10, -14, -16, 1, 1, -2, 0],
};

export interface StrategyView {
  me: Boxer; opp: Boxer; round: number; exchange: number; myScore: number; oppScore: number;
}

function pick(rng: Rng, w: Partial<Record<KnockoutMove, number>>): KnockoutMove {
  let tot = 0;
  for (const m of MOVES) tot += Math.max(0, w[m] ?? 0);
  let r = rng() * tot;
  for (const m of MOVES) { r -= Math.max(0, w[m] ?? 0); if (r <= 0 && (w[m] ?? 0) > 0) return m; }
  return 'jab';
}

/** Built-in strategies. Deterministic given the per-slot rng. */
export function builtinDecide(preset: KnockoutPresetId, v: StrategyView, rng: Rng): KnockoutAction {
  const { me, opp } = v;
  const stam = me.stamina / me.st.staminaMax;
  const late = v.round === KNOCKOUT_ROUNDS && v.exchange >= 6;
  let w: Partial<Record<KnockoutMove, number>>;
  let headP = 0.7;
  switch (preset) {
    case 'slugger':
      w = { jab: 1, cross: 2.4, hook: 3.6, uppercut: 2, block: 0.8, dodge: 0.3, clinch: 0.3, recover: 0 };
      if (opp.health < 40) { w.hook! *= 1.5; w.uppercut! *= 1.6; }
      if (stam < 0.3) w.recover = 4;
      headP = 0.82;
      break;
    case 'outboxer':
      w = { jab: 4.5, cross: 2.2, hook: 0.5, uppercut: 0.3, block: 1.6, dodge: 2.0, clinch: 0.2, recover: 0.3 };
      if (stam < 0.35) w.recover = 2.5;
      if (late && v.myScore > v.oppScore) { w.block! += 1.5; w.dodge! += 1.5; }
      if (opp.history.length && opp.history[opp.history.length - 1].move === 'hook') w.dodge! += 1;
      headP = 0.72;
      break;
    case 'counterpuncher':
      if (me.counterReady) w = { jab: 0.5, cross: 4, hook: 3, uppercut: 1.5, block: 0.4, dodge: 0.3 };
      else w = { jab: 1.6, cross: 1.0, hook: 0.5, uppercut: 0.3, block: 2.4, dodge: 2.2, clinch: 0.4, recover: 0.3 };
      if (stam < 0.3) w.recover = 2.5;
      headP = 0.75;
      break;
    case 'swarmer':
      w = { jab: 2, cross: 1.5, hook: 3, uppercut: 1.6, block: 0.4, dodge: 0.4, clinch: 1.2, recover: 0 };
      if (stam < 0.25) { w.clinch = 3; w.recover = 1.5; }
      headP = 0.4;
      break;
    case 'adaptive':
    default: {
      // read the opponent's last 6 moves (Laplace-smoothed) and pick the best expected reply
      const recent = opp.history.slice(-6);
      const freq = MOVES.map((m) => 1 + 3 * recent.filter((a) => a.move === m).length);
      const tot = freq.reduce((a, b) => a + b, 0);
      const ev: Partial<Record<KnockoutMove, number>> = {};
      for (const m of MOVES) {
        let e = 0;
        PAYOFF[m].forEach((p, j) => { e += (p * freq[j]) / tot; });
        if (isPunch(m) && me.stamina < PUNCH[m].cost + 8) e -= 6;
        if (m === 'recover') e += stam < 0.35 ? 8 : stam < 0.6 ? 2 : -2;
        if (me.counterReady && isPunch(m)) e += 2;
        ev[m] = Math.exp(e / 2.2);
      }
      w = ev;
      headP = opp.guard < 0.5 ? 0.85 : 0.6;
    }
  }
  const move = pick(rng, w);
  const target: KnockoutTarget = rng() < headP ? 'head' : 'body';
  return isPunch(move) ? { move, target } : { move };
}

export function newBoxer(slot: number, cfg: BoxerConfig): Boxer {
  const st = FRAMES[cfg.frame]?.stats ?? FRAMES.slugger.stats;
  return {
    slot, cfg, st, health: 100, stamina: st.staminaMax, guard: 1, combo: 0, counterReady: false, knockdowns: 0, roundKD: 0, history: [],
    rDamage: 0, rLanded: 0, rDefended: 0, rThrown: 0,
    thrown: { jab: 0, cross: 0, hook: 0, uppercut: 0 }, landed: { jab: 0, cross: 0, hook: 0, uppercut: 0 },
    damageDealt: 0, damageTaken: 0, counters: 0, defended: 0,
    x: slot === 0 ? -1 : 1, z: 0, down: false,
  };
}

/** Resolve one simultaneous exchange (mutates boxers). */
export function resolveExchange(bx: [Boxer, Boxer], acts: [KnockoutAction, KnockoutAction], rng: Rng): ExchangeResult {
  const out: ExchangeResult = { moves: acts, outcome: ['neutral', 'neutral'], damage: [0, 0], counter: null, knockdown: null, heavy: [false, false] };
  const rolls = [rng(), rng(), rng(), rng(), rng(), rng(), rng(), rng()]; // fixed draw count → stable streams
  const counterNext: [boolean, boolean] = [false, false];
  const counterDmg: [number, number] = [0, 0];
  const staminaDrain: [number, number] = [0, 0];

  for (let i = 0; i < 2; i++) {
    const X = bx[i], D = bx[1 - i];
    const a = acts[i], d = acts[1 - i];
    if (!isPunch(a.move)) continue;
    const P = PUNCH[a.move];
    X.thrown[a.move]++; X.rThrown++;
    const body = a.target === 'body';
    let frac = 1;
    let outc: KnockoutOutcome = 'landed';
    let missChance = 0;
    switch (d.move) {
      case 'block': {
        const g = D.guard;
        const red = a.move === 'hook' ? 0.4 * g : a.move === 'uppercut' ? 0.55 * g : (body ? 0.55 : 0.85) * g;
        frac = 1 - red;
        D.guard = clamp01(D.guard - P.guardDmg * 1.5);
        if (red > 0.5) { outc = 'blocked'; D.rDefended++; D.defended++; if (a.move === 'jab' || a.move === 'cross') counterNext[1 - i] = true; }
        break;
      }
      case 'dodge': {
        const k = body ? 0.7 : 1;
        if (a.move === 'jab') { frac = 1.2; break; }
        missChance = (a.move === 'hook' ? 0.92 : a.move === 'cross' ? 0.78 : 0.5) * k * (0.85 + 0.15 * D.st.speed);
        if (rolls[i * 3] < missChance) {
          frac = 0; outc = a.move === 'hook' ? 'countered' : 'dodged';
          D.rDefended++; D.defended++;
          if (a.move === 'hook') { counterDmg[1 - i] = 6 * D.st.counter * D.st.power; out.counter = 1 - i; D.counters++; }
          else if (a.move === 'cross') counterNext[1 - i] = true;
        }
        break;
      }
      case 'clinch':
        if (a.move === 'uppercut') frac = 1.4;
        else { frac = 0.3; outc = 'clinched'; staminaDrain[i] += 5; }
        break;
      case 'recover':
        frac = 1.25;
        break;
      default: { // trade
        const Q = PUNCH[d.move];
        if (a.move === 'uppercut' && d.move === 'jab') { frac = 0; outc = 'stuffed'; }
        else if (P.speed < Q.speed && !(a.move === 'hook' && d.move === 'jab')) { frac = 0.75; outc = 'traded'; }
        else outc = 'traded';
      }
    }
    // accuracy roll
    if (frac > 0) {
      const stamF = 0.75 + 0.25 * X.stamina / X.st.staminaMax;
      const hit = clamp(P.acc * X.st.accuracy * stamF + 0.03 * X.combo + (X.counterReady ? 0.1 : 0), 0.2, 0.98);
      if (rolls[i * 3 + 1] > hit) { frac = 0; outc = 'whiffed'; }
    }
    // stamina cost (insufficient stamina → arm punches)
    const tired = X.stamina < P.cost;
    X.stamina = Math.max(0, X.stamina - P.cost);
    if (frac <= 0) { X.combo = 0; out.outcome[i] = outc; continue; }
    const st = X.stamina / X.st.staminaMax;
    const stamF = (st < 0.3 ? 0.55 + 1.5 * st : 1) * (tired ? 0.5 : 1);
    const counterF = X.counterReady ? 1.3 * X.st.counter : 1;
    const comboF = 1 + 0.1 * Math.min(3, X.combo);
    const rand = 0.85 + 0.3 * rolls[i * 3 + 2];
    const raw = DMG_SCALE * P.dmg * X.st.power * frac * stamF * counterF * comboF * rand / D.st.defense;
    const hp = body ? raw * 0.75 * X.st.body : raw;
    out.damage[i] = hp;
    if (body) { staminaDrain[i] += raw * 0.6 * X.st.body; D.guard = clamp01(D.guard - 0.05); }
    if (X.counterReady) { X.counters++; out.counter = out.counter ?? i; }
    out.outcome[i] = outc;
    if (outc === 'landed' || outc === 'traded') { X.landed[a.move]++; X.rLanded++; X.combo++; }
  }
  // counters from dodged hooks
  for (let i = 0; i < 2; i++) if (counterDmg[i] > 0) { out.damage[i] += DMG_SCALE * counterDmg[i] / bx[1 - i].st.defense; bx[i].rLanded++; out.outcome[i] = 'countered'; }

  // non-punch outcomes / stamina & guard economy
  for (let i = 0; i < 2; i++) {
    const X = bx[i];
    const m = acts[i].move;
    if (m === 'recover') { X.stamina += 16; X.guard += 0.2; X.health = Math.min(100, X.health + 1); if (out.outcome[i] === 'neutral') out.outcome[i] = 'rested'; }
    if (m === 'block') { X.stamina += 2; X.guard += 0.02; }
    if (m === 'clinch') { X.stamina += 4; if (out.outcome[i] === 'neutral') out.outcome[i] = 'clinched'; }
    if (m === 'dodge') { X.stamina -= 3; if (out.outcome[i] === 'neutral') out.outcome[i] = isPunch(acts[1 - i].move) ? 'dodged' : 'neutral'; }
    if (m === 'block' && out.outcome[i] === 'neutral' && isPunch(acts[1 - i].move)) out.outcome[i] = 'blocked';
    if (m === 'clinch' && acts[1 - i].move === 'recover') bx[1 - i].stamina -= 8; // tied up
    X.stamina += X.st.regen;
    X.guard = clamp01(X.guard + 0.06);
  }
  // apply damage
  for (let i = 0; i < 2; i++) {
    const X = bx[i], D = bx[1 - i];
    const dmg = out.damage[i];
    D.stamina -= staminaDrain[i];
    if (dmg > 0) {
      D.health -= dmg; D.damageTaken += dmg; X.damageDealt += dmg; X.rDamage += dmg; D.combo = 0;
      out.heavy[1 - i] = dmg >= 12 * DMG_SCALE;
    }
    out.damage[i] = r3(dmg);
  }
  for (const X of bx) { X.stamina = clamp(X.stamina, 0, X.st.staminaMax); X.health = Math.max(0, X.health); }
  // counters ready for next exchange
  for (let i = 0; i < 2; i++) bx[i].counterReady = counterNext[i];
  // knockdown check (heaviest landed punch decides)
  for (let k = 0; k < 2; k++) {
    const i = out.damage[0] >= out.damage[1] ? k : 1 - k; // check the bigger hitter first
    const D = bx[1 - i];
    const dmg = out.damage[i];
    if (dmg <= 0 || out.knockdown !== null) continue;
    if (D.health <= 0) { out.knockdown = D.slot; break; }
    const head = acts[i].target !== 'body';
    let p = 0.85 * clamp((dmg / DMG_SCALE - 7) / 24, 0, 0.6) * (1.55 - D.health / 100) / D.st.chin;
    if (!head) p *= 0.45;
    if (D.stamina < 12) p += 0.06;
    if (rolls[6 + k] < p) { out.knockdown = D.slot; break; }
  }
  for (let i = 0; i < 2; i++) bx[i].history.push(acts[i]);
  return out;
}

export function getUpChance(b: Boxer): number {
  if (b.health <= 0) return 0;
  return clamp(0.3 + b.health / 75 + b.stamina / b.st.staminaMax * 0.25 - 0.18 * (b.knockdowns - 1), 0.03, 0.97);
}

/** 10-point must round scoring: [a, b]. */
export function scoreRound(bx: [Boxer, Boxer]): [number, number] {
  const perf = bx.map((b) => b.rDamage + 1.5 * b.rLanded + 0.8 * b.rDefended + 0.25 * b.rThrown);
  const diff = perf[0] - perf[1];
  let s: [number, number] = diff > 1 ? [10, 9] : diff < -1 ? [9, 10] : [10, 10];
  s = [s[0] - bx[0].roundKD, s[1] - bx[1].roundKD];
  const top = Math.max(s[0], s[1]);
  return [s[0] + 10 - top, s[1] + 10 - top];
}

// ------------------------------------------------------------------ frame rendering

export const FRAME_DT = 1 / KNOCKOUT_REPLAY_HZ;
const ANIM_OF: Record<KnockoutMove, KnockoutAnim> = {
  jab: KnockoutAnim.Jab, cross: KnockoutAnim.Cross, hook: KnockoutAnim.Hook, uppercut: KnockoutAnim.Uppercut,
  block: KnockoutAnim.Block, dodge: KnockoutAnim.Dodge, clinch: KnockoutAnim.Clinch, recover: KnockoutAnim.Recover,
};

export interface PoseOut { x: number; z: number; anim: KnockoutAnim; prog: number; target: number; react: number; down: number }

export function writeFrame(bx: [Boxer, Boxer], poses: [PoseOut, PoseOut], round: number, exchange: number, phase: KnockoutPhase, count: number): number[] {
  const f = new Array<number>(2 * KNOCKOUT_FRAME_STRIDE + KNOCKOUT_GLOBAL_FIELDS).fill(0);
  for (let i = 0; i < 2; i++) {
    const o = i * KNOCKOUT_FRAME_STRIDE;
    const p = poses[i], b = bx[i], q = poses[1 - i];
    f[o + KnockoutField.X] = r3(clamp(p.x, -KNOCKOUT_RING_HALF + 0.3, KNOCKOUT_RING_HALF - 0.3));
    f[o + KnockoutField.Z] = r3(clamp(p.z, -KNOCKOUT_RING_HALF + 0.3, KNOCKOUT_RING_HALF - 0.3));
    f[o + KnockoutField.Facing] = r3(Math.atan2(q.z - p.z, q.x - p.x));
    f[o + KnockoutField.Health] = r3(b.health / 100);
    f[o + KnockoutField.Stamina] = r3(b.stamina / b.st.staminaMax);
    f[o + KnockoutField.Guard] = r3(b.guard);
    f[o + KnockoutField.AnimState] = p.anim;
    f[o + KnockoutField.AnimProgress] = r3(clamp01(p.prog));
    f[o + KnockoutField.KnockedDown] = p.down;
    f[o + KnockoutField.Target] = p.target;
    f[o + KnockoutField.HitReact] = r3(clamp01(p.react));
  }
  const g = KNOCKOUT_GLOBAL_OFFSET;
  f[g] = round; f[g + 1] = exchange; f[g + 2] = phase; f[g + 3] = count;
  return f;
}

/** Pose of boxer i at local time tl (0..EXCHANGE_SEC) within a resolved exchange. */
export function exchangePose(i: number, tl: number, centre: number, res: ExchangeResult, dmgTaken: number, wasHead: boolean): PoseOut {
  const side = i === 0 ? -1 : 1;
  const a = res.moves[i], o = res.moves[1 - i];
  const close = a.move === 'clinch' || o.move === 'clinch' ? 0.35 : isPunch(a.move) || isPunch(o.move) ? 0.58 : 0.8;
  const approach = tl < 0.6 ? tl / 0.6 : tl > 1.4 ? Math.max(0, 1 - (tl - 1.4) / 0.6) : 1;
  let half = 0.9 + (close - 0.9) * smooth(approach);
  let z = 0;
  let anim = KnockoutAnim.Idle, prog = (tl / KNOCKOUT_EXCHANGE_SEC);
  const tgt = a.target === 'body' ? 1 : 0;
  if (isPunch(a.move)) {
    const ws = KNOCKOUT_WINDUP_SEC - PUNCH[a.move].windup, we = KNOCKOUT_WINDUP_SEC + 0.45;
    if (tl >= ws && tl <= we) { anim = ANIM_OF[a.move]; prog = (tl - ws) / (we - ws); }
    else if (tl < ws) prog = tl / Math.max(0.01, ws);
    else prog = (tl - we) / (KNOCKOUT_EXCHANGE_SEC - we);
  } else {
    const [s, e] = a.move === 'block' ? [0.45, 1.45] : a.move === 'dodge' ? [0.6, 1.3] : a.move === 'clinch' ? [0.5, 1.8] : [0.2, 1.8];
    if (tl >= s && tl <= e) { anim = ANIM_OF[a.move]; prog = (tl - s) / (e - s); }
    if (a.move === 'dodge' && anim === KnockoutAnim.Dodge) z = Math.sin(prog * Math.PI) * 0.45 * (i === 0 ? 1 : -1);
    if (a.move === 'recover') half += 0.3 * Math.sin(clamp01((tl - 0.2) / 1.6) * Math.PI);
  }
  let react = 0;
  if (dmgTaken > 0 && tl >= KNOCKOUT_WINDUP_SEC) {
    const k = (tl - KNOCKOUT_WINDUP_SEC) / 0.55;
    if (k <= 1) {
      anim = dmgTaken >= 14 ? KnockoutAnim.Stagger : wasHead ? KnockoutAnim.HitHead : KnockoutAnim.HitBody; prog = k;
    }
    react = clamp01(dmgTaken / 18) * Math.exp(-2.5 * Math.max(0, tl - KNOCKOUT_WINDUP_SEC));
    if (k <= 1) half += 0.12 * clamp01(dmgTaken / 15) * Math.sin(k * Math.PI);
  }
  return { x: centre + side * half, z, anim, prog, target: tgt, react, down: 0 };
}

export function smooth(k: number) { k = clamp01(k); return k * k * (3 - 2 * k); }

export const KO_CONST = { EXCHANGES: KNOCKOUT_EXCHANGES_PER_ROUND, ROUNDS: KNOCKOUT_ROUNDS, SEC: KNOCKOUT_EXCHANGE_SEC, mulberry32 };
