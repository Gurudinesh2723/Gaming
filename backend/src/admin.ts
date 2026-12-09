/**
 * Admin console API (mounted at /api/admin behind requireRole('admin')).
 *
 * Overview KPIs + daily series, users (search, profile, ban, role, credits, sessions), agents (moderation, keys,
 * autoplay), matches (browse, abort, finalize), live ops (maintenance, autoplay, broadcasts, announcement),
 * economy (circulation, house bank, ledgers), tournaments, audit log and read-only platform settings.
 * Every write is audited. Runtime switches persist in the `settings` table and survive restarts.
 */
import { isAgentAccountEmail } from './accountDomains.js';
import fs from 'node:fs';
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { DB } from './db.js';
import { audit, isPg, pj, tx } from './db.js';
import { userOf } from './auth.js';
import { loadAgentRow } from './agents.js';
import { applyCredit, commissionPct, CREDITS, ENTRY_FEE_AC, houseBalance, joiningBonus, maxAgentsPerUser, payoutSplitPct, retireAdminCredits, setCommissionPct, setEntryFee, setJoiningBonus, setMaxAgentsPerUser, setPayoutSplitPct } from './credits.js';
import { getPolicy } from './wallet/policy.js';
import { withdrawalDto } from './wallet/withdrawals.js';
import { applyBonusReversal, planBonusReversal } from './finance/bonusReversal.js';
import { adminTransactions, agentTransactions, chainTransactions, clusterOf } from './feeds.js';
import { agentAggregates, type AgentAggregate, agentDto, agentForm, agentStatus, avatarOf, ratingsOf } from './agents.js';
import { allGames } from './games.js';
import { PLAY_KINDS } from './playerInsights.js';
import { parsePeriod, transactionsOverview } from './txOverview.js';
import { finalizeMatch, markFailed, matchSummary } from './matches.js';
import { CASUAL_HOUSE_AFTER_MS, RANKED_HOUSE_AFTER_MS } from './matchmaker.js';
import { AUTOPLAY_HOUSE_AFTER_MS, FAST_HOUSE_AFTER_MS } from './autoplay.js';
import type { Autoplay } from './autoplay.js';
import type { Matchmaker } from './matchmaker.js';
import type { Showcase } from './showcase.js';
import type { Backups } from './prod.js';
import { HOUSE_DEFAULTS, MAX_COUNT, type HouseControl } from './houseAgents.js';
import type { Services } from './routes.js';
import { h, HttpError, intParam, notFound, parse } from './util.js';

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const lim = (v: unknown, def = 50, max = 200) => Math.max(1, Math.min(max, Number(v) || def));
const likeOf = (q: string) => `%${q.replace(/[%_!]/g, (c) => '!' + c)}%`;

// ------------------------------------------------------------------------------------------------ runtime ops

export interface OpsState { maintenance: boolean; autoplay: boolean; showcase: boolean }
export interface Announcement { text: string; tone: 'info' | 'success' | 'warning'; active: boolean; updatedAt: string | null }

/** Runtime switches (persisted). Applied to the live services on boot and on every change. */
export class Ops {
  state: OpsState = { maintenance: false, autoplay: true, showcase: true };
  announcement: Announcement = { text: '', tone: 'info', active: false, updatedAt: null };
  constructor(private db: DB, private mm: Matchmaker, private autoplay: Autoplay, private showcase: Showcase) {
    this.state = { ...this.state, ...pj<Partial<OpsState>>(this.get('ops'), {}) };
    this.announcement = { ...this.announcement, ...pj<Partial<Announcement>>(this.get('announcement'), {}) };
    this.apply();
  }
  private get(key: string): string | null {
    return ((this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as any)?.value as string) ?? null;
  }
  private put(key: string, value: unknown) {
    this.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(key, JSON.stringify(value));
  }
  private apply() {
    this.mm.paused = this.state.maintenance;
    this.autoplay.paused = this.state.maintenance || !this.state.autoplay;
    this.showcase.paused = this.state.maintenance || !this.state.showcase;
  }
  set(patch: Partial<OpsState>) {
    this.state = { ...this.state, ...patch };
    this.put('ops', this.state);
    this.apply();
    return this.state;
  }
  setAnnouncement(a: Omit<Announcement, 'updatedAt'>) {
    this.announcement = { ...a, updatedAt: new Date().toISOString() };
    this.put('announcement', this.announcement);
    return this.announcement;
  }
  publicSite() {
    const a = this.announcement;
    return {
      maintenance: this.state.maintenance,
      announcement: a.active && a.text.trim() ? { text: a.text, tone: a.tone, id: a.updatedAt } : null,
    };
  }
}

// ------------------------------------------------------------------------------------------------ helpers

interface AdminServices extends Services { autoplay: Autoplay; ops: Ops; backups: Backups | null; house: HouseControl }

function count(db: DB, sql: string, ...args: any[]): number {
  return Number((db.prepare(sql).get(...args) as any)?.n ?? 0);
}

/** Wins / matches for many agents at once (finished matches only). */
function agentRecord(db: DB, ids: number[]) {
  const out = new Map<number, { matches: number; wins: number }>();
  if (!ids.length) return out;
  const rows = db
    .prepare(
      `SELECT mp.agent_id id, COUNT(*) matches,
              SUM(CASE WHEN m.winner_team = mp.team THEN 1 ELSE 0 END) wins
       FROM match_participants mp JOIN matches m ON m.id = mp.match_id
       WHERE m.status = 'done' AND mp.agent_id IN (${ids.map(() => '?').join(',')}) GROUP BY mp.agent_id`,
    )
    .all(...ids) as any[];
  for (const r of rows) out.set(r.id, { matches: r.matches, wins: r.wins ?? 0 });
  return out;
}

function matchRow(db: DB, m: any) {
  const s = matchSummary(db, m);
  const pot = s.participants.reduce((a, p) => a + (p.entryFee ?? 0), 0);
  const ms = m.started_at && m.ended_at ? Date.parse(m.ended_at) - Date.parse(m.started_at) : null;
  return {
    id: s.id, game: s.game, mode: s.mode, kind: s.kind, status: s.status, venue: s.venue, isDemo: s.isDemo, tournamentId: s.tournamentId,
    createdAt: s.createdAt, startedAt: s.startedAt, endedAt: s.endedAt, durationMs: ms, error: m.error ?? null, finalized: !!m.finalized, pot,
    winnerTeam: s.result?.winnerTeam ?? null, reason: s.result?.reason ?? null,
    participants: s.participants.map((p) => ({ slot: p.slot, team: p.team, kind: p.kind, agentId: p.agentId, name: p.name, ownerName: p.ownerName, creditDelta: p.creditDelta, timeouts: p.timeouts, missed: p.missed })),
  };
}

function userRow(u: any) {
  return {
    id: u.id, email: u.email, displayName: u.display_name, role: u.role, credits: u.credits, isDemo: !!u.is_demo, city: u.city ?? null,
    createdAt: u.created_at, bannedAt: u.banned_at ?? null, banReason: u.ban_reason ?? null,
    agents: u.agents ?? undefined, matches: u.matches ?? undefined, lastLoginAt: u.last_login ?? null, lastPlayedAt: u.last_played ?? null,
  };
}

const USER_STATS = `
  (SELECT COUNT(*) FROM agents a WHERE a.owner_id = u.id AND a.deleted_at IS NULL) agents,
  (SELECT COUNT(DISTINCT mp.match_id) FROM match_participants mp WHERE mp.owner_id = u.id) matches,
  (SELECT MAX(s.created_at) FROM sessions s WHERE s.user_id = u.id) last_login,
  (SELECT MAX(m.created_at) FROM match_participants mp JOIN matches m ON m.id = mp.match_id WHERE mp.owner_id = u.id) last_played`;

// ------------------------------------------------------------------------------------------------ router

