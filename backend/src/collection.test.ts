import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import * as sim from '@vortrix/sim';

process.env.LOG_LEVEL = 'silent';
process.env.DISABLE_RATE_LIMIT = '1';
process.env.COLLECTION_BENCH_SEEDS = '2';

const { createApp } = await import('./app.js');
const { applySignatureLiveries } = await import('./collection.js');

let ctx: ReturnType<typeof createApp>;
let server: Server;
let base = '';
async function call(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(base + '/api' + path, {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

beforeAll(async () => {
  ctx = createApp(':memory:', { background: false });
  server = ctx.app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server?.close(); ctx?.close(); });

describe('signature collection API', () => {
  it('benchmarks all 15 tops with real duels and ranks them', async () => {
    const r = await call('GET', '/collection');
    expect(r.status).toBe(200);
    expect(r.body.tops).toHaveLength(15);
    const n = 15, pairs = (n * (n - 1)) / 2;
    expect(r.body.benchmark.totalMatches).toBe(pairs * 2);
    expect(r.body.benchmark.format).toBe('1v1');
    const ranks = r.body.tops.map((t: any) => t.benchmark.rank);
    expect(ranks).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    const wins = r.body.tops.reduce((s: number, t: any) => s + t.benchmark.wins, 0);
    const losses = r.body.tops.reduce((s: number, t: any) => s + t.benchmark.losses, 0);
    expect(wins).toBe(losses); // every duel has one winner and one loser (draws counted separately)
    for (const t of r.body.tops) {
      expect(t.stats).toEqual(sim.computeStats(t.top));
      expect(t.benchmark.games).toBe((n - 1) * 2);
      expect(t.benchmark.matchIds.length).toBeGreaterThan(0);
    }
    // ratings are monotone in rank
    const ratings = r.body.tops.map((t: any) => t.benchmark.rating);
    expect([...ratings].sort((a, b) => b - a)).toEqual(ratings);
    // stored duels are watchable but never listed or rated
    const mid = r.body.tops[0].benchmark.matchIds[0];
    expect((await call('GET', `/matches/${mid}/replay`)).status).toBe(200);
    expect((await call('GET', `/matches/${mid}`)).body.kind).toBe('benchmark');
    const list = await call('GET', '/matches?limit=200');
    expect(list.body.every((m: any) => m.kind !== 'benchmark')).toBe(true);
    expect((await call('GET', '/leaderboard/agents')).body).toHaveLength(0);
    // cached: second call returns the same computation
    const again = await call('GET', '/collection');
    expect(again.body.benchmark.computedAt).toBe(r.body.benchmark.computedAt);
  }, 60000);

  it('detail includes head-to-head; unknown id 404s', async () => {
    const r = await call('GET', '/collection/glacier-bastion');
    expect(r.status).toBe(200);
    expect(r.body.h2h).toHaveLength(14);
    expect((await call('GET', '/collection/nope')).status).toBe(404);
  });

  it('adopt requires auth and creates a normal agent', async () => {
    expect((await call('POST', '/collection/violet-eclipse/adopt', {})).status).toBe(401);
    const token = (await call('POST', '/auth/register', { email: 'collector@example.com', password: 'password123' })).body.token;
    const r = await call('POST', '/collection/violet-eclipse/adopt', {}, token);
    expect(r.status).toBe(201);
    const a = await call('GET', `/agents/${r.body.agentId}`);
    expect(a.body.name).toBe('Violet Eclipse');
    expect(a.body.top).toEqual(sim.COLLECTION_BY_ID['violet-eclipse'].top);
    expect(a.body.strategy.preset).toBe('stamina-master');
    expect((await call('POST', '/collection/nope/adopt', {}, token)).status).toBe(404);
  });

  it('signature liveries are idempotent', () => {
    const db = ctx.db;
    db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES ('demo@t.local', 'x', 'Demo')").run();
    const uid = (db.prepare("SELECT id FROM users WHERE email = 'demo@t.local'").get() as any).id;
    const aid = Number(db.prepare("INSERT INTO agents (owner_id, name, kind, is_demo) VALUES (?, ?, 'builtin', 1)").run(uid, 'Demo A').lastInsertRowid);
    db.prepare("INSERT INTO agent_games (agent_id, game, loadout, strategy) VALUES (?, 'spin', ?, ?)").run(aid, JSON.stringify(sim.defaultTop('attack')), JSON.stringify(sim.presetStrategy('aggressive-hunter')));
    expect(applySignatureLiveries(db)).toBe(1);
    expect(applySignatureLiveries(db)).toBe(0);
    const v = db.prepare("SELECT loadout, strategy FROM agent_games WHERE agent_id = ? AND game = 'spin'").get(aid) as any;
    expect(sim.COLLECTION.some((c) => JSON.stringify(c.top) === v.loadout)).toBe(true);
    expect(JSON.parse(v.strategy).preset).toBe('aggressive-hunter');
  });
});
