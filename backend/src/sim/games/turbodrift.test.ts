import { describe, expect, it } from 'vitest';
import { TURBODRIFT as g } from './turbodrift';
import { TURBO_FRAME_STRIDE as S, TurboField as F, TurboFlag } from './turbodrift/types';
import { getTrack, trackPose, TRACK_IDS } from './turbodrift/track';
import { houseLineup, play } from './test-helpers';
import type { GameMatch, GameReplay, Participant } from './types';

const kart = (preset: string, team: number, chassis = 'volt'): Participant => ({
  id: `${preset}-${team}`, name: `${preset} ${team}`, ownerName: 't', team, kind: 'builtin', loadout: g.defaultLoadout(chassis), strategy: preset,
});
const run = (seed: number, modeId: string, participants: Participant[], venue?: string): GameReplay =>
  play(g.createMatch({ seed, modeId, venue, participants }));
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const VENUES = ['neon-city', 'canyon', 'orbital'];

describe('turbodrift: definition', () => {
  it('exposes modes, venues, presets, loadouts and rules', () => {
    expect(g.id).toBe('turbodrift');
    expect(g.name).toBe('ProxPlay Turbo Drift');
    expect(g.modes.map((m) => m.id)).toEqual(['1v1', 'ffa4', 'ffa6', '3v3']);
    expect(g.venues!.map((v) => v.id)).toEqual(VENUES);
    expect(g.windowEveryGameSec).toBe(2.5);
    expect(g.strategyPresets.map((p) => p.id)).toEqual(['overtaker', 'boost-saver', 'drafter', 'line-holder', 'balanced']);
    expect(g.rulesMarkdown).toMatch(/## Observation/);
    expect(g.rulesMarkdown).toMatch(/## Action/);
    expect(g.rulesMarkdown).not.toMatch(/[–—]|\S - /);
    for (const c of ['volt', 'razor', 'flux', 'surge']) expect(g.validateLoadout(g.defaultLoadout(c)).ok).toBe(true);
  });

  it('validates loadouts with specific errors', () => {
    const ok = g.defaultLoadout('flux') as Record<string, unknown>;
    expect(g.validateLoadout({ ...ok, chassis: 'tank' }).errors.join()).toMatch(/chassis/);
    expect(g.validateLoadout({ ...ok, colorPrimary: 'red' }).errors.join()).toMatch(/colorPrimary/);
    expect(g.validateLoadout({ ...ok, livery: 'flames' }).errors.join()).toMatch(/livery/);
    expect(g.validateLoadout({ ...ok, number: 100 }).errors.join()).toMatch(/number/);
    expect(g.validateLoadout({ ...ok, number: 2.5 }).errors.join()).toMatch(/number/);
    expect(g.validateLoadout({ ...ok, wings: true }).errors.join()).toMatch(/unknown field/);
  });

  it('tracks are closed, smooth loops of sensible size', () => {
    for (const id of TRACK_IDS) {
      const t = getTrack(id);
      expect(t.length).toBeGreaterThan(800);
      expect(t.length).toBeLessThan(1400);
      expect(Math.hypot(t.x[0] - t.x[t.length], t.z[0] - t.z[t.length])).toBeLessThan(1e-6);
      expect(t.corners.length).toBeGreaterThanOrEqual(4);
      for (const c of t.corners) expect(c.minRadius).toBeGreaterThanOrEqual(10);
      const a = trackPose(t, 10, 3.2), b = trackPose(t, 10 + t.length, 3.2);
      expect(a.x).toBeCloseTo(b.x, 6); expect(a.z).toBeCloseTo(b.z, 6);
      for (let s = 0; s < t.length; s++) expect(Math.hypot(t.x[s + 1] - t.x[s], t.z[s + 1] - t.z[s])).toBeLessThan(1.05);
    }
  });
});

describe('turbodrift: actions & validation', () => {
  const open = (): GameMatch => { const m = g.createMatch({ seed: 1, modeId: 'ffa4', venue: 'neon-city', participants: houseLineup(g, 'ffa4', 1) }); m.advance(); return m; };
  it('rejects malformed actions with specific reasons', () => {
    const m = open();
    const err = (a: unknown) => { const r = m.submit(0, a); return r.ok ? '' : r.error; };
    expect(err({ throttle: 1 })).toMatch(/lane is required/);
    expect(err({ lane: 2 })).toMatch(/lane must be one of/);
    expect(err({ lane: 'fast' })).toMatch(/lane must be one of/);
    expect(err({ lane: 0, throttle: 1.5 })).toMatch(/throttle/);
    expect(err({ lane: 0, throttle: 'max' })).toMatch(/throttle/);
    expect(err({ lane: 0, boost: 'yes' })).toMatch(/boost must be a boolean/);
    expect(err({ lane: 0, drift: 1 })).toMatch(/drift must be a boolean/);
    expect(err({ lane: 0, nitro: true })).toMatch(/unknown field/);
    expect(m.submit(0, { lane: 'inside', throttle: 0.8, boost: true, drift: false, hazard: false })).toEqual({ ok: true });
    expect(m.submit(0, { lane: -1 })).toEqual({ ok: true });
    const legal = m.legalActions(0) as { lane: unknown[]; hazard: boolean[]; hazardCharges: number };
    expect(legal.lane).toEqual([-1, 0, 1, 'inside', 'outside', 'draft', 'block', 'hold']);
    expect(legal.hazardCharges).toBe(2);
  });

  it('mines are limited: after two drops a third is rejected', () => {
    const m = g.createMatch({ seed: 5, modeId: '1v1', venue: 'orbital', participants: houseLineup(g, '1v1', 5) });
    const drops: number[] = [];
    while (!m.done) {
      m.advance();
      if (!m.window) continue;
      if (m.window.index >= 3) {
        const r = m.submit(0, { lane: 'hold', hazard: true });
        if (r.ok) drops.push(m.window.index); else { expect(r.error).toMatch(/no ion mine charges/); expect((m.legalActions(0) as any).hazard).toEqual([false]); break; }
      }
      m.closeWindow();
    }
    expect(drops).toHaveLength(2);
    const r = m.finish();
    expect(r.result.stats[0].minesDropped).toBe(2);
    expect(r.events.filter((e) => e.type === 'hazard_drop' && e.a === 0)).toHaveLength(2);
  });

  it('observation exposes you, ahead/behind, upcoming corners, hazards and standings', () => {
    const m = g.createMatch({ seed: 3, modeId: 'ffa6', venue: 'canyon', participants: houseLineup(g, 'ffa6', 3) });
    for (let i = 0; i < 12; i++) { m.advance(); m.closeWindow(); }
    m.advance();
    const o = m.observe(1) as any;
    expect(o.game).toBe('turbodrift');
    expect(o.phase).toBe('racing');
    expect(o.you.slot).toBe(1);
    expect(o.rivals).toHaveLength(5);
    expect(o.track).toMatchObject({ id: 'canyon', laps: 4, lanes: [-1, 0, 1] });
    expect(o.upcoming.length).toBeGreaterThan(0);
    expect(['left', 'right']).toContain(o.upcoming[0].direction);
    expect(o.standings.slice().sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(o.you.position).toBe(o.standings.indexOf(1) + 1);
    if (o.you.position > 1) expect(o.ahead.distDelta).toBeGreaterThan(0);
    expect(JSON.parse(JSON.stringify(o))).toEqual(o);
  });

  it('the first window is on the grid and the race starts at 2.5 s', () => {
    const m = g.createMatch({ seed: 2, modeId: '1v1', venue: 'neon-city', participants: houseLineup(g, '1v1', 2) });
    m.advance();
    expect((m.observe(0) as any).phase).toBe('grid');
    m.closeWindow(); m.advance();
    expect(m.window!.gameTime).toBeCloseTo(2.5, 6);
    const ev = m.drainEvents();
    expect(ev.filter((e) => e.type === 'lights')).toHaveLength(3);
    expect(ev.find((e) => e.type === 'go')!.t).toBeCloseTo(2.5, 2);
  });
});

describe('turbodrift: races', () => {
  it('every mode on every track finishes in 2 to 3 minutes with sane frames and results', () => {
    for (const mode of g.modes) for (const venue of VENUES) {
      const parts = houseLineup(g, mode.id, 4);
      const r = run(17, mode.id, parts, venue);
      expect(r.result.duration).toBeGreaterThan(110);
      expect(r.result.duration).toBeLessThan(185);
      expect(r.result.reason).toBe('race-complete');
      expect(r.frames.every((f) => f.length === parts.length * S && f.every((v) => Number.isFinite(v)))).toBe(true);
      const winners = r.result.stats.filter((s) => s.place === 1);
      expect(winners).toHaveLength(1);
      expect(winners[0].finished).toBe(true);
      expect(winners[0].raceTime as number).toBeGreaterThan(90);
      const last = r.frames[r.frames.length - 1];
      for (let i = 0; i < parts.length; i++) {
        expect(last[i * S + F.Boost]).toBeGreaterThanOrEqual(0); expect(last[i * S + F.Boost]).toBeLessThanOrEqual(1);
        expect(!!(last[i * S + F.Flags] & TurboFlag.Finished)).toBe(r.result.stats[i].finished);
        expect(Math.abs(last[i * S + F.D])).toBeLessThanOrEqual(5.3);
      }
      // positions in every frame are a permutation of 1..N
      for (const f of r.frames.filter((_, i) => i % 50 === 0)) expect(parts.map((_, i) => f[i * S + F.Pos]).sort((a, b) => a - b)).toEqual(parts.map((_, i) => i + 1));
      if (mode.id === '3v3') {
        expect(r.result.teamScores.reduce((a, b) => a + b, 0)).toBe(21);
        expect(r.result.teamScores[r.result.winnerTeam!]).toBeGreaterThan(10);
      } else {
        expect(r.result.placements.slice().sort((a, b) => a - b)).toEqual(parts.map((_, i) => i + 1));
        expect(r.participants[r.result.placements.indexOf(1)].team).toBe(r.result.winnerTeam);
      }
      const finishes = r.events.filter((e) => e.type === 'finish');
      expect(finishes.length).toBe(r.result.stats.filter((s) => s.finished).length);
      expect(finishes[0].a).toBe(r.result.stats.findIndex((s) => s.place === 1));
      expect(r.highlights.length).toBeGreaterThan(0);
    }
  });

  it('races are eventful: overtakes, bumps, slipstream, drifting, boost and mines happen', () => {
    let ov = 0, bump = 0, drift = 0, draft = 0, boost = 0, mines = 0, lead = 0;
    for (let s = 1; s <= 6; s++) {
      const r = run(s * 7, 'ffa6', houseLineup(g, 'ffa6', s), VENUES[s % 3]);
      for (const st of r.result.stats) { ov += st.overtakes as number; drift += st.driftTime as number; draft += st.draftTime as number; boost += st.boostUsed as number; mines += st.minesDropped as number; }
      bump += r.events.filter((e) => e.type === 'bump').length;
      lead += r.events.filter((e) => e.type === 'lead_change').length;
    }
    expect(ov / 6).toBeGreaterThan(5);
    expect(bump / 6).toBeGreaterThan(2);
    expect(lead).toBeGreaterThan(3);
    expect(drift / 36).toBeGreaterThan(10);
    expect(draft / 36).toBeGreaterThan(5);
    expect(boost / 36).toBeGreaterThan(1);
    expect(mines / 6).toBeGreaterThan(3);
  });

  it('strategies differ measurably', () => {
    const agg: Record<string, { tankAtFinal: number[]; draft: number[]; overtakes: number[]; place: number[]; mines: number[]; drift: number[] }> = {};
    const presets = ['overtaker', 'boost-saver', 'drafter', 'line-holder'];
    for (let s = 1; s <= 12; s++) {
      const r = run(s * 11, 'ffa4', presets.map((p, i) => kart(p, i)), VENUES[s % 3]);
      presets.forEach((p, i) => {
        const st = r.result.stats[i];
        const a = (agg[p] ??= { tankAtFinal: [], draft: [], overtakes: [], place: [], mines: [], drift: [] });
        a.tankAtFinal.push(st.boostAtFinalLap as number); a.draft.push(st.draftTime as number); a.overtakes.push(st.overtakes as number);
        a.place.push(st.place as number); a.mines.push(st.minesDropped as number); a.drift.push(st.driftTime as number);
      });
    }
    const m = (p: string, k: keyof (typeof agg)[string]) => mean(agg[p][k]);
    // the saver arrives at the final lap with the fullest tank
    for (const p of ['overtaker', 'drafter', 'line-holder']) expect(m('boost-saver', 'tankAtFinal')).toBeGreaterThan(m(p, 'tankAtFinal') + 0.15);
    // the drafter spends the most time in slipstream
    expect(m('drafter', 'draft')).toBeGreaterThan(m('overtaker', 'draft'));
    // the line holder drifts least (grip line) and the saver most
    expect(m('line-holder', 'drift')).toBeLessThan(m('boost-saver', 'drift') * 0.8);
    // the overtaker makes more passes than the line holder
    expect(m('overtaker', 'overtakes')).toBeGreaterThan(m('line-holder', 'overtakes'));
    // nobody dominates: every preset averages between 1.6 and 3.4
    for (const p of presets) { expect(m(p, 'place')).toBeGreaterThan(1.6); expect(m(p, 'place')).toBeLessThan(3.4); }
  });

  it('chassis are balanced within 3% of race time on every track', () => {
    for (const venue of VENUES) {
      const times = ['volt', 'razor', 'flux', 'surge'].map((c) => mean([1, 2].map((s) => {
        const r = run(s, '1v1', [kart('balanced', 0, c), kart('balanced', 1, c)], venue);
        return mean(r.result.stats.map((x) => x.raceTime as number));
      })));
      expect(Math.max(...times) / Math.min(...times)).toBeLessThan(1.03);
    }
  });

  it('has no systematic slot advantage (mirror 1v1 over 30 seeds)', () => {
    let w0 = 0, w1 = 0;
    const presets = ['overtaker', 'boost-saver', 'drafter', 'line-holder', 'balanced'];
    for (let s = 1; s <= 30; s++) {
      const p = presets[s % presets.length];
      const r = run(500 + s, '1v1', [kart(p, 0), kart(p, 1)], VENUES[s % 3]);
      if (r.result.winnerTeam === 0) w0++; else if (r.result.winnerTeam === 1) w1++;
    }
    expect(w0 + w1).toBe(30);
    expect(Math.abs(w0 - w1)).toBeLessThanOrEqual(10);
  });

  it('external agent lane & boost choices change the race and are recorded', () => {
    const parts = houseLineup(g, 'ffa4', 9).map((p, i) => (i === 0 ? { ...p, kind: 'external' as const } : p));
    const base = run(99, 'ffa4', parts, 'orbital');
    const pushed = play(g.createMatch({ seed: 99, modeId: 'ffa4', venue: 'orbital', participants: parts }), () => ({ lane: 'draft', boost: true, drift: true }), [0]);
    expect(pushed.result.checksum).not.toBe(base.result.checksum);
    expect(pushed.windows.filter((w) => 0 in w.actions).every((w) => !w.fallback.includes(0))).toBe(true);
    expect(pushed.result.stats[0].fallbackWindows).toBe(0);
    expect(base.result.stats[0].fallbackWindows).toBeGreaterThan(40);
    // never boosting at all leaves boost unused
    const saver = play(g.createMatch({ seed: 99, modeId: 'ffa4', venue: 'orbital', participants: parts }), () => ({ lane: 'hold', boost: false, drift: true }), [0]);
    expect(saver.result.stats[0].boostUsed).toBe(0);
  });

  it('a full all-builtin ffa6 simulates in < 400 ms', () => {
    run(1, 'ffa6', houseLineup(g, 'ffa6', 1), 'canyon');
    const ts: number[] = [];
    for (let s = 2; s <= 4; s++) { const t0 = performance.now(); run(s, 'ffa6', houseLineup(g, 'ffa6', s), 'canyon'); ts.push(performance.now() - t0); }
    expect(Math.min(...ts)).toBeLessThan(400);
  });
});