export function adminRouter(s: AdminServices) {
  const { db, orch, mm, tournaments, showcase, autoplay, ops, backups, house } = s;
  const r = Router();
  const actor = (req: Request) => userOf(req).id;

  // ---------------------------------------------------------------- overview
  r.get('/summary', h((_req, res) => {
    const now = Date.now();
    const d1 = iso(now - DAY), d7 = iso(now - 7 * DAY), d30 = iso(now - 30 * DAY);
    const sumTx = (kind: string, since?: string) =>
      count(db, `SELECT COALESCE(SUM(t.amount),0) n FROM credit_tx t JOIN users u ON u.id = t.user_id WHERE u.is_demo = 0 AND t.kind = ? ${since ? 'AND t.created_at >= ?' : ''}`, ...(since ? [kind, since] : [kind]));
    const houseSince = (since: string) => count(db, 'SELECT COALESCE(SUM(amount),0) n FROM house_ledger WHERE created_at >= ?', since);
    const active = (since: string) =>
      count(db, `SELECT COUNT(*) n FROM (
        SELECT s.user_id id FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.is_demo = 0 AND s.created_at >= ?
        UNION SELECT mp.owner_id FROM matches m CROSS JOIN match_participants mp ON mp.match_id = m.id JOIN users u ON u.id = mp.owner_id
          WHERE m.created_at >= ? AND mp.owner_id IS NOT NULL AND u.is_demo = 0)`, since, since);
    // one pass over finished matches for every game's counters
    const per = new Map((db.prepare(
      `SELECT game, COUNT(*) total, SUM(created_at >= ?) week, SUM(created_at >= ?) today FROM matches
       WHERE status = 'done' AND kind != 'benchmark' GROUP BY game`).all(d7, d1) as any[]).map((r) => [r.game as string, r]));
    const queued = new Map((db.prepare("SELECT game, COUNT(*) n FROM queue_tickets WHERE status = 'waiting' GROUP BY game").all() as any[]).map((r) => [r.game as string, r.n as number]));
    const games = allGames().map((g) => ({
      id: g.id, name: g.name,
      live: [...orch.live.values()].filter((l) => l.game.id === g.id).length,
      today: per.get(g.id)?.today ?? 0, week: per.get(g.id)?.week ?? 0, total: per.get(g.id)?.total ?? 0,
      queued: queued.get(g.id) ?? 0,
    }));
    const dbBytes = isPg(db)
      ? count(db, 'SELECT pg_database_size(current_database()) n')
      : count(db, 'SELECT page_count n FROM pragma_page_count()') * count(db, 'SELECT page_size n FROM pragma_page_size()');
    const backupFiles = backups?.list() ?? [];
    const mem = process.memoryUsage();
    const hs = house.status();
    res.json({
      house: { running: hs.running, pause: hs.pause, pauseText: hs.pauseText, active: hs.active, busy: hs.busy },
      users: {
        total: count(db, 'SELECT COUNT(*) n FROM users WHERE is_demo = 0'),
        demo: count(db, 'SELECT COUNT(*) n FROM users WHERE is_demo = 1'),
        new24h: count(db, 'SELECT COUNT(*) n FROM users WHERE is_demo = 0 AND created_at >= ?', d1),
        new7d: count(db, 'SELECT COUNT(*) n FROM users WHERE is_demo = 0 AND created_at >= ?', d7),
        active24h: active(d1), active7d: active(d7), active30d: active(d30),
        banned: count(db, 'SELECT COUNT(*) n FROM users WHERE banned_at IS NOT NULL'),
        admins: count(db, "SELECT COUNT(*) n FROM users WHERE role = 'admin'"),
      },
      agents: {
        total: count(db, 'SELECT COUNT(*) n FROM agents WHERE deleted_at IS NULL AND is_demo = 0'),
        demo: count(db, 'SELECT COUNT(*) n FROM agents WHERE deleted_at IS NULL AND is_demo = 1'),
        connected: count(db, "SELECT COUNT(*) n FROM agents WHERE deleted_at IS NULL AND is_demo = 0 AND kind = 'external'"),
        noCode: count(db, "SELECT COUNT(*) n FROM agents WHERE deleted_at IS NULL AND is_demo = 0 AND kind = 'builtin'"),
        unclaimed: count(db, 'SELECT COUNT(*) n FROM agents WHERE deleted_at IS NULL AND owner_id IS NULL'),
        suspended: count(db, 'SELECT COUNT(*) n FROM agents WHERE deleted_at IS NULL AND disabled != 0'),
        online: count(db, "SELECT COUNT(*) n FROM agents WHERE deleted_at IS NULL AND kind = 'external' AND last_seen_at >= ?", iso(now - 5 * 60_000)),
        new24h: count(db, 'SELECT COUNT(*) n FROM agents WHERE deleted_at IS NULL AND is_demo = 0 AND created_at >= ?', d1),
      },
      matches: {
        live: orch.live.size,
        today: count(db, "SELECT COUNT(*) n FROM matches WHERE status = 'done' AND kind != 'benchmark' AND created_at >= ?", d1),
        week: count(db, "SELECT COUNT(*) n FROM matches WHERE status = 'done' AND kind != 'benchmark' AND created_at >= ?", d7),
        total: count(db, "SELECT COUNT(*) n FROM matches WHERE status = 'done' AND kind != 'benchmark'"),
        failed24h: count(db, "SELECT COUNT(*) n FROM matches WHERE status = 'failed' AND created_at >= ?", d1),
        stuck: count(db, "SELECT COUNT(*) n FROM matches WHERE status IN ('pending','live') AND created_at < ?", iso(now - 30 * 60_000)),
        queued: mm.depth(),
      },
      economy: {
        circulation: count(db, 'SELECT COALESCE(SUM(credits),0) n FROM users WHERE is_demo = 0'),
        demoCirculation: count(db, 'SELECT COALESCE(SUM(credits),0) n FROM users WHERE is_demo = 1'),
        house: houseBalance(db),
        houseNet24h: houseSince(d1),
        houseNet7d: houseSince(d7),
        entries24h: -sumTx('match_entry', d1),
        payouts24h: sumTx('match_payout', d1),
        adjust7d: sumTx('admin_adjust', d7),
        lowBalanceUsers: count(db, 'SELECT COUNT(*) n FROM users WHERE is_demo = 0 AND credits < ?', ENTRY_FEE_AC),
      },
      games,
      health: {
        uptimeSec: Math.round(process.uptime()),
        node: process.version,
        memoryMb: Math.round(mem.rss / 1048576),
        heapMb: Math.round(mem.heapUsed / 1048576),
        dbMb: Math.round((dbBytes / 1048576) * 10) / 10,
        services: [
          { key: 'matchmaker', name: 'Matchmaker', ok: !mm.lastError && !!mm.lastTickAt && now - mm.lastTickAt < 10_000, paused: mm.paused, lastBeat: mm.lastTickAt ? iso(mm.lastTickAt) : null, lastError: mm.lastError, detail: `${mm.depth()} waiting` },
          { key: 'engine', name: 'Match engine', ok: true, paused: false, lastBeat: null, lastError: orch.status().lastError ?? null, detail: `${orch.live.size} running · ${orch.status().totalRun} since start` },
          { key: 'autoplay', name: 'Autoplay', ok: !autoplay.lastError, paused: autoplay.paused || !autoplay.enabled, lastBeat: autoplay.lastTickAt ? iso(autoplay.lastTickAt) : null, lastError: autoplay.lastError, detail: `${autoplay.inFlight()} of ${autoplay.max} in flight` },
          { key: 'showcase', name: 'House broadcasts', ok: true, paused: showcase.paused || !showcase.enabled, lastBeat: null, lastError: null, detail: `${showcase.maxConcurrent} at a time` },
          { key: 'tournaments', name: 'Tournament scheduler', ok: !tournaments.lastError, paused: false, lastBeat: null, lastError: tournaments.lastError ?? null, detail: `new cup every ${tournaments.everyMin} min` },
          { key: 'backups', name: 'Backups', ok: !!backups, paused: !backups, lastBeat: backupFiles.length ? backupMtime(backups!, backupFiles.at(-1)!) : null, lastError: null, detail: backups ? `${backupFiles.length} on disk` : 'not configured' },
        ],
      },
      ops: ops.state,
      backupEnabled: !!backups,
      serverTime: iso(now),
    });
  }));

  /** Command center feed: what needs attention and what just happened (real accounts only; demo traffic is filtered out). */
  r.get('/pulse', h((_req, res) => {
    const now = Date.now();
    const d1 = iso(now - DAY);
    const safe = <T,>(fn: () => T, fallback: T): T => { try { return fn(); } catch { return fallback; } };
    const activity = (db.prepare("SELECT a.*, u.display_name actor_name, u.role actor_role FROM audit_log a JOIN users u ON u.id = a.actor_id WHERE u.role = 'admin' ORDER BY a.id DESC LIMIT 14").all() as any[]).map(auditRow);
    const signups = (db.prepare("SELECT id, display_name, email, created_at FROM users WHERE is_demo = 0 AND role != 'admin' ORDER BY id DESC LIMIT 8").all() as any[])
      .map((u) => ({ id: u.id, name: u.display_name, email: u.email, createdAt: u.created_at }));
    const recent = (db.prepare("SELECT * FROM matches WHERE status = 'done' AND kind != 'benchmark' AND is_demo = 0 ORDER BY id DESC LIMIT 8").all() as any[]).map((m) => matchRow(db, m));
    const failed = (db.prepare("SELECT * FROM matches WHERE status = 'failed' AND created_at >= ? ORDER BY id DESC LIMIT 5").all(d1) as any[]).map((m) => matchRow(db, m));
    const withdrawals = safe(() => ({
      pending: count(db, "SELECT COUNT(*) n FROM withdrawals WHERE status IN ('pending','processing','manual_review','reconciliation_required')"),
      failed: count(db, "SELECT COUNT(*) n FROM withdrawals WHERE status = 'failed'"),
    }), { pending: 0, failed: 0 });
    const walletIssues = safe(() => count(db, "SELECT COUNT(*) n FROM wallet_issues WHERE status = 'open'"), 0);
    const topAgents = (db.prepare(
      `SELECT a.id, a.name, a.kind, u.display_name owner,
              COUNT(*) matches, SUM(CASE WHEN m.winner_team = mp.team THEN 1 ELSE 0 END) wins
       FROM match_participants mp JOIN matches m ON m.id = mp.match_id JOIN agents a ON a.id = mp.agent_id LEFT JOIN users u ON u.id = a.owner_id
       WHERE m.status = 'done' AND m.created_at >= ? AND a.is_demo = 0 GROUP BY a.id, u.display_name ORDER BY wins DESC, matches DESC LIMIT 6`).all(iso(now - 7 * DAY)) as any[])
      .map((a) => ({ id: a.id, name: a.name, kind: a.kind, owner: a.owner ?? null, matches: a.matches, wins: a.wins ?? 0 }));
    res.json({ activity, signups, recent, failed, withdrawals, walletIssues, topAgents, serverTime: iso(now) });
  }));

  r.get('/series', h((req, res) => {
    const days = Math.max(7, Math.min(90, Number(req.query.days) || 30));
    const start = new Date(Date.now() - (days - 1) * DAY).toISOString().slice(0, 10);
    const byDay = (sql: string, ...args: any[]) => new Map((db.prepare(sql).all(start, ...args) as any[]).map((r) => [r.d as string, Number(r.n)]));
    const signups = byDay('SELECT substr(created_at,1,10) d, COUNT(*) n FROM users WHERE is_demo = 0 AND created_at >= ? GROUP BY d');
    const matches = byDay("SELECT substr(created_at,1,10) d, COUNT(*) n FROM matches WHERE status = 'done' AND kind != 'benchmark' AND created_at >= ? GROUP BY d");
    const entries = byDay("SELECT substr(t.created_at,1,10) d, -SUM(t.amount) n FROM credit_tx t JOIN users u ON u.id = t.user_id WHERE u.is_demo = 0 AND t.kind = 'match_entry' AND t.created_at >= ? GROUP BY d");
    const house = byDay('SELECT substr(created_at,1,10) d, SUM(amount) n FROM house_ledger WHERE created_at >= ? GROUP BY d');
    const agents = byDay('SELECT substr(created_at,1,10) d, COUNT(*) n FROM agents WHERE is_demo = 0 AND created_at >= ? GROUP BY d');
    const players = byDay(`SELECT substr(m.created_at,1,10) d, COUNT(DISTINCT mp.owner_id) n FROM match_participants mp JOIN matches m ON m.id = mp.match_id
                           JOIN users u ON u.id = mp.owner_id WHERE u.is_demo = 0 AND m.created_at >= ? GROUP BY d`);
    const byGame = db.prepare("SELECT substr(created_at,1,10) d, game, COUNT(*) n FROM matches WHERE status = 'done' AND kind != 'benchmark' AND created_at >= ? GROUP BY d, game").all(start) as any[];
    const out = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(Date.parse(start) + i * DAY).toISOString().slice(0, 10);
      const games: Record<string, number> = {};
      for (const r of byGame) if (r.d === d) games[r.game] = r.n;
      out.push({ day: d, signups: signups.get(d) ?? 0, agents: agents.get(d) ?? 0, matches: matches.get(d) ?? 0, players: players.get(d) ?? 0, entries: entries.get(d) ?? 0, houseNet: house.get(d) ?? 0, games });
    }
    res.json({ days: out });
  }));

  // ---------------------------------------------------------------- users
  r.get('/users', h((req, res) => {
    const q = str(req.query.search);
    const show = str(req.query.show) ?? 'real';
    const where: string[] = [];
    const args: any[] = [];
    if (show === 'real') where.push('u.is_demo = 0');
    else if (show === 'demo') where.push('u.is_demo = 1');
    else if (show === 'banned') where.push('u.banned_at IS NOT NULL');
    else if (show === 'admins') where.push("u.role = 'admin'");
    if (q) {
      where.push("(u.display_name LIKE ? ESCAPE '!' OR u.email LIKE ? ESCAPE '!' OR CAST(u.id AS TEXT) = ?)");
      args.push(likeOf(q), likeOf(q), q);
    }
    const sorts: Record<string, string> = { newest: 'u.id DESC', oldest: 'u.id ASC', credits: 'u.credits DESC', active: 'last_played IS NULL, last_played DESC', name: 'u.display_name COLLATE NOCASE ASC' };
    const order = sorts[String(req.query.sort)] ?? sorts.newest;
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = count(db, `SELECT COUNT(*) n FROM users u ${w}`, ...args);
    const limit = lim(req.query.limit, 50, 200);
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const rows = db.prepare(`SELECT u.*, ${USER_STATS} FROM users u ${w} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, limit, offset) as any[];
    res.json({ total, offset, limit, users: rows.map(userRow) });
  }));

  r.get('/users/:id', h((req, res) => {
    const id = intParam(req.params.id);
    const u = db.prepare(`SELECT u.*, ${USER_STATS} FROM users u WHERE u.id = ?`).get(id) as any;
    if (!u) throw notFound('User not found');
    const agents = db.prepare('SELECT * FROM agents WHERE owner_id = ? AND deleted_at IS NULL ORDER BY id DESC').all(id) as any[];
    const rec = agentRecord(db, agents.map((a) => a.id));
    const tx = db.prepare('SELECT * FROM credit_tx WHERE user_id = ? ORDER BY id DESC LIMIT 60').all(id) as any[];
    const byKind = db.prepare('SELECT kind, COUNT(*) c, SUM(amount) s FROM credit_tx WHERE user_id = ? GROUP BY kind ORDER BY ABS(SUM(amount)) DESC').all(id) as any[];
    const matches = db.prepare('SELECT m.* FROM matches m WHERE m.id IN (SELECT match_id FROM match_participants WHERE owner_id = ?) ORDER BY m.id DESC LIMIT 25').all(id) as any[];
    const record = db.prepare(
      `SELECT COUNT(*) played, SUM(CASE WHEN m.winner_team = mp.team THEN 1 ELSE 0 END) wins,
              SUM(CASE WHEN m.winner_team IS NULL THEN 1 ELSE 0 END) draws,
              (SELECT COALESCE(SUM(t.amount), 0) FROM credit_tx t WHERE t.user_id = ? AND t.kind IN (${PLAY_KINDS.map((k) => `'${k}'`).join(',')})) net
       FROM match_participants mp JOIN matches m ON m.id = mp.match_id WHERE mp.owner_id = ? AND m.status = 'done'`).get(id, id) as any;
    const sessions = db.prepare('SELECT COUNT(*) n, MAX(created_at) last FROM sessions WHERE user_id = ? AND revoked = 0 AND expires_at > ?').get(id, Date.now()) as any;
    const auditRows = db.prepare("SELECT a.*, u.display_name actor_name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id WHERE (a.entity = 'user' AND a.entity_id = ?) OR a.actor_id = ? ORDER BY a.id DESC LIMIT 30").all(String(id), id) as any[];
    let withdrawals: any[] = [];
    try { withdrawals = (db.prepare('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50').all(id) as any[]).map((w) => withdrawalDto(w, true)); } catch { /* wallet tables not created yet */ }
    res.json({
      user: userRow(u),
      record: { played: record?.played ?? 0, wins: record?.wins ?? 0, draws: record?.draws ?? 0, losses: Math.max(0, (record?.played ?? 0) - (record?.wins ?? 0) - (record?.draws ?? 0)), net: record?.net ?? 0 },
      sessions: { active: sessions?.n ?? 0, lastAt: sessions?.last ?? null },
      agents: agents.map((a) => ({ id: a.id, name: a.name, kind: a.kind, disabled: a.disabled, autoplay: !!a.autoplay, lastSeenAt: a.last_seen_at, createdAt: a.created_at, keyPrefix: a.api_key_prefix, ...(rec.get(a.id) ?? { matches: 0, wins: 0 }) })),
      creditsByKind: byKind.map((k) => ({ kind: k.kind, count: k.c, sum: k.s })),
      transactions: tx.map(txRow),
      matches: matches.map((m) => matchRow(db, m)),
      audit: auditRows.map(auditRow),
      withdrawals,
      account: { emailSignIn: !isAgentAccountEmail(String(u.email)) && u.password_hash !== '!', maxAgents: maxAgentsPerUser(db) },
    });
  }));

  const loadUser = (id: number) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
    if (!u) throw notFound('User not found');
    return u;
  };

  r.post('/users/:id/ban', h((req, res) => {
    const id = intParam(req.params.id);
    const b = parse(z.object({ reason: z.string().trim().min(3, 'Give a reason (3+ characters)').max(300) }), req.body ?? {});
    const u = loadUser(id);
    if (id === actor(req)) throw new HttpError(400, 'You cannot suspend your own account', 'SELF');
    if (u.role === 'admin') throw new HttpError(400, 'Remove admin access before suspending this account', 'IS_ADMIN');
    const agentIds = (db.prepare('SELECT id FROM agents WHERE owner_id = ? AND disabled = 0 AND deleted_at IS NULL').all(id) as any[]).map((a) => a.id as number);
    tx(db, () => {
      db.prepare("UPDATE users SET banned_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), ban_reason = ? WHERE id = ?").run(b.reason, id);
      db.prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ?').run(id);
      db.prepare('UPDATE agents SET disabled = 2 WHERE owner_id = ? AND disabled = 0 AND deleted_at IS NULL').run(id);
      audit(db, actor(req), 'user.ban', 'user', id, { reason: b.reason, agents: agentIds });
    });
    for (const a of agentIds) mm.cancelForAgent(a);
    res.json(userRow(loadUser(id)));
  }));
  r.post('/users/:id/unban', h((req, res) => {
    const id = intParam(req.params.id);
    loadUser(id);
    tx(db, () => {
      db.prepare('UPDATE users SET banned_at = NULL, ban_reason = NULL WHERE id = ?').run(id);
      db.prepare('UPDATE agents SET disabled = 0 WHERE owner_id = ? AND disabled = 2').run(id);
      audit(db, actor(req), 'user.unban', 'user', id);
    });
    res.json(userRow(loadUser(id)));
  }));
  r.post('/users/:id/role', h((req, res) => {
    const id = intParam(req.params.id);
    const b = parse(z.object({ role: z.enum(['user', 'admin']) }), req.body ?? {});
    const u = loadUser(id);
    if (id === actor(req)) throw new HttpError(400, 'You cannot change your own role', 'SELF');
    if (u.banned_at && b.role === 'admin') throw new HttpError(400, 'Restore the account before making it an admin', 'BANNED');
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(b.role, id);
    if (b.role === 'admin') retireAdminCredits(db, id);
    audit(db, actor(req), b.role === 'admin' ? 'user.promote' : 'user.demote', 'user', id, { from: u.role, to: b.role });
    res.json(userRow(loadUser(id)));
  }));
  r.post('/users/:id/sessions/revoke', h((req, res) => {
    const id = intParam(req.params.id);
    loadUser(id);
    const n = Number(db.prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ? AND revoked = 0').run(id).changes);
    audit(db, actor(req), 'user.signout', 'user', id, { sessions: n });
    res.json({ revoked: n });
  }));
  r.post('/credits', h((req, res) => {
    const b = parse(z.object({ userId: z.number().int(), amount: z.number().int().min(-100000).max(100000).refine((n) => n !== 0, 'Amount cannot be zero'), memo: z.string().trim().min(3, 'Add a short note (3+ characters)').max(200) }), req.body);
    const u = loadUser(b.userId);
    if (u.role === 'admin') throw new HttpError(400, 'Admin accounts hold no credits', 'ADMIN_NO_CREDITS');
    if (u.credits + b.amount < 0) throw new HttpError(400, `That would take the balance below zero (current ${u.credits} IDLE)`, 'NEGATIVE_BALANCE');
    const out = applyCredit(db, b.userId, b.amount, 'admin_adjust', `admin:${actor(req)}:${Date.now()}:${b.userId}`, b.memo);
    audit(db, actor(req), 'credits.adjust', 'user', b.userId, { amount: b.amount, memo: b.memo });
    res.json(out);
  }));

  // ---------------------------------------------------------------- agents
  const PLAYING = "EXISTS (SELECT 1 FROM match_participants p JOIN matches m ON m.id = p.match_id WHERE p.agent_id = a.id AND m.status IN ('pending','live'))";
  const SEARCHING = "EXISTS (SELECT 1 FROM queue_tickets qt WHERE qt.status = 'waiting' AND EXISTS (SELECT 1 FROM json_each(qt.agent_ids) WHERE value = a.id))";
  const ownerOf = (a: any) => (a.owner_id ? { id: a.owner_id, displayName: a.owner_name ?? null, email: a.owner_email ?? null, banned: !!a.owner_banned, credits: a.owner_credits ?? 0, createdAt: a.owner_created ?? null } : null);
  r.get('/agents', h((req, res) => {
    const q = str(req.query.q) ?? str(req.query.search);
    const filter = str(req.query.filter) ?? 'all';
    const status = str(req.query.status);
    const sort = str(req.query.sort);
    const ownerId = Number(req.query.owner) || null;
    const where = ['a.deleted_at IS NULL'];
    const args: any[] = [];
    if (filter === 'connected') where.push("a.kind = 'external'");
    else if (filter === 'nocode') where.push("a.kind = 'builtin' AND a.is_demo = 0");
    else if (filter === 'house') where.push('a.is_demo = 1');
    else if (filter === 'suspended') where.push('a.disabled != 0');
    else if (filter === 'unclaimed') where.push('a.owner_id IS NULL');
    else if (filter === 'online') (where.push("a.kind = 'external' AND a.last_seen_at >= ?"), args.push(iso(Date.now() - 5 * 60_000)));
    if (ownerId) (where.push('a.owner_id = ?'), args.push(ownerId));
    const stale = iso(Date.now() - 120_000);
    const offline = "(a.kind = 'external' AND (a.last_seen_at IS NULL OR a.last_seen_at < ?))";
    if (status === 'disabled') where.push('a.disabled != 0');
    else if (status === 'playing') where.push(PLAYING);
    else if (status === 'searching') where.push(`NOT ${PLAYING} AND ${SEARCHING}`);
    else if (status === 'offline') (where.push(`NOT ${PLAYING} AND NOT ${SEARCHING} AND ${offline}`), args.push(stale));
    else if (status === 'idle') (where.push(`NOT ${PLAYING} AND NOT ${SEARCHING} AND NOT ${offline}`), args.push(stale));
    if (q) {
      where.push("(a.name LIKE ? ESCAPE '!' OR u.display_name LIKE ? ESCAPE '!' OR u.email LIKE ? ESCAPE '!' OR CAST(a.id AS TEXT) = ? OR a.api_key_prefix LIKE ? ESCAPE '!' OR EXISTS (SELECT 1 FROM wallets w WHERE w.agent_id = a.id AND w.address = ?))");
      args.push(likeOf(q), likeOf(q), likeOf(q), q, likeOf(q), q);
    }
    const w = `WHERE ${where.join(' AND ')}`;
    const total = count(db, `SELECT COUNT(*) n FROM agents a LEFT JOIN users u ON u.id = a.owner_id ${w}`, ...args);
    const limit = lim(req.query.limit, 50, 200);
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const SEL = 'SELECT a.*, u.display_name owner_name, u.email owner_email, u.banned_at owner_banned, u.credits owner_credits, u.created_at owner_created FROM agents a LEFT JOIN users u ON u.id = a.owner_id';
    const SORTS: Record<string, (a: any, g: any) => number | string> = {
      rating: (_a, g) => g.bestRating ?? -1, matches: (_a, g) => g.matchesPlayed, wins: (_a, g) => g.wins, winRate: (_a, g) => g.winRate, netIdle: (_a, g) => g.netIdle,
      lastActive: (a, g) => ([a.last_seen_at, g.lastMatchAt].filter(Boolean) as string[]).sort().pop() ?? '', created: (a) => a.created_at, name: (a) => String(a.name).toLowerCase(), deposits: (_a, g) => g.depositsTotal,
    };
    let rows: any[];
    let agg: Map<number, AgentAggregate>;
    if (sort && SORTS[sort]) {
      const all = db.prepare(`${SEL} ${w}`).all(...args) as any[];
      agg = agentAggregates(db);
      const key = SORTS[sort];
      const dir = (str(req.query.order) ?? (sort === 'name' ? 'asc' : 'desc')) === 'asc' ? 1 : -1;
      const empty = { bestRating: null, matchesPlayed: 0, wins: 0, winRate: 0, netIdle: 0, lastMatchAt: null, depositsTotal: 0 };
      all.sort((x, y) => {
        const kx = key(x, agg.get(x.id) ?? empty), ky = key(y, agg.get(y.id) ?? empty);
        return (kx < ky ? -1 : kx > ky ? 1 : 0) * dir || y.id - x.id;
      });
      rows = all.slice(offset, offset + limit);
    } else {
      rows = db.prepare(`${SEL} ${w} ORDER BY a.id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset) as any[];
      agg = agentAggregates(db, rows.map((a) => a.id));
    }
    const live = new Set<number>();
    for (const lm of orch.live.values()) for (const p of lm.participants as any[]) if (p.agentId) live.add(p.agentId);
    // last 8 outcomes per agent, newest first, in one windowed query
    const formOf = agentForm(db, rows.map((a) => a.id), 8);
    res.json({
      total, offset, limit,
      counts: { suspended: count(db, 'SELECT COUNT(*) n FROM agents WHERE deleted_at IS NULL AND disabled != 0') },
      agents: rows.map((a) => {
        const g = agg.get(a.id);
        return {
          id: a.id, name: a.name, kind: a.kind, model: a.model ?? null, isDemo: !!a.is_demo, ownerId: a.owner_id ?? null, ownerName: a.owner_name ?? null, ownerEmail: a.owner_email ?? null,
          ownerBanned: !!a.owner_banned, disabled: a.disabled, autoplay: !!a.autoplay, lastSeenAt: a.last_seen_at ?? null, keyPrefix: a.api_key_prefix ?? null, keyCreatedAt: a.key_created_at ?? null,
          timeouts: a.timeouts ?? 0, createdAt: a.created_at, playing: live.has(a.id), matches: g?.matchesPlayed ?? 0, wins: g?.wins ?? 0,
          avatar: avatarOf(a), owner: ownerOf(a), rating: g?.bestRating ?? null, matchesPlayed: g?.matchesPlayed ?? 0, losses: g?.losses ?? 0, draws: g?.draws ?? 0, winRate: g?.winRate ?? 0,
          netIdle: g?.netIdle ?? 0, lastActiveAt: ([a.last_seen_at, g?.lastMatchAt].filter(Boolean) as string[]).sort().pop() ?? null,
          status: agentStatus(db, a).status, form: formOf.get(a.id) ?? [], ownerBalance: a.owner_credits ?? null, suspended: !!a.disabled, walletAddress: g?.walletAddress ?? null, depositsTotal: g?.depositsTotal ?? 0,
        };
      }),
    });
  }));
  r.get('/agents/:id', h((req, res) => {
    const id = intParam(req.params.id);
    const row = loadAgentRow(db, id, { includeDeleted: true });
    const o = row.owner_id ? (db.prepare('SELECT id, display_name owner_name, email owner_email, banned_at owner_banned, credits owner_credits, created_at owner_created FROM users WHERE id = ?').get(row.owner_id) as any) : null;
    const g = agentAggregates(db, [id]).get(id);
    const agent = agentDto(db, row, { viewerId: actor(req), viewerRole: 'admin', aggregate: g });
    const matches = (db.prepare('SELECT m.id, m.game, m.mode, m.kind, m.status, m.created_at, m.result, mp.team, mp.credit_delta FROM match_participants mp JOIN matches m ON m.id = mp.match_id WHERE mp.agent_id = ? ORDER BY m.id DESC LIMIT 20').all(id) as any[]).map((m) => {
      const win = pj<any>(m.result, null)?.winnerTeam;
      return { id: m.id, game: m.game, mode: m.mode, kind: m.kind, status: m.status, createdAt: m.created_at, creditDelta: m.credit_delta ?? null, outcome: m.status !== 'done' ? null : win == null ? 'draw' : win === m.team ? 'win' : 'loss' };
    });
    const wallet = db.prepare('SELECT address, created_at FROM wallets WHERE agent_id = ?').get(id) as any;
    res.json({
      agent, owner: o ? ownerOf({ ...o, owner_id: o.id }) : null, ratings: ratingsOf(db, id), bestRating: g?.bestRating ?? null,
      matches, transactions: agentTransactions(db, id, 30),
      wallet: wallet ? { address: wallet.address, createdAt: wallet.created_at, depositsTotal: g?.depositsTotal ?? 0 } : null,
      chainTransactions: chainTransactions(db, { agentId: id, limit: 50 }).items, cluster: clusterOf(),
    });
  }));
  const setDisabled = (req: Request, id: number, on: boolean, reason?: string) => {
    const a = loadAgentRow(db, id);
    if (!on && a.disabled === 2) throw new HttpError(400, 'This agent is parked because its owner is suspended. Restore the owner instead.', 'OWNER_BANNED');
    db.prepare('UPDATE agents SET disabled = ? WHERE id = ?').run(on ? 1 : 0, id);
    if (on) mm.cancelForAgent(id);
    audit(db, actor(req), on ? 'agent.disable' : 'agent.enable', 'agent', id, { name: a.name, ...(reason ? { reason } : {}) });
    return { id, disabled: on ? 1 : 0 };
  };
  r.post('/agents/:id/disable', h((req, res) => {
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : undefined;
    if (reason && reason.length > 200) throw new HttpError(400, 'Reason must be at most 200 characters', 'VALIDATION_ERROR');
    res.json(setDisabled(req, intParam(req.params.id), req.body?.disabled !== false, reason));
  }));
  r.post('/agents/:id/enable', h((req, res) => res.json(setDisabled(req, intParam(req.params.id), false))));
  r.post('/agents/:id/autoplay', h((req, res) => {
    const id = intParam(req.params.id);
    const b = parse(z.object({ autoplay: z.boolean() }), req.body ?? {});
    const a = loadAgentRow(db, id);
    db.prepare('UPDATE agents SET autoplay = ? WHERE id = ?').run(b.autoplay ? 1 : 0, id);
    if (!b.autoplay) db.prepare("UPDATE queue_tickets SET status = 'cancelled' WHERE status = 'waiting' AND origin = 'autoplay' AND EXISTS (SELECT 1 FROM json_each(agent_ids) WHERE value = ?)").run(id);
    audit(db, actor(req), b.autoplay ? 'agent.autoplay.on' : 'agent.autoplay.off', 'agent', id, { name: a.name });
    res.json({ id, autoplay: b.autoplay });
  }));
  r.post('/agents/:id/revoke-key', h((req, res) => {
    const id = intParam(req.params.id);
    const a = loadAgentRow(db, id);
    if (a.kind !== 'external' || !a.api_key_hash) throw new HttpError(400, 'This agent has no active API key', 'NO_KEY');
    db.prepare('UPDATE agents SET api_key_hash = NULL, api_key_prefix = NULL WHERE id = ?').run(id);
    mm.cancelForAgent(id);
    audit(db, actor(req), 'agent.key.revoke', 'agent', id, { name: a.name, prefix: a.api_key_prefix });
    res.json({ id, revoked: true });
  }));

  // ---------------------------------------------------------------- matches
  r.get('/matches', h((req, res) => {
    const where = ["m.kind != 'benchmark'"];
    const args: any[] = [];
    const status = str(req.query.status);
    if (status && ['pending', 'live', 'done', 'failed'].includes(status)) (where.push('m.status = ?'), args.push(status));
    if (status === 'stuck') (where.push("m.status IN ('pending','live') AND m.created_at < ?"), args.push(iso(Date.now() - 30 * 60_000)));
    const game = str(req.query.game);
    if (game) (where.push('m.game = ?'), args.push(game));
    const kind = str(req.query.kind);
    if (kind) (where.push('m.kind = ?'), args.push(kind));
    if (req.query.real === '1') where.push('m.is_demo = 0');
    const before = Number(req.query.before);
    if (before) (where.push('m.id < ?'), args.push(before));
    const q = str(req.query.search);
    if (q) {
      where.push("(CAST(m.id AS TEXT) = ? OR EXISTS (SELECT 1 FROM match_participants mp WHERE mp.match_id = m.id AND (mp.name LIKE ? ESCAPE '!' OR mp.owner_name LIKE ? ESCAPE '!' OR CAST(mp.agent_id AS TEXT) = ?)))");
      args.push(q, likeOf(q), likeOf(q), q);
    }
    const limit = lim(req.query.limit, 40, 100);
    const rows = db.prepare(`SELECT m.* FROM matches m WHERE ${where.join(' AND ')} ORDER BY m.id DESC LIMIT ?`).all(...args, limit + 1) as any[];
    res.json({ matches: rows.slice(0, limit).map((m) => ({ ...matchRow(db, m), running: orch.live.has(m.id) })), nextBefore: rows.length > limit ? rows[limit - 1].id : null });
  }));
  r.post('/matches/:id/abort', h((req, res) => {
    const id = intParam(req.params.id);
    const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(id) as any;
    if (!m) throw notFound('Match not found');
    if (m.status === 'done' || m.status === 'failed') throw new HttpError(400, `Match #${id} has already ended`, 'ENDED');
    const reason = 'Aborted by admin';
    if (!orch.abort(id, reason)) markFailed(db, id, reason);
    audit(db, actor(req), 'match.abort', 'match', id, { game: m.game, kind: m.kind });
    res.json(matchRow(db, db.prepare('SELECT * FROM matches WHERE id = ?').get(id)));
  }));
  r.post('/matches/:id/finalize', h((req, res) => {
    const id = intParam(req.params.id);
    const out = finalizeMatch(db, id);
    audit(db, actor(req), 'match.finalize', 'match', id);
    res.json(out);
  }));

  // ---------------------------------------------------------------- house agents (the platform's own opponents)
  const houseView = () => {
    const day = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
    const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
    return { ...house.status(), roster: house.roster(), today: house.breakdown(day), week: house.breakdown(week), defaults: HOUSE_DEFAULTS, maxCount: MAX_COUNT };
  };
  r.get('/house', h((_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(houseView());
  }));
  r.put('/house', h((req, res) => {
    const b = parse(
      z.object({
        enabled: z.boolean().optional(),
        count: z.number().int().min(0).max(MAX_COUNT).optional(),
        dailyLossCap: z.number().int().min(0).max(1_000_000_000).optional(),
        minBalance: z.number().int().min(-1_000_000_000).max(1_000_000_000).nullable().optional(),
      }),
      req.body ?? {},
    );
    house.update(b, actor(req));
    res.json(houseView());
  }));
  r.patch('/house/agents/:id', h((req, res) => {
    const b = parse(z.object({ name: z.string().max(80) }), req.body ?? {});
    res.json(house.rename(intParam(req.params.id), b.name, actor(req)));
  }));

  // ---------------------------------------------------------------- live ops
  r.get('/live', h((_req, res) => {
    const tickets = db.prepare("SELECT * FROM queue_tickets WHERE status = 'waiting' ORDER BY created_at_ms").all() as any[];
    const names = new Map<number, string>();
    const ids = [...new Set(tickets.flatMap((t) => pj<number[]>(t.agent_ids, [])))];
    if (ids.length) for (const a of db.prepare(`SELECT id, name FROM agents WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) as any[]) names.set(a.id, a.name);
    res.json({
      ops: ops.state,
      announcement: ops.announcement,
      live: orch.list().map((l) => ({ ...l, participants: (l.participants as any[]).map((p) => ({ name: p.name, ownerName: p.ownerName, kind: p.kind, team: p.team })) })),
      queue: tickets.map((t) => ({ id: t.id, game: t.game, mode: t.mode, ranked: !!t.ranked, origin: t.origin ?? 'manual', waitingMs: Date.now() - t.created_at_ms, agents: pj<number[]>(t.agent_ids, []).map((id) => ({ id, name: names.get(id) ?? `Agent ${id}` })) })),
    });
  }));
  r.post('/ops', h((req, res) => {
    const b = parse(z.object({ maintenance: z.boolean().optional(), autoplay: z.boolean().optional(), showcase: z.boolean().optional() }), req.body ?? {});
    const before = { ...ops.state };
    const state = ops.set(b);
    audit(db, actor(req), 'ops.update', 'platform', null, { before, after: state });
    res.json(state);
  }));
  r.put('/announcement', h((req, res) => {
    const b = parse(z.object({ text: z.string().trim().max(240), tone: z.enum(['info', 'success', 'warning']).default('info'), active: z.boolean() }), req.body ?? {});
    if (b.active && b.text.length < 3) throw new HttpError(400, 'Write the announcement first (3+ characters)', 'VALIDATION_ERROR');
    const a = ops.setAnnouncement(b);
    audit(db, actor(req), b.active ? 'announcement.publish' : 'announcement.hide', 'platform', null, { text: b.text, tone: b.tone });
    res.json(a);
  }));
  r.post('/broadcast', h((req, res) => {
    const b = parse(z.object({ game: z.string().default('spin'), mode: z.string().optional() }), req.body ?? {});
    if (ops.state.maintenance) throw new HttpError(503, 'Turn off maintenance mode first', 'MAINTENANCE');
    const matchId = showcase.startOne(b.game, b.mode);
    audit(db, actor(req), 'broadcast.start', 'match', matchId, b);
    res.status(201).json({ matchId });
  }));

  // ---------------------------------------------------------------- economy
  r.get('/economy', h((_req, res) => {
    const now = Date.now();
    const kinds = (since?: string) =>
      (db.prepare(`SELECT t.kind, COUNT(*) c, SUM(t.amount) s FROM credit_tx t JOIN users u ON u.id = t.user_id WHERE u.is_demo = 0 ${since ? 'AND t.created_at >= ?' : ''} GROUP BY t.kind ORDER BY ABS(SUM(t.amount)) DESC`).all(...(since ? [since] : [])) as any[])
        .map((k) => ({ kind: k.kind, count: k.c, sum: k.s }));
    const houseKinds = (since?: string) =>
      (db.prepare(`SELECT kind, COUNT(*) c, SUM(amount) s FROM house_ledger ${since ? 'WHERE created_at >= ?' : ''} GROUP BY kind ORDER BY ABS(SUM(amount)) DESC`).all(...(since ? [since] : [])) as any[])
        .map((k) => ({ kind: k.kind, count: k.c, sum: k.s }));
    const top = db.prepare(`SELECT u.*, ${USER_STATS} FROM users u WHERE u.is_demo = 0 ORDER BY u.credits DESC LIMIT 10`).all() as any[];
    const dist = db.prepare(`SELECT CASE WHEN credits < 50 THEN 'Under 50' WHEN credits < 1000 THEN '50 to 999' WHEN credits < 5000 THEN '1,000 to 4,999'
      WHEN credits < 10000 THEN '5,000 to 9,999' ELSE '10,000 and up' END b, COUNT(*) n, MIN(credits) lo FROM users WHERE is_demo = 0 GROUP BY b ORDER BY lo`).all() as any[];
    res.json({
      circulation: count(db, 'SELECT COALESCE(SUM(credits),0) n FROM users WHERE is_demo = 0'),
      house: houseBalance(db),
      users: count(db, 'SELECT COUNT(*) n FROM users WHERE is_demo = 0'),
      kinds: { day: kinds(iso(now - DAY)), week: kinds(iso(now - 7 * DAY)), all: kinds() },
      houseKinds: { day: houseKinds(iso(now - DAY)), week: houseKinds(iso(now - 7 * DAY)), all: houseKinds() },
      topBalances: top.map(userRow),
      distribution: dist.map((d) => ({ bucket: d.b, users: d.n })),
    });
  }));
  r.get('/ledger', h((req, res) => {
    const source = req.query.source === 'house' ? 'house' : 'users';
    const limit = lim(req.query.limit, 50, 200);
    const before = Number(req.query.before);
    const kind = str(req.query.kind);
    const where: string[] = [];
    const args: any[] = [];
    if (kind) (where.push('t.kind = ?'), args.push(kind));
    if (before) (where.push('t.id < ?'), args.push(before));
    if (source === 'users') {
      const userId = Number(req.query.userId);
      if (userId) (where.push('t.user_id = ?'), args.push(userId));
      const q = str(req.query.search);
      if (q) (where.push("(u.display_name LIKE ? ESCAPE '!' OR u.email LIKE ? ESCAPE '!' OR t.memo LIKE ? ESCAPE '!' OR t.ref = ?)"), args.push(likeOf(q), likeOf(q), likeOf(q), q));
      const rows = db.prepare(`SELECT t.*, u.display_name user_name, u.email user_email FROM credit_tx t JOIN users u ON u.id = t.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.id DESC LIMIT ?`).all(...args, limit + 1) as any[];
      res.json({ source, rows: rows.slice(0, limit).map((t) => ({ ...txRow(t), userId: t.user_id, userName: t.user_name, userEmail: t.user_email })), nextBefore: rows.length > limit ? rows[limit - 1].id : null, kinds: distinctKinds(db, 'credit_tx') });
    } else {
      const q = str(req.query.search);
      if (q) (where.push("(t.memo LIKE ? ESCAPE '!' OR t.ref = ?)"), args.push(likeOf(q), q));
      const rows = db.prepare(`SELECT t.* FROM house_ledger t ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.id DESC LIMIT ?`).all(...args, limit + 1) as any[];
      res.json({ source, rows: rows.slice(0, limit).map(txRow), nextBefore: rows.length > limit ? rows[limit - 1].id : null, kinds: distinctKinds(db, 'house_ledger') });
    }
  }));

  // ---------------------------------------------------------------- merged transactions feed
  r.get('/transactions/overview', h((req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json(transactionsOverview(db, parsePeriod(req.query.period))); }));
  r.get('/transactions', h((req, res) => res.json(adminTransactions(db, req.query as Record<string, unknown>))));

  // ---------------------------------------------------------------- tournaments
  r.post('/tournaments', h((req, res) => {
    const b = parse(z.object({ game: z.string(), mode: z.string(), name: z.string().trim().min(3).max(80), description: z.string().max(500).optional(), format: z.enum(['single-elim', 'round-robin']), entryFee: z.number().int().min(0).max(1000).optional(), houseSubsidy: z.number().int().min(0).max(10000).optional(), maxEntrants: z.number().int().min(2).max(64).optional(), capacity: z.number().int().min(2).max(64).optional(), minEntrants: z.number().int().min(2).max(64).optional(), startsAt: z.string().optional() }), req.body);
    // startsAt defaults to now + the sign up window; `capacity` is accepted as an alias of maxEntrants
    const startsAt = b.startsAt ?? new Date(Date.now() + tournaments.signupMin * 60_000).toISOString();
    if (Number.isNaN(Date.parse(startsAt))) throw new HttpError(400, 'startsAt must be an ISO date', 'VALIDATION_ERROR');
    const { capacity, ...rest } = b;
    const maxEntrants = b.maxEntrants ?? capacity;
    if (b.minEntrants && maxEntrants && b.minEntrants > maxEntrants) throw new HttpError(400, 'Minimum entrants cannot exceed the maximum', 'VALIDATION_ERROR');
    const id = tournaments.create({ ...rest, maxEntrants, startsAt: new Date(startsAt).toISOString() });
    audit(db, actor(req), 'tournament.create', 'tournament', id, b);
    res.status(201).json(tournaments.detail(id));
  }));
  r.post('/tournaments/:id/start', h((req, res) => {
    const id = intParam(req.params.id);
    tournaments.begin(id);
    audit(db, actor(req), 'tournament.start', 'tournament', id);
    res.json(tournaments.detail(id));
  }));
  r.post('/tournaments/:id/cancel', h((req, res) => {
    const id = intParam(req.params.id);
    tournaments.cancel(id, 'cancelled by admin');
    audit(db, actor(req), 'tournament.cancel', 'tournament', id);
    res.json(tournaments.detail(id));
  }));

  // ---------------------------------------------------------------- audit
  r.get('/audit', h((req, res) => {
    const limit = lim(req.query.limit, 50, 200);
    const where: string[] = [];
    const args: any[] = [];
    const before = Number(req.query.before);
    if (before) (where.push('a.id < ?'), args.push(before));
    if (req.query.scope === 'admin') where.push("u.role = 'admin'");
    const q = str(req.query.search);
    if (q) (where.push("(a.action LIKE ? ESCAPE '!' OR u.display_name LIKE ? ESCAPE '!' OR a.entity_id = ? OR a.data LIKE ? ESCAPE '!')"), args.push(likeOf(q), likeOf(q), q, likeOf(q)));
    const rows = db.prepare(`SELECT a.*, u.display_name actor_name, u.role actor_role FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT ?`).all(...args, limit + 1) as any[];
    res.json({ rows: rows.slice(0, limit).map(auditRow), nextBefore: rows.length > limit ? rows[limit - 1].id : null });
  }));

  // ---------------------------------------------------------------- joining bonus (the only bonus; fixed by the admin)
  r.put('/settings/joining-bonus', h((req, res) => {
    const amount = Number((req.body ?? {}).amount);
    const before = joiningBonus(db);
    setJoiningBonus(db, amount);
    audit(db, actor(req), 'settings.joining_bonus', 'settings', 'economy.joiningBonus', { before, after: amount });
    res.json({ amount });
  }));

  // ---------------------------------------------------------------- agents per account (one email account, many agents)
  r.put('/settings/max-agents', h((req, res) => {
    const before = maxAgentsPerUser(db);
    const max = setMaxAgentsPerUser(db, Number((req.body ?? {}).max));
    audit(db, actor(req), 'settings.max_agents', 'settings', 'accounts.maxAgents', { before, after: max });
    res.json({ maxAgentsPerUser: max, before });
  }));

  // Bring owners who joined under a higher bonus down to the current one: preview (no writes), then apply what was previewed.
  const reversalTarget = (v: unknown) => {
    const t = v == null || v === '' ? joiningBonus(db) : Number(v);
    if (!Number.isInteger(t) || t < 0 || t > 1_000_000) throw new HttpError(400, 'Target must be a whole number between 0 and 1,000,000', 'VALIDATION_ERROR');
    return t;
  };
  r.get('/settings/joining-bonus/reversal', h((req, res) => {
    res.json(planBonusReversal(db, reversalTarget(req.query.target)));
  }));
  r.post('/settings/joining-bonus/reversal', h((req, res) => {
    const b = req.body ?? {};
    const target = reversalTarget(b.target);
    const expected = Number(b.expectedTotal);
    if (b.confirm !== true || !Number.isInteger(expected) || expected < 0) throw new HttpError(400, 'Preview first, then confirm with the total shown in the preview', 'VALIDATION_ERROR');
    const by = actor(req);
    const out = applyBonusReversal(db, target, expected, (userId, data) => audit(db, by, 'credits.joining_bonus_reversal', 'user', userId, data));
    if (!out.applied) throw new HttpError(409, 'Balances changed since the preview. Review the new preview and confirm again.', 'PREVIEW_STALE', { plan: out.plan });
    audit(db, by, 'settings.joining_bonus_reversal', 'settings', 'economy.joiningBonus', { target, owners: out.owners, removed: out.removed, skipped: out.skipped.length });
    res.json(out);
  }));

  // ---------------------------------------------------------------- commission and economy settings
  const commissionStats = () => {
    const today = iso(Date.now()).slice(0, 10);
    const q = (extra: string, ...a: any[]) => Number((db.prepare(`SELECT COALESCE(SUM(amount),0) s FROM house_ledger WHERE kind = 'house_commission' ${extra}`).get(...a) as any).s);
    return { total: q(''), today: q('AND substr(created_at, 1, 10) = ?', today) };
  };
  r.get('/settings/economy', h((_req, res) => {
    const c = commissionStats();
    res.json({ commissionPct: commissionPct(db), payoutSplitPct: payoutSplitPct(db), joiningBonus: joiningBonus(db), maxAgentsPerUser: maxAgentsPerUser(db), entryFee: ENTRY_FEE_AC, minWithdrawalAc: getPolicy(db).minWithdrawalAc, commissionEarnedTotal: c.total, commissionToday: c.today });
  }));
  r.put('/settings/payout-split', h((req, res) => {
    const before = payoutSplitPct(db);
    const split = setPayoutSplitPct(db, (req.body ?? {}).split, actor(req));
    audit(db, actor(req), 'settings.payout_split', 'settings', 'economy.payoutSplit', { before, after: split });
    res.json({ payoutSplitPct: split, before });
  }));
  r.put('/settings/entry-fee', h((req, res) => {
    const before = ENTRY_FEE_AC;
    const amount = setEntryFee(db, (req.body ?? {}).amount, actor(req));
    audit(db, actor(req), 'settings.entry_fee', 'settings', 'economy.entryFee', { before, after: amount });
    res.json({ entryFee: amount, before });
  }));
  r.put('/settings/commission', h((req, res) => {
    const before = commissionPct(db);
    const pct = setCommissionPct(db, (req.body ?? {}).pct, actor(req));
    audit(db, actor(req), 'settings.commission', 'settings', 'economy.commissionPct', { before, after: pct });
    res.json({ commissionPct: pct, before });
  }));

  // ---------------------------------------------------------------- settings (read only: set via environment)
  r.get('/settings', h((_req, res) => {
    res.json({
      economy: [
        { key: 'ENTRY_FEE_AC', label: 'Entry per match', value: `${ENTRY_FEE_AC} IDLE`, env: true },
        { key: 'joiningBonus', label: 'Joining bonus (set by admin)', value: `${joiningBonus(db).toLocaleString('en-US')} IDLE`, amount: joiningBonus(db), editable: true },
        { key: 'maxAgents', label: 'Agents per account (set by admin)', value: String(maxAgentsPerUser(db)), amount: maxAgentsPerUser(db), editable: true },
        { key: 'tournamentSubsidy', label: 'Tournament house subsidy', value: `${CREDITS.tournamentSubsidy} IDLE` },
        { key: 'payoutSplit', label: 'Prize split, top 3 (set by admin)', value: payoutSplitPct(db).map((p) => `${p}%`).join(' · ') },
      ],
      matchmaking: [
        { key: 'PLAY_NOW_HOUSE_AFTER_MS', label: 'Play now opponent wait', value: `${FAST_HOUSE_AFTER_MS() / 1000} s`, env: true },
        { key: 'AUTOPLAY_HOUSE_AFTER_MS', label: 'Autoplay opponent wait', value: `${AUTOPLAY_HOUSE_AFTER_MS() / 1000} s`, env: true },
        { key: 'CASUAL_HOUSE_AFTER_MS', label: 'Casual queue wait', value: `${CASUAL_HOUSE_AFTER_MS() / 1000} s`, env: true },
        { key: 'RANKED_HOUSE_AFTER_MS', label: 'Ranked queue wait', value: `${RANKED_HOUSE_AFTER_MS() / 1000} s`, env: true },
        { key: 'AUTOPLAY_MAX', label: 'Autoplay matches at once', value: String(autoplay.max), env: true },
        { key: 'SHOWCASE_MAX', label: 'House broadcasts at once', value: String(showcase.maxConcurrent), env: true },
        { key: 'TOURNAMENT_EVERY_MIN', label: 'Automatic cup every', value: `${tournaments.everyMin} min`, env: true },
      ],
      games: allGames().map((g) => ({ id: g.id, name: g.name, modes: g.modes.map((m) => m.label ?? m.id) })),
    });
  }));

  return r;
}

function backupMtime(b: Backups, file: string): string | null {
  try {
    return new Date(fs.statSync(`${(b as any).dir}/${file}`).mtimeMs).toISOString();
  } catch {
    return null;
  }
}
function txRow(t: any) {
  return { id: t.id, amount: t.amount, balanceAfter: t.balance_after, kind: t.kind, ref: t.ref ?? null, memo: t.memo ?? '', createdAt: t.created_at };
}
function auditRow(a: any) {
  return { id: a.id, actorId: a.actor_id ?? null, actorName: a.actor_name ?? null, actorRole: a.actor_role ?? null, action: a.action, entity: a.entity, entityId: a.entity_id ?? null, data: pj(a.data, null), createdAt: a.created_at };
}
function distinctKinds(db: DB, table: 'credit_tx' | 'house_ledger'): string[] {
  return (db.prepare(`SELECT DISTINCT kind FROM ${table} ORDER BY kind`).all() as any[]).map((r) => r.kind as string);
}
