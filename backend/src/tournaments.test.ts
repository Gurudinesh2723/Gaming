/**
 * Tournament regressions (Nov 2026 audit): recurring cups for every registered game, staggered starts, demo fill across
 * simultaneous cups, draws / failed / aborted matches, odd counts and byes, heats with variable sizes, team modes,
 * crash recovery (claimed but unlinked slot, zombie match, full server restart), v1 join / withdraw, DTO fields.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000 }); // real engine matches; the shared dev machine can be slow
import { createApp } from './app.js';
import { allGames, getGame, isPlayable } from './games.js';
import { finalizeMatch, insertMatch, markFailed, storeResult, type MatchSpec } from './matches.js';
import { login, mkAdmin, signup, startTestApp, type TestApp } from './testkit.js';
import { reconcile } from './finance/reconcile.js';
import { isHeatMode, recurringPlan, Tournaments } from './tournaments.js';

let t: TestApp;
let adminToken = '';
const bal = (uid: number) => (t.ctx.db.prepare('SELECT credits FROM users WHERE id = ?').get(uid) as any).credits as number;
const ledgerSum = (uid: number) => (t.ctx.db.prepare('SELECT COALESCE(SUM(amount),0) s FROM credit_tx WHERE user_id = ?').get(uid) as any).s as number;
const inAnHour = () => new Date(Date.now() + 3600_000).toISOString();

beforeAll(async () => {
  t = await startTestApp();
  mkAdmin(t);
  adminToken = await login(t, 'admin@t.local');
  t.ctx.tournaments.demoFill = false;
});
afterAll(() => t?.close());

let n = 0;
async function entrants(k: number, kind: 'builtin' | 'external' = 'builtin') {
  const out: { uid: number; token: string; agentId: number; key?: string }[] = [];
  for (let i = 0; i < k; i++) {
    const u = await signup(t, `Tour ${++n}`);
    const r = await t.call('POST', '/api/agents', { name: `Tour Agent ${n}`, kind }, u.token);
    out.push({ uid: u.id, token: u.token, agentId: r.body.agent.id, key: r.body.apiKey });
  }
  return out;
}
function mkCup(d: Partial<Parameters<Tournaments['create']>[0]> & { game: string; mode: string; format: 'single-elim' | 'round-robin' }) {
  return t.ctx.tournaments.create({ name: `Cup ${++n}`, startsAt: inAnHour(), minEntrants: 2, maxEntrants: 16, ...d });
}
async function joinAll(id: number, es: { token: string; agentId: number }[]) {
  for (const e of es) expect((await t.call('POST', `/api/tournaments/${id}/join`, { agentId: e.agentId }, e.token)).status).toBe(201);
}
describe('join accepts the agent id as a string (website select sends one)', () => {
  it('numeric string works, garbage is rejected', async () => {
    const [e] = await entrants(1);
    const cup = mkCup({ game: 'spin', mode: '1v1', format: 'single-elim' });
    const bad = await t.call('POST', `/api/tournaments/${cup}/join`, { agentId: 'abc' }, e.token);
    expect(bad.status).toBe(400);
    const ok = await t.call('POST', `/api/tournaments/${cup}/join`, { agentId: String(e.agentId) }, e.token);
    expect(ok.status).toBe(201);
  });
});
describe('GET /tournaments/mine lists the signed in owner entries', () => {
  it('requires sign in and returns only own entries, none after withdrawing', async () => {
    const [a, b] = await entrants(2);
    const cup = mkCup({ game: 'spin', mode: '1v1', format: 'single-elim' });
    expect((await t.call('GET', '/api/tournaments/mine')).status).toBe(401);
    await t.call('POST', `/api/tournaments/${cup}/join`, { agentId: a.agentId }, a.token);
    const mineA = await t.call('GET', '/api/tournaments/mine', undefined, a.token);
    expect(mineA.status).toBe(200);
    expect(mineA.body.some((e: any) => e.tournamentId === cup && e.agentId === a.agentId)).toBe(true);
    const mineB = await t.call('GET', '/api/tournaments/mine', undefined, b.token);
    expect(mineB.body.some((e: any) => e.tournamentId === cup)).toBe(false);
    await t.call('POST', `/api/tournaments/${cup}/withdraw`, { agentId: a.agentId }, a.token);
    const after = await t.call('GET', '/api/tournaments/mine', undefined, a.token);
    expect(after.body.some((e: any) => e.tournamentId === cup)).toBe(false);
  });
});
function drive(id: number, guard = 60) {
  for (let i = 0; i < guard && t.ctx.tournaments.get(id).status === 'live'; i++) t.ctx.tournaments.pump(id);
  return t.ctx.tournaments.detail(id);
}
/** Replace orch.start with a deterministic fake that stores `result(spec)` (or fails) and finalizes like the real one. */
function fakeOrch(result: (spec: MatchSpec) => any | 'fail') {
  const orch = t.ctx.orch as any;
  const real = orch.start;
  orch.start = (spec: MatchSpec) => {
    const id = insertMatch(t.ctx.db, spec, 'instant', 0);
    const r = result(spec);
    if (r === 'fail') markFailed(t.ctx.db, id, 'fake failure');
    else {
      storeResult(t.ctx.db, id, { result: { reason: 'test', duration: 1, teamScores: [], stats: [], checksum: 'x', ...r } } as any);
      finalizeMatch(t.ctx.db, id);
    }
    for (const h of orch.hooks) h(id);
    return id;
  };
  return () => { orch.start = real; };
}
function checkPrizes(d: any, pool: number) {
  const paid = d.standings.reduce((s: number, e: any) => s + e.prize, 0);
  expect(paid).toBeLessThanOrEqual(pool);
  expect(d.standings.filter((e: any) => e.house).every((e: any) => e.prize === 0)).toBe(true);
  expect(d.standings.filter((e: any) => e.place === 1).length).toBeGreaterThanOrEqual(1);
}

