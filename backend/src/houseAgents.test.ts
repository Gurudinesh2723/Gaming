import { afterEach, describe, expect, it } from 'vitest';
import { applyHouse } from './credits.js';
import { getGame, houseFor } from './games.js';
import { HOUSE_DEFAULTS, HouseControl, MAX_COUNT, MIN_ROSTER } from './houseAgents.js';
import { login, mkAdmin, playOut, registerAgent, signup, simpleAction, startTestApp, type TestApp } from './testkit.js';

const apps: TestApp[] = [];
async function app() {
  const t = await startTestApp();
  t.ctx.house.update({ count: HOUSE_DEFAULTS.count }, null); // the shipped default (the shared test app starts with 200 from HOUSE_COUNT)
  apps.push(t);
  const adminId = mkAdmin(t);
  const admin = await login(t, 'admin@t.local');
  return { t, admin, adminId };
}
afterEach(() => {
  while (apps.length) apps.pop()!.close();
});

/** Queue a lone agent for a casual 1v1 spin and let the house fill timer run out. Returns the ticket status. */
async function loneTicket(t: TestApp, name: string, game = 'spin') {
  const reg = await registerAgent(t, name);
  const key = reg.api_key as string;
  const q = await t.call('POST', '/api/v1/play', { game, mode: '1v1' }, key);
  expect(q.status).toBe(201);
  const poll = async () => (await t.call('GET', `/api/v1/play/${q.body.ticket}`, undefined, key)).body;
  return { key, ticket: q.body.ticket as string, poll };
}
const participants = (t: TestApp, matchId: number) => t.ctx.db.prepare('SELECT * FROM match_participants WHERE match_id = ? ORDER BY slot').all(matchId) as any[];

describe('house agents: roster and names', () => {
  it('creates a roster of natural, unique names and switches on exactly `count` of them', async () => {
    const { t } = await app();
    const rows = t.ctx.db.prepare('SELECT id, name, active FROM house_agents ORDER BY id').all() as any[];
    expect(rows.length).toBeGreaterThanOrEqual(MIN_ROSTER);
    expect(new Set(rows.map((r) => r.name.toLowerCase())).size).toBe(rows.length);
    for (const r of rows) {
      expect(r.name).toMatch(/^[\p{L}'’-]+ [\p{L}'’-]+$/u); // "First Last"
      expect(r.name).not.toMatch(/house|bot|arena/i);
    }
    expect(rows.filter((r) => r.active).length).toBe(HOUSE_DEFAULTS.count);
    expect(rows.slice(0, HOUSE_DEFAULTS.count).every((r) => r.active)).toBe(true);
  });

  it('count changes switch agents on and off, grow the roster when needed, and never rename anyone', async () => {
    const { t } = await app();
    const house = t.ctx.house;
    const before = house.names().slice();
    house.update({ count: 5 }, null);
    expect(house.status().active).toBe(5);
    house.update({ count: 0 }, null);
    expect(house.status().active).toBe(0);
    expect(house.status().pause).toBe('none_on');
    house.update({ count: MIN_ROSTER + 40 }, null);
    expect(house.status().active).toBe(MIN_ROSTER + 40);
    expect(house.status().rosterSize).toBe(MIN_ROSTER + 40);
    expect(house.names().slice(0, before.length)).toEqual(before);
  });

  it('settings are validated and survive a restart', async () => {
    const { t } = await app();
    const house = t.ctx.house;
    expect(() => house.update({ count: MAX_COUNT + 1 }, null)).toThrow(/0 to 500/);
    expect(() => house.update({ count: 2.5 }, null)).toThrow();
    expect(() => house.update({ dailyLossCap: -1 }, null)).toThrow();
    house.update({ count: 7, dailyLossCap: 900, minBalance: -5000, enabled: false }, null);
    const again = new HouseControl(t.ctx.db);
    expect(again.settings).toEqual({ enabled: false, count: 7, dailyLossCap: 900, minBalance: -5000 });
    again.close();
  });

  it('house seats of broadcasts and tournaments get roster names, deterministic and distinct within a match', async () => {
    const { t } = await app();
    const names = new Set(t.ctx.house.names());
    const g = getGame('spin');
    const a = houseFor(g, '1v1', 0, 777, 1).concat(houseFor(g, '1v1', 1, 777, 1));
    expect(a.every((p) => names.has(p.name))).toBe(true);
    expect(a[0].name).not.toBe(a[1].name);
    expect(a.every((p) => p.kind === 'house' && p.ownerName === 'Arena')).toBe(true);
    expect(houseFor(g, '1v1', 0, 777, 1)[0].name).toBe(a[0].name); // same seed, same name
    const many = houseFor(getGame('smash'), 'ffa4', 0, 4242, 4);
    expect(new Set(many.map((p) => p.name)).size).toBe(4);
  });

  it('nobody can register an agent under a house agent\'s name', async () => {
    const { t } = await app();
    const taken = t.ctx.house.names()[3];
    const owner = await signup(t, 'Name Squatter');
    const r = await t.call('POST', '/api/agents', { name: taken, kind: 'external' }, owner.token);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('NAME_TAKEN');
  });
});

