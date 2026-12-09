/**
 * PRISM CIRCUIT (`prismcircuit`): a neon colour collecting dice race championship. Agents race on a circuit of 6
 * parallel lanes, stop on coloured tiles to fill a colour tray (one slot per colour; two per colour in the final) and,
 * once the tray is full, race home over the finish line. Turn based: every turn the arena rolls a move die (1..6) and a
 * colour die (one of six colours); the agent picks move, switch (one lane in or out) or boost (double move, only when
 * the colour die shows its home colour). Cups run heats, semis and the final INSIDE ONE MATCH; all boards of a stage
 * race concurrently (one acting agent per unfinished board per window).
 *
 * ---------------------------------------------------------------- GEOMETRY (renderer contract)
 * - A stage track has 6 lanes (lane 0 inner .. lane 5 outer) of `lap` tiles each. Tile index i is the same position along
 *   the lap in every lane (lanes are side by side), so a lane switch is a sideways step at the same index. Index 0 is the
 *   start / finish line (tile code Line) in every lane. Agents move toward higher indices (i + 1), wrapping lap - 1 to 0.
 * - Kinds: 0 oval (Classic Neon Oval, heats), 1 eight (Figure Eight, semis), 2 triple (Triple Ring, final).
 * - Figure eight: the circuit passes the centre crossing twice per lap. Crossover tiles are the indices in `cross`
 *   (all lanes); `partner[i]` is the index of the other pass that occupies the same physical centre spot (-1 = not a
 *   crossover). Landing on a crossover index bumps every rival on index i or partner[i] in ANY lane.
 * - Triple ring: 3 levels of 2 lanes (level = lane >> 1: lanes 0,1 ground level 0; lanes 2,3 level 1; lanes 4,5 top level 2).
 *   Switches only happen inside a level; ramp tiles (codes RampUp / RampDown) move you to lane + 2 / lane - 2 (same
 *   index, one level up / down). In the other kinds every lane is level 0.
 * - Tile codes (PcTile): 0..5 colours (ruby, amber, lime, cyan, azure, violet), 6 plain, 7 prism (white, wild),
 *   8 speed pad, 9 ramp up, 10 ramp down, 11 line (index 0). Every lane carries the same multiset of tiles (fair).
 * - The track of a stage: event `stage.track` (track[lane][index] tile codes), `liveExtra().prism.stages[i].track` and
 *   replay `prism.stages[i].track`. The final recolours its colour tiles every 3 rounds: event `recolour.track` holds the
 *   board's full new track; `liveExtra().prism.tracks[b]` is the current track of every board of the current stage.
 *
 * ---------------------------------------------------------------- FRAME LAYOUT
 * frame = [ ...participants × PC_FRAME_STRIDE, ...PC_GLOBAL_FIELDS header ]   (length n * 7 + 35, always the same)
 * Per participant (PcField):
 *   0 Board  board index inside the CURRENT stage, -1 when the agent is not racing in this stage (eliminated earlier)
 *   1 Lane   lane 0..5 (the finish lane after finishing)
 *   2 Index  tile index along the lap 0..lap-1 (0 after finishing: it stands on the line)
 *   3 Level  level 0..2 (triple ring: lane >> 1; else 0)
 *   4 Flags  bitmask PcFlag: 1 finished, 2 acting now, 4 eliminated from the championship, 8 finish unlocked (tray full),
 *            16 qualified for the next stage (set in stage results), 32 overcharge used, 64 * streak (bits 6 and 7:
 *            consecutive collecting turns 0..2, the Overcharge meter)
 *   5 Place  0 while racing without a place; the finish order on its board while racing; the board rank (1..n) once its
 *            board race has ended; the FINAL overall place (1..N) for eliminated agents and for everyone once the match ended
 *   6 Tray   collected colours in base 3: count of colour c = floor(Tray / 3^c) % 3 (0..1 in heats and semis, 0..2 in the final)
 * Global header (PcGlobal), offsets from the header start (index n * 7):
 *   0 Stage   stage index (0 based) in this mode      1 Kind   0 oval, 1 eight, 2 triple
 *   2 Phase   PcPhase                                  3 Boards boards racing in this stage (1..6)
 *   4 Lap     tiles per lap in this stage
 *   5..10     acting slot per board (-1 = none)
 *   11..16    move die per board (0 = not rolled)
 *   17..22    colour die per board (0..5, -1 = not rolled)
 *   23..28    round per board (1 based; 0 = unused board)
 *   29..34    recolour epoch per board (0 = original colours; +1 at every recolour of the final)
 * Replay hz: PC_REPLAY_HZ (4) for up to 6 agents, PC_REPLAY_HZ_BIG (2) for the cups (12 and 36 agents); see replay.hz.
 * The renderer animates hops, switches, pads, ramps and bumps from EVENTS by presentation time; frames give the settled
 * state for seek and late viewers.
 *
 * ---------------------------------------------------------------- TIMELINE
 * Each step: `turn` per board → `roll` for every acting agent at once (`roll.sec`: 1 s, duel 3.4 s, race 2.0 s) →
 * decision `window` (one window, several acting slots, at most one per board) → every board resolves its turn
 * concurrently; events carry their own board time and the step span is the longest board. Stage intro 4 s, stage
 * results 5 s, end 5 s. Event times are game seconds; events are sorted by t.
 * Beat lengths after each event on its board (PC_T in track.ts): switch 0.35, boost 0.3, move 0.18 per hop, pad 0.12 per
 * extra hop, ramp 0.6, bump 0.5, collect 0.5, prism 0.5, unlock 0.4, overcharge 0.6, finish 1.6, recolour 1.0 (after the
 * turn that closed round 3, 6, 9...), board_end 0 (state only).
 * Within one turn the order is: switch | boost → move → finish (ends the turn) | pad → ramp → bump → collect | prism →
 * unlock → overcharge.
 */
