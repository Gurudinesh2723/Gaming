/**
 * Training: Evolution Strategies (antithetic sampling) over a small tanh MLP used as a HYBRID RESIDUAL
 * on top of the agent's rule policy (see policy.ts). Output layer starts at zero ⇒ the untrained policy
 * equals the configured rule strategy.
 *
 * Episode = one simulated 2v2 match (TRAIN_MATCH_SEC) of two copies of the agent vs house baseline bots.
 * Each generation: 6 antithetic pairs (12 episodes) sharing a match seed per pair (common random numbers),
 * fitness normalised by the generation's std, plain gradient step + L2 decay of the output layer toward
 * the rule policy. Elitism: the returned weights are the generation centre with the best population-mean
 * reward (generation 0 = untrained rule-equivalent policy), so training cannot silently run away.
 * Reward = win(+1)/loss(−1) + 0.15·(points for − points against) + 2·(damage dealt − damage taken)/agent.
 * Evaluation is real: before/after win rate on (a) baseline seeds that overlap the training seed range,
 * (b) held-out seeds from a disjoint range (different opponent line-ups). `improved` requires the held-out
 * win rate to rise by ≥ 5 percentage points over ≥ 20 matches per set.
 */
import type { AgentSpec, EvalReport, FormatId, PolicySpec, TrainOptions, TrainProgress, TrainResult } from './types';
import { RULES_VERSION } from './types';
import type { ArenaId } from './types';
import { baselineAgents } from './baseline';
import { MLP_LAYERS, mlpParamCount, validPolicy } from './policy';
import { gaussian, mulberry32 } from './rng';
import { runMatch } from './sim';

export const TRAIN_MATCH_SEC = 30;
const HELD_OUT_BASE = 2_000_000;
const ARENA_CYCLE: ArenaId[] = ['titanium', 'obsidian', 'storm', 'solar'];

interface EpisodeOutcome { reward: number; win: number; loss: number; draw: number; ko: number; energyEff: number }

function teamOf(agent: AgentSpec, policy: PolicySpec, team: number, perTeam: number): AgentSpec[] {
  const out: AgentSpec[] = [];
  for (let i = 0; i < perTeam; i++) out.push({ ...agent, id: `${agent.id}#${i}`, name: perTeam > 1 ? `${agent.name} ${i + 1}` : agent.name, team, policy });
  return out;
}

/** One match: agent team vs house team. Side alternates with seed parity so neither side is favoured. */
export function playEpisode(agent: AgentSpec, policy: PolicySpec, seed: number, format: FormatId = '2v2', timeLimitSec = TRAIN_MATCH_SEC): EpisodeOutcome {
  const myTeam = seed % 2;
  const perTeam = format === '1v1' ? 1 : format === '4v4' ? 4 : format === '5v5' ? 5 : 2;
  const mine = teamOf(agent, policy, myTeam, perTeam);
  const opp = baselineAgents(format, 1 - myTeam, seed);
  const agents = myTeam === 0 ? [...mine, ...opp] : [...opp, ...mine];
  const replay = runMatch({ seed, format, arena: ARENA_CYCLE[seed % ARENA_CYCLE.length], timeLimitSec, rulesVersion: RULES_VERSION }, agents);
  const res = replay.result;
  const win = res.winnerTeam === myTeam ? 1 : 0;
  const loss = res.winnerTeam === 1 - myTeam ? 1 : 0;
  let dd = 0, dt = 0, ee = 0;
  for (const s of res.agentStats) if (s.team === myTeam) { dd += s.damageDealt; dt += s.damageTaken; ee += s.energyEfficiency; }
  const pf = res.teamScores[myTeam], pa = res.teamScores[1 - myTeam];
  const reward = win - loss + 0.15 * (pf - pa) + (2 * (dd - dt)) / perTeam;
  const kos = res.agentStats.filter((s) => s.team !== myTeam && !s.survived).length;
  return { reward, win, loss, draw: win || loss ? 0 : 1, ko: kos / perTeam, energyEff: ee / perTeam };
}

function evalSeeds(agent: AgentSpec, policy: PolicySpec, seeds: number[]): EvalReport {
  let wins = 0, losses = 0, draws = 0, rew = 0, ko = 0, ee = 0;
  for (const s of seeds) {
    const o = playEpisode(agent, policy, s);
    wins += o.win; losses += o.loss; draws += o.draw; rew += o.reward; ko += o.ko; ee += o.energyEff;
  }
  const n = Math.max(1, seeds.length);
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { episodes: seeds.length, wins, losses, draws, winRate: r(wins / n), avgReward: r(rew / n), koRate: r(ko / n), energyEff: r(ee / n) };
}

const baselineSeeds = (seed: number, n: number) => Array.from({ length: n }, (_, i) => (seed % 1_000_000) + i);
const heldOutSeeds = (seed: number, n: number) => Array.from({ length: n }, (_, i) => HELD_OUT_BASE + (seed % 1_000_000) * 7 + i);

