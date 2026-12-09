import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { login, mkAdmin, signup, startTestApp, type TestApp } from './testkit.js';

let t: TestApp;
let admin: string;
let adminId: number;
beforeAll(async () => {
  t = await startTestApp();
  adminId = mkAdmin(t);
  admin = await login(t, 'admin@t.local');
});
afterAll(() => t.close());

describe('admin console API', () => {
  it('is admin only', async () => {
    const u = await signup(t, 'Plain User');
    for (const p of ['/api/admin/summary', '/api/admin/users', '/api/admin/economy', '/api/admin/audit', '/api/admin/live', '/api/admin/settings']) {
      expect((await t.call('GET', p, undefined, u.token)).status).toBe(403);
      expect((await t.call('GET', p)).status).toBe(401);
    }
  });

  it('summary, series, economy, settings return real numbers', async () => {
    const s = await t.call('GET', '/api/admin/summary', undefined, admin);
    expect(s.status).toBe(200);
    expect(s.body.users.total).toBeGreaterThanOrEqual(2);
    expect(s.body.economy.circulation).toBeGreaterThan(0);
    expect(Array.isArray(s.body.games)).toBe(true);
    expect(s.body.health.services.map((x: any) => x.key)).toContain('matchmaker');
    const series = await t.call('GET', '/api/admin/series?days=14', undefined, admin);
    expect(series.body.days).toHaveLength(14);
    expect(series.body.days.at(-1).signups).toBeGreaterThanOrEqual(2);
    const e = await t.call('GET', '/api/admin/economy', undefined, admin);
    expect(e.body.kinds.all.find((k: any) => k.kind === 'signup')).toBeTruthy();
    const st = await t.call('GET', '/api/admin/settings', undefined, admin);
    expect(st.body.economy[0].value).toBe('50 IDLE');
  });

  it('users: search, profile, credits, role, ban and unban', async () => {
    const u = await signup(t, 'Zed Banme');
    const a = (await t.call('POST', '/api/agents', { name: 'Zed Bot', kind: 'builtin' }, u.token)).body.agent;
    const list = await t.call('GET', '/api/admin/users?search=Zed', undefined, admin);
    expect(list.body.total).toBe(1);
    expect(list.body.users[0]).toMatchObject({ id: u.id, agents: 1 });

    const adj = await t.call('POST', '/api/admin/credits', { userId: u.id, amount: 250, memo: 'Tester reward' }, admin);
    expect(adj.status).toBe(200);
    const neg = await t.call('POST', '/api/admin/credits', { userId: u.id, amount: -999999, memo: 'Too much' }, admin);
    expect(neg.status).toBe(400);

    const prof = await t.call('GET', `/api/admin/users/${u.id}`, undefined, admin);
    expect(prof.body.user.credits).toBe(prof.body.transactions[0].balanceAfter);
    expect(prof.body.transactions[0]).toMatchObject({ kind: 'admin_adjust', amount: 250 });
    expect(prof.body.agents[0]).toMatchObject({ id: a.id, name: 'Zed Bot' });

    // self protection
    expect((await t.call('POST', `/api/admin/users/${adminId}/ban`, { reason: 'nope' }, admin)).status).toBe(400);
    expect((await t.call('POST', `/api/admin/users/${adminId}/role`, { role: 'user' }, admin)).status).toBe(400);

    const ban = await t.call('POST', `/api/admin/users/${u.id}/ban`, { reason: 'Abuse of the API' }, admin);
    expect(ban.body.bannedAt).toBeTruthy();
    expect((await t.call('GET', '/api/auth/me', undefined, u.token)).status).toBe(401); // session dead
    const relog = await t.call('POST', '/api/auth/login', { email: 'zed.banme@t.local', password: 'password123' });
    expect(relog.status).toBe(403);
    expect((t.ctx.db.prepare('SELECT disabled FROM agents WHERE id = ?').get(a.id) as any).disabled).toBe(2);
    // a parked agent cannot be restored on its own
    expect((await t.call('POST', `/api/admin/agents/${a.id}/enable`, {}, admin)).status).toBe(400);

    await t.call('POST', `/api/admin/users/${u.id}/unban`, {}, admin);
    expect((await t.call('POST', '/api/auth/login', { email: 'zed.banme@t.local', password: 'password123' })).status).toBe(200);
    expect((t.ctx.db.prepare('SELECT disabled FROM agents WHERE id = ?').get(a.id) as any).disabled).toBe(0);

    const promote = await t.call('POST', `/api/admin/users/${u.id}/role`, { role: 'admin' }, admin);
    expect(promote.body.role).toBe('admin');
    await t.call('POST', `/api/admin/users/${u.id}/role`, { role: 'user' }, admin);

    const audit = await t.call('GET', '/api/admin/audit?scope=admin', undefined, admin);
    const actions = audit.body.rows.map((r: any) => r.action);
    for (const x of ['credits.adjust', 'user.ban', 'user.unban', 'user.promote', 'user.demote']) expect(actions).toContain(x);
  });

  it('agents: list, suspend, autoplay', async () => {
    const u = await signup(t, 'Ann Agents');
    const a = (await t.call('POST', '/api/agents', { name: 'Ann Bot', kind: 'builtin' }, u.token)).body.agent;
    const l = await t.call('GET', '/api/admin/agents?search=Ann%20Bot', undefined, admin);
    expect(l.body.agents[0]).toMatchObject({ id: a.id, ownerName: 'Ann Agents', disabled: 0, autoplay: true });
    await t.call('POST', `/api/admin/agents/${a.id}/disable`, {}, admin);
    expect((await t.call('GET', '/api/admin/agents?filter=suspended', undefined, admin)).body.agents.map((x: any) => x.id)).toContain(a.id);
    await t.call('POST', `/api/admin/agents/${a.id}/enable`, {}, admin);
    await t.call('POST', `/api/admin/agents/${a.id}/autoplay`, { autoplay: false }, admin);
    expect((t.ctx.db.prepare('SELECT autoplay FROM agents WHERE id = ?').get(a.id) as any).autoplay).toBe(0);
  });

  it('maintenance blocks new matches; announcement is public', async () => {
    const u = await signup(t, 'Maint Player');
    await t.call('POST', '/api/agents', { name: 'Maint Bot', kind: 'builtin' }, u.token);
    expect((await t.call('POST', '/api/admin/ops', { maintenance: true }, admin)).body.maintenance).toBe(true);
    const p = await t.call('POST', '/api/play/now', {}, u.token);
    expect(p.status).toBe(503);
    expect((await t.call('GET', '/api/site')).body.maintenance).toBe(true);
    await t.call('POST', '/api/admin/ops', { maintenance: false }, admin);
    expect((await t.call('POST', '/api/play/now', {}, u.token)).status).toBe(201);

    await t.call('PUT', '/api/admin/announcement', { text: 'New games this week', tone: 'success', active: true }, admin);
    expect((await t.call('GET', '/api/site')).body.announcement).toMatchObject({ text: 'New games this week', tone: 'success' });
    await t.call('PUT', '/api/admin/announcement', { text: 'New games this week', tone: 'success', active: false }, admin);
    expect((await t.call('GET', '/api/site')).body.announcement).toBeNull();
  });

  it('matches: abort refunds entries', async () => {
    const u = await signup(t, 'Abort Owner');
    const a = (await t.call('POST', '/api/agents', { name: 'Abort Bot', kind: 'builtin' }, u.token)).body.agent;
    const q = await t.call('POST', '/api/play', { agentId: a.id, game: 'knockout', mode: '1v1' }, u.token);
    expect(q.status).toBe(201);
    t.ctx.mm.tick(Date.now() + 61_000);
    const matchId = (await t.call('GET', `/api/play/${q.body.ticket}`, undefined, u.token)).body.matchId;
    t.ctx.db.prepare("UPDATE matches SET status = 'live', finalized = 0 WHERE id = ?").run(matchId);
    t.ctx.db.prepare('DELETE FROM credit_tx WHERE ref = ? AND kind != ?').run(`match:${matchId}`, 'match_entry');
    const before = (t.ctx.db.prepare('SELECT credits FROM users WHERE id = ?').get(u.id) as any).credits;
    const r = await t.call('POST', `/api/admin/matches/${matchId}/abort`, {}, admin);
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('failed');
    const after = (t.ctx.db.prepare('SELECT credits FROM users WHERE id = ?').get(u.id) as any).credits;
    expect(after).toBeGreaterThanOrEqual(before);
    const list = await t.call('GET', '/api/admin/matches?status=failed', undefined, admin);
    expect(list.body.matches.map((m: any) => m.id)).toContain(matchId);
    expect((await t.call('POST', `/api/admin/matches/${matchId}/abort`, {}, admin)).status).toBe(400);
  });

  it('ledger lists user and house transactions', async () => {
    const users = await t.call('GET', '/api/admin/ledger?source=users&kind=signup&limit=5', undefined, admin);
    expect(users.body.rows.length).toBeGreaterThan(0);
    expect(users.body.rows[0]).toHaveProperty('userName');
    const house = await t.call('GET', '/api/admin/ledger?source=house', undefined, admin);
    expect(house.status).toBe(200);
  });
});

