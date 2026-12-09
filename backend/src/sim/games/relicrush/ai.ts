/**
 * RELIC RUSH built in play: the REFLEX (answers a row the agent left unanswered, read about one second ahead, with a
 * seeded chance to misread that grows with pace) and the preset PLANS (cruising lane, item use, shortcut appetite).
 * House bots and agents whose plan expired run on these.
 */
import type { Rng } from '../../rng';
import { cellNeeds } from './course';
import { RR_GUARD_GAP0, RR_ITEM_CODE, RR_LANE_SEC, type RelicRushPlan, type RelicRushPresetId, type RrAnswer, type RrCell, type RrItem, type RrRow } from './types';
import type { RelicWorld, Runner } from './world';

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export interface PresetTune {
  /** base chance to misread a row at the opening pace */
  err: number;
  /** take a shortcut plank when at least this many holds are left (0 = never) */
  shortcutMin: number;
  /** treat a pillar or crumbling lane as already fallen */
  cautious: boolean;
  /** weight of coin lanes when choosing where to run */
  coinBias: number;
}
export const PRESET_TUNE: Record<RelicRushPresetId, PresetTune> = {
  steady: { err: 0.03, shortcutMin: 0, cautious: true, coinBias: 0.3 },
  collector: { err: 0.04, shortcutMin: 3, cautious: true, coinBias: 1.4 },
  dasher: { err: 0.045, shortcutMin: 2, cautious: false, coinBias: 0.4 },
  gambler: { err: 0.04, shortcutMin: 1, cautious: false, coinBias: 0.6 },
};

/** the cell a runner expects to meet at lane L when it reaches the row */
export function expectedCell(w: RelicWorld, row: RrRow, L: -1 | 0 | 1, cautious: boolean): RrCell {
  let c = w.cellAt(row, L);
  if (row.topple && row.topple.lane === L && cautious) c = row.topple.becomes;
  if (row.crumble && row.crumble.lane === L) {
    const left = row.crumble.holds - (w.crumbles.get(row.id) ?? 0);
    if (left <= 0 || (cautious && left <= 1)) c = 'gap';
  }
  return c;
}

const LANES: (-1 | 0 | 1)[] = [-1, 0, 1];

/** best answer for a row (no mistakes): the lane that needs the simplest move, close to where you are */
export function bestAnswer(w: RelicWorld, r: Runner, row: RrRow, v: number, tune: PresetTune): RrAnswer {
  if (row.kind === 'corner') {
    if (row.plank && tune.shortcutMin > 0) {
      // runners between you and the plank may claim it first
      const queue = w.runners.filter((o) => o !== r && o.inStage && !o.out && !o.qualified && o.s > r.s && o.s < row.s).length;
      const left = row.plank.holds - (w.planks.get(row.id) ?? 0) - queue;
      const dt = (row.s - r.s) / Math.max(1, v);
      if (left >= tune.shortcutMin && Math.abs(row.turn! - r.lane) * RR_LANE_SEC <= dt + 0.1) return { lane: row.turn!, move: 'shortcut' };
    }
    return { lane: null, move: 'turn' };
  }
  const dt = (row.s - r.s) / Math.max(1, v);
  const cur = clamp(Math.round(r.laneTarget), -1, 1);
  let best: RrAnswer = { lane: cur as -1 | 0 | 1, move: 'run' }, bs = -1e9;
  for (const L of LANES) {
    const need = cellNeeds(expectedCell(w, row, L, tune.cautious));
    if (!need) continue;
    const reach = Math.abs(L - r.lane) * RR_LANE_SEC <= dt + 0.02;
    if (!reach && L !== cur) continue;
    let sc = need === 'run' ? 3 : 2;
    sc -= Math.abs(L - cur) * 0.45;
    // a runner just ahead in that lane would hold you up
    for (const o of w.runners) if (o !== r && o.inStage && !o.out && !o.qualified && Math.abs(o.lane - L) < 0.5 && o.s > r.s && o.s - r.s < 4) sc -= 0.8;
    if (sc > bs) { bs = sc; best = { lane: L, move: need }; }
  }
  return best;
}

/**
 * Reflex answer with a seeded misread: `roll` is this runner's fixed roll for the row (drawn at stage start), so a
 * misread never depends on what other runners submitted.
 */