/** Win-rate evaluation of an agent (2 copies, 2v2, TRAIN_MATCH_SEC) vs house bots on baseline or held-out seeds. */
export function evaluate(agent: AgentSpec, opponents: 'baseline' | 'held-out', episodes: number, seed: number): EvalReport {
  const n = Math.max(1, Math.min(500, Math.floor(episodes)));
  const seeds = opponents === 'held-out' ? heldOutSeeds(seed >>> 0, n) : baselineSeeds(seed >>> 0, n);
  return evalSeeds(agent, agent.policy ?? { kind: 'rule' }, seeds);
}

export function trainPolicy(opts: TrainOptions): TrainResult {
  const agent = opts.agent;
  const seed = (opts.seed ?? 1) >>> 0;
  const episodes = Math.max(8, Math.min(2000, Math.floor(opts.episodes || 0)));
  const nEval = Math.max(20, Math.min(200, Math.floor(opts.evalEpisodes ?? 24)));
  const rng = mulberry32(seed ^ 0xabcdef);
  const layers = MLP_LAYERS.slice();
  const nParams = mlpParamCount(layers);

  // init: start from an existing compatible MLP, else random hidden layer + zero output layer (= rule policy)
  let theta: number[];
  const startPolicy: PolicySpec = agent.policy && validPolicy(agent.policy) ? agent.policy : { kind: 'rule' };
  if (startPolicy.kind === 'mlp' && startPolicy.weights.length === nParams && startPolicy.layers.join() === layers.join()) theta = startPolicy.weights.slice();
  else {
    theta = new Array(nParams).fill(0);
    const nin = layers[0], nh = layers[1];
    for (let i = 0; i < nin * nh; i++) theta[i] = gaussian(rng) / Math.sqrt(nin);
  }
  const mk = (w: number[]): PolicySpec => ({ kind: 'mlp', version: `es-${seed}`, layers, weights: w.map((v) => Math.round(v * 1e5) / 1e5) });

  const baselineBefore = evalSeeds(agent, startPolicy, baselineSeeds(seed, nEval));
  const heldOutBefore = evalSeeds(agent, startPolicy, heldOutSeeds(seed, nEval));

  const pairs = 6;
  const perGen = pairs * 2;
  const gens = Math.max(1, Math.floor(episodes / perGen));
  const sigma = 0.05, lr = 0.004, decay = 0.01;
  const outStart = layers[0] * layers[1] + layers[1]; // output layer params (decayed toward 0 = rule policy)
  const progress: TrainProgress[] = [];
  let episodesRun = 0;
  let seedCursor = seed % 1_000_000;
  let bestTheta = theta.slice(), bestScore = -Infinity;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  for (let g = 0; g < gens; g++) {
    const eps: number[][] = [];
    const rets: [number, number][] = [];
    let wins = 0, rewSum = 0, koSum = 0, eeSum = 0;
    for (let k = 0; k < pairs; k++) {
      const e = Array.from({ length: nParams }, () => gaussian(rng));
      eps.push(e);
      const s = seedCursor++; // common random numbers for the antithetic pair
      const plus = playEpisode(agent, mk(theta.map((v, i) => v + sigma * e[i])), s);
      const minus = playEpisode(agent, mk(theta.map((v, i) => v - sigma * e[i])), s);
      rets.push([plus.reward, minus.reward]);
      for (const o of [plus, minus]) { wins += o.win; rewSum += o.reward; koSum += o.ko; eeSum += o.energyEff; }
      episodesRun += 2;
    }
    // population mean reward estimates performance around theta; keep the best centre seen (elitism)
    const genMean = rewSum / perGen;
    if (genMean > bestScore) { bestScore = genMean; bestTheta = theta.slice(); }
    const all = rets.flat();
    const mean = all.reduce((a, b) => a + b, 0) / all.length;
    const std = Math.sqrt(all.reduce((a, b) => a + (b - mean) ** 2, 0) / all.length) || 1;
    for (let i = 0; i < nParams; i++) {
      let gi = 0;
      for (let k = 0; k < pairs; k++) gi += ((rets[k][0] - rets[k][1]) / std) * eps[k][i];
      gi /= 2 * pairs * sigma;
      theta[i] += lr * gi - (i >= outStart ? decay * theta[i] : 0);
      if (!Number.isFinite(theta[i])) theta[i] = 0;
    }
    const p: TrainProgress = { episode: episodesRun, winRate: r(wins / perGen), avgReward: r(genMean), energyEff: r(eeSum / perGen), koRate: r(koSum / perGen) };
    progress.push(p);
    opts.onProgress?.(p);
  }
  theta = bestTheta;
  const policy = mk(theta);
  const baselineAfter = evalSeeds(agent, policy, baselineSeeds(seed, nEval));
  const heldOutAfter = evalSeeds(agent, policy, heldOutSeeds(seed, nEval));
  const improved = nEval >= 20 && heldOutAfter.winRate - heldOutBefore.winRate >= 0.05;
  return {
    policy, progress, episodesRun,
    eval: { baselineBefore: baselineBefore.winRate, baselineAfter: baselineAfter.winRate, heldOutBefore: heldOutBefore.winRate, heldOutAfter: heldOutAfter.winRate, improved },
  };
}
