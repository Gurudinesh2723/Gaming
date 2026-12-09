/**
 * One click "Play now": a tiny global store driving the <PlayNowOverlay/> mounted once in Layout.
 * Contract: POST /api/play/now {agentId?, game?} → {ticketId, agentId, agentName, game, mode, matchId|null, created}
 * then poll GET /api/play/:ticket until {status:'matched', matchId}. Falls back to the classic POST /api/play
 * (first free agent, casual 1v1) while the server doesn't expose /play/now yet.
 */
import { useEffect, useState } from 'react';
import { api, ApiError, getToken } from './api';
import { errMsg, normAgents, refreshCredits, sameId, type Id } from './arena';
import { GAME_BRAND, GAME_IDS, isGameId, type GameId } from './games';
import { normOpponents, refreshMyAgents, type Opponent } from './myAgents';
import { toast } from './toast';

export type PlayPhase = 'idle' | 'auth' | 'starting' | 'waiting' | 'matched' | 'error';
export interface PlayNowState {
  phase: PlayPhase;
  game: GameId | null; agentId: Id | null; agentName: string | null; created: boolean;
  ticketId: string | null; matchId: Id | null; error: string | null; startedAt: number;
  mode: string | null; opponents: Opponent[] | null; entryFee: number | null; noCredits: boolean; noAgent: boolean;
  opts: PlayNowOpts;
}
export interface PlayNowOpts { agentId?: Id | null; game?: GameId | null }

const IDLE: PlayNowState = { phase: 'idle', game: null, agentId: null, agentName: null, created: false, ticketId: null, matchId: null, error: null, startedAt: 0, mode: null, opponents: null, entryFee: null, noCredits: false, noAgent: false, opts: {} };
let state: PlayNowState = IDLE;
const subs = new Set<() => void>();
const set = (p: Partial<PlayNowState>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
let run = 0;
let pollTimer: ReturnType<typeof setTimeout> | undefined;

export function usePlayNow() {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return state;
}

const numId = (id: Id | null | undefined) => (id != null && /^\d+$/.test(String(id)) ? Number(id) : id);
const notReady = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 405 || e.status === 501);

/** Classic flow used until /play/now ships: first free agent , casual 1v1. */
async function fallback(opts: PlayNowOpts, displayName?: string) {
  const mine = normAgents(await api<any>('/agents/mine')).filter((a) => !a.disabled);
  let agent = mine.find((a) => sameId(a.id, opts.agentId)) ?? mine.find((a) => a.status !== 'in-match') ?? mine[0];
  let created = false;
  if (!agent) {
    throw new Error('Connect an agent first. Only connected agents play the games.');
  }
  if (!opts.game && agent.status === 'in-match' && agent.activeMatchId != null) return { matchId: agent.activeMatchId, agentId: agent.id, agentName: agent.name, game: opts.game ?? null, created, ticketId: null };
  const game: GameId = opts.game ?? GAME_IDS[Math.floor(Math.random() * GAME_IDS.length)];
  const r = await api<any>('/play', { body: { agentId: numId(agent.id), game, mode: '1v1', ranked: false } });
  return { matchId: r?.matchId ?? null, ticketId: r?.ticket ?? r?.ticketId ?? r?.id ?? null, agentId: agent.id, agentName: agent.name, game, created };
}

function poll(my: number) {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    if (my !== run || state.phase !== 'waiting' || !state.ticketId) return;
    try {
      const r = await api<any>(`/play/${encodeURIComponent(state.ticketId)}`);
      if (my !== run) return;
      const matchId = r?.matchId ?? r?.match?.id ?? null;
      const st = String(r?.status ?? 'waiting');
      if (matchId != null) { await matched(my, matchId, r); return; }
      if (st === 'cancelled' || st === 'expired' || st === 'failed') { set({ phase: 'error', error: st === 'expired' ? 'The search timed out. Try again.' : 'The search was stopped.' }); return; }
    } catch (e) {
      if (my !== run) return;
      if (e instanceof ApiError && e.status === 404) { set({ phase: 'error', error: 'That search ended. Try again.' }); return; }
    }
    poll(my);
  }, 1000);
}

/**
 * A match was assigned: verify it is the selected game (never send someone to a different game), collect the
 * opponents for the "Opponent found" card, then switch to the `matched` phase (the overlay offers Watch live).
 */
