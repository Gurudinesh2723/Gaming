import { describe, expect, it } from 'vitest';
import { GAMES } from './index';
import { KNOCKOUT_FRAME_STRIDE, KNOCKOUT_GLOBAL_OFFSET, KnockoutAnim, KnockoutField, KnockoutGlobal } from './knockout/types';
import { play } from './test-helpers';
import type { GameReplay, Participant } from './types';

const g = GAMES.knockout;
const boxer = (preset: string, team: number, frame?: string): Participant => ({
  id: `${preset}-${team}`, name: `${preset} ${team}`, ownerName: 't', team, kind: 'builtin',
  loadout: g.defaultLoadout(frame ?? (preset === 'adaptive' ? 'counterpuncher' : preset)), strategy: { preset },
});
const fight = (seed: number, a: Participant, b: Participant): GameReplay => play(g.createMatch({ seed, modeId: '1v1', participants: [a, b] }));
const PRESETS = ['slugger', 'outboxer', 'counterpuncher', 'swarmer', 'adaptive'];

describe('knockout: actions & observation', () => {
  it('validates moves and targets', () => {
    const m = g.createMatch({ seed: 2, modeId: '1v1', participants: [boxer('slugger', 0), boxer('outboxer', 1)] });
    m.advance();
    const err = (a: unknown) => { const r = m.submit(0, a); return r.ok ? '' : r.error; };
    expect(err({ move: 'kick' })).toMatch(/move must be one of/);
    expect(err({ move: 'jab', target: 'legs' })).toMatch(/head.*body/);
    expect(err({ move: 'jab', power: 3 })).toMatch(/unknown field/);
    expect(err({})).toMatch(/move/);
    expect(m.submit(0, { move: 'hook', target: 'body' })).toEqual({ ok: true });
    expect(m.submit(0, 'block')).toEqual({ ok: true }); // string shorthand
    expect(m.submit(1, { move: 'uppercut' })).toEqual({ ok: true });
    m.closeWindow();
    const o = m.observe(0) as any;
    expect(o.you.lastMoves).toEqual([{ move: 'block' }]);
    expect(o.opponent.lastMoves).toEqual([{ move: 'uppercut', target: 'head' }]);
    expect(o.round).toBe(1);
    expect(o.exchange).toBe(2);
    expect(o.lastExchange.yourMove).toEqual({ move: 'block' });
  });

  it('observation keeps the last 6 opponent moves', () => {
    const m = g.createMatch({ seed: 3, modeId: '1v1', participants: [boxer('swarmer', 0), boxer('outboxer', 1)] });
    for (let i = 0; i < 9 && !m.done; i++) { m.advance(); m.submit(1, { move: 'jab' }); m.closeWindow(); }
    const o = m.observe(0) as any;
    if (!m.done) expect(o.opponent.lastMoves).toHaveLength(6);
  });
});

