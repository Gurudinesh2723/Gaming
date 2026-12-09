import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyCredit, setJoiningBonus } from './credits.js';
import { balanceBuckets } from './finance/buckets.js';
import { reconcile } from './finance/reconcile.js';
import { login, mkAdmin, signup, startTestApp, type TestApp } from './testkit.js';

let t: TestApp;
let admin = '';
const db = () => t.ctx.db;
const bal = (uid: number) => (db().prepare('SELECT credits FROM users WHERE id = ?').get(uid) as any).credits as number;
const preview = async (target?: number) => (await t.call('GET', `/api/admin/settings/joining-bonus/reversal${target != null ? `?target=${target}` : ''}`, undefined, admin)).body;
const apply = (expectedTotal: number, target?: number) => t.call('POST', '/api/admin/settings/joining-bonus/reversal', { confirm: true, expectedTotal, target }, admin);

let A: number, B: number, C: number, D: number, E: number;

beforeAll(async () => {
  t = await startTestApp();
  mkAdmin(t);
  admin = await login(t, 'admin@t.local');
  setJoiningBonus(db(), 5000);
  A = (await signup(t, 'Untouched')).id;               // 5000 bonus, never played
  B = (await signup(t, 'Player')).id;                  // 5000 bonus, wagered 3000, won 5000
  applyCredit(db(), B, -3000, 'match_entry', 'test:entry:B');
  applyCredit(db(), B, 5000, 'match_payout', 'test:payout:B');
  C = (await signup(t, 'Depositor')).id;               // 5000 bonus + 10000 deposited
  applyCredit(db(), C, 10_000, 'deposit', 'test:deposit:C');
  E = (await signup(t, 'Withdrawing')).id;             // 5000 bonus, open withdrawal
  db().prepare("INSERT INTO withdrawals (id, user_id, amount_ac, amount_raw, destination, status) VALUES ('w1', ?, 100, '100', 'x', 'pending')").run(E);
  setJoiningBonus(db(), 1000);
  D = (await signup(t, 'Newcomer')).id;                // joined at 1000
});
afterAll(() => t?.close());

describe('joining bonus reversal', () => {
  it('preview removes only unspent extra bonus and writes nothing', async () => {
    const p = await preview();
    expect(p.target).toBe(1000);
    const row = (id: number) => p.rows.find((r: any) => r.userId === id);
    expect(row(A)).toMatchObject({ granted: 5000, extra: 4000, unspent: 5000, remove: 4000, newBalance: 1000, status: 'remove' });
    // wagered 3000 of the bonus: only 2000 of it is left, the 5000 winnings stay
    expect(row(B)).toMatchObject({ balance: 7000, unspent: 2000, remove: 2000, newBalance: 5000, status: 'remove' });
    // deposits never touched
    expect(row(C)).toMatchObject({ balance: 15_000, remove: 4000, newBalance: 11_000, status: 'remove' });
    expect(row(E)).toMatchObject({ remove: 0, status: 'skip_open_withdrawal' });
    expect(row(D)).toBeUndefined();
    expect(p.totals).toMatchObject({ toRemove: 10_000, removeCount: 3, skipped: 1 });
    expect(bal(A)).toBe(5000);
  });

  it('refuses without confirm, from non admins, and when the preview is stale', async () => {
    expect((await t.call('POST', '/api/admin/settings/joining-bonus/reversal', { expectedTotal: 10_000 }, admin)).status).toBe(400);
    const user = await signup(t, 'Nosy');
    expect((await t.call('GET', '/api/admin/settings/joining-bonus/reversal', undefined, user.token)).status).toBe(403);
    const stale = await apply(9_999);
    expect(stale.status).toBe(409);
    expect(bal(A)).toBe(5000);
  });

  it('applies exactly the preview, audits it, and never removes twice', async () => {
    const p = await preview();
    const r = await apply(p.totals.toRemove);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ applied: true, owners: 3, removed: 10_000 });
    expect([bal(A), bal(B), bal(C), bal(D), bal(E)]).toEqual([1000, 5000, 11_000, 1000, 5000]);
    const txA = db().prepare("SELECT * FROM credit_tx WHERE user_id = ? AND kind = 'signup_adjust'").all(A) as any[];
    expect(txA).toHaveLength(1);
    expect(txA[0]).toMatchObject({ amount: -4000, balance_after: 1000 });
    expect((db().prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'credits.joining_bonus_reversal'").get() as any).n).toBe(3);
    expect((db().prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'settings.joining_bonus_reversal'").get() as any).n).toBe(1);
    // replaying the same confirmation is refused (the total moved), and a fresh preview has nothing left for them
    expect((await apply(p.totals.toRemove)).status).toBe(409);
    const again = await preview();
    expect(again.rows.filter((x: any) => x.status === 'remove')).toHaveLength(0);
    expect(bal(A)).toBe(1000);
  });

  it('bonus lock and ledger stay consistent', async () => {
    expect(balanceBuckets(db(), A)).toMatchObject({ total: 1000, promoLocked: 1000, withdrawable: 0 });
    expect(balanceBuckets(db(), C)).toMatchObject({ total: 11_000, promoLocked: 1000, withdrawable: 10_000 });
    const w = await t.call('GET', '/api/wallet/withdrawable', undefined, t.ctx.auth.issue(C));
    if (w.status === 200) expect(w.body.withdrawable ?? w.body.withdrawableAc).toBe(10_000);
    const rec = reconcile(db());
    expect(rec.checks.filter((c: any) => !c.ok)).toEqual([]);
    expect(rec.ok).toBe(true);
  });

  it('skipped owner is picked up once the withdrawal closes', async () => {
    db().prepare("UPDATE withdrawals SET status = 'failed' WHERE id = 'w1'").run();
    const p = await preview();
    expect(p.rows.find((r: any) => r.userId === E)).toMatchObject({ remove: 4000, status: 'remove' });
    expect((await apply(p.totals.toRemove)).status).toBe(200);
    expect(bal(E)).toBe(1000);
  });
});
