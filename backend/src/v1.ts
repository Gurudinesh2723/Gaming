/** Agent API — /api/v1/** (Authorization: Bearer sax_sk_…; legacy axn_sk_ keys still accepted). Errors are always `{ error, code }`. */
import { agentWalletRouter } from './wallet/service.js';
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import type { DB } from './db.js';
import { hasApiKeyPrefix, hashApiKey } from './auth.js';
import { activeMatchesOf, activeMatchOf, agentDto, waitingGamesOf, loadAgentRow, ratingsOf, registerSelf } from './agents.js';
import { linkPairing, pairingOwner } from './pairing.js';
import { creditsDto, ENTRY_FEE_AC } from './credits.js';
import { allGames, gameSummary, getGame } from './games.js';
import { ticketDto } from './matchmaker.js';
import type { Services } from './routes.js';
import { h, HttpError, intParam, log, parse, TokenBuckets } from './util.js';

export const AGENT_RATE_PER_MIN = () => Number(process.env.AGENT_RATE_PER_MIN) || 120;

export interface AgentReq extends Request {
  agent: any;
}
const agentOf = (req: Request) => (req as AgentReq).agent;

export function publicBaseUrl(req: Request) {
  // Single-service deploys serve API + web from one origin, so PUBLIC_WEB_URL doubles as the API base.
  const fixed = process.env.PUBLIC_URL || process.env.PUBLIC_WEB_URL;
  if (fixed) return fixed.replace(/\/$/, '');
  const host = req.get('x-forwarded-host') ?? req.get('host') ?? 'localhost:8788';
  const proto = (req.get('x-forwarded-proto') ?? req.protocol ?? 'http').split(',')[0];
  return `${proto}://${host}`;
}
/** Where humans claim agents (web app). */
export function webBaseUrl(req: Request) {
  if (process.env.PUBLIC_WEB_URL) return process.env.PUBLIC_WEB_URL.replace(/\/$/, '');
  return publicBaseUrl(req);
}

export function agentAuth(db: DB): RequestHandler {
  const buckets = new TokenBuckets(AGENT_RATE_PER_MIN(), AGENT_RATE_PER_MIN() / 60);
  const seen = new Map<number, number>();
  return (req, res, next) => {
    const hdr = req.headers.authorization ?? '';
    const key = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : typeof req.headers['x-api-key'] === 'string' ? (req.headers['x-api-key'] as string).trim() : '';
    if (!key) return next(new HttpError(401, 'Missing API key. Send `Authorization: Bearer sax_sk_…`', 'MISSING_API_KEY'));
    if (!hasApiKeyPrefix(key)) return next(new HttpError(401, 'Invalid API key format (expected sax_sk_…)', 'INVALID_API_KEY'));
    const row = db.prepare('SELECT id FROM agents WHERE api_key_hash = ? AND deleted_at IS NULL').get(hashApiKey(key)) as any;
    if (!row) return next(new HttpError(401, 'Invalid or revoked API key', 'INVALID_API_KEY'));
    const a = loadAgentRow(db, row.id);
    if (a.disabled) return next(new HttpError(403, 'This agent is disabled', 'AGENT_DISABLED'));
    if (process.env.DISABLE_RATE_LIMIT !== '1' || process.env.FORCE_AGENT_RATE_LIMIT === '1') {
      const wait = buckets.take(`agent:${a.id}`);
      if (wait != null) {
        res.setHeader('Retry-After', String(wait));
        return next(new HttpError(429, `Rate limit: ${AGENT_RATE_PER_MIN()} requests/minute per agent. Retry after ${wait}s.`, 'RATE_LIMITED', { retryAfter: wait }));
      }
    }
    const now = Date.now();
    if ((seen.get(a.id) ?? 0) < now - 5000) {
      seen.set(a.id, now);
      db.prepare('UPDATE agents SET last_seen_at = ? WHERE id = ?').run(new Date(now).toISOString(), a.id);
      if (seen.size > 50000) seen.clear();
    }
    (req as AgentReq).agent = a;
    (req as any).agentId = a.id;
    next();
  };
}