describe('knockout: replay & scoring', () => {
  it('frames animate exchanges and scorecards follow the 10-point must system', () => {
    const r = fight(77, boxer('outboxer', 0), boxer('counterpuncher', 1));
    const anims = new Set<number>();
    for (const f of r.frames) for (let i = 0; i < 2; i++) {
      const o = i * KNOCKOUT_FRAME_STRIDE;
      anims.add(f[o + KnockoutField.AnimState]);
      expect(f[o + KnockoutField.AnimState]).toBeLessThanOrEqual(KnockoutAnim.Stagger);
      expect([0, 1]).toContain(f[o + KnockoutField.KnockedDown]);
      expect(f[o + KnockoutField.Health]).toBeGreaterThanOrEqual(0);
      expect(f[o + KnockoutField.Health]).toBeLessThanOrEqual(1);
      expect(f[o + KnockoutField.AnimProgress]).toBeGreaterThanOrEqual(0);
      expect(f[o + KnockoutField.AnimProgress]).toBeLessThanOrEqual(1);
    }
    expect(anims.has(KnockoutAnim.Jab)).toBe(true);
    expect(anims.has(KnockoutAnim.Block) || anims.has(KnockoutAnim.Dodge)).toBe(true);
    const ex = r.events.filter((e) => e.type === 'exchange');
    expect(ex.length).toBeGreaterThan(5);
    for (const e of ex) { expect((e.moves as unknown[]).length).toBe(2); expect(e.impactT as number).toBeGreaterThan(e.t); }
    const ends = r.events.filter((e) => e.type === 'round_end');
    for (const e of ends) { const s = e.scores as number[]; expect(Math.max(...s)).toBe(10); expect(Math.min(...s)).toBeGreaterThanOrEqual(7); }
    const last = r.frames[r.frames.length - 1];
    expect(last[KNOCKOUT_GLOBAL_OFFSET + KnockoutGlobal.Round]).toBeGreaterThanOrEqual(1);
    expect(['KO', 'TKO', 'decision', 'draw']).toContain(r.result.reason);
    if (r.result.reason === 'decision') expect(ends.length).toBe(3);
    // duration ≈ intro + exchanges*2 + breaks (+ counts)
    expect(r.result.duration).toBeGreaterThan(ex.length * 2);
  });

  it('produces KOs, TKOs and decisions in plausible ratios', () => {
    const tally: Record<string, number> = {};
    let n = 0, knockdowns = 0;
    for (let s = 1; s <= 80; s++) {
      const r = play(g.createMatch({ seed: s, modeId: '1v1', participants: [...g.houseParticipants('1v1', 0, s), ...g.houseParticipants('1v1', 1, s + 500)] }));
      tally[r.result.reason] = (tally[r.result.reason] ?? 0) + 1; n++;
      knockdowns += r.events.filter((e) => e.type === 'knockdown').length;
    }
    const stoppage = ((tally.KO ?? 0) + (tally.TKO ?? 0)) / n;
    expect(stoppage).toBeGreaterThan(0.2);
    expect(stoppage).toBeLessThan(0.7);
    expect((tally.decision ?? 0) / n).toBeGreaterThan(0.25);
    expect((tally.draw ?? 0) / n).toBeLessThan(0.1);
    expect(tally.KO ?? 0).toBeGreaterThan(0);
    expect(knockdowns / n).toBeGreaterThan(0.5);
  });

  it('strategies differ: sluggers throw more hooks, out-boxers win more on points', () => {
    const agg: Record<string, { hooks: number; jabs: number; wins: number; pts: number }> = {};
    for (const p of PRESETS) agg[p] = { hooks: 0, jabs: 0, wins: 0, pts: 0 };
    for (let s = 1; s <= 6; s++) for (const a of PRESETS) for (const b of PRESETS) {
      if (a === b) continue;
      const r = fight(s * 100 + PRESETS.indexOf(a) * 10 + PRESETS.indexOf(b), boxer(a, 0), boxer(b, 1));
      for (const [i, p] of [[0, a], [1, b]] as const) {
        agg[p].hooks += r.result.stats[i].hooks as number; agg[p].jabs += r.result.stats[i].jabs as number;
        if (r.result.winnerTeam === i) { agg[p].wins++; if (r.result.reason === 'decision') agg[p].pts++; }
      }
    }
    expect(agg.slugger.hooks).toBeGreaterThan(agg.outboxer.hooks * 2);
    expect(agg.outboxer.jabs).toBeGreaterThan(agg.slugger.jabs * 2);
    const ptsShare = (p: string) => agg[p].pts / Math.max(1, agg[p].wins);
    expect(ptsShare('outboxer')).toBeGreaterThan(ptsShare('slugger'));
    expect(agg.outboxer.pts).toBeGreaterThan(agg.slugger.pts);
  });

  it('adaptive punishes a predictable opponent', () => {
    let adaptiveWins = 0, losses = 0;
    for (let s = 1; s <= 12; s++) {
      const ext = { ...boxer('slugger', 0), kind: 'external' as const };
      const r = play(g.createMatch({ seed: s, modeId: '1v1', participants: [ext, boxer('adaptive', 1)] }), () => ({ move: 'hook', target: 'head' }), [0]);
      if (r.result.winnerTeam === 1) adaptiveWins++; else if (r.result.winnerTeam === 0) losses++;
    }
    expect(adaptiveWins).toBeGreaterThan(losses * 2);
  });

  it('has no systematic side advantage (mirror fights over 60 seeds)', () => {
    let w0 = 0, w1 = 0;
    for (let s = 1; s <= 60; s++) {
      const p = PRESETS[s % PRESETS.length];
      const r = fight(5000 + s, boxer(p, 0), boxer(p, 1));
      if (r.result.winnerTeam === 0) w0++; else if (r.result.winnerTeam === 1) w1++;
    }
    expect(w0 + w1).toBeGreaterThan(45);
    expect(Math.abs(w0 - w1)).toBeLessThanOrEqual(Math.max(10, 0.3 * (w0 + w1)));
  });

  it('a full fight simulates in < 300 ms', () => {
    const t0 = performance.now();
    fight(9, boxer('swarmer', 0), boxer('outboxer', 1));
    expect(performance.now() - t0).toBeLessThan(300);
  });
});
