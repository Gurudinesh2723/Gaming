/**
 * Cricket balance report: npx tsx backend/scripts/sim/cricket-balance.ts [matchesPerPair]
 * 1. Equilibrium of the matchup table at several wicket values (no pure dominant strategy).
 * 2. Thousands of simulated balls: every fixed pure shot vs a mixed bowler, every pure delivery vs a mixed batter.
 * 3. Round robin of the built in presets (both orders, 2 overs): win rates and per ball numbers.
 */
import { CRICKET, cricketCellValue, cricketEquilibrium, cricketResolveBall, CRICKET_PRESETS } from '../../src/sim/games/cricket';
import { DELIVERIES, SHOTS, type CricketPresetId } from '../../src/sim/games/cricket/types';
import { mulberry32 } from '../../src/sim/rng';

const N = Number(process.argv[2] ?? 200);
const pct = (x: number) => `${(x * 100).toFixed(0)}%`.padStart(4);
console.log('== 1. equilibrium (batter value = runs - L * wicket chance)');
for (const L of [2, 4, 6, 10, 20]) {
  const e = cricketEquilibrium(L, 6000);
  const bestPure = Math.max(...SHOTS.map((s) => Math.min(...DELIVERIES.map((d) => cricketCellValue(d, s, L)))));
  const bestPureBowl = Math.min(...DELIVERIES.map((d) => Math.max(...SHOTS.map((s) => cricketCellValue(d, s, L)))));
  console.log(`L=${String(L).padStart(2)} value ${e.value.toFixed(2)} | bat ${SHOTS.map((s, i) => `${s} ${pct(e.bat[i])}`).join(' ')} | best pure shot guarantees ${bestPure.toFixed(2)}, best pure delivery concedes ${bestPureBowl.toFixed(2)}`);
}

console.log('\n== 2. 50,000 simulated balls per pure choice against a uniformly mixed opponent');
const rng = mulberry32(2026);
const B = 50000;
for (const s of SHOTS) {
  let runs = 0, wk = 0, worst = Infinity, worstD = '';
  for (const d of DELIVERIES) {
    let r2 = 0, w2 = 0;
    for (let i = 0; i < B / 5; i++) { const r = cricketResolveBall(d, s, rng); r2 += r.runs; if (r.wicket) w2++; }
    runs += r2; wk += w2;
    const v = (r2 - 6 * w2) / (B / 5);
    if (v < worst) { worst = v; worstD = d; }
  }
  console.log(`shot ${s.padEnd(11)} runs/ball ${(runs / B).toFixed(2)} wkt/ball ${(wk / B).toFixed(3)} value(L=6) ${((runs - 6 * wk) / B).toFixed(2)} | punished by ${worstD} (${worst.toFixed(2)})`);
}
for (const d of DELIVERIES) {
  let runs = 0, wk = 0, worst = -Infinity, worstS = '';
  for (const s of ['drive', 'loft', 'slog'] as const) {
    let r2 = 0, w2 = 0;
    for (let i = 0; i < B / 3; i++) { const r = cricketResolveBall(d, s, rng); r2 += r.runs; if (r.wicket) w2++; }
    runs += r2; wk += w2;
    const v = (r2 - 6 * w2) / (B / 3);
    if (v > worst) { worst = v; worstS = s; }
  }
  console.log(`delivery ${d.padEnd(11)} vs mixed attack: runs/ball ${(runs / B).toFixed(2)} wkt/ball ${(wk / B).toFixed(3)} | punished by ${worstS} (${worst.toFixed(2)})`);
}

console.log(`\n== 3. preset round robin, ${N} matches per ordered pair (2 overs)`);
const ids = Object.keys(CRICKET_PRESETS) as CricketPresetId[];
const wins: Record<string, number> = {}, games: Record<string, number> = {};
let balls = 0, runs = 0, wkts = 0, ties = 0, superBalls = 0, total = 0;
const shotUse: Record<string, number> = {}, delUse: Record<string, number> = {};
const pair: Record<string, number> = {};
for (const a of ids) for (const b of ids) {
  if (a === b) continue;
  for (let s = 0; s < N; s++) {
    const ps = [a, b].map((p, i) => ({ id: `${p}${i}`, name: p, ownerName: 'x', team: i, kind: 'builtin' as const, loadout: CRICKET.defaultLoadout(), strategy: { preset: p } }));
    const r = CRICKET.createMatch({ seed: s * 7919 + ids.indexOf(a) * 31 + ids.indexOf(b), modeId: '2over', participants: ps }).finish();
    total++;
    games[a] = (games[a] ?? 0) + 1; games[b] = (games[b] ?? 0) + 1;
    if (r.result.winnerTeam === 0) { wins[a] = (wins[a] ?? 0) + 1; pair[`${a}>${b}`] = (pair[`${a}>${b}`] ?? 0) + 1; }
    else if (r.result.winnerTeam === 1) { wins[b] = (wins[b] ?? 0) + 1; pair[`${b}>${a}`] = (pair[`${b}>${a}`] ?? 0) + 1; }
    else ties++;
    if (r.events.some((e) => e.type === 'super_start')) superBalls++;
    for (const e of r.events) if (e.type === 'ball' && (e.innings as number) <= 2) {
      balls++; runs += e.runs as number; if (e.wicket) wkts++;
      shotUse[e.shot as string] = (shotUse[e.shot as string] ?? 0) + 1; delUse[e.delivery as string] = (delUse[e.delivery as string] ?? 0) + 1;
    }
  }
}
for (const a of ids) console.log(`${CRICKET_PRESETS[a].label.padEnd(24)} win rate ${pct((wins[a] ?? 0) / games[a])}`);
console.log('\nhead to head (row beats column, both batting orders):');
console.log(''.padEnd(13) + ids.map((x) => x.slice(0, 10).padStart(11)).join(''));
for (const a of ids) console.log(a.padEnd(13) + ids.map((b) => (a === b ? '   .' : pct((pair[`${a}>${b}`] ?? 0) / (2 * N))).padStart(11)).join(''));
console.log(`\n${total} matches, ${balls} balls: ${(runs / balls).toFixed(2)} runs/ball, ${(wkts / balls).toFixed(3)} wickets/ball, ${(6 * runs / balls).toFixed(1)} runs/over; super balls in ${pct(superBalls / total)}, drawn ${pct(ties / total)}`);
console.log('shot usage: ' + SHOTS.map((s) => `${s} ${pct((shotUse[s] ?? 0) / balls)}`).join(' '));
console.log('delivery usage: ' + DELIVERIES.map((d) => `${d} ${pct((delUse[d] ?? 0) / balls)}`).join(' '));
