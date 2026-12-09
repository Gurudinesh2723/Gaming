/**
 * Freeze Line frame readers, interpolation, colours and the client side field model (round plan + fields + go times)
 * rebuilt from the replay extras / live init, or regenerated from the seed. No three.js (HUD safe).
 */
import {
  FL_FRAME_STRIDE, FL_GLOBAL_FIELDS, FL_STAGES, flGenerateField, flRoundPlan,
  type FlField, type FlRoundPlan, type FlStageKind, type FreezeLineLoadout, type GameEvent,
} from '@vortrix/sim';
import { lerpAngle, type FrameLerp, type GameSource } from '../common/source';

export const FS = FL_FRAME_STRIDE;
export const FF = { X: 0, Z: 1, Yaw: 2, State: 3, Speed: 4, Pace: 5, Flags: 6, Order: 7 } as const;
export const FG = { Round: 0, Phase: 1, PhaseTime: 2, Light: 3, LightTime: 4, Crossed: 5, Quota: 6, Active: 7, Leader: 8, TimeLeft: 9 } as const;
export const FP = { Intro: 0, Countdown: 1, Race: 2, Results: 3, Ended: 4 } as const;
export const FST = { Idle: 0, Move: 1, Brake: 2, Frozen: 3, Zapped: 4, Out: 5, Crossed: 6, Spectate: 7, Wobble: 8 } as const;
export const FLAG = { Pad: 1, PadUsed: 2, Out: 4, Pushed: 8, Sprint: 16, Slick: 32, Stamina: 64 } as const;
export const LIGHT = { Green: 0, Charge: 1, Cue: 2, Red: 3, Fake: 4, Flicker: 5, Off: 6 } as const;
export { FL_GLOBAL_FIELDS };

export const flField = (f: number[], slot: number, k: number) => f[slot * FS + k] ?? 0;
export const flGlobal = (f: number[], n: number, k: number) => f[n * FS + k] ?? 0;

const SNAP = new Set<number>([FF.State, FF.Pace, FF.Flags, FF.Order]);
/** positions lerp, yaw on the short arc, discrete fields snap; teleports (new round) snap too */
export const freezeLerp: FrameLerp = (a, b, u, out) => {
  const len = b.length;
  out.length = len;
  if (a.length !== len) { for (let i = 0; i < len; i++) out[i] = b[i]; return; }
  const n = Math.round((len - FL_GLOBAL_FIELDS) / FS);
  for (let s = 0; s < n; s++) {
    const o = s * FS;
    const jump = Math.abs(a[o + FF.X] - b[o + FF.X]) + Math.abs(a[o + FF.Z] - b[o + FF.Z]) > 5;
    for (let k = 0; k < FS; k++) {
      const i = o + k;
      if (jump || SNAP.has(k)) out[i] = u < 0.5 && !jump ? a[i] : b[i];
      else if (k === FF.Yaw) out[i] = lerpAngle(a[i], b[i], u);
      else out[i] = a[i] + (b[i] - a[i]) * u;
    }
  }
  const g = n * FS;
  const change = a[g + FG.Round] !== b[g + FG.Round] || a[g + FG.Phase] !== b[g + FG.Phase];
  const lightChange = a[g + FG.Light] !== b[g + FG.Light];
  for (let k = 0; k < FL_GLOBAL_FIELDS; k++) {
    const i = g + k;
    const cont = (k === FG.PhaseTime || k === FG.TimeLeft) && !change || (k === FG.LightTime && !lightChange);
    out[i] = cont ? a[i] + (b[i] - a[i]) * u : u < 0.5 ? a[i] : b[i];
  }
};

/* ---------------------------------------------------------------- colours */
const SPREAD = ['#2478FF', '#FF632D', '#19C37D', '#F5C542', '#B07CFF', '#FF4A5A', '#3FE0C8', '#E8ECF2', '#FF3AD8', '#7FD4FF', '#FF9A3D', '#9BE15D', '#6A7CFF', '#D9AD59', '#21E6FF', '#FF7A9A'];
export function loadoutOf(l: unknown, slot: number): FreezeLineLoadout {
  const x = (l ?? {}) as Partial<FreezeLineLoadout>;
  const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
  return {
    frame: x.frame && ['dash', 'glide', 'anchor', 'spark'].includes(x.frame) ? x.frame : 'dash',
    colorPrimary: hex(x.colorPrimary, SPREAD[slot % SPREAD.length]), colorSecondary: hex(x.colorSecondary, '#0E1420'),
    number: typeof x.number === 'number' ? x.number : slot,
  };
}
function hexDist(a: string, b: string) {
  const v = (h: string, k: number) => parseInt(h.slice(1 + k * 2, 3 + k * 2), 16);
  return Math.hypot(v(a, 0) - v(b, 0), v(a, 1) - v(b, 1), v(a, 2) - v(b, 2));
}
/** liveries stay; with 50 agents colours repeat, so only the first sixteen are pushed apart */
export function agentColors(source: GameSource): string[] {
  const used: string[] = [];
  source.participants.forEach((p, i) => {
    let c = loadoutOf(p.loadout, i).colorPrimary;
    if (i < 16 && used.some((u) => hexDist(u, c) < 60)) c = SPREAD.find((h) => !used.some((u) => hexDist(u, h) < 60)) ?? SPREAD[i % SPREAD.length];
    used.push(c);
  });
  return used;
}

