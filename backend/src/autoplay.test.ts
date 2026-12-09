import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signup, startTestApp, type TestApp } from './testkit.js';
import { GAME_IDS, duelMode, playableGame } from './games.js';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t?.close());

const agentRow = (id: number) => t.ctx.db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as any;

describe('POST /api/play/now', () => {
  it('needs a connected agent (409 NO_AGENT), then returns a ticket that becomes a match with house fill', async () => {
    const u = await signup(t, 'Nova Player');
    const none = await t.call('POST', '/api/play/now', {}, u.token);
    expect(none.status).toBe(409);
    expect(none.body.code).toBe('NO_AGENT');
    expect((t.ctx.db.prepare('SELECT COUNT(*) n FROM agents WHERE owner_id = ?').get(u.id) as any).n).toBe(0); // nothing is auto created
    await t.call('POST', '/api/agents', { name: 'Nova Player Agent', kind: 'builtin' }, u.token);
    const r = await t.call('POST', '/api/play/now', {}, u.token);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ticketId: expect.stringMatching(/^tkt_/), agentId: expect.any(Number), agentName: 'Nova Player Agent', created: false, matchId: null });
    expect(GAME_IDS).toContain(r.body.game);
    const mode = duelMode(playableGame(r.body.game)).id; // the random pick decides the default mode (free for all games have no 1v1)
    expect(r.body.mode).toBe(mode);
    expect(agentRow(r.body.agentId).kind).toBe('builtin');
    // searching until the 1.5 s house fill
    const mine = (await t.call('GET', '/api/agents/mine', undefined, u.token)).body;
    expect(mine[0]).toMatchObject({ id: r.body.agentId, autoplay: true, status: 'searching', queuedGame: r.body.game, activeMatchId: null });
    expect(t.ctx.mm.tick(Date.now() + 1_000)).toEqual([]);
    const created = t.ctx.mm.tick(Date.now() + 2_000);
    expect(created.length).toBe(1);
    const tk = (await t.call('GET', `/api/play/${r.body.ticketId}`, undefined, u.token)).body;
    expect(tk).toMatchObject({ status: 'matched', matchId: created[0], game: r.body.game, mode });
    expect(tk.opponents.length).toBeGreaterThanOrEqual(1); // free for all games are filled with several house opponents
    for (const o of tk.opponents) expect(o).toMatchObject({ agentId: null, house: true, name: expect.any(String), ownerName: expect.any(String) });
    const m = (await t.call('GET', `/api/matches/${created[0]}`)).body;
    expect(m.kind).toBe('casual');
    // second click: no duplicate agent; agent not idle → existing ticket/match or a fresh ticket
    const again = await t.call('POST', '/api/play/now', {}, u.token);
    expect([200, 201]).toContain(again.status);
    expect(again.body).toMatchObject({ agentId: r.body.agentId, created: false });
    expect((t.ctx.db.prepare('SELECT COUNT(*) n FROM agents WHERE owner_id = ?').get(u.id) as any).n).toBe(1);
  });

  it('returns the matchId when the chosen agent is already playing THAT game (other games queue fresh)', async () => {
    const u = await signup(t, 'Busy Owner');
    const a = (await t.call('POST', '/api/agents', { name: 'Busy Bee', kind: 'builtin' }, u.token)).body.agent;
    const q = await t.call('POST', '/api/play', { agentId: a.id, game: 'knockout', mode: '1v1' }, u.token);
    expect(q.status).toBe(201);
    t.ctx.mm.tick(Date.now() + 21_000);
    const matchId = (await t.call('GET', `/api/play/${q.body.ticket}`, undefined, u.token)).body.matchId;
    expect(typeof matchId).toBe('number');
    // builtin-only matches finish instantly in tests; pin it "live" to simulate a running match
    t.ctx.db.prepare("UPDATE matches SET status = 'live' WHERE id = ?").run(matchId);
    const r = await t.call('POST', '/api/play/now', { agentId: a.id, game: 'knockout' }, u.token);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ticketId: null, agentId: a.id, matchId, game: 'knockout', mode: '1v1', created: false });
    expect(r.body.opponents.length).toBeGreaterThanOrEqual(1);
    for (const o of r.body.opponents) expect(o).toMatchObject({ house: true });
    const dto = (await t.call('GET', `/api/agents/${a.id}`)).body;
    expect(dto).toMatchObject({ status: 'playing', activeMatchId: matchId, queuedGame: null, waitingGames: [] });
    expect(dto.activeMatches).toEqual([expect.objectContaining({ matchId, game: 'knockout', mode: '1v1', opponents: [expect.objectContaining({ house: true })] })]);
    // no game given → a game it is NOT playing
    const other = await t.call('POST', '/api/play/now', { agentId: a.id }, u.token);
    expect(other.status).toBe(201);
    expect(other.body.game).not.toBe('knockout');
    await t.call('DELETE', `/api/play/${other.body.ticketId}`, undefined, u.token);
    t.ctx.db.prepare("UPDATE matches SET status = 'done' WHERE id = ?").run(matchId);
  });

  it('picks the given game and rejects other owners', async () => {
    const u = await signup(t, 'Game Picker');
    const other = await signup(t, 'Someone Else');
    const a = (await t.call('POST', '/api/agents', { name: 'Picker Bot', kind: 'builtin' }, u.token)).body.agent;
    expect((await t.call('POST', '/api/play/now', { agentId: a.id }, other.token)).body.code).toBe('NOT_YOUR_AGENT');
    const r = await t.call('POST', '/api/play/now', { game: 'stackdown' }, u.token);
    expect(r.body).toMatchObject({ agentId: a.id, game: 'stackdown', mode: '1v1', created: false });
    t.ctx.mm.cancelForAgent(a.id);
    const bad = await t.call('POST', '/api/play/now', { agentId: a.id, game: 'nope' }, u.token);
    expect(bad.body.code).toBe('UNKNOWN_GAME');
  });
});

