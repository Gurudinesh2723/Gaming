/** PROXPLAY POKER built in strategies (deterministic given the seeded rng). */
import { mulberry32, type Rng } from '../../rng';
import { equity, preflopStrength } from './cards';
import type { PokerAction, PokerPresetId } from './types';

export interface PokerView {
  hole: number[]; board: number[]; street: number;
  pot: number; toCall: number; stack: number; bet: number; currentBet: number;
  minRaiseTo: number; maxRaiseTo: number; canRaise: boolean; canCheck: boolean;
  bb: number; opponents: number; facingRaises: number;
}

interface Style { play: number; raise: number; bluff: number; callBias: number; sizing: number }
const STYLE: Record<PokerPresetId, Style> = {
  balanced: { play: 0.42, raise: 0.66, bluff: 0.08, callBias: 0, sizing: 0.7 },
  tight_aggressive: { play: 0.52, raise: 0.62, bluff: 0.06, callBias: -0.04, sizing: 0.85 },
  loose_aggressive: { play: 0.3, raise: 0.5, bluff: 0.24, callBias: 0.04, sizing: 0.9 },
  calling_station: { play: 0.18, raise: 0.88, bluff: 0, callBias: 0.22, sizing: 0.5 },
  rock: { play: 0.62, raise: 0.74, bluff: 0.01, callBias: -0.08, sizing: 0.75 },
};

/** Hand strength normalised to "chance to beat one opponent" (0..1). Uses the rng only through a derived stream. */
export function handStrength(v: PokerView, rng: Rng): number {
  const seed = Math.floor(rng() * 4294967296) >>> 0;
  if (v.street === 0) return preflopStrength(v.hole[0], v.hole[1]);
  const k = Math.max(1, Math.min(5, v.opponents));
  const sub = mulberry32(seed);
  const eq = equity(v.hole, v.board, k, k > 2 ? 60 : 110, sub);
  return Math.pow(eq, 1 / k);
}

const raiseTo = (v: PokerView, to: number): PokerAction => {
  const amt = Math.max(v.minRaiseTo, Math.min(v.maxRaiseTo, Math.round(to)));
  return amt >= v.maxRaiseTo ? { action: 'all_in' } : { action: 'raise', amount: amt };
};

/** Built in decision. Always consumes exactly 3 rng values (strength stream seed, bluff roll, size roll). */
export function pokerDecide(preset: PokerPresetId, v: PokerView, rng: Rng): PokerAction {
  const s = handStrength(v, rng);
  const roll = rng(), roll2 = rng();
  const st = STYLE[preset] ?? STYLE.balanced;
  const pre = v.street === 0;
  const effStack = v.stack + v.bet;
  const shortStack = effStack <= 10 * v.bb;
  const potOdds = v.toCall > 0 ? v.toCall / (v.pot + v.toCall) : 0;
  const pressure = v.toCall / Math.max(1, v.stack + v.toCall); // share of my stack I must put in
  const sizeBet = (frac: number) => v.currentBet + Math.max(v.minRaiseTo - v.currentBet, (v.pot + v.toCall) * frac * (0.85 + roll2 * 0.3));
  // multiway: tighten a little
  const play = st.play + (pre ? Math.min(0.12, (v.opponents - 1) * 0.025) : 0);
  // push or fold when short
  if (shortStack && pre && v.canRaise) {
    if (s >= play + 0.06 || (preset === 'loose_aggressive' && s >= play - 0.04)) return { action: 'all_in' };
    if (v.canCheck) return { action: 'check' };
    return s >= play && pressure < 0.35 ? { action: 'call' } : { action: 'fold' };
  }
  if (v.toCall === 0) {
    const value = s >= st.raise;
    const bluff = roll < st.bluff && (!pre || preset === 'loose_aggressive');
    if (v.canRaise && (value || bluff)) return raiseTo(v, pre ? v.currentBet + Math.max(v.minRaiseTo - v.currentBet, 2 * v.bb) : sizeBet(st.sizing * (value ? 1 : 0.6)));
    return { action: 'check' };
  }
  // facing a bet
  if (v.canRaise && s >= st.raise + 0.08 + v.facingRaises * 0.06) return raiseTo(v, pre ? v.currentBet * 3 : sizeBet(st.sizing));
  if (v.canRaise && roll < st.bluff * 0.5 && v.facingRaises === 0 && !pre && pressure < 0.25) return raiseTo(v, sizeBet(0.8));
  let need: number;
  if (preset === 'calling_station') need = Math.min(0.32, potOdds) - 0.05;
  else need = Math.max(pre ? play : potOdds + 0.06, potOdds + 0.04) - st.callBias;
  if (pressure > 0.4) need += preset === 'calling_station' ? 0.02 : preset === 'rock' ? 0.2 : 0.1; // big decision: be sure
  if (s >= need) return { action: 'call' };
  return { action: 'fold' };
}
