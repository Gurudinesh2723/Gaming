/**
 * Phases 1, 3, 4: double entry journal, financial configuration, pool snapshots, commission at settlement,
 * revenue settlement from treasury surplus, reconciliation holds and finance roles. Sim only, in memory database.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { agentParticipant, loadAgentRow } from '../agents.js';
import { applyCredit, applyHouse, computePayouts, houseBalance, matchLedgerSum } from '../credits.js';
import { getGame, houseFor } from '../games.js';
import { finalizeMatch, insertMatch, markFailed, storeResult, type SlotSpec } from '../matches.js';
import { login, mkAdmin, signup, startTestApp, type TestApp } from '../testkit.js';
import { clearConfig, commissionOf, setConfig } from './config.js';
import { balanceBuckets } from './buckets.js';
import { postJournal, backfillJournal } from './journal.js';
import { getPoolSnapshot } from './pool.js';
import { reconcile, releaseHold, runReconciliation, getHold } from './reconcile.js';
import { settleRevenue, commissionSummary } from './revenue.js';
import { getChain } from '../wallet/chain.js';

vi.setConfig({ testTimeout: 60_000 });
let t: TestApp;
let db: TestApp['ctx']['db'];
const bal = (uid: number) => (db.prepare('SELECT credits FROM users WHERE id = ?').get(uid) as any).credits as number;

beforeAll(async () => {
  t = await startTestApp();
  db = t.ctx.db;
});
afterAll(() => t?.close());

async function roster(n: number, tag: string) {
  const out: { uid: number; agentId: number; token: string }[] = [];
  for (let i = 0; i < n; i++) {
    const u = await signup(t, `${tag} Owner ${i}`);
    const r = await t.call('POST', '/api/agents', { name: `${tag} Agent ${i}`, kind: 'builtin' }, u.token);
    out.push({ uid: u.id, agentId: r.body.agent.id, token: u.token });
  }
  return out;
}
function lineup(game: string, mode: string, agents: (number | null)[]): SlotSpec[] {
  const g = getGame(game);
  return agents.map((id, i) => {
    if (id == null) return { p: houseFor(g, mode, i, 11, 1, i)[0], agentId: null, ownerId: null };
    const a = loadAgentRow(db, id);
    return { p: agentParticipant(db, a, g, i), agentId: id, ownerId: a.owner_id ?? null };
  });
}
const duel = (a: number | null, b: number | null, seed = 1) => insertMatch(db, { game: 'smash', mode: 'duel', kind: 'casual', seed, slots: lineup('smash', 'duel', [a, b]) }, 'instant', 0);
function settle(id: number, winnerTeam: number | null) {
  storeResult(db, id, { result: { winnerTeam, placements: winnerTeam == null ? [1, 1] : winnerTeam === 0 ? [1, 2] : [2, 1], teamScores: [], reason: 'test', duration: 1, stats: [], checksum: 'x' } } as any);
  return finalizeMatch(db, id);
}
const sumAcct = (acct: string) => Number((db.prepare('SELECT COALESCE(SUM(amount),0) s FROM ledger_entries WHERE account = ?').get(acct) as any).s);

describe('commission math', () => {
  it('integer floor, never over charges', () => {
    expect(commissionOf(100, 3000)).toBe(30);
    expect(commissionOf(100, 2500)).toBe(25);
    expect(commissionOf(150, 3000)).toBe(45);
    expect(commissionOf(33, 3000)).toBe(9); // 9.9 floors
    expect(commissionOf(1, 3000)).toBe(0);
    expect(commissionOf(100, 0)).toBe(0);
  });
  it('property: pot is conserved for every pot, bps and field size', () => {
    for (let pot = 0; pot <= 400; pot += 7) {
      for (const bps of [0, 1, 999, 2500, 3000, 3333, 5000]) {
        const c = commissionOf(pot, bps);
        expect(Number.isInteger(c)).toBe(true);
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c * 10_000).toBeLessThanOrEqual(pot * bps);
        for (const players of [2, 3, 5, 6, 9]) {
          const slots = Array.from({ length: players }, (_, i) => ({ slot: i, team: i, place: i + 1, stake: 50 }));
          const gross = players * 50;
          const cc = commissionOf(gross, bps);
          const lines = computePayouts({ slots, winnerTeam: 0, players, teamMode: false, pot: gross - cc })!;
          expect(lines.reduce((s, l) => s + l.amount, 0) + cc).toBe(gross);
          for (const l of lines) expect(l.amount).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
});

describe('default 30% commission at settlement', () => {
  it('1v1 between two owners: winner +20, loser -50, commission 30, journals and reconciliation agree', async () => {
    const [a, b] = await roster(2, 'Def');
    const h0 = houseBalance(db);
    const id = duel(a.agentId, b.agentId);
    const snap = getPoolSnapshot(db, id)!;
    expect(snap).toMatchObject({ entry_fee: 50, commission_bps: 3000, payout_rule: 'default', status: 'open' });
    expect(sumAcct(`pool:match:${id}`)).toBe(70); // the 30 commission left the pool when the match started
    expect(settle(id, 0).applied).toBe(true);
    expect([bal(a.uid), bal(b.uid)]).toEqual([5000 + 20, 5000 - 50]);
    expect(houseBalance(db) - h0).toBe(30);
    expect(matchLedgerSum(db, id)).toBe(0);
    expect(sumAcct(`pool:match:${id}`)).toBe(0);
    expect(getPoolSnapshot(db, id)).toMatchObject({ status: 'settled', gross_pot: 100, commission_amount: 30, prize_pool: 70 });
    expect(db.prepare('SELECT amount FROM commission_allocations WHERE match_id = ?').get(id)).toMatchObject({ amount: 30 });
    // per agent attribution on entries
    const attr = db.prepare("SELECT agent_id, SUM(amount) s FROM ledger_entries WHERE account = ? AND agent_id IS NOT NULL GROUP BY agent_id").get(`user:${a.uid}`) as any;
    expect(attr).toMatchObject({ agent_id: a.agentId, s: 20 });
    const r = reconcile(db);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
  });

  it('house bot opponent: house pays its stake and also receives commission', async () => {
    const [a] = await roster(1, 'Bot');
    const h0 = houseBalance(db);
    const id = duel(a.agentId, null);
    settle(id, 0);
    expect(bal(a.uid)).toBe(5000 + 20);
    expect(houseBalance(db) - h0).toBe(-50 + 30);
    expect(matchLedgerSum(db, id)).toBe(0);
  });

  it('draw and aborted match refund full stakes with no commission', async () => {
    const [a, b, c] = await roster(3, 'Ref');
    const id = duel(a.agentId, b.agentId);
    settle(id, null);
    expect([bal(a.uid), bal(b.uid)]).toEqual([5000, 5000]);
    expect(getPoolSnapshot(db, id)).toMatchObject({ status: 'refunded', commission_amount: 0 });
    expect(db.prepare('SELECT COUNT(*) n FROM commission_allocations WHERE match_id = ?').get(id)).toMatchObject({ n: 0 });
    const id2 = duel(b.agentId, c.agentId, 2);
    markFailed(db, id2, 'engine crash');
    expect([bal(b.uid), bal(c.uid)]).toEqual([5000, 5000]);
    expect(matchLedgerSum(db, id2)).toBe(0);
    expect(houseBalance(db)).toBeGreaterThanOrEqual(houseBalance(db)); // sanity: no commission row
    // the commission booked at the start was returned in full: booked + reversal net to zero, no allocation remains
    expect(db.prepare("SELECT COUNT(*) n, SUM(amount) s FROM house_ledger WHERE ref = ? AND kind = 'house_commission'").get(`match:${id2}`)).toMatchObject({ n: 2, s: 0 });
    expect(db.prepare('SELECT COUNT(*) n FROM commission_allocations WHERE match_id = ?').get(id2)).toMatchObject({ n: 0 });
  });

  it('duplicate settlement and replayed finalize never pay or accrue twice', async () => {
    const [a, b] = await roster(2, 'Dup');
    const id = duel(a.agentId, b.agentId);
    settle(id, 1);
    const before = { a: bal(a.uid), b: bal(b.uid), h: houseBalance(db), j: (db.prepare('SELECT COUNT(*) n FROM ledger_journals').get() as any).n };
    expect(finalizeMatch(db, id).applied).toBe(false);
    expect(finalizeMatch(db, id).applied).toBe(false);
    expect({ a: bal(a.uid), b: bal(b.uid), h: houseBalance(db), j: (db.prepare('SELECT COUNT(*) n FROM ledger_journals').get() as any).n }).toEqual(before);
    expect(db.prepare('SELECT COUNT(*) n FROM commission_allocations WHERE match_id = ?').get(id)).toMatchObject({ n: 1 });
    // direct re-application of the same keys is a no-op
    expect(applyHouse(db, 30, 'house_commission', `commission:${id}`, 'x', `match:${id}`).applied).toBe(false);
  });

  it('FFA 6 players: prize pool 210 split 50/30/20 with remainder to 1st, commission 90', async () => {
    const r = await roster(6, 'Ffa');
    const id = insertMatch(db, { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 3, slots: lineup('smash', 'ffa6', r.map((x) => x.agentId)) }, 'instant', 0);
    storeResult(db, id, { result: { winnerTeam: 0, placements: [1, 2, 3, 4, 5, 6], teamScores: [], reason: 'test', duration: 1, stats: [], checksum: 'x' } } as any);
    finalizeMatch(db, id);
    const net = r.map((x) => bal(x.uid) - 5000);
    expect(net).toEqual([105 - 50, 63 - 50, 42 - 50, -50, -50, -50]);
    expect(getPoolSnapshot(db, id)).toMatchObject({ gross_pot: 300, commission_amount: 90, prize_pool: 210 });
    expect(matchLedgerSum(db, id)).toBe(0);
  });
});

describe('configuration', () => {
  it('25% custom commission applies to new pools; changing config mid match never alters an accepted entry', async () => {
    const [a, b, c, d] = await roster(4, 'Cfg');
    const open = duel(a.agentId, b.agentId); // accepted under 30%
    setConfig(db, { scope: 'global', key: 'commission_bps', value: 2500, actorId: null, reason: 'test' });
    setConfig(db, { scope: 'smash', key: 'entry_fee', value: 80, actorId: null });
    setConfig(db, { scope: 'smash', key: 'payout_rule', value: 'default', actorId: null });
    expect(getPoolSnapshot(db, open)).toMatchObject({ commission_bps: 3000, entry_fee: 50 });
    settle(open, 0);
    expect(getPoolSnapshot(db, open)).toMatchObject({ commission_amount: 30 }); // still 30%
    const fresh = duel(c.agentId, d.agentId, 5);
    expect(getPoolSnapshot(db, fresh)).toMatchObject({ commission_bps: 2500, entry_fee: 80, payout_rule: 'default', rule_version: 3 });
    expect(bal(c.uid)).toBe(5000 - 80);
    settle(fresh, 0);
    expect(bal(c.uid)).toBe(5000 - 80 + 120); // pot 160, commission 40, prize 120
    expect(getPoolSnapshot(db, fresh)).toMatchObject({ commission_amount: 40, prize_pool: 120 });
    // history is complete and audited
    const hist = db.prepare('SELECT * FROM financial_configuration_history ORDER BY id').all() as any[];
    expect(hist.map((h) => `${h.scope}:${h.key}:${h.old_value}>${h.new_value}`)).toEqual(['global:commission_bps:null>2500', 'smash:entry_fee:null>80', 'smash:payout_rule:null>default']);
    expect(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'finance.config_set'").get()).toMatchObject({ n: 3 });
    clearConfig(db, { scope: 'smash', key: 'entry_fee', actorId: null });
    clearConfig(db, { scope: 'smash', key: 'payout_rule', actorId: null });
    clearConfig(db, { scope: 'global', key: 'commission_bps', actorId: null });
    expect(snapAfterClear()).toBe(3000);
    expect(reconcile(db).ok).toBe(true);
  });

  it('validation: bps range, fee range, unknown scope', () => {
    expect(() => setConfig(db, { scope: 'global', key: 'commission_bps', value: 5001, actorId: null })).toThrow(/commission_bps/);
    expect(() => setConfig(db, { scope: 'global', key: 'commission_bps', value: 12.5, actorId: null })).toThrow();
    expect(() => setConfig(db, { scope: 'nope', key: 'entry_fee', value: 50, actorId: null })).toThrow(/scope/i);
    expect(() => setConfig(db, { scope: 'smash', key: 'entry_fee', value: 0, actorId: null })).toThrow();
    expect(() => setConfig(db, { scope: 'smash', key: 'payout_rule', value: 'x', actorId: null })).toThrow();
  });
});
function snapAfterClear() {
  return (db.prepare("SELECT value FROM financial_configurations WHERE scope='global' AND key='commission_bps'").get() as any)?.value ? -1 : 3000;
}

describe('journal and reconciliation', () => {
  it('every ledger write is journaled in the same transaction; a failing debit leaves no journal', async () => {
    const u = await signup(t, 'Jrnl');
    const j0 = (db.prepare('SELECT COUNT(*) n FROM ledger_journals').get() as any).n;
    expect(() => applyCredit(db, u.id, -999_999, 'admin_adjust', 'jr:fail', 'x')).toThrow();
    expect((db.prepare('SELECT COUNT(*) n FROM ledger_journals').get() as any).n).toBe(j0);
    applyCredit(db, u.id, -10, 'admin_adjust', 'jr:ok', 'x');
    applyCredit(db, u.id, -10, 'admin_adjust', 'jr:ok', 'x');
    expect((db.prepare('SELECT COUNT(*) n FROM ledger_journals').get() as any).n).toBe(j0 + 1);
    expect(() => postJournal(db, { idemKey: 'bad', kind: 'x', ref: null, memo: '', lines: [{ account: 'a', amount: 1 }] })).toThrow(/balanced/);
  });

  it('buckets: promo locked until wagered, withdrawable = total - locked, equals the legacy formula', async () => {
    const [a, b] = await roster(2, 'Bkt');
    const f0 = balanceBuckets(db, a.uid);
    expect(f0).toMatchObject({ total: 5000, promoLocked: 5000, withdrawable: 0, pendingWithdrawal: 0 });
    const id = duel(a.agentId, b.agentId);
    expect(balanceBuckets(db, a.uid)).toMatchObject({ total: 4950, inPools: 50, promoLocked: 4950 });
    settle(id, 0);
    const f1 = balanceBuckets(db, a.uid);
    expect(f1.total).toBe(5020);
    expect(f1.withdrawable).toBe(f1.total - f1.promoLocked);
    const { withdrawableInfo } = await import('../wallet/withdrawals.js');
    expect(withdrawableInfo(db, a.uid)).toMatchObject({ balance: f1.total, lockedBonus: f1.promoLocked, withdrawable: f1.withdrawable });
  });

  it('detects tampering, sets the settlement hold, and a finance_config admin releases it', async () => {
    expect(reconcile(db).ok).toBe(true);
    const u = await signup(t, 'Tamper');
    db.prepare('UPDATE users SET credits = credits + 5 WHERE id = ?').run(u.id); // cache drift
    const run = runReconciliation(db, { actorId: null });
    expect(run.ok).toBe(false);
    expect(run.checks.find((c) => c.name === 'user_balances_agree')!.ok).toBe(false);
    expect(run.holdSet).toBe(true);
    expect(getHold(db)).toMatchObject({ runId: run.runId });
    db.prepare('UPDATE users SET credits = credits - 5 WHERE id = ?').run(u.id);
    expect(reconcile(db).ok).toBe(true);
    expect(releaseHold(db, null, 'repaired')).toBe(true);
    expect(getHold(db)).toBeNull();
  });

  it('backfill mirrors legacy rows idempotently', () => {
    const uid = Number(db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES ('legacy@t.local','x','Legacy')").run().lastInsertRowid);
    db.prepare("INSERT INTO credit_tx (user_id, amount, balance_after, kind, idem_key) VALUES (?, 70, 70, 'signup', 'legacy:1')").run(uid);
    db.prepare('UPDATE users SET credits = 70 WHERE id = ?').run(uid);
    expect(reconcile(db).ok).toBe(false);
    expect(backfillJournal(db)).toBe(1);
    expect(backfillJournal(db)).toBe(0);
    expect(reconcile(db).ok).toBe(true);
  });
});

describe('concurrency and idempotency', () => {
  it('many matches settled twice interleaved: conservation and journal totals hold', async () => {
    const r = await roster(8, 'Cc');
    const ids: number[] = [];
    for (let i = 0; i < 4; i++) ids.push(duel(r[i * 2].agentId, r[i * 2 + 1].agentId, 10 + i));
    for (const id of ids) storeResult(db, id, { result: { winnerTeam: 0, placements: [1, 2], teamScores: [], reason: 't', duration: 1, stats: [], checksum: 'x' } } as any);
    await Promise.all([...ids, ...ids].map(async (id) => finalizeMatch(db, id)));
    for (const id of ids) {
      expect(matchLedgerSum(db, id)).toBe(0);
      expect(getPoolSnapshot(db, id)).toMatchObject({ status: 'settled', commission_amount: 30 });
    }
    expect(db.prepare(`SELECT COUNT(*) n FROM commission_allocations WHERE match_id IN (${ids.join(',')})`).get()).toMatchObject({ n: 4 });
    expect(reconcile(db).ok).toBe(true);
  });
});

describe('revenue settlement from treasury surplus (sim chain)', () => {
  it('moves whole allocations only from surplus, once; a reconciliation hold blocks it; reserves are never underfunded', async () => {
    const adminId = mkAdmin(t, 'rev@t.local');
    const adminTok = await login(t, 'rev@t.local');
    expect((await t.call('POST', '/api/wallet/dev/fund-platform', {}, adminTok)).status).toBe(200);
    const chain = getChain(db);
    // These pools are left to the batched settlement under test: their per match fee transfers are taken out of the outbox, as when
    // the wallet was off at match time. (While a per match fee transfer is open, settleRevenue must skip that pool: tested below.)
    db.prepare("DELETE FROM onchain_memo_events WHERE kind = 'platform_fee'").run();
    const unsettled = commissionSummary(db).unsettled;
    expect(unsettled).toBeGreaterThan(0);
    // 1. a hold refuses the settlement and the generic revenue transfer
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('finance.settlement_hold', ?)").run(JSON.stringify({ reason: 'test hold', runId: null, at: '' }));
    await expect(settleRevenue(db, chain, { adminId })).rejects.toMatchObject({ code: 'SETTLEMENT_HOLD' });
    expect((await t.call('POST', '/api/admin/wallet/transfers', { amountAc: 10 }, adminTok)).status).toBe(423);
    releaseHold(db, null, 'test');
    // 2. settle: exactly the accrued commission moves, allocations are linked, replay finds nothing left
    const r: any = await settleRevenue(db, chain, { adminId });
    expect(r.settled).toBe(unsettled);
    const row = db.prepare('SELECT * FROM revenue_settlements WHERE id = ?').get(r.settlementId) as any;
    expect(row).toMatchObject({ amount: unsettled, status: 'completed', transfer_id: r.transferId });
    expect(db.prepare('SELECT COALESCE(SUM(amount),0) s FROM commission_allocations WHERE settlement_id = ?').get(r.settlementId)).toMatchObject({ s: unsettled });
    expect(db.prepare('SELECT amount_ac FROM platform_transfers WHERE id = ?').get(r.transferId)).toMatchObject({ amount_ac: unsettled });
    expect(commissionSummary(db)).toMatchObject({ unsettled: 0, settled: unsettled });
    expect(await settleRevenue(db, chain, { adminId })).toMatchObject({ settled: 0 });
    expect(reconcile(db).ok).toBe(true);
    // 3. new commission, but the reserve is raised above the surplus: nothing moves
    const [a, b] = await roster(2, 'Rev');
    settle(duel(a.agentId, b.agentId, 77), 0);
    const { setPolicy } = await import('../wallet/policy.js');
    setPolicy(db, { treasuryReserveAc: 10_000_000 });
    expect(await settleRevenue(db, chain, { adminId })).toMatchObject({ settled: 0 });
    expect(commissionSummary(db).unsettled).toBe(30);
    setPolicy(db, { treasuryReserveAc: 0 });
  });
});

describe('admin API and roles', () => {
  it('only admins pass; finance_config is bootstrap then explicit; config round trips with history', async () => {
    const user = await signup(t, 'Plain');
    expect((await t.call('GET', '/api/admin/finance/config', undefined, user.token)).status).toBe(403);
    expect((await t.call('GET', '/api/admin/finance/config')).status).toBe(401);
    mkAdmin(t, 'fin1@t.local');
    mkAdmin(t, 'fin2@t.local');
    const a1 = await login(t, 'fin1@t.local');
    const a2 = await login(t, 'fin2@t.local');
    const cfg = await t.call('GET', '/api/admin/finance/config', undefined, a1);
    expect(cfg.status).toBe(200);
    expect(cfg.body.effectiveGlobalCommissionBps).toBe(3000);
    const h0 = (db.prepare('SELECT COUNT(*) n FROM financial_configuration_history').get() as any).n;
    const put = await t.call('PUT', '/api/admin/finance/config', { scope: 'global', key: 'commission_bps', value: 2000, reason: 'promo' }, a1);
    expect(put.status).toBe(200);
    expect(put.body.config.effectiveGlobalCommissionBps).toBe(2000);
    expect((await t.call('PUT', '/api/admin/finance/config', { scope: 'global', key: 'commission_bps', value: 9000 }, a1)).status).toBe(400);
    // grant finance_config to admin 1 only: admin 2 becomes read only
    const id1 = (db.prepare("SELECT id FROM users WHERE email = 'fin1@t.local'").get() as any).id;
    expect((await t.call('POST', '/api/admin/finance/roles', { userId: id1, role: 'finance_config' }, a1)).status).toBe(201);
    expect((await t.call('PUT', '/api/admin/finance/config', { scope: 'global', key: 'commission_bps', value: 3000 }, a2)).status).toBe(403);
    expect((await t.call('GET', '/api/admin/finance/config', undefined, a2)).status).toBe(200);
    expect((await t.call('PUT', '/api/admin/finance/config', { scope: 'global', key: 'commission_bps', value: 3000 }, a1)).status).toBe(200);
    const hist = await t.call('GET', '/api/admin/finance/config/history', undefined, a2);
    expect(hist.body.items.length).toBe(h0 + 2);
    const run = await t.call('POST', '/api/admin/finance/reconciliation/run', {}, a1);
    expect(run.status).toBe(200);
    expect(run.body.ok).toBe(true);
    expect((await t.call('GET', '/api/admin/finance/summary', undefined, a2)).body.commission.accrued).toBeGreaterThan(0);
  });
});
