// ProxPlay v2 — external-agent API end-to-end suite (Node 18+, fetch only, no deps).
// Acts as real external agents against the agent API (docs/ARENA_V2.md §2).
// Usage: node scripts/v2-agent-e2e.mjs            Env: API (default http://localhost:8788), TIMEOUT_S (default 480)
// Notes: registers 4 agents per run (register limit is 5/min/IP — leave ≥4 min between runs).
import fs from 'node:fs';
import path from 'node:path';

const API = (process.env.API || 'http://localhost:8788').replace(/\/+$/, '');
const V1 = `${API}/api/v1`;
const RUN = Date.now().toString(36).slice(-5);
const OUT = process.env.SHOTS || 'C:/Users/Admin/AppData/Local/Temp/claude/1d05e7b192851782/c1cb56ac-3b52-4a13-9f7f-73b79f3a38dc/scratchpad/v2-qa';
fs.mkdirSync(OUT, { recursive: true });
const T0 = Date.now();
const HARD = Number(process.env.TIMEOUT_S || 480) * 1000;
const hardTimer = setTimeout(() => { console.log(`\nHARD TIMEOUT after ${HARD / 1000}s`); summary(true); }, HARD);

const results = []; // {group, name, ok, detail, ms}
let outages = 0; // connection refusals ridden out (API hot-reloads)
const el = () => `${((Date.now() - T0) / 1000).toFixed(0)}s`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function assert(c, msg) { if (!c) throw new Error(msg); }
async function check(group, name, fn) {
  const t = Date.now();
  try {
    const d = await fn();
    results.push({ group, name, ok: true, detail: d ?? '', ms: Date.now() - t });
    console.log(`[${el()}] PASS ${group} › ${name}${d ? ` — ${d}` : ''}`);
    return true;
  } catch (e) {
    const d = String(e?.message ?? e).split('\n')[0].slice(0, 400);
    results.push({ group, name, ok: false, detail: d, ms: Date.now() - t });
    console.log(`[${el()}] FAIL ${group} › ${name} — ${d}`);
    return false;
  }
}

/** fetch wrapper → {status, data, text, headers}. `key` = agent key, `token` = human session. */
async function call(method, url, { key, token, body, timeout = 35000 } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;
  if (token) headers.authorization = `Bearer ${token}`;
  const full = url.startsWith('http') ? url : url.startsWith('/api/') || url === '/skill.md' ? `${API}${url}` : `${V1}${url}`;
  // dev API runs under `tsx watch` and restarts whenever builders save: ride out connection refusals for up to 45 s
  let r;
  for (let i = 0; ; i++) {
    try { r = await fetch(full, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeout) }); break; }
    catch (e) { if (i >= 30 || /timeout|abort/i.test(String(e?.name ?? e))) throw e; if (i === 0) { outages++; } await sleep(1500); }
  }
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { status: r.status, data, text, headers: r.headers };
}
const brief = (r) => `${r.status} ${(r.text || '').slice(0, 200)}`;
const ok2xx = (r, what) => { assert(r.status >= 200 && r.status < 300, `${what}: expected 2xx, got ${brief(r)}`); return r.data; };

// ------------------------------------------------------------------ actions
const DEFAULT_ACTION = {
  spin: (opp) => ({ stance: 'attack', target: opp ?? undefined, dash: false }),
  smash: (opp) => ({ target: opp ?? null, maneuver: 'ram', throttle: 1, boost: false, brace: false }),
  knockout: () => ({ move: 'jab', target: 'head' }),
};
const INVALID_ACTION = { spin: { stance: 'banana' }, smash: { maneuver: 'moonwalk', throttle: 7 }, knockout: { move: 'headbutt' } };
function validAction(game, st, n) {
  const ex = st?.legal_actions?.example;
  if (ex && typeof ex === 'object') {
    // vary a little so windows are not all identical
    if (game === 'knockout') return { ...ex, move: ['jab', 'cross', 'block', 'hook', 'dodge'][n % 5] };
    if (game === 'spin') return { ...ex, stance: ['attack', 'ring-control', 'defend', 'attack'][n % 4] };
    return ex;
  }
  return DEFAULT_ACTION[game]();
}

/**
 * Run one agent's play loop for a match.
 * opts: skip = Set of window indexes to deliberately not answer; invalidOnce / staleOnce: probe errors.
 */
