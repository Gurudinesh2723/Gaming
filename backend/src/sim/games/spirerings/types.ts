/**
 * SPIRE OF RINGS (`spirerings`): a rotating spire climbing championship. Agents climb a tiered spire of rotating stone
 * rings (12 tiles per ring) from the base ring to the summit chamber. Turn based dice; every turn the acting agent picks a
 * direction, optionally rotates one ring of its board and optionally plays a card. Cups run several stages (heats, semis,
 * final) INSIDE ONE MATCH; all boards of a stage race concurrently (one acting agent per unfinished board per window).
 *
 * ---------------------------------------------------------------- GEOMETRY (renderer contract)
 * - A stage has R rings (ring 0 = base, ring R-1 = top). Every ring has 12 tiles (30 degree slots).
 * - Ring r of board b has a rotation offset off[b][r] in 0..11. Tile k of ring r sits at ABSOLUTE slot (k + off) mod 12.
 *   Positive rotation steps increase the offset (the ring turns clockwise, seen from above). "cw" movement = k + 1.
 * - Agents stand on (ring, tile k) and ride their ring when it rotates (their k stays, their absolute slot changes).
 * - The tile layout of a stage (types per ring and k) is the same on every board of that stage: event `stage.layout`
 *   (rows of SpireTile codes) and `liveExtra().spire.stages[i].layout` / replay `spire.stages[i].layout` (SpireStageInfo).
 *
 * ---------------------------------------------------------------- FRAME LAYOUT
 * frame = [ ...participants × SR_FRAME_STRIDE, ...SR_GLOBAL_FIELDS header ]   (length n * 6 + 95, always the same)
 * Per participant (SpireField):
 *   0 Board  board index inside the CURRENT stage, -1 when the agent is not racing in this stage (eliminated earlier)
 *   1 Ring   ring the agent stands on (0 = base); top ring + 1 (= R) after entering the summit chamber
 *   2 Tile   tile index k on that ring (0..11); the summit door tile after entering the chamber
 *   3 Flags  bitmask SpireFlag: 1 summited, 2 skips next turn, 4 acting now, 8 eliminated from the championship,
 *            16 echo available (may move roll + 1), 32 qualified for the next stage (set in stage results)
 *   4 Place  0 while racing without a place; the summit order on its board while racing; the board rank (1..n) once its
 *            board race has ended; the FINAL overall place (1..N) for eliminated agents and for everyone once the match ended
 *   5 Hand   cards in hand: c1 + 4 * c2 with card codes 1 rope, 2 shield, 3 key (0 = empty)
 * Global header (SpireGlobal), offsets from the header start (index n * 6):
 *   0 Stage     stage index (0 based) in this mode       1 Kind   0 jungle heats, 1 frozen semis, 2 volcanic final
 *   2 Phase     SpirePhase                                3 Boards boards racing in this stage (1..6)
 *   4 Rings     rings per board in this stage (4..6)
 *   5..10       acting slot per board (-1 = none)         11..16 die value per board (0 = not rolled)
 *   17..22      round per board (1 based; 0 = unused)
 *   23..58      ring offsets: board b ring r at 23 + b * 6 + r; value = offset (0..11) + 16 when the ring is locked by
 *               a Key (-1 = unused board or ring)
 *   59..94      spent tiles: board b ring r at 59 + b * 6 + r; 12 bit mask, bit k set = tile k is spent (a taken relic
 *               that has not recharged yet, or a crumbled lava tile that is now a hole)
 * Replay hz: SR_REPLAY_HZ (4) for up to 6 agents, SR_REPLAY_HZ_BIG (2) for the cups (12 and 36 agents); see replay.hz.
 * The renderer animates hops, rotations, climbs and drops from EVENTS by presentation time (like Core Run); frames give
 * the settled state for seek and late viewers.
 *
 * ---------------------------------------------------------------- TIMELINE
 * Each step: (skips and round ends) → `roll` for every acting agent at once (`roll.sec`: 1 s, duel 3.2 s, race 1.8 s)
 * → decision `window` (one window, several acting slots, at most one per board) → every board resolves its turn
 * concurrently; events carry their own board time and the step span is the longest board. Stage intro 4 s, stage
 * results 5 s, end 5 s. Event times are game seconds; events are sorted by t.
 * Beat lengths after each event on its board (SR_T in spire.ts): move 0.25 s per hop (an ice slide hop 0.3 s), shove
 * 0.35, trap / pit / fall 0.6, drop 0.9, snake 0.15 per tile, relic 0.6, crumble 0.6, shield 0.5, rotate 0.6, climb and
 * rope 0.9, key 0.5, summit 1.6, skip 0.6, autorotate 0.6, wind 1.0 (round end effects come after the turn that closed
 * the round, on that board's timeline).
 */
