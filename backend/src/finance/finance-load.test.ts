/**
 * Load and property tests for the virtual IDLE ledger: synthetic agents, no chain. 100 and 1,000 agents run in the normal suite.
 * 10,000 agents is env gated:  LOAD_10K=1 npx vitest run apps/server/src/finance/finance-load.test.ts
 * (or  npx tsx apps/server/src/finance/load-run.ts 10000).
 */
import { describe, expect, it, vi } from 'vitest';
import { openDb } from '../db.js';
import { applyCredit, applyHouse } from '../credits.js';
import { reconcile } from './reconcile.js';
import { runLoad, type LoadResult } from './loadHarness.js';

process.env.WALLET_MODE = 'off'; // no chain activity of any kind for simulated players
vi.setConfig({ testTimeout: 300_000 });

function check(r: LoadResult) {
  expect(r.reconcileOk, `failed checks: ${r.failedChecks.join(',')}`).toBe(true);
  expect(r.mismatchedBalances).toBe(0); // every balance equals the independently computed value, to the unit
  expect(r.supply).toBe(r.expectedSupply); // players plus house equals exactly what was issued
  expect(r.commissionTotal).toBe(r.expectedCommission);
  expect(r.duplicateRowsAfterReplay).toBe(0);
  expect(r.onChainRows).toBe(0); // no on chain transaction, wallet or memo for any simulated player
}
const fmt = (r: LoadResult) => JSON.stringify({ ...r, setupMs: Math.round(r.setupMs), playMs: Math.round(r.playMs), replayMs: Math.round(r.replayMs), reconcileMs: Math.round(r.reconcileMs), matchesPerSec: Math.round(r.matchesPerSec), ledgerRowsPerSec: Math.round(r.ledgerRowsPerSec) });

describe('ledger load', () => {
  for (const n of [100, 1000]) {
    it(`${n} agents: entries, commission settlement, replay and reconciliation agree to the unit`, async () => {
      const db = openDb(':memory:');
      const r = await runLoad(db, n);
      console.log(`LOAD ${fmt(r)}`);
      check(r);
      expect(r.matches).toBeGreaterThan(n / 4);
      db.close();
    });
  }

  it.runIf(process.env.LOAD_10K === '1')('10,000 agents (env gated)', async () => {
    const db = openDb(':memory:');
    const r = await runLoad(db, 10_000);
    console.log(`LOAD ${fmt(r)}`);
    check(r);
    db.close();
  });

  it('duplicate prevention: the same idempotency key applied many times, concurrently, moves money once', async () => {
    const db = openDb(':memory:');
    const id = Number(db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES ('dup@t.local', 'x', 'Dup')").run().lastInsertRowid);
    const results = await Promise.all(Array.from({ length: 200 }, async () => { await Promise.resolve(); return applyCredit(db, id, 100, 'deposit', 'dup:key:1', 'dup'); }));
    expect(results.filter((r) => r.applied)).toHaveLength(1);
    await Promise.all(Array.from({ length: 50 }, async () => applyHouse(db, 10, 'house_entry', 'dup:house:1')));
    expect((db.prepare('SELECT credits FROM users WHERE id = ?').get(id) as any).credits).toBe(100);
    expect((db.prepare('SELECT COUNT(*) n FROM house_ledger').get() as any).n).toBe(1);
    expect(reconcile(db).ok).toBe(true);
    db.close();
  });

  it('property: random debits never overdraw, and a failed debit leaves no trace in any ledger', () => {
    const db = openDb(':memory:');
    const id = Number(db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES ('od@t.local', 'x', 'Od')").run().lastInsertRowid);
    applyCredit(db, id, 1000, 'deposit', 'od:seed', 'seed');
    let balance = 1000;
    let seed = 12345;
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
    let refused = 0;
    for (let i = 0; i < 2000; i++) {
      const amt = (next() % 400) + 1;
      const debit = next() % 2 === 0;
      try {
        applyCredit(db, id, debit ? -amt : amt, debit ? 'match_entry' : 'match_payout', `od:${i}`, 'p');
        balance += debit ? -amt : amt;
      } catch (e: any) {
        refused++;
        expect(debit).toBe(true);
        expect(balance - amt).toBeLessThan(0);
      }
      expect(balance).toBeGreaterThanOrEqual(0);
    }
    expect(refused).toBeGreaterThan(0);
    expect((db.prepare('SELECT credits FROM users WHERE id = ?').get(id) as any).credits).toBe(balance);
    expect(reconcile(db).ok).toBe(true);
    db.close();
  });
});
