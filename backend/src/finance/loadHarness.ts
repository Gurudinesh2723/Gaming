/**
 * Synthetic load harness for the virtual IDLE ledger. It drives the production ledger code (applyCredit, escrowMatch, settleMatch,
 * pool snapshots, commission allocations, journals, reconcile) for N simulated agents and checks the result to the unit against an
 * independently computed expectation. It never touches a chain: the wallet is off, so no memo, deposit or transfer is created for
 * any simulated player. Used by finance-load.test.ts and by the load-run.ts script.
 */
import type { DB } from '../db.js';
import { escrowMatch, grantSignup, houseBalance, settleMatch } from '../credits.js';
import { commissionOf, getCommissionBps } from './config.js';
import { currentTerms, snapshotPool } from './pool.js';
import { reconcile } from './reconcile.js';

const FEE = 50;
export interface LoadResult {
  agents: number; matches: number; journals: number; entries: number;
  setupMs: number; playMs: number; replayMs: number; reconcileMs: number;
  matchesPerSec: number; ledgerRowsPerSec: number;
  commissionTotal: number; expectedCommission: number; supply: number; expectedSupply: number;
  mismatchedBalances: number; duplicateRowsAfterReplay: number; reconcileOk: boolean; failedChecks: string[];
  onChainRows: number;
}

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const count = (db: DB, sql: string) => Number((db.prepare(sql).get() as any).n);
const hasTable = (db: DB, t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);

export async function runLoad(db: DB, n: number, opts: { rounds?: number; seed?: number; firstMatchId?: number } = {}): Promise<LoadResult> {
  const rand = rng(opts.seed ?? 7);
  const rounds = opts.rounds ?? 2;
  const bps = getCommissionBps(db, 'smash');

  // setup: n owners, one agent each, 5000 signup IDLE (promo issuance)
  const t0 = performance.now();
  const ids: number[] = [];
  const ins = db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES (?, 'x', ?)");
  db.exec('BEGIN');
  for (let i = 0; i < n; i++) ids.push(Number(ins.run(`load${i}@t.local`, `Load ${i}`).lastInsertRowid));
  db.exec('COMMIT');
  for (const id of ids) grantSignup(db, id);
  const expected = new Map<number, number>(ids.map((id) => [id, 5000]));
  const setupMs = performance.now() - t0;

  // play: round 1 = 1v1 pairs, later rounds = free for all of 5 (podium split 50/30/20); leftovers sit out
  let matchId = opts.firstMatchId ?? 1_000_000;
  let expectedCommission = 0;
  const tasks: { id: number; players: number[]; winner?: number; placements?: number[] }[] = [];
  for (let r = 0; r < rounds; r++) {
    const size = r === 0 ? 2 : 5;
    const order = [...ids].sort(() => rand() - 0.5);
    for (let i = 0; i + size <= order.length; i += size) tasks.push({ id: matchId++, players: order.slice(i, i + size) });
  }
  const parts = (players: number[], id: number) => players.map((u, slot) => ({ slot, team: slot, agent_id: u, owner_id: u, entry_fee: FEE, match_id: id }));
  const slotsOf = (ps: ReturnType<typeof parts>) => ps.map((p) => ({ slot: p.slot, agentId: p.agent_id, ownerId: p.owner_id }));
  const play = async (m: (typeof tasks)[number]) => {
    const ps = parts(m.players, m.id);
    snapshotPool(db, m.id, 'smash', currentTerms(db, 'smash', FEE));
    escrowMatch(db, m.id, slotsOf(ps), 'load', FEE);
    await Promise.resolve(); // let other matches interleave between escrow and settlement
    const winner = Math.floor(rand() * m.players.length);
    const placements = m.players.map((_, s) => (s === winner ? 1 : s < winner ? s + 2 : s + 1));
    m.winner = winner;
    m.placements = placements;
    settleMatch(db, m.id, ps, { winnerTeam: winner, placements }, 'load');
    // independent expectation (the published rule, computed from scratch)
    const gross = FEE * m.players.length;
    const c = commissionOf(gross, bps);
    expectedCommission += c;
    const prize = gross - c;
    const shares = m.players.length >= 5 ? [0.5, 0.3, 0.2] : [1];
    const pay = shares.map((f) => Math.floor(prize * f));
    pay[0] += prize - pay.reduce((s, x) => s + x, 0);
    for (const [slot, u] of m.players.entries()) {
      const place = placements[slot] - 1;
      expected.set(u, expected.get(u)! - FEE + (pay[place] ?? 0));
    }
  };
  const t1 = performance.now();
  await Promise.all(tasks.map(play)); // concurrent tasks, interleaved at the await
  const playMs = performance.now() - t1;

  // duplicate prevention: replay every escrow and settlement; nothing may change
  const rows = () => count(db, 'SELECT COUNT(*) n FROM ledger_journals') + count(db, 'SELECT COUNT(*) n FROM credit_tx') + count(db, 'SELECT COUNT(*) n FROM house_ledger');
  const rowsBefore = rows();
  const sumBefore = count(db, 'SELECT SUM(credits) n FROM users');
  const t2 = performance.now();
  await Promise.all(
    tasks.map(async (m) => {
      const ps = parts(m.players, m.id);
      try { escrowMatch(db, m.id, slotsOf(ps), 'load', FEE); } catch { /* a replayed escrow may only no-op or refuse */ }
      settleMatch(db, m.id, ps, { winnerTeam: m.winner!, placements: m.placements }, 'load'); // the same result delivered again
    }),
  );
  const replayMs = performance.now() - t2;
  const duplicateRowsAfterReplay = rows() - rowsBefore + (count(db, 'SELECT SUM(credits) n FROM users') - sumBefore);

  // reconciliation, to the unit
  const t3 = performance.now();
  const rec = reconcile(db);
  const reconcileMs = performance.now() - t3;
  let mismatched = 0;
  for (const row of db.prepare('SELECT id, credits FROM users').all() as any[]) if (expected.get(row.id) !== row.credits) mismatched++;
  const supply = count(db, 'SELECT SUM(credits) n FROM users') + houseBalance(db);
  const journals = count(db, 'SELECT COUNT(*) n FROM ledger_journals');
  return {
    agents: n, matches: tasks.length, journals, entries: count(db, 'SELECT COUNT(*) n FROM ledger_entries'),
    setupMs, playMs, replayMs, reconcileMs,
    matchesPerSec: tasks.length / (playMs / 1000), ledgerRowsPerSec: (journals - n) / (playMs / 1000),
    commissionTotal: count(db, 'SELECT COALESCE(SUM(amount),0) n FROM commission_allocations'), expectedCommission,
    supply, expectedSupply: n * 5000,
    mismatchedBalances: mismatched, duplicateRowsAfterReplay, reconcileOk: rec.ok, failedChecks: rec.checks.filter((c) => !c.ok).map((c) => c.name),
    onChainRows: count(db, 'SELECT COUNT(*) n FROM sim_txs') + count(db, 'SELECT COUNT(*) n FROM wallets') + (hasTable(db, 'onchain_memo_events') ? count(db, 'SELECT COUNT(*) n FROM onchain_memo_events') : 0),
  };
}
