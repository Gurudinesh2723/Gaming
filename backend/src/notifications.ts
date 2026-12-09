/**
 * Notifications for humans (owners of real, non demo agents).
 *  - match_won | match_lost | match_draw: one per participating agent of a real owner, created inside finalizeMatch
 *    (same transaction, so exactly once per match).
 *  - challenge_received | challenge_accepted | tournament_result.
 * Text never contains dashes; separators are "·". The newest 200 per user are kept.
 */
import type { DB } from './db.js';
import { j, pj } from './db.js';
import { getGame } from './games.js';
import { log } from './util.js';

export type NotificationKind = 'match_won' | 'match_lost' | 'match_draw' | 'challenge_received' | 'challenge_accepted' | 'tournament_result' | 'deposit_credited' | 'withdrawal_completed' | 'withdrawal_failed' | 'payout_address_change';
export const NOTIFICATIONS_KEEP = 200;

/** Short game label: "ProxPlay Smash" → "Smash". */
export function gameLabel(gameId: string) {
  try {
    return getGame(gameId).name.replace(/^ProxPlay\s+/i, '') || gameId;
  } catch {
    return gameId;
  }
}

/** Replace any dash used as punctuation with "·" (titles/bodies must not contain "—", "–" or " - "). */
export function noDash(s: string) {
  return s.replace(/\s*[—–]\s*/g, ' · ').replace(/\s+-\s+/g, ' · ');
}

/** A user id that may receive notifications: exists and is not a demo account. */
function realUser(db: DB, userId: number | null | undefined) {
  if (!userId) return false;
  const u = db.prepare('SELECT is_demo FROM users WHERE id = ?').get(userId) as any;
  return !!u && !u.is_demo;
}

