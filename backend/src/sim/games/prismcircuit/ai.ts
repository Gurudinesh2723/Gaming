/**
 * PRISM CIRCUIT built in agents. Every legal choice (move, switch in, switch out, boost) is previewed on a cloned board
 * with the real resolution (resolveTurn); the resulting position is scored. Presets weigh the terms differently.
 */
import { PC_BUMP, PcTile, isColourTile, type PrismAction, type PrismPresetId } from './types';
import { DRY_IO, cloneBoard, legalChoices, needs, resolveTurn, switchTarget, toLine, trayTotal, type PcAgent, type PcBoard } from './track';

interface Prefs {
  /** a new slot filled */
  collect: number;
  /** chance that the next turn can fill a slot (0..1) */
  potential: number;
  /** tiles advanced this turn */
  progress: number;
  /** tiles advanced once the finish is unlocked */
  home: number;
  /** rivals bumped (weighted by their tray) */
  bump: number;
  /** rivals able to land on me next turn (0..n) */
  risk: number;
  /** extra wish to boost (only when it does not cost a slot) */
  boost: number;
}
const PREFS: Record<PrismPresetId, Prefs> = {
  collector: { collect: 100, potential: 45, progress: 1, home: 9, bump: 6, risk: 6, boost: 0 },
  racer: { collect: 90, potential: 22, progress: 4, home: 12, bump: 6, risk: 3, boost: 12 },
  bumper: { collect: 92, potential: 30, progress: 1.5, home: 9, bump: 26, risk: 5, boost: 0 },
  steady: { collect: 96, potential: 34, progress: 1.5, home: 10, bump: 4, risk: 22, boost: -4 },
};

/** Share of next turn's move die values from which some choice fills a slot (prism counted as half). */
function potential(b: PcBoard, a: PcAgent): number {
  const L = b.L, lap = L.lap, need = L.need;
  if (a.unlocked) return 0;
  let ok = 0;
  for (let d = 1; d <= 6; d++) {
    let best = 0;
    const look = (lane: number, steps: number) => {
      if (lane < 0) return;
      const t = b.track[lane][(a.index + steps) % lap];
      if (isColourTile(t) && needs(a, need, t)) best = 1;
      else if (t === PcTile.Prism) best = Math.max(best, 0.6);
    };
    look(a.lane, d);
    look(switchTarget(L, a.lane, 'in'), d - 1);
    look(switchTarget(L, a.lane, 'out'), d - 1);
    ok += best;
  }
  return ok / 6;
}

/** Rivals that can land on (lane, index) next turn with a plain move or a switch (rough bump risk). */
function risk(b: PcBoard, me: PcAgent): number {
  const L = b.L, lap = L.lap, p = L.partner[me.index] ?? -1;
  let r = 0;
  for (const o of b.agents) {
    if (o === me || o.finished) continue;
    const reach = (idx: number) => { const d = (idx - o.index + lap) % lap; return d >= 1 && d <= 6; };
    if (p >= 0 && (reach(me.index) || reach(p))) { r += 0.5; continue; }
    if (o.lane === me.lane && reach(me.index)) r += 1 / 6 * 2;
    else if (Math.abs(o.lane - me.lane) === 1 && reach(me.index)) r += 1 / 6;
  }
  return r;
}

/** Built in decision for the acting agent `ai` of board `b` (dice already rolled). */
export function prismDecide(preset: PrismPresetId, b: PcBoard, ai: number, rng: () => number): PrismAction {
  const p = PREFS[preset], L = b.L, need = L.need, me0 = b.agents[ai];
  let best: { score: number; act: PrismAction } | null = null;
  for (const act of legalChoices(b, ai)) {
    const c = cloneBoard(b);
    const res = resolveTurn(c, ai, act, false, DRY_IO);
    if (res.finished) return act;
    const me = c.agents[ai];
    let score = p.collect * res.collected;
    if (res.extra) score += 40;
    if (me.unlocked && !me0.unlocked) score += 30;
    const adv = me.dist - me0.dist;
    if (me.unlocked) score += p.home * adv + 4 * (L.lap - toLine(L, me.index)) / L.lap;
    else score += p.progress * adv + p.potential * potential(c, me);
    for (const s of res.bumped) {
      const v = b.agents.find((o) => o.slot === s)!;
      score += p.bump * (0.4 + trayTotal(v, need) / (6 * need) + (v.unlocked ? 1 : 0)) * (PC_BUMP / 3);
    }
    score -= p.risk * risk(c, me) * (0.5 + trayTotal(me, need) / (6 * need));
    if (act.choice === 'boost') score += p.boost;
    score += rng() * 2;
    if (!best || score > best.score) best = { score, act };
  }
  return best!.act;
}