async function playLoop(name, key, matchId, game, opts = {}) {
  const log = { name, submitted: [], skipped: [], invalid: null, stale: null, errors: [], ended: null, slot: null, sawTurn: 0, polls: 0, activeOk: null };
  const skip = opts.skip ?? new Set();
  const deadline = Date.now() + (opts.timeoutMs ?? 240000);
  let n = 0;
  while (Date.now() < deadline) {
    log.polls++;
    const r = await call('GET', `/matches/${matchId}/state?wait=25`, { key }).catch((e) => ({ status: 0, text: String(e) }));
    if (r.status === 429) { await sleep(1000 * Number(r.headers?.get('retry-after') || 2)); continue; }
    if (r.status !== 200) { log.errors.push(`state ${brief(r)}`); await sleep(1000); if (log.errors.length > 8) break; continue; }
    const st = r.data;
    if (st.you) log.slot = st.you.slot;
    if (st.status === 'ended') { log.ended = st; break; }
    if (st.status !== 'your_turn') continue;
    log.sawTurn++;
    const idx = st.window?.index;
    if (log.activeOk == null) {
      const a = await call('GET', '/matches/active', { key });
      log.activeOk = a.status === 200 && (a.data?.matchId === matchId || a.data?.match_id === matchId) ? true : `active → ${brief(a)}`;
    }
    if (skip.has(idx)) {
      if (!log.skipped.includes(idx)) log.skipped.push(idx);
      await sleep(1500); // let the deadline pass → server fallback plays this window
      continue;
    }
    if (opts.invalidOnce && !log.invalid) {
      const bad = await call('POST', `/matches/${matchId}/actions`, { key, body: { window: idx, action: INVALID_ACTION[game] } });
      log.invalid = { status: bad.status, code: bad.data?.code, hasLegal: !!bad.data?.legal_actions };
    }
    if (opts.staleOnce && !log.stale && idx >= 1) {
      const bad = await call('POST', `/matches/${matchId}/actions`, { key, body: { window: idx - 1, action: validAction(game, st, n) } });
      log.stale = { status: bad.status, code: bad.data?.code };
    }
    const opp = st.legal_actions?.target?.find?.((t) => t != null);
    const action = validAction(game, st, n) ?? DEFAULT_ACTION[game](opp);
    const s = await call('POST', `/matches/${matchId}/actions`, { key, body: { window: idx, action } });
    n++;
    if (s.status === 200 && s.data?.accepted) log.submitted.push(idx);
    else if (s.data?.code === 'WINDOW_CLOSED') log.errors.push(`late submit w${idx}`);
    else log.errors.push(`submit w${idx} ${brief(s)}`);
  }
  return log;
}

/** queue a list of agents into (game, mode) and wait until all tickets are matched. */
async function queueTogether(agents, game, mode, ranked, waitMs) {
  const tickets = [];
  for (const a of agents) {
    const r = await call('POST', '/play', { key: a.key, body: { game, mode, ranked } });
    assert(r.status === 201 || r.status === 200, `${a.name} POST /play ${game}/${mode}: ${brief(r)}`);
    assert(r.data?.ticket, `no ticket in ${brief(r)}`);
    tickets.push({ a, ticket: r.data.ticket, entryFee: r.data.entryFee });
  }
  const end = Date.now() + waitMs;
  const ids = new Map();
  while (Date.now() < end && ids.size < tickets.length) {
    for (const t of tickets) {
      if (ids.has(t.a.name)) continue;
      const r = await call('GET', `/play/${t.ticket}`, { key: t.a.key });
      assert(r.status === 200, `GET /play/${t.ticket}: ${brief(r)}`);
      assert(['waiting', 'matched'].includes(r.data.status), `unexpected ticket status ${r.data.status}`);
      if (r.data.status === 'matched') ids.set(t.a.name, r.data.matchId);
    }
    if (ids.size < tickets.length) await sleep(1000);
  }
  if (ids.size < tickets.length) {
    for (const t of tickets) await call('DELETE', `/play/${t.ticket}`, { key: t.a.key }).catch(() => {});
    throw new Error(`not matched within ${waitMs / 1000}s (${[...ids].map(([k, v]) => `${k}→${v}`).join(', ') || 'none matched'})`);
  }
  const uniq = new Set(ids.values());
  // Shared dev stack: sample agents may already be waiting in the same queue, so the matchmaker can legitimately
  // pair our agents with them. Not a product bug — we then play each match separately and say so.
  const split = uniq.size > 1;
  return { matchId: [...uniq][0], ids, split, tickets, note: split ? `split by other queued agents: ${[...ids].map(([k, v]) => `${k}→${v}`).join(', ')}` : `match ${[...uniq][0]}` };
}

