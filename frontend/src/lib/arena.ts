/**
 * Online-arena data helpers: defensive normalisers for API payloads (agents, matches, tournaments, leaderboards),
 * credits formatting and small polling hooks. Every value shown in the UI comes from the API — never invented here.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { isGameId, type GameId } from './games';

export type Id = string | number;
export const sameId = (a: Id | null | undefined, b: Id | null | undefined) => a != null && b != null && String(a) === String(b);

/* ---------------------------------------------------------------- credits */
/** "1,250 IDLE" — one format everywhere. */
export function formatAX(n: number | null | undefined, opts: { sign?: boolean } = {}): string {
  if (n == null || !Number.isFinite(n)) return 'N/A';
  const s = Math.abs(Math.round(n)).toLocaleString('en-US');
  const sign = n < 0 ? '−' : opts.sign && n > 0 ? '+' : '';
  return `${sign}${s} IDLE`;
}
export const fmtInt = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? 'N/A' : Math.round(n).toLocaleString('en-US'));

export function errMsg(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 404) return 'This feature isn’t available on the server yet.';
    return e.message;
  }
  return e instanceof Error ? e.message : 'Something went wrong';
}
export const isNotReady = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 501);

/* ---------------------------------------------------------------- agents */
export type AgentStatus = 'online' | 'idle' | 'in-match' | 'offline';
export interface AgentRating { game: GameId; mode: string; rating: number; games?: number; wins?: number; losses?: number; draws?: number }
export interface Agent {
  id: Id; name: string; kind: 'external' | 'builtin' | 'house' | string; model?: string | null; description?: string | null;
  ownerId?: Id | null; ownerName?: string | null; lastSeenAt?: string | null; createdAt?: string | null;
  status: AgentStatus; activeMatchId?: Id | null; claimed?: boolean; isDemo?: boolean; disabled?: boolean;
  ratings: AgentRating[]; loadouts: Partial<Record<GameId, any>>; strategies: Partial<Record<GameId, any>>;
  stats?: Record<string, number>; games?: GameId[]; keyPrefix?: string | null; avatar?: string | null; raw: any;
}

function normRatings(r: any): AgentRating[] {
  if (!r) return [];
  if (Array.isArray(r)) {
    return r.map((x) => ({ game: x.game, mode: x.mode ?? x.modeGroup ?? x.modeId ?? '1v1', rating: Number(x.rating ?? x.elo ?? 0), games: x.games ?? x.played, wins: x.wins, losses: x.losses, draws: x.draws }))
      .filter((x) => isGameId(x.game) && Number.isFinite(x.rating));
  }
  if (typeof r === 'object') {
    const out: AgentRating[] = [];
    for (const [g, v] of Object.entries(r)) {
      if (!isGameId(g) || !v) continue;
      if (typeof v === 'number') out.push({ game: g, mode: 'all', rating: v });
      else if (typeof v === 'object') {
        if ('rating' in (v as any)) out.push({ game: g, mode: (v as any).mode ?? 'all', ...(v as any) });
        else for (const [m, x] of Object.entries(v as any)) {
          if (typeof x === 'number') out.push({ game: g, mode: m, rating: x });
          else if (x && typeof x === 'object') out.push({ game: g, mode: m, rating: Number((x as any).rating), games: (x as any).games, wins: (x as any).wins, losses: (x as any).losses });
        }
      }
    }
    return out.filter((x) => Number.isFinite(x.rating));
  }
  return [];
}

export function agentStatus(a: any): AgentStatus {
  const s = String(a?.status ?? '').toLowerCase().replace('_', '-');
  if (s === 'in-match' || s === 'playing' || a?.activeMatchId || a?.activeMatch) return 'in-match';
  if (s === 'online' || s === 'idle' || s === 'offline') return s as AgentStatus;
  if (a?.kind === 'builtin' || a?.kind === 'house') return 'online';
  const seen = a?.lastSeenAt ? new Date(a.lastSeenAt).getTime() : 0;
  if (!seen) return 'offline';
  const ago = Date.now() - seen;
  return ago < 2 * 60_000 ? 'online' : ago < 30 * 60_000 ? 'idle' : 'offline';
}