describe('house agents: filling seats', () => {
  it('a lone player gets a named house agent: marked as a house seat, natural name, fixed id, and the record counts', async () => {
    const { t } = await app();
    const { key, ticket, poll } = await loneTicket(t, 'Solo Player');
    expect((await poll()).status).toBe('waiting');
    t.ctx.mm.tick(Date.now() + 21_000);
    const p = await poll();
    expect(p.status).toBe('matched');
    const parts = participants(t, p.matchId);
    const bot = parts.find((x) => x.kind === 'house')!;
    expect(bot.agent_id).toBeNull();
    expect(bot.house_id).toMatch(/^hb-\d+$/);
    expect(bot.owner_name).toBe('Arena');
    expect(bot.name).not.toMatch(/^House/);
    expect(t.ctx.house.names()).toContain(bot.name);
    // the public match view says it is a house seat (kind, houseId, house flag) even though the name is natural
    const pub = (await t.call('GET', `/api/matches/${p.matchId}`)).body;
    expect(pub.participants.find((x: any) => x.houseId === bot.house_id)).toMatchObject({ kind: 'house', agentId: null, name: bot.name });
    expect(pub.teams.flatMap((x: any) => x.agents).find((x: any) => x.name === bot.name)).toMatchObject({ house: true });
    void ticket;
    await playOut(t, key, p.matchId, simpleAction);
    const row = t.ctx.house.roster().find((r) => `hb-${r.id}` === bot.house_id)!;
    expect(row.matches).toBe(1);
    expect(row.playing).toBe(false);
  });

  it('count is the cap on simultaneous house seats: with one agent on, the second player waits until it is free', async () => {
    const { t, admin } = await app();
    t.ctx.house.update({ count: 1 }, null);
    const a = await loneTicket(t, 'First Solo');
    const b = await loneTicket(t, 'Second Solo', 'knockout'); // another game, so the two players do not meet each other
    t.ctx.mm.tick(Date.now() + 21_000);
    const pa = await a.poll();
    const pb = await b.poll();
    const matched = [pa, pb].filter((x) => x.status === 'matched');
    expect(matched).toHaveLength(1); // one house agent, one match
    expect(t.ctx.house.status()).toMatchObject({ active: 1, busy: 1, free: 0 });
    const winner = pa.status === 'matched' ? pa : pb;
    const waiting = pa.status === 'matched' ? b : a;
    // the match ends (aborted by the admin): the agent is free again and the waiting player gets it
    expect((await t.call('POST', `/api/admin/matches/${winner.matchId}/abort`, {}, admin)).status).toBe(200);
    expect(t.ctx.house.status().busy).toBe(0);
    t.ctx.mm.tick(Date.now() + 25_000);
    expect((await waiting.poll()).status).toBe('matched');
  });

  it('switched off: nobody is filled in; switched on again: the waiting player gets a match', async () => {
    const { t } = await app();
    const house = t.ctx.house;
    house.update({ enabled: false }, null);
    const a = await loneTicket(t, 'Waits Alone');
    t.ctx.mm.tick(Date.now() + 120_000);
    expect((await a.poll()).status).toBe('waiting');
    expect(house.status()).toMatchObject({ running: false, pause: 'disabled' });
    house.update({ enabled: true }, null);
    t.ctx.mm.tick(Date.now() + 120_000);
    expect((await a.poll()).status).toBe('matched');
  });

  it('a real opponent is always preferred: two players meet each other and no house agent is used', async () => {
    const { t } = await app();
    const a = await loneTicket(t, 'Real One');
    const b = await loneTicket(t, 'Real Two');
    t.ctx.mm.tick(Date.now() + 1_000);
    const pa = await a.poll();
    expect(pa.status).toBe('matched');
    expect(participants(t, pa.matchId).filter((x) => x.kind === 'house')).toHaveLength(0);
    expect((await b.poll()).matchId).toBe(pa.matchId);
  });
});