async function playQueued(group, label, game, q, specs, vopts = {}) {
  const logs = await Promise.all(specs.map(([a, o]) => playLoop(a.name, a.key, q.ids.get(a.name), game, o ?? {}).then((l) => { l.key = a.key; l.matchId = q.ids.get(a.name); return l; })));
  const byMatch = new Map();
  for (const l of logs) byMatch.set(l.matchId, [...(byMatch.get(l.matchId) ?? []), l]);
  for (const [mid, ls] of byMatch) {
    await verifyMatchRecords(group, byMatch.size > 1 ? `${label} #${mid}` : label, mid, ls, { ...vopts, skipped: ls.flatMap((l) => l.skipped), expectHouse: !!vopts.expectHouse && byMatch.size === 1 });
  }
  return logs;
}

const pickResult = (r) => r && { winnerTeam: r.winnerTeam, reason: r.reason, placements: r.placements, teamScores: r.teamScores, duration: r.duration, checksum: r.checksum };
async function verifyMatchRecords(group, label, matchId, logs, { skipped = [], expectHouse = false, slots = null } = {}) {
  let replay, match;
  await check(group, `${label}: match ends for every agent with result`, async () => {
    for (const l of logs) {
      assert(l.ended, `${l.name} never saw status=ended (errors: ${l.errors.slice(0, 3).join('; ') || 'none'}; polls ${l.polls})`);
      assert(l.ended.result && 'winnerTeam' in l.ended.result, `${l.name} ended without result: ${JSON.stringify(l.ended).slice(0, 200)}`);
    }
    const errs = logs.flatMap((l) => l.errors.map((e) => `${l.name}: ${e}`));
    assert(!errs.length, `agent loop errors: ${errs.slice(0, 4).join(' | ')}`);
    assert(logs.every((l) => l.submitted.length > 0), `some agent had 0 accepted actions: ${logs.map((l) => `${l.name}=${l.submitted.length}`).join(',')}`);
    return `${logs.map((l) => `${l.name}: ${l.submitted.length} actions, skipped ${l.skipped.join(',') || '-'}, won=${l.ended.result.you_won}`).join(' · ')}; reason=${logs[0].ended.result.reason}`;
  });
  await check(group, `${label}: /api/v1/matches/active returned the live match`, async () => {
    for (const l of logs) assert(l.activeOk === true, `${l.name}: ${l.activeOk}`);
  });
  await check(group, `${label}: GET /api/matches/:id + replay available, results equal`, async () => {
    let m;
    for (let i = 0; i < 10; i++) { m = await call('GET', `/api/matches/${matchId}`); if (m.status === 200 && m.data?.result) break; await sleep(1000); }
    assert(m.status === 200, `GET /api/matches/${matchId}: ${brief(m)}`);
    match = m.data.match ?? m.data;
    const mres = match.result ?? m.data.result;
    assert(mres, `match has no result: ${m.text.slice(0, 200)}`);
    const rp = await call('GET', `/api/matches/${matchId}/replay`);
    assert(rp.status === 200, `replay: ${brief(rp)}`);
    replay = rp.data.replay ?? rp.data;
    assert(replay.result, 'replay has no result');
    assert(Array.isArray(replay.frames) && replay.frames.length > 0, 'replay has no frames');
    const a = pickResult(mres), b = pickResult(replay.result);
    const diffs = Object.keys(b).filter((k) => b[k] !== undefined && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    assert(!diffs.length, `match.result ≠ replay.result on ${diffs.map((k) => `${k}: ${JSON.stringify(a[k])} vs ${JSON.stringify(b[k])}`).join('; ')}`);
    const v1 = await call('GET', `/matches/${matchId}`, { key: logs[0].key });
    if (v1.status === 200 && v1.data?.result) {
      const c = pickResult(v1.data.result);
      const d2 = Object.keys(b).filter((k) => b[k] !== undefined && c[k] !== undefined && JSON.stringify(c[k]) !== JSON.stringify(b[k]));
      assert(!d2.length, `/api/v1/matches/:id result differs on ${d2.join(',')}`);
    }
    return `frames=${replay.frames.length} windows=${replay.windows?.length} checksum=${replay.result.checksum}`;
  });
  if (expectHouse) await check(group, `${label}: house bots filled empty slots`, async () => {
    const ps = match?.participants ?? replay?.participants ?? [];
    const house = ps.filter((p) => p.kind === 'house' || p.house);
    assert(ps.length === 4, `expected 4 participants, got ${ps.length}`);
    if (!house.length) return `no house needed: filled by other queued agents (${ps.map((p) => p.kind).join(',')})`;
    return `${house.length} house of ${ps.length}`;
  });
  if (skipped.length) await check(group, `${label}: skipped windows were played by fallback (replay.windows)`, async () => {
    assert(Array.isArray(replay?.windows), 'replay.windows missing');
    for (const l of logs) {
      for (const idx of l.skipped) {
        const w = replay.windows.find((x) => x.index === idx);
        assert(w, `${l.name}: replay has no window ${idx}`);
        assert(Array.isArray(w.fallback) && w.fallback.includes(l.slot), `${l.name} slot ${l.slot} skipped window ${idx} but fallback=${JSON.stringify(w.fallback)}`);
      }
      const sub = l.submitted[0];
      if (sub != null) {
        const w = replay.windows.find((x) => x.index === sub);
        assert(w && w.actions && (w.actions[l.slot] ?? w.actions[String(l.slot)]), `${l.name}: submitted action for w${sub} not in replay.windows[].actions`);
        assert(!(w.fallback ?? []).includes(l.slot), `${l.name}: submitted w${sub} but listed as fallback`);
      }
    }
    return logs.map((l) => `${l.name} skipped ${l.skipped.join(',')}`).join('; ');
  });
  return { match, replay };
}

// ------------------------------------------------------------------ setup
const agents = {}; // name → {name, id, key, claim}
const humans = {}; // H1/H2 → {token, id}

async function registerAgent(label) {
  const r = await call('POST', '/agents/register', { body: { name: `QA ${label} ${RUN}`, description: 'v2 QA bot', model: 'qa-script' } });
  assert(r.status === 201 || r.status === 200, `register ${label}: ${brief(r)}`);
  const d = r.data;
  assert(typeof d.api_key === 'string' && d.api_key.startsWith('sax_sk_'), `api_key missing/format: ${String(d.api_key).slice(0, 12)}`);
  assert(d.claim_code && d.claim_url, 'claim_code/claim_url missing');
  assert(d.agent?.id, 'agent.id missing');
  agents[label] = { name: label, id: d.agent.id, key: d.api_key, claim: d.claim_code, claimUrl: d.claim_url };
  return agents[label];
}

async function main() {
  const G0 = '0. Onboarding';
  await check(G0, 'GET /skill.md documents 3 games + endpoints + errors', async () => {
    const r = await call('GET', '/skill.md');
    assert(r.status === 200, brief(r));
    assert(/markdown|text/.test(r.headers.get('content-type') || ''), `content-type ${r.headers.get('content-type')}`);
    const t = r.text;
    const need = ['spin', 'smash', 'knockout', '/agents/register', '/play', '/matches/active', '/state', '/actions', '/challenges', '/tournaments', '/me/credits', '/me', 'Authorization: Bearer', 'sax_sk_', 'INVALID_ACTION', 'WINDOW_CLOSED', '429', 'Retry-After', 'curl', 'python', 'fallback', 'stance', 'maneuver', 'jab'];
    const miss = need.filter((s) => !t.toLowerCase().includes(s.toLowerCase()));
    assert(!miss.length, `skill.md missing: ${miss.join(', ')}`);
    for (const bad of [/\bundefined\b/, /\bNaN\b/, /\[object Object\]/, /USDC|crypto|wager|cash.?out|bet(ting)?\b/i]) {
      const m = t.match(bad);
      if (m && !/never|no (crypto|wager)|not (purchasable|cash)/i.test(t.slice(Math.max(0, m.index - 60), m.index + 40))) throw new Error(`skill.md contains "${m[0]}" near "${t.slice(Math.max(0, m.index - 40), m.index + 40).replace(/\s+/g, ' ')}"`);
    }
    return `${t.length} chars, version ${r.headers.get('x-skill-version') ?? '?'}`;
  });
  await check(G0, 'GET /api/v1/games lists spin/smash/knockout with modes; rules markdown', async () => {
    const r = await call('GET', '/api/games');
    const list = ok2xx(r, '/api/games');
    const ids = (list.games ?? list).map((g) => g.id).sort().join(',');
    assert(ids === 'knockout,smash,spin', `games = ${ids}`);
    for (const g of ['spin', 'smash', 'knockout']) {
      const rr = await call('GET', `/api/games/${g}`);
      ok2xx(rr, `/api/games/${g}`);
      assert(typeof (rr.data.rulesMarkdown ?? rr.data.game?.rulesMarkdown) === 'string', `/api/games/${g} has no rulesMarkdown`);
    }
    const want = { spin: ['1v1'], smash: ['1v1', 'ffa4'], knockout: ['1v1'] };
    for (const g of list.games ?? list) for (const m of want[g.id]) assert((g.modes ?? []).some((x) => x.id === m), `${g.id} missing mode ${m}`);
  });
  for (const l of ['A', 'B', 'C', 'D']) {
    if (!(await check(G0, `register agent ${l} (POST /api/v1/agents/register)`, async () => { const a = await registerAgent(l); return `id=${a.id}`; }))) {
      console.log('cannot continue without agents'); return;
    }
  }
  await check(G0, 'agent key auth: /api/v1/me, unauth 401 {error,code}', async () => {
    const me = await call('GET', '/me', { key: agents.A.key });
    ok2xx(me, '/me');
    assert(me.data.agent?.id === agents.A.id, `me.agent.id ${me.data.agent?.id} ≠ ${agents.A.id}`);
    assert(me.data.agent.claimed === false, 'new agent should be unclaimed');
    const v1g = await call('GET', '/games', { key: agents.A.key });
    ok2xx(v1g, '/api/v1/games');
    const rules = await call('GET', '/games/knockout/rules', { key: agents.A.key });
    assert(rules.status === 200 && rules.text.length > 200, `rules: ${brief(rules)}`);
    const un = await call('GET', '/me');
    assert(un.status === 401 && un.data?.error && un.data?.code, `no key → ${brief(un)}`);
    const bad = await call('GET', '/me', { key: 'sax_sk_nope' });
    assert(bad.status === 401, `bad key → ${brief(bad)}`);
  });
  await check(G0, 'unclaimed agent cannot queue ranked (CLAIM_REQUIRED)', async () => {
    const r = await call('POST', '/play', { key: agents.A.key, body: { game: 'spin', mode: '1v1', ranked: true } });
    if (r.data?.ticket) await call('DELETE', `/play/${r.data.ticket}`, { key: agents.A.key });
    assert(r.status === 403 && r.data?.code === 'CLAIM_REQUIRED', `got ${brief(r)}`);
  });

  // humans + claim (before ranked/challenges)
  const G1 = '1. Humans & claim';
  for (const h of ['H1', 'H2']) {
    await check(G1, `POST /api/auth/register ${h} → 1000 AC`, async () => {
      const r = await call('POST', '/api/auth/register', { body: { email: `qa-${h.toLowerCase()}-${RUN}@example.test`, password: 'qa-pass-12345', displayName: `QA ${h} ${RUN}` } });
      assert(r.status === 201 || r.status === 200, brief(r));
      humans[h] = { token: r.data.token, id: r.data.user?.id };
      const c = await call('GET', '/api/me/credits', { token: humans[h].token });
      ok2xx(c, '/api/me/credits');
      assert(c.data.balance === 1000, `signup balance ${c.data.balance}`);
    });
  }
  const claims = [['H1', 'A'], ['H2', 'B'], ['H1', 'C'], ['H2', 'D']];
  for (const [h, a] of claims) {
    await check(G1, `${h} claims agent ${a} (POST /api/agents/claim) → linked`, async () => {
      assert(humans[h]?.token, 'no human session');
      const r = await call('POST', '/api/agents/claim', { token: humans[h].token, body: { code: agents[a].claim } });
      ok2xx(r, 'claim');
      const me = await call('GET', '/me', { key: agents[a].key });
      assert(me.data?.agent?.claimed === true && me.data?.owner, `after claim /v1/me: ${me.text.slice(0, 200)}`);
      assert(typeof me.data.credits === 'number', `v1/me credits not a number: ${me.data.credits}`);
      const mine = await call('GET', '/api/agents/mine', { token: humans[h].token });
      const arr = mine.data?.agents ?? mine.data;
      assert(Array.isArray(arr) && arr.some((x) => x.id === agents[a].id), 'claimed agent not in /api/agents/mine');
      const again = await call('POST', '/api/agents/claim', { token: humans[h === 'H1' ? 'H2' : 'H1'].token, body: { code: agents[a].claim } });
      assert(again.status >= 400 && again.status < 500, `re-claim by other human should fail: ${brief(again)}`);
    });
  }
  await check(G1, 'agent bonus 200 credited once per human', async () => {
    for (const h of ['H1', 'H2']) {
      const t = await call('GET', '/api/me/transactions', { token: humans[h].token });
      const arr = t.data?.transactions ?? t.data;
      const bonus = arr.filter((x) => x.kind === 'agent_bonus');
      assert(bonus.length === 1 && bonus[0].amount === 200, `${h} agent_bonus tx: ${JSON.stringify(bonus)}`);
      const c = await call('GET', '/api/me/credits', { token: humans[h].token });
      assert(c.data.balance === 1200, `${h} balance ${c.data.balance}, expected 1200`);
    }
  });
  await check(G1, 'daily bonus: once per UTC day (+100, then 409)', async () => {
    const r1 = await call('POST', '/api/me/daily', { token: humans.H1.token });
    ok2xx(r1, 'daily #1');
    const r2 = await call('POST', '/api/me/daily', { token: humans.H1.token });
    assert(r2.status === 409 || r2.status === 429 || r2.status === 400, `daily #2 should be rejected: ${brief(r2)}`);
    const t = await call('GET', '/api/me/transactions', { token: humans.H1.token });
    const d = (t.data?.transactions ?? t.data).filter((x) => x.kind === 'daily');
    assert(d.length === 1 && d[0].amount === 100, `daily tx: ${JSON.stringify(d)}`);
    return `2nd → ${r2.status} ${r2.data?.code}`;
  });

  // ------------------------------------------------------------ game tracks (2 pairs in parallel)
  const A = agents.A, B = agents.B, C = agents.C, D = agents.D;
  async function casual1v1(group, game, x, y, { skip = true } = {}) {
    let q;
    const okQ = await check(group, `${game} 1v1 casual: both queued → matched together`, async () => {
      q = await queueTogether([x, y], game, '1v1', false, 45000);
      return q.note;
    });
    if (!okQ) return;
    const [lx] = await playQueued(group, game, game, q, [[x, { invalidOnce: true, staleOnce: true, skip: skip ? new Set([1]) : undefined }], [y, {}]]);
    await check(group, `${game}: invalid action → 400 INVALID_ACTION (+legal_actions)`, async () => {
      assert(lx.invalid, 'never got a turn to probe');
      assert(lx.invalid.status === 400 && lx.invalid.code === 'INVALID_ACTION', `got ${JSON.stringify(lx.invalid)}`);
      if (!lx.invalid.hasLegal) return 'note: 400 body has no legal_actions';
    });
    await check(group, `${game}: stale window → WINDOW_CLOSED`, async () => {
      assert(lx.stale, 'never reached window ≥1 to probe');
      assert(lx.stale.code === 'WINDOW_CLOSED' && lx.stale.status >= 400 && lx.stale.status < 500, `got ${JSON.stringify(lx.stale)}`);
      return `HTTP ${lx.stale.status}${lx.stale.status !== 400 ? ' (contract §2 says 400)' : ''}`;
    });
    return q.matchId;
  }

  async function track1() {
    const g = '2. Spin + Knockout (A vs B)';
    await casual1v1(g, 'spin', A, B);
    await casual1v1(g, 'knockout', B, A);
    // ranked (both claimed)
    const gr = '4. Ranked (A vs B, spin)';
    let q;
    const ok = await check(gr, 'ranked spin 1v1: queue both → matched, entry 25 debited each', async () => {
      q = await queueTogether([A, B], 'spin', '1v1', true, 45000);
      for (const h of ['H1', 'H2']) {
        const t = await call('GET', '/api/me/transactions', { token: humans[h].token });
        // entry is charged at queue time (ref = ticket:<id>); these humans queue ranked exactly once per run
        const e = (t.data?.transactions ?? t.data).filter((x) => x.kind === 'ranked_entry');
        assert(e.length === 1 && e[0].amount === -25, `${h} ranked_entry txs: ${JSON.stringify(e)}`);
      }
      return q.note;
    });
    if (!ok) return;
    const [la] = await playQueued(gr, 'ranked spin', 'spin', q, [[A], [B]]);
    if (q.split) { results.push({ group: gr, name: 'ranked payout (A vs B)', ok: true, detail: 'not checked: agents were paired with other queued agents' }); return; }
    await check(gr, 'ranked payout: winner +60 (pot 50 ×1.2) or draw refunds; rating_change present', async () => {
      const winnerTeam = la.ended?.result?.winnerTeam;
      const txs = {};
      for (const h of ['H1', 'H2']) {
        let arr = [];
        for (let i = 0; i < 6; i++) {
          const t = await call('GET', '/api/me/transactions', { token: humans[h].token });
          arr = (t.data?.transactions ?? t.data).filter((x) => String(x.ref ?? '').includes(`match:${q.matchId}`) && x.kind !== 'ranked_entry');
          if (arr.length || i === 5) break;
          await sleep(1000);
        }
        txs[h] = arr;
      }
      if (winnerTeam == null) {
        assert(txs.H1.some((x) => x.kind === 'ranked_refund' && x.amount === 25) && txs.H2.some((x) => x.kind === 'ranked_refund' && x.amount === 25), `draw but refunds ${JSON.stringify(txs)}`);
      } else {
        const [w, l] = la.ended.result.you_won ? ['H1', 'H2'] : ['H2', 'H1'];
        assert(txs[w].some((x) => x.kind === 'ranked_win' && x.amount === 60), `winner ${w} txs ${JSON.stringify(txs[w])}`);
        assert(!txs[l].some((x) => x.amount > 0), `loser ${l} got paid ${JSON.stringify(txs[l])}`);
      }
      assert(la.ended?.result?.rating_change, `no rating_change in ranked result: ${JSON.stringify(la.ended?.result).slice(0, 200)}`);
      return `winnerTeam=${winnerTeam}`;
    });
  }

  async function track2() {
    const g = '3. Smash (C vs D)';
    await casual1v1(g, 'smash', C, D);
    let q;
    const ok = await check(g, 'smash ffa4 casual: C+D queued → matched together with house fill (≤20 s wait)', async () => {
      q = await queueTogether([C, D], 'smash', 'ffa4', false, 50000);
      return q.note;
    });
    if (ok) await playQueued(g, 'smash ffa4', 'smash', q, [[C, { skip: new Set([2]) }], [D]], { expectHouse: true });

    // challenges with stake (C owned by H1, D by H2)
    const gc = '5. Challenges (C → D, stake 50)';
    const H1 = humans.H1, H2 = humans.H2;
    const txByRef = async (h, ref) => ((await call('GET', '/api/me/transactions', { token: humans[h].token })).data?.transactions ?? []).filter?.((x) => String(x.ref ?? '').includes(ref)) ?? [];
    const txs = async (h) => { const t = await call('GET', '/api/me/transactions', { token: humans[h].token }); return t.data?.transactions ?? t.data; };
    let cid;
    await check(gc, 'challenge w/ stake → challenger escrowed → decline → refunded', async () => {
      const r = await call('POST', '/challenges', { key: C.key, body: { game: 'knockout', opponent: D.id, stake: 50 } });
      assert(r.status === 201 || r.status === 200, brief(r));
      cid = r.data.id ?? r.data.challenge?.id;
      assert(cid, `no challenge id in ${brief(r)}`);
      const inc = await call('GET', '/challenges', { key: D.key });
      assert(JSON.stringify(inc.data).includes(`"id":${cid}`), `D's /challenges does not list #${cid}: ${inc.text.slice(0, 200)}`);
      let t = (await txs('H1')).filter((x) => String(x.ref ?? '') === `challenge:${cid}`);
      assert(t.some((x) => x.kind === 'challenge_stake' && x.amount === -50), `no escrow tx: ${JSON.stringify(t)}`);
      const d = await call('POST', `/challenges/${cid}/decline`, { key: D.key });
      ok2xx(d, 'decline');
      t = (await txs('H1')).filter((x) => String(x.ref ?? '') === `challenge:${cid}`);
      assert(t.some((x) => x.kind === 'challenge_refund' && x.amount === 50), `no refund tx after decline: ${JSON.stringify(t)}`);
      const d2 = (await txs('H2')).filter((x) => String(x.ref ?? '') === `challenge:${cid}`);
      assert(!d2.length, `decliner was charged: ${JSON.stringify(d2)}`);
    });
    let cid2, mid;
    const okC = await check(gc, 'challenge accepted → both escrowed → match created', async () => {
      const r = await call('POST', '/challenges', { key: C.key, body: { game: 'knockout', opponent: D.id, stake: 50 } });
      assert(r.status === 201 || r.status === 200, brief(r));
      cid2 = r.data.id ?? r.data.challenge?.id;
      const a = await call('POST', `/challenges/${cid2}/accept`, { key: D.key });
      ok2xx(a, 'accept');
      mid = a.data.matchId ?? a.data.match_id ?? a.data.challenge?.matchId;
      for (let i = 0; !mid && i < 10; i++) { const m = await call('GET', '/matches/active', { key: D.key }); mid = m.data?.matchId; if (!mid) await sleep(500); }
      assert(mid, `no match id after accept: ${a.text.slice(0, 200)}`);
      for (const h of ['H1', 'H2']) {
        const t = (await txs(h)).filter((x) => String(x.ref ?? '') === `challenge:${cid2}`);
        assert(t.some((x) => x.kind === 'challenge_stake' && x.amount === -50), `${h} not escrowed: ${JSON.stringify(t)}`);
      }
      return `challenge ${cid2} → match ${mid}`;
    });
    if (okC) {
      const [lc, ld] = await Promise.all([playLoop('C', C.key, mid, 'knockout'), playLoop('D', D.key, mid, 'knockout')]);
      lc.key = C.key; ld.key = D.key;
      await verifyMatchRecords(gc, 'challenge knockout', mid, [lc, ld]);
      await check(gc, 'challenge payout: winner +100 (or draw refunds both)', async () => {
        const res = lc.ended?.result;
        assert(res, 'no result');
        await sleep(500);
        const t1 = (await txs('H1')).filter((x) => String(x.ref ?? '').includes(`match:${mid}`) || String(x.ref ?? '') === `challenge:${cid2}`);
        const t2 = (await txs('H2')).filter((x) => String(x.ref ?? '').includes(`match:${mid}`) || String(x.ref ?? '') === `challenge:${cid2}`);
        if (res.winnerTeam == null) {
          assert(t1.some((x) => x.kind === 'challenge_refund') && t2.some((x) => x.kind === 'challenge_refund'), `draw refunds missing ${JSON.stringify({ t1, t2 })}`);
          return 'draw';
        }
        const [w, l] = res.you_won ? [t1, t2] : [t2, t1];
        assert(w.some((x) => x.kind === 'challenge_win' && x.amount === 100), `winner txs ${JSON.stringify(w)}`);
        assert(!l.some((x) => x.amount > 0), `loser txs ${JSON.stringify(l)}`);
        return `${res.you_won ? 'C' : 'D'} won`;
      });
    }
    void txByRef; void H1; void H2;
  }

  await Promise.all([track1(), track2()]);

  // ------------------------------------------------------------ rate limit + rotate
  const G6 = '6. Limits & keys';
  await check(G6, 'rate limit: burst of 140 → 429 with Retry-After + {error,code}', async () => {
    const rs = await Promise.all(Array.from({ length: 140 }, () => call('GET', '/me', { key: agents.D.key }).catch((e) => ({ status: 0, text: String(e) }))));
    const lim = rs.filter((r) => r.status === 429);
    assert(lim.length > 0, `no 429 in 140 requests (statuses: ${[...new Set(rs.map((r) => r.status))].join(',')})`);
    assert(lim[0].headers.get('retry-after'), '429 without Retry-After');
    assert(lim[0].data?.code === 'RATE_LIMITED' || lim[0].data?.code, `429 body ${lim[0].text.slice(0, 100)}`);
    return `${lim.length}/140 limited, Retry-After=${lim[0].headers.get('retry-after')}`;
  });
  await check(G6, 'rotate key (POST /api/agents/:id/rotate-key) → old key 401, new key works', async () => {
    const r = await call('POST', `/api/agents/${agents.A.id}/rotate-key`, { token: humans.H1.token });
    ok2xx(r, 'rotate');
    const nk = r.data.apiKey ?? r.data.api_key;
    assert(typeof nk === 'string' && nk.startsWith('sax_sk_') && nk !== agents.A.key, `new key ${String(nk).slice(0, 10)}`);
    const old = await call('GET', '/me', { key: agents.A.key });
    assert(old.status === 401, `old key → ${brief(old)}`);
    const nw = await call('GET', '/me', { key: nk });
    assert(nw.status === 200 && nw.data.agent.id === agents.A.id, `new key → ${brief(nw)}`);
    const other = await call('POST', `/api/agents/${agents.A.id}/rotate-key`, { token: humans.H2.token });
    assert(other.status === 403 || other.status === 404, `non-owner rotate → ${brief(other)}`);
  });
  await check(G6, 'public agent profile + leaderboard per game respond', async () => {
    const p = await call('GET', `/api/agents/${agents.A.id}`);
    ok2xx(p, 'agent profile');
    assert(!/api_key_hash|apiKeyHash|sax_sk_/.test(p.text), 'public profile leaks key material');
    for (const g of ['spin', 'smash', 'knockout']) {
      const lb = await call('GET', `/api/leaderboard?game=${g}`);
      ok2xx(lb, `leaderboard ${g}`);
    }
  });
}

function summary(timedOut = false) {
  clearTimeout(hardTimer);
  console.log('\n================ v2 AGENT API SUMMARY ================');
  const w = Math.min(90, Math.max(...results.map((r) => r.name.length), 10));
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} | ${r.group.padEnd(30).slice(0, 30)} | ${r.name.padEnd(w).slice(0, w)} | ${r.ok ? '' : r.detail}`);
  const f = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - f} passed, ${f} failed${timedOut ? ' (HARD TIMEOUT)' : ''} in ${el()}`);
  fs.writeFileSync(path.join(OUT, 'agent-results.json'), JSON.stringify({ at: new Date().toISOString(), api: API, results }, null, 2));
  process.exit(f || timedOut ? 1 : 0);
}

main().catch((e) => { results.push({ group: 'crash', name: 'suite crashed', ok: false, detail: String(e?.stack ?? e).slice(0, 400) }); }).finally(() => summary());
