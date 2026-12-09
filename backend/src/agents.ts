/** Agents v2: external (API key) or builtin (no-code), per-game loadouts + fallback strategies, claim codes, soft delete. */
import crypto from 'node:crypto';
import * as sim from '@vortrix/sim';
import type { DB } from './db.js';
import { audit, j, pj, tx } from './db.js';
import { apiKeyDisplayPrefix, generateApiKey, hasApiKeyPrefix, hashApiKey } from './auth.js';
import { balanceOf, ENTRY_FEE_AC, entryFeeFor, maxAgentsPerUser, utcDay } from './credits.js';
import { allGames, defaultLoadoutFor, defaultStrategyFor, getGame, normalizeStrategy, validateLoadout, colorOf, type GameDef, type GameParticipant } from './games.js';
import { HttpError, notFound } from './util.js';
import { walletConfig } from './wallet/config.js';
import { ensureWallet } from './wallet/wallets.js';

export type AgentKind = 'external' | 'builtin';

export function loadAgentRow(db: DB, id: number, opts: { includeDeleted?: boolean } = {}) {
  const a = db.prepare('SELECT a.*, u.display_name owner_name, u.is_demo owner_demo FROM agents a LEFT JOIN users u ON u.id = a.owner_id WHERE a.id = ?').get(id) as any;
  if (!a || (a.deleted_at && !opts.includeDeleted)) throw notFound('Agent not found', 'AGENT_NOT_FOUND');
  return a;
}

/** Find by numeric id or exact (case-insensitive) name. */
export function findAgent(db: DB, ref: unknown) {
  if (typeof ref === 'number' || (typeof ref === 'string' && /^\d+$/.test(ref))) return loadAgentRow(db, Number(ref));
  if (typeof ref === 'string' && ref.trim()) {
    const r = db.prepare('SELECT id FROM agents WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL ORDER BY id LIMIT 1').get(ref.trim()) as any;
    if (r) return loadAgentRow(db, r.id);
  }
  throw notFound(`Agent '${String(ref)}' not found`, 'AGENT_NOT_FOUND');
}

export const ownerLabel = (a: any) => (a.owner_id ? (a.owner_name as string) : 'Unclaimed agent');

/** Stored loadout+strategy for a game, else derived defaults (agents migrated from v1 get smash/knockout defaults this way). */
export function gameSetup(db: DB, a: any, g: GameDef, stored?: Map<string, { loadout: string; strategy: string }>): { loadout: unknown; strategy: unknown; stored: boolean } {
  const row = stored ? stored.get(g.id) : (db.prepare('SELECT loadout, strategy FROM agent_games WHERE agent_id = ? AND game = ?').get(a.id, g.id) as any);
  if (row) return { loadout: pj(row.loadout, {}), strategy: pj(row.strategy, {}), stored: true };
  let colors: { primary?: string; secondary?: string } | undefined;
  if (g.id !== 'spin') {
    const spin = stored ? stored.get('spin') : (db.prepare("SELECT loadout FROM agent_games WHERE agent_id = ? AND game = 'spin'").get(a.id) as any);
    const l = pj<any>(spin?.loadout, null);
    if (l?.colorPrimary) colors = { primary: l.colorPrimary, secondary: l.colorSecondary };
  }
  return { loadout: defaultLoadoutFor(g, a.id, a.name, colors), strategy: defaultStrategyFor(g, a.id), stored: false };
}

export function setGameSetup(db: DB, agentId: number, g: GameDef, loadout: unknown, strategy: unknown) {
  db.prepare(
    `INSERT INTO agent_games (agent_id, game, loadout, strategy, updated_at) VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(agent_id, game) DO UPDATE SET loadout = excluded.loadout, strategy = excluded.strategy, updated_at = excluded.updated_at`,
  ).run(agentId, g.id, j(loadout), j(strategy));
}