describe('recurring cups', () => {
  it('every registered game gets exactly one upcoming cup, with staggered start times; idempotent', () => {
    const tours = t.ctx.tournaments;
    const now = Date.parse('2026-11-16T12:01:00Z');
    tours.ensureRecurring(now);
    tours.ensureRecurring(now);
    const rows = t.ctx.db.prepare("SELECT game, mode, format, starts_at, recurring_key FROM tournaments WHERE status = 'signup' AND recurring_key IS NOT NULL").all() as any[];
    const playable = allGames().filter(isPlayable).filter((g) => recurringPlan(g));
    expect(rows.map((r) => r.game).sort()).toEqual(playable.map((g) => g.id).sort());
    for (const r of rows) {
      const m = getGame(r.game).modes.find((x) => x.id === r.mode)!;
      expect(m.perTeam).toBe(1);
      if (isHeatMode(m)) expect(r.format).toBe('round-robin');
      expect(Date.parse(r.starts_at)).toBeGreaterThanOrEqual(now + tours.signupMin * 60_000);
    }
    // staggered: consecutive games start at different minutes
    const minutes = new Set(rows.map((r) => r.starts_at.slice(14, 16)));
    expect(minutes.size).toBeGreaterThan(1);
  });
  it('a game without a RECURRING entry gets a generated cup', () => {
    const fake: any = { id: 'zzz', name: 'ProxPlay Zed', modes: [{ id: '1v1', label: '1v1', teams: 2, perTeam: 1, ranked: true }, { id: 'ffa8', label: 'ffa8', teams: 8, perTeam: 1, ranked: true }] };
    expect(recurringPlan(fake)).toMatchObject({ key: 'zzz-cup', name: 'Zed Cup', format: 'single-elim', mode: { id: '1v1' } });
    const ffaOnly: any = { ...fake, modes: [fake.modes[1]] };
    expect(recurringPlan(ffaOnly)).toMatchObject({ format: 'round-robin', mode: { id: 'ffa8' } });
    const open: any = { ...fake, modes: [{ id: 'open', label: 'Open', teams: 2, perTeam: 1, ranked: false, minPlayers: 2, maxPlayers: 8 }] };
    expect(recurringPlan(open)).toMatchObject({ format: 'round-robin', mode: { id: 'open' } });
    const teamsOnly: any = { ...fake, modes: [{ id: '2v2', label: '2v2', teams: 2, perTeam: 2, ranked: true }] };
    expect(recurringPlan(teamsOnly)).toBeNull();
  });
});

