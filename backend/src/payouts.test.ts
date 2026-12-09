/**
 * Match payout rule (owner decisions, Nov 2026): fixed 50 AC entry per agent; 1v1 and 2 to 4 players → 1st place takes the
 * whole prize pool; free for all with 5+ players → only the top 3, by the admin's global split (default 50 / 30 / 20);
 * teams → winners split; draws → full refund; places are never shared (ties are evaluated into a strict order).
 * Pure table tests for computePayouts + real engine matches settled through finalizeMatch (owners credited in the DB).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000 }); // real engine matches; the shared dev machine can be slow
import { agentParticipant, loadAgentRow } from './agents.js';
import { computePayouts, ENTRY_FEE_AC, houseBalance, matchLedgerSum, PODIUM_MIN_PLAYERS } from './credits.js';
import { allGames, getGame, houseFor, isPlayable } from './games.js';
import { finalizeMatch, insertMatch, markFailed, participantsOf, storeResult, type SlotSpec } from './matches.js';
import { commissionOf, DEFAULT_COMMISSION_BPS } from './finance/config.js';
import { signup, startTestApp, type TestApp } from './testkit.js';

const F = ENTRY_FEE_AC;
const solo = (places: number[], winnerTeam: number | null = places.indexOf(Math.min(...places))) =>
  computePayouts({ slots: places.map((p, i) => ({ slot: i, team: i, place: p, stake: F })), winnerTeam, players: places.length, teamMode: false });
const amounts = (r: ReturnType<typeof computePayouts>) => r?.map((l) => l.amount) ?? null;

describe('computePayouts: the table for 2 to 10 players', () => {
  // N players, distinct places 1..N: what each place receives back from the pot
  const TABLE: Record<number, number[]> = {
    2: [100, 0],
    3: [150, 0, 0],
    4: [200, 0, 0, 0],
    5: [125, 75, 50, 0, 0],
    6: [150, 90, 60, 0, 0, 0],
    7: [175, 105, 70, 0, 0, 0, 0],
    8: [200, 120, 80, 0, 0, 0, 0, 0],
    9: [225, 135, 90, 0, 0, 0, 0, 0, 0],
    10: [250, 150, 100, 0, 0, 0, 0, 0, 0, 0],
  };
  for (let n = 2; n <= 10; n++) {
    it(`${n} players`, () => {
      expect(F).toBe(50);
      const places = Array.from({ length: n }, (_, i) => i + 1);
      const r = solo(places);
      expect(amounts(r)).toEqual(TABLE[n]);
      expect(r!.reduce((s, l) => s + l.amount, 0)).toBe(n * F); // pot paid out exactly
      expect(r!.map((l) => l.place)).toEqual(places);
      // slot order does not matter: shuffle who finished where
      const rev = [...places].reverse();
      expect(amounts(solo(rev))).toEqual([...TABLE[n]].reverse());
      expect(n >= PODIUM_MIN_PLAYERS ? 3 : 1).toBe(TABLE[n].filter((x) => x > 0).length);
    });
  }
});

describe('computePayouts: ties, rounding, draws, teams', () => {
  const scored = (places: number[], scores: number[], winnerTeam = places.indexOf(Math.min(...places)), seed = 's') =>
    computePayouts({ slots: places.map((p, i) => ({ slot: i, team: i, place: p, stake: F, score: scores[i] })), winnerTeam, players: places.length, teamMode: false, drawSeed: seed });
  it('places are never shared: a tie is evaluated by score, the winner keeps 1st, and nobody gets a split share', () => {
    // 6 players, two tied for 2nd: the higher score takes 2nd (90), the other 3rd (60)
    expect(amounts(scored([1, 2, 2, 4, 5, 6], [9, 3, 7, 0, 0, 0]))).toEqual([150, 60, 90, 0, 0, 0]);
    expect(scored([1, 2, 2, 4, 5, 6], [9, 3, 7, 0, 0, 0])!.map((l) => l.place)).toEqual([1, 3, 2, 4, 5, 6]);
    // tie for 1st in a 6 player field: the game's declared winner (team 1) keeps 1st
    expect(amounts(scored([1, 1, 3, 4, 5, 6], [5, 5, 4, 3, 2, 1], 1))).toEqual([90, 150, 60, 0, 0, 0]);
    // tie for 3rd: 3rd goes to one of them in full, 4th gets nothing
    expect(amounts(scored([1, 2, 3, 3, 5, 6], [0, 0, 1, 2, 0, 0]))).toEqual([150, 90, 0, 60, 0, 0]);
    // 2 to 4 players: a tie for 1st still has exactly one winner, who takes the whole pot
    expect(amounts(solo([1, 1, 3, 4], 0))).toEqual([200, 0, 0, 0]);
    expect(amounts(solo([1, 1, 3], 0))).toEqual([150, 0, 0]);
  });
  it('equal scores fall to a verifiable draw: deterministic for a match, and either side can win it', () => {
    const a = scored([1, 2, 2, 2, 5, 6], [0, 0, 0, 0, 0, 0], 0, 'match 7');
    expect(scored([1, 2, 2, 2, 5, 6], [0, 0, 0, 0, 0, 0], 0, 'match 7')).toEqual(a); // same key, same order
    expect(amounts(a)!.slice(1, 4).sort((x, y) => y - x)).toEqual([90, 60, 0]); // one 2nd, one 3rd, one unpaid
    const seconds = new Set(Array.from({ length: 40 }, (_, k) => scored([1, 2, 2, 5, 6, 7], [0, 0, 0, 0, 0, 0], 0, `m${k}`)!.find((l) => l.place === 2)!.slot));
    expect([...seconds].sort()).toEqual([1, 2]); // the draw is not biased to a slot
  });
  it('the admin split is used for 5+ players; 1v1 and up to 4 players stay winner takes all', () => {
    const split = (places: number[], sp: number[]) => amounts(computePayouts({ slots: places.map((p, i) => ({ slot: i, team: i, place: p, stake: F })), winnerTeam: 0, players: places.length, teamMode: false, split: sp }));
    expect(split([1, 2, 3, 4, 5, 6], [0.6, 0.25, 0.15])).toEqual([180, 75, 45, 0, 0, 0]);
    expect(split([1, 2, 3, 4], [0.6, 0.25, 0.15])).toEqual([200, 0, 0, 0]);
    expect(split([1, 2], [0.6, 0.25, 0.15])).toEqual([100, 0]);
  });
  it('uneven splits round down; the remainder goes to 1st; the pot is always paid exactly', () => {
    // 5 players, three tied for 3rd: one of them takes 3rd (50), the other two nothing
    const r = solo([1, 2, 3, 3, 3]);
    expect(amounts(r)!.slice(0, 2)).toEqual([125, 75]);
    expect(amounts(r)!.slice(2).sort((x, y) => y - x)).toEqual([50, 0, 0]);
    expect(r!.reduce((s, l) => s + l.amount, 0)).toBe(250);
    // odd stakes (fee override) still conserve the pot
    const odd = computePayouts({ slots: Array.from({ length: 7 }, (_, i) => ({ slot: i, team: i, place: i + 1, stake: 33 })), winnerTeam: 0, players: 7, teamMode: false })!;
    expect(odd.reduce((s, l) => s + l.amount, 0)).toBe(231);
    expect(odd.map((l) => l.amount)).toEqual([116, 69, 46, 0, 0, 0, 0]);
  });
  it('draws refund: winnerTeam null, or every player shares 1st', () => {
    expect(solo([1, 2], null)).toBeNull();
    expect(solo([1, 1, 1, 1, 1, 1], 0)).toBeNull();
    expect(solo([1, 1], 0)).toBeNull();
  });
  it('missing placements fall back to winnerTeam (winner 1st, everyone else shares 2nd)', () => {
    const r = computePayouts({ slots: [0, 1].map((i) => ({ slot: i, team: i, place: null, stake: F })), winnerTeam: 1, players: 2, teamMode: false });
    expect(amounts(r)).toEqual([0, 100]);
  });
  it('team modes: the winning team splits the whole pot, whatever the player count', () => {
    const team = (teams: number[], winnerTeam: number | null) =>
      amounts(computePayouts({ slots: teams.map((tm, i) => ({ slot: i, team: tm, place: tm === winnerTeam ? 1 : 2, stake: F })), winnerTeam, players: teams.length, teamMode: true }));
    expect(team([0, 0, 1, 1], 0)).toEqual([100, 100, 0, 0]); // 2v2
    expect(team([0, 0, 0, 1, 1, 1], 1)).toEqual([0, 0, 0, 100, 100, 100]); // 3v3
    expect(team([0, 0, 0, 0, 0, 1, 1, 1, 1, 1], 0)).toEqual([100, 100, 100, 100, 100, 0, 0, 0, 0, 0]); // 5v5: no podium split
    expect(team([0, 0, 1, 1], null)).toBeNull();
  });
});

// ---------------------------------------------------------------- settlement through finalizeMatch (DB)
/**
 * Since the platform commission (default 30%, owner decision) the DB settlement pays pot minus floor(pot * 30%) through the same
 * computePayouts rule, and a refund (draw, abort) pays no commission. `rake` mirrors that for the expectations below.
 */
