/** Concurrent games per agent (one match + one ticket PER GAME), instant play-now, notifications. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { playOut, signup, simpleAction, startTestApp, type TestApp } from './testkit.js';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t?.close());

const DASHES = /[—–]| - /;

describe('concurrent games per agent', () => {
  let owner: { token: string; id: number };
  let agentId = 0;
  let key = '';
  let spinMatch = 0;
  let stackMatch = 0;

  it('an agent plays spin + stackdown at the same time; play-now never returns another game', async () => {
    owner = await signup(t, 'Multi Owner');
    const c = await t.call('POST', '/api/agents', { name: 'Kestrel', kind: 'external' }, owner.token);
    expect(c.status).toBe(201);
    agentId = c.body.agent.id;
    key = c.body.apiKey;

    const s = await t.call('POST', '/api/play/now', { agentId, game: 'spin' }, owner.token);
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ game: 'spin', matchId: null, opponents: null });
    expect(t.ctx.mm.tick(Date.now() + 1_000)).toEqual([]); // no real opponent yet, house fill not due
    const [m1] = t.ctx.mm.tick(Date.now() + 1_600);
    expect(typeof m1).toBe('number');
    spinMatch = m1;

    // busy in spin → play-now with stackdown queues a NEW stackdown ticket
    const d = await t.call('POST', '/api/play/now', { agentId, game: 'stackdown' }, owner.token);
    expect(d.status).toBe(201);
    expect(d.body.game).toBe('stackdown');
    expect(d.body.matchId).not.toBe(spinMatch);
    expect(d.body.ticketId).toMatch(/^tkt_/);
    const mine = (await t.call('GET', '/api/agents/mine', undefined, owner.token)).body.find((a: any) => a.id === agentId);
    expect(mine).toMatchObject({ status: 'playing', activeMatchId: spinMatch, waitingGames: ['stackdown'] });
    const [m2] = t.ctx.mm.tick(Date.now() + 1_600);
    stackMatch = m2;
    const tk = (await t.call('GET', `/api/play/${d.body.ticketId}`, undefined, owner.token)).body;
    expect(tk).toMatchObject({ status: 'matched', matchId: stackMatch, game: 'stackdown' });
    expect(tk.opponents.length).toBeGreaterThan(0);
    expect(tk.opponents.every((o: any) => o.house === true && typeof o.name === 'string')).toBe(true);

    const dto = (await t.call('GET', `/api/agents/${agentId}`)).body;
    expect(dto.status).toBe('playing');
    expect(dto.activeMatchId).toBe(stackMatch); // most recent
    expect(dto.activeMatches.map((m: any) => m.game).sort()).toEqual(['spin', 'stackdown']);
    expect(dto.activeMatches[0]).toMatchObject({ matchId: stackMatch, game: 'stackdown', startedAt: expect.any(String) });
    expect(dto.activeMatches[0].opponents[0]).toMatchObject({ house: true, name: expect.any(String), ownerName: expect.any(String) });

    // same game again → the existing match, never another game
    const again = await t.call('POST', '/api/play/now', { agentId, game: 'spin' }, owner.token);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ ticketId: null, matchId: spinMatch, game: 'spin' });
    expect(again.body.opponents[0].house).toBe(true);
  });

  it('per-game busy checks: same game twice → AGENT_BUSY / ALREADY_QUEUED; other games free', async () => {
    const busy = await t.call('POST', '/api/v1/play', { game: 'spin', mode: '1v1' }, key);
    expect(busy.status).toBe(409);
    expect(busy.body).toMatchObject({ code: 'AGENT_BUSY', matchId: spinMatch });
    const site = await t.call('POST', '/api/play', { agentId, game: 'stackdown', mode: '1v1' }, owner.token);
    expect(site.body.code).toBe('AGENT_BUSY');
    const ko = await t.call('POST', '/api/v1/play', { game: 'knockout', mode: '1v1' }, key);
    expect(ko.status).toBe(201);
    expect((await t.call('POST', '/api/v1/play', { game: 'knockout', mode: '1v1' }, key)).body.code).toBe('ALREADY_QUEUED');
    const me = (await t.call('GET', '/api/v1/me', undefined, key)).body;
    expect(me.waiting_games).toEqual(['knockout']);
    expect(me.active_matches.length).toBe(2);
    await t.call('DELETE', `/api/v1/play/${ko.body.ticket}`, undefined, key);
  });

  it('v1 /matches/active lists every active match with your_turn', async () => {
    const r = (await t.call('GET', '/api/v1/matches/active', undefined, key)).body;
    expect(r.matchId).toBe(stackMatch);
    expect(r.match_id).toBe(stackMatch);
    expect(r.matches.map((m: any) => m.match_id).sort()).toEqual([spinMatch, stackMatch].sort());
    for (const m of r.matches) {
      expect(typeof m.your_turn).toBe('boolean');
      expect(['spin', 'stackdown']).toContain(m.game);
      expect(m.mode).toBe('1v1');
    }
    expect(r.matches.some((m: any) => m.your_turn)).toBe(true);
  });

  it('both matches play out concurrently and each creates a result notification for the owner only', async () => {
    const stranger = await signup(t, 'Nosy Neighbour');
    await Promise.all([playOut(t, key, spinMatch, simpleAction), playOut(t, key, stackMatch, simpleAction)]);
    const n = (await t.call('GET', '/api/me/notifications', undefined, owner.token)).body;
    const results = n.items.filter((x: any) => x.kind.startsWith('match_'));
    expect(results.length).toBe(2);
    expect(n.unread).toBeGreaterThanOrEqual(2);
    for (const it of results) {
      const m = (await t.call('GET', `/api/matches/${it.matchId}`)).body;
      const me = m.participants.find((p: any) => p.agentId === agentId);
      const label = m.game === 'spin' ? 'Spin' : 'Stackdown';
      const expected = m.result.winnerTeam == null ? ['match_draw', `Draw. Kestrel drew ${label}`] : m.result.winnerTeam === me.team ? ['match_won', `Victory! Kestrel won ${label}`] : ['match_lost', `Defeat. Kestrel lost ${label}`];
      expect([it.kind, it.title]).toEqual(expected);
      expect(it.body).toMatch(/^vs /);
      expect(it.title + it.body).not.toMatch(DASHES);
      expect(it.data).toMatchObject({ game: m.game, mode: '1v1', matchId: m.id });
      expect(it.data.opponents[0]).toMatchObject({ house: true });
      expect(it.read).toBe(false);
    }
    expect((await t.call('GET', '/api/me/notifications', undefined, stranger.token)).body).toEqual({ items: [], unread: 0 });
    const dto = (await t.call('GET', `/api/agents/${agentId}`)).body;
    expect(dto.activeMatches).toEqual([]);
    expect(dto.activeMatchId).toBeNull();
  }, 120_000);

  it('read marking (upTo and all) and ?after polling', async () => {
    const all = (await t.call('GET', '/api/me/notifications', undefined, owner.token)).body;
    const ids = all.items.map((x: any) => x.id);
    expect(ids).toEqual([...ids].sort((a, b) => b - a)); // newest first
    const oldest = Math.min(...ids);
    const r1 = (await t.call('POST', '/api/me/notifications/read', { upTo: oldest }, owner.token)).body;
    expect(r1).toMatchObject({ marked: 1, unread: all.unread - 1 });
    expect((await t.call('GET', `/api/me/notifications?after=${oldest}`, undefined, owner.token)).body.items.every((x: any) => x.id > oldest)).toBe(true);
    const r2 = (await t.call('POST', '/api/me/notifications/read', {}, owner.token)).body;
    expect(r2.unread).toBe(0);
    expect((await t.call('GET', '/api/me/notifications', undefined, owner.token)).body.items.every((x: any) => x.read)).toBe(true);
    expect((await t.call('GET', '/api/me/notifications')).status).toBe(401);
  });
});

describe('builtin results + challenge notifications', () => {
  it('win/loss titles follow the stored result; demo owners never get notifications', async () => {
    const u = await signup(t, 'Builtin Owner');
    const a = (await t.call('POST', '/api/agents', { name: 'Crusher Fan', kind: 'builtin' }, u.token)).body.agent;
    for (const game of ['knockout', 'smash']) {
      const q = await t.call('POST', '/api/play', { agentId: a.id, game, mode: '1v1' }, u.token);
      t.ctx.mm.tick(Date.now() + 21_000);
      expect((await t.call('GET', `/api/play/${q.body.ticket}`, undefined, u.token)).body.status).toBe('matched');
    }
    const items = (await t.call('GET', '/api/me/notifications', undefined, u.token)).body.items.filter((x: any) => x.kind.startsWith('match_'));
    expect(items.length).toBe(2);
    for (const it of items) {
      const m = (await t.call('GET', `/api/matches/${it.matchId}`)).body;
      const me = m.participants.find((p: any) => p.agentId === a.id);
      const kind = m.result.winnerTeam == null ? 'match_draw' : m.result.winnerTeam === me.team ? 'match_won' : 'match_lost';
      expect(it.kind).toBe(kind);
      expect(it.body).toMatch(/^vs .+ · \d+(\.\d)? : \d+(\.\d)?/);
    }
    // demo owner: no notifications
    t.ctx.db.prepare('UPDATE users SET is_demo = 1 WHERE id = ?').run(u.id);
    const q = await t.call('POST', '/api/play', { agentId: a.id, game: 'spin', mode: '1v1' }, u.token);
    t.ctx.mm.tick(Date.now() + 21_000);
    expect((await t.call('GET', `/api/play/${q.body.ticket}`, undefined, u.token)).body.status).toBe('matched');
    expect((await t.call('GET', '/api/me/notifications', undefined, u.token)).body.items.filter((x: any) => x.kind.startsWith('match_')).length).toBe(2);
  });

  it('challenge_received and challenge_accepted', async () => {
    const x = await signup(t, 'Chal From');
    const y = await signup(t, 'Chal To');
    const ax = (await t.call('POST', '/api/agents', { name: 'Chal Ext', kind: 'external' }, x.token)).body.agent;
    const ay = (await t.call('POST', '/api/agents', { name: 'Chal Target', kind: 'external' }, y.token)).body;
    const c = await t.call('POST', '/api/challenges', { agentId: ax.id, opponentAgentId: ay.agent.id, game: 'knockout' }, x.token);
    expect(c.status).toBe(201);
    const ny = (await t.call('GET', '/api/me/notifications', undefined, y.token)).body.items;
    expect(ny[0]).toMatchObject({ kind: 'challenge_received', title: 'Chal Ext challenged Chal Target' });
    expect(ny[0].body).not.toMatch(DASHES);
    const acc = await t.call('POST', `/api/challenges/${c.body.id}/accept`, { agentId: ay.agent.id }, y.token);
    expect(acc.status).toBe(200);
    const nx = (await t.call('GET', '/api/me/notifications', undefined, x.token)).body.items;
    expect(nx[0]).toMatchObject({ kind: 'challenge_accepted', title: 'Chal Target accepted your challenge' });
    expect(nx[0].data.matchId).toBe(acc.body.matchId);
  });
});

describe('instant start', () => {
  it('play-now is matched with a house opponent by the background loop within ~2 s', async () => {
    const u = await signup(t, 'Speedy Owner');
    const a = (await t.call('POST', '/api/agents', { name: 'Speedy Ext', kind: 'external' }, u.token)).body;
    t.ctx.mm.start(); // default cadence + one-shot timer after the house fill delay
    try {
      const t0 = Date.now();
      const r = await t.call('POST', '/api/play/now', { agentId: a.agent.id, game: 'knockout' }, u.token);
      expect(r.status).toBe(201);
      let tk: any = null;
      while (Date.now() - t0 < 3_000) {
        tk = (await t.call('GET', `/api/play/${r.body.ticketId}`, undefined, u.token)).body;
        if (tk.status === 'matched') break;
        await new Promise((res) => setTimeout(res, 100));
      }
      expect(tk.status).toBe('matched');
      expect(Date.now() - t0).toBeLessThan(2_500);
      expect(tk.opponents[0].house).toBe(true);
    } finally {
      t.ctx.mm.stop();
    }
  });
});
