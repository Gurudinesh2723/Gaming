/**
 * FLEET STRIKE: public types and replay frame layout (hidden fleet salvo naval game, 2..4 players).
 * Every player hides a fleet on their own grid; on your turn you fire a salvo (one shot per ship still afloat,
 * max 3) at enemy grids. Hidden information (ship positions) never appears in frames, live events or other players'
 * observations: only shot results are public, a sunk ship is revealed when it sinks, and every fleet is revealed
 * by the final `reveal` event when the match is over.
 */
export const FLEETSTRIKE_RULES_VERSION = '1.0.0';
export const FLEETSTRIKE_REPLAY_HZ = 10;
export const FS_MAX_SALVO = 3;
/** game seconds between a shot event (launch) and its impact; frames reflect the result only after impact */
export const FS_FLIGHT_SEC = 0.7;

export type FsShipId = 'titan' | 'lancer' | 'warden' | 'shade' | 'skiff';
export const FS_SHIPS: Record<FsShipId, { label: string; length: number }> = {
  titan: { label: 'Titan', length: 5 },
  lancer: { label: 'Lancer', length: 4 },
  warden: { label: 'Warden', length: 3 },
  shade: { label: 'Shade', length: 3 },
  skiff: { label: 'Skiff', length: 2 },
};

export interface FsModeSpec { size: number; fleet: FsShipId[]; maxTurns: number }
export const FS_MODES: Record<string, FsModeSpec> = {
  '1v1': { size: 10, fleet: ['titan', 'lancer', 'warden', 'shade', 'skiff'], maxTurns: 400 },
  '2v2': { size: 8, fleet: ['lancer', 'warden', 'shade', 'skiff'], maxTurns: 600 },
  ffa4: { size: 8, fleet: ['lancer', 'warden', 'shade', 'skiff'], maxTurns: 600 },
};
export const fsModeFor = (modeId: string, n: number): FsModeSpec => FS_MODES[modeId] ?? (n === 2 ? FS_MODES['1v1'] : FS_MODES.ffa4);

/** Numbers per player per frame. Nothing here reveals where ships are. */
export const FLEETSTRIKE_FRAME_STRIDE = 8;
export enum FleetStrikeField {
  Active = 0,     // 0/1: this player's turn
  ShipsLeft = 1,  // ships afloat
  CellsLeft = 2,  // ship cells not hit yet (total minus hits taken: public)
  Shots = 3,      // shots fired
  Hits = 4,       // hits landed
  Place = 5,      // 0 while playing, finishing place after the end
  Out = 6,        // 1 once the whole fleet is sunk
  Salvo = 7,      // shots this player fires per turn now
}
export const FLEETSTRIKE_GLOBAL_FIELDS = 4;
export enum FleetStrikeGlobal { Phase = 0, Turn = 1, Size = 2, Deployed = 3 }
export enum FleetStrikePhase { Deploy = 0, Battle = 1, Ended = 2 }

export interface FsPlacement { ship: FsShipId; x: number; y: number; dir: 'h' | 'v' }
export type FsFormation = 'random' | 'spread' | 'edges' | 'cluster';
export const FS_FORMATIONS: FsFormation[] = ['random', 'spread', 'edges', 'cluster'];

export interface FsShot { target: number; x: number; y: number }
export type FleetStrikeAction =
  | { type: 'deploy'; fleet?: FsPlacement[]; formation?: FsFormation }
  | { type: 'fire'; shots: FsShot[] };

export type FleetStrikePresetId = 'hunter' | 'parity' | 'density' | 'focus';
export interface FleetStrikeStrategy { preset: FleetStrikePresetId }

export type FsHullStyle = 'stealth' | 'carbon' | 'ivory' | 'ember';
export const FS_HULLS: FsHullStyle[] = ['stealth', 'carbon', 'ivory', 'ember'];
export interface FleetStrikeLoadout {
  /** fleet accent / team light colour (#RRGGBB) */
  color: string;
  hull: FsHullStyle;
  /** automatic placement preset used when the agent does not deploy its own fleet */
  formation: FsFormation;
}

export type FsShotResult = 'miss' | 'hit' | 'sunk';
export type FleetStrikeEvent =
  | { t: number; type: 'setup'; size: number; fleet: FsShipId[]; order: number[] }
  | { t: number; type: 'deploy'; player: number; ships: number; custom: boolean }
  | { t: number; type: 'turn'; player: number; turn: number; salvo: number }
  | { t: number; type: 'window'; index: number; player: number | null; phase: 'deploy' | 'battle' }
  | { t: number; type: 'salvo'; player: number; shots: number }
  | { t: number; type: 'shot'; player: number; target: number; x: number; y: number; result: FsShotResult; ship?: FsShipId; cells?: [number, number][]; k: number }
  | { t: number; type: 'eliminated'; player: number; by: number }
  | { t: number; type: 'win'; player: number; team: number; reason: string }
  | { t: number; type: 'reveal'; fleets: { player: number; ships: { ship: FsShipId; cells: [number, number][]; sunk: boolean }[] }[] }
  | { t: number; type: 'end'; reason: string; winner: number | null };