describe('brackets and results', () => {
  for (const k of [2, 3, 5, 6, 7]) {
    it(`single elimination with ${k} entrants (byes, one champion, prizes, refund free ledger)`, async () => {
      const es = await entrants(k);
      const id = mkCup({ game: 'knockout', mode: '1v1', format: 'single-elim' });
      await joinAll(id, es);
      t.ctx.tournaments.begin(id);
      const d = drive(id);
      expect(d.status).toBe('completed');
      expect(d.totalRounds).toBe(Math.ceil(Math.log2(Math.max(2, k))));
      expect(d.standings.filter((e: any) => e.place === 1)).toHaveLength(1);
      checkPrizes(d, k * 50 + 100);
      for (const e of es) expect(ledgerSum(e.uid)).toBe(bal(e.uid));
    });
  }

  it('single elimination: drawn and failed matches go to the better finishing place, then the better seed', async () => {
    const es = await entrants(4);
    const id = mkCup({ game: 'spin', mode: '1v1', format: 'single-elim' });
    await joinAll(id, es);
    let k = 0;
    const restore = fakeOrch(() => (k++ % 2 === 0 ? { winnerTeam: null, placements: [1, 1] } : 'fail'));
    try {
      t.ctx.tournaments.begin(id);
      const d = drive(id);
      expect(d.status).toBe('completed');
      // every match was a draw or failed: seed 1 wins everything
      const champ = d.standings.find((e: any) => e.place === 1);
      expect(champ?.seed).toBe(1);
      expect(d.rounds.flatMap((r: any) => r.matches).every((m: any) => m.status === 'done')).toBe(true);
    } finally {
      restore();
    }
  });

  it('round robin 1v1 with an odd count: draws score 1, failed matches count as draws, completes', async () => {
    const es = await entrants(5);
    const id = mkCup({ game: 'spin', mode: '1v1', format: 'round-robin' });
    await joinAll(id, es);
    let k = 0;
    const restore = fakeOrch(() => (k++ % 3 === 0 ? 'fail' : k % 3 === 1 ? { winnerTeam: null, placements: [1, 1] } : { winnerTeam: 0, placements: [1, 2] }));
    try {
      t.ctx.tournaments.begin(id);
      const d = drive(id);
      expect(d.status).toBe('completed');
      expect(d.totalRounds).toBe(5);
      expect(d.rounds.flatMap((r: any) => r.matches)).toHaveLength(10); // every pair once
      const pts = d.standings.reduce((s: number, e: any) => s + e.points, 0);
      const draws = d.standings.reduce((s: number, e: any) => s + e.draws, 0) / 2;
      expect(pts).toBe(draws * 2 + (10 - draws) * 3);
      checkPrizes(d, 5 * 50 + 100);
    } finally {
      restore();
    }
  });

  it('heats on an open mode (minPlayers/maxPlayers): heat size follows entrants, points = heat size - place + 1', async () => {
    const g = getGame('smash') as any;
    g.modes.push({ id: 'open-test', label: 'Open test', teams: 2, perTeam: 1, ranked: false, minPlayers: 3, maxPlayers: 8 });
    const es = await entrants(5);
    const id = mkCup({ game: 'smash', mode: 'open-test', format: 'round-robin' });
    await joinAll(id, es);
    const sizes: number[] = [];
    const restore = fakeOrch((spec) => {
      sizes.push(spec.slots.length);
      return { winnerTeam: 0, placements: spec.slots.map((_, i) => i + 1) };
    });
    try {
      t.ctx.tournaments.begin(id);
      const d = drive(id);
      expect(d.status).toBe('completed');
      expect(sizes).toEqual([5, 5, 5]); // one heat of 5 per round, no padding beyond the entrants
      expect(d.standings.reduce((s: number, e: any) => s + e.points, 0)).toBe(3 * (5 + 4 + 3 + 2 + 1));
    } finally {
      restore();
      g.modes.splice(g.modes.findIndex((m: any) => m.id === 'open-test'), 1);
    }
  });

  it('team mode cup (2v2): each entrant captains a team filled with house bots', async () => {
    const g = allGames().find((x) => x.modes.some((m) => m.id === '2v2' && m.teams === 2));
    if (!g) return;
    const es = await entrants(4);
    const id = mkCup({ game: g.id, mode: '2v2', format: 'single-elim' });
    await joinAll(id, es);
    const lineups: number[][] = [];
    const restore = fakeOrch((spec) => {
      lineups.push(spec.slots.map((s) => s.p.team));
      return { winnerTeam: 1, placements: spec.slots.map((s) => (s.p.team === 1 ? 1 : 2)) };
    });
    try {
      t.ctx.tournaments.begin(id);
      const d = drive(id);
      expect(d.status).toBe('completed');
      expect(lineups.every((l) => JSON.stringify(l) === '[0,0,1,1]')).toBe(true);
    } finally {
      restore();
    }
  });
});

