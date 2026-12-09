import { mulberry32 } from '../../rng';
import { HEX, isObj } from '../common';
import type { Participant } from '../types';
import { FRAMES } from './engine';
import type { BoxerConfig, BoxerFrame, KnockoutPresetId, KnockoutStrategy } from './types';

export const BOXER_FRAMES = Object.keys(FRAMES) as BoxerFrame[];

export const KNOCKOUT_PRESETS: Record<KnockoutPresetId, { label: string; description: string; frame: BoxerFrame }> = {
  slugger: { label: 'Slugger', description: 'Loads up hooks and uppercuts to the head, hunts the knockout, rests only when gassed.', frame: 'slugger' },
  outboxer: { label: 'Outboxer', description: 'Jab heavy, mixes dodges and blocks, banks clean rounds and coasts when ahead late.', frame: 'outboxer' },
  counterpuncher: { label: 'Counterpuncher', description: 'Blocks and slips until a counter opens, then fires crosses and hooks with bonus damage.', frame: 'counterpuncher' },
  swarmer: { label: 'Swarmer', description: 'High volume pressure to the body, clinches to steal stamina.', frame: 'swarmer' },
  adaptive: { label: 'Adaptive', description: "Reads the opponent's last 6 moves and picks the best expected reply.", frame: 'counterpuncher' },
};
export const KNOCKOUT_PRESET_IDS = Object.keys(KNOCKOUT_PRESETS) as KnockoutPresetId[];

const COLORS: [string, string][] = [['#FF632D', '#252B36'], ['#2478FF', '#C8D0DC'], ['#D9AD59', '#151922'], ['#C8D0DC', '#2478FF'], ['#F5F7FA', '#FF632D'], ['#7A3CFF', '#F5F7FA']];

export function defaultBoxer(variant?: string): BoxerConfig {
  const frame = (BOXER_FRAMES.includes(variant as BoxerFrame) ? variant : 'slugger') as BoxerFrame;
  const c = COLORS[BOXER_FRAMES.indexOf(frame) % COLORS.length];
  return { frame, colorPrimary: c[0], colorSecondary: c[1], name: `PX-${frame.slice(0, 4).toUpperCase()}` };
}

export function validateBoxer(x: unknown): { ok: boolean; errors: string[] } {
  if (!isObj(x)) return { ok: false, errors: ['loadout must be an object {frame, colorPrimary, colorSecondary, name}'] };
  const errors: string[] = [];
  if (!BOXER_FRAMES.includes(x.frame as BoxerFrame)) errors.push(`frame must be one of ${BOXER_FRAMES.join('|')}`);
  if (typeof x.colorPrimary !== 'string' || !HEX.test(x.colorPrimary)) errors.push('colorPrimary must be #RRGGBB');
  if (typeof x.colorSecondary !== 'string' || !HEX.test(x.colorSecondary)) errors.push('colorSecondary must be #RRGGBB');
  if (typeof x.name !== 'string' || x.name.length < 1 || x.name.length > 24) errors.push('name must be a string of 1..24 chars');
  return { ok: errors.length === 0, errors };
}

export function toBoxerConfig(x: unknown): BoxerConfig {
  return validateBoxer(x).ok ? { ...(x as BoxerConfig) } : defaultBoxer(isObj(x) ? String(x.frame) : undefined);
}

export function toKnockoutStrategy(x: unknown): KnockoutStrategy {
  const id = typeof x === 'string' ? x : isObj(x) ? x.preset : undefined;
  return { preset: (KNOCKOUT_PRESET_IDS.includes(id as KnockoutPresetId) ? id : 'adaptive') as KnockoutPresetId };
}

const NAMES = ['Ironjaw', 'Piston', 'Voltage', 'Rivet', 'Hammerhand', 'Servo', 'Torque', 'Gearbox', 'Brawlbot', 'Circuit', 'Anvil', 'Dynamo'];

export function knockoutHouse(_modeId: string, team: number, seed: number): Participant[] {
  const rng = mulberry32(((seed >>> 0) * 2246822519 + team * 131 + 7) >>> 0);
  const preset = KNOCKOUT_PRESET_IDS[Math.floor(rng() * KNOCKOUT_PRESET_IDS.length)];
  const frame = rng() < 0.75 ? KNOCKOUT_PRESETS[preset].frame : BOXER_FRAMES[Math.floor(rng() * BOXER_FRAMES.length)];
  const nm = `${NAMES[Math.floor(rng() * NAMES.length)]} ${String(1 + Math.floor(rng() * 99)).padStart(2, '0')}`;
  const c = COLORS[(team * 3 + Math.floor(rng() * 2)) % COLORS.length];
  return [{
    id: `house-ko-${seed >>> 0}-${team}`, name: `House ${nm}`, ownerName: 'Arena House', team, kind: 'house',
    loadout: { frame, colorPrimary: c[0], colorSecondary: c[1], name: nm } satisfies BoxerConfig,
    strategy: { preset } satisfies KnockoutStrategy,
  }];
}
