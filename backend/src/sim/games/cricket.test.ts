import { describe, expect, it } from 'vitest';
import { GAMES } from './index';
import { CricketMatch, CRICKET_MATCHUP, cricketCellValue, cricketDecide, cricketEquilibrium, cricketResolveBall } from './cricket';
import { CRICKET_FRAME_STRIDE, CRICKET_GLOBAL_FIELDS, CRICKET_GLOBAL_OFFSET, CricketGlobal, DELIVERIES, SHOTS, type CricketPresetId, type Delivery } from './cricket/types';
import { houseLineup, play } from './test-helpers';
import { mulberry32 } from '../rng';
import type { Participant } from './types';

const G = GAMES.cricket;
function lineup(presets: string[] = [], ext: number[] = []): Participant[] {
  return [0, 1].map((i) => ({
    id: `p${i}`, name: `P${i}`, ownerName: 'o', team: i, kind: ext.includes(i) ? 'external' : 'builtin',
    loadout: G.defaultLoadout(), strategy: G.defaultStrategy(presets[i] ?? 'tactician'),
  }));
}

describe('cricket matchup table', () => {
  it('every row is a probability distribution', () => {
    for (const d of DELIVERIES) for (const s of SHOTS) {
      const p = CRICKET_MATCHUP[d][s];
      expect(p.reduce((a, b) => a + b, 0)).toBe(100);
      expect(p.every((x) => x >= 0)).toBe(true);
    }
  });
  it('no pure shot or delivery dominates (each is beaten by some reply)', () => {
    for (const L of [3, 6, 10]) {
      const eq = cricketEquilibrium(L, 4000);
      // the batter's best pure shot guarantees clearly less than the equilibrium value
      const shotGuarantee = Math.max(...SHOTS.map((s) => Math.min(...DELIVERIES.map((d) => cricketCellValue(d, s, L)))));
      expect(shotGuarantee).toBeLessThan(eq.value - (L === 6 ? 0.3 : 0.03));
      // and every pure delivery concedes clearly more than the equilibrium value against the best reply
      for (const d of DELIVERIES) expect(Math.max(...SHOTS.map((s) => cricketCellValue(d, s, L)))).toBeGreaterThan(eq.value + 0.1);
      // mixed strategies matter: the batter mixes at least 3 shots, the bowler at least 2 deliveries
      expect(eq.bat.filter((x) => x > 0.05).length).toBeGreaterThanOrEqual(3);
      expect(eq.bowl.filter((x) => x > 0.05).length).toBeGreaterThanOrEqual(2);
    }
    // when a wicket is very costly the safe shots take over
    const safe = cricketEquilibrium(25, 4000);
    expect(safe.bat[0] + safe.bat[1]).toBeGreaterThan(0.8);
  });
  it('ball resolution follows the table over many balls (light randomness)', () => {
    const rng = mulberry32(5);
    const n = 20000;
    let runs = 0, wk = 0;
    for (let i = 0; i < n; i++) { const r = cricketResolveBall('bouncer', 'loft', rng); runs += r.runs; if (r.wicket) wk++; }
    expect(runs / n).toBeGreaterThan(1.9); expect(runs / n).toBeLessThan(2.15);
    expect(wk / n).toBeGreaterThan(0.1); expect(wk / n).toBeLessThan(0.14);
  });
  it('a predictable batter gets punished by the pattern reader', () => {
    // a batter that always lofts vs the reader bowler, over many balls
    const rng = mulberry32(1);
    let runs = 0, wk = 0, readerRuns = 0, readerWk = 0;
    for (let k = 0; k < 400; k++) {
      const hist: string[] = [];
      for (let b = 0; b < 12; b++) {
        const v = { role: 'bowling' as const, ballsLeft: 12 - b, wicketsLeft: 3, needed: null, oppRecent: hist.slice(-12), myRecent: [], superBall: false };
        const d = cricketDecide('reader', v, rng) as Delivery;
        const r = cricketResolveBall(d, 'loft', rng);
        if (b >= 4) { readerRuns += r.runs; if (r.wicket) readerWk++; }
        hist.push('loft');
        const r2 = cricketResolveBall(DELIVERIES[b % 5], 'loft', rng);
        if (b >= 4) { runs += r2.runs; if (r2.wicket) wk++; }
      }
    }
    // value with a wicket worth 6 runs is much worse against the reader than against a rotating bowler
    expect(readerRuns - 6 * readerWk).toBeLessThan(runs - 6 * wk - 300);
  });
});

