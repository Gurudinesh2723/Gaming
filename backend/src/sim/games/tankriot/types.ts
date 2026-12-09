/**
 * TANK RIOT: public types, constants and replay frame layout (turn based side view artillery, 2..4 tanks).
 * World: x along the ground (0..TR_WIDTH metres), y up. Terrain is a heightmap (TR_DX metres per column).
 */

/** Product name in ONE place (working title, easy to rename). */
export const TANKRIOT_NAME = 'ProxPlay Tank Riot';
export const TANKRIOT_SHORT = 'Tank Riot';

export const TANKRIOT_RULES_VERSION = '1.0.0';
export const TANKRIOT_REPLAY_HZ = 30;

/* ---------------------------------------------------------------- world + physics */
export const TR_WIDTH = 128;
export const TR_DX = 0.5;
export const TR_COLS = Math.round(TR_WIDTH / TR_DX) + 1; // 257
export const TR_GRAVITY = 22;
/** launch speed (m/s) at power 100 for a standard shell (before chassis power_scale and weapon speed) */
export const TR_MAX_SPEED = 50;
/** horizontal acceleration (m/s²) per 1.0 of wind */
export const TR_WIND_ACCEL = 0.55;
export const TR_WIND_MAX = 10;
/** hidden per shot gust: uniform in ±TR_GUST wind units */
export const TR_GUST = 1.5;
/** hidden per shot power jitter: ±fraction of launch speed */
export const TR_POWER_JITTER = 0.006;
export const TR_SIM_DT = 1 / 60;
export const TR_MAX_FLIGHT = 12;
/** tank geometry */
export const TR_TANK_HALF = 1.5;
export const TR_HIT_R = 1.5;
export const TR_HIT_Y = 0.9;
export const TR_PIVOT_Y = 1.4;
export const TR_BARREL = 1.8;
export const TR_MAX_HEALTH = 100;
export const TR_FALL_SAFE = 2.5;
export const TR_DRIVE_SPEED = 8;
export const TR_CLIMB_STEP = 0.12; // max rise per 0.1 m of driving (~50 degrees)
export const TR_MINE_TRIGGER = 2.4;
export const TR_CRATE_PICK = 2.0;
export const TR_MAX_PROJ = 5;
/** barrel angle range in degrees (0 = toward +x, 90 = straight up, 180 = toward -x) */
export const TR_ANGLE_MIN = -30;
export const TR_ANGLE_MAX = 210;

/* ---------------------------------------------------------------- weapons */
export type TrWeaponId = 'shell' | 'heavy' | 'rocket' | 'cluster' | 'laser' | 'mine' | 'shield';
export const TR_WEAPONS: TrWeaponId[] = ['shell', 'heavy', 'rocket', 'cluster', 'laser', 'mine', 'shield'];

export interface TrWeaponDef {
  id: TrWeaponId; label: string; description: string;
  /** -1 = unlimited */
  ammo: number;
  speed: number; wind: number; gravity: number;
  damage: number; radius: number; crater: number; knockback: number;
}
export const TR_WEAPON_DEFS: Record<TrWeaponId, TrWeaponDef> = {
  shell: { id: 'shell', label: 'Standard shell', description: 'Unlimited. Reliable ballistic shell, full wind effect.', ammo: -1, speed: 1, wind: 1, gravity: 1, damage: 24, radius: 4.5, crater: 3.2, knockback: 0 },
  heavy: { id: 'heavy', label: 'Heavy shell', description: 'Slower (85% speed), huge blast and crater, knocks tanks back up to 4 m.', ammo: 2, speed: 0.85, wind: 1, gravity: 1, damage: 38, radius: 7, crater: 6, knockback: 4 },
  rocket: { id: 'rocket', label: 'Rocket', description: 'Fast (115% speed), only 30% wind effect, 75% gravity. Smaller blast.', ammo: 2, speed: 1.15, wind: 0.3, gravity: 0.75, damage: 24, radius: 4, crater: 2.6, knockback: 0 },
  cluster: { id: 'cluster', label: 'Cluster', description: 'Splits into 5 bomblets at the top of its arc (spread about ±6 m/s sideways).', ammo: 1, speed: 1, wind: 1, gravity: 1, damage: 13, radius: 3.2, crater: 2, knockback: 0 },
  laser: { id: 'laser', label: 'Laser', description: 'Straight line from the barrel, range 52 m, ignores wind and gravity, no splash.', ammo: 2, speed: 0, wind: 0, gravity: 0, damage: 22, radius: 0, crater: 1.2, knockback: 0 },
  mine: { id: 'mine', label: 'Mine', description: 'Lobbed at 60% speed; arms where it lands and blows when a tank comes within 2.4 m.', ammo: 1, speed: 0.6, wind: 1, gravity: 1, damage: 30, radius: 4.5, crater: 3, knockback: 0 },
  shield: { id: 'shield', label: 'Shield', description: 'No shot this turn. Absorbs up to 45 damage until your next turn starts.', ammo: 1, speed: 0, wind: 0, gravity: 0, damage: 0, radius: 0, crater: 0, knockback: 0 },
};
export const TR_LASER_RANGE = 52;
export const TR_SHIELD = 45;
export const TR_CLUSTER_N = 5;
export const TR_CLUSTER_SPREAD = 3; // m/s between bomblets
export const TR_DIRECT_BONUS = 1.15;