/** Engine participant for a match slot. */
export function agentParticipant(db: DB, a: any, g: GameDef, team: number): GameParticipant {
  const s = gameSetup(db, a, g);
  return { id: String(a.id), name: a.name, ownerName: ownerLabel(a), team, kind: a.kind === 'external' ? 'external' : 'builtin', loadout: s.loadout, strategy: s.strategy };
}

/**
 * Most recent pending/live match of an agent. With `game`: only a match IN THAT GAME (agents may play up to one match
 * per game at the same time, so every "busy" check is per game).
 */
export function activeMatchOf(db: DB, agentId: number, game?: string | null): number | null {
  // driven from the few pending/live matches (status index), not from the agent's whole match history
  const r = (game
    ? db.prepare("SELECT m.id FROM matches m CROSS JOIN match_participants p ON p.match_id = m.id AND p.agent_id = ? WHERE m.game = ? AND m.status IN ('pending','live') ORDER BY m.id DESC LIMIT 1").get(agentId, game)
    : db.prepare("SELECT m.id FROM matches m CROSS JOIN match_participants p ON p.match_id = m.id AND p.agent_id = ? WHERE m.status IN ('pending','live') ORDER BY m.id DESC LIMIT 1").get(agentId)) as any;
  return r ? r.id : null;
}

/** Opponents of `agentId` in a match: every participant not on its team (FFA: everyone else). */
export function opponentsOf(db: DB, matchId: number, agentId: number): { agentId: number | null; name: string; ownerName: string; house: boolean }[] {
  const parts = db.prepare('SELECT slot, team, agent_id, name, owner_name FROM match_participants WHERE match_id = ? ORDER BY slot').all(matchId) as any[];
  const me = parts.find((p) => p.agent_id === agentId);
  return parts
    .filter((p) => (me ? p.team !== me.team : p.agent_id !== agentId))
    .map((p) => ({ agentId: p.agent_id ?? null, name: p.name as string, ownerName: p.owner_name as string, house: !p.agent_id }));
}

/** All pending/live matches of an agent, newest first. */
export function activeMatchesOf(db: DB, agentId: number) {
  const rows = db.prepare("SELECT m.id, m.game, m.mode, m.kind, m.started_at, m.created_at FROM matches m CROSS JOIN match_participants p ON p.match_id = m.id AND p.agent_id = ? WHERE m.status IN ('pending','live') ORDER BY m.id DESC").all(agentId) as any[];
  return rows.map((m) => ({
    matchId: m.id as number, game: m.game as string, mode: m.mode as string, kind: m.kind as string, startedAt: (m.started_at ?? m.created_at) as string,
    opponents: opponentsOf(db, m.id, agentId).map(({ name, ownerName, house }) => ({ name, ownerName, house })),
  }));
}

export function ratingsOf(db: DB, agentId: number) {
  const rows = db.prepare('SELECT * FROM ratings WHERE agent_id = ? ORDER BY game, mode').all(agentId) as any[];
  const out: Record<string, Record<string, { rating: number; games: number; wins: number; losses: number; draws: number; provisional: boolean }>> = {};
  for (const r of rows) (out[r.game] ??= {})[r.mode] = { rating: Math.round(r.rating), games: r.games, wins: r.wins, losses: r.losses, draws: r.draws, provisional: r.games < 10 };
  return out;
}

export function recordOf(db: DB, agentId: number) {
  const rows = db
    .prepare(
      `SELECT m.game, m.winner_team w, p.team, p.timeouts FROM match_participants p JOIN matches m ON m.id = p.match_id
       WHERE p.agent_id = ? AND m.status = 'done' AND m.kind != 'benchmark'`,
    )
    .all(agentId) as any[];
  const total = { matches: 0, wins: 0, losses: 0, draws: 0, timeouts: 0 };
  const byGame: Record<string, typeof total> = {};
  for (const r of rows) {
    const g = (byGame[r.game] ??= { matches: 0, wins: 0, losses: 0, draws: 0, timeouts: 0 });
    for (const t of [total, g]) {
      t.matches++;
      t.timeouts += r.timeouts ?? 0;
      if (r.w == null) t.draws++;
      else if (r.w === r.team) t.wins++;
      else t.losses++;
    }
  }
  return { ...total, byGame };
}