export function reflexAnswer(w: RelicWorld, r: Runner, row: RrRow, roll: number, v: number): RrAnswer {
  const tune = PRESET_TUNE[r.strat.preset] ?? PRESET_TUNE.steady;
  const p = tune.err + 0.035 * clamp((v - 7.5) / 8, 0, 1);
  const good = bestAnswer(w, r, row, v, tune);
  if (row.kind === 'corner') return roll < p * 0.5 ? { lane: null, move: 'run' } : good;
  // gaps are big and obvious: misread far less often
  const curL = clamp(Math.round(r.laneTarget), -1, 1) as -1 | 0 | 1;
  const gapNear = w.cellAt(row, curL) === 'gap' || (good.lane !== null && w.cellAt(row, good.lane) === 'gap') || !!row.crumble;
  const pe = gapNear ? p * 0.35 : p;
  if (roll >= pe) return good;
  // a misread: the wrong move, or no lane change in time
  const u = roll / pe;
  const cur = clamp(Math.round(r.laneTarget), -1, 1) as -1 | 0 | 1;
  if (good.move === 'jump') return { lane: good.lane, move: u < 0.6 ? 'run' : 'slide' };
  if (good.move === 'slide') return { lane: good.lane, move: u < 0.6 ? 'run' : 'jump' };
  if (good.lane !== cur) return { lane: cur, move: 'run' };
  return { lane: good.lane, move: u < 0.5 ? 'jump' : 'slide' };
}

/** the preset's plan for this tick: cruising lane (coins, free lanes) and item use */
export function presetPlan(w: RelicWorld, r: Runner, rng: Rng): RelicRushPlan {
  const roll = rng(); // fixed consumption
  const preset = r.strat.preset;
  const tune = PRESET_TUNE[preset] ?? PRESET_TUNE.steady;
  const c = w.course;
  const plan: RelicRushPlan = { lane: null, answers: {}, use: 'none' };
  if (r.out || !r.inStage || r.qualified) return plan;
  // cruising lane: score lanes by coins ahead, traffic ahead and a small pull to the centre
  const sc = [0, 0, 0];
  for (const cr of c.coins) {
    const d = cr.s0 - r.s;
    if (d < -cr.n * cr.gap || d > 34) continue;
    const taken = w.coinTaken.get(cr.id) ?? 0;
    let left = 0; for (let k = 0; k < cr.n; k++) if (!(taken & (1 << k)) && cr.s0 + k * cr.gap > r.s) left++;
    sc[cr.lane + 1] += left * 0.25 * tune.coinBias;
  }
  for (const it of c.items) {
    const d = it.s - r.s;
    if (!r.item && !w.itemTaken.has(it.id) && d > 0 && d < 30) sc[it.lane + 1] += preset === 'collector' ? 1.2 : 0.9;
  }
  // traffic: a runner ahead in a lane holds you up (and the leader's relic glare slows its lane)
  for (const o of w.runners) {
    if (o === r || !o.inStage || o.out || o.qualified) continue;
    const d = o.s - r.s;
    if (d > 0 && d < 12) sc[Math.max(0, Math.min(2, Math.round(o.lane) + 1))] -= (1.7 - d * 0.1) * (preset === 'dasher' ? 1.3 : 1);
    if (o.idx === w.leader && d > 0 && d < 12) sc[Math.max(0, Math.min(2, Math.round(o.lane) + 1))] -= 0.6;
  }
  sc[1] += preset === 'steady' ? 0.25 : 0.1;
  const cur = Math.round(r.laneTarget);
  sc[cur + 1] += 0.3 + roll * 0.25;
  let bl = 0; for (let i = 1; i < 3; i++) if (sc[i] > sc[bl]) bl = i;
  plan.lane = (bl - 1) as -1 | 0 | 1;
  // items
  if (r.item) {
    const item = (Object.keys(RR_ITEM_CODE) as RrItem[]).find((k) => RR_ITEM_CODE[k] === r.item)!;
    const gap = r.s - w.guard.s;
    const risky = w.t - r.lastStumble < 10;
    if (item === 'magnet') plan.use = 'magnet';
    else if (item === 'shield') plan.use = preset === 'gambler' ? (risky || gap < 5 ? 'shield' : 'none') : 'shield';
    else if (item === 'dash') {
      const behind = w.leader >= 0 && w.runners[w.leader] && w.runners[w.leader].s - r.s > 3;
      if (preset === 'dasher' || preset === 'gambler') plan.use = 'dash';
      else if (gap < RR_GUARD_GAP0 * 0.6 || (behind && r.blocked) || c.finish - r.s < 40) plan.use = 'dash';
    }
  }
  return plan;
}
