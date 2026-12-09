/**
 * Storm Isle frame readers, interpolation, colours and the board model (maps, zone, supplies) read from the replay
 * extras (`replay.stormisle`) or the live init (`liveExtra().stormisle`). No three.js (HUD safe).
 */
import { SI_FRAME_STRIDE, SI_GLOBAL_FIELDS, SI_BOARD_FIELDS, STORM_COLORS, type SiMapKind } from '@vortrix/sim';
import { lerpAngle, type FrameLerp, type GameSource } from '../common/source';

export const SS = SI_FRAME_STRIDE;
export const SF = { X: 0, Z: 1, Y: 2, Yaw: 3, State: 4, Hp: 5, Shield: 6, Weapon: 7, Flags: 8, Board: 9, Kills: 10 } as const;
export const SG = { Stage: 0, Phase: 1, Alive: 2, Boards: 3 } as const;
export const SB = { Active: 0, StormPhase: 1, Closing: 2, Timer: 3, ZoneX: 4, ZoneZ: 5, ZoneR: 6, NextX: 7, NextZ: 8, NextR: 9, Dps: 10, Alive: 11, Bounty: 12, Airship: 13 } as const;
export const ST = { Airship: 0, Glide: 1, Idle: 2, Run: 3, Shoot: 4, Heal: 5, Grapple: 6, Loot: 7, Down: 8, Out: 9, Victory: 10, Waiting: 11, Fall: 12 } as const;
export const SFL = { Firing: 1, Hit: 2, InStorm: 4, InSmoke: 8, OnTower: 16, Bounty: 32, Scanning: 64, Eliminated: 128, Qualified: 256, Shielding: 512, Hiding: 1024 } as const;
export const SP = { Intro: 0, Flight: 1, Play: 2, Interlude: 3, Ended: 4 } as const;
export { SI_GLOBAL_FIELDS, SI_BOARD_FIELDS };

export const sField = (f: number[], slot: number, k: number) => f[slot * SS + k] ?? 0;
export const sGlobal = (f: number[], n: number, k: number) => f[n * SS + k] ?? 0;
export const sBoard = (f: number[], n: number, b: number, k: number) => f[n * SS + 4 + b * SI_BOARD_FIELDS + k] ?? 0;
export const frameOk = (f: number[], n: number) => f.length >= n * SS + SI_GLOBAL_FIELDS;

const SNAP = new Set<number>([SF.State, SF.Weapon, SF.Flags, SF.Board, SF.Kills]);
const B_CONT = new Set<number>([SB.Timer, SB.ZoneX, SB.ZoneZ, SB.ZoneR, SB.Airship]);
const DEG = Math.PI / 180;

/** positions lerp (teleports and board changes snap), yaw on the short arc in degrees, discrete fields snap */
export const stormLerp: FrameLerp = (a, b, u, out) => {
  const len = b.length;
  out.length = len;
  if (a.length !== len) { for (let i = 0; i < len; i++) out[i] = b[i]; return; }
  const n = Math.round((len - SI_GLOBAL_FIELDS) / SS);
  for (let s = 0; s < n; s++) {
    const o = s * SS;
    const jump = a[o + SF.Board] !== b[o + SF.Board] || Math.abs(a[o + SF.X] - b[o + SF.X]) + Math.abs(a[o + SF.Z] - b[o + SF.Z]) > 60
      || a[o + SF.State] === ST.Out || b[o + SF.State] === ST.Out;
    for (let k = 0; k < SS; k++) {
      const i = o + k;
      if (jump || SNAP.has(k)) out[i] = u < 0.5 && !jump ? a[i] : b[i];
      else if (k === SF.Yaw) { const y = lerpAngle(a[i] * DEG, b[i] * DEG, u) / DEG; out[i] = (y + 360) % 360; }
      else out[i] = a[i] + (b[i] - a[i]) * u;
    }
  }
  const g = n * SS;
  for (let k = 0; k < SI_GLOBAL_FIELDS; k++) {
    const i = g + k;
    const bk = k >= 4 ? (k - 4) % SI_BOARD_FIELDS : -1;
    const sameStage = a[g + SG.Stage] === b[g + SG.Stage];
    const cont = bk >= 0 && B_CONT.has(bk) && sameStage && !(bk === SB.Timer && b[i] > a[i]) && !(bk === SB.Airship && (a[i] < 0 || b[i] < 0));
    out[i] = cont ? a[i] + (b[i] - a[i]) * u : u < 0.5 ? a[i] : b[i];
  }
};

/* ---------------------------------------------------------------- colours */
export interface StormLook { frame: string; primary: string; secondary: string; number: number }
export function loadoutOf(l: unknown, slot: number): StormLook {
  const x = (l ?? {}) as Record<string, unknown>;
  const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
  return {
    frame: typeof x.frame === 'string' && ['stormer', 'ranger', 'bulwark', 'wisp'].includes(x.frame) ? x.frame : 'stormer',
    primary: hex(x.colorPrimary, STORM_COLORS[slot % STORM_COLORS.length]), secondary: hex(x.colorSecondary, '#141A26'),
    number: typeof x.number === 'number' ? x.number : slot,
  };
}
const colorCache = new WeakMap<object, string[]>();
export function agentColors(source: GameSource): string[] {
  const hit = colorCache.get(source);
  if (hit) return hit;
  const out = source.participants.map((p, i) => loadoutOf(p.loadout, i).primary);
  colorCache.set(source, out);
  return out;
}

/* ---------------------------------------------------------------- weapons and items */
export const WEAPON_NAME = ['Shove', 'Pulse Rifle', 'Scatter Cannon', 'Long Rail', 'Shock Blade'];
export const TIER_HEX = ['#9AA4B4', '#C9D2DE', '#3FA9FF', '#FFB23F'];
export const TIER_NAME = ['', 'Common', 'Rare', 'Gold'];
export const weaponKind = (code: number) => (code > 0 ? Math.floor(code / 4) : 0);
export const weaponTier = (code: number) => (code > 0 ? code % 4 : 0);
export const weaponLabel = (code: number) => (code > 0 ? `${TIER_NAME[weaponTier(code)]} ${WEAPON_NAME[weaponKind(code)]}` : 'Unarmed');

export const MAP_META: Record<SiMapKind, { label: string; hex: string; blurb: string }> = {
  'sky-archipelago': { label: 'Sky Archipelago', hex: '#5CC8FF', blurb: 'Floating grass islands over a cloud sea, rope bridges, watchtowers and waterfalls. Grapple heavy.' },
  'desert-mesa': { label: 'Desert Ruins Mesa', hex: '#FFB23F', blurb: 'Sandstone mesas over deep canyons, ruined temples and long sight lines in the warm haze.' },
  'frozen-citadel': { label: 'Frozen Peaks Citadel', hex: '#9FE8FF', blurb: 'Snow peaks round an ice citadel under the aurora. Small, steep and fast.' },
};

export function clock(sec: number) {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
