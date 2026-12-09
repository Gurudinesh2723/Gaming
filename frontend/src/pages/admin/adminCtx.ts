import { createContext, useContext, useEffect } from 'react';
import { api } from '../../lib/api';
import { usePoll } from '../../lib/arena';

/**
 * Last good response per path for the console session, so revisiting a section paints instantly while it refreshes
 * (stale while revalidate). Heavy lists are also warmed in the background by the shell.
 */
const cache = new Map<string, unknown>();
export function prefetch(path: string) { if (!cache.has(path)) api(path).then((r) => cache.set(path, r)).catch(() => { /* ignore */ }); }
export function useCachedPoll<T = any>(path: string | null, intervalMs = 0) {
  const p = usePoll<T>(path, intervalMs);
  useEffect(() => { if (path && p.data != null) cache.set(path, p.data); }, [path, p.data]);
  const data = (p.data ?? (path ? (cache.get(path) as T | undefined) : undefined) ?? null) as T | null;
  return { ...p, data, loading: p.loading && data == null };
}

/** Live platform data fetched once by the console shell and shared with every section (no duplicate polling). */
export interface AdminData {
  summary: any | null;
  live: any | null;
  pulse: any | null;
  reload: () => void;
}
export const AdminCtx = createContext<AdminData>({ summary: null, live: null, pulse: null, reload: () => {} });
export const useAdminData = () => useContext(AdminCtx);

/** Things that need a human, derived from the summary + pulse. Shared by the shell badge and the Command Center list. */
export interface Attention { key: string; tone: 'bad' | 'warn' | 'info'; title: string; detail: string; section: string; params?: Record<string, string> }
export function attentionItems(s: any | null, pulse: any | null): Attention[] {
  if (!s) return [];
  const out: Attention[] = [];
  for (const x of s.health.services.filter((x: any) => !x.ok && !x.paused)) out.push({ key: `svc-${x.key}`, tone: 'bad', title: `${x.name} is not healthy`, detail: x.lastError ?? 'No heartbeat', section: 'settings' });
  if (s.matches.stuck > 0) out.push({ key: 'stuck', tone: 'bad', title: `${s.matches.stuck} match${s.matches.stuck === 1 ? '' : 'es'} running over 30 minutes`, detail: 'Abort or finalize so entries are settled', section: 'matches', params: { status: 'stuck' } });
  if (s.matches.failed24h > 0) out.push({ key: 'failed', tone: 'warn', title: `${s.matches.failed24h} failed match${s.matches.failed24h === 1 ? '' : 'es'} in 24 hours`, detail: 'Entries were refunded automatically', section: 'matches', params: { status: 'failed' } });
  if (pulse?.withdrawals?.pending > 0) out.push({ key: 'wd', tone: 'info', title: `${pulse.withdrawals.pending} withdrawal${pulse.withdrawals.pending === 1 ? '' : 's'} waiting`, detail: 'Review and pay from Treasury', section: 'wallet' });
  if (pulse?.withdrawals?.failed > 0) out.push({ key: 'wdf', tone: 'bad', title: `${pulse.withdrawals.failed} failed withdrawal${pulse.withdrawals.failed === 1 ? '' : 's'}`, detail: 'Needs a decision in Treasury', section: 'wallet' });
  if (pulse?.walletIssues > 0) out.push({ key: 'wi', tone: 'warn', title: `${pulse.walletIssues} open wallet issue${pulse.walletIssues === 1 ? '' : 's'}`, detail: 'Reconcile or resolve in Treasury', section: 'wallet' });
  if (s.house && !s.house.running && s.house.pause && s.house.pause !== 'disabled') out.push({ key: 'housepause', tone: s.house.pause === 'loss_cap' || s.house.pause === 'min_balance' ? 'bad' : 'warn', title: `${s.house.pauseText}`, detail: 'Players wait for a real opponent until it is switched on or the limit clears', section: 'house' });
  if (s.economy.house < 0) out.push({ key: 'house', tone: 'warn', title: 'House bank is below zero', detail: 'Bot matches are being funded from a deficit', section: 'economy' });
  if (s.ops.maintenance) out.push({ key: 'maint', tone: 'warn', title: 'Maintenance mode is on', detail: 'Players cannot start new matches', section: 'live' });
  return out;
}