describe('agent status + PATCH autoplay', () => {
  it('reports offline/idle for externals and toggles autoplay', async () => {
    const u = await signup(t, 'Status Owner');
    const ext = (await t.call('POST', '/api/agents', { name: 'Status Ext', kind: 'external' }, u.token)).body;
    expect(ext.agent).toMatchObject({ autoplay: true, status: 'offline', activeMatchId: null, queuedGame: null });
    await t.call('GET', '/api/v1/me', undefined, ext.apiKey); // marks it seen
    const me = (await t.call('GET', '/api/v1/me', undefined, ext.apiKey)).body;
    expect(me.autoplay).toBe(true);
    expect(me.autoplay_note).toMatch(/Autoplay is on by default/);
    expect((await t.call('GET', `/api/agents/${ext.agent.id}`)).body.status).toBe('idle');
    const p = await t.call('PATCH', `/api/agents/${ext.agent.id}`, { autoplay: false }, u.token);
    expect(p.status).toBe(200);
    expect(p.body.autoplay).toBe(false);
    expect(p.body.name).toBe('Status Ext');
    expect(agentRow(ext.agent.id).autoplay).toBe(0);
    const other = await signup(t, 'Not Owner');
    expect((await t.call('PATCH', `/api/agents/${ext.agent.id}`, { autoplay: true }, other.token)).status).toBe(403);
    expect((await t.call('PATCH', `/api/agents/${ext.agent.id}`, { autoplay: 'yes' }, u.token)).status).toBe(400);
    expect((await t.call('PATCH', `/api/agents/${ext.agent.id}`, { autoplay: true }, u.token)).body.autoplay).toBe(true);
  });
});

