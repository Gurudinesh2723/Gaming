import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { agentParticipant, loadAgentRow } from './agents.js';
import { applyCredit, ENTRY_FEE_AC, houseBalance, matchLedgerSum, migrateEconomy, setJoiningBonus } from './credits.js';
import { getGame, houseFor } from './games.js';
import { finalizeMatch, insertMatch, markFailed, participantsOf, storeResult, type SlotSpec } from './matches.js';
import { login, mkAdmin, playOut, signup, simpleAction, startTestApp, type TestApp } from './testkit.js';

let t: TestApp;
let adminToken = '';
const bal = (uid: number) => (t.ctx.db.prepare('SELECT credits FROM users WHERE id = ?').get(uid) as any).credits as number;
const ledgerSum = (uid: number) => (t.ctx.db.prepare('SELECT COALESCE(SUM(amount),0) s FROM credit_tx WHERE user_id = ?').get(uid) as any).s as number;

beforeAll(async () => {
  t = await startTestApp();
  setJoiningBonus(t.ctx.db, 5200); // balances below were written for a 5,200 start; the joining bonus is admin set
  mkAdmin(t);
  adminToken = await login(t, 'admin@t.local');
});
afterAll(() => t?.close());

async function human(name: string) {
  const u = await signup(t, name);
  return u;
}
async function builtin(token: string, name: string) {
  const r = await t.call('POST', '/api/agents', { name, kind: 'builtin' }, token);
  expect(r.status).toBe(201);
  return r.body.agent.id as number;
}
async function external(token: string, name: string) {
  const r = await t.call('POST', '/api/agents', { name, kind: 'external' }, token);
  expect(r.status).toBe(201);
  return { id: r.body.agent.id as number, key: r.body.apiKey as string };
}

