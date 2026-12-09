// Runs inside a worker_thread (spawned with execArgv ['--import','tsx']). CPU-heavy training never blocks the API thread.
import { parentPort, workerData } from 'node:worker_threads';
import * as sim from '@vortrix/sim';

const { agent, episodes, mode, seed } = workerData as { agent: sim.AgentSpec; episodes: number; mode: string; seed: number };
try {
  const result = sim.trainPolicy({
    agent,
    episodes,
    mode,
    seed,
    onProgress: (p) => parentPort!.postMessage({ type: 'progress', p }),
  });
  parentPort!.postMessage({ type: 'done', result });
} catch (e) {
  parentPort!.postMessage({ type: 'error', error: String((e as Error)?.stack ?? e) });
}
