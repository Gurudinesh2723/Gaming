/** Poker deck, card ids and a fast 7 card hand evaluator (pure, deterministic). */
import type { Rng } from '../../rng';
import { RANKS, SUITS } from './types';

export const rankOf = (c: number) => c % 13;
export const suitOf = (c: number) => Math.floor(c / 13);
export const cardId = (c: number) => RANKS[rankOf(c)] + SUITS[suitOf(c)];
export function parseCard(id: string): number {
  if (typeof id !== 'string' || id.length !== 2) return -1;
  const r = RANKS.indexOf(id[0].toUpperCase()), s = SUITS.indexOf(id[1].toLowerCase());
  return r < 0 || s < 0 ? -1 : s * 13 + r;
}
export const FULL_DECK: readonly number[] = Array.from({ length: 52 }, (_, i) => i);

export function shuffle<T>(a: T[], rng: Rng): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

export const CATEGORY = ['high_card', 'pair', 'two_pair', 'three_of_a_kind', 'straight', 'flush', 'full_house', 'four_of_a_kind', 'straight_flush'] as const;
export type HandCategory = (typeof CATEGORY)[number];
export const CATEGORY_LABEL: Record<HandCategory, string> = {
  high_card: 'High card', pair: 'Pair', two_pair: 'Two pair', three_of_a_kind: 'Three of a kind', straight: 'Straight', flush: 'Flush',
  full_house: 'Full house', four_of_a_kind: 'Four of a kind', straight_flush: 'Straight flush',
};
const B = 13;
const enc = (cat: number, k: number[]) => { let s = cat; for (let i = 0; i < 5; i++) s = s * B + (k[i] ?? 0); return s; };
export const categoryOf = (score: number) => Math.floor(score / B ** 5);

/** highest straight top rank in a 13 bit rank mask (wheel A2345 = 3), or -1 */
function straightTop(mask: number): number {
  for (let top = 12; top >= 4; top--) { const m = 0x1f << (top - 4); if ((mask & m) === m) return top; }
  if ((mask & 0x100f) === 0x100f) return 3; // A,2,3,4,5
  return -1;
}
function topBits(mask: number, n: number, except = -1): number[] {
  const out: number[] = [];
  for (let r = 12; r >= 0 && out.length < n; r--) if (r !== except && mask & (1 << r)) out.push(r);
  return out;
}

const cnt = new Int8Array(13), sc = new Int8Array(4), sm = new Int32Array(4);
/** Score of the best 5 card hand from 5..7 cards. Higher is better; equal scores tie. */
export function evalScore(cards: readonly number[]): number {
  cnt.fill(0); sc.fill(0); sm.fill(0);
  let mask = 0;
  for (const c of cards) { const r = c % 13, s = (c / 13) | 0; cnt[r]++; sc[s]++; sm[s] |= 1 << r; mask |= 1 << r; }
  let flushSuit = -1;
  for (let s = 0; s < 4; s++) if (sc[s] >= 5) flushSuit = s;
  if (flushSuit >= 0) {
    const sf = straightTop(sm[flushSuit]);
    if (sf >= 0) return enc(8, [sf]);
  }
  let quad = -1, trips: number[] = [], pairs: number[] = [];
  for (let r = 12; r >= 0; r--) { if (cnt[r] === 4) quad = r; else if (cnt[r] === 3) trips.push(r); else if (cnt[r] === 2) pairs.push(r); }
  if (quad >= 0) return enc(7, [quad, topBits(mask, 1, quad)[0]]);
  if (trips.length && (trips.length > 1 || pairs.length)) {
    const pr = Math.max(trips[1] ?? -1, pairs[0] ?? -1);
    return enc(6, [trips[0], pr]);
  }
  if (flushSuit >= 0) return enc(5, topBits(sm[flushSuit], 5));
  const st = straightTop(mask);
  if (st >= 0) return enc(4, [st]);
  if (trips.length) { const k = topBits(mask & ~(1 << trips[0]), 2); return enc(3, [trips[0], ...k]); }
  if (pairs.length >= 2) { const k = topBits(mask & ~(1 << pairs[0]) & ~(1 << pairs[1]), 1); return enc(2, [pairs[0], pairs[1], ...k]); }
  if (pairs.length === 1) return enc(1, [pairs[0], ...topBits(mask & ~(1 << pairs[0]), 3)]);
  return enc(0, topBits(mask, 5));
}