describe('ledger basics', () => {
  it('joining bonus is the only grant: set by the admin, paid once, no daily bonus route', async () => {
    const u = await human('Dana');
    expect(bal(u.id)).toBe(5200);
    expect((await t.call('POST', '/api/me/daily', {}, u.token)).status).toBe(404);
    const c = await t.call('GET', '/api/me/credits', undefined, u.token);
    expect(c.body).toMatchObject({ balance: 5200, currency: 'IDLE', entryFee: 50, escrow: 0 });
    expect(c.body.daily).toBeUndefined();
    const tx = await t.call('GET', '/api/me/transactions', undefined, u.token);
    expect(tx.body.map((x: any) => x.kind)).toEqual(['signup']);
    // a later agent never pays a bonus
    await external(u.token, 'Dana Bot');
    expect(bal(u.id)).toBe(5200);
    // the admin changes the joining bonus: it applies to the next new account only
    const put = await t.call('PUT', '/api/admin/settings/joining-bonus', { amount: 1234 }, adminToken);
    expect(put.status).toBe(200);
    const v = await human('Dana Later');
    expect(bal(v.id)).toBe(1234);
    expect(bal(u.id)).toBe(5200);
    expect((await t.call('PUT', '/api/admin/settings/joining-bonus', { amount: -1 }, adminToken)).status).toBe(400);
    expect((await t.call('PUT', '/api/admin/settings/joining-bonus', { amount: 5200 }, u.token)).status).toBe(403);
    setJoiningBonus(t.ctx.db, 5200);
  });

  it('players cannot create no code agents', async () => {
    const u = await human('Nocode Nina');
    const r = await t.call('POST', '/api/agents', { name: 'Nina Builtin', kind: 'builtin' }, u.token, { 'x-real-route': '1' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('NO_CODE_REMOVED');
    const d = await t.call('POST', '/api/agents', { name: 'Nina Default' }, u.token);
    expect(d.status).toBe(201);
    expect(d.body.agent.kind).toBe('external');
    expect(d.body.apiKey).toBeTruthy();
  });

  it('never goes negative: debits beyond balance fail atomically; idempotency keys never double-apply', async () => {
    const u = await human('Eve');
    const ag = await external(u.token, 'Broke Bot'); // +200 first-agent bonus
    expect(bal(u.id)).toBe(5200);
    expect(() => applyCredit(t.ctx.db, u.id, -5201, 'admin_adjust', 'eve:too-much', 'x')).toThrow(/Not enough/);
    expect(bal(u.id)).toBe(5200);
    expect(applyCredit(t.ctx.db, u.id, -5200, 'admin_adjust', 'eve:all', 'x').balance).toBe(0);
    expect(applyCredit(t.ctx.db, u.id, -5200, 'admin_adjust', 'eve:all', 'x').applied).toBe(false); // replay = no-op
    expect(() => applyCredit(t.ctx.db, u.id, -1, 'admin_adjust', 'eve:one', 'x')).toThrow();
    expect(() => t.ctx.db.prepare('UPDATE users SET credits = -5 WHERE id = ?').run(u.id)).toThrow(/CHECK/);
    expect(bal(u.id)).toBe(0);
    // a broke owner cannot enter ranked nor casual (every match costs the 50 AC entry)
    for (const ranked of [true, false]) {
      const r = await t.call('POST', '/api/v1/play', { game: 'spin', mode: '1v1', ranked }, ag.key);
      expect(r.status).toBe(402);
      expect(r.body.code).toBe('INSUFFICIENT_CREDITS');
      expect(r.body.error).toBe("You need 50 IDLE to enter. Your balance is too low to start a match.");
    }
    expect(t.ctx.db.prepare("SELECT COUNT(*) n FROM queue_tickets WHERE status = 'waiting'").get()).toMatchObject({ n: 0 });
    expect(bal(u.id)).toBe(0);
    expect(ledgerSum(u.id)).toBe(bal(u.id));
  });
});

describe('ranked (fixed 50 AC entry, no house bonus)', () => {
  it('no debit at queue time; 50 AC escrowed per agent at match start; winner +50 / loser -50; finalize is idempotent', async () => {
    const a = await human('Ranker A');
    const b = await human('Ranker B');
    const ea = await external(a.token, 'Ranked Alpha');
    const eb = await external(b.token, 'Ranked Beta');
    const qa = await t.call('POST', '/api/v1/play', { game: 'knockout', mode: '1v1', ranked: true }, ea.key);
    expect(qa.status).toBe(201);
    expect(qa.body.entryFee).toBe(50);
    expect(bal(a.id)).toBe(5200); // queued only: nothing charged
    const qb = await t.call('POST', '/api/v1/play', { game: 'knockout', mode: '1v1', ranked: true }, eb.key);
    expect(qb.body.status).toBe('matched');
    const matchId = qb.body.matchId;
    expect([bal(a.id), bal(b.id)]).toEqual([5150, 5150]); // escrow
    expect((await t.call('GET', '/api/me/credits', undefined, a.token)).body).toMatchObject({ balance: 5150, escrow: 50, entryFee: 50 });
    const st = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, ea.key)).body;
    expect(st.window.deadline_ms_remaining).toBeLessThanOrEqual(12_000); // ranked deadline
    await Promise.all([
      playOut(t, ea.key, matchId, () => ({ move: 'hook', target: 'head' })),
      playOut(t, eb.key, matchId, () => ({ move: 'block' })),
    ]);
    const m = (await t.call('GET', `/api/matches/${matchId}`)).body;
    expect(m.kind).toBe('ranked');
    expect(m.finalized).toBe(true);
    expect(bal(a.id) + bal(b.id)).toBe(10400 - 30); // the platform keeps the 30% commission of the 100 pot
    if (m.result.winnerTeam == null) expect([bal(a.id), bal(b.id)]).toEqual([5200, 5200]);
    else {
      const w = m.result.winnerTeam === 0 ? a : b;
      expect(bal(w.id)).toBe(5220); // prize pool 70 after the 30% commission
      expect(m.participants.find((p: any) => p.team === m.result.winnerTeam).creditDelta).toBe(20);
      expect(m.participants.find((p: any) => p.team !== m.result.winnerTeam).creditDelta).toBe(-50);
    }
    expect(m.ratingChanges.length).toBe(2);
    expect(matchLedgerSum(t.ctx.db, matchId)).toBe(0);
    // idempotent finalize (direct + admin endpoint)
    const before = { a: bal(a.id), b: bal(b.id), r: t.ctx.db.prepare('SELECT rating, games FROM ratings WHERE agent_id = ?').all(ea.id) };
    expect(finalizeMatch(t.ctx.db, matchId).applied).toBe(false);
    const adm = await t.call('POST', `/api/admin/matches/${matchId}/finalize`, {}, adminToken);
    expect(adm.body.applied).toBe(false);
    expect({ a: bal(a.id), b: bal(b.id), r: t.ctx.db.prepare('SELECT rating, games FROM ratings WHERE agent_id = ?').all(ea.id) }).toEqual(before);
    for (const u of [a, b]) expect(ledgerSum(u.id)).toBe(bal(u.id));
  }, 60_000);

  it('cancelling a queued ticket costs nothing', async () => {
    const u = await human('Quitter');
    const e = await external(u.token, 'Quitter Bot');
    const q = await t.call('POST', '/api/v1/play', { game: 'spin', mode: '1v1', ranked: true }, e.key);
    expect(bal(u.id)).toBe(5200);
    const d = await t.call('DELETE', `/api/v1/play/${q.body.ticket}`, undefined, e.key);
    expect(d.body.status).toBe('cancelled');
    expect(bal(u.id)).toBe(5200);
  });

  it('ranked waits for humans, then (allowHouse) fills with house bots after 60 s', async () => {
    const u = await human('Lonely');
    const e = await external(u.token, 'Lonely Bot');
    const q = await t.call('POST', '/api/v1/play', { game: 'spin', mode: '1v1', ranked: true }, e.key);
    t.ctx.mm.tick(Date.now() + 25_000);
    expect((await t.call('GET', `/api/v1/play/${q.body.ticket}`, undefined, e.key)).body.status).toBe('waiting');
    t.ctx.mm.tick(Date.now() + 61_000);
    const p = (await t.call('GET', `/api/v1/play/${q.body.ticket}`, undefined, e.key)).body;
    expect(p.status).toBe('matched');
    const parts = (await t.call('GET', `/api/matches/${p.matchId}`)).body.participants;
    expect(parts.map((x: any) => x.kind).sort()).toEqual(['external', 'house']);
    await playOut(t, e.key, p.matchId, simpleAction);
    expect(ledgerSum(u.id)).toBe(bal(u.id));
    expect(matchLedgerSum(t.ctx.db, p.matchId)).toBe(0);
  }, 60_000);
});

