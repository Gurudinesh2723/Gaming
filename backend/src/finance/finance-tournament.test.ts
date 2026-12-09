/**
 * Tournament money model: the entry fee, commission bps and payout rule are snapshotted at creation, commission comes from the
 * entry fee pool only (the house subsidy is a funded, untaxed source), everything is journaled, a cancel refunds in full, and
 * settlement is idempotent. Mirrors the match rules in finance-ledger.test.ts and finance-e2e.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { autoplayPaused, loadAgentRow } from '../agents.js';
import { finalizeMatch, insertMatch, storeResult, type MatchSpec } from '../matches.js';
import { signup, startTestApp, type TestApp } from '../testkit.js';
import { clearConfig, setConfig } from './config.js';
import { reconcile } from './reconcile.js';

vi.setConfig({ testTimeout: 60_000 });

let t: TestApp;
const db = () => t.ctx.db;
const inAnHour = () => new Date(Date.now() + 3600_000).toISOString();
const bal = (uid: number) => (db().prepare('SELECT credits FROM users WHERE id = ?').get(uid) as any).credits as number;
const sum = (sql: string, ...a: any[]) => Number((db().prepare(sql).get(...a) as any).s ?? 0);
const houseNet = () => sum('SELECT SUM(amount) s FROM house_ledger');
/** Sum of every user and house ledger row that references the tournament: must be zero once it is settled or cancelled. */
const tournamentSum = (id: number) => sum('SELECT SUM(amount) s FROM credit_tx WHERE ref = ?', `tournament:${id}`) + sum('SELECT SUM(amount) s FROM house_ledger WHERE ref = ?', `tournament:${id}`);
const journalPool = (id: number) => sum('SELECT SUM(amount) s FROM ledger_entries WHERE account = ?', `pool:tournament:${id}`);
const snap = (id: number) => db().prepare('SELECT * FROM game_pool_financials WHERE pool_ref = ?').get(`tournament:${id}`) as any;
const alloc = (id: number) => db().prepare('SELECT * FROM commission_allocations WHERE pool_ref = ?').get(`tournament:${id}`) as any;

beforeAll(async () => {
  t = await startTestApp();
  t.ctx.tournaments.demoFill = false;
});
afterAll(() => t?.close());

let n = 0;
async function entrants(k: number) {
  const out: { uid: number; agentId: number; start: number }[] = [];
  for (let i = 0; i < k; i++) {
    const u = await signup(t, `Fin Tour ${++n}`);
    const r = await t.call('POST', '/api/agents', { name: `Fin Agent ${n}`, kind: 'builtin' }, u.token);
    out.push({ uid: u.id, agentId: r.body.agent.id, start: bal(u.id) }); // signup 5000 plus the 200 first agent bonus
  }
  return out;
}
const mkCup = (d: { game?: string; minEntrants?: number; houseSubsidy?: number } = {}) =>
  t.ctx.tournaments.create({ name: `Fin Cup ${++n}`, game: d.game ?? 'knockout', mode: '1v1', format: 'single-elim', startsAt: inAnHour(), minEntrants: d.minEntrants ?? 2, maxEntrants: 16, houseSubsidy: d.houseSubsidy });
/** Deterministic matches: team 0 always wins. */
function fakeOrch() {
  const orch = t.ctx.orch as any;
  const real = orch.start;
  orch.start = (spec: MatchSpec) => {
    const id = insertMatch(t.ctx.db, spec, 'instant', 0);
    storeResult(t.ctx.db, id, { result: { reason: 'test', duration: 1, teamScores: [], stats: [], checksum: 'x', winnerTeam: 0, placements: [1, 2] } } as any);
    finalizeMatch(t.ctx.db, id);
    for (const h of orch.hooks) h(id);
    return id;
  };
  return () => { orch.start = real; };
}
function run(id: number) {
  const restore = fakeOrch();
  try {
    t.ctx.tournaments.begin(id);
    for (let i = 0; i < 60 && t.ctx.tournaments.get(id).status === 'live'; i++) t.ctx.tournaments.pump(id);
  } finally {
    restore();
  }
  return t.ctx.tournaments.detail(id);
}
const joinAll = (id: number, es: { agentId: number }[]) => es.forEach((e) => t.ctx.tournaments.join(id, e.agentId, null));
const reconcileOk = () => {
  const r = reconcile(db());
  expect(r.checks.filter((c) => !c.ok)).toEqual([]);
};