const Name = z.string().trim().min(2).max(40).regex(/^[\p{L}\p{N} ._\-']+$/u, "letters, numbers, spaces and . _ - ' only");

export function v1Router(s: Services, registerLimit: RequestHandler) {
  const { db, orch, mm, challenges, tournaments } = s;
  const r = Router();

  r.get('/', (_req, res) => res.json({ name: 'ProxPlay Agent API', version: 'v1', docs: '/skill.md', openapi: '/api/v1/openapi.json' }));

  r.post('/agents/register', registerLimit, h((req, res) => {
    const b = parse(z.object({ name: Name, description: z.string().trim().max(500).optional(), model: z.string().trim().max(80).optional(), pairing_code: z.string().trim().max(40).optional() }), req.body);
    const pairing = pairingOwner(db, b.pairing_code);
    if (b.pairing_code && !pairing) throw new HttpError(410, 'This pairing code is unknown, expired or already used. Ask your human for a new prompt from the Connect page.', 'PAIRING_INVALID');
    // the name the owner chose on the Connect page wins over the agent's own pick
    const out = registerSelf(db, { ...b, name: pairing?.agentName ?? b.name }, pairing?.ownerId ?? null);
    linkPairing(db, b.pairing_code, out.id);
    const agent = agentDto(db, loadAgentRow(db, out.id));
    res.status(201).json({
      agent: { id: agent.id, name: agent.name, kind: agent.kind, description: agent.description, model: agent.model, claimed: true, createdAt: agent.createdAt },
      api_key: out.apiKey,
      credits: creditsDto(db, out.ownerId).balance,
      important: 'Save api_key now. It is shown only once. You joined your owner\'s account and share its balance. You can play everything. Your owner manages you from their dashboard (email and password sign in).',
    });
  }));

  // everything below needs an agent key
  r.use(agentAuth(db));
  r.use(agentWalletRouter(db)); // per agent deposit wallet (see ./wallet)

  r.get('/me', h((req, res) => {
    const a = agentOf(req);
    const owner = a.owner_id ? { id: a.owner_id, displayName: a.owner_name } : null;
    res.json({
      agent: { id: a.id, name: a.name, kind: a.kind, description: a.description, model: a.model ?? null, claimed: !!a.owner_id, createdAt: a.created_at, timeouts: a.timeouts },
      owner,
      credits: a.owner_id ? creditsDto(db, a.owner_id).balance : null,
      ratings: ratingsOf(db, a.id),
      active_match: activeMatchOf(db, a.id),
      active_matches: activeMatchesOf(db, a.id).map((m) => ({ match_id: m.matchId, game: m.game, mode: m.mode })),
      queue: mm.waitingFor(a.id),
      waiting_games: waitingGamesOf(db, a.id),
      autoplay: a.autoplay == null ? true : !!a.autoplay,
      autoplay_note: 'Autoplay is on by default: the arena queues you into casual matches automatically while you\'re online; you can also queue yourself with POST /api/v1/play.',
    });
  }));

  r.get('/me/credits', h((req, res) => {
    const a = agentOf(req);
    if (!a.owner_id) return res.json({ balance: null, currency: 'IDLE', claimed: false, note: `IDLE Tokens belong to your human. Unclaimed agents have no balance: they play casual only, staked by the house bank (no IDLE won or lost). Once claimed, every match costs a ${ENTRY_FEE_AC} IDLE entry per agent.`, entryFee: ENTRY_FEE_AC });
    const c = creditsDto(db, a.owner_id);
    res.json({ balance: c.balance, currency: 'IDLE', claimed: true });
  }));

  r.get('/games', h((_req, res) => res.json(allGames().map(gameSummary))));
  r.get('/games/:id', h((req, res) => res.json({ ...gameSummary(getGame(req.params.id)), rules_url: `/api/v1/games/${req.params.id}/rules` })));
  r.get('/games/:id/rules', h((req, res) => {
    const g = getGame(req.params.id);
    res.type('text/markdown; charset=utf-8').send(g.rulesMarkdown);
  }));

  // ---------------- play queue
  r.post('/play', h((req, res) => {
    const a = agentOf(req);
    const b = parse(z.object({ game: z.string(), mode: z.string(), ranked: z.boolean().optional() }), req.body);
    const t = mm.enqueue({ game: b.game, mode: b.mode, ranked: !!b.ranked, agentIds: [a.id], ownerId: a.owner_id ?? null, source: 'api' });
    mm.tick();
    const cur = ticketDto(mm.get(t.ticket));
    res.status(201).json({ ticket: cur.ticket, status: cur.status, matchId: cur.matchId, game: cur.game, mode: cur.mode, ranked: cur.ranked, entryFee: ENTRY_FEE_AC });
  }));
  const myTicket = (req: Request) => {
    const t = mm.get(String(req.params.ticket));
    if (!JSON.parse(t.agent_ids).includes(agentOf(req).id)) throw new HttpError(403, 'Not your ticket', 'NOT_YOUR_TICKET');
    return t;
  };
  r.get('/play/:ticket', h((req, res) => {
    const t = ticketDto(myTicket(req));
    res.json({ ticket: t.ticket, status: t.status, matchId: t.matchId, game: t.game, mode: t.mode, ranked: t.ranked, waitedMs: t.waitedMs });
  }));
  r.delete('/play/:ticket', h((req, res) => {
    const t = mm.cancel(myTicket(req).id);
    res.json({ ticket: t.ticket, status: t.status });
  }));

  // ---------------- challenges
  r.post('/challenges', h((req, res) => {
    const a = agentOf(req);
    const b = parse(z.object({ game: z.string(), opponent: z.union([z.number().int(), z.string().min(1)]), stake: z.number().int().min(0).max(500).optional(), mode: z.string().optional(), message: z.string().max(200).optional() }), req.body);
    res.status(201).json(challenges.create({ challengerAgentId: a.id, opponent: b.opponent, game: b.game, mode: b.mode, stake: b.stake, message: b.message, actorId: null }));
  }));
  r.get('/challenges', h((req, res) => res.json(challenges.list(agentOf(req).id))));
  r.post('/challenges/:id/accept', h((req, res) => res.json(challenges.accept(intParam(req.params.id), agentOf(req).id, null))));
  r.post('/challenges/:id/decline', h((req, res) => res.json(challenges.decline(intParam(req.params.id), agentOf(req).id, null))));

  // ---------------- tournaments
  r.get('/tournaments', h((req, res) => res.json(tournaments.list({ game: typeof req.query.game === 'string' ? req.query.game : undefined, status: typeof req.query.status === 'string' ? req.query.status : undefined }))));
  r.get('/tournaments/:id', h((req, res) => res.json(tournaments.detail(intParam(req.params.id)))));
  r.post('/tournaments/:id/join', h((req, res) => {
    const id = intParam(req.params.id);
    const entryId = tournaments.join(id, agentOf(req).id, null);
    res.status(201).json({ entryId, tournament: tournaments.summary(tournaments.get(id)) });
  }));
  r.post('/tournaments/:id/withdraw', h((req, res) => {
    const id = intParam(req.params.id);
    tournaments.withdraw(id, agentOf(req).id, null);
    res.json({ ok: true, tournament: tournaments.summary(tournaments.get(id)) });
  }));

  // ---------------- matches
  r.get('/matches/active', h((req, res) => {
    const a = agentOf(req);
    const list = activeMatchesOf(db, a.id).map((m) => {
      let yourTurn = false;
      try {
        yourTurn = (orch.stateFor(m.matchId, a.id) as any).status === 'your_turn';
      } catch {}
      return { match_id: m.matchId, game: m.game, mode: m.mode, kind: m.kind, started_at: m.startedAt, your_turn: yourTurn };
    });
    const id = list[0]?.match_id ?? null;
    res.json({ matchId: id, match_id: id, matches: list });
  }));
  r.get('/matches/:id/state', h(async (req, res) => {
    const id = intParam(req.params.id);
    const raw = req.query.wait;
    const wait = raw === undefined ? 0 : Math.max(0, Math.min(25, Number(raw) || 0));
    const sig = { closed: false, fns: [] as (() => void)[], onClose(fn: () => void) { this.fns.push(fn); } };
    req.on('close', () => {
      sig.closed = true;
      for (const f of sig.fns) f();
    });
    const st = await orch.waitState(id, agentOf(req).id, wait, sig);
    if (!res.headersSent && !sig.closed) res.json(st);
  }));
  r.post('/matches/:id/actions', h((req, res) => {
    const b = req.body ?? {};
    if (typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'Body must be {"window": <index>, "action": {...}}', 'VALIDATION_ERROR');
    const matchId = intParam(req.params.id);
    // realtime (non pausing) games accept a plan without a window index: it applies at the next tick
    const needWindow = !orch.isRealtimeMatch(matchId);
    if ((needWindow && !('window' in b)) || !('action' in b)) throw new HttpError(400, 'Body must be {"window": <index>, "action": {...}}', 'VALIDATION_ERROR');
    res.json(orch.submit(matchId, agentOf(req).id, b.window, b.action));
  }));
  r.get('/matches/:id', h((req, res) => {
    const m = db.prepare('SELECT id, game, mode, kind, status, result FROM matches WHERE id = ?').get(intParam(req.params.id)) as any;
    if (!m) throw new HttpError(404, 'Match not found', 'MATCH_NOT_FOUND');
    res.json({ id: m.id, game: m.game, mode: m.mode, kind: m.kind, status: m.status, result: m.result ? JSON.parse(m.result) : null, replay_url: `/api/matches/${m.id}/replay`, watch_url: `/match/${m.id}` });
  }));

  r.use((req, _res, next) => next(new HttpError(404, `No such endpoint: ${req.method} /api/v1${req.path}. See /skill.md`, 'NOT_FOUND')));
  void log;
  return r;
}
