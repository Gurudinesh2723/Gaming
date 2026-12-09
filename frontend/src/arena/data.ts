/**
 * AI Arena data layer: API record types (defensive — server shapes per docs/CONTRACTS.md),
 * a small polling fetch hook and formatting helpers.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormatId, PresetId, StrategyConfig, TopClass, TopConfig, PolicySpec } from '@vortrix/sim';
import { api, ApiError } from '../lib/api';

// ---------- Records ----------
/** Server ids are integers; route params are strings. Compare with sameId, send with apiId. */
export type Id = string | number;
export const sameId = (a: Id | null | undefined, b: Id | null | undefined) => a != null && b != null && String(a) === String(b);
export const apiId = (x: Id): number | string => (/^\d+$/.test(String(x)) ? Number(x) : x);

export interface FormatRating { rating: number; games?: number; wins?: number; losses?: number; draws?: number; kos?: number }
export interface AgentRecord {
  id: Id;
  name: string;
  ownerId?: Id;
  ownerName?: string;
  top: TopConfig;
  strategy: StrategyConfig;
  version?: number;
  policy?: PolicySpec | { kind: string; version?: string };
  policyVersion?: string | null;
  rating?: number | null;
  ratings?: Partial<Record<FormatId, FormatRating | number>>;
  stats?: unknown;
  played?: number; wins?: number; losses?: number; draws?: number;
  disabled?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AgentAggregate {
  played: number; wins: number; losses: number; draws: number;
  eliminations: number; survivalRate: number; energyEff: number; winRate: number;
}

export interface AgentVersion {
  version: number; frozen?: boolean; createdAt?: string; top?: TopConfig; strategy?: StrategyConfig;
  policyVersion?: string | null; policy?: { kind: string; version?: string }; note?: string;
}

export interface MatchAgentRef { id: Id; name: string; ownerName?: string; preset?: PresetId; topClass?: TopClass; colorPrimary?: string }
export interface MatchSummary {
  id: Id;
  format: FormatId;
  arena?: string;
  createdAt?: string;
  kind?: string;
  teams: { name: string; agents: MatchAgentRef[] }[];
  result?: { winnerTeam: number | null; teamScores: number[]; reason: string; duration: number } | null;
  isDemo?: boolean;
  ratingChange?: { before: number; after: number; delta: number } | null;
}
export interface LiveMatch { id: Id; format: FormatId; startedAt?: string; teams: MatchSummary['teams'] }

export interface PoolRecord {
  id: Id; name: string; format: FormatId; kind: 'bracket' | 'round-robin' | string;
  status: string; entries: number; maxEntries: number; startsAt?: string | null; description?: string;
}

export interface TrainingProgress { episode: number; winRate: number; avgReward: number; energyEff: number; koRate: number }
export interface EvalNumbers { winRate?: number; avgReward?: number; koRate?: number; energyEff?: number; episodes?: number;[k: string]: unknown }
export interface TrainingJob {
  id: Id; agentId?: Id; agentName?: string; status: string; mode: string; episodes: number;
  progress: TrainingProgress[];
  eval?: { baselineBefore?: EvalNumbers | number; baselineAfter?: EvalNumbers | number; heldOutBefore?: EvalNumbers | number; heldOutAfter?: EvalNumbers | number; improved: boolean } | null;
  policyVersion?: string | null; error?: string | null; createdAt?: string; finishedAt?: string | null;
}

// ---------- Field helpers ----------
const ratingOf = (r: FormatRating | number | undefined) => (typeof r === 'number' ? r : r?.rating);
/** Rating for a format, or the best rating across formats. Null = unrated. */
export function agentRating(a: AgentRecord, format?: FormatId): number | null {
  if (format) { const v = ratingOf(a.ratings?.[format]); return typeof v === 'number' ? v : null; }
  const all = Object.values(a.ratings ?? {}).map(ratingOf).filter((v): v is number => typeof v === 'number');
  if (all.length) return Math.max(...all);
  return typeof a.rating === 'number' ? a.rating : null;
}
/** Ranked record summed across formats (from server ratings rows). */
export function agentAgg(a: AgentRecord): Partial<AgentAggregate> {
  const rows = Object.values(a.ratings ?? {}).filter((r): r is FormatRating => typeof r === 'object' && r != null);
  if (!rows.length) return { played: a.played, wins: a.wins, losses: a.losses, draws: a.draws };
  const sum = (k: keyof FormatRating) => rows.reduce((t, r) => t + (Number(r[k]) || 0), 0);
  const played = sum('games');
  return { played, wins: sum('wins'), losses: sum('losses'), draws: sum('draws'), eliminations: sum('kos'), winRate: played ? sum('wins') / played : undefined };
}
export function policyLabel(a: { policy?: { kind: string; version?: string }; policyVersion?: string | null; policyKind?: string }): string {
  if (a.policyVersion) return a.policyVersion;
  if (a.policy && a.policy.kind === 'mlp') return a.policy.version ? `MLP ${a.policy.version}` : 'Trained MLP';
  if (a.policyKind === 'mlp') return 'Trained MLP';
  return 'Rule-based';
}
/** Read a numeric metric whether eval entries are numbers or objects. */
export function evalNum(v: EvalNumbers | number | undefined, key = 'winRate'): number | null {
  if (v == null) return null;
  // A bare number is a win rate (the sim's TrainResult.eval shape) — never reuse it for other metrics.
  if (typeof v === 'number') return key === 'winRate' ? v : null;
  const n = v[key];
  return typeof n === 'number' ? n : null;
}

// ---------- Formatting ----------
export const fmtPct = (n: number | null | undefined, digits = 0) =>
  n == null || Number.isNaN(n) ? 'N/A' : `${(n <= 1 ? n * 100 : n).toFixed(digits)}%`;
export const fmtNum = (n: number | null | undefined, digits = 0) =>
  n == null || Number.isNaN(n) ? 'N/A' : n.toFixed(digits);
export function fmtDuration(sec: number | null | undefined) {
  if (sec == null) return 'N/A';
  const m = Math.floor(sec / 60); const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
export function fmtDate(iso?: string | null, withTime = true) {
  if (!iso) return 'N/A';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'N/A';
  return d.toLocaleString(undefined, withTime
    ? { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { year: 'numeric', month: 'short', day: 'numeric' });
}
export function relTime(iso?: string | null) {
  if (!iso) return '';
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (Number.isNaN(diff)) return '';
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}
export const REASON_LABEL: Record<string, string> = {
  'team-wipe': 'Team wipe', 'last-standing': 'Last standing', time: 'Time limit', draw: 'Draw',
};
export const CLASS_LABEL: Record<TopClass, string> = { attack: 'Attack', defense: 'Defense', stamina: 'Stamina', balance: 'Balance' };
export const titleCase = (s?: string | null) => (s ? s.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'N/A');

export function errMsg(e: unknown): string {
  if (e instanceof ApiError) return e.message || `Request failed (${e.status})`;
  if (e instanceof Error) return e.message;
  return 'Something went wrong';
}

// ---------- Fetch hook ----------
export interface ApiState<T> { data: T | null; error: string | null; status: number | null; loading: boolean; reload: () => void }

/** GET `path` (null = skip). Optional polling interval (ms) keeps data fresh without flashing loading state. */
export function useApi<T>(path: string | null, opts: { poll?: number } = {}): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(!!path);
  const [nonce, setNonce] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    if (!path) { setLoading(false); return; }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const id = ++seq.current;
    setLoading(true);
    const run = async (first: boolean) => {
      try {
        const r = await api<T>(path);
        if (!alive || id !== seq.current) return;
        setData(r); setError(null); setStatus(200);
      } catch (e) {
        if (!alive || id !== seq.current) return;
        if (first) setData(null);
        setError(errMsg(e)); setStatus(e instanceof ApiError ? e.status : null);
      } finally {
        if (alive && id === seq.current) {
          if (first) setLoading(false);
          if (opts.poll) timer = setTimeout(() => run(false), opts.poll);
        }
      }
    };
    run(true);
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [path, nonce, opts.poll]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { data, error, status, loading, reload };
}

/** Download a JSON blob as a file. */
export function downloadJson(filename: string, obj: unknown) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function poolStatusTone(s: string): 'blue' | 'gold' | 'orange' | 'neutral' | 'green' {
  if (s === 'open' || s === 'upcoming' || s === 'registration') return 'blue';
  if (s === 'running' || s === 'live') return 'orange';
  if (s === 'completed' || s === 'finished') return 'neutral';
  return 'neutral';
}