describe('challenges (stake is always the fixed 50 AC entry)', () => {
  let a: { token: string; id: number }, b: { token: string; id: number };
  let aa = 0, bb = 0;
  const autoplay = (id: number, on: boolean) => t.ctx.db.prepare('UPDATE agents SET autoplay = ? WHERE id = ?').run(on ? 1 : 0, id);
  beforeAll(async () => {
    a = await human('Chal A');
    b = await human('Chal B');
    aa = await builtin(a.token, 'Chal Builtin A');
    bb = await builtin(b.token, 'Chal Builtin B');
  });

  it('pending challenges charge nothing; custom stake is ignored; decline is free', async () => {
    autoplay(bb, false); // autoplay off → the owner must accept
    const c = await t.call('POST', '/api/challenges', { agentId: aa, opponentAgentId: bb, game: 'spin', stake: 100 }, a.token);
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ status: 'pending', stake: 50, entryFee: 50 });
    expect(bal(a.id)).toBe(5200);
    const inbox = await t.call('GET', '/api/challenges', undefined, b.token);
    expect(inbox.body.incoming.map((x: any) => x.id)).toContain(c.body.id);
    const d = await t.call('POST', `/api/challenges/${c.body.id}/decline`, {}, b.token);
    expect(d.body.status).toBe('declined');
    expect(bal(a.id)).toBe(5200);
    const again = await t.call('POST', `/api/challenges/${c.body.id}/accept`, {}, b.token);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('CHALLENGE_CLOSED');
  });

  it('expires after 10 minutes (nothing to refund)', async () => {
    const c = await t.call('POST', '/api/challenges', { agentId: aa, opponentAgentId: 'Chal Builtin B', game: 'knockout', stake: 50 }, a.token);
    expect(t.ctx.challenges.expire(Date.now() + 10 * 60_000 + 1)).toBe(1);
    expect(t.ctx.challenges.get(c.body.id).status).toBe('expired');
    expect(bal(a.id)).toBe(5200);
  });

  it('accepted: both sides pay 50, winner +50 / loser -50 (draw refunds); unrated', async () => {
    const c = await t.call('POST', '/api/challenges', { agentId: aa, opponentAgentId: bb, game: 'knockout', stake: 200 }, a.token);
    const acc = await t.call('POST', `/api/challenges/${c.body.id}/accept`, { agentId: bb }, b.token);
    expect(acc.status).toBe(200);
    expect(acc.body.status).toBe('accepted');
    const m = (await t.call('GET', `/api/matches/${acc.body.matchId}`)).body;
    expect(m.kind).toBe('challenge');
    expect(m.status).toBe('done'); // builtin vs builtin runs instantly in tests
    expect(m.ratingChanges).toEqual([]);
    const [ba, bbal] = [bal(a.id), bal(b.id)];
    if (m.result.winnerTeam === 0) expect([ba, bbal]).toEqual([5220, 5150]);
    else if (m.result.winnerTeam === 1) expect([ba, bbal]).toEqual([5150, 5220]);
    else expect([ba, bbal]).toEqual([5200, 5200]);
    expect(finalizeMatch(t.ctx.db, m.id).applied).toBe(false);
    expect([bal(a.id), bal(b.id)]).toEqual([ba, bbal]);
    for (const u of [a, b]) expect(ledgerSum(u.id)).toBe(bal(u.id));
    autoplay(bb, true);
  });

  it('agent API: external challenges a builtin (autoplay on → auto accepts) and plays it', async () => {
    const e = await external(a.token, 'Chal External');
    const c = await t.call('POST', '/api/v1/challenges', { game: 'smash', opponent: bb }, e.key);
    expect(c.status).toBe(201);
    expect(c.body.status).toBe('accepted');
    const list = await t.call('GET', '/api/v1/challenges', undefined, e.key);
    expect(list.body.outgoing[0].id).toBe(c.body.id);
    const { state } = await playOut(t, e.key, c.body.matchId, simpleAction);
    expect(state.status).toBe('ended');
    expect(matchLedgerSum(t.ctx.db, c.body.matchId)).toBe(0);
    const bad = await t.call('POST', '/api/v1/challenges', { game: 'spin', opponent: bb, stake: 9999 }, e.key);
    expect(bad.status).toBe(400);
  }, 60_000);
});

