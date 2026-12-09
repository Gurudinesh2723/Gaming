/**
 * Global emergency pause. One switch (settings.finance.emergency_pause) that stops everything which MOVES money out or settles:
 * withdrawal settlement and auto payouts, revenue transfers and settlement, and the memo worker. Deposits still credit, player
 * balances, match play and settlement of matches are never touched. Engage and lift both write an audit row.
 */
import type { DB } from '../db.js';
import { audit } from '../db.js';
import { HttpError } from '../util.js';

const PAUSE_KEY = 'finance.emergency_pause';
export interface PauseState { reason: string; by: number | null; at: string }

export const getPause = (db: DB): PauseState | null => {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(PAUSE_KEY) as any;
  if (!r) return null;
  try { return JSON.parse(r.value); } catch { return { reason: 'unreadable pause record', by: null, at: '' }; }
};
export const isPaused = (db: DB) => getPause(db) !== null;

export function assertNotPaused(db: DB) {
  const p = getPause(db);
  if (p) throw new HttpError(423, `Money movement is paused: ${p.reason}`, 'EMERGENCY_PAUSE');
}

export function setPause(db: DB, actorId: number | null, reason: string): PauseState {
  const state: PauseState = { reason, by: actorId, at: new Date().toISOString() };
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(PAUSE_KEY, JSON.stringify(state));
  audit(db, actorId, 'finance.pause_set', 'settings', PAUSE_KEY, { reason });
  return state;
}

export function liftPause(db: DB, actorId: number | null, reason: string): boolean {
  const p = getPause(db);
  if (!p) return false;
  db.prepare('DELETE FROM settings WHERE key = ?').run(PAUSE_KEY);
  audit(db, actorId, 'finance.pause_lift', 'settings', PAUSE_KEY, { was: p, reason });
  return true;
}
