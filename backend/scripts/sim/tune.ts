/** Tuning report: npx tsx backend/scripts/sim/tune.ts */
import { runMatch, baselineAgents, presetStrategy, defaultTop, PRESETS, RULES_VERSION } from '../../src/sim/index';
import type { AgentSpec, FormatId, PresetId } from '../../src/sim/index';

function mirrorTeams(format: FormatId, seed: number): AgentSpec[] {
  const a = baselineAgents(format, 0, seed);
  const b = a.map((x, i) => ({ ...x, id: `m-${i}`, team: 1 }));
  return [...a, ...b];
}
for (const format of ['2v2', '4v4', '5v5', 'ffa4'] as FormatId[]) {
  let dur = 0, timeEnds = 0, kos: Record<string, number> = {}, wins = [0, 0], draws = 0, ms = 0;
  const N = 40;
  for (let s = 1; s <= N; s++) {
    const agents = format.startsWith('ffa') ? [0, 1, 2, 3].flatMap((t) => baselineAgents('ffa4', t, s * 10 + t)) : mirrorTeams(format, s);
    const t0 = performance.now();
    const r = runMatch({ seed: s, format, arena: 'titanium', rulesVersion: RULES_VERSION }, agents);
    ms += performance.now() - t0;
    dur += r.result.duration;
    if (r.result.reason === 'time' || r.result.reason === 'draw') timeEnds++;
    for (const st of r.result.agentStats) if (st.koKind) kos[st.koKind] = (kos[st.koKind] ?? 0) + 1;
    if (r.result.winnerTeam === null) draws++; else if (r.result.winnerTeam < 2) wins[r.result.winnerTeam]++;
  }
  console.log(format, { avgDur: (dur / N).toFixed(1), timeEnds, kos, wins, draws, avgMs: (ms / N).toFixed(1) });
}
// preset behaviour
const presets = Object.keys(PRESETS) as PresetId[];
for (const p of presets) {
  let dashes = 0, coll = 0, surv = 0, dmg = 0, n = 0, wins = 0;
  for (let s = 1; s <= 20; s++) {
    const mine: AgentSpec[] = [0, 1].map((i) => ({ id: `p${i}`, name: p, ownerId: 'x', ownerName: 'x', team: s % 2, top: defaultTop(PRESETS[p].recommendedClass), strategy: presetStrategy(p), policy: { kind: 'rule' } }));
    const opp = baselineAgents('2v2', 1 - (s % 2), s + 500);
    const r = runMatch({ seed: s, format: '2v2', arena: 'titanium', rulesVersion: RULES_VERSION }, s % 2 ? [...opp, ...mine] : [...mine, ...opp]);
    if (r.result.winnerTeam === s % 2) wins++;
    for (const st of r.result.agentStats) if (st.team === s % 2) { dashes += st.dashes; coll += st.collisions; surv += st.survived ? 1 : 0; dmg += st.damageDealt; n++; }
  }
  console.log(p.padEnd(24), `dash ${(dashes / n).toFixed(1)} coll ${(coll / n).toFixed(1)} surv ${(surv / n).toFixed(2)} dmg ${(dmg / n).toFixed(2)} winRate ${(wins / 20).toFixed(2)}`);
}
