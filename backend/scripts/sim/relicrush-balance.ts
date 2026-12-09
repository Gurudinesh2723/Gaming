/**
 * Relic Rush balance probe: runs seeded house bot matches and prints stage lengths, eliminations by reason, preset
 * results and final podiums. Usage: npx tsx backend/scripts/sim/relicrush-balance.ts [matches] [runners]
 */
import { RELICRUSH } from '../../src/sim/games/relicrush';
import type { Participant } from '../../src/sim/games/types';

const N = Number(process.argv[2] ?? 20);
const P = Number(process.argv[3] ?? 16);
const reasons: Record<string, number> = {};
const stageLen: number[][] = [];
const presetWins: Record<string, number> = {};
const presetPlace: Record<string, number[]> = {};
let dur = 0, minDur = 1e9, maxDur = 0, stumbles = 0, shortcuts = 0, saves = 0, capped = 0, coins = 0;
const t0 = Date.now();
for (let m = 0; m < N; m++) {
  const seed = 1000 + m * 7919;
  const parts: Participant[] = [];
  for (let i = 0; i < P; i++) parts.push(...RELICRUSH.houseParticipants('ffa16', i, seed));
  const gm = RELICRUSH.createMatch({ seed, modeId: P === 16 ? 'ffa16' : 'ffa8', participants: parts });
  const rep = gm.finish();
  dur += rep.result.duration; minDur = Math.min(minDur, rep.result.duration); maxDur = Math.max(maxDur, rep.result.duration);
  let goT = 0;
  for (const e of rep.events) {
    if (e.type === 'go') goT = e.t;
    if (e.type === 'caught') reasons[String(e.reason)] = (reasons[String(e.reason)] ?? 0) + 1;
    if (e.type === 'stage_end') { (stageLen[Number(e.stage)] ??= []).push(e.t - goT); if (e.capped) capped++; }
  }
  rep.result.stats.forEach((s, i) => {
    const pr = (parts[i].strategy as { preset: string }).preset;
    (presetPlace[pr] ??= []).push(Number(s.place));
    if (s.place === 1) presetWins[pr] = (presetWins[pr] ?? 0) + 1;
    stumbles += Number(s.stumbles); shortcuts += Number(s.shortcuts); saves += Number(s.saves); coins += Number(s.coins);
  });
}
console.log(`${N} matches of ${P} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log(`duration avg ${(dur / N).toFixed(1)} s, min ${minDur.toFixed(1)}, max ${maxDur.toFixed(1)}, capped stages ${capped}`);
console.log('stage race lengths', stageLen.map((a) => (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1)).join(' / '));
console.log('eliminations', reasons);
console.log(`per runner per match: stumbles ${(stumbles / N / P).toFixed(2)}, saves ${(saves / N / P).toFixed(2)}, shortcuts ${(shortcuts / N / P).toFixed(2)}, coins ${(coins / N / P).toFixed(1)}`);
for (const [k, v] of Object.entries(presetPlace)) console.log(`  ${k.padEnd(10)} n=${v.length} avg place ${(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2)} wins ${presetWins[k] ?? 0}`);
