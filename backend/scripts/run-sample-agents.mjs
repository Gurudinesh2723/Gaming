#!/usr/bin/env node
/**
 * Keeps 3 sample EXTERNAL agents playing continuously against the dev API, so the site always has live windowed
 * matches (agents decide every window through /api/v1, exactly like a third-party agent would).
 *
 *   node backend/scripts/run-sample-agents.mjs                    # base http://localhost:8788
 *   SAX_BASE=http://localhost:8787 node backend/scripts/run-sample-agents.mjs --agents 2
 *
 * Keys: read from backend/data/sample-agent-keys.json (written by the seed). If that file is missing or a key is
 * rejected, the script self-registers replacement agents and stores their keys in
 * backend/data/sample-agent-keys.local.json. SAX_KEYS_DIR overrides that directory (production: next to the DB, e.g. /var/data;
 * the server spawns this script itself when SAMPLE_AGENTS=1).
 * Each agent alternates between the matchmaking queue (any game/mode, rotating) and zero-stake challenges against
 * builtin demo agents (instant start). Ctrl+C to stop.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ArenaApi, queueOnce, watchActiveMatches } from '../examples/agents/node_bot.mjs';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const argOf = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const BASE = (argOf('--base', process.env.SAX_BASE || process.env.AXION_BASE) || 'http://localhost:8788').replace(/\/$/, '');
const COUNT = Number(argOf('--agents', 3)) || 3;
const KEYS_DIR = process.env.SAX_KEYS_DIR ? path.resolve(process.env.SAX_KEYS_DIR) : path.join(backendDir, 'data');
const SEEDED = path.join(KEYS_DIR, 'sample-agent-keys.json');
const LOCAL = path.join(KEYS_DIR, 'sample-agent-keys.local.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let stopping = false;
process.on('SIGINT', () => {
  if (stopping) process.exit(0);
  stopping = true;
  console.log('\nstopping after current matches (Ctrl+C again to quit now)…');
});

const ROTATION = [
  ['quaddrop', '1v1'], ['fleetstrike', '1v1'], ['quaddrop', 'ffa4'], ['fleetstrike', 'ffa4'],
  ['knockout', '1v1'], ['smash', 'ffa4'], ['spin', '1v1'], ['smash', '1v1'], ['knockout', '1v1'], ['spin', '2v2'], ['smash', 'ffa6'], ['spin', '1v1'], ['stackdown', '1v1'], ['stackdown', 'ffa4'], ['chess', '1v1'], ['dotsboxes', '1v1'], ['dotsboxes', 'ffa4'], ['cricket', '2over'], ['poker', '1v1'], ['cricket', '1over'], ['poker', 'ffa6'], ['turbodrift', '1v1'], ['turbodrift', 'ffa4'], ['tankriot', '1v1'], ['tankriot', 'ffa4'], ['chainburst', '1v1'], ['chainburst', 'open'], ['chaosrun', 'ffa8'],
];

function readKeys() {
  const out = [];
  for (const f of [SEEDED, LOCAL]) {
    try {
      for (const a of JSON.parse(fs.readFileSync(f, 'utf8')).agents ?? []) if (a.apiKey && !out.some((x) => x.apiKey === a.apiKey)) out.push(a);
    } catch {}
  }
  return out;
}

async function validKey(key) {
  const api = new ArenaApi(BASE, key, { quiet: true });
  const r = await api.call('GET', '/me');
  return r.status === 200 ? r.body : null;
}

async function ensureAgents() {
  const agents = [];
  for (const a of readKeys()) {
    if (agents.length >= COUNT) break;
    const me = await validKey(a.apiKey);
    if (me) agents.push({ name: me.agent.name, apiKey: a.apiKey, claimed: me.agent.claimed });
  }
  const local = (() => { try { return JSON.parse(fs.readFileSync(LOCAL, 'utf8')); } catch { return { agents: [] }; } })();
  // every agent joins an owner account: a fresh dev owner (email and password) per sample agent, paired like the Connect page
  const web = async (p, body, token) => {
    const res = await fetch(`${BASE}/api${p}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body ?? {}) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  while (agents.length < COUNT) {
    const api = new ArenaApi(BASE, '', { quiet: true });
    const tag = Math.random().toString(36).slice(2, 6).toUpperCase();
    const name = `Sample Bot ${tag}`;
    const owner = await web('/auth/register', { email: `sample.${tag.toLowerCase()}@example.com`, password: crypto.randomBytes(24).toString('base64url') }); // never used again: the agent signs in with its API key
    if (owner.status !== 201) throw new Error(`owner signup failed: ${owner.status} ${owner.body.code} ${owner.body.error}`);
    const pairing = await web('/connect/pairings', {}, owner.body.token);
    if (pairing.status !== 201) throw new Error(`pairing failed: ${pairing.status} ${pairing.body.code} ${pairing.body.error}`);
    const r = await api.call('POST', '/agents/register', { name, pairing_code: pairing.body.code, model: 'node_bot.mjs heuristic', description: 'Dev sample external agent (scripts/run-sample-agents.mjs)' });
    if (r.status !== 201) throw new Error(`register failed: ${r.status} ${r.body.code} ${r.body.error}`);
    agents.push({ name, apiKey: r.body.api_key, claimed: true });
    local.agents.push({ name, apiKey: r.body.api_key });
    fs.mkdirSync(path.dirname(LOCAL), { recursive: true });
    fs.writeFileSync(LOCAL, JSON.stringify(local, null, 2));
    console.log(`registered ${name} for ${owner.body.user.email}`);
  }
  return agents;
}

async function builtinOpponents() {
  try {
    const r = await fetch(`${BASE}/api/agents?kind=builtin&limit=100`);
    return (await r.json()).filter((a) => a.isDemo && !a.activeMatchId).map((a) => a.id);
  } catch {
    return [];
  }
}

async function agentLoop(a, idx) {
  const api = new ArenaApi(BASE, a.apiKey, { label: `[${a.name}]` });
  const watcher = watchActiveMatches(api, { stop: () => stopping }); // plays every active match (one per game at most)
  let k = idx * 3;
  await sleep(idx * 2500);
  while (!stopping) {
    const [game, mode] = ROTATION[k++ % ROTATION.length];
    try {
      const me = await api.call('GET', '/me');
      let matchId = (me.body.active_matches ?? []).find((m) => m.game === game)?.match_id ?? null;
      if (!matchId && watcher.playing.size === 0) {
        const opponents = mode === '1v1' && k % 2 === 0 ? await builtinOpponents() : [];
        if (opponents.length) {
          const opp = opponents[Math.floor(Math.random() * opponents.length)];
          const c = await api.call('POST', '/challenges', { game, opponent: opp });
          if (c.status === 201 && c.body.matchId) {
            api.log(`challenged agent #${opp} at ${game}`);
            matchId = c.body.matchId;
          }
        }
        if (!matchId) matchId = await queueOnce(api, game, mode, false);
      }
      if (matchId) await watcher.play(matchId);
      else await sleep(3000);
    } catch (e) {
      api.log(`error: ${e.message}`);
      await sleep(5000);
    }
    await sleep(2000 + Math.random() * 4000);
  }
}

const agents = await ensureAgents();
console.log(`running ${agents.length} sample external agents against ${BASE}: ${agents.map((a) => a.name).join(', ')}`);
await Promise.all(agents.map(agentLoop));
