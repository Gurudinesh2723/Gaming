/** Test helpers (in-memory app on an ephemeral port). Only imported by *.test.ts. */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, type AppOptions } from './app.js';
import { hashPassword } from './auth.js';
import { grantSignup } from './credits.js';
import { agentDto, createAgent, loadAgentRow } from './agents.js';
import { HttpError } from './util.js';

process.env.LOG_LEVEL = 'silent';
process.env.DISABLE_RATE_LIMIT ??= '1';
process.env.TOURNAMENT_SCHEDULER = '0';
process.env.SHOWCASE = '0';
process.env.HOUSE_COUNT ??= '200'; // plenty of house agents: tests that fill many seats at once are not limited by the admin cap (houseAgents.test.ts tests the cap)
process.env.SHOW_PAUSED_GAMES ??= '1'; // keep paused games' engines covered by the API tests

export interface TestApp {
  ctx: ReturnType<typeof createApp>;
  server: Server;
  base: string;
  call: (method: string, path: string, body?: unknown, token?: string, headers?: Record<string, string>) => Promise<{ status: number; body: any; headers: Headers }>;
  close: () => void;
}

export async function startTestApp(opts: AppOptions = {}): Promise<TestApp> {
  const ctx = createApp(':memory:', { background: false, builtinLive: false, ...opts });
  const server = ctx.app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call: TestApp['call'] = async (method, path, body, token, headers = {}) => {
    // Players can no longer create no code (builtin) agents over HTTP. Many engine tests still need a quick in process
    // fighter, so a builtin create is routed straight to createAgent (what legacy no code agents still are in the database).
    // Send the header `x-real-route: 1` to exercise the real route (it rejects builtin).
    if (method === 'POST' && path === '/api/agents' && (body as any)?.kind === 'builtin' && token && !headers['x-real-route']) {
      const me = await call('GET', '/api/auth/me', undefined, token);
      const u = me.body?.user ?? me.body;
      try {
        const out = createAgent(ctx.db, { id: u.id, role: u.role }, { name: (body as any).name, kind: 'builtin' });
        const agent = agentDto(ctx.db, loadAgentRow(ctx.db, out.id), { viewerId: u.id, viewerRole: u.role });
        return { status: 201, body: { agent, ...agent, bonus: out.bonus }, headers: new Headers() };
      } catch (e) {
        if (e instanceof HttpError) return { status: e.status, body: { error: e.message, code: e.code }, headers: new Headers() };
        throw e;
      }
    }
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {}
    return { status: res.status, body: parsed, headers: res.headers };
  };
  return {
    ctx, server, base, call,
    close: () => {
      server.closeAllConnections?.();
      server.close();
      ctx.close();
    },
  };
}

