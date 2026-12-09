import { runMatch, presetStrategy, defaultTop, PRESETS, RULES_VERSION, computeStats } from '../../src/sim/index';
import type { AgentSpec, PresetId } from '../../src/sim/index';
const a = (process.argv[2] ?? 'aggressive-hunter') as PresetId, b = (process.argv[3] ?? 'defensive-guardian') as PresetId;
const mk = (p: PresetId, team: number, i: number): AgentSpec => ({ id: `${p}${i}`, name: p, ownerId: 'x', ownerName: 'x', team, top: defaultTop(PRESETS[p].recommendedClass), strategy: presetStrategy(p), policy: { kind: 'rule' } });
console.log(a, computeStats(defaultTop(PRESETS[a].recommendedClass)));
console.log(b, computeStats(defaultTop(PRESETS[b].recommendedClass)));
let w = [0, 0, 0]; const ko: Record<string, number> = {};
let dd=[0,0], dt=[0,0], dur=0;
for (let s = 1; s <= 40; s++) {
  const t = s % 2;
  const ags = [mk(a, t, 0), mk(a, t, 1), mk(b, 1 - t, 2), mk(b, 1 - t, 3)].sort((x, y) => x.team - y.team);
  const r = runMatch({ seed: s, format: '2v2', arena: 'titanium', rulesVersion: RULES_VERSION }, ags).result;
  dur += r.duration;
  if (r.winnerTeam === null) w[2]++; else w[r.winnerTeam === t ? 0 : 1]++;
  for (const st of r.agentStats) { const side = st.team === t ? 0 : 1; dd[side]+=st.damageDealt; dt[side]+=st.damageTaken; if (st.koKind) ko[`${side ? b : a}:${st.koKind}`] = (ko[`${side ? b : a}:${st.koKind}`] ?? 0) + 1; }
}
console.log({ winsA: w[0], winsB: w[1], draws: w[2], ko, dd, dt, dur: dur/40 });
