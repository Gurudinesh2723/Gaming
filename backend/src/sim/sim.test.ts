import { describe, expect, it } from 'vitest';
import {
  ACT_SIZE, ARENA_RADIUS, FORMATS, FRAME_STRIDE, MatchSim, OBS_SIZE, PRESETS, RING_OUT_GAPS, RULES_VERSION,
  baselineAgents, computeStats, defaultTop, evaluate, presetStrategy, runMatch, sampleReplayFrame,
  trainPolicy, validateStrategy, validateTop,
} from './index';
import type { AgentSpec, FormatId, MatchConfig, PresetId, TopClass } from './index';

const cfg = (seed: number, format: FormatId = '2v2', extra: Partial<MatchConfig> = {}): MatchConfig =>
  ({ seed, format, arena: 'titanium', rulesVersion: RULES_VERSION, ...extra });

function mirrorTeams(format: FormatId, seed: number): AgentSpec[] {
  const a = baselineAgents(format, 0, seed);
  return [...a, ...a.map((x, i) => ({ ...x, id: `mirror-${i}`, team: 1 }))];
}
function presetTeam(p: PresetId, team: number, n = 2): AgentSpec[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${p}-${team}-${i}`, name: p, ownerId: 'u', ownerName: 'u', team,
    top: defaultTop(PRESETS[p].recommendedClass), strategy: presetStrategy(p), policy: { kind: 'rule' as const },
  }));
}
function vs(format: FormatId, seed: number): AgentSpec[] {
  return [...baselineAgents(format, 0, seed), ...baselineAgents(format, 1, seed + 7777)];
}

describe('catalog & validators', () => {
  it('cosmetics never affect stats; classes are distinct', () => {
    const a = defaultTop('attack');
    const b = { ...a, finish: 'matte' as const, colorPrimary: '#000000', colorSecondary: '#FFFFFF', trail: 'ember' as const, decal: 'x' };
    expect(computeStats(b)).toEqual(computeStats(a));
    const s = (c: TopClass) => computeStats(defaultTop(c));
    expect(s('attack').attack).toBeGreaterThan(s('defense').attack);
    expect(s('attack').speed).toBeGreaterThan(s('stamina').speed);
    expect(s('defense').mass).toBeGreaterThan(s('attack').mass);
    expect(s('defense').defense).toBeGreaterThan(s('attack').defense);
    expect(s('stamina').stamina).toBeGreaterThan(s('attack').stamina);
  });
  it('validators accept defaults and reject bad input', () => {
    for (const c of ['attack', 'defense', 'stamina', 'balance'] as TopClass[]) expect(validateTop(defaultTop(c)).ok).toBe(true);
    for (const p of Object.keys(PRESETS) as PresetId[]) expect(validateStrategy(presetStrategy(p)).ok).toBe(true);
    expect(validateTop({ ...defaultTop('attack'), blade: 'mega' as never }).ok).toBe(false);
    expect(validateTop({ ...defaultTop('attack'), colorPrimary: 'red' }).ok).toBe(false);
    expect(validateTop({ ...defaultTop('attack'), topClass: 'ultra' as never }).ok).toBe(false);
    const s = presetStrategy('aggressive-hunter');
    expect(validateStrategy({ ...s, params: { ...s.params, aggression: 1.5 } }).ok).toBe(false);
    expect(validateStrategy({ ...s, params: { ...s.params, risk: Number.NaN } }).ok).toBe(false);
    expect(validateStrategy({ ...s, preset: 'cheat' as never }).ok).toBe(false);
    expect(validateStrategy({ ...s, teamTactic: 'zerg' as never }).ok).toBe(false);
    expect(validateStrategy({ ...s, params: { ...s.params, targetSelection: 'random' as never } }).ok).toBe(false);
  });
  it('presets have genuinely different params', () => {
    const keys = Object.keys(PRESETS) as PresetId[];
    const sig = new Set(keys.map((k) => JSON.stringify(PRESETS[k].params)));
    expect(sig.size).toBe(keys.length);
  });
  it('baseline agents are house bots with varied presets', () => {
    const a = baselineAgents('5v5', 1, 42);
    expect(a).toHaveLength(5);
    expect(a.every((x) => x.ownerId === 'house' && x.ownerName === 'Arena House' && x.team === 1)).toBe(true);
    expect(a[0].name).toMatch(/^House [A-Za-z]+ \d\d$/);
    expect(new Set(a.map((x) => x.strategy.preset)).size).toBeGreaterThan(2);
    expect(OBS_SIZE).toBeGreaterThan(20);
    expect(ACT_SIZE).toBe(6);
  });
});

describe('match simulation', () => {
  it('is deterministic: same seed ⇒ same checksum and replay', () => {
    const a = runMatch(cfg(123, '4v4'), vs('4v4', 123));
    const b = runMatch(cfg(123, '4v4'), vs('4v4', 123));
    expect(a.result.checksum).toBe(b.result.checksum);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const c = runMatch(cfg(124, '4v4'), vs('4v4', 123));
    expect(c.result.checksum).not.toBe(a.result.checksum);
  });

  it.each(['2v2', '4v4', '5v5', 'ffa4'] as FormatId[])('%s completes with valid result, no NaN, consistent final frame', (format) => {
    const agents = format.startsWith('ffa') ? [0, 1, 2, 3].flatMap((t) => baselineAgents('ffa4', t, 9 + t)) : vs(format, 9);
    const t0 = Date.now();
    const r = runMatch(cfg(9, format), agents);
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(r.frames.length).toBeGreaterThan(10);
    for (const f of r.frames) {
      expect(f.length).toBe(agents.length * FRAME_STRIDE);
      expect(f.every((v) => Number.isFinite(v))).toBe(true);
    }
    expect(r.result.agentStats).toHaveLength(agents.length);
    expect(['team-wipe', 'last-standing', 'time', 'draw']).toContain(r.result.reason);
    expect(r.result.duration).toBeLessThanOrEqual(90 + 1e-6);
    const last = r.frames[r.frames.length - 1];
    r.result.agentStats.forEach((s, i) => expect(last[i * FRAME_STRIDE + 8]).toBe(s.survived ? 1 : 0));
    expect(r.events[r.events.length - 1].type).toBe('end');
    if (r.result.winnerTeam !== null && r.result.reason !== 'time') {
      expect(r.result.agentStats.some((s) => s.survived && s.team === r.result.winnerTeam)).toBe(true);
    }
  });

  it('5v5 90s simulates well under a second', () => {
    const t0 = performance.now();
    runMatch(cfg(5, '5v5', { timeLimitSec: 90 }), mirrorTeams('5v5', 5));
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it('no interpenetration beyond tolerance; collisions occur and drain spin', () => {
    const sim = new MatchSim(cfg(77, '5v5'), vs('5v5', 77));
    let maxPen = 0;
    let collisions = 0;
    const meta = vs('5v5', 77);
    while (!sim.done) {
      sim.step();
      const f = sim.frame();
      for (let i = 0; i < meta.length; i++) for (let j = i + 1; j < meta.length; j++) {
        if (!f[i * FRAME_STRIDE + 8] || !f[j * FRAME_STRIDE + 8]) continue;
        const d = Math.hypot(f[i * FRAME_STRIDE] - f[j * FRAME_STRIDE], f[i * FRAME_STRIDE + 1] - f[j * FRAME_STRIDE + 1]);
        const ri = 0.3 + 0.08 * (computeStats(meta[i].top).mass - 1), rj = 0.3 + 0.08 * (computeStats(meta[j].top).mass - 1);
        maxPen = Math.max(maxPen, ri + rj - d);
      }
      for (const e of sim.drainEvents()) if (e.type === 'collision') { collisions++; expect(e.intensity).toBeGreaterThan(0); expect(e.intensity).toBeLessThanOrEqual(1); }
    }
    expect(maxPen).toBeLessThan(0.08);
    expect(collisions).toBeGreaterThan(5);
    const r = sim.finish();
    expect(r.result.agentStats.reduce((s, a) => s + a.damageTaken, 0)).toBeGreaterThan(0.5);
  });

  it('ring-outs only happen through rim gaps', () => {
    let ringOuts = 0;
    for (let s = 1; s <= 25; s++) {
      const r = runMatch(cfg(s, '4v4'), vs('4v4', s));
      for (const e of r.events) if (e.type === 'ko' && e.kind === 'ring-out') {
        ringOuts++;
        expect(Math.hypot(e.x, e.z)).toBeGreaterThan(ARENA_RADIUS);
        const a = Math.atan2(e.z, e.x);
        const inGap = RING_OUT_GAPS.some((g) => Math.abs(((a - g.angle + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) <= g.halfWidth + 1e-3);
        expect(inGap).toBe(true);
      }
      // nobody leaves the bowl except through a gap
      let maxR = 0;
      for (const f of r.frames) for (let i = 0; i < r.agents.length; i++) {
        if (f[i * FRAME_STRIDE + 8]) maxR = Math.max(maxR, Math.hypot(f[i * FRAME_STRIDE], f[i * FRAME_STRIDE + 1]));
      }
      expect(maxR).toBeLessThan(ARENA_RADIUS + 0.4);
    }
    expect(ringOuts).toBeGreaterThan(0);
  });

  it('matches do not routinely stall and KO kinds are mixed', () => {
    let early = 0, kos: Record<string, number> = {};
    const N = 30;
    for (let s = 1; s <= N; s++) {
      const r = runMatch(cfg(s, '4v4'), vs('4v4', s));
      if (r.result.reason !== 'time' && r.result.reason !== 'draw') early++;
      for (const a of r.result.agentStats) if (a.koKind) kos[a.koKind] = (kos[a.koKind] ?? 0) + 1;
      expect(r.result.teamScores.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    }
    expect(early / N).toBeGreaterThan(0.5);
    expect(kos['spin-out']).toBeGreaterThan(0);
    expect(kos['ring-out']).toBeGreaterThan(0);
    expect(kos['burst']).toBeGreaterThan(0);
  });

  it('no systematic team-side advantage with identical teams', () => {
    const wins = [0, 0];
    const N = 60;
    for (let s = 1; s <= N; s++) {
      const r = runMatch(cfg(1000 + s, '2v2'), mirrorTeams('2v2', s));
      if (r.result.winnerTeam !== null) wins[r.result.winnerTeam]++;
    }
    const rate = wins[0] / Math.max(1, wins[0] + wins[1]);
    expect(rate).toBeGreaterThan(0.3);
    expect(rate).toBeLessThan(0.7);
  });

  it('presets produce measurably different behaviour', () => {
    const agg = { dashes: 0, dmg: 0 }, eva = { dashes: 0, dmg: 0 };
    let guardianSurv = 0, hunterSurv = 0;
    for (let s = 1; s <= 16; s++) {
      for (const [p, acc] of [['aggressive-hunter', agg], ['evasive-survivor', eva]] as const) {
        const r = runMatch(cfg(s), [...presetTeam(p, 0), ...baselineAgents('2v2', 1, s)]);
        for (const st of r.result.agentStats) if (st.team === 0) { acc.dashes += st.dashes; acc.dmg += st.damageDealt; }
      }
      const r2 = runMatch(cfg(s), [...presetTeam('aggressive-hunter', 0), ...presetTeam('defensive-guardian', 1)]);
      for (const st of r2.result.agentStats) { if (st.survived && st.team === 0) hunterSurv++; if (st.survived && st.team === 1) guardianSurv++; }
    }
    expect(agg.dashes).toBeGreaterThan(eva.dashes * 1.5);
    expect(agg.dmg).toBeGreaterThan(eva.dmg * 1.5);
    expect(guardianSurv).toBeGreaterThan(hunterSurv);
  });

  it('MatchSim streams frames/events and finish() matches runMatch', () => {
    const agents = vs('2v2', 31);
    const sim = new MatchSim(cfg(31), agents);
    let evs = 0;
    for (let i = 0; i < 120; i++) { sim.step(); evs += sim.drainEvents().length; }
    expect(sim.time).toBeCloseTo(2, 5);
    expect(sim.frame()).toHaveLength(agents.length * FRAME_STRIDE);
    const r = sim.finish();
    expect(sim.done).toBe(true);
    expect(r.result.checksum).toBe(runMatch(cfg(31), agents).result.checksum);
    expect(evs).toBeGreaterThanOrEqual(0);
  });

  it('sampleReplayFrame interpolates', () => {
    const r = runMatch(cfg(3), vs('2v2', 3));
    const f0 = r.frames[0], f1 = r.frames[1];
    const mid = sampleReplayFrame(r, 0.5 / r.hz);
    expect(mid[0]).toBeCloseTo((f0[0] + f1[0]) / 2, 3);
    expect(sampleReplayFrame(r, 1e9)).toEqual(r.frames[r.frames.length - 1]);
  });

  it('MLP policy runs in sim; invalid actions/policies are sanitised', () => {
    const agents = vs('2v2', 4);
    const n = OBS_SIZE * 16 + 16 + 16 * ACT_SIZE + ACT_SIZE;
    agents[0] = { ...agents[0], policy: { kind: 'mlp', version: 't', layers: [OBS_SIZE, 16, ACT_SIZE], weights: Array.from({ length: n }, (_, i) => Math.sin(i) * 0.5) } };
    agents[1] = { ...agents[1], policy: { kind: 'mlp', version: 'bad', layers: [3, 2], weights: [1, 2] } };
    const r = runMatch(cfg(4), agents);
    expect(r.frames.every((f) => f.every((v) => Number.isFinite(v)))).toBe(true);
  });
});

describe('1v1 duel format', () => {
  it('FORMATS has 1v1 with one agent per side', () => {
    expect(FORMATS['1v1']).toMatchObject({ id: '1v1', teams: 2, perTeam: 1 });
    const a = baselineAgents('1v1', 0, 5), b = baselineAgents('1v1', 1, 5);
    expect(a).toHaveLength(1); expect(b).toHaveLength(1);
    expect(a[0].team).toBe(0); expect(b[0].team).toBe(1);
  });
  it('completes with a valid result and is deterministic', () => {
    const agents = vs('1v1', 21);
    const r = runMatch(cfg(21, '1v1'), agents);
    const r2 = runMatch(cfg(21, '1v1'), vs('1v1', 21));
    expect(r.result.checksum).toBe(r2.result.checksum);
    expect(JSON.stringify(r)).toBe(JSON.stringify(r2));
    expect(r.agents).toHaveLength(2);
    expect(r.result.agentStats).toHaveLength(2);
    expect(r.result.teamScores).toHaveLength(2);
    expect(r.result.duration).toBeLessThanOrEqual(FORMATS['1v1'].timeLimitSec + 1e-6);
    for (const f of r.frames) { expect(f).toHaveLength(2 * FRAME_STRIDE); expect(f.every((v) => Number.isFinite(v))).toBe(true); }
    expect(['team-wipe', 'time', 'draw']).toContain(r.result.reason);
    expect(r.events[r.events.length - 1].type).toBe('end');
    if (r.result.reason === 'team-wipe') {
      expect(r.result.agentStats.filter((s) => s.survived).map((s) => s.team)).toEqual([r.result.winnerTeam]);
    }
  });
  it('spawns on opposite sides and every tactic/preset runs with no allies', () => {
    const sim = new MatchSim(cfg(3, '1v1'), vs('1v1', 3));
    const f = sim.frame();
    expect(f[0]).toBeLessThan(-2); expect(f[FRAME_STRIDE]).toBeGreaterThan(2);
    for (const p of Object.keys(PRESETS) as PresetId[]) {
      for (const tactic of ['focus-fire', 'defensive-formation', 'support-strongest', 'protect-weakest', 'target-isolation', 'distributed-attack', 'arena-control'] as const) {
        const me = presetTeam(p, 0, 1)[0];
        const coordMax = { ...me, strategy: { ...me.strategy, teamTactic: tactic, params: { ...me.strategy.params, teamCoordination: 1 } } };
        const r = runMatch(cfg(11, '1v1', { timeLimitSec: 8 }), [coordMax, ...baselineAgents('1v1', 1, 11)]);
        expect(r.frames.every((fr) => fr.every((v) => Number.isFinite(v)))).toBe(true);
        expect(r.events.some((e) => e.type === 'signal')).toBe(false); // no allies → no team signals
      }
    }
  });
  it('duels resolve: most end by KO, no side bias, MatchSim == runMatch', () => {
    let ko = 0; const wins = [0, 0]; const N = 30;
    for (let s = 1; s <= N; s++) {
      const r = runMatch(cfg(500 + s, '1v1'), mirrorTeams('1v1', s));
      if (r.result.reason === 'team-wipe') ko++;
      if (r.result.winnerTeam !== null) wins[r.result.winnerTeam]++;
    }
    expect(ko / N).toBeGreaterThan(0.4);
    expect(wins[0]).toBeGreaterThan(N * 0.2); expect(wins[1]).toBeGreaterThan(N * 0.2);
    const agents = vs('1v1', 8);
    const sim = new MatchSim(cfg(8, '1v1'), agents);
    while (!sim.done) sim.step();
    expect(sim.finish().result.checksum).toBe(runMatch(cfg(8, '1v1'), agents).result.checksum);
  });
});

describe('training', () => {
  it('trainPolicy runs ES and reports real numbers', () => {
    const agent: AgentSpec = presetTeam('balanced-tactician', 0, 1)[0];
    const progress: number[] = [];
    const res = trainPolicy({ agent, episodes: 48, seed: 7, evalEpisodes: 20, onProgress: (p) => progress.push(p.episode) });
    expect(res.episodesRun).toBe(48);
    expect(res.progress.length).toBe(4);
    expect(progress).toEqual(res.progress.map((p) => p.episode));
    expect(res.policy.kind).toBe('mlp');
    for (const p of res.progress) for (const v of [p.winRate, p.koRate, p.energyEff]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    const e = res.eval;
    for (const v of [e.baselineBefore, e.baselineAfter, e.heldOutBefore, e.heldOutAfter]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    expect(e.improved).toBe(e.heldOutAfter - e.heldOutBefore >= 0.05);
    // the trained policy is usable by the sim and by evaluate()
    const rep = evaluate({ ...agent, policy: res.policy }, 'held-out', 4, 7);
    expect(rep.episodes).toBe(4);
    expect(rep.wins + rep.losses + rep.draws).toBe(4);
  }, 60000);
});
