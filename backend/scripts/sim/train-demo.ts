import { trainPolicy, presetStrategy, defaultTop, PRESETS } from '../../src/sim/index';
import type { PresetId } from '../../src/sim/index';
const p = (process.argv[2] ?? 'balanced-tactician') as PresetId;
const t0 = performance.now();
const r = trainPolicy({ agent: { id: 'a', name: 'A', ownerId: 'u', ownerName: 'u', team: 0, top: defaultTop(PRESETS[p].recommendedClass), strategy: presetStrategy(p), policy: { kind: 'rule' } }, episodes: Number(process.argv[3] ?? 200), seed: 11, evalEpisodes: 40 });
console.log(p, ((performance.now() - t0) / 1000).toFixed(1) + 's', r.eval, r.progress.filter((_, i) => i % 5 === 0).map((x) => `${x.episode}:${x.winRate}/${x.avgReward}`).join(' '));
