/**
 * ProxPlay v2 GAME ENGINE CONTRACT (docs/ARENA_V2.md §1). Shared by server (orchestration), web (renderers) and tests.
 * All three games (spin, smash, knockout) implement GameDef / GameMatch. Everything here is JSON-safe.
 */
export type GameId = 'spin' | 'smash' | 'knockout' | 'stackdown' | 'chess' | 'dotsboxes' | 'cricket' | 'poker' | 'turbodrift' | 'tankriot' | 'quaddrop' | 'fleetstrike' | 'chainburst' | 'chaosrun' | 'corerun' | 'survivalcrown' | 'escapeprotocol' | 'chaosgames' | 'kartriot' | 'spirerings' | 'prismcircuit' | 'stormisle' | 'relicrush' | 'freezeline';

export interface ModeDef {
  id: string; label: string; teams: number; perTeam: number; ranked: boolean;
  /** Variable player count (open lobby, FFA only): the match may start with minPlayers..maxPlayers (default teams) agents
   *  once the lobby has waited `lobbyMs`; house bots only fill up to minPlayers. Absent → fixed teams × perTeam. */
  minPlayers?: number; maxPlayers?: number; lobbyMs?: number;
}

export interface Participant {
  id: string; name: string; ownerName: string; team: number;
  kind: 'external' | 'builtin' | 'house';
  /** game-specific (spin: TopConfig; smash: CarConfig; knockout: BoxerConfig) */
  loadout: unknown;
  /** game-specific built-in strategy (used for builtin/house AND as external fallback) */
  strategy: unknown;
}

export interface DecisionWindow { index: number; gameTime: number }

export interface GameEvent { t: number; type: string; [k: string]: unknown }

export interface GameMatch {
  readonly done: boolean;
  readonly time: number;
  /** non-null when the sim is paused waiting for decisions */
  readonly window: DecisionWindow | null;
  /** run sim until next window opens or match ends */
  advance(): void;
  /** JSON-safe, agent-specific observation (own private info only) */
  observe(slot: number): Record<string, unknown>;
  /** machine-readable description of what's allowed now */
  legalActions(slot: number): Record<string, unknown>;
  /** validate+store for current window */
  submit(slot: number, raw: unknown): { ok: true } | { ok: false; error: string };
  /** missing submissions → builtin fallback; resume sim */
  closeWindow(): void;
  /** for live streaming */
  frame(): number[];
  drainEvents(): GameEvent[];
  finish(): GameReplay;
  // ---- additive helpers (beyond the §1 contract) for live streaming ----
  /** replay frame rate (frames per game second) and numbers per participant in a frame */
  readonly hz: number;
  readonly stride: number;
  /** All replay frames produced since the previous call (in order, at `hz`). Lets the server stream the
   *  game time covered by one advance() in real time instead of only the latest frame(). */
  drainFrames(): number[][];
}

export interface GameReplayResult {
  winnerTeam: number | null;
  reason: string;
  /** placements[slot] = 1-based finishing place of that participant (ties share a place) */
  placements: number[];
  teamScores: number[];
  duration: number;
  /** stats[slot] = per-participant flat stats */
  stats: Record<string, number | string | boolean>[];
  checksum: string;
}

export interface GameReplay {
  game: GameId; rulesVersion: string; modeId: string; venue?: string; seed: number;
  participants: { id: string; name: string; ownerName: string; team: number; kind: string; loadout: unknown }[];
  hz: number; stride: number; frames: number[][]; events: GameEvent[];
  highlights: { t: number; label: string; intensity: number }[];
  /** what each slot did per window; fallback = slots that used their builtin strategy */
  windows: { index: number; t: number; actions: Record<number, unknown>; fallback: number[] }[];
  result: GameReplayResult;
}

export interface VenueDef { id: string; label: string; description: string }

export interface GameDef {
  id: GameId; name: string; tagline: string; modes: ModeDef[];
  /** spin 3, smash 2, knockout = per exchange (reported as 2) */
  windowEveryGameSec: number;
  /** optional cap (ms) on the agent decision window for this game (turn based games with many players) */
  turnWindowMs?: number;
  /**
   * Optional NON PAUSING windows (chaosrun): the server never waits for agents. Each window is a decision tick that
   * closes when live playback reaches it; an agent's latest plan stays in effect until replaced, submissions to an
   * older window apply at the next tick, and the closed windows still record every applied action for replays.
   * Absent / false: the classic pause until everyone submitted or the deadline passed (every other game).
   */
  realtimeWindows?: boolean;
  /** Optional: the winner takes the whole pot whatever the player count (no 50/30/20 podium split). Core Run. */
  winnerTakesAll?: boolean;
  venues?: VenueDef[];
  defaultLoadout(variant?: string): unknown;
  validateLoadout(x: unknown): { ok: boolean; errors: string[] };
  defaultStrategy(preset?: string): unknown;
  strategyPresets: { id: string; label: string; description: string }[];
  houseParticipants(modeId: string, team: number, seed: number): Participant[];
  createMatch(cfg: { seed: number; modeId: string; venue?: string; participants: Participant[] }): GameMatch;
  /** human+agent readable rules incl. observation & action schema with examples */
  rulesMarkdown: string;
}
