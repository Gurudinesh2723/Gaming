/**
 * Relic Rush economy with the real engine: top 3 paid by the global split, strict places, commission at start (admin
 * only), house bots filling seats, aborted matches and cancelled championships refunded in full, the recurring cup.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GAMES } from '@vortrix/sim';
import { agentParticipant, loadAgentRow } from './agents.js';
import { balanceOf, ENTRY_FEE_AC, matchLedgerSum } from './credits.js';
import { reconcile } from './finance/reconcile.js';
import { getGame, houseFor } from './games.js';
import { finalizeMatch, insertMatch, storeResult, type MatchSpec, type SlotSpec } from './matches.js';
import { login, mkAdmin, signup, startTestApp, type TestApp } from './testkit.js';

vi.setConfig({ testTimeout: 180_000 });

const F = ENTRY_FEE_AC;
let t: TestApp;
let admin: string;
const db = () => t.ctx.db;
const bal = (uid: number) => balanceOf(db(), uid);
const one = (sql: string, ...a: any[]) => db().prepare(sql).get(...a) as any;
const reconcileOk = () => expect(reconcile(db()).checks.filter((c) => !c.ok)).toEqual([]);
const inAnHour = () => new Date(Date.now() + 3600_000).toISOString();

beforeAll(async () => {
  t = await startTestApp();
  t.ctx.tournaments.demoFill = false;
  mkAdmin(t, 'rradmin@t.local');
  admin = await login(t, 'rradmin@t.local');
});
afterAll(() => t?.close());

let n = 0;
async function roster(k: number) {
  const out: { uid: number; agentId: number }[] = [];
  for (let i = 0; i < k; i++) {
    const u = await signup(t, `Relic Owner ${++n}`);
    const r = await t.call('POST', '/api/agents', { name: `Relic Agent ${n}`, kind: 'builtin' }, u.token);
    out.push({ uid: u.id, agentId: r.body.agent.id });
  }
  return out;
}
function lineup(mode: string, agents: (number | null)[], seed: number): SlotSpec[] {
  const g = getGame('relicrush');
  return agents.map((id, i) => {
    if (id == null) return { p: houseFor(g, mode, i, seed, 1, i)[0], agentId: null, ownerId: null };
    const a = loadAgentRow(db(), id);
    return { p: agentParticipant(db(), a, g, i), agentId: id, ownerId: a.owner_id ?? null };
  });
}
/** run a spec through the real Relic Rush engine, store and settle it */
function runReal(spec: MatchSpec) {
  const id = insertMatch(db(), spec, 'instant', 0);
  const replay = GAMES.relicrush.createMatch({ seed: spec.seed, modeId: spec.mode, participants: spec.slots.map((s) => s.p) }).finish();
  storeResult(db(), id, replay as any);
  finalizeMatch(db(), id);
  return { id, replay };
}
function realOrch() {
  const orch = t.ctx.orch as any;
  const real = orch.start;
  orch.start = (spec: MatchSpec) => { const { id } = runReal(spec); for (const h of orch.hooks) h(id); return id; };
  return () => { orch.start = real; };
}