export function normAgent(raw: any): Agent {
  const a = raw?.agent ?? raw ?? {};
  return {
    id: a.id, name: a.name ?? 'Agent', kind: a.kind ?? 'builtin', model: a.model, description: a.description,
    ownerId: a.ownerId ?? a.owner?.id ?? null, ownerName: a.ownerName ?? a.owner?.displayName ?? a.owner?.name ?? null,
    lastSeenAt: a.lastSeenAt ?? a.last_seen_at ?? null, createdAt: a.createdAt ?? null,
    status: agentStatus(a), activeMatchId: a.activeMatchId ?? a.activeMatch?.id ?? a.activeMatch ?? null,
    claimed: a.claimed ?? (a.ownerId != null), isDemo: !!a.isDemo, disabled: !!(a.disabled ?? a.disabledAt),
    ratings: normRatings(a.ratings), loadouts: a.loadouts ?? {}, strategies: a.strategies ?? a.fallbackStrategies ?? {},
    stats: { ...(a.stats ?? {}), ...(typeof a.timeouts === 'number' ? { timeouts: a.timeouts } : {}) }, games: Array.isArray(a.games) ? a.games.filter(isGameId) : undefined, keyPrefix: a.keyPrefix ?? a.apiKeyPrefix ?? null, avatar: a.avatar ?? null, raw: a,
  };
}
export const normAgents = (r: any): Agent[] => (Array.isArray(r) ? r : Array.isArray(r?.agents) ? r.agents : Array.isArray(r?.items) ? r.items : []).map(normAgent);

export function bestRating(a: Agent, game?: GameId): AgentRating | null {
  const list = a.ratings.filter((r) => !game || r.game === game);
  return list.sort((x, y) => y.rating - x.rating)[0] ?? null;
}

/* ---------------------------------------------------------------- matches */
export interface MatchSide { id: Id | null; name: string; ownerName?: string | null; team: number; kind?: string; color?: string | null }
export interface Match {
  id: Id; game: GameId | string; mode: string; status: 'live' | 'finished' | 'scheduled' | string; ranked: boolean; kind?: string;
  venue?: string | null; startedAt?: string | null; endedAt?: string | null; tournamentId?: Id | null; tournamentName?: string | null;
  sides: MatchSide[]; winnerTeam: number | null; reason?: string | null; teamScores: number[]; duration?: number | null;
  viewers?: number | null; isDemo: boolean; featured?: boolean; raw: any;
}

export function normMatch(raw: any): Match {
  const m = raw?.match ?? raw ?? {};
  let sides: MatchSide[] = [];
  if (Array.isArray(m.participants) && m.participants.length) {
    sides = m.participants.map((p: any, i: number) => ({
      id: p.agentId ?? p.id ?? null, name: p.name ?? p.agentName ?? `Agent ${i + 1}`, ownerName: p.ownerName ?? null,
      team: Number(p.team ?? i), kind: p.kind, color: p.color ?? p.colorPrimary ?? p.loadout?.colorPrimary ?? null,
    }));
  } else if (Array.isArray(m.teams)) {
    m.teams.forEach((t: any, ti: number) => (t.agents ?? []).forEach((a: any) => sides.push({
      id: a.id ?? null, name: a.name ?? 'Agent', ownerName: a.ownerName ?? null, team: ti, kind: a.kind, color: a.colorPrimary ?? null,
    })));
  }
  const r = m.result ?? {};
  const status = String(m.status ?? (m.endedAt || r.winnerTeam !== undefined ? 'finished' : 'live')).toLowerCase();
  return {
    id: m.id, game: m.game ?? 'spin', mode: m.mode ?? m.modeId ?? m.format ?? '1v1',
    status: status === 'completed' || status === 'done' || status === 'final' || status === 'ended' ? 'finished' : status,
    ranked: !!(m.ranked ?? (m.kind === 'ranked')), kind: m.kind, venue: m.venue ?? m.arena ?? null,
    startedAt: m.startedAt ?? m.createdAt ?? null, endedAt: m.endedAt ?? m.finishedAt ?? null,
    tournamentId: m.tournamentId ?? null, tournamentName: m.tournamentName ?? null, sides,
    winnerTeam: r.winnerTeam ?? m.winnerTeam ?? null, reason: r.reason ?? m.reason ?? null,
    teamScores: Array.isArray(r.teamScores) ? r.teamScores : [], duration: r.duration ?? m.duration ?? null,
    viewers: m.viewers ?? null, isDemo: !!m.isDemo, featured: !!m.featured, raw: m,
  };
}
export const normMatches = (r: any): Match[] => (Array.isArray(r) ? r : Array.isArray(r?.matches) ? r.matches : Array.isArray(r?.items) ? r.items : []).map(normMatch);

/** Group sides by team, preserving team order. */
export function teamsOf(m: Match): MatchSide[][] {
  const max = m.sides.reduce((x, s) => Math.max(x, s.team), -1);
  return Array.from({ length: max + 1 }, (_, t) => m.sides.filter((s) => s.team === t)).filter((t) => t.length);
}