/* ---------------------------------------------------------------- chassis / loadout */
export type TrChassis = 'vanguard' | 'bastion' | 'strider' | 'longbow';
export const TR_CHASSIS: TrChassis[] = ['vanguard', 'bastion', 'strider', 'longbow'];
export interface TrChassisDef { id: TrChassis; label: string; description: string; armor: number; fuel: number; power: number; bonus: Partial<Record<TrWeaponId, number>> }
export const TR_CHASSIS_DEFS: Record<TrChassis, TrChassisDef> = {
  vanguard: { id: 'vanguard', label: 'Vanguard', description: 'Balanced main battle tank. 10 m fuel, +1 heavy shell.', armor: 1, fuel: 10, power: 1, bonus: { heavy: 1 } },
  bastion: { id: 'bastion', label: 'Bastion', description: 'Heavy armour (takes 22% less damage), only 6 m fuel, 94% power, +1 shield.', armor: 0.78, fuel: 6, power: 0.94, bonus: { shield: 1 } },
  strider: { id: 'strider', label: 'Strider', description: 'Light and fast: 16 m fuel, takes 12% more damage, +1 mine.', armor: 1.12, fuel: 16, power: 1, bonus: { mine: 1 } },
  longbow: { id: 'longbow', label: 'Longbow', description: 'Artillery chassis: 110% power (longer range), 8 m fuel, takes 6% more damage, +1 rocket.', armor: 1.06, fuel: 8, power: 1.1, bonus: { rocket: 1 } },
};
export type TrLivery = 'solid' | 'stripe' | 'chevron' | 'split' | 'digital';
export const TR_LIVERIES: TrLivery[] = ['solid', 'stripe', 'chevron', 'split', 'digital'];
export interface TankRiotLoadout { chassis: TrChassis; colorPrimary: string; colorSecondary: string; livery: TrLivery }

export type TankRiotPresetId = 'sniper' | 'bruiser' | 'turtle' | 'opportunist' | 'tactician';
export interface TankRiotStrategy { preset: TankRiotPresetId }

/* ---------------------------------------------------------------- action */
export interface TankRiotAction { move: number; weapon: TrWeaponId; angle: number; power: number }

/* ---------------------------------------------------------------- frames */
/** Numbers per tank per frame. */
export const TANKRIOT_FRAME_STRIDE = 8;
export enum TankRiotField {
  X = 0,
  Y = 1,      // base of the tank (ground contact)
  Tilt = 2,   // hull tilt (radians, + = nose up toward +x)
  Health = 3, // 0..100
  Shield = 4, // remaining shield absorption (0 = none)
  Alive = 5,  // 0/1
  Aim = 6,    // barrel angle in world radians (0 = +x, PI/2 = up)
  Active = 7, // 0/1 this tank's turn
}
/** Global header appended AFTER all tanks: frame.length = n*TANKRIOT_FRAME_STRIDE + TANKRIOT_GLOBAL_FIELDS. */
export const TANKRIOT_GLOBAL_FIELDS = 7 + TR_MAX_PROJ * 3;
export enum TankRiotGlobal {
  Wind = 0,
  Turn = 1,
  Phase = 2,   // TankRiotPhase
  Hazard = 3,  // hazard (plasma flood) level y
  Round = 4,
  ActiveSlot = 5, // -1 when none
  Weapon = 6,  // index into TR_WEAPONS of the weapon in flight (-1 none)
  Proj = 7,    // then TR_MAX_PROJ × (x, y, kind) with kind = weapon index + 1, 0 = inactive
}
export enum TankRiotPhase { Intro = 0, Turn = 1, Move = 2, Aim = 3, Flight = 4, Settle = 5, Ended = 6 }

/* ---------------------------------------------------------------- arena */
export type TrStructureKind = 'pylon' | 'bunker';
export interface TrStructure { id: number; kind: TrStructureKind; x0: number; x1: number; base: number; top: number; hp: number }
export type TrCrateKind = 'repair' | 'ammo' | 'shield';
export interface TrCrate { id: number; x: number; y: number; kind: TrCrateKind; weapon?: TrWeaponId }
export interface TrMine { id: number; x: number; y: number; owner: number }