// ------------------------------------------------------------------ settlement rules (deterministic results)
type Lineup = (number | null)[][]; // per team: agent ids, null = house bot
function mkMatch(game: string, mode: string, lineup: Lineup, kind: 'casual' | 'ranked' | 'challenge' = 'casual') {
  const db = t.ctx.db;
  const g = getGame(game);
  const slots: SlotSpec[] = [];
  lineup.forEach((team, ti) =>
    team.forEach((id, k) => {
      if (id == null) slots.push({ p: houseFor(g, mode, ti, 7, 1, k)[0], agentId: null, ownerId: null });
      else {
        const a = loadAgentRow(db, id);
        slots.push({ p: agentParticipant(db, a, g, ti), agentId: id, ownerId: a.owner_id ?? null });
      }
    }),
  );
  return insertMatch(db, { game, mode, kind, seed: 7, slots }, 'instant', 0);
}
function finish(matchId: number, winnerTeam: number | null, teams = 2, places?: number[]) {
  const scores = Array.from({ length: teams }, (_, i) => (i === winnerTeam ? 3 : 1));
  const placements: Record<number, number> = {};
  for (const p of participantsOf(t.ctx.db, matchId)) placements[p.slot] = places?.[p.slot] ?? (winnerTeam == null ? 1 : p.team === winnerTeam ? 1 : 2);
  storeResult(t.ctx.db, matchId, { result: { winnerTeam, teamScores: scores, reason: 'test', duration: 10, placements } } as any);
  return finalizeMatch(t.ctx.db, matchId);
}
const delta = async (matchId: number) => ((await t.call('GET', `/api/matches/${matchId}`)).body.participants as any[]).map((p) => p.creditDelta);
const totalUsers = () => (t.ctx.db.prepare('SELECT SUM(credits) s FROM users').get() as any).s as number;