/* ---------------------------------------------------------------- fields */
export interface FieldSet { plan: FlRoundPlan[]; fields: FlField[] }
const cache = new WeakMap<object, FieldSet>();
export function fieldsOf(source: GameSource): FieldSet {
  const hit = cache.get(source);
  if (hit) return hit;
  const ex = source.extra as Record<string, unknown>;
  let set: FieldSet;
  if (Array.isArray(ex?.fields) && Array.isArray(ex?.plan)) set = { plan: ex.plan as FlRoundPlan[], fields: ex.fields as FlField[] };
  else {
    const seed = Number((ex?.seed as number) ?? 1) >>> 0;
    const plan = flRoundPlan(Math.max(2, source.participants.length));
    set = { plan, fields: plan.map((p) => flGenerateField(seed, p)) };
  }
  cache.set(source, set);
  return set;
}

export function goTimeOf(source: GameSource, round: number): number | null {
  const ex = source.extra as Record<string, unknown>;
  const g = (ex?.goTimes as number[] | undefined)?.[round];
  if (typeof g === 'number') return g;
  const evs = source.eventsUntilNow();
  for (let k = evs.length - 1; k >= 0; k--) { const e = evs[k]; if (e.type === 'go' && e.round === round) return e.t; }
  return null;
}

/** pads used so far this round (rebuilt from pad_save events: seek safe) */
export function padsUsed(source: GameSource, round: number): Set<number> {
  const out = new Set<number>();
  const evs = source.eventsUntilNow();
  let cur = -1;
  for (const e of evs) {
    if (e.type === 'round') { cur = e.round as number; if (cur === round) out.clear(); continue; }
    if (e.type === 'pad_save' && cur === round) out.add(e.pad as number);
  }
  const ex = source.extra as Record<string, unknown>;
  if (source.live && ex?.round === round && Array.isArray(ex?.padsUsed)) for (const p of ex.padsUsed as number[]) out.add(p);
  return out;
}

export const STAGE_META: Record<FlStageKind, { hex: string; label: string; title: string; blurb: string }> = {
  neon: { hex: '#FF3DCB', label: FL_STAGES.neon.label, title: 'Stage 1', blurb: 'Night boulevard, neon crosswalks, barricades and safe pads. Move on green, freeze on STOP.' },
  cherry: { hex: '#FF9AB8', label: FL_STAGES.cherry.label, title: 'Stage 2', blurb: 'Fog round: the tower is hidden. Listen for the warning beat and the go chime. Petal stones are slick.' },
  salt: { hex: '#F5C542', label: FL_STAGES.salt.label, title: 'Stage 3', blurb: 'Heat haze flickers the eye and dust devils roam the flat. A devil that touches you on STOP is a zap.' },
  orbital: { hex: '#3DF5C8', label: FL_STAGES.orbital.label, title: 'Final', blurb: 'Low gravity: every stop takes longer and double STOPs come often. The first three over the line take the podium.' },
};

export function eventsOfType(evs: readonly GameEvent[], type: string, since = -Infinity) {
  const out: GameEvent[] = [];
  for (let k = evs.length - 1; k >= 0; k--) { const e = evs[k]; if (e.t < since) break; if (e.type === type) out.unshift(e); }
  return out;
}

/** the eye as the crowd sees it (fog hides it) */
export function lightLabel(l: number): { text: string; color: string } {
  switch (l) {
    case LIGHT.Green: case LIGHT.Fake: return { text: 'GO', color: '#3DF58A' };
    case LIGHT.Charge: case LIGHT.Flicker: return { text: 'CHARGE', color: '#FFB020' };
    case LIGHT.Cue: return { text: 'WARNING', color: '#FFB020' };
    case LIGHT.Red: return { text: 'STOP', color: '#FF3B4A' };
    default: return { text: '', color: '#8A93A3' };
  }
}