const rake = (input: Parameters<typeof computePayouts>[0]) => {
  if (computePayouts(input) === null) return { lines: null, commission: 0 };
  const gross = input.slots.reduce((a, x) => a + x.stake, 0);
  const commission = commissionOf(gross, DEFAULT_COMMISSION_BPS);
  return { lines: computePayouts({ ...input, pot: gross - commission })!, commission };
};
/** The tie draw key settlement uses for a stored result. */
const seedOf = (id: number, checksum = 'x') => `${id}:${checksum}`;
let t: TestApp;
const bal = (uid: number) => (t.ctx.db.prepare('SELECT credits FROM users WHERE id = ?').get(uid) as any).credits as number;
const ledgerSum = (uid: number) => (t.ctx.db.prepare('SELECT COALESCE(SUM(amount),0) s FROM credit_tx WHERE user_id = ?').get(uid) as any).s as number;

beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t?.close());

async function roster(n: number, tag: string) {
  const out: { uid: number; agentId: number }[] = [];
  for (let i = 0; i < n; i++) {
    const u = await signup(t, `${tag} Owner ${i}`);
    const r = await t.call('POST', '/api/agents', { name: `${tag} Agent ${i}`, kind: 'builtin' }, u.token);
    out.push({ uid: u.id, agentId: r.body.agent.id });
  }
  return out;
}