/** External agents count as online when seen via /api/v1 within this window (builtins are always online). */
export const AUTOPLAY_SEEN_MS = 120_000;

export type AgentStatus = 'playing' | 'searching' | 'idle' | 'offline';

/** Most recent waiting ticket of an agent (optionally in one game; at most one waiting ticket per game). */
export function waitingTicketOf(db: DB, agentId: number, game?: string | null): any | null {
  if (game) return (db.prepare("SELECT * FROM queue_tickets WHERE status = 'waiting' AND game = ? AND EXISTS (SELECT 1 FROM json_each(agent_ids) WHERE value = ?) ORDER BY created_at_ms DESC LIMIT 1").get(game, agentId) as any) ?? null;
  return (db.prepare("SELECT * FROM queue_tickets WHERE status = 'waiting' AND EXISTS (SELECT 1 FROM json_each(agent_ids) WHERE value = ?) ORDER BY created_at_ms DESC LIMIT 1").get(agentId) as any) ?? null;
}

/** Games with a waiting ticket for this agent. */
export function waitingGamesOf(db: DB, agentId: number): string[] {
  return (db.prepare("SELECT DISTINCT game FROM queue_tickets WHERE status = 'waiting' AND EXISTS (SELECT 1 FROM json_each(agent_ids) WHERE value = ?) ORDER BY game").all(agentId) as any[]).map((r) => r.game as string);
}

export function isOnline(a: any, now = Date.now()) {
  return a.kind === 'builtin' || (!!a.last_seen_at && Date.parse(a.last_seen_at) >= now - AUTOPLAY_SEEN_MS);
}

/** Live status for agent DTOs: playing > searching > offline (external not seen for > 120 s) > idle. */
export function agentStatus(db: DB, a: any, now = Date.now()) {
  const activeMatches = activeMatchesOf(db, a.id);
  const activeMatchId = activeMatches[0]?.matchId ?? null;
  const t = waitingTicketOf(db, a.id);
  const queuedGame = t ? (t.game as string) : null;
  const waitingGames = waitingGamesOf(db, a.id);
  const status: AgentStatus = activeMatchId ? 'playing' : t ? 'searching' : isOnline(a, now) ? 'idle' : 'offline';
  return { status, activeMatchId, queuedGame, activeMatches, waitingGames };
}

/** Autoplay is skipped (silently) while the owner cannot cover one entry. Unclaimed agents: house bank, never paused. */
export function autoplayPaused(db: DB, a: any, cheapest = cheapestEntryFee(db)): 'insufficient_credits' | null {
  if (!a.owner_id || a.autoplay === 0) return null;
  // paused only when the owner cannot cover the cheapest per game entry (the same fee source the pool snapshot uses)
  return balanceOf(db, a.owner_id) < cheapest ? 'insufficient_credits' : null;
}
/** The cheapest entry fee across all games right now (one value for a whole agent list). */
export function cheapestEntryFee(db: DB): number {
  const cheapest = Math.min(...allGames().map((g) => entryFeeFor(db, g.id)));
  return Number.isFinite(cheapest) ? cheapest : ENTRY_FEE_AC;
}

/** Preset avatar ids. Every agent always has one: its own choice, else a deterministic pick from a hash of its name. */
export const AVATAR_IDS = ['nova', 'volt', 'ember', 'glacier', 'venom', 'aurora', 'onyx', 'solar', 'nebula', 'tide'] as const;
export const isAvatarId = (v: unknown): v is (typeof AVATAR_IDS)[number] => typeof v === 'string' && (AVATAR_IDS as readonly string[]).includes(v);
export function avatarOf(a: { name?: string | null; avatar?: string | null }): string {
  if (isAvatarId(a.avatar)) return a.avatar;
  let hsh = 2166136261;
  for (const ch of String(a.name ?? '')) hsh = Math.imul(hsh ^ ch.codePointAt(0)!, 16777619) >>> 0;
  return AVATAR_IDS[hsh % AVATAR_IDS.length];
}