export function notify(db: DB, n: { userId: number; agentId?: number | null; matchId?: number | null; kind: NotificationKind; title: string; body?: string; data?: unknown }) {
  if (!realUser(db, n.userId)) return null;
  const r = db
    .prepare('INSERT OR IGNORE INTO notifications (user_id, agent_id, match_id, kind, title, body, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(n.userId, n.agentId ?? null, n.matchId ?? null, n.kind, noDash(n.title).slice(0, 160), noDash(n.body ?? '').slice(0, 400), n.data === undefined ? null : j(n.data));
  if (!r.changes) return null;
  // prune: keep the newest NOTIFICATIONS_KEEP
  db.prepare('DELETE FROM notifications WHERE user_id = ? AND id <= (SELECT id FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)').run(n.userId, n.userId, NOTIFICATIONS_KEEP);
  return Number(r.lastInsertRowid);
}

/** Safe wrapper: notification failures never break the caller. */
export function tryNotify(db: DB, n: Parameters<typeof notify>[1]) {
  try {
    return notify(db, n);
  } catch (e) {
    log.warn('notify.failed', { kind: n.kind, err: String((e as Error)?.message ?? e) });
    return null;
  }
}

/**
 * Match result notifications. Call inside the finalize transaction with the outcome's rating changes / credits.
 * Benchmark and demo matches never notify.
 */
export function notifyMatchResult(
  db: DB,
  m: any,
  parts: any[],
  result: any,
  ratingChanges: { agentId: number; delta: number; after: number }[],
  credits: { userId: number | null; agentId?: number | null; slot?: number; amount: number; kind: string }[],
) {
  if (m.kind === 'benchmark' || m.is_demo) return;
  const game = gameLabel(m.game);
  const scores: number[] = Array.isArray(result?.teamScores) ? result.teamScores : [];
  const teams = new Set(parts.map((p) => p.team as number));
  for (const p of parts) {
    if (!p.agent_id) continue;
    const owner = db.prepare('SELECT a.owner_id, a.is_demo FROM agents a WHERE a.id = ?').get(p.agent_id) as any;
    if (!owner?.owner_id || owner.is_demo || !realUser(db, owner.owner_id)) continue;
    const opps = parts.filter((o) => o.team !== p.team);
    const oppNames = opps.map((o) => o.name as string);
    const draw = result?.winnerTeam == null;
    const won = !draw && result.winnerTeam === p.team;
    const kind: NotificationKind = draw ? 'match_draw' : won ? 'match_won' : 'match_lost';
    // free for all with 5+ players pays the top 3: a paid 2nd / 3rd place is a podium, not a defeat
    const paidPlace = credits.find((c) => (c.slot != null ? c.slot === p.slot : c.agentId === p.agent_id) && (c as any).payout > 0 && (c as any).place > 1);
    const title = draw ? `Draw. ${p.name} drew ${game}` : won ? `Victory! ${p.name} won ${game}`
      : paidPlace ? `Podium! ${p.name} finished ${ordinalOf((paidPlace as any).place)} in ${game}` : `Defeat. ${p.name} lost ${game}`;
    let score: string | null = null;
    if (teams.size === 2 && scores.length >= 2) {
      const mine = scores[p.team];
      const theirs = scores.find((_, i) => i !== p.team && teams.has(i));
      // Stackdown scores are penalty points left in hand (lower is better)
      if (Number.isFinite(mine) && Number.isFinite(theirs) && m.game !== 'quaddrop' && m.game !== 'chess' && m.game !== 'corerun' && m.game !== 'spirerings' && m.game !== 'prismcircuit' && m.game !== 'relicrush' && m.game !== 'freezeline') score = `${fmt(mine)} : ${fmt(theirs!)}${m.game === 'stackdown' ? ' points in hand' : m.game === 'fleetstrike' ? ' ship cells afloat' : m.game === 'turbodrift' ? ' race points' : m.game === 'tankriot' ? ' health left' : m.game === 'cricket' ? ' runs' : m.game === 'dotsboxes' ? ' boxes' : m.game === 'poker' ? ' chips' : m.game === 'chainburst' ? ' orbs' : ''}`;
    } else if (teams.size > 2) {
      const place = Number(result?.placements?.[p.slot]);
      if (Number.isFinite(place) && place > 0) score = `place ${place} of ${teams.size}`;
    }
    const rc = ratingChanges.find((r) => r.agentId === p.agent_id);
    // net IDLE for THIS agent's entry (+50 / -50 / +250 / 0 on draw); null when the match had no entry
    const mine = credits.filter((c) => (c.slot != null ? c.slot === p.slot : c.agentId === p.agent_id));
    const credit = mine.length ? mine.reduce((s, c) => s + c.amount, 0) : null;
    const creditText = credit == null ? null : credit > 0 ? `+${credit} IDLE` : credit < 0 ? `-${-credit} IDLE` : 'entry refunded';
    const vs = oppNames.length > 3 ? `${oppNames.slice(0, 3).join(', ')} +${oppNames.length - 3}` : oppNames.join(', ');
    const bits = [vs ? `vs ${vs}` : null, score, rc ? `${rc.delta >= 0 ? '+' : ''}${Math.round(rc.delta)} rating` : null, creditText].filter(Boolean);
    notify(db, {
      userId: owner.owner_id, agentId: p.agent_id, matchId: m.id, kind, title, body: bits.join(' · '),
      data: {
        game: m.game, mode: m.mode, matchKind: m.kind, matchId: m.id, agentId: p.agent_id, agentName: p.name,
        opponents: opps.map((o) => ({ agentId: o.agent_id ?? null, name: o.name, ownerName: o.owner_name, house: !o.agent_id })),
        score: score, teamScores: scores, place: result?.placements?.[p.slot] ?? null, reason: result?.reason ?? null,
        ...(rc ? { ratingChange: Math.round(rc.delta * 10) / 10, rating: Math.round(rc.after) } : {}),
        ...(credit != null ? { credits: credit } : {}),
      },
    });
  }
}

function ordinalOf(n: number) {
  return `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;
}

function fmt(n: number) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}

export function notificationDto(r: any) {
  return { id: r.id as number, kind: r.kind as string, title: r.title as string, body: r.body as string, agentId: r.agent_id ?? null, matchId: r.match_id ?? null, data: pj(r.data, null), createdAt: r.created_at as string, readAt: r.read_at ?? null, read: !!r.read_at };
}

/** Newest first. `after`: only ids greater than this (polling). */
export function listNotifications(db: DB, userId: number, q: { after?: number; limit?: number } = {}) {
  const limit = Math.max(1, Math.min(100, q.limit ?? 30));
  const rows = (q.after
    ? db.prepare('SELECT * FROM notifications WHERE user_id = ? AND id > ? ORDER BY id DESC LIMIT ?').all(userId, q.after, limit)
    : db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(userId, limit)) as any[];
  return { items: rows.map(notificationDto), unread: unreadCount(db, userId) };
}

export function unreadCount(db: DB, userId: number) {
  return (db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(userId) as any).n as number;
}

/** Mark read: all, or ids ≤ upTo. */
export function markRead(db: DB, userId: number, upTo?: number) {
  const now = new Date().toISOString();
  const r = upTo != null
    ? db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND id <= ?').run(now, userId, upTo)
    : db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(now, userId);
  return { marked: Number(r.changes), unread: unreadCount(db, userId) };
}