/** Best 5 cards + label (used at showdown only; enumerates the 21 subsets). */
export function evalBest(cards: readonly number[]): { score: number; category: HandCategory; label: string; best: number[] } {
  let bestScore = -1, best: number[] = [];
  const n = cards.length;
  if (n <= 5) { bestScore = evalScore(cards); best = cards.slice(); }
  else {
    const idx = [0, 1, 2, 3, 4];
    const combos = (start: number, k: number, acc: number[]) => {
      if (k === 0) { const h = acc.map((i) => cards[i]); const s = evalScore(h); if (s > bestScore) { bestScore = s; best = h; } return; }
      for (let i = start; i <= n - k; i++) { acc.push(i); combos(i + 1, k - 1, acc); acc.pop(); }
    };
    void idx;
    combos(0, 5, []);
  }
  const category = CATEGORY[categoryOf(bestScore)];
  best.sort((a, b) => rankOf(b) - rankOf(a));
  return { score: bestScore, category, label: describe(bestScore), best };
}

const RN = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'];
const RP = ['Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces'];
/** Human label, e.g. "Full house, Kings full of Twos". */
export function describe(score: number): string {
  const cat = categoryOf(score);
  const k: number[] = [];
  let s = score;
  for (let i = 0; i < 5; i++) { k.unshift(s % B); s = Math.floor(s / B); }
  switch (cat) {
    case 8: return k[0] === 12 ? 'Royal flush' : `Straight flush, ${RN[k[0]]} high`;
    case 7: return `Four of a kind, ${RP[k[0]]}`;
    case 6: return `Full house, ${RP[k[0]]} full of ${RP[k[1]]}`;
    case 5: return `Flush, ${RN[k[0]]} high`;
    case 4: return `Straight, ${RN[k[0]]} high`;
    case 3: return `Three of a kind, ${RP[k[0]]}`;
    case 2: return `Two pair, ${RP[k[0]]} and ${RP[k[1]]}`;
    case 1: return `Pair of ${RP[k[0]]}`;
    default: return `High card ${RN[k[0]]}`;
  }
}

/** Preflop strength 0..1 of two hole cards (fast heuristic in the spirit of the classic point systems). */
export function preflopStrength(a: number, b: number): number {
  const ra = rankOf(a), rb = rankOf(b), hi = Math.max(ra, rb), lo = Math.min(ra, rb);
  const suited = suitOf(a) === suitOf(b);
  const val = (r: number) => (r === 12 ? 10 : r === 11 ? 8 : r === 10 ? 7 : r === 9 ? 6 : (r + 2) / 2);
  let pts = val(hi);
  if (hi === lo) pts = Math.max(5, pts * 2);
  if (suited) pts += 2;
  const gap = hi - lo - 1;
  if (hi !== lo) pts -= gap <= 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
  if (hi !== lo && gap <= 1 && hi < 10) pts += 1;
  return Math.max(0, Math.min(1, (pts + 1) / 21));
}

/** Monte Carlo equity of hole cards vs `opponents` random hands given the board. */
export function equity(hole: readonly number[], board: readonly number[], opponents: number, samples: number, rng: Rng): number {
  const used = new Set([...hole, ...board]);
  const rest = FULL_DECK.filter((c) => !used.has(c));
  const need = 5 - board.length;
  let win = 0;
  const mine: number[] = [...hole, ...board];
  const opp: number[] = new Array(7);
  for (let s = 0; s < samples; s++) {
    // partial shuffle of what we need
    const take = need + opponents * 2;
    for (let i = 0; i < take; i++) { const j = i + Math.floor(rng() * (rest.length - i)); const t = rest[i]; rest[i] = rest[j]; rest[j] = t; }
    const bd = board.concat(rest.slice(0, need));
    mine.length = 2 + board.length;
    for (let i = 0; i < need; i++) mine.push(rest[i]);
    const me = evalScore(mine);
    let best = 0, ties = 0, lost = false;
    for (let o = 0; o < opponents; o++) {
      opp.length = 0; opp.push(rest[need + o * 2], rest[need + o * 2 + 1], ...bd);
      const v = evalScore(opp);
      if (v > me) { lost = true; break; }
      if (v === me) ties++;
      best = Math.max(best, v);
    }
    if (!lost) win += ties ? 1 / (ties + 1) : 1;
  }
  return win / Math.max(1, samples);
}