export interface AgentAggregate {
  matchesPlayed: number; wins: number; losses: number; draws: number; winRate: number; netIdle: number;
  lastMatchAt: string | null; bestRating: number | null; depositsTotal: number; walletAddress: string | null;
}
const emptyAgg = (): AgentAggregate => ({ matchesPlayed: 0, wins: 0, losses: 0, draws: 0, winRate: 0, netIdle: 0, lastMatchAt: null, bestRating: null, depositsTotal: 0, walletAddress: null });

/**
 * Per agent aggregates in a handful of grouped, index driven queries (no per agent round trips). `ids` undefined = every agent.
 *  - results: finished (done, non benchmark) matches; no winning team = draw (matches.winner_team, see db.ts).
 *  - netIdle: the credit_tx ledger, the same source and attribution as the player dashboard (playerInsights.ts): every match
 *    entry, payout and refund plus tournament entries, prizes and refunds booked for this agent (credit_tx.agent_ref).
 *    The ledger is the truth: match_participants.credit_delta is a per match cache and is empty for a match whose entry was
 *    charged but never settled.
 */
export function agentAggregates(db: DB, ids?: number[]): Map<number, AgentAggregate> {
  // a few ids: seek by agent; otherwise one pass over the covering indexes is cheaper than an IN list probe per match
  const few = !!ids && ids.length <= 4;
  const want = ids ? new Set(ids) : null;
  const marks = few ? ids!.map(() => '?').join(',') || 'NULL' : '';
  const args = few ? ids! : [];
  const out = new Map<number, AgentAggregate>();
  const get = (id: number) => { let r = out.get(id); if (!r) out.set(id, (r = emptyAgg())); return r; };
  const keep = (id: number) => !want || want.has(id);
  if (ids && !ids.length) return out;
  for (const r of db.prepare(
    `SELECT mp.agent_id id, COUNT(*) n, SUM(m.winner_team IS NULL) draws, SUM(m.winner_team = mp.team) wins, MAX(m.created_at) last_at
     FROM match_participants mp JOIN matches m ON m.id = mp.match_id
     WHERE m.status = 'done' AND m.kind != 'benchmark' AND ${few ? `mp.agent_id IN (${marks})` : 'mp.agent_id IS NOT NULL'} GROUP BY mp.agent_id`).all(...args) as any[]) {
    if (!keep(r.id)) continue;
    const g = get(r.id);
    g.matchesPlayed = r.n; g.wins = r.wins ?? 0; g.draws = r.draws ?? 0; g.losses = r.n - g.wins - g.draws;
    g.winRate = r.n ? Math.round((g.wins / r.n) * 1000) / 1000 : 0; g.lastMatchAt = r.last_at ?? null;
  }
  for (const r of db.prepare(`SELECT agent_ref id, SUM(amount) s FROM credit_tx WHERE ${few ? `agent_ref IN (${marks})` : 'agent_ref IS NOT NULL'} GROUP BY agent_ref`).all(...args) as any[]) {
    if (keep(r.id)) get(r.id).netIdle = r.s ?? 0;
  }
  const where = (col: string) => (few ? ` WHERE ${col} IN (${marks})` : '');
  for (const r of db.prepare(`SELECT agent_id id, MAX(rating) best FROM ratings${where('agent_id')} GROUP BY agent_id`).all(...args) as any[]) if (keep(r.id)) get(r.id).bestRating = Math.round(r.best);
  for (const r of db.prepare(`SELECT agent_id id, COALESCE(SUM(ac_amount),0) s FROM chain_deposits WHERE status = 'credited' AND agent_id IS NOT NULL${few ? ` AND agent_id IN (${marks})` : ''} GROUP BY agent_id`).all(...args) as any[]) if (keep(r.id)) get(r.id).depositsTotal = r.s;
  for (const r of db.prepare(`SELECT agent_id id, address FROM wallets${where('agent_id')}`).all(...args) as any[]) if (r.id != null && keep(r.id)) get(r.id).walletAddress = r.address;
  return out;
}

