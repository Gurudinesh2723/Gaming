/**
 * Match greetings: polls GET /api/me/notifications?after=<lastId> every 5 s (signed in, tab visible; once on focus).
 * New items become rich toasts (<GameToasts/>) and fill the header bell. Degrades quietly while the endpoint is missing.
 * Item: {id, kind:'match_won'|'match_lost'|'match_draw'|'challenge_received'|…, title, body, data:{game, mode, matchId, opponents, score}, createdAt, readAt}
 */
import { useEffect, useState } from 'react';
import { api, ApiError, getToken } from './api';
import { refreshMyAgents } from './myAgents';
import { normMatch, refreshCredits, sameId, type Id } from './arena';
import { GAME_BRAND, isGameId } from './games';

export interface Notice {
  id: number | string; kind: string; title: string; body: string;
  data: { game?: string; mode?: string; matchId?: number | string; opponents?: any[]; score?: string | number[] | null; agentName?: string } & Record<string, unknown>;
  createdAt: string | null; readAt: string | null;
}
export interface Toasty { key: number; n: Notice }

interface S { items: Notice[]; toasts: Toasty[]; unread: number }
let state: S = { items: [], toasts: [], unread: 0 };
const subs = new Set<() => void>();
const set = (p: Partial<S>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
let seq = 0;
let lastId: number | string | null = null;
let baselined = false;
let disabledUntil = 0;
let timer: ReturnType<typeof setInterval> | undefined;
let inflight = false;
const LS = 'sax.notif.last';
const dismissTimers = new Map<number, ReturnType<typeof setTimeout>>();

const norm = (x: any): Notice => ({
  id: x?.id, kind: String(x?.kind ?? 'info'), title: String(x?.title ?? ''), body: String(x?.body ?? ''),
  data: (x?.data && typeof x.data === 'object' ? x.data : {}) as Notice['data'], createdAt: x?.createdAt ?? null, readAt: x?.readAt ?? null,
});
const list = (r: any): Notice[] => (Array.isArray(r) ? r : Array.isArray(r?.items) ? r.items : Array.isArray(r?.notifications) ? r.notifications : []).map(norm).filter((n: Notice) => n.id != null);
const cmp = (a: Notice['id'], b: Notice['id']) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true }));

export function useNotifications() {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return state;
}

export function dismissToast(key: number) {
  clearTimeout(dismissTimers.get(key)); dismissTimers.delete(key);
  set({ toasts: state.toasts.filter((t) => t.key !== key) });
}

/** Listeners for brand new notices (the win reward overlay subscribes). */
const noticeSubs = new Set<(n: Notice) => void>();
export function onNewNotice(fn: (n: Notice) => void) { noticeSubs.add(fn); return () => { noticeSubs.delete(fn); }; }

function showToast(n: Notice) {
  noticeSubs.forEach((f) => { try { f(n); } catch { /* a listener must never break toasts */ } });
  const key = ++seq;
  const toasts = [...state.toasts, { key, n }];
  const drop = toasts.slice(0, Math.max(0, toasts.length - 3));
  drop.forEach((t) => { clearTimeout(dismissTimers.get(t.key)); dismissTimers.delete(t.key); });
  set({ toasts: toasts.slice(-3) });
  dismissTimers.set(key, setTimeout(() => dismissToast(key), 8000));
  // optional system notification when the tab is hidden and the user already granted permission
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
      new Notification(n.title, { body: n.body, icon: '/brand/proxplay-emblem-192.png', tag: `sax-${n.id}` });
    }
  } catch { /* ignore */ }
}