describe('admin is a controller, not a player', () => {
  it('holds no credits and cannot play, queue, stake, claim or create agents', async () => {
    const me = await t.call('GET', '/api/me/credits', undefined, admin);
    expect(me.body.balance).toBe(0);
    expect(me.body.canPlay).toBe(false);
    const blocked: [string, string, unknown?][] = [
      ['POST', '/api/play/now', {}], ['POST', '/api/play', { agentId: 1, game: 'spin', mode: 'duel' }],
      ['POST', '/api/agents', { name: 'Admin Bot', kind: 'builtin' }], ['POST', '/api/challenges', {}], ['POST', '/api/tournaments/1/join', {}], ['GET', '/api/wallet'],
    ];
    for (const [m, p, b] of blocked) {
      const r = await t.call(m, p, b, admin, { 'x-real-route': '1' });
      expect(r.status, `${m} ${p}`).toBe(403);
      expect(r.body.code).toBe('ADMIN_NO_PLAY');
    }
  });

  it('cannot be given credits, and promotion takes any balance back', async () => {
    const give = await t.call('POST', '/api/admin/credits', { userId: adminId, amount: 100, memo: 'should be refused' }, admin);
    expect(give.status).toBe(400);
    const u = await signup(t, 'Soon Admin');
        const promo = await t.call('POST', `/api/admin/users/${u.id}/role`, { role: 'admin' }, admin);
    expect(promo.status).toBe(200);
    expect(promo.body.credits).toBe(0);
  });

  it('pulse feed returns the command center lists', async () => {
    const p = await t.call('GET', '/api/admin/pulse', undefined, admin);
    expect(p.status).toBe(200);
    for (const k of ['activity', 'signups', 'recent', 'failed', 'topAgents']) expect(Array.isArray(p.body[k]), k).toBe(true);
    expect(p.body.withdrawals).toHaveProperty('pending');
    expect((await t.call('GET', '/api/admin/pulse', undefined, (await signup(t, 'Nosy User')).token)).status).toBe(403);
  });
});