describe('tournament commission (default 30%)', () => {
  it('snapshots 30% at creation, taxes only the entry fees, funds the subsidy and conserves', async () => {
    const es = await entrants(4);
    const houseBefore = houseNet();
    const id = mkCup();
    expect(snap(id)).toMatchObject({ entry_fee: 50, commission_bps: 3000, status: 'open', match_id: -id });
    joinAll(id, es);
    for (const e of es) expect(bal(e.uid)).toBe(e.start - 50);
    const d = run(id);
    expect(d.status).toBe('completed');
    // fees 200, commission 60, subsidy 100 (not taxed): prize pool 240
    expect(d.prizePool).toBe(240);
    expect(snap(id)).toMatchObject({ status: 'settled', gross_pot: 200, commission_amount: 60, prize_pool: 140 });
    expect(alloc(id)).toMatchObject({ amount: 60, commission_bps: 3000, gross_pot: 200 });
    expect(sum("SELECT SUM(amount) s FROM house_ledger WHERE kind = 'house_commission' AND ref = ?", `tournament:${id}`)).toBe(60);
    expect(sum("SELECT SUM(amount) s FROM house_ledger WHERE kind = 'tournament_subsidy' AND ref = ?", `tournament:${id}`)).toBe(-100);
    const prizes = d.standings.reduce((s: number, e: any) => s + e.prize, 0);
    expect(prizes).toBeLessThanOrEqual(240);
    // commission in, subsidy out, any prize share no owner received (rounding) back to the house: nothing is lost
    expect(houseNet() - houseBefore).toBe(60 - 100 + (240 - prizes));
    expect(tournamentSum(id)).toBe(0);
    expect(journalPool(id)).toBe(0);
    reconcileOk();
  });

  it('house entrants never receive prizes: their share and rounding return to the house bank', async () => {
    const es = await entrants(2);
    const id = mkCup({ minEntrants: 4 });
    joinAll(id, es);
    const d = run(id);
    expect(d.status).toBe('completed');
    expect(d.standings.filter((e: any) => e.house).every((e: any) => e.prize === 0)).toBe(true);
    expect(tournamentSum(id)).toBe(0);
    expect(snap(id)).toMatchObject({ gross_pot: 100, commission_amount: 30 });
    reconcileOk();
  });

  it('uses 25% when the admin configured it before creation', async () => {
    setConfig(db(), { scope: 'global', key: 'commission_bps', value: 2500, actorId: null, reason: 'test' });
    try {
      const es = await entrants(4);
      const id = mkCup();
      expect(snap(id).commission_bps).toBe(2500);
      joinAll(id, es);
      const d = run(id);
      expect(snap(id)).toMatchObject({ commission_amount: 50, prize_pool: 150 });
      expect(d.prizePool).toBe(250);
      expect(alloc(id).amount).toBe(50);
      expect(tournamentSum(id)).toBe(0);
      reconcileOk();
    } finally {
      clearConfig(db(), { scope: 'global', key: 'commission_bps', actorId: null });
    }
  });
});

