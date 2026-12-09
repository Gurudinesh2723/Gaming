/**
 * PROXPLAY POKER: public types and replay frame layout (Texas Hold'em, no limit, match internal chips).
 * Card ids: rank + suit, ranks "23456789TJQKA", suits "shdc" (spades, hearts, diamonds, clubs), e.g. "As", "Td", "7h".
 * Every card also has a numeric index 0..51 (index = suit * 13 + rank) used in frames.
 *
 * HIDDEN INFORMATION: hole cards are never written to frames or events before the hand's showdown reveal
 * (the `showdown` event), and observe(slot) only returns the caller's own hole cards. Stored replays (after the match
 * ended) carry `holes` for a director view.
 */
export const POKER_RULES_VERSION = '1.0.0';
export const POKER_REPLAY_HZ = 30;
export const POKER_START_CHIPS = 1000;

export const RANKS = '23456789TJQKA';
export const SUITS = 'shdc';

export interface PokerModeSpec {
  /** hands per blind level */
  levelEvery: number;
  /** hand cap: then the biggest stack wins */
  maxHands: number;
}
export const POKER_MODES: Record<string, PokerModeSpec> = {
  '1v1': { levelEvery: 3, maxHands: 30 },
  ffa6: { levelEvery: 2, maxHands: 24 },
};
/** Blind levels [small, big]. */
export const BLIND_LEVELS: [number, number][] = [
  [10, 20], [15, 30], [25, 50], [40, 80], [60, 120], [100, 200], [150, 300], [250, 500], [400, 800], [600, 1200], [1000, 2000], [1500, 3000],
];

export type PokerActionType = 'fold' | 'check' | 'call' | 'raise' | 'all_in';
export interface PokerAction { action: PokerActionType; /** raise: the total bet you raise TO on this street */ amount?: number }

/** Numbers per player per frame. */
export const POKER_FRAME_STRIDE = 8;
export enum PokerField {
  Chips = 0,       // stack behind (not counting the current street bet)
  Bet = 1,         // chips put in on the current street
  Status = 2,      // PokerStatus
  Acting = 3,      // 0/1: this player is deciding now
  Card1 = 4,       // hole card index, -1 while hidden (revealed only at showdown)
  Card2 = 5,
  LastAction = 6,  // PokerLast
  Place = 7,       // 0 while in the match, else finishing place
}
export enum PokerStatus { Out = 0, Active = 1, Folded = 2, AllIn = 3 }
export enum PokerLast { None = 0, Fold = 1, Check = 2, Call = 3, Raise = 4, AllIn = 5, Blind = 6, Win = 7 }
/** Global header appended AFTER all players: frame.length = n*POKER_FRAME_STRIDE + POKER_GLOBAL_FIELDS. */
export const POKER_GLOBAL_FIELDS = 13;
export enum PokerGlobal {
  Hand = 0,      // hand number (1 based)
  Street = 1,    // 0 preflop, 1 flop, 2 turn, 3 river, 4 showdown
  Pot = 2,       // all chips in the middle (collected pots + current street bets)
  Board0 = 3,    // board card indices (-1 not dealt), Board0..Board4 = 3..7
  Button = 8,    // dealer button slot
  SmallBlind = 9,
  BigBlind = 10,
  Phase = 11,    // PokerPhase
  CurrentBet = 12,
}
export enum PokerPhase { Deal = 0, Betting = 1, Showdown = 2, Award = 3, Between = 4, Ended = 5 }

export type PokerPresetId = 'balanced' | 'tight_aggressive' | 'loose_aggressive' | 'calling_station' | 'rock';
export interface PokerStrategy { preset: PokerPresetId }

export type PokerSeatStyle = 'onyx' | 'neon' | 'gold' | 'chrome';
export interface PokerLoadout { seatStyle: PokerSeatStyle; accent: string }

export type PokerEvent =
  | { t: number; type: 'hand_start'; hand: number; button: number; sb: number; bb: number; stacks: number[]; players: number[] }
  | { t: number; type: 'level'; level: number; sb: number; bb: number }
  | { t: number; type: 'blind'; player: number; amount: number; kind: 'small' | 'big' }
  | { t: number; type: 'deal'; hand: number; players: number[] }
  | { t: number; type: 'turn'; player: number; toCall: number }
  | { t: number; type: 'action'; player: number; action: PokerActionType; amount: number; to: number; pot: number; allIn: boolean }
  | { t: number; type: 'street'; street: 'flop' | 'turn' | 'river'; cards: string[]; indices: number[]; pot: number }
  | { t: number; type: 'showdown'; hands: { player: number; cards: string[]; indices: number[]; rank: string; best: string[] }[] }
  | { t: number; type: 'pot'; index: number; amount: number; winners: number[]; share: number; hand: string | null }
  | { t: number; type: 'return'; player: number; amount: number }
  | { t: number; type: 'bust'; player: number; place: number }
  | { t: number; type: 'window'; index: number; player: number }
  | { t: number; type: 'end'; winner: number | null; reason: string };