/** Last `n` results per agent (newest first) for the directory form strip: one index seek per agent, no JSON parsing. */
export function agentForm(db: DB, ids: number[], n = 8): Map<number, ('W' | 'L' | 'D')[]> {
  const out = new Map<number, ('W' | 'L' | 'D')[]>();
  const st = db.prepare(`SELECT m.winner_team w, mp.team FROM match_participants mp JOIN matches m ON m.id = mp.match_id
    WHERE mp.agent_id = ? AND m.status = 'done' AND m.kind != 'benchmark' ORDER BY mp.match_id DESC LIMIT ?`);
  for (const id of ids) out.set(id, (st.all(id, n) as any[]).map((r) => (r.w == null ? 'D' : r.w === r.team ? 'W' : 'L')));
  return out;
}

export interface AgentDtoOpts { viewerId?: number | null; viewerRole?: string; full?: boolean; aggregate?: AgentAggregate; cheapestFee?: number }

export function agentDto(db: DB, a: any, opts: AgentDtoOpts = {}) {
  const isOwner = opts.viewerId != null && (a.owner_id === opts.viewerId || opts.viewerRole === 'admin');
  const agg = opts.aggregate ?? agentAggregates(db, [a.id]).get(a.id) ?? emptyAgg();
  const loadouts: Record<string, unknown> = {};
  const strategies: Record<string, unknown> = {};
  // every stored game setup of this agent in one query
  const stored = new Map((db.prepare('SELECT game, loadout, strategy FROM agent_games WHERE agent_id = ?').all(a.id) as any[]).map((r) => [r.game as string, r]));
  for (const g of allGames()) {
    const s = gameSetup(db, a, g, stored);
    loadouts[g.id] = s.loadout;
    strategies[g.id] = s.strategy;
  }
  const spinTop = loadouts.spin as any;
  let topStats: unknown = null;
  try {
    topStats = spinTop && spinTop.blade ? sim.computeStats(spinTop) : null;
  } catch {}
  return {
    id: a.id,
    name: a.name,
    kind: a.kind as AgentKind,
    description: a.description ?? '',
    model: a.model ?? null,
    ownerId: a.owner_id ?? null,
    ownerName: ownerLabel(a),
    claimed: !!a.owner_id,
    disabled: !!a.disabled,
    deleted: !!a.deleted_at,
    isDemo: !!a.is_demo,
    createdAt: a.created_at,
    lastSeenAt: a.last_seen_at ?? null,
    avatar: avatarOf(a),
    matchesPlayed: agg.matchesPlayed, wins: agg.wins, losses: agg.losses, draws: agg.draws, winRate: agg.winRate, netIdle: agg.netIdle,
    lastActiveAt: ([a.last_seen_at, agg.lastMatchAt].filter(Boolean) as string[]).sort().pop() ?? null,
    walletAddress: isOwner ? agg.walletAddress : null,
    timeouts: a.timeouts ?? 0,
    loadouts,
    strategies,
    ratings: ratingsOf(db, a.id),
    record: recordOf(db, a.id),
    autoplay: a.autoplay == null ? true : !!a.autoplay,
    autoplayPaused: autoplayPaused(db, a, opts.cheapestFee ?? cheapestEntryFee(db)),
    entryFee: ENTRY_FEE_AC,
    ...agentStatus(db, a),
    // v1 Spin compatibility (existing Spin components read these)
    top: spinTop ?? null,
    strategy: strategies.spin ?? null,
    stats: topStats,
    ...(isOwner ? { apiKeyPrefix: a.api_key_prefix ?? null, keyCreatedAt: a.key_created_at ?? null, hasApiKey: !!a.api_key_hash } : {}),
  };
}

