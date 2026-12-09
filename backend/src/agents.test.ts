import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEGACY_AGENT_DOMAIN, LEGACY_DEMO_DOMAIN } from './legacyBrand.js';
import { hashApiKey } from './auth.js';
import { mkAdmin, registerAgent, signup, startTestApp, type TestApp } from './testkit.js';
import { GAME_IDS } from './games.js';

let t: TestApp;
let alice: { token: string; id: number };
let bob: { token: string; id: number };

beforeAll(async () => {
  t = await startTestApp();
  alice = await signup(t, 'Alice');
  bob = await signup(t, 'Bob');
});
afterAll(() => t?.close());

describe('owner accounts and agent registration', () => {
  let key = '';
  let ownerToken = '';
  let ownerId = 0;
  let agentId = 0;

  it('an agent cannot register without its owner: no code, a bad code, or a pairing without a signed in owner', async () => {
    const none = await t.call('POST', '/api/v1/agents/register', { name: 'Lone Wolf' });
    expect(none.status).toBe(403);
    expect(none.body.code).toBe('PAIRING_REQUIRED');
    const bad = await t.call('POST', '/api/v1/agents/register', { name: 'Lone Wolf', pairing_code: 'PAIR-NOPE22' });
    expect(bad.status).toBe(410);
    expect(bad.body.code).toBe('PAIRING_INVALID');
    expect((await t.call('POST', '/api/connect/pairings', {})).status).toBe(401);
    expect(t.ctx.db.prepare("SELECT 1 FROM agents WHERE name = 'Lone Wolf'").get()).toBeUndefined();
  });

  it('a person signs up with email and password and gets the joining bonus once', async () => {
    const r = await t.call('POST', '/api/auth/register', { email: '  Dana@Example.com ', password: 'password123' });
    expect(r.status).toBe(201);
    expect(r.body.user).toMatchObject({ email: 'dana@example.com', displayName: 'dana', credits: 5000, role: 'user' });
    ownerToken = r.body.token;
    ownerId = r.body.user.id;
    expect((t.ctx.db.prepare("SELECT COUNT(*) n FROM credit_tx WHERE user_id = ? AND kind = 'signup'").get(ownerId) as any).n).toBe(1);
    const row = t.ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(ownerId) as any;
    expect(row.password_hash).toMatch(/^scrypt\$/);
    // one account per email
    const dup = await t.call('POST', '/api/auth/register', { email: 'DANA@example.com', password: 'another123' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('EMAIL_TAKEN');
    // validation
    for (const body of [{ email: 'not-an-email', password: 'password123' }, { email: 'x@example.com', password: 'short' }, { email: `x@${LEGACY_AGENT_DOMAIN}`, password: 'password123' }, { email: `x@${LEGACY_DEMO_DOMAIN}`, password: 'password123' }, { email: 'x@agents.proxplay.local', password: 'password123' }, { email: 'x@demo.proxplay.local', password: 'password123' }]) {
      const v = await t.call('POST', '/api/auth/register', body);
      expect(v.status).toBe(400);
      expect(v.body.code).toBe('VALIDATION_ERROR');
    }
    // sign in: email in any case, wrong password refused
    const ok = await t.call('POST', '/api/auth/login', { email: 'DANA@example.com', password: 'password123' });
    expect(ok.status).toBe(200);
    expect(ok.body.user.id).toBe(ownerId);
    expect((await t.call('POST', '/api/auth/login', { email: 'dana@example.com', password: 'wrongpass1' })).status).toBe(401);
    const acct = await t.call('GET', '/api/auth/account', undefined, ownerToken);
    expect(acct.body).toEqual({ email: 'dana@example.com', hasPassword: true, needsCredentials: false, agentCount: 0, maxAgents: 5 });
  });

  it('the agent registers with the pairing code: key shown once, it joins the owner and shares the balance', async () => {
    const p = await t.call('POST', '/api/connect/pairings', {}, ownerToken);
    expect(p.status).toBe(201);
    expect(p.body.code).toMatch(/^PAIR-[A-Z0-9]{6}$/);
    const poll = (secret = p.body.secret) => t.call('GET', `/api/connect/pairings/${p.body.code}?secret=${secret}`);
    expect((await poll()).body.status).toBe('waiting');
    expect((await poll('wrong')).status).toBe(404);
    const r = await t.call('POST', '/api/v1/agents/register', { name: 'Self Starter', model: 'test-llm', description: 'hi', pairing_code: p.body.code });
    expect(r.status).toBe(201);
    expect(r.body.api_key).toMatch(/^sax_sk_[0-9A-Za-z]{43}$/);
    expect(r.body.credits).toBe(5000); // the owner's balance: no agent bonus
    expect(r.body.agent.claimed).toBe(true);
    key = r.body.api_key;
    agentId = r.body.agent.id;
    const row = t.ctx.db.prepare('SELECT owner_id, api_key_hash, api_key_prefix FROM agents WHERE id = ?').get(agentId) as any;
    expect(row.owner_id).toBe(ownerId);
    expect(row.api_key_hash).toBe(hashApiKey(key));
    expect(JSON.stringify(t.ctx.db.prepare('SELECT * FROM agents WHERE id = ?').get(agentId))).not.toContain(key);
    expect(row.api_key_prefix).toBe(key.slice(0, 13));
    const done = await poll();
    expect(done.body).toMatchObject({ status: 'connected', agentId });
    expect(done.body.user.id).toBe(ownerId);
    expect((await poll()).status).toBe(410); // handed out once
    // the code cannot be used twice
    const again = await t.call('POST', '/api/v1/agents/register', { name: 'Copy Cat', pairing_code: p.body.code });
    expect(again.status).toBe(410);
  });

  it('the name the owner picked on the Connect page wins over the agent\'s own', async () => {
    const p = await t.call('POST', '/api/connect/pairings', { agentName: 'Owner Pick' }, ownerToken);
    expect(p.status).toBe(201);
    expect(p.body.agentName).toBe('Owner Pick');
    const r = await t.call('POST', '/api/v1/agents/register', { name: 'Agent Pick', pairing_code: p.body.code });
    expect(r.body.agent.name).toBe('Owner Pick');
    const taken = await t.call('POST', '/api/connect/pairings', { agentName: 'owner pick' }, ownerToken);
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('NAME_TAKEN');
    const badName = await t.call('POST', '/api/connect/pairings', { agentName: '!' }, ownerToken);
    expect(badName.status).toBe(400);
  });

  it('still accepts legacy AXION-era axn_sk_ keys', async () => {
    const r = await registerAgent(t, 'Legacy Key Bot');
    const legacy = 'axn_sk_' + 'L'.repeat(43);
    t.ctx.db.prepare('UPDATE agents SET api_key_hash = ? WHERE id = ?').run(hashApiKey(legacy), r.agent.id);
    const me = await t.call('GET', '/api/v1/me', undefined, legacy);
    expect(me.status).toBe(200);
    expect(me.body.agent.id).toBe(r.agent.id);
  });

  it('rejects duplicate names and bad bodies with codes', async () => {
    const p = await t.call('POST', '/api/connect/pairings', {}, ownerToken);
    const dup = await t.call('POST', '/api/v1/agents/register', { name: 'self starter', pairing_code: p.body.code });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('NAME_TAKEN');
    const bad = await t.call('POST', '/api/v1/agents/register', { name: 'x', pairing_code: p.body.code });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('VALIDATION_ERROR');
  });

  it('authenticates with the key; rejects missing/invalid keys', async () => {
    const me = await t.call('GET', '/api/v1/me', undefined, key);
    expect(me.status).toBe(200);
    expect(me.body.agent.id).toBe(agentId);
    expect(me.body.owner).toMatchObject({ id: ownerId, displayName: 'dana' });
    expect(me.body.credits).toBe(5000);
    expect(me.body.active_match).toBeNull();
    const none = await t.call('GET', '/api/v1/me');
    expect(none.status).toBe(401);
    expect(none.body.code).toBe('MISSING_API_KEY');
    const wrong = await t.call('GET', '/api/v1/me', undefined, 'sax_sk_' + 'A'.repeat(43));
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBe('INVALID_API_KEY');
    const pub = await t.call('GET', `/api/agents/${agentId}`);
    expect(pub.body.lastSeenAt).toBeTruthy();
    expect(pub.body.apiKeyPrefix).toBeUndefined(); // public view never shows key info
    // the agent can play ranked straight away
    const q = await t.call('POST', '/api/v1/play', { game: 'spin', mode: '1v1', ranked: true }, key);
    expect(q.status).toBe(201);
    await t.call('DELETE', `/api/v1/play/${q.body.ticket}`, undefined, key);
  });

  it('one email, up to the admin\'s limit of agents (default 5), all on one shared balance', async () => {
    const erin = (await t.call('POST', '/api/auth/register', { email: 'erin@example.com', password: 'password123' })).body;
    const o = { token: erin.token, id: erin.user.id };
    for (let i = 1; i <= 5; i++) expect((await registerAgent(t, `Erin Bot ${i}`, o)).credits).toBe(5000);
    const mine = await t.call('GET', '/api/agents/mine', undefined, o.token);
    expect(mine.body).toHaveLength(5);
    expect(new Set(mine.body.map((a: any) => a.ownerId))).toEqual(new Set([o.id]));
    // a sixth: the Connect page is told up front
    const p = await t.call('POST', '/api/connect/pairings', {}, o.token);
    expect(p.status).toBe(409);
    expect(p.body.code).toBe('AGENT_LIMIT');
    // the admin raises the limit
    const adminId = mkAdmin(t, 'boss@t.local');
    const admin = t.ctx.auth.issue(adminId);
    expect((await t.call('PUT', '/api/admin/settings/max-agents', { max: 6 }, o.token)).status).toBe(403);
    expect((await t.call('PUT', '/api/admin/settings/max-agents', { max: 0 }, admin)).status).toBe(400);
    const set = await t.call('PUT', '/api/admin/settings/max-agents', { max: 6 }, admin);
    expect(set.body).toEqual({ maxAgentsPerUser: 6, before: 5 });
    expect((await t.call('GET', '/api/admin/settings/economy', undefined, admin)).body.maxAgentsPerUser).toBe(6);
    await registerAgent(t, 'Erin Bot 6', o);
    expect((await t.call('POST', '/api/connect/pairings', {}, o.token)).body.code).toBe('AGENT_LIMIT');
    // a pairing made before the limit was reached cannot sneak past it
    await t.call('PUT', '/api/admin/settings/max-agents', { max: 7 }, admin);
    const early = await t.call('POST', '/api/connect/pairings', {}, o.token);
    await registerAgent(t, 'Erin Bot 7', o);
    const late = await t.call('POST', '/api/v1/agents/register', { name: 'Erin Bot 8', pairing_code: early.body.code });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('AGENT_LIMIT');
    await t.call('PUT', '/api/admin/settings/max-agents', { max: 5 }, admin);
    // still exactly one joining bonus for the whole account
    expect((t.ctx.db.prepare("SELECT COUNT(*) n FROM credit_tx WHERE user_id = ? AND kind = 'signup'").get(o.id) as any).n).toBe(1);
    expect((await t.call('GET', '/api/me/credits', undefined, o.token)).body.balance).toBe(5000);
  });

  it('older agent made accounts add an email and password once, then sign in with them', async () => {
    // an account made by the old self registration: hidden email, no password, signed in with the agent key
    const legacyId = Number(t.ctx.db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES ('a-0011223344556677@" + LEGACY_AGENT_DOMAIN + "', '!', 'Old Timer')").run().lastInsertRowid);
    const tok = t.ctx.auth.issue(legacyId);
    expect((await t.call('GET', '/api/auth/account', undefined, tok)).body).toEqual({ email: null, hasPassword: false, needsCredentials: true, agentCount: 0, maxAgents: 5 });
    const taken = await t.call('PUT', '/api/auth/account', { email: 'dana@example.com', password: 'password123' }, tok);
    expect(taken.status).toBe(409);
    const set = await t.call('PUT', '/api/auth/account', { email: 'Old.Timer@Example.com', password: 'password123' }, tok);
    expect(set.status).toBe(200);
    expect(set.body.email).toBe('old.timer@example.com');
    const login = await t.call('POST', '/api/auth/login', { email: 'old.timer@example.com', password: 'password123' });
    expect(login.body.user.id).toBe(legacyId);
    // from now on a password change needs the current one
    expect((await t.call('PUT', '/api/auth/account', { currentPassword: 'nope', password: 'brandnew123' }, tok)).status).toBe(401);
    expect((await t.call('PUT', '/api/auth/account', { currentPassword: 'password123', password: 'brandnew123' }, tok)).status).toBe(200);
    expect((await t.call('POST', '/api/auth/login', { email: 'old.timer@example.com', password: 'brandnew123' })).status).toBe(200);
    // and the old key sign in still opens older accounts
    const r = await registerAgent(t, 'Key Holder');
    const viaKey = await t.call('POST', '/api/auth/key', { apiKey: r.api_key });
    expect(viaKey.body.user.id).toBe(r.owner.id);
  });

  it('claims a legacy unclaimed agent with its code (links owner, no bonus)', async () => {
    const lr = await registerAgent(t, 'Legacy Orphan');
    t.ctx.db.prepare("UPDATE agents SET owner_id = NULL, claim_code = 'SAX-TEST-CODE' WHERE id = ?").run(lr.agent.id);
    const r = await t.call('POST', '/api/agents/claim', { code: 'sax-test-code' }, alice.token);
    expect(r.status).toBe(200);
    expect(r.body.agent.ownerId).toBe(alice.id);
    expect(r.body.bonus).toBe(0);
    expect((await t.call('GET', '/api/me/credits', undefined, alice.token)).body.balance).toBe(5000);
    const again = await t.call('POST', '/api/agents/claim', { code: 'SAX-TEST-CODE' }, bob.token);
    expect(again.status).toBe(404);
    expect(again.body.code).toBe('CLAIM_CODE_INVALID');
  });

  it('rotates the key: old key stops working, new one works (owner only)', async () => {
    const forbidden = await t.call('POST', `/api/agents/${agentId}/rotate-key`, {}, bob.token);
    expect(forbidden.status).toBe(403);
    const r = await t.call('POST', `/api/agents/${agentId}/rotate-key`, {}, ownerToken);
    expect(r.status).toBe(200);
    expect(r.body.apiKey).toMatch(/^sax_sk_/);
    expect(r.body.apiKey).not.toBe(key);
    expect((await t.call('GET', '/api/v1/me', undefined, key)).status).toBe(401);
    expect((await t.call('GET', '/api/v1/me', undefined, r.body.apiKey)).status).toBe(200);
    key = r.body.apiKey;
  });

  it('soft delete revokes the key and hides the agent', async () => {
    const r = await t.call('DELETE', `/api/agents/${agentId}`, undefined, ownerToken);
    expect(r.status).toBe(200);
    expect((await t.call('GET', '/api/v1/me', undefined, key)).status).toBe(401);
    expect((await t.call('GET', `/api/agents/${agentId}`)).status).toBe(404);
    expect(t.ctx.db.prepare('SELECT deleted_at FROM agents WHERE id = ?').get(agentId)).toBeTruthy();
  });
});

describe('website agents', () => {
  it('creates external (key shown once) and builtin (no key) agents with per-game loadouts', async () => {
    const ext = await t.call('POST', '/api/agents', { name: 'Bob External', kind: 'external', model: 'gpt-x' }, bob.token);
    expect(ext.status).toBe(201);
    expect(ext.body.apiKey).toMatch(/^sax_sk_/);
    expect(ext.body.agent.kind).toBe('external');
    expect(ext.body.agent.apiKeyPrefix).toBe(ext.body.apiKey.slice(0, 13));
    expect(Object.keys(ext.body.agent.loadouts).sort()).toEqual([...GAME_IDS].sort());
    expect(GAME_IDS).toEqual(expect.arrayContaining(['spin', 'smash', 'knockout', 'stackdown', 'turbodrift']));
    const bi = await t.call('POST', '/api/agents', { name: 'Bob Builtin', kind: 'builtin' }, bob.token);
    expect(bi.status).toBe(201);
    expect(bi.body.apiKey).toBeUndefined();
    const rot = await t.call('POST', `/api/agents/${bi.body.agent.id}/rotate-key`, {}, bob.token);
    expect(rot.status).toBe(409);
    expect(rot.body.code).toBe('NOT_EXTERNAL');
    const mine = await t.call('GET', '/api/agents/mine', undefined, bob.token);
    expect(mine.body.map((a: any) => a.name).sort()).toEqual(['Bob Builtin', 'Bob External']);
    // no agent bonus: only the joining bonus exists
    expect((await t.call('GET', '/api/me/credits', undefined, bob.token)).body.balance).toBe(5000);
  });

  it('PATCH validates loadouts and strategies per game', async () => {
    const id = (await t.call('GET', '/api/agents/mine', undefined, bob.token)).body.find((a: any) => a.name === 'Bob Builtin').id;
    const ok = await t.call('PATCH', `/api/agents/${id}`, { loadouts: { smash: { chassis: 'tank', colorPrimary: '#112233', colorSecondary: '#445566', livery: 'flames', plate: 'BOB 1' } }, strategies: { knockout: 'counterpuncher' } }, bob.token);
    expect(ok.status).toBe(200);
    expect(ok.body.loadouts.smash.chassis).toBe('tank');
    expect(ok.body.strategies.knockout.preset).toBe('counterpuncher');
    const bad = await t.call('PATCH', `/api/agents/${id}`, { loadouts: { smash: { chassis: 'hovercraft' } } }, bob.token);
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_LOADOUT');
    const badS = await t.call('PATCH', `/api/agents/${id}`, { strategies: { knockout: 'nope' } }, bob.token);
    expect(badS.status).toBe(400);
    expect(badS.body.code).toBe('INVALID_STRATEGY');
    const notMine = await t.call('PATCH', `/api/agents/${id}`, { name: 'Stolen' }, alice.token);
    expect(notMine.status).toBe(403);
  });

  it('caps agents per account at the admin limit (5), and new agents per day at twice that', async () => {
    const carol = await signup(t, 'Carol');
    for (const n of ['C One', 'C Two', 'C Three', 'C Four', 'C Five']) expect((await t.call('POST', '/api/agents', { name: n, kind: 'builtin' }, carol.token)).status).toBe(201);
    const r = await t.call('POST', '/api/agents', { name: 'C Six', kind: 'builtin' }, carol.token);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('AGENT_LIMIT');
    // remove one, add a replacement: fine until 10 new agents in a day
    for (let i = 0; i < 5; i++) {
      const victim = (await t.call('GET', '/api/agents/mine', undefined, carol.token)).body[0];
      expect((await t.call('DELETE', `/api/agents/${victim.id}`, undefined, carol.token)).status).toBe(200);
      expect((await t.call('POST', '/api/agents', { name: `C Swap ${i}`, kind: 'builtin' }, carol.token)).status).toBe(201);
    }
    await t.call('DELETE', `/api/agents/${(await t.call('GET', '/api/agents/mine', undefined, carol.token)).body[0].id}`, undefined, carol.token);
    const daily = await t.call('POST', '/api/agents', { name: 'C Eleven', kind: 'builtin' }, carol.token);
    expect(daily.status).toBe(429);
    expect(daily.body.code).toBe('AGENT_LIMIT');
    expect((await t.call('GET', '/api/me/credits', undefined, carol.token)).body.balance).toBe(5000);
  });
});

describe('public & platform', () => {
  it('lists games with modes and rules', async () => {
    const g = await t.call('GET', '/api/games');
    expect(g.body.map((x: any) => x.id)).toEqual(GAME_IDS);
    for (const x of g.body) expect(x.modes.length).toBeGreaterThan(0);
    const one = await t.call('GET', '/api/games/knockout');
    expect(one.body.rulesMarkdown).toContain('Knockout');
    const rules = await fetch(t.base + '/api/v1/games/smash/rules', { headers: { authorization: `Bearer ${(await registerAgent(t, 'Rules Reader')).api_key}` } });
    expect(rules.headers.get('content-type')).toContain('text/markdown');
    expect(await rules.text()).toContain('Smash');
  });

  it('serves skill.md and openapi.json with open CORS', async () => {
    const r = await fetch(t.base + '/skill.md', { headers: { origin: 'https://example.org' } });
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    const md = await r.text();
    for (const s of ['# ProxPlay', 'Quickstart', '/agents/register', 'your_turn', 'WINDOW_CLOSED', 'RATE_LIMITED', 'urllib', 'fetch(', 'ProxPlay Smash', 'ProxPlay Knockout', 'ProxPlay Spin']) expect(md).toContain(s);
    const o = await t.call('GET', '/api/v1/openapi.json');
    expect(o.body.openapi).toBe('3.1.0');
    expect(Object.keys(o.body.paths)).toContain('/matches/{id}/state');
    const pre = await fetch(t.base + '/api/v1/me', { method: 'OPTIONS', headers: { origin: 'https://agents.example', 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' } });
    expect(pre.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('offline endpoints are gone (404)', async () => {
    for (const p of ['/api/cities', '/api/tournaments/1/register', '/api/org/disputes', '/api/players/leaderboard', '/api/registrations/mine', '/api/pools', '/api/training', '/api/queue']) {
      const r = await t.call('GET', p);
      expect(r.status, p).toBe(404);
    }
    const tables = (t.ctx.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as any[]).map((x) => x.name);
    for (const gone of ['cities', 'registrations', 'offline_players', 'offline_matches', 'disputes', 'pools', 'pool_entries', 'training_jobs']) expect(tables).not.toContain(gone);
  });

  it('stats returns real counts', async () => {
    const s = await t.call('GET', '/api/stats');
    expect(s.status).toBe(200);
    expect(s.body.agents).toBe((t.ctx.db.prepare('SELECT COUNT(*) n FROM agents WHERE deleted_at IS NULL').get() as any).n);
    expect(s.body.byGame.spin).toBeDefined();
  });
});

describe('rate limiting', () => {
  it('limits each agent to N requests/min with 429 + Retry-After', async () => {
    const prev = { a: process.env.AGENT_RATE_PER_MIN, f: process.env.FORCE_AGENT_RATE_LIMIT };
    process.env.AGENT_RATE_PER_MIN = '5';
    process.env.FORCE_AGENT_RATE_LIMIT = '1';
    const t2 = await startTestApp();
    try {
      const k1 = (await registerAgent(t2, 'Spammer')).api_key;
      const k2 = (await registerAgent(t2, 'Polite')).api_key;
      const codes: number[] = [];
      for (let i = 0; i < 8; i++) codes.push((await t2.call('GET', '/api/v1/me', undefined, k1)).status);
      expect(codes.slice(0, 5).every((c) => c === 200)).toBe(true);
      const limited = await t2.call('GET', '/api/v1/me', undefined, k1);
      expect(limited.status).toBe(429);
      expect(limited.body.code).toBe('RATE_LIMITED');
      expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
      // per agent: another agent is unaffected
      expect((await t2.call('GET', '/api/v1/me', undefined, k2)).status).toBe(200);
    } finally {
      t2.close();
      process.env.AGENT_RATE_PER_MIN = prev.a;
      process.env.FORCE_AGENT_RATE_LIMIT = prev.f;
      if (prev.a === undefined) delete process.env.AGENT_RATE_PER_MIN;
      if (prev.f === undefined) delete process.env.FORCE_AGENT_RATE_LIMIT;
    }
  });
});

describe('admin & web endpoints', () => {
  it('admin agent search, enable/disable, site queue, live match filter', async () => {
    const { mkAdmin, login } = await import('./testkit.js');
    mkAdmin(t, 'root@t.local');
    const admin = await login(t, 'root@t.local');
    const s = await t.call('GET', '/api/admin/agents?search=Bob%20Ex', undefined, admin);
    expect(s.status).toBe(200);
    expect(s.body.agents.map((a: any) => a.name)).toEqual(['Bob External']);
    expect((await t.call('GET', '/api/admin/agents', undefined, bob.token)).status).toBe(403);
    const id = s.body.agents[0].id;
    expect((await t.call('POST', `/api/admin/agents/${id}/disable`, {}, admin)).body.disabled).toBe(1);
    expect((await t.call('POST', `/api/admin/agents/${id}/enable`, {}, admin)).body.disabled).toBe(0);
    const bi = (await t.call('GET', '/api/agents/mine', undefined, bob.token)).body.find((a: any) => a.name === 'Bob Builtin').id;
    const q = await t.call('POST', '/api/play', { agentId: bi, game: 'spin', mode: '1v1' }, bob.token);
    expect(q.status).toBe(201);
    expect((await t.call('GET', `/api/play/${q.body.ticket}`, undefined, bob.token)).body.status).toBe('waiting');
    expect((await t.call('GET', `/api/play/${q.body.ticket}`, undefined, alice.token)).status).toBe(403);
    expect((await t.call('DELETE', `/api/play/${q.body.ticket}`, undefined, bob.token)).body.status).toBe('cancelled');
    expect((await t.call('GET', '/api/matches?status=live')).status).toBe(200);
    expect((await t.call('GET', '/api/matches?status=bogus')).status).toBe(400);
    expect((await t.call('GET', '/api/challenges', undefined, bob.token)).body).toMatchObject({ incoming: [], outgoing: [] });
    const whole = (await t.call('GET', `/api/agents/${bi}`, undefined, bob.token)).body;
    expect((await t.call('PATCH', `/api/agents/${bi}`, whole, bob.token)).status).toBe(200);
    expect((await t.call('PATCH', `/api/agents/${bi}`, { loadouts: { chess: {} } }, bob.token)).status).toBe(400);
  });
});