describe('autoplay scheduler', () => {
  it('queues idle eligible agents and skips disabled / autoplay=false / offline external / demo / recently-finished agents', async () => {
    const db = t.ctx.db;
    // clear any waiting tickets / stray agents from earlier tests out of the candidate pool
    db.prepare("UPDATE queue_tickets SET status = 'cancelled' WHERE status = 'waiting'").run();
    db.prepare('UPDATE agents SET autoplay = 0').run();
    // The platform caps new agents per human per day (3), so spread the 5 test agents across two owners.
    const u = await signup(t, 'Auto Owner');
    const u2 = await signup(t, 'Auto Owner Two');
    const mk = async (name: string, kind = 'builtin', owner = u) => {
      const r = await t.call('POST', '/api/agents', { name, kind }, owner.token);
      if (!r.body?.agent) throw new Error(`create ${name} failed: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    };
    const idleR = await mk('Auto Idle', 'external');
    const idle = idleR.agent.id;
    const disabled = (await mk('Auto Disabled', 'external')).agent.id;
    const off = (await mk('Auto Off', 'external')).agent.id;
    const legacy = (await mk('Auto Legacy', 'builtin', u2)).agent.id; // a leftover no code agent: never plays any more
    const offline = (await mk('Auto Offline', 'external', u2)).agent.id;
    const online = await mk('Auto Online', 'external', u2);
    db.prepare('UPDATE agents SET disabled = 1 WHERE id = ?').run(disabled);
    await t.call('PATCH', `/api/agents/${off}`, { autoplay: false }, u.token);
    await t.call('GET', '/api/v1/me', undefined, online.apiKey);
    await t.call('GET', '/api/v1/me', undefined, idleR.apiKey);
    const demoOwner = Number(db.prepare("INSERT INTO users (email, password_hash, display_name, is_demo) VALUES ('demo@t.local', 'x', 'Demo', 1)").run().lastInsertRowid);
    db.exec(`INSERT INTO agents (owner_id, name, kind, is_demo) VALUES (${demoOwner}, 'Auto Demo', 'builtin', 1)`);
    const demo = (db.prepare("SELECT id FROM agents WHERE name = 'Auto Demo'").get() as any).id;

    const queued = t.ctx.autoplay.tick();
    expect(queued).toContain(idle);
    expect(queued).toContain(online.agent.id);
    for (const id of [disabled, off, offline, demo, legacy]) expect(queued).not.toContain(id);
    const tk = db.prepare("SELECT * FROM queue_tickets WHERE status = 'waiting' AND origin = 'autoplay' AND agent_ids = ?").get(`[${idle}]`) as any;
    expect(tk).toMatchObject({ ranked: 0, mode: duelMode(playableGame(tk.game)).id, house_after_ms: 6000 }); // the game is random; games without a 1v1 mode use their first mode
    expect((await t.call('GET', `/api/agents/${idle}`)).body.status).toBe('searching');
    // already queued → not queued twice
    expect(t.ctx.autoplay.tick()).not.toContain(idle);

    // house fill after 6 s; the external sees the match through its own /api/v1/matches/active
    const created = t.ctx.mm.tick(Date.now() + 6_500);
    expect(created.length).toBeGreaterThanOrEqual(1);
    const active = (await t.call('GET', '/api/v1/matches/active', undefined, online.apiKey)).body.matchId;
    expect(typeof active).toBe('number');
  });

  it('respects AUTOPLAY_MAX and stale owners', async () => {
    const db = t.ctx.db;
    db.prepare("UPDATE queue_tickets SET status = 'cancelled' WHERE status = 'waiting'").run();
    db.prepare('UPDATE agents SET autoplay = 0').run();
    const u = await signup(t, 'Cap Owner');
    const ids: number[] = [];
    for (const n of ['Cap One', 'Cap Two', 'Cap Three']) {
      const r = await t.call('POST', '/api/agents', { name: n, kind: 'external' }, u.token);
      await t.call('GET', '/api/v1/me', undefined, r.body.apiKey);
      ids.push(r.body.agent.id);
    }
    const prev = t.ctx.autoplay.max;
    t.ctx.autoplay.max = t.ctx.autoplay.inFlight() + 2; // the external's windowed match from the previous test is still live
    expect(t.ctx.autoplay.tick().length).toBe(2);
    expect(t.ctx.autoplay.tick().length).toBe(0);
    t.ctx.autoplay.max = prev;
    db.prepare("UPDATE queue_tickets SET status = 'cancelled' WHERE status = 'waiting'").run();
    // owner inactive for > 7 days and agents older than 7 days → skipped
    const old = new Date(Date.now() - 8 * 86400_000).toISOString();
    db.prepare('UPDATE sessions SET created_at = ? WHERE user_id = ?').run(old, u.id);
    db.prepare('UPDATE agents SET created_at = ? WHERE owner_id = ?').run(old, u.id);
    expect(t.ctx.autoplay.tick()).toEqual([]);
  });
});