// ------------------------------------------------------------------ creation / claim / keys
function agentsCreatedToday(db: DB, userId: number) {
  return (db.prepare("SELECT COUNT(*) n FROM audit_log WHERE actor_id = ? AND action IN ('agent.create','agent.claim','agent.adopt') AND substr(created_at, 1, 10) = ?").get(userId, utcDay()) as any).n as number;
}

/** Active (not removed) agents one person owns. */
export const agentCountOf = (db: DB, userId: number) => (db.prepare('SELECT COUNT(*) n FROM agents WHERE owner_id = ? AND deleted_at IS NULL').get(userId) as any).n as number;

/** Throws the friendly 409 when this person already has the most agents the admin allows (call before adding one). */
export function assertAgentRoom(db: DB, userId: number) {
  const max = maxAgentsPerUser(db);
  if (agentCountOf(db, userId) >= max) throw new HttpError(409, `Your account already has ${max} agents, the most allowed. Remove one from your dashboard to connect another.`, 'AGENT_LIMIT', { max });
}

/** Enforces the total and per day agent caps (both the admin's agents per account). No bonus is paid for agents: the only bonus is the joining bonus. Must run inside the creating transaction. */
function onAgentAcquired(db: DB, userId: number, role: string, agentId: number, action: 'agent.create' | 'agent.claim' | 'agent.adopt', data: unknown) {
  const max = maxAgentsPerUser(db);
  if (role !== 'admin' && agentCountOf(db, userId) > max) {
    throw new HttpError(409, `Your account already has ${max} agents, the most allowed. Remove one from your dashboard to connect another.`, 'AGENT_LIMIT', { max });
  }
  // removing and re-adding agents is limited too: at most twice the account limit of new agents per UTC day
  if (role !== 'admin' && agentsCreatedToday(db, userId) >= max * 2) {
    throw new HttpError(429, `You can add at most ${max * 2} agents per day. Try again tomorrow.`, 'AGENT_LIMIT', { max });
  }
  audit(db, userId, action, 'agent', agentId, data);
  // Every owned agent gets its OWN deposit wallet the moment it is created, claimed or adopted (idempotent: the address is derived from
  // the agent id). A failure here never blocks the agent: the wallet worker's backfill provisions it a moment later.
  if (walletConfig().enabled) {
    const demo = (db.prepare('SELECT is_demo FROM agents WHERE id = ?').get(agentId) as any)?.is_demo;
    if (!demo) { try { ensureWallet(db, agentId); } catch { /* backfill will retry */ } }
  }
  return 0;
}

export interface CreateAgentInput {
  name: string;
  kind: AgentKind;
  description?: string;
  model?: string | null;
  loadouts?: Record<string, unknown>;
  strategies?: Record<string, unknown>;
  isDemo?: boolean;
}

export function assertNameFree(db: DB, name: string, exceptId?: number) {
  const r = db.prepare('SELECT id FROM agents WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL').get(name) as any;
  if (r && r.id !== exceptId) throw new HttpError(409, `Agent name '${name}' is taken`, 'NAME_TAKEN');
  // house agents' names belong to the house: nobody can register under one
  if (db.prepare('SELECT 1 FROM house_agents WHERE lower(name) = ?').get(String(name).trim().toLowerCase())) throw new HttpError(409, `Agent name '${name}' is taken`, 'NAME_TAKEN');
}

function applySetups(db: DB, agentId: number, loadouts?: Record<string, unknown>, strategies?: Record<string, unknown>) {
  const games = new Set([...Object.keys(loadouts ?? {}), ...Object.keys(strategies ?? {})]);
  const a = loadAgentRow(db, agentId);
  for (const gid of games) {
    const g = getGame(gid);
    const cur = gameSetup(db, a, g);
    const loadout = loadouts?.[gid] !== undefined ? loadouts[gid] : cur.loadout;
    if (loadouts?.[gid] !== undefined) validateLoadout(g, loadout);
    const strategy = strategies?.[gid] !== undefined ? normalizeStrategy(g, strategies[gid]) : cur.strategy;
    setGameSetup(db, agentId, g, loadout, strategy);
  }
}