export const PRISM_RULES_VERSION = '1.0.0';
export const PC_REPLAY_HZ = 4;
export const PC_REPLAY_HZ_BIG = 2;
export const PC_LANES = 6;
export const PC_MAX_BOARDS = 6;
/** Tiles a bumped agent goes back. */
export const PC_BUMP = 3;
/** Extra tiles a speed pad gives. */
export const PC_PAD = 3;
/** Collecting turns in a row that earn the Overcharge extra roll (once per race). */
export const PC_OVERCHARGE = 3;
/** The final recolours every this many rounds. */
export const PC_RECOLOUR_EVERY = 3;

export type PrismKind = 'oval' | 'eight' | 'triple';
export const PRISM_KINDS: PrismKind[] = ['oval', 'eight', 'triple'];
export const PRISM_VENUES: Record<PrismKind, string> = { oval: 'neon-oval', eight: 'neon-interchange', triple: 'holo-megadome' };
export const PRISM_NAMES: Record<PrismKind, string> = { oval: 'Classic Neon Oval', eight: 'Figure Eight Interchange', triple: 'Triple Ring Megadome' };

export type PrismColour = 'ruby' | 'amber' | 'lime' | 'cyan' | 'azure' | 'violet';
export const PC_COLOURS: PrismColour[] = ['ruby', 'amber', 'lime', 'cyan', 'azure', 'violet'];
/** Neon hex per colour (index = colour code), plus the prism white. */
export const PC_COLOUR_HEX = ['#FF2D55', '#FFB020', '#9DFF3A', '#21E6FF', '#3D7BFF', '#B44DFF'];
export const PC_PRISM_HEX = '#F4F8FF';

/** Tile codes (track rows). */
export enum PcTile { Ruby = 0, Amber = 1, Lime = 2, Cyan = 3, Azure = 4, Violet = 5, Plain = 6, Prism = 7, Pad = 8, RampUp = 9, RampDown = 10, Line = 11 }
export const PC_TILE_NAMES = ['ruby', 'amber', 'lime', 'cyan', 'azure', 'violet', 'plain', 'prism', 'pad', 'ramp_up', 'ramp_down', 'line'] as const;
export type PcTileName = (typeof PC_TILE_NAMES)[number];
export const isColourTile = (t: number) => t >= 0 && t <= 5;

/** Numbers per participant per frame. */
export const PC_FRAME_STRIDE = 7;
export enum PcField { Board = 0, Lane = 1, Index = 2, Level = 3, Flags = 4, Place = 5, Tray = 6 }
export enum PcFlag { Finished = 1, Acting = 2, Eliminated = 4, Unlocked = 8, Qualified = 16, OverchargeUsed = 32, Streak = 64 }
export const PC_GLOBAL_FIELDS = 35;
export enum PcGlobal { Stage = 0, Kind = 1, Phase = 2, Boards = 3, Lap = 4, Actor = 5, Move = 11, Colour = 17, Round = 23, Epoch = 29 }
/** Frame phase. */
export enum PcPhase { Intro = 0, Roll = 1, Move = 2, Results = 3, Ended = 4 }
export const prismFrameLength = (n: number) => n * PC_FRAME_STRIDE + PC_GLOBAL_FIELDS;
/** Tray count of colour c from the frame Tray field. */
export const trayCount = (tray: number, c: number) => Math.floor(tray / 3 ** c) % 3;