describe('lifecycle and recovery', () => {
  it('under filled cups are topped up by demo agents, even ones already in another game\'s live cup', async () => {
    const es = await entrants(4);
    for (const e of es) t.ctx.db.prepare('UPDATE agents SET is_demo = 1 WHERE id = ?').run(e.agentId);
    const a = mkCup({ game: 'spin', mode: '1v1', format: 'single-elim', minEntrants: 4, startsAt: new Date(Date.now() - 1000).toISOString() });
    const b = mkCup({ game: 'knockout', mode: '1v1', format: 'single-elim', minEntrants: 4, startsAt: new Date(Date.now() - 1000).toISOString() });
    t.ctx.tournaments.demoFill = true;
    // make cup A stay live while B starts: hold its matches open with a never ending fake
    const orch = t.ctx.orch as any;
    const real = orch.start;
    orch.start = (spec: MatchSpec) => insertMatch(t.ctx.db, spec, 'instant', 0);
    try {
      t.ctx.tournaments.begin(a);
      t.ctx.tournaments.begin(b);
    } finally {
      orch.start = real;
      t.ctx.tournaments.demoFill = false;
    }
    for (const id of [a, b]) {
      const d = t.ctx.tournaments.detail(id);
      expect(d.status).toBe('live');
      expect(d.standings.filter((e: any) => !e.house).length).toBeGreaterThanOrEqual(4);
    }
    for (const id of [a, b]) t.ctx.tournaments.cancel(id, 'test cleanup');
    t.ctx.db.prepare("UPDATE matches SET status = 'failed' WHERE tournament_id IN (?, ?) AND status = 'live'").run(a, b);
    for (const e of es) t.ctx.db.prepare('UPDATE agents SET is_demo = 0 WHERE id = ?').run(e.agentId);
  });

  it('no real entrants → cancelled; cancel refunds exactly; v1 join and withdraw', async () => {
    const empty = mkCup({ game: 'spin', mode: '1v1', format: 'single-elim', startsAt: new Date(Date.now() - 1000).toISOString() });
    t.ctx.tournaments.tick();
    expect(t.ctx.tournaments.get(empty).status).toBe('cancelled');
    expect(t.ctx.tournaments.summary(t.ctx.tournaments.get(empty)).cancelReason).toBe('no entrants');
    const [x] = await entrants(1, 'external');
    const id = mkCup({ game: 'spin', mode: '1v1', format: 'single-elim' });
    const b0 = bal(x.uid);
    expect((await t.call('POST', `/api/v1/tournaments/${id}/join`, {}, x.key)).status).toBe(201);
    expect(bal(x.uid)).toBe(b0 - 50);
    const s = (await t.call('GET', `/api/tournaments/${id}`)).body;
    expect(s).toMatchObject({ entrants: 1, entrantCount: 1, signupClosesAt: s.startsAt });
    expect((await t.call('POST', `/api/v1/tournaments/${id}/withdraw`, {}, x.key)).body.ok).toBe(true);
    expect(bal(x.uid)).toBe(b0);
    expect((await t.call('POST', `/api/v1/tournaments/${id}/join`, {}, x.key)).status).toBe(201);
    t.ctx.tournaments.cancel(id, 'test');
    expect(bal(x.uid)).toBe(b0);
    expect(ledgerSum(x.uid)).toBe(bal(x.uid));
  });

  it('a slot claimed but never linked (crash between claim and match start) is retried; a zombie match is resumed', async () => {
    const es = await entrants(2, 'external');
    const id = mkCup({ game: 'knockout', mode: '1v1', format: 'single-elim' });
    for (const e of es) expect((await t.call('POST', `/api/v1/tournaments/${id}/join`, {}, e.key)).status).toBe(201);
    // simulate the crash: begin, then pretend the process died right after claiming the slot
    const orch = t.ctx.orch as any;
    const real = orch.start;
    orch.start = () => { throw Object.assign(new Error('crash'), { code: 'AGENT_BUSY' }); };
    try {
      t.ctx.tournaments.begin(id);
    } finally {
      orch.start = real;
    }
    t.ctx.db.prepare("UPDATE tournament_matches SET status = 'live', match_id = NULL WHERE tournament_id = ?").run(id);
    t.ctx.tournaments.pump(id); // repairs → pending → starts the windowed match
    const tm = t.ctx.db.prepare('SELECT * FROM tournament_matches WHERE tournament_id = ?').get(id) as any;
    expect(tm.status).toBe('live');
    expect(tm.match_id).toBeTruthy();
    // zombie: the DB says live, this process lost it
    const lm = t.ctx.orch.live.get(tm.match_id)!;
    if (lm.windowTimer) clearTimeout(lm.windowTimer);
    t.ctx.orch.live.delete(tm.match_id);
    t.ctx.db.prepare("UPDATE matches SET started_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(tm.match_id);
    t.ctx.tournaments.pump(id);
    expect(t.ctx.orch.live.has(tm.match_id)).toBe(true);
    for (let i = 0; i < 400 && t.ctx.orch.live.has(tm.match_id); i++) {
      t.ctx.orch.forceDeadline(tm.match_id);
      t.ctx.orch.flushPlayback(tm.match_id);
    }
    const d = drive(id);
    expect(d.status).toBe('completed');
    checkPrizes(d, 2 * 50 + 100);
  }, 60_000);

  it('an admin abort (orchestrator.abort) resolves the bracket slot like a failed match', async () => {
    const es = await entrants(2, 'external');
    const id = mkCup({ game: 'spin', mode: '1v1', format: 'single-elim' });
    for (const e of es) await t.call('POST', `/api/v1/tournaments/${id}/join`, {}, e.key);
    t.ctx.tournaments.begin(id);
    const tm = t.ctx.db.prepare('SELECT * FROM tournament_matches WHERE tournament_id = ?').get(id) as any;
    const abort = (t.ctx.orch as any).abort;
    if (typeof abort === 'function') abort.call(t.ctx.orch, tm.match_id, 'admin abort');
    else (t.ctx.orch as any).fail(t.ctx.orch.live.get(tm.match_id), new Error('abort'));
    const d = t.ctx.tournaments.detail(id);
    expect(d.status).toBe('completed');
    expect(d.standings.find((e: any) => e.place === 1)?.seed).toBe(1);
  });

  it('server restart mid tournament: the next process resumes the match and finishes the cup', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sax-tour-'));
    const file = path.join(dir, 'restart.db');
    const a = createApp(file, { background: false, builtinLive: false });
    a.tournaments.demoFill = false;
    const uid = Number(a.db.prepare("INSERT INTO users (email, password_hash, display_name, credits) VALUES ('r@t.local', 'x', 'Restart', 0)").run().lastInsertRowid);
    a.db.prepare("INSERT INTO credit_tx (user_id, amount, balance_after, kind, idem_key, memo) VALUES (?, 5000, 5000, 'signup', ?, 'x')").run(uid, `signup:${uid}`);
    a.db.prepare('UPDATE users SET credits = 5000 WHERE id = ?').run(uid);
    const mk = (name: string) => Number(a.db.prepare("INSERT INTO agents (name, kind, owner_id, api_key_hash) VALUES (?, 'external', ?, ?)").run(name, uid, `h-${name}`).lastInsertRowid);
    let ids: number[];
    try {
      ids = [mk('Restart One'), mk('Restart Two')];
    } catch (e) {
      a.close();
      throw e;
    }
    const id = a.tournaments.create({ game: 'knockout', mode: '1v1', name: 'Restart Cup', format: 'single-elim', startsAt: inAnHour(), minEntrants: 2 });
    for (const ag of ids) a.tournaments.join(id, ag, null);
    a.tournaments.begin(id);
    const tm = a.db.prepare('SELECT * FROM tournament_matches WHERE tournament_id = ?').get(id) as any;
    expect(a.orch.live.has(tm.match_id)).toBe(true);
    a.orch.forceDeadline(tm.match_id);
    a.close(); // "crash"
    const b = createApp(file, { background: false, builtinLive: false });
    try {
      b.orch.resumeAll();
      expect(b.orch.live.has(tm.match_id)).toBe(true);
      for (let i = 0; i < 400 && b.orch.live.has(tm.match_id); i++) {
        b.orch.forceDeadline(tm.match_id);
        b.orch.flushPlayback(tm.match_id);
      }
      for (let i = 0; i < 10 && b.tournaments.get(id).status === 'live'; i++) b.tournaments.pump(id);
      expect(b.tournaments.get(id).status).toBe('completed');
      const prize = (b.db.prepare('SELECT COALESCE(SUM(prize),0) s FROM tournament_entries WHERE tournament_id = ?').get(id) as any).s;
      // 2 entries = 100 fees, 30% commission = 30, plus the 100 house subsidy = 170 prize pool; a cup of two is a 1v1: the winner takes it all
      expect(prize).toBe(170);
      const u = b.db.prepare('SELECT credits, (SELECT SUM(amount) FROM credit_tx WHERE user_id = ?) s FROM users WHERE id = ?').get(uid, uid) as any;
      expect(u.credits).toBe(u.s);
      // after the restart the money model still holds: pool nets to zero (fees, commission, subsidy, prizes, unclaimed) and reconciliation passes
      const sumRef = (tbl: string) => (b.db.prepare(`SELECT COALESCE(SUM(amount),0) s FROM ${tbl} WHERE ref = ?`).get(`tournament:${id}`) as any).s as number;
      expect(sumRef('credit_tx') + sumRef('house_ledger')).toBe(0);
      expect(b.db.prepare("SELECT status, commission_amount FROM game_pool_financials WHERE pool_ref = ?").get(`tournament:${id}`)).toMatchObject({ status: 'settled', commission_amount: 30 });
      expect(reconcile(b.db).checks.filter((c) => !c.ok)).toEqual([]);
    } finally {
      b.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
