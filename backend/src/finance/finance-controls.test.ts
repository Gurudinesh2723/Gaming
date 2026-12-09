/**
 * Admin finance controls: role gates on every admin money route (with the bootstrap rule), the global emergency pause, and two
 * person approval (self approval refused, exactly once execution, expiry, payload hash). Simulated chain, in memory database.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

process.env.DEPOSIT_VERIFY_WAIT_SECONDS = '0';
import { Keypair } from '@solana/web3.js';
import { login, mkAdmin, signup as plainSignup, startTestApp, type TestApp } from '../testkit.js';
import { balanceOf } from '../credits.js';
import { enqueueMemo, memoRow, runMemoCycle } from './memo/outbox.js';
import { getApprovalPolicy } from './approvals.js';

vi.setConfig({ testTimeout: 60_000 });
let t: TestApp;
let db: TestApp['ctx']['db'];
let a1: string, a2: string, a3: string;
let id1: number, id2: number, id3: number;
const F = '/api/admin/finance';
const W = '/api/admin/wallet';
const hasRole = (uid: number, role: string) => !!db.prepare('SELECT 1 FROM finance_roles WHERE user_id = ? AND role = ?').get(uid, role);
const auditCount = (action: string) => Number((db.prepare('SELECT COUNT(*) n FROM audit_log WHERE action = ?').get(action) as any).n);
const transferRows = () => Number((db.prepare('SELECT COUNT(*) n FROM platform_transfers').get() as any).n);

beforeAll(async () => {
  t = await startTestApp();
  db = t.ctx.db;
  id1 = mkAdmin(t, 'c1@t.local'); id2 = mkAdmin(t, 'c2@t.local'); id3 = mkAdmin(t, 'c3@t.local');
  a1 = await login(t, 'c1@t.local'); a2 = await login(t, 'c2@t.local'); a3 = await login(t, 'c3@t.local');
  expect((await t.call('POST', '/api/wallet/dev/fund-platform', {}, a1)).status).toBe(200);
});
afterAll(() => t?.close());

async function fundedUser(name: string, idle: string) {
  const u = await plainSignup(t, name);
  t.ctx.db.prepare("INSERT INTO agents (owner_id, name, kind) VALUES (?, ?, 'builtin')").run(u.id, `${name} Agent`);
  const sent = await t.call('POST', '/api/wallet/dev/send', { asset: 'IDLE', amount: idle }, u.token);
  const v = await t.call('POST', '/api/wallet/deposit/verify', { signature: sent.body.signature }, u.token);
  return { ...u, status: v.body.deposits?.[0]?.status as string | undefined };
}

describe('roles on admin money routes', () => {
  it('bootstrap: with no grants every admin passes; plain users never do', async () => {
    const user = await plainSignup(t, 'Plain Joe');
    expect((await t.call('POST', `${W}/withdrawals/settle`, { ids: ['nope'] }, user.token)).status).toBe(403);
    const r = await t.call('POST', `${W}/withdrawals/settle`, { ids: ['nope'] }, a2);
    expect(r.status).toBe(200); // bootstrap, treasury_exec has no holder yet
    expect((await t.call('PUT', `${W}/policy`, { minWithdrawalAc: 1000 }, a2)).status).toBe(200); // finance_config bootstrap
  });

  it('after the first grant only granted admins hold the role, with a clear 403 code', async () => {
    expect((await t.call('POST', `${F}/roles`, { userId: id1, role: 'treasury_exec' }, a1)).status).toBe(201); // first grant is direct
    const denied = await t.call('POST', `${W}/withdrawals/settle`, { ids: ['nope'] }, a2);
    expect(denied.status).toBe(403);
    expect(denied.body).toMatchObject({ code: 'FORBIDDEN_ROLE', role: 'treasury_exec' });
    for (const [m, p, b] of [['POST', `${W}/transfers`, { amountAc: 1 }], ['POST', `${W}/withdrawals/x/approve`, {}], ['POST', `${W}/withdrawals/x/reject`, {}], ['POST', `${W}/withdrawals/x/review`, { reason: 'r' }], ['POST', `${W}/withdrawals/x/resolve`, { outcome: 'paid', note: 'n' }], ['POST', `${W}/transfers/x/cancel`, {}], ['POST', `${F}/revenue/settle`, {}]] as const) {
      const r = await t.call(m, p, b, a2);
      expect([p, r.status, r.body.code]).toEqual([p, 403, 'FORBIDDEN_ROLE']);
    }
    expect((await t.call('POST', `${W}/withdrawals/settle`, { ids: ['nope'] }, a1)).status).toBe(200);
    expect((await t.call('GET', `${W}/withdrawals`, undefined, a2)).status).toBe(200); // finance_view stays with every admin
    // settings: first finance_config grant ends bootstrap for it
    expect((await t.call('POST', `${F}/roles`, { userId: id1, role: 'finance_config' }, a1)).status).toBe(201);
    const pol = await t.call('PUT', `${W}/policy`, { minWithdrawalAc: 500 }, a2);
    expect(pol).toMatchObject({ status: 403, body: { code: 'FORBIDDEN_ROLE', role: 'finance_config' } });
    expect((await t.call('PUT', `${W}/policy`, { minWithdrawalAc: 500 }, a1)).status).toBe(200);
  });

  it('the last grant of a role cannot be revoked (that would reopen bootstrap)', async () => {
    const r = await t.call('DELETE', `${F}/roles`, { userId: id1, role: 'treasury_exec' }, a1);
    expect(r).toMatchObject({ status: 409, body: { code: 'LAST_ROLE_GRANT' } });
    expect(hasRole(id1, 'treasury_exec')).toBe(true);
  });
});

describe('two person approval', () => {
  it('role grants: direct while a role has fewer than two holders, then a second admin must approve', async () => {
    expect((await t.call('POST', `${F}/roles`, { userId: id2, role: 'finance_config' }, a1)).status).toBe(201); // one holder: direct
    expect((await t.call('POST', `${F}/roles`, { userId: id2, role: 'treasury_exec' }, a1)).status).toBe(201);
    const req = await t.call('POST', `${F}/roles`, { userId: id3, role: 'finance_config' }, a1); // two holders: needs approval
    expect(req.status).toBe(202);
    expect(req.body.approvalRequired).toBe(true);
    expect(hasRole(id3, 'finance_config')).toBe(false);
    const aid = req.body.approval.id as string;
    expect(req.body.approval.payloadHash).toMatch(/^[0-9a-f]{64}$/);

    // requester can never approve their own request, even holding the role
    const self = await t.call('POST', `${F}/approvals/${aid}/approve`, {}, a1);
    expect(self).toMatchObject({ status: 403, body: { code: 'SELF_APPROVAL' } });
    // an admin without the role cannot approve
    const norole = await t.call('POST', `${F}/approvals/${aid}/approve`, {}, a3);
    expect(norole).toMatchObject({ status: 403, body: { code: 'FORBIDDEN_ROLE' } });
    expect(hasRole(id3, 'finance_config')).toBe(false);
    // the same request twice is the same request
    const again = await t.call('POST', `${F}/roles`, { userId: id3, role: 'finance_config' }, a1);
    expect(again.body.approval.id).toBe(aid);

    const before = auditCount('finance.role_grant');
    const ok = await t.call('POST', `${F}/approvals/${aid}/approve`, {}, a2);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'executed', approverId: id2, requesterId: id1 });
    expect(hasRole(id3, 'finance_config')).toBe(true);
    // double approve executes once
    const dbl = await t.call('POST', `${F}/approvals/${aid}/approve`, {}, a2);
    expect(dbl).toMatchObject({ status: 409, body: { code: 'APPROVAL_ALREADY_DECIDED' } });
    expect(auditCount('finance.role_grant') - before).toBe(1);
    for (const action of ['finance.approval_requested', 'finance.approval_approved', 'finance.approval_executed']) expect(auditCount(action)).toBeGreaterThanOrEqual(1);
  });

  it('expired requests do nothing', async () => {
    const req = await t.call('POST', `${F}/roles`, { userId: id3, role: 'pause' }, a1); // pause has no holder: direct
    expect(req.status).toBe(201);
    expect((await t.call('POST', `${F}/roles`, { userId: id2, role: 'pause' }, a1)).status).toBe(201);
    const r2 = await t.call('POST', `${F}/roles`, { userId: id1, role: 'pause' }, a1); // now two holders
    expect(r2.status).toBe(202);
    const aid = r2.body.approval.id as string;
    db.prepare('UPDATE financial_approvals SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), aid);
    const late = await t.call('POST', `${F}/approvals/${aid}/approve`, {}, a2);
    expect(late).toMatchObject({ status: 410, body: { code: 'APPROVAL_EXPIRED' } });
    expect(hasRole(id1, 'pause')).toBe(false);
    expect((db.prepare('SELECT status FROM financial_approvals WHERE id = ?').get(aid) as any).status).toBe('expired');
    expect(auditCount('finance.approval_expired')).toBeGreaterThanOrEqual(1);
  });

  it('a tampered payload is refused by its hash', async () => {
    const req = await t.call('POST', `${F}/roles`, { userId: id1, role: 'pause' }, a1);
    const aid = req.body.approval.id as string;
    db.prepare('UPDATE financial_approvals SET payload = ? WHERE id = ?').run(JSON.stringify({ userId: id1, role: 'treasury_exec' }), aid);
    const r = await t.call('POST', `${F}/approvals/${aid}/approve`, {}, a2);
    expect(r).toMatchObject({ status: 409, body: { code: 'APPROVAL_TAMPERED' } });
  });

  it('a rejected request never runs, and the requester can withdraw it', async () => {
    const req = await t.call('POST', `${F}/roles`, { userId: id1, role: 'pause' }, a1);
    const aid = req.body.approval.id as string;
    expect((await t.call('POST', `${F}/approvals/${aid}/reject`, { note: 'no' }, a1)).body.status).toBe('rejected');
    expect((await t.call('POST', `${F}/approvals/${aid}/approve`, {}, a2)).status).toBe(409);
    expect(hasRole(id1, 'pause')).toBe(false);
  });

  it('revenue transfers above the threshold wait for a second treasury_exec and run exactly once', async () => {
    expect((await t.call('PUT', `${F}/approval-policy`, { transferThresholdAc: 10 }, a1)).status).toBe(200); // tightening is direct
    expect(getApprovalPolicy(db).transferThresholdAc).toBe(10);
    const before = transferRows();
    const small = await t.call('POST', `${W}/transfers`, { amountAc: 5 }, a1);
    expect(small.status).toBe(201); // at or below the threshold runs at once
    const big = await t.call('POST', `${W}/transfers`, { amountAc: 50 }, a1);
    expect(big.status).toBe(202);
    expect(transferRows()).toBe(before + 1); // nothing created for the big one yet
    const aid = big.body.approval.id as string;
    expect((await t.call('POST', `${F}/approvals/${aid}/approve`, {}, a1)).body.code).toBe('SELF_APPROVAL');
    const ok = await t.call('POST', `${F}/approvals/${aid}/approve`, {}, a2);
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('executed');
    expect(transferRows()).toBe(before + 2);
    expect((await t.call('POST', `${F}/approvals/${aid}/approve`, {}, a2)).status).toBe(409);
    expect(transferRows()).toBe(before + 2); // still exactly once
  });

  it('commission changes above the delta need approval; loosening the thresholds does too', async () => {
    const cur = (await t.call('GET', `${F}/config`, undefined, a1)).body.effectiveGlobalCommissionBps as number;
    const small = await t.call('PUT', `${F}/config`, { scope: 'global', key: 'commission_bps', value: cur + 500, reason: 'small' }, a1);
    expect(small.status).toBe(200);
    const big = await t.call('PUT', `${F}/config`, { scope: 'global', key: 'commission_bps', value: cur + 500 - 2000, reason: 'big' }, a1);
    expect(big.status).toBe(202);
    expect((await t.call('GET', `${F}/config`, undefined, a1)).body.effectiveGlobalCommissionBps).toBe(cur + 500);
    expect((await t.call('POST', `${F}/approvals/${big.body.approval.id}/approve`, {}, a2)).status).toBe(200);
    expect((await t.call('GET', `${F}/config`, undefined, a1)).body.effectiveGlobalCommissionBps).toBe(cur - 1500);
    const loosen = await t.call('PUT', `${F}/approval-policy`, { transferThresholdAc: 0 }, a1);
    expect(loosen.status).toBe(202);
    expect(getApprovalPolicy(db).transferThresholdAc).toBe(10);
  });

  it('manual withdrawal approval above the threshold needs a second admin', async () => {
    const u = await fundedUser('Big WD', '4000');
    expect(u.status).toBe('credited');
    const dest = Keypair.generate().publicKey.toBase58();
    const w = await t.call('POST', '/api/wallet/withdraw', { amountAc: 2000, destination: dest }, u.token);
    expect(w.status).toBe(201);
    const wid = w.body.withdrawal.id as string;
    expect((await t.call('POST', `${W}/withdrawals/${wid}/review`, { reason: 'check' }, a1)).body.status).toBe('manual_review');
    expect((await t.call('PUT', `${F}/approval-policy`, { withdrawalThresholdAc: 1000 }, a1)).status).toBe(200);
    const req = await t.call('POST', `${W}/withdrawals/${wid}/approve`, {}, a1);
    expect(req.status).toBe(202);
    expect((db.prepare('SELECT status FROM withdrawals WHERE id = ?').get(wid) as any).status).toBe('manual_review');
    expect((await t.call('POST', `${F}/approvals/${req.body.approval.id}/approve`, {}, a1)).body.code).toBe('SELF_APPROVAL');
    expect((await t.call('POST', `${F}/approvals/${req.body.approval.id}/approve`, {}, a2)).status).toBe(200);
    expect((db.prepare('SELECT status FROM withdrawals WHERE id = ?').get(wid) as any).status).toBe('pending');
  });
});

describe('emergency pause', () => {
  it('needs the pause role (bootstrap aside) and is audited', async () => {
    // pause holders are id3 and id2 from above, so admin 1 is refused
    const denied = await t.call('POST', `${F}/pause`, { reason: 'test drill' }, a1);
    expect(denied).toMatchObject({ status: 403, body: { code: 'FORBIDDEN_ROLE', role: 'pause' } });
    const ok = await t.call('POST', `${F}/pause`, { reason: 'test drill' }, a3);
    expect(ok.status).toBe(201);
    expect(auditCount('finance.pause_set')).toBe(1);
    expect((await t.call('GET', `${F}/summary`, undefined, a1)).body.pause).toMatchObject({ reason: 'test drill', by: id3 });
  });

  it('blocks withdrawal settlement, revenue transfers and the memo worker, but deposits still credit', async () => {
    const wid = (db.prepare("SELECT id FROM withdrawals WHERE status = 'pending' LIMIT 1").get() as any)?.id as string | undefined;
    const settle = await t.call('POST', `${W}/withdrawals/settle`, { ids: [wid ?? 'x'] }, a1);
    expect(settle).toMatchObject({ status: 423, body: { code: 'EMERGENCY_PAUSE' } });
    if (wid) expect((db.prepare('SELECT status FROM withdrawals WHERE id = ?').get(wid) as any).status).toBe('pending');
    const before = transferRows();
    expect((await t.call('POST', `${W}/transfers`, { amountAc: 5 }, a1))).toMatchObject({ status: 423, body: { code: 'EMERGENCY_PAUSE' } });
    expect((await t.call('POST', `${F}/revenue/settle`, {}, a1)).body.code).toBe('EMERGENCY_PAUSE');
    expect(transferRows()).toBe(before);

    const m = enqueueMemo(db, { kind: 'entry_fee', sourceType: 'turn_match', sourceId: 'pausetest1abc', agentId: 1, wallet: Keypair.generate().publicKey.toBase58(), amount: 50 });
    expect(await runMemoCycle(db)).toEqual({ settled: 0, started: 0 });
    expect(memoRow(db, m.eventId)?.status).toBe('pending');

    const u = await fundedUser('Pause Depositor', '1500');
    expect(u.status).toBe('credited');
    expect(balanceOf(db, u.id)).toBe(6500);
  });

  it('lifting the pause restores money movement, audited', async () => {
    expect((await t.call('DELETE', `${F}/pause`, { reason: 'drill over' }, a1)).status).toBe(403);
    expect((await t.call('DELETE', `${F}/pause`, { reason: 'drill over' }, a3)).body.lifted).toBe(true);
    expect(auditCount('finance.pause_lift')).toBe(1);
    expect((await t.call('POST', `${W}/withdrawals/settle`, { ids: ['x'] }, a1)).status).toBe(200);
    const r = await runMemoCycle(db);
    expect(r.started + r.settled).toBeGreaterThanOrEqual(1);
  });
});