describe('cricket matches', () => {
  it('is deterministic and every mode completes with sane results', () => {
    for (const mode of G.modes) for (let s = 1; s <= 25; s++) {
      const ps = houseLineup(G, mode.id, s);
      const a = play(G.createMatch({ seed: s, modeId: mode.id, participants: ps }));
      const b = play(G.createMatch({ seed: s, modeId: mode.id, participants: ps }));
      expect(a.result.checksum).toBe(b.result.checksum);
      expect(a.frames.every((f) => f.length === 2 * CRICKET_FRAME_STRIDE + CRICKET_GLOBAL_FIELDS && f.every(Number.isFinite))).toBe(true);
      const st = a.result.stats;
      const balls = mode.id === '1over' ? 6 : 12;
      for (const x of st) { expect(x.ballsFaced).toBeLessThanOrEqual(balls); expect(x.wicketsLost).toBeLessThanOrEqual(mode.id === '1over' ? 2 : 3); }
      expect(['chased', 'defended', 'super_ball', 'tied']).toContain(a.result.reason);
      if (a.result.reason === 'chased' || a.result.reason === 'defended') {
        const w = a.result.placements.indexOf(1);
        expect(Number(st[w].runs)).toBeGreaterThan(Number(st[1 - w].runs));
      }
      if (a.result.reason === 'tied') expect(a.result.winnerTeam).toBeNull();
      // ball events: outcome runs add up to the scoreboard
      const ballsEv = a.events.filter((e) => e.type === 'ball' && (e.innings as number) <= 2);
      expect(ballsEv.reduce((acc, e) => acc + (e.runs as number), 0)).toBe(Number(st[0].runs) + Number(st[1].runs));
    }
  });
  it('the toss winner bats first and the chase stops when the target is reached', () => {
    for (let s = 1; s <= 40; s++) {
      const r = play(G.createMatch({ seed: s, modeId: '2over', participants: lineup(['slogger', 'slogger']) }));
      const toss = r.events.find((e) => e.type === 'toss')!;
      const first = r.events.find((e) => e.type === 'innings_start')!;
      expect(first.batter).toBe(toss.bats);
      if (r.result.reason === 'chased') {
        const end2 = r.events.find((e) => e.type === 'innings_end' && e.innings === 2)!;
        expect(end2.reason).toBe('chased');
        const target = (r.events.find((e) => e.type === 'innings_start' && e.innings === 2)!.target) as number;
        expect(end2.runs as number).toBeGreaterThanOrEqual(target);
        expect((end2.runs as number) - target).toBeLessThan(6);
      }
    }
  });
  it('ties go to super balls and can end drawn', () => {
    let supers = 0;
    for (let s = 1; s <= 400 && supers < 3; s++) {
      const r = play(G.createMatch({ seed: s, modeId: '1over', participants: houseLineup(G, '1over', s) }));
      if (r.events.some((e) => e.type === 'super_start')) {
        supers++;
        expect(['super_ball', 'tied']).toContain(r.result.reason);
        expect(r.frames.some((f) => f[CRICKET_GLOBAL_OFFSET + CricketGlobal.Innings] >= 3)).toBe(true);
      }
    }
    expect(supers).toBeGreaterThan(0);
  });
  it('strategies differ', () => {
    const sums = new Set<string>();
    for (const p of ['tactician', 'slogger', 'accumulator', 'reader', 'death'] as CricketPresetId[]) sums.add(play(G.createMatch({ seed: 9, modeId: '2over', participants: lineup([p, 'tactician']) })).result.checksum);
    expect(sums.size).toBeGreaterThanOrEqual(4);
    // sloggers hit more sixes and lose more wickets than accumulators over many matches
    const agg = (preset: string) => {
      let sixes = 0, wk = 0;
      for (let s = 1; s <= 60; s++) { const r = play(G.createMatch({ seed: s, modeId: '2over', participants: lineup([preset, 'tactician']) })); sixes += r.result.stats[0].sixes as number; wk += r.result.stats[0].wicketsLost as number; }
      return { sixes, wk };
    };
    const sl = agg('slogger'), ac = agg('accumulator');
    expect(sl.sixes).toBeGreaterThan(ac.sixes);
    expect(sl.wk).toBeGreaterThan(ac.wk);
  });
  it('validates actions by role and rejects bad ones', () => {
    const m = G.createMatch({ seed: 3, modeId: '2over', participants: lineup([], [0, 1]) }) as CricketMatch;
    m.advance();
    const bat = m.roleOf(0) === 'batting' ? 0 : 1, bowl = 1 - bat;
    expect(m.legalActions(bat).field).toBe('shot');
    expect(m.legalActions(bowl).field).toBe('delivery');
    expect(m.submit(bat, { delivery: 'yorker' })).toMatchObject({ ok: false, error: expect.stringContaining('batting') });
    expect(m.submit(bowl, { shot: 'loft' })).toMatchObject({ ok: false, error: expect.stringContaining('bowling') });
    expect(m.submit(bat, { shot: 'reverse_sweep' })).toMatchObject({ ok: false });
    expect(m.submit(bat, { shot: 'loft', extra: 1 })).toMatchObject({ ok: false });
    expect(m.submit(bat, {})).toMatchObject({ ok: false });
    expect(m.submit(bat, 'loft')).toEqual({ ok: true });
    expect(m.submit(bowl, { delivery: 'yorker' })).toEqual({ ok: true });
    m.closeWindow();
    const ball = m.drainEvents().find((e) => e.type === 'ball')!;
    expect(ball.shot).toBe('loft'); expect(ball.delivery).toBe('yorker');
    const o = m.observe(bowl);
    expect((o.opponent_recent as string[])).toEqual(['loft']);
  });
  it('missed windows use the fallback preset and hidden choices are not in observations before the ball', () => {
    const r = play(G.createMatch({ seed: 5, modeId: '1over', participants: lineup(['reader', 'death'], [0, 1]) }));
    expect(r.windows.every((w) => w.fallback.length === 2)).toBe(true);
    const m = G.createMatch({ seed: 5, modeId: '1over', participants: lineup([], [0, 1]) });
    m.advance();
    m.submit(0, m.legalActions(0).example);
    const s = JSON.stringify(m.observe(1));
    expect(s).not.toContain('"pending"');
    expect((m.observe(1).opponent_recent as string[]).length).toBe(0);
  });
});
