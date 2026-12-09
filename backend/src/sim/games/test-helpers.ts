/** Helpers shared by the games test files (not exported from the package). */
import type { GameDef, GameMatch, GameReplay, Participant } from './types';

export function houseLineup(g: GameDef, modeId: string, seed: number): Participant[] {
  const mode = g.modes.find((m) => m.id === modeId)!;
  const out: Participant[] = [];
  for (let t = 0; t < mode.teams; t++) out.push(...g.houseParticipants(modeId, t, seed * 7 + t));
  return out;
}

/** Runs a match to the end; `policy(slot, windowIndex, match)` returns an action for external slots or undefined. */
export function play(m: GameMatch, policy?: (slot: number, win: number, m: GameMatch) => unknown, slots: number[] = []): GameReplay {
  let guard = 0;
  while (!m.done && guard++ < 10000) {
    m.advance();
    if (m.window) {
      if (policy) for (const s of slots) { const a = policy(s, m.window.index, m); if (a !== undefined) m.submit(s, a); }
      m.closeWindow();
    }
  }
  return m.finish();
}