describe('fixed entry settlement', () => {
  it('1v1 human vs human: escrow at start, winner +50 / loser -50, conservation, double finalize pays once', async () => {
    expect(ENTRY_FEE_AC).toBe(50);
    const a = await human('Duel A');
    const b = await human('Duel B');
    const aa = await builtin(a.token, 'Duel Agent A');
    const bb = await builtin(b.token, 'Duel Agent B');
    const sum0 = totalUsers() + houseBalance(t.ctx.db);
    const id = mkMatch('spin', '1v1', [[aa], [bb]]);
    expect([bal(a.id), bal(b.id)]).toEqual([5150, 5150]);
    expect((await delta(id))).toEqual([null, null]); // not final yet
    finish(id, 0);
    expect([bal(a.id), bal(b.id)]).toEqual([5220, 5150]); // pot 100, 30% commission, winner nets +20
    expect(await delta(id)).toEqual([20, -50]);
    expect(finish(id, 0).applied).toBe(false);
    expect(finalizeMatch(t.ctx.db, id).applied).toBe(false);
    expect([bal(a.id), bal(b.id)]).toEqual([5220, 5150]);
    expect(matchLedgerSum(t.ctx.db, id)).toBe(0);
    expect(totalUsers() + houseBalance(t.ctx.db)).toBe(sum0);
    const keys = (t.ctx.db.prepare("SELECT idem_key FROM credit_tx WHERE ref = ? ORDER BY id").all(`match:${id}`) as any[]).map((r) => r.idem_key);
    expect(keys).toEqual([`entry:${id}:${aa}`, `entry:${id}:${bb}`, `payout:${id}:${aa}`]);
    // notifications carry the credits
    const na = (await t.call('GET', '/api/me/notifications', undefined, a.token)).body.items.find((n: any) => n.matchId === id);
    const nb = (await t.call('GET', '/api/me/notifications', undefined, b.token)).body.items.find((n: any) => n.matchId === id);
    expect(na).toMatchObject({ kind: 'match_won', data: { credits: 20 } });
    expect(na.body).toBe('vs Duel Agent B · 3 : 1 · +20 IDLE');
    expect(nb).toMatchObject({ kind: 'match_lost', data: { credits: -50 } });
    expect(nb.body).toBe('vs Duel Agent A · 1 : 3 · -50 IDLE');
  });

  it('vs house bot: the house bank pays / collects (+50 / -50)', async () => {
    const a = await human('House Fighter');
    const aa = await builtin(a.token, 'House Fighter Agent');
    const h0 = houseBalance(t.ctx.db);
    const win = mkMatch('knockout', '1v1', [[aa], [null]]);
    expect(houseBalance(t.ctx.db)).toBe(h0 - 50 + 30); // house stake escrowed, 30 commission booked as the match starts
    finish(win, 0);
    expect(bal(a.id)).toBe(5220);
    expect(houseBalance(t.ctx.db)).toBe(h0 - 50 + 30); // settlement adds no second commission
    const loss = mkMatch('knockout', '1v1', [[aa], [null]]);
    finish(loss, 1);
    expect(bal(a.id)).toBe(5170);
    expect(houseBalance(t.ctx.db)).toBe(h0 + 30); // second match: house wins the 70 prize pool and keeps the 30 commission
    expect(await delta(loss)).toEqual([-50, 70 - 50]);
    for (const id of [win, loss]) expect(matchLedgerSum(t.ctx.db, id)).toBe(0);
  });

  it('FFA6: everyone pays 50, the top 3 split the 210 prize pool (300 minus 30% commission) 105 / 63 / 42, others -50; house slots via the bank', async () => {
    const hs = await Promise.all(['F1', 'F2', 'F3', 'F4', 'F5'].map((n) => human(`Ffa ${n}`)));
    const ags = await Promise.all(hs.map((u, i) => builtin(u.token, `Ffa Agent ${i}`)));
    const h0 = houseBalance(t.ctx.db);
    const id = mkMatch('smash', 'ffa6', [[ags[0]], [ags[1]], [ags[2]], [ags[3]], [ags[4]], [null]]);
    finish(id, 2, 6, [2, 3, 1, 4, 5, 6]);
    expect(hs.map((u) => bal(u.id))).toEqual([5213, 5192, 5255, 5150, 5150]);
    expect(await delta(id)).toEqual([13, -8, 55, -50, -50, -50]);
    expect(houseBalance(t.ctx.db)).toBe(h0 - 50 + 90);
    expect(matchLedgerSum(t.ctx.db, id)).toBe(0);
    const n = (await t.call('GET', '/api/me/notifications', undefined, hs[2].token)).body.items.find((x: any) => x.matchId === id);
    expect(n.data.credits).toBe(55);
    expect(n.body).toContain('+55 IDLE');
    const n2 = (await t.call('GET', '/api/me/notifications', undefined, hs[0].token)).body.items.find((x: any) => x.matchId === id);
    expect(n2.title).toBe('Podium! Ffa Agent 0 finished 2nd in Smash');
    const memos = (await t.call('GET', '/api/me/transactions', undefined, hs[1].token)).body.filter((x: any) => x.ref === `match:${id}`).map((x: any) => [x.memo, x.amount]);
    expect(memos).toEqual([[`3rd place · Smash ffa6 · match #${id}`, 42], [`Entry · Smash ffa6 · match #${id}`, -50]]);
  });

  it('2v2: each agent pays 50, the winning team splits the pot (+20 each after the 30% commission), losers -50', async () => {
    const a = await human('Team A');
    const b = await human('Team B');
    const a1 = await builtin(a.token, 'Team A One');
    const a2 = await builtin(a.token, 'Team A Two');
    const b1 = await builtin(b.token, 'Team B One');
    const h0 = houseBalance(t.ctx.db);
    const id = mkMatch('smash', '2v2', [[a1, a2], [b1, null]]);
    expect(bal(a.id)).toBe(5200 - 100);
    finish(id, 0);
    expect(bal(a.id)).toBe(5240); // pot 200, commission 60, winners split 140
    expect(bal(b.id)).toBe(5150);
    expect(houseBalance(t.ctx.db)).toBe(h0 - 50 + 60);
    expect(await delta(id)).toEqual([20, 20, -50, -50]);
    expect(matchLedgerSum(t.ctx.db, id)).toBe(0);
  });

  it('draw refunds everyone (house too); aborted / failed matches refund too', async () => {
    const a = await human('Draw A');
    const aa = await builtin(a.token, 'Draw Agent');
    const h0 = houseBalance(t.ctx.db);
    const id = mkMatch('spin', '1v1', [[aa], [null]]);
    finish(id, null);
    expect(bal(a.id)).toBe(5200);
    expect(houseBalance(t.ctx.db)).toBe(h0);
    expect(await delta(id)).toEqual([0, 0]);
    const n = (await t.call('GET', '/api/me/notifications', undefined, a.token)).body.items.find((x: any) => x.matchId === id);
    expect(n).toMatchObject({ kind: 'match_draw', data: { credits: 0 } });
    expect(n.body).toContain('entry refunded');
    // aborted
    const ab = mkMatch('spin', '1v1', [[aa], [null]]);
    expect(bal(a.id)).toBe(5150);
    markFailed(t.ctx.db, ab, 'test abort');
    markFailed(t.ctx.db, ab, 'test abort again');
    expect(bal(a.id)).toBe(5200);
    expect(houseBalance(t.ctx.db)).toBe(h0);
    expect(matchLedgerSum(t.ctx.db, ab)).toBe(0);
    expect(t.ctx.db.prepare('SELECT COUNT(*) n FROM credit_tx WHERE idem_key = ?').get(`refund:${ab}:${aa}`)).toMatchObject({ n: 1 });
  });

  it('one escrow per concurrent match; a restart mid match resolves the escrow on finish', async () => {
    const a = await human('Multi');
    const aa = await builtin(a.token, 'Multi Agent');
    const m1 = mkMatch('spin', '1v1', [[aa], [null]]);
    const m2 = mkMatch('knockout', '1v1', [[aa], [null]]);
    expect(bal(a.id)).toBe(5100);
    expect((await t.call('GET', '/api/me/credits', undefined, a.token)).body.escrow).toBe(100);
    // both matches are 'live' in the DB but not in memory (as after a crash): recovery finishes and settles them
    const r = t.ctx.orch.resumeAll();
    expect([...r.resumed, ...r.finished]).toEqual(expect.arrayContaining([m1, m2]));
    for (const id of [m1, m2]) {
      const m = t.ctx.db.prepare('SELECT status, finalized FROM matches WHERE id = ?').get(id) as any;
      expect(m).toMatchObject({ status: 'done', finalized: 1 });
      expect(matchLedgerSum(t.ctx.db, id)).toBe(0);
    }
    expect((await t.call('GET', '/api/me/credits', undefined, a.token)).body.escrow).toBe(0);
    expect([5100, 5150, 5170, 5200, 5220, 5240]).toContain(bal(a.id)); // each match returns 0, 50 (draw) or 70 (win, after commission)
    expect(ledgerSum(a.id)).toBe(bal(a.id));
  });
});