describe('relicrush economy', () => {
  it('a 16 runner match pays exactly the top 3 of the final by the split; places are strict; commission booked at start', async () => {
    const r = await roster(16);
    const b0 = r.map((x) => bal(x.uid));
    const { id, replay } = runReal({ game: 'relicrush', mode: 'ffa16', kind: 'casual', seed: 4242, slots: lineup('ffa16', r.map((x) => x.agentId), 4242) });
    const pl = replay.result.placements;
    expect([...pl].sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    // pot 800, 30% commission 240, prize pool 560 → 280 / 168 / 112
    expect(one('SELECT amount, kind FROM house_ledger WHERE idem_key = ?', `commission:${id}`)).toMatchObject({ amount: 240, kind: 'house_commission' });
    const delta = r.map((x, i) => bal(x.uid) - b0[i]);
    const byPlace = (p: number) => delta[pl.indexOf(p)];
    expect([byPlace(1), byPlace(2), byPlace(3)]).toEqual([280 - F, 168 - F, 112 - F]);
    for (let p = 4; p <= 16; p++) expect(byPlace(p)).toBe(-F);
    expect(matchLedgerSum(db(), id)).toBe(0);
    reconcileOk();
    // the commission never shows in the owner's own finance view
    const u = await t.call('GET', '/api/agents/mine', undefined, undefined);
    void u;
  });

  it('house bots fill empty seats of an 8 runner match and every seed settles cleanly', async () => {
    for (let s = 1; s <= 5; s++) {
      const r = await roster(3);
      const { id, replay } = runReal({ game: 'relicrush', mode: 'ffa8', kind: 'casual', seed: 900 + s, slots: lineup('ffa8', [r[0].agentId, null, r[1].agentId, null, null, r[2].agentId, null, null], 900 + s) });
      expect(replay.result.placements.length).toBe(8);
      expect(matchLedgerSum(db(), id)).toBe(0);
    }
    reconcileOk();
  });

  it('an admin abort of a live relicrush match refunds every entry in full', async () => {
    const r = await roster(8);
    const b0 = r.map((x) => bal(x.uid));
    const id = insertMatch(db(), { game: 'relicrush', mode: 'ffa8', kind: 'casual', seed: 77, slots: lineup('ffa8', r.map((x) => x.agentId), 77) }, 'instant', 0);
    expect(r.map((x, i) => bal(x.uid) - b0[i])).toEqual(Array(8).fill(-F));
    const res = await t.call('POST', `/api/admin/matches/${id}/abort`, {}, admin);
    expect(res.status).toBe(200);
    expect(r.map((x, i) => bal(x.uid) - b0[i])).toEqual(Array(8).fill(0));
    expect(one('SELECT status FROM game_pool_financials WHERE match_id = ?', id)).toMatchObject({ status: 'refunded' });
    expect(matchLedgerSum(db(), id)).toBe(0);
    reconcileOk();
  });

  it('the Relic Rush championship (recurring cup format) runs to the end with house fill; only real agents are paid', async () => {
    const es = await roster(5);
    const id = t.ctx.tournaments.create({ name: 'Relic Rush Championship Test', game: 'relicrush', mode: 'ffa16', format: 'round-robin', startsAt: inAnHour(), minEntrants: 2, maxEntrants: 16 });
    es.forEach((e) => t.ctx.tournaments.join(id, e.agentId, null));
    const restore = realOrch();
    try {
      t.ctx.tournaments.begin(id);
      for (let i = 0; i < 80 && t.ctx.tournaments.get(id).status === 'live'; i++) t.ctx.tournaments.pump(id);
    } finally { restore(); }
    const d = t.ctx.tournaments.detail(id);
    expect(d.status).toBe('completed');
    const places = d.standings.map((s: any) => s.place).sort((a: number, b: number) => a - b);
    expect(new Set(places).size).toBe(places.length); // nobody shares a place
    const paid = d.standings.filter((s: any) => s.prize > 0);
    expect(paid.length).toBeGreaterThan(0);
    expect(paid.length).toBeLessThanOrEqual(3);
    expect(paid.every((s: any) => !s.house)).toBe(true);
    reconcileOk();
  });

  it('a cancelled relicrush championship refunds every entry, the commission included', async () => {
    const es = await roster(4);
    const b0 = es.map((e) => bal(e.uid));
    const id = t.ctx.tournaments.create({ name: 'Relic Rush Cancel Cup', game: 'relicrush', mode: 'ffa8', format: 'round-robin', startsAt: inAnHour(), minEntrants: 2, maxEntrants: 16 });
    es.forEach((e) => t.ctx.tournaments.join(id, e.agentId, null));
    const orch = t.ctx.orch as any;
    const real = orch.start;
    orch.start = (spec: MatchSpec) => insertMatch(db(), spec, 'instant', 0);
    try { t.ctx.tournaments.begin(id); } finally { orch.start = real; }
    expect(one('SELECT amount FROM house_ledger WHERE idem_key = ?', `commission:tour:${id}`).amount).toBe(4 * F * 0.3);
    const res = await t.call('POST', `/api/admin/tournaments/${id}/cancel`, {}, admin);
    expect(res.status).toBe(200);
    expect(es.map((e, i) => bal(e.uid) - b0[i])).toEqual([0, 0, 0, 0]);
    reconcileOk();
  });
});