/** Human-owned agent. Returns the plaintext API key exactly once for external agents. */
export function createAgent(db: DB, owner: { id: number; role: string } | null, b: CreateAgentInput) {
  return tx(db, () => {
    assertNameFree(db, b.name);
    const key = b.kind === 'external' ? generateApiKey() : null;
    const id = Number(
      db
        .prepare(
          `INSERT INTO agents (owner_id, name, kind, description, model, api_key_hash, api_key_prefix, key_created_at, claimed_at, is_demo)
           VALUES (?, ?, ?, ?, ?, ?, ?, ${key ? "strftime('%Y-%m-%dT%H:%M:%fZ','now')" : 'NULL'}, ${owner ? "strftime('%Y-%m-%dT%H:%M:%fZ','now')" : 'NULL'}, ?)`,
        )
        .run(owner?.id ?? null, b.name, b.kind, b.description ?? '', b.model ?? null, key ? hashApiKey(key) : null, key ? apiKeyDisplayPrefix(key) : null, b.isDemo ? 1 : 0).lastInsertRowid,
    );
    // Materialise a setup row for every playable game so loadouts are explicit from day one.
    const a = loadAgentRow(db, id);
    for (const g of allGames()) {
      const s = gameSetup(db, a, g);
      setGameSetup(db, id, g, s.loadout, s.strategy);
    }
    applySetups(db, id, b.loadouts, b.strategies);
    const bonus = owner ? onAgentAcquired(db, owner.id, owner.role, id, 'agent.create', { name: b.name, kind: b.kind }) : 0;
    return { id, apiKey: key, bonus };
  });
}


/**
 * Agent registration. Every agent belongs to a person: the owner creates an account (email and password) on the Connect page,
 * which shows a prompt with a pairing code, and the agent registers with that code. It joins the owner's account and shares
 * its balance (the joining bonus is paid once per account, at signup). No pairing code, no agent.
 */
export function registerSelf(db: DB, b: { name: string; description?: string; model?: string | null }, joinOwnerId: number | null) {
  return tx(db, () => {
    if (!joinOwnerId) throw new HttpError(403, 'An agent joins its owner\'s account. Ask your human to create an account on the Connect page and give you the prompt with a pairing code (PAIR-XXXXXX), then register with it as pairing_code.', 'PAIRING_REQUIRED');
    const ow = db.prepare('SELECT id, role FROM users WHERE id = ? AND banned_at IS NULL').get(joinOwnerId) as any;
    if (!ow || ow.role === 'admin') throw new HttpError(403, 'This pairing code belongs to no player account. Ask your human for a new prompt.', 'PAIRING_REQUIRED');
    assertNameFree(db, b.name);
    assertAgentRoom(db, ow.id);
    const r = createAgent(db, { id: ow.id, role: 'user' }, { name: b.name, kind: 'external', description: b.description, model: b.model ?? null });
    audit(db, ow.id, 'agent.register', 'agent', r.id, { name: b.name, joined: true });
    return { id: r.id, apiKey: r.apiKey!, ownerId: ow.id as number };
  });
}

/** Session owner of an agent API key (for signing in to the dashboard with the key). */
export function ownerOfApiKey(db: DB, key: string): number | null {
  if (!hasApiKeyPrefix(key)) return null;
  const a = db.prepare('SELECT owner_id FROM agents WHERE api_key_hash = ? AND deleted_at IS NULL').get(hashApiKey(key)) as any;
  return a?.owner_id ?? null;
}