export const SPIRE_RULES_VERSION = '1.0.0';
export const SR_REPLAY_HZ = 4;
export const SR_REPLAY_HZ_BIG = 2;
export const SR_TILES = 12;
export const SR_MAX_BOARDS = 6;
export const SR_MAX_RINGS = 6;
/** Max cards in hand. */
export const SR_HAND = 2;
/** Rounds a taken relic stays empty. */
export const SR_RELIC_RECHARGE = 3;
/** Tiles a snake coil slides you back. */
export const SR_SNAKE = 4;
/** Own turns in a row without a climb before the Echo of the Spire (+1 option) wakes. */
export const SR_ECHO_AFTER = 3;
/** Chance of a wind gust at the end of a round in the volcanic final. */
export const SR_WIND_CHANCE = 0.3;

export type SpireKind = 'jungle' | 'frozen' | 'volcanic';
export const SPIRE_KINDS: SpireKind[] = ['jungle', 'frozen', 'volcanic'];
export const SPIRE_VENUES: Record<SpireKind, string> = { jungle: 'jungle-spire', frozen: 'frozen-spire', volcanic: 'volcanic-temple' };
export const SPIRE_NAMES: Record<SpireKind, string> = { jungle: 'Jungle Stone Spire', frozen: 'Frozen Crystal Spire', volcanic: 'Volcanic Sky Temple' };

/** Tile type codes (stage layout rows). */
export enum SpireTile { Plain = 0, Ladder = 1, Gate = 2, Skull = 3, Snake = 4, Pit = 5, Relic = 6, Ice = 7, Lava = 8, Door = 9 }
export const SPIRE_TILE_NAMES = ['plain', 'ladder', 'gate', 'skull', 'snake', 'pit', 'relic', 'ice', 'lava', 'door'] as const;
export type SpireTileName = (typeof SPIRE_TILE_NAMES)[number];

export type SpireCard = 'rope' | 'shield' | 'key';
export const SPIRE_CARD_CODE: Record<SpireCard, number> = { rope: 1, shield: 2, key: 3 };

/** Numbers per participant per frame. */
export const SR_FRAME_STRIDE = 6;
export enum SpireField { Board = 0, Ring = 1, Tile = 2, Flags = 3, Place = 4, Hand = 5 }
export enum SpireFlag { Summited = 1, Skip = 2, Acting = 4, Eliminated = 8, Echo = 16, Qualified = 32 }
export const SR_GLOBAL_FIELDS = 95;
export enum SpireGlobal { Stage = 0, Kind = 1, Phase = 2, Boards = 3, Rings = 4, Actor = 5, Die = 11, Round = 17, Offsets = 23, Spent = 59 }
/** Frame phase. Round end effects (autorotate, wind, relic_ready) happen inside Move or Skip spans of their board;
 *  RoundEnd (3) is reserved and never written. Skip = turn start beats (skipped turns). */
export enum SpirePhase { Intro = 0, Roll = 1, Move = 2, RoundEnd = 3, Results = 4, Ended = 5, Skip = 6 }
export const spireFrameLength = (n: number) => n * SR_FRAME_STRIDE + SR_GLOBAL_FIELDS;

export type SpirePresetId = 'climber' | 'saboteur' | 'collector' | 'steady';
export interface SpireStrategy { preset: SpirePresetId }

export type SpireCrest = 'sun' | 'serpent' | 'falcon' | 'lotus';
export interface SpireLoadout {
  /** carved crest on the agent's banner and pedestal */
  crest: SpireCrest;
  colorPrimary: string; // #RRGGBB
  colorSecondary: string; // #RRGGBB
}

