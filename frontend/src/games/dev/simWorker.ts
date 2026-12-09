/// <reference lib="webworker" />
/** Dev-only: runs a full local match (house bots) off the main thread and returns the GameReplay. */
import { GAMES, type GameId, type Participant } from '@vortrix/sim';

self.onmessage = (ev: MessageEvent<{ game: GameId; modeId?: string; venue?: string; seed?: number }>) => {
  const { game, seed = 7 } = ev.data;
  const def = (GAMES as Record<string, (typeof GAMES)[GameId]>)[game];
  const mode = def.modes.find((m) => m.id === ev.data.modeId) ?? def.modes[0];
  const participants: Participant[] = [];
  for (let t = 0; t < mode.teams; t++) participants.push(...def.houseParticipants(mode.id, t, seed + t * 13));
  const venue = ev.data.venue ?? def.venues?.[0]?.id;
  const t0 = performance.now();
  const m = def.createMatch({ seed, modeId: mode.id, venue, participants });
  const replay = m.finish();
  (self as unknown as Worker).postMessage({ replay, ms: Math.round(performance.now() - t0) });
};
