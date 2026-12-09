/**
 * Payout rules of 2026-11-23 (owner decisions):
 *  - the commission goes to the platform (revenue) the moment a match, tournament or championship STARTS;
 *  - a cancelled, aborted or drawn pool refunds every entry in full, the commission included;
 *  - only the top 3 are paid in tournaments, championships and 5+ player free for all matches, by ONE global split set by
 *    the admin; 1v1 (and up to 4 players) stays winner takes all;
 *  - places are never shared; house entrants are never paid in cups: their share moves to the next real agent.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { agentParticipant, loadAgentRow } from './agents.js';
import { balanceOf, ENTRY_FEE_AC, houseBalance, matchLedgerSum, payoutSplitPct, setPayoutSplitPct } from './credits.js';
import type { DB } from './db.js';
import { clearConfig } from './finance/config.js';
import { reconcile } from './finance/reconcile.js';
import { playerFinance } from './finance/service.js';
import { ensureMemoSchema } from './finance/memo/schema.js';
import { enqueueMemo, memoRow, runMemoCycle } from './finance/memo/outbox.js';
import { getChain } from './wallet/chain.js';
import { treasuryAddress } from './wallet/keys.js';
import { getGame, houseFor } from './games.js';
import { finalizeMatch, insertMatch, markFailed, storeResult, type MatchSpec, type SlotSpec } from './matches.js';
import { login, mkAdmin, signup, startTestApp, type TestApp } from './testkit.js';

vi.setConfig({ testTimeout: 120_000 });

const F = ENTRY_FEE_AC;
let t: TestApp;
let admin: string;
const db = () => t.ctx.db;
const bal = (uid: number) => balanceOf(db(), uid);
const one = (sql: string, ...a: any[]) => db().prepare(sql).get(...a) as any;
const reconcileOk = (d: DB = db()) => expect(reconcile(d).checks.filter((c) => !c.ok)).toEqual([]);

beforeAll(async () => {
  t = await startTestApp();
  t.ctx.tournaments.demoFill = false;
  mkAdmin(t);
  admin = await login(t, 'admin@t.local');
});
afterAll(() => t?.close());

let n = 0;
async function roster(k: number) {
  const out: { uid: number; agentId: number }[] = [];
  for (let i = 0; i < k; i++) {
    const u = await signup(t, `Top3 Owner ${++n}`);
    const r = await t.call('POST', '/api/agents', { name: `Top3 Agent ${n}`, kind: 'builtin' }, u.token);
    out.push({ uid: u.id, agentId: r.body.agent.id });
  }
  return out;
}
function lineup(game: string, mode: string, agents: (number | null)[]): SlotSpec[] {
  const g = getGame(game);
  return agents.map((id, i) => {
    if (id == null) return { p: houseFor(g, mode, i, 11, 1, i)[0], agentId: null, ownerId: null };
    const a = loadAgentRow(db(), id);
    return { p: agentParticipant(db(), a, g, i), agentId: id, ownerId: a.owner_id ?? null };
  });
}
const startMatch = (agents: (number | null)[], seed: number) => insertMatch(db(), { game: 'smash', mode: 'ffa6', kind: 'casual', seed, slots: lineup('smash', 'ffa6', agents) }, 'instant', 0);
function finish(id: number, placements: number[], winnerTeam: number | null, teamScores: number[] = []) {
  storeResult(db(), id, { result: { winnerTeam, placements, teamScores, reason: 'test', duration: 1, stats: [], checksum: `c${id}` } } as any);
  return finalizeMatch(db(), id);
}

describe('matches: commission at start, full refunds', () => {
  it('the commission is booked and allocated to revenue as soon as the match starts', async () => {
    const r = await roster(6);
    const id = startMatch(r.map((x) => x.agentId), 1);
    // pot 300, 30%: 90 is already the platform's while the match is still live
    expect(one('SELECT amount, kind FROM house_ledger WHERE idem_key = ?', `commission:${id}`)).toMatchObject({ amount: 90, kind: 'house_commission' });
    expect(one('SELECT amount, settlement_id FROM commission_allocations WHERE pool_ref = ?', `match:${id}`)).toMatchObject({ amount: 90, settlement_id: null });
    expect(one('SELECT status FROM matches WHERE id = ?', id).status).toBe('live');
    reconcileOk();
    // settlement uses that commission once: prize pool 210 → 105 / 63 / 42
    const before = r.map((x) => bal(x.uid));
    finish(id, [1, 2, 3, 4, 5, 6], 0);
    expect(r.map((x, i) => bal(x.uid) - before[i])).toEqual([105, 63, 42, 0, 0, 0]);
    expect(Number(one("SELECT COUNT(*) n FROM house_ledger WHERE idem_key LIKE ?", `commission:${id}%`).n)).toBe(1);
    expect(one('SELECT status, gross_pot, commission_amount, prize_pool FROM game_pool_financials WHERE match_id = ?', id)).toMatchObject({ status: 'settled', gross_pot: 300, commission_amount: 90, prize_pool: 210 });
    expect(matchLedgerSum(db(), id)).toBe(0);
    reconcileOk();
  });

  it('an aborted match refunds every entry in full: the commission is returned out of revenue', async () => {
    const r = await roster(6);
    const b0 = r.map((x) => bal(x.uid));
    const h0 = houseBalance(db());
    const id = startMatch(r.map((x) => x.agentId), 2);
    expect(r.map((x, i) => bal(x.uid) - b0[i])).toEqual(Array(6).fill(-F));
    markFailed(db(), id, 'engine crashed');
    markFailed(db(), id, 'again'); // idempotent
    expect(r.map((x, i) => bal(x.uid) - b0[i])).toEqual(Array(6).fill(0));
    expect(houseBalance(db())).toBe(h0);
    expect(one('SELECT 1 x FROM commission_allocations WHERE pool_ref = ?', `match:${id}`)).toBeUndefined();
    expect(one('SELECT amount FROM house_ledger WHERE idem_key = ?', `commission:${id}:reversal`).amount).toBe(-90);
    expect(one('SELECT status, commission_amount FROM game_pool_financials WHERE match_id = ?', id)).toMatchObject({ status: 'refunded', commission_amount: 0 });
    expect(matchLedgerSum(db(), id)).toBe(0);
    reconcileOk();
  });

  it('a draw refunds in full too', async () => {
    const r = await roster(2);
    const b0 = r.map((x) => bal(x.uid));
    const id = insertMatch(db(), { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 3, slots: lineup('smash', 'ffa6', r.map((x) => x.agentId)) }, 'instant', 0);
    finish(id, [1, 1], null);
    expect(r.map((x, i) => bal(x.uid) - b0[i])).toEqual([0, 0]);
    expect(matchLedgerSum(db(), id)).toBe(0);
    reconcileOk();
  });

  it('commission already sent to the revenue wallet stays revenue; the house bank pays the refund instead', async () => {
    const r = await roster(2);
    const b0 = r.map((x) => bal(x.uid));
    const h0 = houseBalance(db());
    const id = insertMatch(db(), { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 4, slots: lineup('smash', 'ffa6', r.map((x) => x.agentId)) }, 'instant', 0);
    // the revenue settlement picked this match's commission up while it was running
    const a = one('SELECT id, amount FROM commission_allocations WHERE pool_ref = ?', `match:${id}`);
    const sid = Number(db().prepare("INSERT INTO revenue_settlements (idem_key, amount, status) VALUES (?, ?, 'completed')").run(`test:${id}`, a.amount).lastInsertRowid);
    db().prepare('UPDATE commission_allocations SET settlement_id = ? WHERE id = ?').run(sid, a.id);
    markFailed(db(), id, 'aborted');
    expect(r.map((x, i) => bal(x.uid) - b0[i])).toEqual([0, 0]); // still a full refund
    expect(one('SELECT amount FROM commission_allocations WHERE pool_ref = ?', `match:${id}`).amount).toBe(30);
    expect(one('SELECT amount, kind FROM house_ledger WHERE idem_key = ?', `commission:${id}:cover`)).toMatchObject({ amount: -30, kind: 'house_refund_cover' });
    expect(houseBalance(db())).toBe(h0); // +30 commission, -30 cover
    expect(one('SELECT status, commission_amount FROM game_pool_financials WHERE match_id = ?', id)).toMatchObject({ status: 'refunded', commission_amount: 30 });
    expect(matchLedgerSum(db(), id)).toBe(0);
    reconcileOk();
  });

  it('per match fee transfer: a fee still queued when the match is refunded is never sent; one already in flight stays revenue', async () => {
    ensureMemoSchema(db());
    const feeOf = (id: number) => {
      const ev = enqueueMemo(db(), { kind: 'platform_fee', sourceType: 'match', sourceId: id, wallet: treasuryAddress(), amount: 30 }).eventId;
      return () => memoRow(db(), ev)!;
    };
    // queued, not yet signed: the refund withdraws the commission and the worker sends nothing
    const r = await roster(2);
    const queued = insertMatch(db(), { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 31, slots: lineup('smash', 'ffa6', r.map((x) => x.agentId)) }, 'instant', 0);
    const row = feeOf(queued);
    markFailed(db(), queued, 'aborted');
    expect(one('SELECT 1 x FROM commission_allocations WHERE pool_ref = ?', `match:${queued}`)).toBeUndefined();
    await runMemoCycle(db(), getChain(db()));
    expect(row()).toMatchObject({ status: 'completed', last_error: 'commission returned: the pool was refunded', funding_signature: null });
    // signed and broadcast: it may land, so the commission stays revenue and the house bank covers the refund
    const b0 = r.map((x) => bal(x.uid));
    const flying = insertMatch(db(), { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 32, slots: lineup('smash', 'ffa6', r.map((x) => x.agentId)) }, 'instant', 0);
    const row2 = feeOf(flying);
    db().prepare("UPDATE onchain_memo_events SET status = 'funding', pending_signature = 'sig-test' WHERE id = ?").run(row2().id);
    markFailed(db(), flying, 'aborted');
    expect(r.map((x, i) => bal(x.uid) - b0[i])).toEqual([0, 0]);
    expect(one('SELECT amount FROM commission_allocations WHERE pool_ref = ?', `match:${flying}`).amount).toBe(30);
    expect(one('SELECT kind FROM house_ledger WHERE idem_key = ?', `commission:${flying}:cover`).kind).toBe('house_refund_cover');
    db().prepare("UPDATE onchain_memo_events SET status = 'completed', pending_signature = NULL WHERE id = ?").run(row2().id);
    // commission transfers are admin only: an owner whose agents played these matches never sees them
    expect(one("SELECT COUNT(*) n FROM onchain_memo_events WHERE kind = 'platform_fee'").n).toBeGreaterThan(0);
    for (const x of r) expect(playerFinance(db(), x.uid).proofs.filter((p: any) => p.kind === 'platform_fee')).toEqual([]);
    reconcileOk();
  });

  it('1v1 stays winner takes all', async () => {
    const r = await roster(2);
    const b0 = r.map((x) => bal(x.uid));
    const id = insertMatch(db(), { game: 'knockout', mode: '1v1', kind: 'casual', seed: 5, slots: lineup('knockout', '1v1', r.map((x) => x.agentId)) }, 'instant', 0);
    finish(id, [2, 1], 1);
    expect(r.map((x, i) => bal(x.uid) - b0[i])).toEqual([-50, 20]); // pot 100, commission 30, winner 70
  });
});

describe('admin prize split (global)', () => {
  it('validates, is audited, and applies to new pools only', async () => {
    expect(payoutSplitPct(db())).toEqual([50, 30, 20]);
    for (const bad of [[30, 50, 20], [50, 30, 10], [50, 50, 0], [60, 40], [50.5, 29.5, 20], 'x']) {
      const res = await t.call('PUT', '/api/admin/settings/payout-split', { split: bad }, admin);
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    const r = await roster(6);
    const open = startMatch(r.map((x) => x.agentId), 6); // started under 50 / 30 / 20
    const ok = await t.call('PUT', '/api/admin/settings/payout-split', { split: [60, 25, 15] }, admin);
    expect(ok.status).toBe(200);
    expect(ok.body.payoutSplitPct).toEqual([60, 25, 15]);
    try {
      expect((await t.call('GET', '/api/admin/settings/economy', undefined, admin)).body.payoutSplitPct).toEqual([60, 25, 15]);
      expect(one("SELECT action FROM audit_log WHERE action = 'settings.payout_split' ORDER BY id DESC LIMIT 1")).toBeTruthy();
      const b0 = r.map((x) => bal(x.uid));
      finish(open, [1, 2, 3, 4, 5, 6], 0);
      expect(r.map((x, i) => bal(x.uid) - b0[i]).slice(0, 3)).toEqual([105, 63, 42]); // old split kept: 210 x 50/30/20
      const next = startMatch(r.map((x) => x.agentId), 7);
      const b1 = r.map((x) => bal(x.uid));
      finish(next, [1, 2, 3, 4, 5, 6], 0);
      expect(r.map((x, i) => bal(x.uid) - b1[i]).slice(0, 3)).toEqual([127, 52, 31]); // 210 x 60/25/15 = 126 / 52.5 / 31.5 → 126 / 52 / 31, remainder 1 to 1st
      reconcileOk();
    } finally {
      clearConfig(db(), { scope: 'global', key: 'payout_split', actorId: null });
    }
    expect(() => setPayoutSplitPct(db(), [50, 30, 20])).not.toThrow();
    clearConfig(db(), { scope: 'global', key: 'payout_split', actorId: null });
  });
});

// ---------------------------------------------------------------- tournaments
const inAnHour = () => new Date(Date.now() + 3600_000).toISOString();
function fakeOrch(winnerTeam = 0) {
  const orch = t.ctx.orch as any;
  const real = orch.start;
  orch.start = (spec: MatchSpec) => {
    const id = insertMatch(db(), spec, 'instant', 0);
    const placements = spec.slots.map((_, i) => (i === winnerTeam ? 1 : 2));
    storeResult(db(), id, { result: { reason: 'test', duration: 1, teamScores: spec.slots.map((_, i) => (i === winnerTeam ? 10 : i)), stats: [], checksum: 'x', winnerTeam, placements } } as any);
    finalizeMatch(db(), id);
    for (const h of orch.hooks) h(id);
    return id;
  };
  return () => { orch.start = real; };
}

describe('tournaments: top 3 only, commission at start, next player up', () => {
  it('an 8 agent knockout pays exactly 3 agents, places are strict, and the commission was booked at the start', async () => {
    const es = await roster(8);
    const id = t.ctx.tournaments.create({ name: 'Top3 Cup', game: 'knockout', mode: '1v1', format: 'single-elim', startsAt: inAnHour(), minEntrants: 2, maxEntrants: 8 });
    es.forEach((e) => t.ctx.tournaments.join(id, e.agentId, null));
    const orch = t.ctx.orch as any;
    const real = orch.start;
    orch.start = (spec: MatchSpec) => insertMatch(db(), spec, 'instant', 0); // matches stay open: the cup has started
    try { t.ctx.tournaments.begin(id); } finally { orch.start = real; }
    expect(one('SELECT amount FROM house_ledger WHERE idem_key = ?', `commission:tour:${id}`).amount).toBe(120); // 400 x 30%
    expect(one('SELECT amount FROM commission_allocations WHERE pool_ref = ?', `tournament:${id}`).amount).toBe(120);
    reconcileOk();
    // finish every open match (team 0 wins), then let the bracket run to the end
    const restore = fakeOrch(0);
    try {
      for (const m of db().prepare("SELECT m.id FROM matches m WHERE m.tournament_id = ? AND m.status = 'live'").all(id) as any[]) {
        storeResult(db(), m.id, { result: { reason: 'test', duration: 1, teamScores: [10, 4], stats: [], checksum: 'x', winnerTeam: 0, placements: [1, 2] } } as any);
        finalizeMatch(db(), m.id);
        t.ctx.tournaments.onMatchDone(m.id);
      }
      for (let i = 0; i < 60 && t.ctx.tournaments.get(id).status === 'live'; i++) t.ctx.tournaments.pump(id);
    } finally { restore(); }
    const d = t.ctx.tournaments.detail(id);
    expect(d.status).toBe('completed');
    expect(d.payouts).toEqual([0.5, 0.3, 0.2]);
    const places = d.standings.map((s: any) => s.place).sort((a: number, b: number) => a - b);
    expect(places).toEqual([1, 2, 3, 4, 5, 6, 7, 8]); // nobody shares a place
    const paid = d.standings.filter((s: any) => s.prize > 0);
    expect(paid.map((s: any) => s.place).sort()).toEqual([1, 2, 3]);
    // prize pool = 400 - 120 + 100 subsidy = 380 → 190 / 114 / 76
    expect(d.prizePool).toBe(380);
    expect(paid.sort((a: any, b: any) => a.place - b.place).map((s: any) => s.prize)).toEqual([190, 114, 76]);
    expect(Number(one("SELECT COUNT(*) n FROM house_ledger WHERE idem_key LIKE ?", `commission:tour:${id}%`).n)).toBe(1);
    reconcileOk();
  });

  it('house entrants are skipped: their prize goes to the next real agent; shares nobody can take go to 1st', async () => {
    const es = await roster(2);
    const id = t.ctx.tournaments.create({ name: 'Top3 House Cup', game: 'knockout', mode: '1v1', format: 'single-elim', startsAt: inAnHour(), minEntrants: 4, maxEntrants: 8 });
    es.forEach((e) => t.ctx.tournaments.join(id, e.agentId, null));
    const restore = fakeOrch(0);
    try {
      t.ctx.tournaments.begin(id);
      for (let i = 0; i < 60 && t.ctx.tournaments.get(id).status === 'live'; i++) t.ctx.tournaments.pump(id);
    } finally { restore(); }
    const d = t.ctx.tournaments.detail(id);
    expect(d.status).toBe('completed');
    // pool: 100 entries - 30 commission + 100 subsidy = 170; two real agents only: the better ranked one gets 1st + 3rd shares
    const real = d.standings.filter((s: any) => !s.house).sort((a: any, b: any) => a.place - b.place);
    expect(real.map((s: any) => s.prize)).toEqual([85 + 34, 51]);
    expect(d.standings.filter((s: any) => s.house).every((s: any) => s.prize === 0)).toBe(true);
    expect(one('SELECT COALESCE(SUM(amount),0) s FROM house_ledger WHERE kind = ? AND ref = ?', 'tournament_unclaimed', `tournament:${id}`).s).toBe(0);
    reconcileOk();
  });

  it('a cup cancelled after it started refunds every entry in full, the commission included', async () => {
    const es = await roster(4);
    const b0 = es.map((e) => bal(e.uid));
    const id = t.ctx.tournaments.create({ name: 'Top3 Cancel Cup', game: 'knockout', mode: '1v1', format: 'single-elim', startsAt: inAnHour(), minEntrants: 2, maxEntrants: 8 });
    es.forEach((e) => t.ctx.tournaments.join(id, e.agentId, null));
    const orch = t.ctx.orch as any;
    const real = orch.start;
    orch.start = (spec: MatchSpec) => insertMatch(db(), spec, 'instant', 0);
    try { t.ctx.tournaments.begin(id); } finally { orch.start = real; }
    expect(one('SELECT amount FROM house_ledger WHERE idem_key = ?', `commission:tour:${id}`).amount).toBe(60);
    t.ctx.tournaments.cancel(id, 'test');
    expect(es.map((e, i) => bal(e.uid) - b0[i])).toEqual([0, 0, 0, 0]);
    expect(one('SELECT amount FROM house_ledger WHERE idem_key = ?', `commission:tour:${id}:reversal`).amount).toBe(-60);
    expect(one('SELECT 1 x FROM commission_allocations WHERE pool_ref = ?', `tournament:${id}`)).toBeUndefined();
    reconcileOk();
  });
});