export type SpireDir = 'cw' | 'ccw';
export interface SpireAction {
  dir: SpireDir;
  rotate: { ring: number; steps: number } | null;
  card: 'rope' | 'key' | null;
  key_ring?: number;
  boost?: boolean;
}

/** Stage description (event `stage`, liveExtra, replay `spire.stages`). */
export interface SpireStageInfo {
  index: number; of: number; kind: SpireKind; name: string; title: string; venue: string;
  rings: number; round_cap: number; qualifiers: number;
  /** layout[r][k] = SpireTile code; the same on every board of the stage */
  layout: number[][];
  /** gates[r] = gate tiles on ring r (landing tiles of the ladders from ring r - 1); door = summit door tile on the top ring */
  gates: number[][]; door: number;
  /** boards[b] = participant slots racing on board b; starts[b][i] = base tile of boards[b][i]; order[b] = turn order */
  boards: number[][]; starts: number[][]; order: number[][];
}

export type SpireEvent =
  | ({ t: number; type: 'stage' } & SpireStageInfo)
  | { t: number; type: 'round'; board: number; round: number }
  | { t: number; type: 'turn'; board: number; player: number; round: number }
  | { t: number; type: 'skip'; board: number; player: number }
  | { t: number; type: 'unlock'; board: number; player: number; ring: number }
  | { t: number; type: 'roll'; board: number; player: number; die: number; echo: boolean; sec: number }
  | { t: number; type: 'window'; index: number; players: number[] }
  /** path = tile indices k on `ring` hopped in order (ice slide included as the last entry when slide) */
  | { t: number; type: 'move'; board: number; player: number; ring: number; from: number; to: number; path: number[]; dir: 1 | -1; steps: number; boost: boolean; slide: boolean; fallback: boolean }
  | { t: number; type: 'shove'; board: number; player: number; ring: number; victims: number[]; to: number[] }
  | { t: number; type: 'trap'; board: number; player: number; ring: number; tile: number; effect: 'drop' | 'skip' }
  | { t: number; type: 'snake'; board: number; player: number; ring: number; from: number; to: number; path: number[] }
  | { t: number; type: 'pit'; board: number; player: number; ring: number; tile: number }
  | { t: number; type: 'relic'; board: number; player: number; ring: number; tile: number; card: SpireCard | null }
  | { t: number; type: 'relic_ready'; board: number; ring: number; tile: number }
  | { t: number; type: 'crumble'; board: number; player: number; ring: number; tile: number }
  | { t: number; type: 'fall'; board: number; player: number; ring: number; tile: number; effect: 'drop' | 'skip' }
  | { t: number; type: 'drop'; board: number; player: number; from_ring: number; to_ring: number; from_tile: number; to_tile: number; abs: number; cause: 'skull' | 'hole' }
  | { t: number; type: 'shield'; board: number; player: number; blocked: 'skull' | 'snake' | 'pit' | 'hole' }
  | { t: number; type: 'rotate'; board: number; player: number; ring: number; steps: number }
  | { t: number; type: 'autorotate'; board: number; steps: number[] }
  | { t: number; type: 'wind'; board: number; steps: number[] }
  | { t: number; type: 'climb'; board: number; player: number; from_ring: number; to_ring: number; from_tile: number; to_tile: number; abs: number }
  | { t: number; type: 'rope'; board: number; player: number; from_ring: number; to_ring: number; from_tile: number; to_tile: number; abs: number }
  | { t: number; type: 'key'; board: number; player: number; ring: number }
  | { t: number; type: 'summit'; board: number; player: number; order: number }
  | { t: number; type: 'board_end'; board: number; reason: 'summit' | 'cap'; ranking: number[] }
  | { t: number; type: 'qualify'; stage: number; board: number; player: number; board_place: number }
  | { t: number; type: 'eliminated'; stage: number; board: number; player: number; board_place: number; place: number }
  | { t: number; type: 'win'; player: number; team: number; reason: string }
  | { t: number; type: 'end'; reason: string; winner: number; placements: number[] };