describe('house agents: limits', () => {
  it('daily loss limit stops the house, audits it, and lifts when the limit is raised', async () => {
    const { t } = await app();
    const house = t.ctx.house;
    applyHouse(t.ctx.db, -6000, 'house_entry', 'test:loss:1', 'test loss');
    house.update({ dailyLossCap: 5000 }, null);
    expect(house.status()).toMatchObject({ running: false, pause: 'loss_cap', todayNet: -6000 });
    const a = await loneTicket(t, 'Blocked By Limit');
    t.ctx.mm.tick(Date.now() + 60_000);
    expect((await a.poll()).status).toBe('waiting');
    house.update({ dailyLossCap: 7000 }, null);
    expect(house.status().running).toBe(true);
    t.ctx.mm.tick(Date.now() + 60_000);
    expect((await a.poll()).status).toBe('matched');
    const actions = (t.ctx.db.prepare("SELECT action FROM audit_log WHERE action LIKE 'house.%' ORDER BY id").all() as any[]).map((r) => r.action);
    expect(actions).toContain('house.paused');
    expect(actions).toContain('house.resumed');
    expect(actions).toContain('house.settings');
  });

  it('minimum balance stops the house while the bank is below it', async () => {
    const { t } = await app();
    const house = t.ctx.house;
    applyHouse(t.ctx.db, -1000, 'house_entry', 'test:min:1', 'test');
    house.update({ minBalance: 0 }, null);
    expect(house.status()).toMatchObject({ running: false, pause: 'min_balance' });
    house.update({ minBalance: -5000 }, null);
    expect(house.status().running).toBe(true);
    house.update({ minBalance: null }, null);
    expect(house.status().running).toBe(true);
  });

  it('limits are off by default, so a negative house bank (as on the live site today) does not stop matches', async () => {
    const { t } = await app();
    applyHouse(t.ctx.db, -50000, 'house_entry', 'test:default:1', 'test');
    t.ctx.house.update({ count: HOUSE_DEFAULTS.count }, null); // refresh the cached balance
    expect(t.ctx.house.status()).toMatchObject({ running: true, pause: null });
  });
});

