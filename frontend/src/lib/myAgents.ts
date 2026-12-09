/**
 * "Where is my agent, what is he doing": one shared poll of GET /api/agents/mine (every 5 s while the tab is visible
 * and someone is signed in). Used by the header pill, Connect, Play now, Dashboard and every "Connect agent" CTA.
 * Contract: agent DTO `activeMatches: [{matchId, game, mode, startedAt, opponents:[{name, ownerName, house}]}]`,
 * `waitingGames: string[]`, `status`, `activeMatchId` (older servers: only `activeMatchId`).
 */
import { useEffect, useState } from 'react';
import { api, getToken } from './api';
import { normAgents, type Agent, type Id } from './arena';
import { isGameId, type GameId } from './games';
import { onMyMatchesEnded } from './notifications';

export interface Opponent { name: string; ownerName?: string | null; house?: boolean }
export interface ActiveMatch { matchId: Id; game: GameId | null; mode: string; startedAt: string | null; opponents: Opponent[] }
export interface MyAgent extends Agent { activeMatches: ActiveMatch[]; waitingGames: GameId[]; autoplay: boolean | null }

export const normOpponents = (o: any): Opponent[] => (Array.isArray(o) ? o : []).map((x: any) => ({
  name: String(x?.name ?? x?.agentName ?? 'Opponent'), ownerName: x?.ownerName ?? null, house: !!(x?.house ?? x?.isHouse ?? x?.kind === 'house'),
}));

export function toMine(a: Agent): MyAgent {
  const raw = a.raw ?? {};
  let activeMatches: ActiveMatch[] = Array.isArray(raw.activeMatches) ? raw.activeMatches.map((m: any) => ({
    matchId: m.matchId ?? m.id, game: isGameId(m.game) ? m.game : null, mode: String(m.mode ?? ''), startedAt: m.startedAt ?? null,
    opponents: normOpponents(m.opponents),
  })).filter((m: ActiveMatch) => m.matchId != null) : [];
  if (!activeMatches.length && a.activeMatchId != null) {
    activeMatches = [{ matchId: a.activeMatchId, game: isGameId(raw.activeGame) ? raw.activeGame : isGameId(raw.activeMatch?.game) ? raw.activeMatch.game : null, mode: '', startedAt: null, opponents: [] }];
  }
  const waitingGames = (Array.isArray(raw.waitingGames) ? raw.waitingGames : []).filter(isGameId) as GameId[];
  const autoplay = typeof raw.autoplay === 'boolean' ? raw.autoplay : typeof raw.autoplayEnabled === 'boolean' ? raw.autoplayEnabled : null;
  return { ...a, activeMatches, waitingGames, autoplay };
}

interface S { agents: MyAgent[]; loaded: boolean; token: string | null }
let state: S = { agents: [], loaded: false, token: null };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
let timer: ReturnType<typeof setInterval> | undefined;
let inflight = false;

export async function refreshMyAgents() {
  const token = getToken();
  if (!token) { if (state.loaded || state.agents.length) { state = { agents: [], loaded: true, token: null }; emit(); } return; }
  if (inflight) return;
  inflight = true;
  try {
    const r = await api<any>('/agents/mine');
    const agents = normAgents(r).map(toMine);
    if (state.token === token && state.loaded) {
      const now = new Set(agents.flatMap((a) => a.activeMatches.map((m) => String(m.matchId))));
      const ended = state.agents.flatMap((a) => a.activeMatches.filter((m) => !now.has(String(m.matchId))).map((m) => ({ matchId: m.matchId, agentId: a.id, agentName: a.name })));
      if (ended.length) onMyMatchesEnded(ended);
    }
    state = { agents, loaded: true, token };
  } catch {
    state = { ...state, loaded: true, token };
  } finally { inflight = false; emit(); }
}

function ensurePolling() {
  if (timer || typeof window === 'undefined') return;
  timer = setInterval(() => { if (subs.size && document.visibilityState === 'visible' && getToken()) refreshMyAgents(); }, 5000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && subs.size) refreshMyAgents(); });
}

/** `signedIn` should be `!!user` so a sign-in/out triggers a refresh. */
export function useMyAgents(signedIn: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    subs.add(f); ensurePolling();
    return () => { subs.delete(f); };
  }, []);
  useEffect(() => {
    if (!signedIn) { if (state.agents.length || state.token) { state = { agents: [], loaded: true, token: null }; emit(); } return; }
    if (!state.loaded || state.token !== getToken()) refreshMyAgents();
  }, [signedIn]);
  const agents = signedIn ? state.agents : [];
  const loaded = signedIn ? state.loaded && state.token === getToken() : true;
  return { agents, loaded, hasAgents: agents.length > 0 };
}

/** Totals for the header pill. */
export function agentSummary(agents: MyAgent[]) {
  const playing = agents.reduce((n, a) => n + a.activeMatches.length, 0);
  const searching = agents.reduce((n, a) => n + a.waitingGames.length, 0);
  return { playing, searching };
}

export function elapsed(since: string | null | undefined, now = Date.now()): string {
  if (!since) return '';
  const t = Date.parse(since);
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.floor((now - t) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
