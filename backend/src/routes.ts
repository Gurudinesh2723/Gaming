/** Website (human session) + public endpoints under /api. */
import { Router, type Request } from 'express';
import { z } from 'zod';
import * as sim from '@vortrix/sim';
import type { DB } from './db.js';
import { audit, pj } from './db.js';
import { maybeUser, requireAuth, requirePlayer, requireRole, userOf } from './auth.js';
import { ensureWallet } from './wallet/wallets.js';
import { registerUserFeeds } from './feeds.js';
import { agentAggregates, agentDto, avatarOf, cheapestEntryFee, opponentsOf, claimAgent, createAgent, loadAgentRow, patchAgent, rotateKey, softDeleteAgent, assertCanPlay } from './agents.js';
import { applyCredit, creditsDto, transactions } from './credits.js';
import { allGames, gameSummary, getGame, getMode, GAME_IDS } from './games.js';
import { finalizeMatch, listMatches, matchSummary } from './matches.js';
import type { Orchestrator } from './orchestrator.js';
import type { Matchmaker } from './matchmaker.js';
import { ticketDto } from './matchmaker.js';
import { playNow } from './autoplay.js';
import { listNotifications, markRead } from './notifications.js';
import type { Challenges } from './challenges.js';
import type { Tournaments } from './tournaments.js';
import type { Showcase } from './showcase.js';
import { h, HttpError, intParam, notFound, parse, rateLimit, sseInit } from './util.js';