function lineup(game: string, mode: string, agents: (number | null)[], perTeam = 1): SlotSpec[] {
  const g = getGame(game);
  return agents.map((id, i) => {
    const team = Math.floor(i / perTeam);
    if (id == null) return { p: houseFor(g, mode, team, 11, 1, i)[0], agentId: null, ownerId: null };
    const a = loadAgentRow(t.ctx.db, id);
    return { p: agentParticipant(t.ctx.db, a, g, team), agentId: id, ownerId: a.owner_id ?? null };
  });
}

/** Store a result with the given placements and finalize (twice: the second must be a no-op). */
function settle(id: number, placements: number[], winnerTeam: number | null) {
  storeResult(t.ctx.db, id, { result: { winnerTeam, placements, teamScores: [], reason: 'test', duration: 1, stats: [], checksum: 'x' } } as any);
  const a = finalizeMatch(t.ctx.db, id);
  const b = finalizeMatch(t.ctx.db, id);
  expect(a.applied).toBe(true);
  expect(b.applied).toBe(false);
  return a;
}

describe('settlement through finalizeMatch', () => {
  it('N = 2..10 synthetic free for all lobbies: balances, memos, credit_delta, house bank, ledger sum 0, idempotent', async () => {
    const r = await roster(9, 'Pay');
    for (let n = 2; n <= 10; n++) {
      // n players: the first n-1 are real agents of distinct owners, the last seat is a house bot
      const agents = [...r.slice(0, n - 1).map((x) => x.agentId), null];
      const before = r.map((x) => bal(x.uid));
      const h0 = houseBalance(t.ctx.db);
      const id = insertMatch(t.ctx.db, { game: 'smash', mode: 'ffa6', kind: 'casual', seed: n, slots: lineup('smash', 'ffa6', agents) }, 'instant', 0);
      // finishing order: slot k finishes (k+1)th, except the house bot wins
      const placements = agents.map((_, k) => (k === n - 1 ? 1 : k + 2));
      settle(id, placements, n - 1);
      const { lines: expected, commission } = rake({ slots: agents.map((_, k) => ({ slot: k, team: k, place: placements[k], stake: F })), winnerTeam: n - 1, players: n, teamMode: false, drawSeed: seedOf(id) });
      if (!expected) throw new Error('unexpected refund');
      for (let k = 0; k < n - 1; k++) expect(bal(r[k].uid) - before[k]).toBe(expected[k].amount - F);
      expect(houseBalance(t.ctx.db) - h0).toBe(expected[n - 1].amount - F + commission);
      expect(matchLedgerSum(t.ctx.db, id)).toBe(0);
      const deltas = participantsOf(t.ctx.db, id).map((p) => p.credit_delta);
      expect(deltas).toEqual(expected.map((l) => l.amount - F));
      // ledger memos read clearly
      const memos = (t.ctx.db.prepare('SELECT memo FROM credit_tx WHERE ref = ? ORDER BY id').all(`match:${id}`) as any[]).map((m) => m.memo.split(' · ')[0]);
      const paid = expected.filter((l, k) => k < n - 1 && l.amount > 0).map((l) => `${['1st', '2nd', '3rd'][l.place - 1]} place`);
      expect(memos).toEqual([...Array(n - 1).fill('Entry'), ...paid]);
    }
    for (const x of r) expect(ledgerSum(x.uid)).toBe(bal(x.uid));
  }, 60_000);

  it('ties and draws through the DB; aborted matches refund exactly; double settle never pays twice', async () => {
    const r = await roster(6, 'Tie');
    const ids = r.map((x) => x.agentId);
    const b0 = r.map((x) => bal(x.uid));
    const id = insertMatch(t.ctx.db, { game: 'smash', mode: 'ffa6', kind: 'ranked', seed: 3, slots: lineup('smash', 'ffa6', ids) }, 'instant', 0);
    settle(id, [1, 2, 2, 4, 5, 6], 0);
    // pot 300, 30% commission 90, prize 210: 1st 105, then the tie for 2nd is evaluated: one gets 2nd (63), the other 3rd (42)
    const got = r.map((x, i) => bal(x.uid) - b0[i]);
    expect(got[0]).toBe(55);
    expect([got[1], got[2]].sort((a, b) => b - a)).toEqual([13, -8]);
    expect(got.slice(3)).toEqual([-50, -50, -50]);
    expect(matchLedgerSum(t.ctx.db, id)).toBe(0);
    // draw
    const b1 = r.map((x) => bal(x.uid));
    const d = insertMatch(t.ctx.db, { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 4, slots: lineup('smash', 'ffa6', ids) }, 'instant', 0);
    settle(d, [1, 1, 1, 1, 1, 1], null);
    expect(r.map((x, i) => bal(x.uid) - b1[i])).toEqual([0, 0, 0, 0, 0, 0]);
    expect((t.ctx.db.prepare("SELECT memo FROM credit_tx WHERE idem_key = ?").get(`refund:${d}:${ids[0]}`) as any).memo).toBe(`Refund · Smash ffa6 · match #${d}`);
    // aborted
    const ab = insertMatch(t.ctx.db, { game: 'smash', mode: 'ffa6', kind: 'challenge', seed: 5, slots: lineup('smash', 'ffa6', ids) }, 'instant', 0);
    markFailed(t.ctx.db, ab, 'test');
    markFailed(t.ctx.db, ab, 'test again');
    expect(r.map((x, i) => bal(x.uid) - b1[i])).toEqual([0, 0, 0, 0, 0, 0]);
    expect(matchLedgerSum(t.ctx.db, ab)).toBe(0);
  }, 60_000);

  it('team mode (2v2) through the DB: winners split, losers pay', async () => {
    const r = await roster(3, 'Duo');
    const b0 = r.map((x) => bal(x.uid));
    const id = insertMatch(t.ctx.db, { game: 'smash', mode: '2v2', kind: 'casual', seed: 9, slots: lineup('smash', '2v2', [r[0].agentId, r[1].agentId, r[2].agentId, null], 2) }, 'instant', 0);
    settle(id, [1, 1, 2, 2], 0);
    expect(r.map((x, i) => bal(x.uid) - b0[i])).toEqual([20, 20, -50]); // pot 200, commission 60, the winning team splits 140
    expect(matchLedgerSum(t.ctx.db, id)).toBe(0);
  }, 60_000);

  it('real engine matches in every registered game: owners credited exactly per computePayouts', async () => {
    const r = await roster(10, 'Real');
    const ran: string[] = [];
    for (const g of allGames().filter(isPlayable)) {
      const solos = g.modes.filter((m) => m.perTeam === 1);
      const picks = [solos.find((m) => m.teams === 2), [...solos].sort((a, b) => b.teams - a.teams)[0], g.modes.find((m) => m.perTeam > 1)].filter((m, i, a) => m && a.indexOf(m) === i);
      for (const m of picks as NonNullable<(typeof picks)[number]>[]) {
        const n = m.teams * m.perTeam;
        if (n > r.length + 1) continue;
        const agents = [...r.slice(0, n - 1).map((x) => x.agentId), null];
        const before = r.map((x) => bal(x.uid));
        const h0 = houseBalance(t.ctx.db);
        const slots = lineup(g.id, m.id, agents, m.perTeam);
        let id: number;
        try {
          id = t.ctx.orch.start({ game: g.id, mode: m.id, kind: 'casual', seed: 1234 + n, slots }, { prefer: 'instant' });
        } catch {
          id = (t.ctx.db.prepare('SELECT MAX(id) id FROM matches').get() as any).id; // engine threw: the match is marked failed and refunded
        }
        const row = t.ctx.db.prepare('SELECT status, result, finalized FROM matches WHERE id = ?').get(id) as any;
        const parts = participantsOf(t.ctx.db, id);
        const res = row.result ? JSON.parse(row.result) : null;
        const rk = row.status === 'done'
          ? rake({ slots: parts.map((p) => ({ slot: p.slot, team: p.team, place: res.placements?.[p.slot], stake: F, score: Number(res.teamScores?.[p.team]) })), winnerTeam: res.winnerTeam ?? null, players: n, teamMode: m.perTeam > 1, winnerTakesAll: !!g.winnerTakesAll, drawSeed: seedOf(id, res.checksum) })
          : { lines: null, commission: 0 };
        const lines = rk.lines;
        const back = (slot: number) => (lines ? lines.find((l) => l.slot === slot)!.amount : F);
        for (const p of parts) {
          if (!p.agent_id) continue;
          const k = r.findIndex((x) => x.agentId === p.agent_id);
          expect(bal(r[k].uid) - before[k], `${g.id} ${m.id} slot ${p.slot}`).toBe(back(p.slot) - F);
        }
        const houseSlots = parts.filter((p) => !p.agent_id);
        expect(houseBalance(t.ctx.db) - h0).toBe(houseSlots.reduce((s, p) => s + back(p.slot) - F, 0) + rk.commission);
        expect(matchLedgerSum(t.ctx.db, id)).toBe(0);
        ran.push(`${g.id}:${m.id}:${row.status}`);
      }
    }
    expect(ran.length).toBeGreaterThan(0);
    for (const x of r) expect(ledgerSum(x.uid)).toBe(bal(x.uid));
  }, 240_000);
});