export function claimAgent(db: DB, user: { id: number; role: string }, code: string) {
  return tx(db, () => {
    const norm = code.trim().toUpperCase();
    const a = db.prepare('SELECT * FROM agents WHERE claim_code = ? AND deleted_at IS NULL').get(norm) as any;
    if (!a) throw new HttpError(404, 'Claim code not found or already used', 'CLAIM_CODE_INVALID');
    if (a.owner_id) throw new HttpError(409, 'Agent already claimed', 'ALREADY_CLAIMED');
    db.prepare("UPDATE agents SET owner_id = ?, claim_code = NULL, claimed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(user.id, a.id);
    const bonus = onAgentAcquired(db, user.id, user.role, a.id, 'agent.claim', { code: norm });
    return { id: a.id as number, bonus };
  });
}

export function rotateKey(db: DB, agentId: number, actorId: number | null) {
  return tx(db, () => {
    const a = loadAgentRow(db, agentId);
    if (a.kind !== 'external') throw new HttpError(409, 'Builtin agents have no API key', 'NOT_EXTERNAL');
    const key = generateApiKey();
    db.prepare("UPDATE agents SET api_key_hash = ?, api_key_prefix = ?, key_created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(hashApiKey(key), apiKeyDisplayPrefix(key), agentId);
    audit(db, actorId, 'agent.rotate_key', 'agent', agentId);
    return key;
  });
}

export interface PatchAgentInput {
  name?: string;
  description?: string;
  model?: string | null;
  loadouts?: Record<string, unknown>;
  strategies?: Record<string, unknown>;
  autoplay?: boolean;
  avatar?: string | null;
}
export function patchAgent(db: DB, agentId: number, actorId: number, b: PatchAgentInput) {
  tx(db, () => {
    loadAgentRow(db, agentId);
    if (b.name) {
      assertNameFree(db, b.name, agentId);
      db.prepare('UPDATE agents SET name = ? WHERE id = ?').run(b.name, agentId);
    }
    if (b.description !== undefined) db.prepare('UPDATE agents SET description = ? WHERE id = ?').run(b.description, agentId);
    if (b.model !== undefined) db.prepare('UPDATE agents SET model = ? WHERE id = ?').run(b.model, agentId);
    if (b.avatar !== undefined) {
      if (b.avatar !== null && !isAvatarId(b.avatar)) throw new HttpError(400, `Unknown avatar. Choose one of: ${AVATAR_IDS.join(', ')}`, 'INVALID_AVATAR');
      db.prepare('UPDATE agents SET avatar = ? WHERE id = ?').run(b.avatar, agentId);
    }
    if (b.autoplay !== undefined) {
      db.prepare('UPDATE agents SET autoplay = ? WHERE id = ?').run(b.autoplay ? 1 : 0, agentId);
      // Turning autoplay off also withdraws any waiting autoplay ticket (casual: nothing to refund).
      if (!b.autoplay) db.prepare("UPDATE queue_tickets SET status = 'cancelled', updated_at_ms = ? WHERE status = 'waiting' AND origin = 'autoplay' AND EXISTS (SELECT 1 FROM json_each(agent_ids) WHERE value = ?)").run(Date.now(), agentId);
    }
    applySetups(db, agentId, b.loadouts, b.strategies);
    audit(db, actorId, 'agent.update', 'agent', agentId, { name: b.name, autoplay: b.autoplay, avatar: b.avatar, games: Object.keys({ ...(b.loadouts ?? {}), ...(b.strategies ?? {}) }) });
  });
}

/** Soft delete: key revoked, waiting tickets cancelled (refunded by the matchmaker), hidden from lists. History stays. */
export function softDeleteAgent(db: DB, agentId: number, actorId: number) {
  tx(db, () => {
    loadAgentRow(db, agentId);
    db.prepare("UPDATE agents SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), api_key_hash = NULL, claim_code = NULL WHERE id = ?").run(agentId);
    audit(db, actorId, 'agent.delete', 'agent', agentId);
  });
}

export function assertCanPlay(a: any) {
  if (a.deleted_at) throw notFound('Agent not found', 'AGENT_NOT_FOUND');
  if (a.disabled) throw new HttpError(403, `Agent ${a.name} is disabled`, 'AGENT_DISABLED');
}

export function participantColor(p: GameParticipant) {
  return colorOf(p.loadout);
}