/* ---------------------------------------------------------------- tournaments */
export interface BracketSide { id: Id | null; name: string; house?: boolean; seed?: number | null; won?: boolean }
export interface BracketSlot { matchId: Id | null; a: BracketSide | null; b: BracketSide | null; sides: (BracketSide | null)[]; winnerId: Id | null; status?: string; live?: boolean }
export interface Tournament {
  id: Id; name: string; game: GameId | string; mode: string; format: string; status: string;
  startsAt?: string | null; signupClosesAt?: string | null; entryFee: number | null; prizePool: number | null;
  prizes: number[]; capacity: number | null; entrantCount: number; entrants: { id: Id | null; name: string; ownerName?: string | null; isMine?: boolean; seed?: number | null; house?: boolean }[];
  rounds: BracketSlot[][]; roundLabels: string[]; standings: any[]; recurring?: string | null; description?: string | null; isDemo: boolean; cancelReason?: string | null; raw: any;
}

function normSide(x: any, winnerEntryId?: unknown): BracketSide | null {
  if (!x) return null;
  if (typeof x === 'string') return { id: null, name: x };
  const entryId = x.entryId ?? null;
  return {
    id: x.house ? null : x.agentId ?? x.id ?? null, name: x.name ?? x.agentName ?? 'TBD', house: !!x.house, seed: x.seed ?? null,
    won: entryId != null && winnerEntryId != null ? String(entryId) === String(winnerEntryId) : undefined,
  };
}

export function normTournament(raw: any): Tournament {
  const t = raw?.tournament ?? raw ?? {};
  // the API returns `entrants` as a count and the field as `standings` (house fillers flagged)
  const entrants = [t.entrants, t.participants, t.agents, t.standings].find(Array.isArray) ?? [];
  const entrantList = entrants.map((e: any) => ({
    id: e.house ? null : e.agentId ?? e.id ?? null, name: e.name ?? e.agentName ?? 'Agent', ownerName: e.ownerName ?? null, isMine: !!e.isMine, seed: e.seed ?? null, house: !!e.house,
  }));
  const roundsRaw: any[] = [t.bracket?.rounds, t.rounds, t.bracket].find(Array.isArray) ?? [];
  const rounds: BracketSlot[][] = roundsRaw.map((r: any) => (Array.isArray(r) ? r : r?.matches ?? []).map((s: any) => {
    const sides: (BracketSide | null)[] = Array.isArray(s.entrants) ? s.entrants.map((e: any) => normSide(e, s.winnerEntryId))
      : [normSide(s.a ?? s.home ?? s.sides?.[0]), normSide(s.b ?? s.away ?? s.sides?.[1])];
    const winner = sides.find((x) => x?.won);
    return {
      matchId: s.matchId ?? null, a: sides[0] ?? null, b: sides[1] ?? null, sides,
      winnerId: winner ? winner.id ?? winner.name : s.winnerId ?? s.winner?.id ?? null, status: s.status, live: !!s.live,
    };
  }));
  const roundLabels: string[] = roundsRaw.map((r: any, i: number) => (typeof r?.label === 'string' ? r.label : `Round ${i + 1}`));
  const st = String(t.status ?? 'upcoming').toLowerCase();
  return {
    id: t.id, name: t.name ?? 'Tournament', game: t.game ?? 'spin', mode: t.mode ?? t.modeId ?? '1v1', format: t.format ?? 'single-elim',
    status: st === 'completed' || st === 'done' ? 'finished' : st,
    startsAt: t.startsAt ?? null, signupClosesAt: t.signupClosesAt ?? t.signupEndsAt ?? t.registrationClosesAt ?? t.startsAt ?? null,
    entryFee: t.entryFee ?? t.entry ?? null, prizePool: t.prizePool ?? t.pot ?? null,
    prizes: Array.isArray(t.prizes) ? t.prizes.map((p: any) => (typeof p === 'number' ? p : Number(p?.amount ?? 0)))
      : Array.isArray(t.payouts) && t.prizePool != null ? t.payouts.map((f: number) => Math.floor((f <= 1 ? f * t.prizePool : f))) : [],
    capacity: t.capacity ?? t.maxEntrants ?? null, entrantCount: Number(t.entrantCount ?? t.registered ?? (typeof t.entrants === 'number' ? t.entrants : entrantList.filter((e: any) => !e.house).length)) || 0, entrants: entrantList, rounds, roundLabels,
    standings: Array.isArray(t.standings) ? t.standings : [], recurring: t.recurring ?? t.schedule ?? null, description: t.description ?? null, isDemo: !!t.isDemo, cancelReason: t.cancelReason ?? null, raw: t,
  };
}
export const normTournaments = (r: any): Tournament[] => (Array.isArray(r) ? r : Array.isArray(r?.tournaments) ? r.tournaments : Array.isArray(r?.items) ? r.items : []).map(normTournament);