describe('house agents: admin API', () => {
  it('is admin only', async () => {
    const { t } = await app();
    const u = await signup(t, 'Plain Person');
    expect((await t.call('GET', '/api/admin/house', undefined, u.token)).status).toBe(403);
    expect((await t.call('PUT', '/api/admin/house', { count: 3 }, u.token)).status).toBe(403);
    expect((await t.call('GET', '/api/admin/house')).status).toBe(401);
  });

  it('shows status, roster and money; updates settings with validation and an audit entry', async () => {
    const { t, admin } = await app();
    const v = await t.call('GET', '/api/admin/house', undefined, admin);
    expect(v.status).toBe(200);
    expect(v.body).toMatchObject({ running: true, active: HOUSE_DEFAULTS.count, busy: 0, free: HOUSE_DEFAULTS.count, rosterSize: MIN_ROSTER, maxCount: MAX_COUNT });
    expect(v.body.settings).toEqual({ enabled: true, count: HOUSE_DEFAULTS.count, dailyLossCap: 0, minBalance: null });
    expect(v.body.roster).toHaveLength(MIN_ROSTER);
    expect(Array.isArray(v.body.today)).toBe(true);

    const put = await t.call('PUT', '/api/admin/house', { count: 12, dailyLossCap: 3000, minBalance: -2000 }, admin);
    expect(put.status).toBe(200);
    expect(put.body.settings).toEqual({ enabled: true, count: 12, dailyLossCap: 3000, minBalance: -2000 });
    expect(put.body.active).toBe(12);
    expect((await t.call('PUT', '/api/admin/house', { count: 9999 }, admin)).status).toBe(400);
    expect((await t.call('PUT', '/api/admin/house', { count: 'many' }, admin)).status).toBe(400);
    expect((await t.call('PUT', '/api/admin/house', { minBalance: null }, admin)).body.settings.minBalance).toBeNull();
    const audit = (t.ctx.db.prepare("SELECT data FROM audit_log WHERE action = 'house.settings' ORDER BY id DESC LIMIT 1").get() as any).data;
    expect(JSON.parse(audit).after.count).toBe(12);
  });

  it('renames one house agent: validated, unique among house and registered agents', async () => {
    const { t, admin } = await app();
    const roster = (await t.call('GET', '/api/admin/house', undefined, admin)).body.roster;
    const [a, b] = roster;
    const ok = await t.call('PATCH', `/api/admin/house/agents/${a.id}`, { name: 'Marta Lindqvist' }, admin);
    expect(ok.status).toBe(200);
    expect(ok.body.name).toBe('Marta Lindqvist');
    expect((await t.call('PATCH', `/api/admin/house/agents/${b.id}`, { name: 'marta  lindqvist' }, admin)).status).toBe(409);
    expect((await t.call('PATCH', `/api/admin/house/agents/${b.id}`, { name: 'X1' }, admin)).status).toBe(400);
    expect((await t.call('PATCH', `/api/admin/house/agents/${b.id}`, { name: '<script>' }, admin)).status).toBe(400);
    expect((await t.call('PATCH', '/api/admin/house/agents/999999', { name: 'Valid Name' }, admin)).status).toBe(404);
    await registerAgent(t, 'Real Agent Name');
    expect((await t.call('PATCH', `/api/admin/house/agents/${b.id}`, { name: 'Real Agent Name' }, admin)).status).toBe(409);
  });
});

describe('house agents: the house feed is separate from the user feed', () => {
  it('house stakes appear only with scope=house (naming the house agent); the default feed has none', async () => {
    const { t, admin } = await app();
    const a = await loneTicket(t, 'Feed Player');
    t.ctx.mm.tick(Date.now() + 21_000);
    const p = await a.poll();
    expect(p.status).toBe('matched');
    const bot = participants(t, p.matchId).find((x) => x.kind === 'house')!;

    const users = await t.call('GET', '/api/admin/transactions?limit=100', undefined, admin);
    expect(users.status).toBe(200);
    expect(users.body.items.length).toBeGreaterThan(0);
    expect(users.body.items.some((i: any) => i.source === 'house')).toBe(false);

    const house = await t.call('GET', '/api/admin/transactions?limit=100&scope=house', undefined, admin);
    expect(house.status).toBe(200);
    expect(house.body.items.length).toBeGreaterThan(0);
    expect(house.body.items.every((i: any) => i.source === 'house')).toBe(true);
    const entry = house.body.items.find((i: any) => i.kind === 'house_entry' && i.matchId === p.matchId);
    expect(entry).toBeTruthy();
    expect(entry.agentName).toBe(bot.name);
  });
});
