/** Small shared helpers for the game adapters (pure, deterministic). */
import type { GameEvent } from './types';

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v: number) => clamp(v, 0, 1);
export const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0; // no -0 (JSON-safe round trips)
export const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
export const HEX = /^#[0-9a-fA-F]{6}$/;
export const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
export const TWO_PI = Math.PI * 2;
export function wrapAngle(a: number): number {
  a = (a + Math.PI) % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a - Math.PI;
}

/** 1-based competition ranking (ties share the best place) from a score where higher is better. */
export function rankByScore(scores: number[], eps = 1e-9): number[] {
  return scores.map((s) => 1 + scores.filter((o) => o > s + eps).length);
}

/** Placements per slot from team ranking: every member gets its team's place. */
export function placementsFromTeams(slotTeams: number[], teamPlace: number[]): number[] {
  return slotTeams.map((t) => teamPlace[t] ?? teamPlace.length);
}

/** Validate that keys of an object are within an allowed set; returns an error string or null. */
export function unknownKeys(o: Record<string, unknown>, allowed: string[]): string | null {
  const bad = Object.keys(o).filter((k) => !allowed.includes(k));
  return bad.length ? `unknown field(s): ${bad.join(', ')} (allowed: ${allowed.join(', ')})` : null;
}

/** Minimal event buffer (all + pending for drainEvents). */
export class EventLog<E extends GameEvent = GameEvent> {
  all: E[] = [];
  private pending: E[] = [];
  push(e: E) { this.all.push(e); this.pending.push(e); }
  drain(): E[] { const p = this.pending; this.pending = []; return p; }
}

/** Frame buffer with drain support for live streaming. */
export class FrameLog {
  all: number[][] = [];
  private drained = 0;
  push(f: number[]) { this.all.push(f); }
  drain(): number[][] { const out = this.all.slice(this.drained); this.drained = this.all.length; return out; }
}

export function sanitizeName(s: unknown, max: number): string {
  return typeof s === 'string' ? s.slice(0, max) : '';
}