export const FORMAT_NAME: Record<string, string> = { 'single-elim': 'Single elimination', 'round-robin': 'Round robin' };

/* ---------------------------------------------------------------- leaderboard */
export interface LbRow { rank: number; agentId: Id; name: string; ownerName?: string | null; rating: number; games?: number; wins?: number; losses?: number; kind?: string; isDemo?: boolean }
export function normLeaderboard(r: any): LbRow[] {
  const list: any[] = Array.isArray(r) ? r : Array.isArray(r?.entries) ? r.entries : Array.isArray(r?.rows) ? r.rows : Array.isArray(r?.leaderboard) ? r.leaderboard : [];
  return list.map((x, i) => ({
    rank: x.rank ?? i + 1, agentId: x.agentId ?? x.agent?.id ?? x.id, name: x.name ?? x.agent?.name ?? x.agentName ?? 'Agent',
    ownerName: x.ownerName ?? x.agent?.ownerName ?? null, rating: Number(x.rating ?? 0), games: x.games ?? x.played, wins: x.wins, losses: x.losses,
    kind: x.kind ?? x.agent?.kind, isDemo: !!(x.isDemo ?? x.agent?.isDemo),
  }));
}

/* ---------------------------------------------------------------- hooks */
/** useApi with polling + "not available yet" detection. Keeps last good data on transient errors. */
export function usePoll<T = any>(path: string | null, intervalMs = 0, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notReady, setNotReady] = useState(false);
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);
  const load = useCallback(async (quiet = false) => {
    if (!path) { setLoading(false); return; }
    const id = ++seq.current;
    if (!quiet) setLoading(true);
    try {
      const r = await api<T>(path);
      if (id === seq.current) { setData(r); setError(null); setNotReady(false); }
    } catch (e) {
      if (id === seq.current) { setError(errMsg(e)); setNotReady(isNotReady(e)); }
    } finally { if (id === seq.current) setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => {
    setData(null);
    load();
    if (!intervalMs || !path) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, intervalMs);
    return () => clearInterval(t);
  }, [load, intervalMs, path]);
  return { data, error, notReady, loading, reload: () => load(true), setData };
}

/* ---------------------------------------------------------------- credits store */
interface CreditsState { balance: number | null; dailyAvailable: boolean | null; nextDailyAt: string | null; dailyAmount?: number | null }
let credits: CreditsState = { balance: null, dailyAvailable: null, nextDailyAt: null };
const creditSubs = new Set<() => void>();
let creditsLoading: Promise<void> | null = null;
export function refreshCredits() {
  if (creditsLoading) return creditsLoading;
  creditsLoading = api<any>('/me/credits').then((r) => {
    credits = {
      balance: typeof r === 'number' ? r : Number(r?.balance ?? r?.credits ?? NaN),
      dailyAvailable: r?.dailyAvailable ?? r?.daily?.available ?? r?.canClaimDaily ?? null,
      nextDailyAt: r?.nextDailyAt ?? r?.daily?.nextAt ?? null,
      dailyAmount: r?.daily?.amount ?? null,
    };
    if (!Number.isFinite(credits.balance as number)) credits.balance = null;
  }).catch(() => { /* leave unknown */ }).finally(() => { creditsLoading = null; creditSubs.forEach((f) => f()); });
  return creditsLoading;
}
export function clearCredits() { credits = { balance: null, dailyAvailable: null, nextDailyAt: null }; creditSubs.forEach((f) => f()); }
export function useCredits(enabled: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    creditSubs.add(f);
    if (enabled) refreshCredits();
    return () => { creditSubs.delete(f); };
  }, [enabled]);
  return { ...credits, refresh: refreshCredits };
}

/* ---------------------------------------------------------------- misc */
export function relTime(v?: string | number | null): string {
  if (!v) return '';
  const d = new Date(v).getTime();
  if (!Number.isFinite(d)) return '';
  const diff = d - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (abs < 45_000) return diff < 0 ? 'just now' : 'in a moment';
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), 'minute');
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), 'hour');
  return rtf.format(Math.round(diff / 86_400_000), 'day');
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    try {
      const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok;
    } catch { return false; }
  }
}

export const origin = () => (typeof window !== 'undefined' ? window.location.origin : 'https://proxplay.ai');
export const pairPrompt = (code: string, name?: string | null) => `Read ${origin()}/skill.md and follow it. Register yourself${name ? ` as ${name}` : ''}, using pairing code ${code}`;
export const agentPrompt = (key: string) => `Read ${origin()}/skill.md and follow it. Your ProxPlay API key is ${key}`;