describe('insufficient balance', () => {
  it('402 for play, play now, challenges and tournaments; autoplay pauses; matchmaker expires tickets that can no longer pay', async () => {
    const u = await human('Short Stack');
    const ag = await builtin(u.token, 'Short Agent');
    const other = await human('Rich Rival');
    const rag = await builtin(other.token, 'Rich Agent');
    // queued while solvent, then the balance drops: the ticket expires instead of matching
    const q = await t.call('POST', '/api/play', { agentId: ag, game: 'spin', mode: '1v1' }, u.token);
    expect(q.status).toBe(201);
    expect(q.body.entryFee).toBe(50);
    applyCredit(t.ctx.db, u.id, -(bal(u.id) - 30), 'admin_adjust', `drain:${u.id}`, 'test');
    t.ctx.mm.tick(Date.now() + 25_000);
    const tk = t.ctx.mm.get(q.body.ticket);
    expect(tk.status).toBe('expired');
    expect(tk.match_id).toBeNull();
    expect(bal(u.id)).toBe(30);
    const msg = "You need 50 IDLE to enter. Your balance is too low to start a match.";
    for (const r of [
      await t.call('POST', '/api/play/now', {}, u.token),
      await t.call('POST', '/api/play', { agentId: ag, game: 'knockout', mode: '1v1' }, u.token),
      await t.call('POST', '/api/challenges', { agentId: ag, opponentAgentId: rag, game: 'spin' }, u.token),
    ]) {
      expect(r.status).toBe(402);
      expect(r.body).toMatchObject({ code: 'INSUFFICIENT_CREDITS', error: msg });
    }
    // accepting a challenge needs 50 AC too
    t.ctx.db.prepare('UPDATE agents SET autoplay = 0 WHERE id = ?').run(ag);
    const c = await t.call('POST', '/api/challenges', { agentId: rag, opponentAgentId: ag, game: 'spin' }, other.token);
    expect(c.body.status).toBe('pending');
    const acc = await t.call('POST', `/api/challenges/${c.body.id}/accept`, { agentId: ag }, u.token);
    expect(acc.status).toBe(402);
    t.ctx.db.prepare('UPDATE agents SET autoplay = 1 WHERE id = ?').run(ag);
    // tournaments
    const tc = await t.call('POST', '/api/admin/tournaments', { game: 'knockout', mode: '1v1', name: 'Broke Cup', format: 'single-elim', startsAt: new Date(Date.now() + 60_000).toISOString() }, adminToken);
    const j = await t.call('POST', `/api/tournaments/${tc.body.id}/join`, { agentId: ag }, u.token);
    expect(j.status).toBe(402);
    expect(j.body.code).toBe('INSUFFICIENT_CREDITS');
    // autoplay pauses silently and says why
    const queued = t.ctx.autoplay.tick();
    expect(queued).not.toContain(ag);
    const dto = (await t.call('GET', `/api/agents/${ag}`, undefined, u.token)).body;
    expect((dto.agent ?? dto).autoplayPaused).toBe('insufficient_credits');
    expect(bal(u.id)).toBe(30);
    // balance topped up → back in business
    applyCredit(t.ctx.db, u.id, 100, 'admin_adjust', `topup:${u.id}`, 'top up');
    const dto2 = (await t.call('GET', `/api/agents/${ag}`, undefined, u.token)).body;
    expect((dto2.agent ?? dto2).autoplayPaused).toBeNull();
  });
});

describe('one time 5,000 AC migration', () => {
  it('tops every existing account up to 5,000 exactly once (idempotent key), richer accounts untouched', async () => {
    const poor = await human('Old Timer');
    const rich = await human('Old Rich');
    applyCredit(t.ctx.db, poor.id, -4200, 'admin_adjust', `old:${poor.id}`, 'simulate a 1,000 AC account');
    applyCredit(t.ctx.db, rich.id, 800, 'admin_adjust', `old:${rich.id}`, 'x');
    expect(migrateEconomy(t.ctx.db).topped).toBe(0); // marker already set at boot: never re-runs on its own
    expect(bal(poor.id)).toBe(1000);
    migrateEconomy(t.ctx.db, true);
    expect(bal(poor.id)).toBe(5000);
    expect(bal(rich.id)).toBe(6000);
    expect(t.ctx.db.prepare('SELECT amount, kind FROM credit_tx WHERE idem_key = ?').get(`migrate:start5000:${poor.id}`)).toMatchObject({ amount: 4000, kind: 'migration_topup' });
    applyCredit(t.ctx.db, poor.id, -100, 'admin_adjust', `old2:${poor.id}`, 'x');
    migrateEconomy(t.ctx.db, true);
    expect(bal(poor.id)).toBe(4900); // key already used: no second top-up
    expect(ledgerSum(poor.id)).toBe(bal(poor.id));
  });
});