export type PrismPresetId = 'collector' | 'racer' | 'bumper' | 'steady';
export interface PrismStrategy { preset: PrismPresetId }

export type PrismChassis = 'glider' | 'blade' | 'orb' | 'spark';
export interface PrismLoadout {
  /** the racer body shape */
  chassis: PrismChassis;
  colorPrimary: string; // #RRGGBB
  colorSecondary: string; // #RRGGBB
}

export type PrismChoice = 'move' | 'switch' | 'boost';
export type PrismSide = 'in' | 'out';
export interface PrismAction { choice: PrismChoice; side?: PrismSide }

/** Stage description (event `stage`, liveExtra, replay `prism.stages`). */
export interface PrismStageInfo {
  index: number; of: number; kind: PrismKind; name: string; title: string; venue: string;
  lanes: number; levels: number; lap: number; round_cap: number; qualifiers: number;
  /** slots needed per colour (1, the final 2) */
  need: number;
  /** track[lane][index] = PcTile code; the same on every board of the stage at the start */
  track: number[][];
  /** crossover indices (figure eight; [] otherwise) and partner[index] (-1 = none) */
  cross: number[]; partner: number[];
  recolour_every: number;
  /** boards[b] = participant slots racing on board b; lanes[b][i] = start lane of boards[b][i]; home[b][i] = its home
   *  colour code (0..5); order[b] = turn order (slots) */
  boards: number[][]; lanes_of: number[][]; home: number[][]; order: number[][];
}

/** [lane, index] */
export type PcCell = [number, number];

export type PrismEvent =
  | ({ t: number; type: 'stage' } & PrismStageInfo)
  | { t: number; type: 'round'; board: number; round: number }
  | { t: number; type: 'turn'; board: number; player: number; round: number; extra: boolean }
  /** move die 1..6, colour die 0..5; home = the colour die shows the agent's home colour (boost allowed) */
  | { t: number; type: 'roll'; board: number; player: number; move: number; colour: number; home: boolean; sec: number }
  | { t: number; type: 'window'; index: number; players: number[] }
  /** sideways lane step at the same index (choice switch) */
  | { t: number; type: 'switch'; board: number; player: number; from_lane: number; to_lane: number; index: number }
  /** boost streak start (choice boost): steps = 2 × move die */
  | { t: number; type: 'boost'; board: number; player: number; lane: number; index: number; steps: number }
  /** forward hops; path = cells hopped in order (the last one is where the move ends); a finishing move stops on index 0 */
  | { t: number; type: 'move'; board: number; player: number; choice: PrismChoice; lane: number; from: number; to: number; path: PcCell[]; steps: number; fallback: boolean }
  | { t: number; type: 'pad'; board: number; player: number; lane: number; from: number; to: number; path: PcCell[] }
  | { t: number; type: 'ramp'; board: number; player: number; index: number; from_lane: number; to_lane: number; from_level: number; to_level: number }
  /** victims go back PC_BUMP tiles in their own lanes; cross = a figure eight centre collision */
  | { t: number; type: 'bump'; board: number; player: number; victims: number[]; from: PcCell[]; to: PcCell[]; cross: boolean }
  | { t: number; type: 'collect'; board: number; player: number; colour: number; count: number; tray: number; lane: number; index: number }
  /** prism shard: fills the colour die's slot (filled false = that slot was full already) */
  | { t: number; type: 'prism'; board: number; player: number; colour: number; filled: boolean; tray: number; lane: number; index: number }
  | { t: number; type: 'unlock'; board: number; player: number }
  | { t: number; type: 'overcharge'; board: number; player: number }
  | { t: number; type: 'recolour'; board: number; epoch: number; round: number; shift: number; track: number[][] }
  | { t: number; type: 'finish'; board: number; player: number; order: number; lane: number }
  | { t: number; type: 'board_end'; board: number; reason: 'finish' | 'cap'; ranking: number[] }
  | { t: number; type: 'qualify'; stage: number; board: number; player: number; board_place: number }
  | { t: number; type: 'eliminated'; stage: number; board: number; player: number; board_place: number; place: number }
  | { t: number; type: 'win'; player: number; team: number; reason: string }
  | { t: number; type: 'end'; reason: string; winner: number; placements: number[] };
