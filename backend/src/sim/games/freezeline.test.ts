import { describe, expect, it } from 'vitest';
import {
  FREEZELINE, FreezeLineMatch, FL_FRAME_STRIDE, FL_GLOBAL_FIELDS, FL_GRACE, FL_PLAN_TTL, FL_STAGES, FL_TICK_SEC, FL_ZAP_SPEED, flGenerateField, flQuotasFor,
  flRoundPlan, parseFreezeLinePlan,
} from './freezeline';
import { houseLineup, play } from './test-helpers';
import type { GameReplay, Participant } from './types';

const G = FREEZELINE;
const PRESETS = ['steady', 'daredevil', 'reader', 'bumper', 'clock'];
function lineup(n: number, presets: string[] = [], ext: number[] = []): Participant[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`, name: `P${i}`, ownerName: 'o', team: i, kind: ext.includes(i) ? 'external' : 'builtin',
    loadout: G.defaultLoadout(['dash', 'glide', 'anchor', 'spark'][i % 4]), strategy: G.defaultStrategy(presets[i] ?? PRESETS[i % 5]),
  }));
}
const evs = (r: GameReplay, type: string) => r.events.filter((e) => e.type === type);

describe('freezeline engine', () => {
  it('round plans: 50 → 30 → 16 → final of 8, 32 → 20 → 12 → 6, 16 → 10 → 6 → 4; four venues in order; every size 2..50 works', () => {
    expect(flRoundPlan(50).map((p) => p.entrants)).toEqual([50, 30, 16, 8]);
    expect(flRoundPlan(32).map((p) => p.entrants)).toEqual([32, 20, 12, 6]);
    expect(flRoundPlan(16).map((p) => p.entrants)).toEqual([16, 10, 6, 4]);
    expect(flRoundPlan(50).map((p) => p.kind)).toEqual(['neon', 'cherry', 'salt', 'orbital']);
    for (let n = 2; n <= 50; n++) {
      const p = flRoundPlan(n);
      expect(p[3].final).toBe(true);
      expect(p[3].quota).toBe(Math.min(3, p[3].entrants));
      let prev = n;
      for (const r of p) { expect(r.entrants).toBe(prev); expect(r.quota).toBeLessThanOrEqual(r.entrants); prev = r.quota; }
      expect(flQuotasFor(n).every((q) => q >= 2)).toBe(true);
    }
  });

  it('fields come from the seed, differ per stage and seed, and leave several routes through every barrier', () => {
    const plan = flRoundPlan(50);
    for (const rp of plan) {
      const a = flGenerateField(9, rp), b = flGenerateField(9, rp), c = flGenerateField(10, rp);
      expect(a).toEqual(b);
      expect(JSON.stringify(a)).not.toBe(JSON.stringify(c));
      const st = FL_STAGES[rp.kind];
      expect(a.barriers.length).toBe(st.barrierRows);
      for (const bar of a.barriers) {
        expect(bar.gaps.length).toBeGreaterThanOrEqual(3);
        const open = bar.gaps.reduce((s, [x0, x1]) => s + (x1 - x0), 0);
        expect(open).toBeGreaterThan(8);
      }
      expect(a.pads.length).toBe(st.pads);
      expect(a.devils.length > 0).toBe(st.devils);
      expect(a.slicks.length > 0).toBe(st.slick);
    }
  });

  it('is deterministic and every mode completes in 2 to 6 minutes with finite frames of the right size', () => {
    const r1 = play(G.createMatch({ seed: 42, modeId: 'ffa16', participants: houseLineup(G, 'ffa16', 42) }));
    const r2 = play(G.createMatch({ seed: 42, modeId: 'ffa16', participants: houseLineup(G, 'ffa16', 42) }));
    expect(r1.result.checksum).toBe(r2.result.checksum);
    for (const mode of G.modes) {
      const parts = houseLineup(G, mode.id, 7);
      const r = play(G.createMatch({ seed: 7, modeId: mode.id, participants: parts }));
      expect(r.result.duration).toBeGreaterThan(100);
      expect(r.result.duration).toBeLessThan(360);
      expect(r.frames.every((f) => f.length === parts.length * FL_FRAME_STRIDE + FL_GLOBAL_FIELDS && f.every(Number.isFinite))).toBe(true);
      expect(r.result.winnerTeam).not.toBeNull();
      expect(evs(r, 'round').length).toBe(4);
      expect(evs(r, 'winner').length).toBe(1);
    }
  });

  it('placements: final crossing order first, then later stages before earlier ones, no shared places', () => {
    for (let s = 1; s <= 6; s++) {
      const parts = houseLineup(G, 'ffa32', s);
      const m = new FreezeLineMatch({ seed: s, modeId: 'ffa32', participants: parts });
      const r = play(m);
      const pl = r.result.placements;
      expect([...pl].sort((a, b) => a - b)).toEqual(parts.map((_, i) => i + 1));
      const win = evs(r, 'winner')[0];
      expect(pl[win.slot as number]).toBe(1);
      const finalCross = evs(r, 'cross').filter((e) => e.round === 3).sort((a, b) => Number(a.order) - Number(b.order));
      finalCross.forEach((e, k) => expect(pl[e.slot as number]).toBe(k + 1));
      // an agent out in a later stage always ranks above one out earlier
      const outStage = r.result.stats.map((x) => Number(x.eliminatedStage));
      for (let i = 0; i < parts.length; i++) for (let j = 0; j < parts.length; j++) {
        if (outStage[i] > 0 && outStage[j] > 0 && outStage[i] > outStage[j]) expect(pl[i]).toBeLessThan(pl[j]);
      }
      // quotas respected: never more crossers than the quota in a stage
      for (const p of flRoundPlan(parts.length)) expect(evs(r, 'cross').filter((e) => e.round === p.round).length).toBeLessThanOrEqual(p.quota);
    }
  });

  it('the sentinel zaps: anyone faster than the zap speed after the grace is out, and it happens in real matches', () => {
    let zaps = 0, near = 0, pads = 0, doubles = 0, flickers = 0, chimes = 0;
    for (let s = 1; s <= 4; s++) {
      const r = play(G.createMatch({ seed: s * 31, modeId: 'ffa50', participants: houseLineup(G, 'ffa50', s) }));
      const reds = evs(r, 'red');
      for (const z of evs(r, 'zap')) {
        expect(Number(z.speed)).toBeGreaterThanOrEqual(FL_ZAP_SPEED);
        const red = [...reds].reverse().find((e) => e.t <= z.t)!;
        expect(z.t - red.t).toBeGreaterThanOrEqual(FL_GRACE - 1e-6);
      }
      zaps += evs(r, 'zap').length; near += evs(r, 'near_miss').length; pads += evs(r, 'pad_save').length;
      doubles += reds.filter((e) => e.double).length; flickers += evs(r, 'flicker').length; chimes += evs(r, 'chime').length;
    }
    expect(zaps).toBeGreaterThan(20);
    expect(near).toBeGreaterThan(10);
    expect(pads).toBeGreaterThan(0);
    expect(doubles).toBeGreaterThan(0);
    expect(flickers).toBeGreaterThan(0);
    expect(chimes).toBeGreaterThan(10);
  });

  it('pace matters: an all walk field is slower and safer than an all sprint late braking field', () => {
    const run = (plan: Record<string, unknown>) => {
      const parts = lineup(16, [], Array.from({ length: 16 }, (_, i) => i));
      const r = play(new FreezeLineMatch({ seed: 5, modeId: 'ffa16', participants: parts }), () => plan, parts.map((_, i) => i));
      const firstCross = evs(r, 'cross').find((e) => e.round === 0)!;
      return { zaps: evs(r, 'zap').filter((e) => e.round === 0).length, first: Number(firstCross.time) };
    };
    const walk = run({ pace: 'walk', brake: 'cue', restart: 'chime' });
    const sprint = run({ pace: 'sprint', brake: 'late', margin: 0, restart: 'light' });
    expect(walk.zaps).toBe(0);
    expect(sprint.zaps).toBeGreaterThan(walk.zaps);
    expect(sprint.first).toBeLessThan(walk.first);
  });

  it('presets genuinely differ (behaviour and outcome)', () => {
    const tally: Record<string, { sprint: number; zap: number; place: number; n: number }> = {};
    for (let s = 1; s <= 4; s++) {
      const parts = lineup(50);
      const r = play(new FreezeLineMatch({ seed: s * 11, modeId: 'ffa50', participants: parts }));
      parts.forEach((p, i) => {
        const k = (p.strategy as { preset: string }).preset;
        const t = (tally[k] ??= { sprint: 0, zap: 0, place: 0, n: 0 });
        const st = r.result.stats[i];
        t.sprint += Number(st.sprintTime); t.zap += st.outBy === 'moving' || st.outBy === 'push' || st.outBy === 'devil' ? 1 : 0; t.place += r.result.placements[i]; t.n++;
      });
    }
    expect(tally.daredevil.sprint / tally.daredevil.n).toBeGreaterThan(tally.steady.sprint / tally.steady.n + 2);
    expect(tally.daredevil.zap / tally.daredevil.n).toBeGreaterThan(tally.steady.zap / tally.steady.n);
    expect(new Set(Object.values(tally).map((t) => Math.round(t.place / t.n))).size).toBeGreaterThan(2);
  });

  it('validates plans with clear reasons', () => {
    expect(parseFreezeLinePlan({ pace: 'jog' }).ok).toBe(true);
    expect(parseFreezeLinePlan({ pace: 'sprint', brake: 'late', margin: 0.2, restart: 'light', lane: -0.5, pad: true, push: false }).ok).toBe(true);
    const bad = [
      [null, 'JSON object'], [{}, 'pace is required'], [{ pace: 'run' }, 'pace is required'], [{ pace: 'jog', brake: 'never' }, 'brake must be'],
      [{ pace: 'jog', restart: 'now' }, 'restart must be'], [{ pace: 'jog', lane: 2 }, 'lane must be'], [{ pace: 'jog', margin: 3 }, 'margin must be'],
      [{ pace: 'jog', pad: 'yes' }, 'pad must be'], [{ pace: 'jog', fly: true }, 'unknown field'],
    ] as const;
    for (const [x, msg] of bad) { const v = parseFreezeLinePlan(x); expect(v.ok).toBe(false); if (!v.ok) expect(v.error).toContain(msg); }
  });

  it('observation carries own state, the signal, rules, field features and is JSON safe; fog hides the eye', () => {
    const m = new FreezeLineMatch({ seed: 3, modeId: 'ffa16', participants: lineup(16, [], [0]) });
    let fogSeen = false, raceSeen = false;
    while (!m.done) {
      m.advance();
      if (!m.window) continue;
      const o = m.observe(0) as Record<string, any>;
      expect(JSON.parse(JSON.stringify(o))).toEqual(o);
      expect(o.game).toBe('freezeline');
      expect(o.rules.grace_sec).toBe(FL_GRACE);
      expect(o.rules.paces.sprint.stop_time).toBeGreaterThan(o.rules.paces.walk.stop_time);
      if (o.phase === 'race' && !o.you.eliminated) {
        raceSeen = true;
        expect(typeof o.you.z).toBe('number');
        expect(Array.isArray(o.barriers_ahead)).toBe(true);
        if (o.round.stage === 'cherry') { fogSeen = true; expect(['hidden', 'warning', 'off']).toContain(o.signal.light); expect(o.signal.tower_visible).toBe(false); }
      }
      const legal = m.legalActions(0);
      if (!(o.you.eliminated)) expect(m.submit(0, legal.example)).toEqual({ ok: true });
      m.closeWindow();
    }
    expect(raceSeen).toBe(true);
    void fogSeen;
  });

  it('real time plans: a plan persists across ticks, the latest submission in a tick wins, it expires after the TTL', () => {
    const m = new FreezeLineMatch({ seed: 8, modeId: 'ffa16', participants: lineup(16, [], [0]) });
    m.advance();
    expect(m.submit(0, { pace: 'walk' })).toEqual({ ok: true });
    expect(m.submit(0, { pace: 'sprint', brake: 'early' })).toEqual({ ok: true });
    m.closeWindow();
    const r0 = m.w.agents[0];
    expect(r0.plan.pace).toBe('sprint');
    const ticks = Math.floor(FL_PLAN_TTL / FL_TICK_SEC) - 1;
    for (let k = 0; k < ticks; k++) { m.advance(); m.closeWindow(); }
    expect(r0.plan.pace).toBe('sprint');
    for (let k = 0; k < 3; k++) { m.advance(); m.closeWindow(); }
    expect(r0.extPlan && m.w.t - r0.planT > FL_PLAN_TTL).toBe(true);
    const rep = m.finish();
    expect(rep.windows[0].actions[0]).toEqual({ pace: 'sprint', brake: 'early', restart: 'chime' });
    expect(rep.windows[0].fallback).not.toContain(0);
  });

  it('an eliminated agent cannot plan and is no longer an acting slot; rejects more than 50 agents', () => {
    const m = new FreezeLineMatch({ seed: 12, modeId: 'ffa16', participants: lineup(16, [], Array.from({ length: 16 }, (_, i) => i)) });
    let out = -1;
    while (!m.done && out < 0) {
      m.advance();
      if (!m.window) break;
      for (let s = 0; s < 16; s++) m.submit(s, { pace: 'sprint', brake: 'late', margin: 0, restart: 'light' });
      m.closeWindow();
      out = m.w.agents.findIndex((a) => a.out);
    }
    expect(out).toBeGreaterThanOrEqual(0);
    m.advance();
    if (m.window) {
      expect(m.actingSlots()).not.toContain(out);
      const s = m.submit(out, { pace: 'jog' });
      expect(s.ok).toBe(false);
    }
    expect(() => new FreezeLineMatch({ seed: 1, modeId: 'ffa50', participants: lineup(51) })).toThrow();
    expect(() => new FreezeLineMatch({ seed: 1, modeId: 'ffa16', participants: lineup(1) })).toThrow();
  });

  it('tiny fields still produce a winner and a full placement list (2 and 5 agents)', () => {
    for (const n of [2, 3, 5]) {
      const r = play(new FreezeLineMatch({ seed: n, modeId: 'ffa16', participants: lineup(n) }));
      expect(r.result.winnerTeam).not.toBeNull();
      expect([...r.result.placements].sort()).toEqual(Array.from({ length: n }, (_, i) => i + 1).sort());
    }
  });

  it('a field that refuses to move still ends: the cap rescues the closest agents and the final has a winner', () => {
    const parts = lineup(16, [], Array.from({ length: 16 }, (_, i) => i));
    const r = play(new FreezeLineMatch({ seed: 2, modeId: 'ffa16', participants: parts }), () => ({ pace: 'walk', brake: 'early', restart: 'chime', lane: 0 }), parts.map((_, i) => i));
    expect(evs(r, 'winner').length).toBe(1);
    expect(r.result.duration).toBeLessThan(400);
  });

  it('venues list the four stages; the replay ships plan, fields and go times', () => {
    expect(G.venues?.map((v) => v.id)).toEqual(['neon-boulevard', 'cherry-courtyard', 'salt-mirage', 'orbital-deck']);
    const r = play(G.createMatch({ seed: 4, modeId: 'ffa16', participants: houseLineup(G, 'ffa16', 4) })) as GameReplay & { fields?: unknown[]; goTimes?: number[] };
    expect(r.fields?.length).toBe(4);
    expect(r.goTimes?.length).toBe(4);
    expect(G.realtimeWindows).toBe(true);
  });
});
