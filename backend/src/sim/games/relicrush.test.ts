import { describe, expect, it } from 'vitest';
import {
  RELICRUSH, RelicRushMatch, parseRelicRushPlan, rrGenerateCourse, rrPathPos, rrStagePlan, RELICRUSH_FRAME_STRIDE, RELICRUSH_GLOBAL_FIELDS,
  RR_PLAN_TTL, RR_STUMBLE_WINDOW, RrState,
} from './relicrush';
import { houseLineup, play } from './test-helpers';
import type { GameMatch, GameReplay, Participant } from './types';

const G = RELICRUSH;
const PRESETS = ['steady', 'collector', 'dasher', 'gambler'];
function lineup(n: number, ext: number[] = []): Participant[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`, name: `P${i}`, ownerName: 'o', team: i, kind: ext.includes(i) ? 'external' : 'builtin',
    loadout: G.defaultLoadout(['sprinter', 'vaulter', 'tracker', 'bulwark'][i % 4]), strategy: G.defaultStrategy(PRESETS[i % 4]),
  }));
}
const evs = (r: GameReplay, type: string) => r.events.filter((e) => e.type === type);

/** an agent that reads `ahead` and answers every row: the simplest passable lane nearest to it, turns at corners */
function oracle(m: GameMatch, slot: number) {
  const o = m.observe(slot) as any;
  if (!o.ahead || o.you.eliminated) return undefined;
  const order = ['left', 'center', 'right'];
  const cur = order.indexOf(o.you.lane);
  const answers = o.ahead.map((row: any) => {
    if (row.kind === 'corner') return { id: row.id, move: 'turn' };
    let best = null as null | { lane: string; move: string; sc: number };
    for (let L = 0; L < 3; L++) {
      const need = row.needs[order[L]];
      if (!need) continue;
      const sc = (need === 'run' ? 3 : 2) - Math.abs(L - cur) * 0.4;
      if (!best || sc > best.sc) best = { lane: order[L], move: need, sc };
    }
    return best ? { id: row.id, lane: best.lane, move: best.move } : { id: row.id, move: 'run' };
  });
  return { answers, ...(o.you.item !== 'none' ? { use: o.you.item } : {}) };
}

describe('relicrush stages and courses', () => {
  it('stage plans: 16 runs Jungle 16 to 8, Desert 8 to 6, Ice 6 to 4, Sky Citadel final of 4; every size shrinks to a final', () => {
    const p16 = rrStagePlan(16, 1);
    expect(p16.map((p) => p.kind)).toEqual(['jungle', 'desert', 'ice', 'sky']);
    expect(p16.map((p) => [p.entrants, p.quota])).toEqual([[16, 8], [8, 6], [6, 4], [4, 4]]);
    expect(p16[3].final).toBe(true);
    const kinds8 = new Set<string>();
    for (let n = 2; n <= 16; n++) {
      for (let seed = 1; seed <= 6; seed++) {
        const p = rrStagePlan(n, seed);
        expect(p[p.length - 1]).toMatchObject({ kind: 'sky', final: true });
        expect(new Set(p.map((s) => s.kind)).size).toBe(p.length); // a different venue every stage
        let prev = n;
        for (const s of p) { expect(s.entrants).toBe(prev); if (!s.final) expect(s.quota).toBeLessThan(s.entrants); prev = s.quota; }
        if (n === 8) kinds8.add(p.map((s) => s.kind).join(','));
      }
    }
    expect(kinds8.size).toBeGreaterThan(1); // 8 runner matches rotate their early venues
  });

  it('courses are seeded, varied, continuous and always passable', () => {
    const plan = rrStagePlan(16, 5);
    const a = rrGenerateCourse(5, plan[0]), b = rrGenerateCourse(5, plan[0]), c = rrGenerateCourse(6, plan[0]);
    expect(a).toEqual(b);
    expect(JSON.stringify(a.pts)).not.toBe(JSON.stringify(c.pts));
    const layouts = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      for (const sp of rrStagePlan(16, seed)) {
        const cc = rrGenerateCourse(seed, sp);
        layouts.add(JSON.stringify(cc.pts));
        expect(cc.finish).toBeGreaterThan(300);
        expect(cc.finish).toBeLessThan(560);
        expect(cc.rows.length).toBeGreaterThan(18);
        // the centre line is continuous (no jumps between pieces) and lanes stay 2.4 m apart
        let prev = rrPathPos(cc, cc.sMin, 0);
        for (let s = cc.sMin + 0.5; s <= cc.sMax; s += 0.5) {
          const q = rrPathPos(cc, s, 0);
          expect(Math.hypot(q.x - prev.x, q.z - prev.z)).toBeLessThan(0.55);
          prev = { ...q };
          const l = rrPathPos(cc, s, -1), r = rrPathPos(cc, s, 1);
          expect(Math.hypot(l.x - r.x, l.z - r.z)).toBeCloseTo(4.8, 3);
        }
        for (let i = 1; i < cc.rows.length; i++) expect(cc.rows[i].s).toBeGreaterThanOrEqual(cc.rows[i - 1].s);
        for (const row of cc.rows) {
          if (row.kind === 'corner') { expect([1, -1]).toContain(row.turn); continue; }
          expect(row.lanes.some((x) => x !== 'block')).toBe(true);
          expect(row.s).toBeLessThan(cc.finish);
        }
        const corners = cc.rows.filter((r) => r.kind === 'corner');
        expect(corners.length).toBeGreaterThan(3);
        expect(new Set(corners.map((r) => r.turn)).size).toBe(2); // left and right turns
        if (sp.kind === 'desert') expect(cc.rows.some((r) => r.kind === 'pillar')).toBe(true);
        for (const z of cc.sand) expect(cc.rows.some((r) => r.kind !== 'corner' && r.s >= z.s0 && r.s <= z.s1)).toBe(false);
        if (sp.kind === 'ice') expect(cc.rows.some((r) => r.kind === 'icicle') && cc.slick.length > 0).toBe(true);
        if (sp.kind === 'sky') expect(cc.rows.some((r) => r.kind === 'crumble')).toBe(true);
        expect(cc.coins.length).toBeGreaterThan(3);
      }
    }
    expect(layouts.size).toBe(48);
  });
});

describe('relicrush matches', () => {
  it('is deterministic; 16 runners take about 3 to 5 minutes and every place is strict', () => {
    const r1 = play(G.createMatch({ seed: 42, modeId: 'ffa16', participants: houseLineup(G, 'ffa16', 42) }));
    const r2 = play(G.createMatch({ seed: 42, modeId: 'ffa16', participants: houseLineup(G, 'ffa16', 42) }));
    expect(r1.result.checksum).toBe(r2.result.checksum);
    expect(r1.frames).toEqual(r2.frames);
    expect(r1.result.duration).toBeGreaterThan(150);
    expect(r1.result.duration).toBeLessThan(330);
    expect([...r1.result.placements].sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(evs(r1, 'stage').map((e) => e.kind)).toEqual(['jungle', 'desert', 'ice', 'sky']);
    expect(evs(r1, 'winner')).toHaveLength(1);
    const ends = evs(r1, 'stage_end');
    expect(ends.slice(0, 3).map((e) => (e.qualified as number[]).length)).toEqual([8, 6, 4]);
    expect((ends[3].qualified as number[]).length).toBeLessThanOrEqual(4);
    expect(r1.frames.every((f) => f.length === 16 * RELICRUSH_FRAME_STRIDE + RELICRUSH_GLOBAL_FIELDS)).toBe(true);
    const ex = r1 as unknown as { courses: unknown[]; plan: unknown[]; goTimes: number[] };
    expect(ex.courses).toHaveLength(4);
    expect(ex.goTimes).toHaveLength(4);
  });

  it('many seeds in every mode finish without stalls, with a single winner who reached the final', () => {
    for (const mode of G.modes) {
      for (let seed = 1; seed <= 6; seed++) {
        const parts = houseLineup(G, mode.id, seed);
        const r = play(G.createMatch({ seed, modeId: mode.id, participants: parts }));
        const n = parts.length;
        expect([...r.result.placements].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
        const w = r.result.placements.indexOf(1);
        const lastStage = evs(r, 'stage').length - 1;
        expect(evs(r, 'stage').at(-1)!.entrants as number[]).toContain(w);
        expect(r.result.stats[w].eliminatedStage === -1 || r.result.stats[w].eliminatedStage === lastStage + 1).toBe(true);
        expect(r.result.duration).toBeLessThan(lastStage === 3 ? 420 : 360);
      }
    }
  });

  it('eliminations come from the Warden, double stumbles, gaps and the finish arch', () => {
    const reasons = new Set<string>();
    for (let seed = 1; seed <= 8; seed++) {
      const r = play(G.createMatch({ seed, modeId: 'ffa16', participants: houseLineup(G, 'ffa16', seed) }));
      for (const e of evs(r, 'caught')) reasons.add(String(e.reason));
    }
    for (const k of ['warden', 'double_stumble', 'gap', 'gate']) expect(reasons).toContain(k);
  });

  it('an agent that answers every row stumbles far less than the reflex', () => {
    let mine = 0, field = 0, fieldN = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const m = G.createMatch({ seed, modeId: 'ffa8', participants: lineup(8, [0]) });
      const r = play(m, (s) => oracle(m, s), [0]);
      const st = r.result.stats;
      const t0 = evs(r, 'stage').filter((e) => (e.entrants as number[]).includes(0)).length;
      mine += Number(st[0].stumbles) / t0;
      for (let i = 1; i < 8; i++) { const ti = evs(r, 'stage').filter((e) => (e.entrants as number[]).includes(i)).length; field += Number(st[i].stumbles) / ti; fieldN++; }
      expect(r.windows.filter((w) => 0 in w.actions).every((w) => !w.fallback.includes(0) || r.result.stats[0].eliminatedStage !== -1)).toBe(true);
    }
    expect(mine / 6).toBeLessThan((field / fieldN) * 0.8);
  });
});

describe('relicrush rules', () => {
  const fresh = (n = 8) => {
    const m = new RelicRushMatch({ seed: 77, modeId: 'ffa8', participants: lineup(n) });
    while (m.w.phase !== 2) { m.advance(); m.closeWindow(); }
    return m;
  };
  it('a second stumble within ten seconds is a catch, a shield absorbs one', () => {
    const m = fresh();
    const w = m.w as any;
    const r = w.runners[0];
    w.stumble(r, null, 'test');
    expect(r.stumbleT).toBeGreaterThan(0);
    expect(r.out).toBe(false);
    w.t += RR_STUMBLE_WINDOW - 1;
    r.shieldT = 5;
    w.stumble(r, null, 'test');
    expect(r.out).toBe(false);
    expect(r.saves).toBe(1);
    w.stumble(r, null, 'test');
    expect(r.out).toBe(true);
    expect(r.outReason).toBe('double_stumble');
    const r2 = w.runners[1];
    w.stumble(r2, null, 'test');
    w.t += RR_STUMBLE_WINDOW + 0.5;
    w.stumble(r2, null, 'test');
    expect(r2.out).toBe(false);
  });

  it('shortcut planks hold their count, then the next runner falls through', () => {
    const m = fresh();
    const w = m.w as any;
    const row = w.course.rows.find((x: any) => x.kind === 'corner');
    row.plank = { holds: 1, gain: 5 };
    const [a, b] = w.runners;
    for (const r of [a, b]) { r.answers.set(row.id, { lane: row.turn, move: 'shortcut' }); r.lane = row.turn; r.laneTarget = row.turn; }
    const s0 = a.s;
    w.resolveRow(a, row);
    expect(a.s).toBeCloseTo(s0 + 5, 5);
    expect(a.out).toBe(false);
    w.resolveRow(b, row);
    expect(b.out).toBe(true);
    expect(b.outReason).toBe('plank');
  });

  it('a corner without a turn is a stumble; low needs a jump, high a slide, a gap without a jump is a fall', () => {
    const m = fresh();
    const w = m.w as any;
    const [a, b, c, d] = w.runners;
    w.resolveRow(a, { id: 9001, s: 0, kind: 'corner', lanes: ['open', 'open', 'open'], turn: 1 });
    expect(a.stumbles).toBe(1);
    b.lane = 0; b.jumpT = 0.3;
    w.resolveRow(b, { id: 9002, s: 0, kind: 'log', lanes: ['low', 'low', 'low'] });
    expect(b.stumbles).toBe(0);
    w.resolveRow(b, { id: 9003, s: 0, kind: 'vines', lanes: ['high', 'high', 'high'] });
    expect(b.stumbles).toBe(1);
    c.lane = 1; c.slideT = 0.3;
    w.resolveRow(c, { id: 9004, s: 0, kind: 'vines', lanes: ['high', 'high', 'high'] });
    expect(c.stumbles).toBe(0);
    d.lane = -1; d.jumpT = 0;
    w.resolveRow(d, { id: 9005, s: 0, kind: 'bridge', lanes: ['gap', 'gap', 'gap'] });
    expect(d.out).toBe(true);
    expect(d.outReason).toBe('gap');
  });

  it('runners block lanes: you cannot run through the runner ahead in your lane', () => {
    const m = fresh();
    const w = m.w as any;
    const rs = w.runners;
    for (const r of rs) { r.lane = 0; r.laneTarget = 0; r.plan = { lane: 0, answers: {}, use: 'none' }; }
    rs.forEach((r: any, i: number) => { r.s = 2 - i * 3; });
    rs[1].s = rs[0].s - 1.3;
    for (let k = 0; k < 10; k++) w.tick();
    expect(rs[0].s - rs[1].s).toBeGreaterThanOrEqual(1.19);
  });

  it('toppling pillars block their lane once the first runner passes the trigger', () => {
    for (let seed = 1; seed < 40; seed++) {
      const m = new RelicRushMatch({ seed, modeId: 'ffa8', participants: lineup(8) });
      const desert = m.w.plan.findIndex((p) => p.kind === 'desert');
      if (desert < 0) continue;
      const r = play(m);
      const tp = evs(r, 'topple');
      expect(tp.length).toBeGreaterThan(0);
      expect(tp.every((e) => [-1, 0, 1].includes(e.lane as number))).toBe(true);
      return;
    }
    throw new Error('no desert stage found');
  });
});

describe('relicrush plans (real time)', () => {
  it('parses plans and rejects bad ones with reasons', () => {
    expect(parseRelicRushPlan({ lane: 'left' })).toMatchObject({ ok: true, plan: { lane: -1 } });
    expect(parseRelicRushPlan({ answers: [{ id: 3, lane: 'right', move: 'jump' }] })).toMatchObject({ ok: true, plan: { answers: { 3: { lane: 1, move: 'jump' } } } });
    expect(parseRelicRushPlan({ answers: [{ id: 3, move: 'turn' }], use: 'dash' })).toMatchObject({ ok: true });
    for (const bad of [{}, { lane: 'up' }, { answers: {} }, { answers: [{ id: 'x', move: 'jump' }] }, { answers: [{ id: 1, move: 'fly' }] }, { use: 'rocket' }, { lane: 'left', foo: 1 }]) {
      const r = parseRelicRushPlan(bad);
      expect(r.ok).toBe(false);
    }
  });

  it('windows tick every second without pausing; plans persist, then the preset takes over after the TTL', () => {
    const m = new RelicRushMatch({ seed: 5, modeId: 'ffa8', participants: lineup(8, [0]) });
    m.advance();
    const t0 = m.window!.gameTime;
    expect(m.submit(0, { lane: 'right' })).toEqual({ ok: true });
    m.closeWindow();
    m.advance();
    expect(m.window!.gameTime - t0).toBeCloseTo(1, 5);
    let lastExt = 0;
    while (m.time < RR_PLAN_TTL + 4) { m.advance(); lastExt = (m as any).w.runners[0].extPlan ? 1 : 0; m.closeWindow(); }
    expect(lastExt).toBe(1);
    const r = m.finish();
    const w0 = r.windows.find((w) => w.index === 0)!;
    expect(w0.actions[0]).toEqual({ lane: 'right' });
    expect(r.windows.filter((w) => w.t > RR_PLAN_TTL + 2 && w.fallback.includes(0)).length).toBeGreaterThan(0);
  });

  it('answers must name rows on this course and in view; items must be held', () => {
    const m = new RelicRushMatch({ seed: 9, modeId: 'ffa8', participants: lineup(8, [0]) });
    m.advance();
    const o = m.observe(0) as any;
    expect(o.ahead.length).toBeGreaterThan(0);
    expect(m.submit(0, { answers: [{ id: o.ahead[0].id, move: 'jump' }] })).toEqual({ ok: true });
    expect(m.submit(0, { answers: [{ id: 99999, move: 'jump' }] }).ok).toBe(false);
    const far = m.w.course.rows.at(-1)!;
    const res = m.submit(0, { answers: [{ id: far.id, move: 'run' }] });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('not in view');
    expect(m.submit(0, { use: 'dash' }).ok).toBe(false);
    expect(JSON.parse(JSON.stringify(o))).toEqual(o);
  });

  it('coins become a head start in the next stage', () => {
    for (let seed = 1; seed < 10; seed++) {
      const r = play(G.createMatch({ seed, modeId: 'ffa16', participants: houseLineup(G, 'ffa16', seed) }));
      const st2 = evs(r, 'stage')[1];
      const heads = st2.head as number[];
      if (heads.some((h) => h > 0)) { expect(Math.max(...heads)).toBeLessThanOrEqual(3); return; }
    }
    throw new Error('nobody carried coins into stage 2');
  });

  it('frames show caught runners as caught or falling, then they go to the stands', () => {
    const r = play(G.createMatch({ seed: 3, modeId: 'ffa16', participants: houseLineup(G, 'ffa16', 3) }));
    const c = evs(r, 'caught')[0];
    const slot = c.slot as number;
    const at = Math.ceil(c.t * r.hz) + 1;
    const st = r.frames[at][slot * RELICRUSH_FRAME_STRIDE + 3];
    expect([RrState.Caught, RrState.Fall]).toContain(st);
    expect(r.frames[at + 30][slot * RELICRUSH_FRAME_STRIDE + 3]).toBe(RrState.Spectate);
  });
});