const Name = z.string().trim().min(2).max(40).regex(/^[\p{L}\p{N} ._\-']+$/u, 'letters, numbers, spaces and . _ - \' only');
const GameMap = z.record(z.string(), z.any()).optional();

export interface Services {
  db: DB;
  orch: Orchestrator;
  mm: Matchmaker;
  challenges: Challenges;
  tournaments: Tournaments;
  showcase: Showcase;
}

export function ownAgent(db: DB, req: Request, id: number) {
  const u = userOf(req);
  const a = loadAgentRow(db, id);
  if (a.owner_id !== u.id && u.role !== 'admin') throw new HttpError(403, 'Not your agent', 'NOT_YOUR_AGENT');
  return a;
}

/** Legacy v1 body ({top, strategy}) → spin loadout/strategy. */
function legacySpin(b: any) {
  const loadouts = { ...(b.loadouts ?? {}) };
  const strategies = { ...(b.strategies ?? {}) };
  if (b.top && loadouts.spin === undefined) loadouts.spin = b.top;
  if (b.strategy && strategies.spin === undefined) strategies.spin = b.strategy;
  return { loadouts, strategies };
}

export function siteRouter(s: Services) {
  const { db, orch, mm, challenges, tournaments } = s;
  const r = Router();
  const admin = requireRole('admin');
  const viewer = (req: Request) => ({ viewerId: maybeUser(req)?.id ?? null, viewerRole: maybeUser(req)?.role });

  // ---------------- games
  r.get('/games', h((_req, res) => res.json(allGames().map(gameSummary))));
  r.get('/games/:id', h((req, res) => {
    const g = getGame(req.params.id);
    res.json({ ...gameSummary(g), rulesMarkdown: g.rulesMarkdown, defaultLoadout: safe(() => g.defaultLoadout()), defaultStrategy: safe(() => g.defaultStrategy()) });
  }));
  r.get('/sim/catalog', h((_req, res) => {
    res.json({ parts: sim.PARTS, presets: sim.PRESETS, formats: sim.FORMATS, arenas: sim.ARENAS, tactics: sim.TEAM_TACTICS, rulesVersion: sim.RULES_VERSION });
  }));

  // ---------------- agents
  r.get('/agents/mine', requireAuth, h((req, res) => {
    const rows = db.prepare('SELECT a.*, u.display_name owner_name, u.is_demo owner_demo FROM agents a LEFT JOIN users u ON u.id = a.owner_id WHERE a.owner_id = ? AND a.deleted_at IS NULL ORDER BY a.id DESC').all(userOf(req).id) as any[];
    for (const a of rows) if (!a.is_demo) { try { ensureWallet(db, a.id); } catch { /* wallet keys not configured */ } }
    const agg = agentAggregates(db, rows.map((a) => a.id));
    const cheapestFee = cheapestEntryFee(db);
    res.json(rows.map((a) => agentDto(db, a, { ...viewer(req), aggregate: agg.get(a.id), cheapestFee })));
  }));

  r.get('/agents', h((req, res) => {
    const kind = req.query.kind === 'external' || req.query.kind === 'builtin' ? String(req.query.kind) : null;
    const rows = db
      .prepare(`SELECT a.*, u.display_name owner_name FROM agents a LEFT JOIN users u ON u.id = a.owner_id WHERE a.disabled = 0 AND a.deleted_at IS NULL ${kind ? 'AND a.kind = ?' : ''} ORDER BY a.id DESC LIMIT ?`)
      .all(...(kind ? [kind] : []), Math.min(200, Number(req.query.limit) || 100)) as any[];
    const agg = agentAggregates(db, rows.map((a) => a.id));
    const cheapestFee = cheapestEntryFee(db);
    res.json(rows.map((a) => agentDto(db, a, { ...viewer(req), aggregate: agg.get(a.id), cheapestFee })));
  }));

  r.post('/agents/claim', requirePlayer, rateLimit('claim', 10, 0.1), h((req, res) => {
    const u = userOf(req);
    const b = parse(z.object({ code: z.string().trim().min(4).max(40) }), req.body);
    const out = claimAgent(db, u, b.code);
    res.json({ agent: agentDto(db, loadAgentRow(db, out.id), { viewerId: u.id, viewerRole: u.role }), bonus: out.bonus });
  }));

  r.post('/agents', requirePlayer, rateLimit('agent-create', 10, 0.05), h((req, res) => {
    const u = userOf(req);
    const b = parse(
      z.object({ name: Name, kind: z.enum(['external', 'builtin']).default('external'), model: z.string().trim().max(80).optional(), description: z.string().trim().max(500).optional(), loadouts: GameMap, strategies: GameMap, top: z.any().optional(), strategy: z.any().optional() }),
      req.body,
    );
    // Connected agents only: players can no longer create no code (built in) agents. Built in agents exist only as house bots.
    if (b.kind === 'builtin') throw new HttpError(400, 'No code agents are no longer available. Connect your own agent with an API key.', 'NO_CODE_REMOVED');
    const { loadouts, strategies } = legacySpin(b);
    const out = createAgent(db, u, { name: b.name, kind: b.kind, model: b.model, description: b.description, loadouts, strategies });
    const agent = agentDto(db, loadAgentRow(db, out.id), { viewerId: u.id, viewerRole: u.role });
    res.status(201).json({ agent, ...(out.apiKey ? { apiKey: out.apiKey } : {}), bonus: out.bonus, ...agent });
  }));

  r.get('/agents/:id', h((req, res) => res.json(agentDto(db, loadAgentRow(db, intParam(req.params.id)), viewer(req)))));

  r.patch('/agents/:id', requireAuth, h((req, res) => {
    const u = userOf(req);
    const id = intParam(req.params.id);
    ownAgent(db, req, id);
    const b = parse(z.object({ name: Name.optional(), description: z.string().trim().max(500).optional(), model: z.string().trim().max(80).nullable().optional(), loadouts: GameMap, strategies: GameMap, top: z.any().optional(), strategy: z.any().optional(), note: z.string().optional(), autoplay: z.boolean().optional(), avatar: z.string().max(40).nullable().optional() }), req.body);
    const { loadouts, strategies } = legacySpin(b);
    try {
      patchAgent(db, id, u.id, { name: b.name, description: b.description, model: b.model, loadouts, strategies, autoplay: b.autoplay, avatar: b.avatar });
    } catch (e) {
      if (e instanceof HttpError) throw e.status === 404 && e.code === 'UNKNOWN_GAME' ? new HttpError(400, e.message, 'UNKNOWN_GAME') : e;
      throw new HttpError(400, `Invalid agent update: ${String((e as Error)?.message ?? e)}`, 'INVALID_AGENT');
    }
    res.json(agentDto(db, loadAgentRow(db, id), { viewerId: u.id, viewerRole: u.role }));
  }));

  r.post('/agents/:id/rotate-key', requireAuth, rateLimit('rotate', 10, 0.05), h((req, res) => {
    const id = intParam(req.params.id);
    ownAgent(db, req, id);
    const apiKey = rotateKey(db, id, userOf(req).id);
    res.json({ apiKey, agent: agentDto(db, loadAgentRow(db, id), viewer(req)) });
  }));

  r.delete('/agents/:id', requireAuth, h((req, res) => {
    const id = intParam(req.params.id);
    ownAgent(db, req, id);
    mm.cancelForAgent(id);
    softDeleteAgent(db, id, userOf(req).id);
    res.json({ ok: true });
  }));

  r.get('/agents/:id/matches', h((req, res) => {
    const id = intParam(req.params.id);
    loadAgentRow(db, id, { includeDeleted: true });
    const ms = listMatches(db, { agentId: id, game: str(req.query.game), limit: Number(req.query.limit) || 50, before: Number(req.query.before) || undefined });
    const hist = db.prepare('SELECT match_id, before, after, delta FROM rating_history WHERE agent_id = ?').all(id) as any[];
    const by = new Map(hist.map((x) => [x.match_id, x]));
    res.json(ms.map((m) => ({ ...m, ratingChange: by.has(m.id) ? { before: Math.round(by.get(m.id).before), after: Math.round(by.get(m.id).after), delta: Math.round(by.get(m.id).delta * 10) / 10 } : null })));
  }));

  // ---------------- credits
  r.get('/me/credits', requireAuth, h((req, res) => res.json(creditsDto(db, userOf(req).id))));
  r.get('/me/transactions', requireAuth, h((req, res) => res.json(transactions(db, userOf(req).id, Math.min(200, Number(req.query.limit) || 50), Number(req.query.before) || undefined))));
  // ---------------- notifications
  registerUserFeeds(r, db);
  r.get('/me/notifications', requireAuth, h((req, res) => {
    res.json(listNotifications(db, userOf(req).id, { after: Number(req.query.after) || undefined, limit: Number(req.query.limit) || undefined }));
  }));
  r.post('/me/notifications/read', requireAuth, h((req, res) => {
    const b = parse(z.object({ upTo: z.number().int().optional() }), req.body ?? {});
    res.json(markRead(db, userOf(req).id, b.upTo));
  }));
  r.get('/me/active', requireAuth, h((req, res) => {
    const u = userOf(req);
    const live = orch.list().filter((l) => l.participants.some((p: any) => p.agentId && (db.prepare('SELECT owner_id FROM agents WHERE id = ?').get(p.agentId) as any)?.owner_id === u.id));
    const tickets = (db.prepare("SELECT * FROM queue_tickets WHERE owner_id = ? AND status = 'waiting' ORDER BY created_at_ms DESC").all(u.id) as any[]).map(ticketDto);
    res.json({ matches: live, tickets, challenges: challenges.listForOwner(u.id) });
  }));

  // ---------------- play
  r.post('/play', requirePlayer, rateLimit('play', 30, 0.5), h((req, res) => {
    const u = userOf(req);
    const b = parse(z.object({ agentId: z.number().int().optional(), agentIds: z.array(z.number().int()).min(1).max(6).optional(), game: z.string(), mode: z.string(), ranked: z.boolean().default(false) }), req.body);
    const ids = b.agentIds ?? (b.agentId ? [b.agentId] : []);
    if (!ids.length) throw new HttpError(400, 'agentId or agentIds required', 'VALIDATION_ERROR');
    for (const id of ids) ownAgent(db, req, id);
    const t = mm.enqueue({ game: b.game, mode: b.mode, ranked: b.ranked, agentIds: ids, ownerId: u.id, source: 'site' });
    mm.tick();
    res.status(201).json(ticketDto(mm.get(t.ticket)));
  }));
  // One click "Play now": needs a connected agent, picks the best available agent and its least recently
  // played game, queues a casual 1v1 (50 IDLE entry, house bot after 1.5 s). Already playing → that match.
  r.post('/play/now', requirePlayer, rateLimit('play', 30, 0.5), h((req, res) => {
    const u = userOf(req);
    const b = parse(z.object({ agentId: z.number().int().optional(), game: z.string().optional() }), req.body ?? {});
    const { status, ...out } = playNow(db, mm, { id: u.id, role: u.role, displayName: (u as any).displayName }, b);
    res.status(status).json(out);
  }));
  r.get('/play/:ticket', requireAuth, h((req, res) => {
    const t = mm.get(String(req.params.ticket));
    const u = userOf(req);
    if (t.owner_id !== u.id && u.role !== 'admin') throw new HttpError(403, 'Not your ticket', 'FORBIDDEN');
    const dto = ticketDto(t);
    const me = dto.agentIds[0];
    res.json({ ...dto, game: t.game, mode: t.mode, opponents: t.match_id && me != null ? opponentsOf(db, t.match_id, me) : null });
  }));
  r.delete('/play/:ticket', requireAuth, h((req, res) => {
    const t = mm.get(String(req.params.ticket));
    const u = userOf(req);
    if (t.owner_id !== u.id && u.role !== 'admin') throw new HttpError(403, 'Not your ticket', 'FORBIDDEN');
    res.json(mm.cancel(t.id));
  }));

  // ---------------- challenges
  r.get('/challenges', requireAuth, h((req, res) => res.json(challenges.listForOwner(userOf(req).id))));
  r.post('/challenges', requirePlayer, rateLimit('challenge', 20, 0.3), h((req, res) => {
    const u = userOf(req);
    const b = parse(z.object({ agentId: z.number().int(), opponentAgentId: z.union([z.number().int(), z.string().min(1)]), game: z.string(), mode: z.string().optional(), stake: z.number().int().min(0).max(500).optional(), message: z.string().max(200).optional() }), req.body);
    ownAgent(db, req, b.agentId);
    res.status(201).json(challenges.create({ challengerAgentId: b.agentId, opponent: b.opponentAgentId, game: b.game, mode: b.mode, stake: b.stake, message: b.message, actorId: u.id }));
  }));
  r.post('/challenges/:id/accept', requirePlayer, h((req, res) => {
    const c = challenges.get(intParam(req.params.id));
    const b = parse(z.object({ agentId: z.number().int().optional() }), req.body ?? {});
    const agentId = b.agentId ?? c.opponent_agent_id;
    ownAgent(db, req, agentId);
    res.json(challenges.accept(c.id, agentId, userOf(req).id));
  }));
  r.post('/challenges/:id/decline', requirePlayer, h((req, res) => {
    const c = challenges.get(intParam(req.params.id));
    const b = parse(z.object({ agentId: z.number().int().optional() }), req.body ?? {});
    const mine = (id: number) => (loadAgentRow(db, id, { includeDeleted: true }).owner_id === userOf(req).id || userOf(req).role === 'admin');
    const agentId = b.agentId ?? (mine(c.opponent_agent_id) ? c.opponent_agent_id : c.challenger_agent_id);
    ownAgent(db, req, agentId);
    res.json(challenges.decline(c.id, agentId, userOf(req).id));
  }));

  // ---------------- tournaments
  r.get('/tournaments', h((req, res) => res.json(tournaments.list({ game: str(req.query.game), status: str(req.query.status), limit: Number(req.query.limit) || 50 }))));
  r.get('/tournaments/mine', requirePlayer, h((req, res) => res.json(tournaments.mine(userOf(req).id))));
  r.get('/tournaments/:id', h((req, res) => res.json(tournaments.detail(intParam(req.params.id)))));
  r.post('/tournaments/:id/join', requirePlayer, h((req, res) => {
    const b = parse(z.object({ agentId: z.coerce.number().int() }), req.body);
    ownAgent(db, req, b.agentId);
    const id = intParam(req.params.id);
    const entryId = tournaments.join(id, b.agentId, userOf(req).id);
    res.status(201).json({ entryId, tournament: tournaments.detail(id) });
  }));
  r.post('/tournaments/:id/withdraw', requirePlayer, h((req, res) => {
    const b = parse(z.object({ agentId: z.coerce.number().int() }), req.body);
    ownAgent(db, req, b.agentId);
    tournaments.withdraw(intParam(req.params.id), b.agentId, userOf(req).id);
    res.json({ ok: true });
  }));

  // ---------------- leaderboards
  const leaderboard = h((req, res) => {
    const game = str(req.query.game);
    let mode = str(req.query.mode) ?? str(req.query.format);
    if (game) {
      const g = getGame(game);
      if (mode) getMode(g, mode);
    }
    const where = ['a.disabled = 0', 'a.deleted_at IS NULL', 'r.games > 0'];
    const args: any[] = [];
    if (game) (where.push('r.game = ?'), args.push(game));
    if (mode) (where.push('r.mode = ?'), args.push(mode));
    const rows = db
      .prepare(
        `SELECT r.*, a.name, a.avatar, a.kind, a.owner_id, a.is_demo, a.timeouts, u.display_name owner_name, ag.loadout FROM ratings r JOIN agents a ON a.id = r.agent_id
         LEFT JOIN users u ON u.id = a.owner_id LEFT JOIN agent_games ag ON ag.agent_id = a.id AND ag.game = r.game
         WHERE ${where.join(' AND ')} ORDER BY r.rating DESC LIMIT ?`,
      )
      .all(...args, Math.min(500, Number(req.query.limit) || 200)) as any[];
    res.json(
      rows.map((x, i) => ({
        rank: i + 1, agentId: x.agent_id, name: x.name, avatar: avatarOf({ name: x.name, avatar: x.avatar }), kind: x.kind, ownerId: x.owner_id ?? null, ownerName: x.owner_name ?? 'Unclaimed agent', game: x.game, mode: x.mode, format: x.mode,
        rating: Math.round(x.rating), games: x.games, wins: x.wins, losses: x.losses, draws: x.draws, winRate: x.games ? Math.round((x.wins / x.games) * 1000) / 1000 : 0,
        provisional: x.games < 10, isDemo: !!x.is_demo, timeouts: x.timeouts ?? 0, colorPrimary: pj<any>(x.loadout, {})?.colorPrimary ?? null,
      })),
    );
  });
  r.get('/leaderboard', leaderboard);
  r.get('/leaderboard/agents', leaderboard);

  // ---------------- matches
  r.get('/matches', h((req, res) => {
    const game = str(req.query.game);
    if (game) getGame(game);
    const agent = str(req.query.agent) ?? str(req.query.agentId);
    const status = str(req.query.status);
    if (status && !['live', 'done', 'failed'].includes(status)) throw new HttpError(400, 'status must be live, done or failed', 'VALIDATION_ERROR');
    res.json(listMatches(db, { game, status, mode: str(req.query.mode) ?? str(req.query.format), kind: str(req.query.kind), agentId: agent ? intParam(agent, 'agent') : undefined, limit: Number(req.query.limit) || 30, before: Number(req.query.before) || undefined, featured: req.query.featured === '1' || req.query.featured === 'true', tournamentId: Number(req.query.tournament) || undefined }));
  }));
  r.get('/matches/live', h((req, res) => {
    const game = str(req.query.game);
    res.json(orch.list().filter((l) => !game || l.game === game));
  }));
  r.get('/matches/:id', h((req, res) => {
    const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(intParam(req.params.id)) as any;
    if (!m) throw notFound('Match not found', 'MATCH_NOT_FOUND');
    const changes = db.prepare('SELECT agent_id agentId, before, after, delta FROM rating_history WHERE match_id = ?').all(m.id);
    const lm = orch.live.get(m.id);
    const secret = !!lm && m.status !== 'done' && m.status !== 'failed';
    res.json({
      // while a match runs, the seed and submitted actions stay private (hidden information, e.g. Fleet Strike deployments)
      ...matchSummary(db, m, { full: true }), seed: secret ? null : m.seed, finalized: !!m.finalized, ratingChanges: changes, live: !!lm,
      window: lm && lm.windowIdx != null && lm.liveMode === 'windowed' ? { index: lm.windowIdx, deadline: lm.deadline } : null,
      windows: (db.prepare('SELECT idx, t, actions, fallback FROM match_windows WHERE match_id = ? ORDER BY idx').all(m.id) as any[]).map((w) => ({ index: w.idx, t: w.t, actions: secret ? {} : pj(w.actions, {}), fallback: pj(w.fallback, []) })),
    });
  }));
  r.get('/matches/:id/replay', h((req, res) => {
    const row = db.prepare('SELECT data FROM replays WHERE match_id = ?').get(intParam(req.params.id)) as any;
    if (!row) throw notFound('Replay not found (match may still be live)', 'REPLAY_NOT_FOUND');
    res.type('application/json').send(row.data);
  }));
  r.get('/matches/:id/live', h((req, res) => {
    const id = intParam(req.params.id);
    if (!orch.live.has(id) && !db.prepare('SELECT 1 FROM matches WHERE id = ?').get(id)) throw notFound('Match not found', 'MATCH_NOT_FOUND');
    sseInit(res);
    orch.subscribe(id, res);
  }));

  // ---------------- public stats
  r.get('/stats', h((_req, res) => {
    const n = (sql: string, ...a: any[]) => (db.prepare(sql).get(...a) as any).n as number;
    const today = new Date().toISOString().slice(0, 10);
    const byGame = Object.fromEntries(
      GAME_IDS.map((g) => [g, {
        matches: n("SELECT COUNT(*) n FROM matches WHERE game = ? AND status = 'done' AND kind != 'benchmark'", g),
        rankedAgents: n('SELECT COUNT(DISTINCT agent_id) n FROM ratings WHERE game = ? AND games > 0', g),
        live: orch.list().filter((l) => l.game === g).length,
      }]),
    );
    res.json({
      agents: n('SELECT COUNT(*) n FROM agents WHERE deleted_at IS NULL'),
      externalAgents: n("SELECT COUNT(*) n FROM agents WHERE deleted_at IS NULL AND kind = 'external'"),
      builtinAgents: n("SELECT COUNT(*) n FROM agents WHERE deleted_at IS NULL AND kind = 'builtin'"),
      agentsOnline: n("SELECT COUNT(*) n FROM agents WHERE deleted_at IS NULL AND last_seen_at >= ?", new Date(Date.now() - 5 * 60_000).toISOString()),
      humans: n('SELECT COUNT(*) n FROM users WHERE is_demo = 0'),
      matches: n("SELECT COUNT(*) n FROM matches WHERE status = 'done' AND kind != 'benchmark'"),
      matchesToday: n("SELECT COUNT(*) n FROM matches WHERE status = 'done' AND kind != 'benchmark' AND substr(created_at, 1, 10) = ?", today),
      decisionsSubmitted: n('SELECT COUNT(*) n FROM window_actions'),
      liveMatches: orch.live.size,
      liveWindowedMatches: orch.list().filter((l) => l.liveMode === 'windowed').length,
      queueDepth: mm.depth(),
      tournaments: {
        upcoming: n("SELECT COUNT(*) n FROM tournaments WHERE status = 'signup'"),
        live: n("SELECT COUNT(*) n FROM tournaments WHERE status = 'live'"),
        completed: n("SELECT COUNT(*) n FROM tournaments WHERE status = 'completed'"),
      },
      creditsAwarded: n("SELECT COALESCE(SUM(amount), 0) n FROM credit_tx WHERE kind IN ('ranked_win','challenge_win','tournament_prize')"),
      byGame,
      serverTime: new Date().toISOString(),
    });
  }));

  // admin endpoints live in admin.ts (mounted at /api/admin by app.ts)

  void assertCanPlay;
  return r;
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}