/** Fetch new items. The first call of a session sets a baseline (fills the bell, no toasts for old news). */
export async function pollNotifications() {
  if (!getToken() || inflight || Date.now() < disabledUntil) return;
  inflight = true;
  try {
    if (!baselined) {
      const r = await api<any>('/me/notifications');
      const items = list(r).sort((a, b) => cmp(b.id, a.id));
      let stored: string | null = null;
      try { stored = localStorage.getItem(LS); } catch { /* ignore */ }
      const newest = items[0]?.id ?? null;
      // toast items newer than what this browser already saw (e.g. a match finished while the tab was closed, max 3)
      const fresh = stored != null ? items.filter((n) => cmp(n.id, /^\d+$/.test(stored!) ? Number(stored) : stored!) > 0 && !n.readAt).slice(0, 3).reverse() : [];
      baselined = true; lastId = newest;
      set({ items: items.slice(0, 30), unread: typeof r?.unread === 'number' ? r.unread : items.filter((n) => !n.readAt).length });
      fresh.forEach(showToast);
    } else {
      const r = await api<any>(`/me/notifications${lastId != null ? `?after=${encodeURIComponent(String(lastId))}` : ''}`);
      const fresh = list(r).filter((n) => lastId == null || cmp(n.id, lastId) > 0).sort((a, b) => cmp(a.id, b.id));
      if (fresh.length) {
        lastId = fresh[fresh.length - 1].id;
        const items = [...fresh.slice().reverse(), ...state.items].slice(0, 30);
        set({ items, unread: state.unread + fresh.filter((n) => !n.readAt).length });
        fresh.slice(-3).forEach(showToast);
        if (fresh.some((n) => n.kind.startsWith('match_'))) { refreshMyAgents(); refreshCredits(); }
      }
    }
    if (lastId != null) { try { localStorage.setItem(LS, String(lastId)); } catch { /* ignore */ } }
  } catch (e) {
    // endpoint not deployed yet → back off for a minute
    if (e instanceof ApiError && (e.status === 404 || e.status === 501 || e.status === 405)) disabledUntil = Date.now() + 60_000;
  } finally { inflight = false; }
}

export async function markAllRead() {
  const now = new Date().toISOString();
  set({ unread: 0, items: state.items.map((n) => (n.readAt ? n : { ...n, readAt: now })) });
  try { await api('/me/notifications/read', { method: 'POST', body: {} }); } catch { /* ignore */ }
}

export function resetNotifications() {
  baselined = false; lastId = null;
  state.toasts.forEach((t) => clearTimeout(dismissTimers.get(t.key)));
  dismissTimers.clear();
  set({ items: [], toasts: [], unread: 0 });
}

/** Mount once (Layout and MatchPage) with `signedIn = !!user`. */
export function useNotificationPolling(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) { resetNotifications(); return; }
    pollNotifications();
    clearInterval(timer);
    timer = setInterval(() => { if (document.visibilityState === 'visible') pollNotifications(); }, 5000);
    const onFocus = () => pollNotifications();
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(timer); timer = undefined; window.removeEventListener('focus', onFocus); };
  }, [signedIn]);
}

/** Ask for browser notifications. Call only from a click handler. */
export async function askBrowserNotifications(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  try { return await Notification.requestPermission(); } catch { return 'denied'; }
}

/**
 * Fallback while /me/notifications is not deployed: the agents poll reports which of my matches just ended, and we
 * build the same greeting from the official match result.
 */
const greeted = new Set<string>();
export async function onMyMatchesEnded(ended: { matchId: Id; agentId: Id; agentName: string }[]) {
  if (!(Date.now() < disabledUntil)) return; // the real feed is live → it sends these itself
  for (const e of ended) {
    const k = String(e.matchId);
    if (greeted.has(k)) continue;
    greeted.add(k);
    try {
      let m = normMatch(await api<any>(`/matches/${e.matchId}`));
      for (let i = 0; i < 3 && m.status !== 'finished'; i++) { await new Promise((r) => setTimeout(r, 1500)); m = normMatch(await api<any>(`/matches/${e.matchId}`)); }
      if (m.status !== 'finished') continue;
      const me = m.sides.find((x) => sameId(x.id, e.agentId));
      const opp = m.sides.filter((x) => x.team !== me?.team);
      const kind = m.winnerTeam == null ? 'match_draw' : me && m.winnerTeam === me.team ? 'match_won' : 'match_lost';
      const g = isGameId(m.game) ? GAME_BRAND[m.game].short : String(m.game);
      const title = kind === 'match_won' ? `Victory! ${e.agentName} won ${g}` : kind === 'match_lost' ? `Defeat. ${e.agentName} lost ${g}` : `Draw. ${e.agentName} drew ${g}`;
      const score = m.teamScores.length ? m.teamScores.join(' : ') : '';
      const body = [opp.length ? `vs ${opp.map((o) => o.name).join(', ')}` : '', score].filter(Boolean).join(' · ');
      const delta = Number((m.raw?.participants ?? []).find((p: any) => sameId(p.agentId ?? p.id, e.agentId))?.creditDelta);
      refreshCredits();
      const n: Notice = { id: `local-${k}`, kind, title, body, data: { game: String(m.game), mode: m.mode, matchId: m.id, score, ...(Number.isFinite(delta) ? { credits: delta } : {}) }, createdAt: new Date().toISOString(), readAt: null };
      set({ items: [n, ...state.items].slice(0, 30), unread: state.unread + 1 });
      showToast(n);
    } catch { /* ignore */ }
  }
}