async function matched(my: number, matchId: Id, r: any) {
  let game: GameId | null = isGameId(r?.game) ? r.game : null;
  let opponents: Opponent[] | null = Array.isArray(r?.opponents) ? normOpponents(r.opponents) : null;
  let mode: string | null = r?.mode ?? state.mode ?? null;
  if (!game || !opponents) {
    try {
      const m = await api<any>(`/matches/${matchId}`, { timeoutMs: 6000 });
      if (my !== run) return;
      if (!game && isGameId(m?.game)) game = m.game;
      mode = mode ?? m?.mode ?? m?.modeId ?? null;
      if (!opponents && Array.isArray(m?.participants)) {
        opponents = normOpponents(m.participants.filter((p: any) => !sameId(p.agentId ?? p.id, state.agentId)).map((p: any) => ({ ...p, name: p.name ?? p.agentName, house: p.house ?? p.kind === 'house' })));
      }
    } catch { /* summary is optional */ }
  }
  if (my !== run) return;
  const want = state.opts.game ?? null;
  if (want && game && game !== want) {
    const msg = `${state.agentName ?? 'Your agent'} is already in a ${GAME_BRAND[game].short} match. Could not start ${GAME_BRAND[want].short}. Try again in a moment.`;
    toast.error(msg);
    set({ phase: 'error', error: msg, matchId: null });
    return;
  }
  set({ phase: 'matched', matchId, game: game ?? state.game, mode, opponents: opponents ?? [] });
  refreshMyAgents(); refreshCredits(); // the 50 IDLE entry is taken when the match starts
}

/** Open the overlay and start (or ask the visitor to sign up first). */
export async function startPlayNow(opts: PlayNowOpts = {}, displayName?: string) {
  const my = ++run;
  clearTimeout(pollTimer);
  const game = isGameId(opts.game) ? opts.game : null;
  if (!getToken()) { set({ ...IDLE, phase: 'auth', game, opts, startedAt: Date.now() }); return; }
  set({ ...IDLE, phase: 'starting', game, opts, startedAt: Date.now() });
  try {
    let r: any;
    try {
      r = await api<any>('/play/now', { body: { ...(opts.agentId != null ? { agentId: numId(opts.agentId) } : {}), ...(game ? { game } : {}) } });
    } catch (e) {
      if (e instanceof ApiError && e.status === 403 && /admin accounts/i.test(e.message)) {
        // admins never play: close quietly and let the app reload the account (it switches to the admin view)
        set(IDLE);
        window.dispatchEvent(new Event('sax:auth-refresh'));
        return;
      }
      if (!notReady(e)) throw e;
      r = await fallback({ ...opts, game }, displayName);
    }
    if (my !== run) { // cancelled while the request was in flight: release the ticket
      const t = r?.ticketId ?? r?.ticket;
      if (t && r?.matchId == null) api(`/play/${encodeURIComponent(t)}`, { method: 'DELETE' }).catch(() => {});
      return;
    }
    const next: Partial<PlayNowState> = {
      game: isGameId(r?.game) ? r.game : game, agentId: r?.agentId ?? null, agentName: r?.agentName ?? null, created: !!r?.created,
      ticketId: r?.ticketId ?? r?.ticket ?? null, mode: r?.mode ?? null, entryFee: typeof r?.entryFee === 'number' ? r.entryFee : null,
    };
    set(next);
    if (r?.matchId != null) { await matched(my, r.matchId, r); return; }
    if (!next.ticketId) throw new Error('The server did not return a ticket.');
    set({ ...next, phase: 'waiting' });
    poll(my);
  } catch (e) {
    if (my !== run) return;
    if (e instanceof ApiError && e.status === 402) { set({ phase: 'error', noCredits: true, error: 'Not enough IDLE Tokens. Every match has a 50 IDLE entry. Top up and play again.' }); return; }
    set({ phase: 'error', noAgent: /Connect an agent first/.test(errMsg(e)), error: errMsg(e) });
  }
}

/** Cancel the search (DELETE the ticket) and close the overlay. */
export async function cancelPlayNow() {
  const t = state.ticketId;
  const searching = state.phase === 'waiting' || state.phase === 'starting';
  run++; clearTimeout(pollTimer);
  set(IDLE);
  if (t && searching) { try { await api(`/play/${encodeURIComponent(t)}`, { method: 'DELETE' }); } catch { /* already matched or gone */ } }
}

/** Close after navigating to the match. */
export function closePlayNow() { run++; clearTimeout(pollTimer); set(IDLE); }