/** Creates a player account directly in the database (what POST /api/auth/register does, without the HTTP round trip). */
export async function signup(t: TestApp, name: string) {
  const email = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@t.local`;
  const id = Number(t.ctx.db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES (?, ?, ?)").run(email, hashPassword('password123'), name).lastInsertRowid);
  grantSignup(t.ctx.db, id);
  return { token: t.ctx.auth.issue(id), id };
}

let ownerSeq = 0;
/**
 * The real connect flow for an agent: an owner account (a fresh one per agent unless `owner` is given) opens a pairing and
 * the agent registers with its code. Returns the registration response body ({agent, api_key, credits}) plus the owner.
 */
export async function registerAgent(t: TestApp, name: string, owner?: { token: string; id: number }, extra: Record<string, unknown> = {}) {
  const o = owner ?? (await signup(t, `Owner ${name} ${++ownerSeq}`));
  const p = await t.call('POST', '/api/connect/pairings', {}, o.token);
  if (p.status !== 201) throw new Error(`pairing failed: ${p.status} ${JSON.stringify(p.body)}`);
  const r = await t.call('POST', '/api/v1/agents/register', { name, pairing_code: p.body.code, ...extra });
  if (r.status !== 201) throw new Error(`register failed: ${r.status} ${JSON.stringify(r.body)}`);
  return { ...r.body, owner: o, pairing: p.body };
}

export function mkAdmin(t: TestApp, email = 'admin@t.local') {
  const id = Number(t.ctx.db.prepare("INSERT INTO users (email, password_hash, display_name, role) VALUES (?, ?, 'Admin', 'admin')").run(email, hashPassword('password123')).lastInsertRowid);
  grantSignup(t.ctx.db, id);
  return id;
}

export async function login(t: TestApp, email: string) {
  const r = await t.call('POST', '/api/auth/login', { email, password: 'password123' });
  return r.body.token as string;
}

/** Plays a whole windowed match as one external agent, choosing actions with `choose`. Returns the final state. */
export async function playOut(t: TestApp, key: string, matchId: number, choose: (s: any) => unknown, opts: { maxWindows?: number; skip?: (idx: number) => boolean } = {}) {
  let windows = 0;
  for (let i = 0; i < 2000; i++) {
    const s = (await t.call('GET', `/api/v1/matches/${matchId}/state?wait=5`, undefined, key)).body;
    if (s.status === 'ended') return { state: s, windows };
    if (s.status === 'your_turn') {
      windows++;
      if (opts.skip?.(s.window.index)) {
        t.ctx.orch.forceDeadline(matchId);
        continue;
      }
      const r = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: s.window.index, action: choose(s) }, key);
      if (r.status !== 200 && r.body?.code !== 'WINDOW_CLOSED') throw new Error(`action rejected ${r.status} ${JSON.stringify(r.body)}`);
    }
  }
  throw new Error('match did not end');
}

/** Minimal valid action per game from legal_actions/observation. */
export function simpleAction(s: any): unknown {
  if (s.game === 'spin') return { stance: 'attack' };
  if (s.game === 'smash') return { maneuver: 'ram', throttle: 1, boost: false, brace: false };
  if (s.game === 'stackdown') return s.legal_actions?.example ?? { type: 'draw' };
  if (s.game === 'chess') return s.legal_actions?.example ?? { move: 'e2e4' };
  if (s.game === 'dotsboxes') return s.legal_actions?.example ?? { line: 'h-0-0' };
  if (s.game === 'cricket') return s.legal_actions?.example ?? { shot: 'drive' };
  if (s.game === 'poker') return s.legal_actions?.example ?? { action: 'check' };
  if (s.game === 'chainburst') return s.legal_actions?.example ?? { cell: [0, 0] };
  if (s.game === 'corerun') return s.legal_actions?.example ?? { tile: 0 };
  if (s.game === 'spirerings') return s.legal_actions?.example ?? { dir: 'cw', rotate: null, card: null };
  if (s.game === 'relicrush') return s.legal_actions?.example ?? { lane: 'center' };
  if (s.game === 'freezeline') return s.legal_actions?.example ?? { pace: 'jog', brake: 'cue', restart: 'chime' };
  if (s.game === 'prismcircuit') return s.legal_actions?.example ?? { choice: 'move' };
  if (s.game === 'stormisle') return s.legal_actions?.example ?? { goto: [0, 0], stance: 'loot', target: null, use: 'none' };
  if (s.game === 'chaosrun') return s.legal_actions?.example ?? { lane: 0, pace: 'go', ability: 'jump' };
  if (s.game === 'tankriot') return s.legal_actions?.example ?? { weapon: 'shield' };
  if (s.game === 'quaddrop') return s.legal_actions?.example ?? { type: 'drop', column: 3 };
  if (s.game === 'fleetstrike') return s.legal_actions?.example ?? { type: 'deploy', formation: 'spread' };
  if (s.game === 'turbodrift') return { lane: 'inside', throttle: 1, boost: false, drift: true };
  return { move: 'jab', target: 'head' };
}