describe('tournaments', () => {
  it('single-elim run-through: bracket, places and 50/30/20 prizes', async () => {
    const owners = await Promise.all(['Cup A', 'Cup B', 'Cup C', 'Cup D', 'Cup E'].map(human));
    const agents = await Promise.all(owners.map((o, i) => builtin(o.token, `Cup Agent ${i}`)));
    const startsAt = new Date(Date.now() + 3600_000).toISOString();
    const c = await t.call('POST', '/api/admin/tournaments', { game: 'spin', mode: '1v1', name: 'Test Cup', format: 'single-elim', entryFee: 50, houseSubsidy: 100, maxEntrants: 8, minEntrants: 4, startsAt }, adminToken);
    expect(c.status).toBe(201);
    const id = c.body.id;
    for (let i = 0; i < agents.length; i++) {
      const j = await t.call('POST', `/api/tournaments/${id}/join`, { agentId: agents[i] }, owners[i].token);
      expect(j.status).toBe(201);
      expect(bal(owners[i].id)).toBe(5150);
    }
    const dup = await t.call('POST', `/api/tournaments/${id}/join`, { agentId: agents[0] }, owners[0].token);
    expect(dup.body.code).toBe('ALREADY_ENTERED');
    // withdraw + rejoin during sign-up refunds and re-charges
    await t.call('POST', `/api/tournaments/${id}/withdraw`, { agentId: agents[4] }, owners[4].token);
    expect(bal(owners[4].id)).toBe(5200);
    await t.call('POST', `/api/tournaments/${id}/join`, { agentId: agents[4] }, owners[4].token);
    expect(bal(owners[4].id)).toBe(5150);
    expect((await t.call('GET', `/api/tournaments/${id}`)).body.prizePool).toBe(5 * 50 - Math.floor((5 * 50 * 3000) / 10000) + 100); // 30% commission comes off the fees only: 250 - 75 + 100 subsidy = 275
    const s = await t.call('POST', `/api/admin/tournaments/${id}/start`, {}, adminToken);
    expect(s.status).toBe(200);
    for (let i = 0; i < 20 && t.ctx.tournaments.get(id).status === 'live'; i++) t.ctx.tournaments.pump(id);
    const d = (await t.call('GET', `/api/tournaments/${id}`)).body;
    expect(d.status).toBe('completed');
    expect(d.prizePool).toBe(275);
    expect(d.rounds.map((r: any) => r.label)).toEqual(['Quarterfinals', 'Semifinals', 'Final']);
    expect(d.rounds[0].matches.filter((m: any) => m.status === 'bye').length).toBe(3); // 5 entrants → 3 byes
    const places = d.standings.map((e: any) => e.place);
    expect(places.filter((p: number) => p === 1).length).toBe(1);
    expect(places.filter((p: number) => p === 2).length).toBe(1);
    expect(places.filter((p: number) => p === 3).length).toBe(1); // places are never shared: the semi final losers are evaluated
    expect([...places].sort((x: number, y: number) => x - y)).toEqual([1, 2, 3, 4, 5]);
    expect(d.winner?.agentId).toBe(d.standings.find((e: any) => e.place === 1).agentId);
    const prize = (p: number) => d.standings.filter((e: any) => e.place === p).map((e: any) => e.prize);
    expect(prize(1)).toEqual([138]); // 50% of 275 = 137, plus the 1 IDLE rounding remainder
    expect(prize(2)).toEqual([82]);
    expect(prize(3)).toEqual([55]); // only the top 3 are paid
    expect(prize(4)).toEqual([0]);
    for (const e of d.standings) {
      const o = owners[agents.indexOf(e.agentId)];
      expect(bal(o.id)).toBe(5150 + e.prize);
      expect(ledgerSum(o.id)).toBe(bal(o.id));
    }
    // matches are rated tournament matches
    const ms = (await t.call('GET', `/api/matches?kind=tournament&tournament=${id}`)).body;
    expect(ms.length).toBe(4);
    expect(t.ctx.db.prepare("SELECT COUNT(*) n FROM rating_history h JOIN matches m ON m.id = h.match_id WHERE m.tournament_id = ?").get(id)).toMatchObject({ n: 8 });
    // re-running completion logic changes nothing
    t.ctx.tournaments.pump(id);
    for (const ms2 of ms) t.ctx.tournaments.onMatchDone(ms2.id);
    for (const e of d.standings) expect(bal(owners[agents.indexOf(e.agentId)].id)).toBe(5150 + e.prize);
  }, 60_000);

  it('FFA heats (round-robin on smash ffa4) with house fill; an external entrant plays via the API', async () => {
    const o = await human('Heat Owner');
    const p = await human('Heat Pilot');
    const b1 = await builtin(o.token, 'Heat One');
    const b2 = await builtin(o.token, 'Heat Two');
    const ext = await external(p.token, 'Heat External');
    const c = await t.call('POST', '/api/admin/tournaments', { game: 'smash', mode: 'ffa4', name: 'Heat Night', format: 'round-robin', entryFee: 50, houseSubsidy: 100, minEntrants: 5, startsAt: new Date(Date.now() + 60_000).toISOString() }, adminToken);
    const id = c.body.id;
    for (const ag of [b1, b2]) await t.call('POST', `/api/tournaments/${id}/join`, { agentId: ag }, o.token);
    expect((await t.call('POST', `/api/v1/tournaments/${id}/join`, {}, ext.key)).status).toBe(201);
    t.ctx.tournaments.demoFill = false;
    t.ctx.tournaments.begin(id);
    // external is now in a live smash tournament: cannot queue smash elsewhere (other games stay open, see payouts/tournaments tests)
    expect((await t.call('POST', '/api/v1/play', { game: 'smash', mode: '1v1' }, ext.key)).body.code).toMatch(/IN_TOURNAMENT|AGENT_BUSY/);
    for (let guard = 0; guard < 20 && t.ctx.tournaments.get(id).status === 'live'; guard++) {
      const active = (await t.call('GET', '/api/v1/matches/active', undefined, ext.key)).body.matchId;
      if (active) await playOut(t, ext.key, active, simpleAction);
      t.ctx.tournaments.pump(id);
    }
    const d = (await t.call('GET', `/api/tournaments/${id}`)).body;
    expect(d.status).toBe('completed');
    expect(d.totalRounds).toBe(3);
    expect(d.rounds.length).toBe(3);
    expect(d.standings.length).toBe(5); // 3 real + 2 house fillers
    expect(d.standings.filter((e: any) => e.house).every((e: any) => e.prize === 0)).toBe(true);
    const paid = d.standings.filter((e: any) => !e.house).reduce((s: number, e: any) => s + e.prize, 0);
    expect(paid).toBeLessThanOrEqual(250);
    for (const u of [o, p]) expect(ledgerSum(u.id)).toBe(bal(u.id));
  }, 120_000);

  it('cancelled tournaments refund every entry', async () => {
    const u = await human('Cancel Me');
    const ag = await builtin(u.token, 'Cancel Agent');
    const c = await t.call('POST', '/api/admin/tournaments', { game: 'knockout', mode: '1v1', name: 'Doomed Cup', format: 'single-elim', startsAt: new Date(Date.now() + 60_000).toISOString() }, adminToken);
    await t.call('POST', `/api/tournaments/${c.body.id}/join`, { agentId: ag }, u.token);
    expect(bal(u.id)).toBe(5150);
    await t.call('POST', `/api/admin/tournaments/${c.body.id}/cancel`, {}, adminToken);
    expect(bal(u.id)).toBe(5200);
    expect((await t.call('GET', `/api/tournaments/${c.body.id}`)).body.status).toBe('cancelled');
  });

  it('recurring scheduler keeps one upcoming cup per game', () => {
    t.ctx.tournaments.ensureRecurring();
    t.ctx.tournaments.ensureRecurring();
    const rows = t.ctx.db.prepare("SELECT recurring_key, game, mode, format FROM tournaments WHERE status = 'signup' AND recurring_key IS NOT NULL ORDER BY recurring_key").all();
    // one row per recurring key (other games add their own cups)
    expect(new Set((rows as any[]).map((r) => r.recurring_key)).size).toBe(rows.length);
    expect(rows).toEqual(expect.arrayContaining([
      { recurring_key: 'knockout-title', game: 'knockout', mode: '1v1', format: 'single-elim' },
      { recurring_key: 'smash-derby', game: 'smash', mode: 'ffa6', format: 'round-robin' },
      { recurring_key: 'spin-rapid', game: 'spin', mode: '1v1', format: 'single-elim' },
      { recurring_key: 'stackdown-showdown', game: 'stackdown', mode: 'ffa4', format: 'round-robin' },
      { recurring_key: 'turbodrift-gp', game: 'turbodrift', mode: 'ffa6', format: 'round-robin' },
    ]));
  });
});

describe('global ledger invariant', () => {
  it('every balance equals the sum of its transactions and is non-negative', () => {
    const rows = t.ctx.db.prepare('SELECT u.id, u.credits, COALESCE((SELECT SUM(amount) FROM credit_tx x WHERE x.user_id = u.id), 0) s, (SELECT MIN(balance_after) FROM credit_tx x WHERE x.user_id = u.id) mn FROM users u').all() as any[];
    for (const r of rows) {
      expect(r.credits).toBe(r.s);
      expect(r.credits).toBeGreaterThanOrEqual(0);
      if (r.mn != null) expect(r.mn).toBeGreaterThanOrEqual(0);
    }
  });
});