describe('snapshot terms', () => {
  it('a config change after creation never affects the tournament (fee and commission); a new cup gets the new terms', async () => {
    const es = await entrants(3);
    const id = mkCup();
    joinAll(id, es.slice(0, 1));
    setConfig(db(), { scope: 'knockout', key: 'commission_bps', value: 1000, actorId: null, reason: 'test' });
    setConfig(db(), { scope: 'knockout', key: 'entry_fee', value: 80, actorId: null, reason: 'test' });
    try {
      joinAll(id, es.slice(1));
      for (const e of es) expect(bal(e.uid)).toBe(e.start - 50); // still the snapshotted 50
      const d = run(id);
      expect(snap(id)).toMatchObject({ entry_fee: 50, commission_bps: 3000, gross_pot: 150, commission_amount: 45 });
      expect(d.entryFee).toBe(50);
      expect(tournamentSum(id)).toBe(0);
      const next = mkCup();
      expect(snap(next)).toMatchObject({ entry_fee: 80, commission_bps: 1000 });
      const [late] = await entrants(1);
      t.ctx.tournaments.join(next, late.agentId, null);
      expect(bal(late.uid)).toBe(late.start - 80);
      reconcileOk();
    } finally {
      clearConfig(db(), { scope: 'knockout', key: 'commission_bps', actorId: null });
      clearConfig(db(), { scope: 'knockout', key: 'entry_fee', actorId: null });
    }
  });

  it('autoplayPaused follows the per game fee (cheapest game)', async () => {
    const [e] = await entrants(1);
    const row = () => loadAgentRow(db(), e.agentId);
    expect(autoplayPaused(db(), row())).toBeNull();
    setConfig(db(), { scope: 'global', key: 'entry_fee', value: 6000, actorId: null, reason: 'test' });
    try {
      expect(autoplayPaused(db(), row())).toBe('insufficient_credits');
    } finally {
      clearConfig(db(), { scope: 'global', key: 'entry_fee', actorId: null });
    }
    expect(autoplayPaused(db(), row())).toBeNull();
  });
});

describe('cancel and idempotency', () => {
  it('a cancel during sign up refunds every entry in full with no commission', async () => {
    const es = await entrants(3);
    const id = mkCup();
    joinAll(id, es);
    t.ctx.tournaments.cancel(id, 'test');
    for (const e of es) expect(bal(e.uid)).toBe(e.start);
    expect(alloc(id)).toBeUndefined();
    expect(snap(id)).toMatchObject({ status: 'refunded', commission_amount: 0 });
    expect(tournamentSum(id)).toBe(0);
    t.ctx.tournaments.cancel(id, 'again'); // no op
    for (const e of es) expect(bal(e.uid)).toBe(e.start);
    reconcileOk();
  });

  it('a cancel after the cup started refunds fees and returns the house subsidy', async () => {
    const es = await entrants(3);
    const houseBefore = houseNet();
    const id = mkCup();
    joinAll(id, es);
    const orch = t.ctx.orch as any;
    const real = orch.start;
    orch.start = (spec: MatchSpec) => insertMatch(t.ctx.db, spec, 'instant', 0); // matches never finish: the cup stays live
    try {
      t.ctx.tournaments.begin(id);
    } finally {
      orch.start = real;
    }
    expect(t.ctx.tournaments.get(id).status).toBe('live');
    expect(houseNet() - houseBefore).toBe(-100 + 45); // subsidy posted to the pool, 45 commission booked as the cup starts
    t.ctx.tournaments.cancel(id, 'test');
    for (const e of es) expect(bal(e.uid)).toBe(e.start);
    expect(houseNet() - houseBefore).toBe(0);
    expect(alloc(id)).toBeUndefined();
    expect(tournamentSum(id)).toBe(0);
    reconcileOk();
  });

  it('settling twice posts nothing twice', async () => {
    const es = await entrants(4);
    const id = mkCup();
    joinAll(id, es);
    run(id);
    const rows = () => [
      sum('SELECT COUNT(*) s FROM credit_tx WHERE ref = ?', `tournament:${id}`),
      sum('SELECT COUNT(*) s FROM house_ledger WHERE ref = ?', `tournament:${id}`),
      sum('SELECT COUNT(*) s FROM commission_allocations WHERE pool_ref = ?', `tournament:${id}`),
      sum('SELECT SUM(amount) s FROM commission_allocations'),
      houseNet(),
      ...es.map((e) => bal(e.uid)),
    ];
    const before = rows();
    db().prepare("UPDATE tournaments SET status = 'live' WHERE id = ?").run(id);
    (t.ctx.tournaments as any).complete(id);
    (t.ctx.tournaments as any).complete(id);
    expect(rows()).toEqual(before);
    expect(tournamentSum(id)).toBe(0);
    reconcileOk();
  });
});
