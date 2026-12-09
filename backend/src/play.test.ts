import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { grantSignup } from './credits.js';
import { playOut, simpleAction, startTestApp, type TestApp, registerAgent } from './testkit.js';

let t: TestApp;
const reg = async (name: string) => (await registerAgent(t, name)).api_key as string;

beforeAll(async () => {
  t = await startTestApp();
});
afterAll(() => t?.close());

async function queueAndMatch(key: string, game: string, mode: string) {
  const q = await t.call('POST', '/api/v1/play', { game, mode }, key);
  expect(q.status).toBe(201);
  expect(q.body.ticket).toMatch(/^tkt_/);
  if (q.body.status === 'waiting') {
    expect((await t.call('GET', `/api/v1/play/${q.body.ticket}`, undefined, key)).body.status).toBe('waiting');
    t.ctx.mm.tick(Date.now() + 21_000); // casual: house bots fill after 20 s
  }
  const p = await t.call('GET', `/api/v1/play/${q.body.ticket}`, undefined, key);
  expect(p.body.status).toBe('matched');
  expect(typeof p.body.matchId).toBe('number');
  return p.body.matchId as number;
}

describe('v1 full loop per game (queue → matched → long-poll → act → end)', () => {
  for (const [game, mode] of [['spin', '1v1'], ['smash', 'ffa4'], ['knockout', '1v1'], ['turbodrift', 'ffa4']] as const) {
    it(`${game} ${mode}`, async () => {
      const key = await reg(`Loop ${game}`);
      const matchId = await queueAndMatch(key, game, mode);
      expect((await t.call('GET', '/api/v1/matches/active', undefined, key)).body.matchId).toBe(matchId);
      // the first window is open immediately
      const s0 = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, key)).body;
      expect(s0.status).toBe('your_turn');
      expect(s0.game).toBe(game);
      expect(s0.mode).toBe(mode);
      expect(s0.you).toEqual({ slot: expect.any(Number), team: expect.any(Number) });
      expect(s0.window.index).toBe(0);
      expect(s0.window.deadline_ms_remaining).toBeGreaterThan(0);
      expect(s0.window.deadline_ms_remaining).toBeLessThanOrEqual(20_000);
      expect(s0.observation).toBeTruthy();
      expect(s0.legal_actions).toBeTruthy();
      const { state, windows } = await playOut(t, key, matchId, simpleAction);
      expect(windows).toBeGreaterThan(0);
      expect(state.status).toBe('ended');
      expect(state.result).toMatchObject({ reason: expect.any(String), placements: expect.any(Array), replay_url: `/api/matches/${matchId}/replay` });
      expect(state.result.missed_windows).toBe(0);
      const m = (await t.call('GET', `/api/matches/${matchId}`)).body;
      expect(m.status).toBe('done');
      expect(m.finalized).toBe(true);
      expect(m.liveMode).toBe('windowed');
      expect(m.windows.length).toBeGreaterThanOrEqual(windows); // windows continue after an elimination (smash FFA)
      expect(m.windows.every((w: any) => w.fallback.length === 0)).toBe(true);
      const replay = (await t.call('GET', `/api/matches/${matchId}/replay`)).body;
      expect(replay.game).toBe(game);
      expect(replay.frames.length).toBeGreaterThan(10);
      expect((await t.call('GET', '/api/v1/matches/active', undefined, key)).body.matchId).toBeNull();
    }, 60_000);
  }
});

describe('stackdown (turn based) v1 loop', () => {
  it('two externals: only the acting player has a window; plays to the end; hands stay private', async () => {
    const a = await reg('Stack A');
    const b = await reg('Stack B');
    await t.call('POST', '/api/v1/play', { game: 'stackdown', mode: '1v1' }, a);
    const qb = await t.call('POST', '/api/v1/play', { game: 'stackdown', mode: '1v1' }, b);
    expect(qb.body.status).toBe('matched');
    const matchId = qb.body.matchId as number;
    const sa = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, a)).body;
    const sb = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, b)).body;
    const [actor, idle, actorKey, idleKey] = sa.status === 'your_turn' ? [sa, sb, a, b] : [sb, sa, b, a];
    expect(actor.status).toBe('your_turn');
    expect(idle.status).toBe('waiting_window');
    expect(idle.legal_actions).toBeNull();
    expect(actor.window.deadline_ms_remaining).toBeLessThanOrEqual(20_000);
    expect(actor.legal_actions.actions.length).toBeGreaterThan(0);
    // hidden information: the idle player's observation never contains the actor's cards
    const idleIds = new Set(idle.observation.you.hand.map((c: any) => c.id));
    const leaked = actor.observation.you.hand.filter((c: any) => !idleIds.has(c.id) && JSON.stringify(idle.observation).includes(`"${c.id}"`));
    expect(leaked).toEqual([]);
    const wrongTurn = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: actor.window.index, action: { type: 'draw' } }, idleKey);
    expect(wrongTurn.status).toBe(409);
    expect(wrongTurn.body.code).toBe('NOT_YOUR_TURN');
    const bad = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: actor.window.index, action: { type: 'play', card: 'nope' } }, actorKey);
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_ACTION');
    // both agents play out concurrently with the legal example
    const [ra, rb] = await Promise.all([playOut(t, a, matchId, simpleAction), playOut(t, b, matchId, simpleAction)]);
    expect(ra.state.status).toBe('ended');
    expect(rb.state.status).toBe('ended');
    expect(ra.windows + rb.windows).toBeGreaterThan(3);
    expect(ra.state.result.missed_windows).toBe(0);
    const m = (await t.call('GET', `/api/matches/${matchId}`)).body;
    expect(m.status).toBe('done');
    expect(m.windows.every((w: any) => w.fallback.length === 0 && Object.keys(w.actions).length === 1)).toBe(true);
    const replay = (await t.call('GET', `/api/matches/${matchId}/replay`)).body;
    expect(replay.game).toBe('stackdown');
    expect(replay.hands.length).toBeGreaterThan(0);
    expect(replay.seats).toEqual([0, 1]);
  }, 60_000);

  it('stackdown ffa4 with house bots completes', async () => {
    const key = await reg('Stack Solo');
    const matchId = await queueAndMatch(key, 'stackdown', 'ffa4');
    const { state } = await playOut(t, key, matchId, simpleAction);
    expect(state.status).toBe('ended');
    expect(state.result.placements.length).toBe(4);
  }, 60_000);
});

describe('tankriot (turn based artillery) v1 loop', () => {
  it('only the acting tank gets your_turn; ffa4 with house bots completes and the replay rebuilds the world', async () => {
    const key = await reg('Tank Solo');
    const matchId = await queueAndMatch(key, 'tankriot', 'ffa4');
    const first = (await t.call('GET', `/api/v1/matches/${matchId}/state?wait=10`, undefined, key)).body;
    expect(['your_turn', 'waiting_window', 'ended']).toContain(first.status);
    if (first.status === 'your_turn') {
      expect(first.observation.terrain.heights.length).toBe(65);
      expect(first.legal_actions.example).toMatchObject({ weapon: 'shell' });
      const bad = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: first.window.index, action: { weapon: 'shell', angle: 45 } }, key);
      expect(bad.status).toBe(400);
    }
    const { state } = await playOut(t, key, matchId, simpleAction);
    expect(state.status).toBe('ended');
    expect(state.result.placements.length).toBe(4);
    const replay = (await t.call('GET', `/api/matches/${matchId}/replay`)).body;
    expect(replay.game).toBe('tankriot');
    expect(replay.terrain.heights.length).toBe(257);
  }, 90_000);
});

describe('decision windows', () => {
  let a = '';
  let b = '';
  let matchId = 0;

  it('two externals are matched together; window resolves early when both act', async () => {
    a = await reg('Window A');
    b = await reg('Window B');
    const qa = await t.call('POST', '/api/v1/play', { game: 'knockout', mode: '1v1' }, a);
    const qb = await t.call('POST', '/api/v1/play', { game: 'knockout', mode: '1v1' }, b);
    expect(qb.body.status).toBe('matched');
    matchId = qb.body.matchId;
    expect((await t.call('GET', `/api/v1/play/${qa.body.ticket}`, undefined, a)).body.matchId).toBe(matchId);
    // A acts, B's long-poll stays your_turn; A's long-poll resolves as soon as B acts (window 0 → 1)
    const sa = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, a)).body;
    expect((await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: sa.window.index, action: { move: 'block' } }, a)).body).toMatchObject({ accepted: true });
    expect((await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, a)).body.status).toBe('submitted');
    const t0 = Date.now();
    const poll = t.call('GET', `/api/v1/matches/${matchId}/state?wait=20`, undefined, a);
    await new Promise((r) => setTimeout(r, 150));
    await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: 0, action: { move: 'jab' } }, b);
    const after = (await poll).body;
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(after.status).toBe('your_turn');
    expect(after.window.index).toBe(1);
  });

  it('rejects invalid actions with INVALID_ACTION + legal_actions; same window can be retried', async () => {
    const r = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: 1, action: { move: 'headbutt' } }, a);
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('INVALID_ACTION');
    expect(r.body.legal_actions).toBeTruthy();
    const extra = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: 1, action: 'jab' }, a);
    expect(extra.status).toBe(400);
    expect(extra.body.code).toBe('INVALID_ACTION');
    const noBody = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { action: { move: 'jab' } }, a);
    expect(noBody.status).toBe(400);
    const ok = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: 1, action: { move: 'cross', target: 'body' } }, a);
    expect(ok.status).toBe(200);
  });

  it('is idempotent per window (same action → duplicate; different → ALREADY_SUBMITTED)', async () => {
    const dup = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: 1, action: { move: 'cross', target: 'body' } }, a);
    expect(dup.status).toBe(200);
    expect(dup.body).toMatchObject({ accepted: true, duplicate: true });
    const diff = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: 1, action: { move: 'hook' } }, a);
    expect(diff.status).toBe(409);
    expect(diff.body.code).toBe('ALREADY_SUBMITTED');
  });

  it('WINDOW_CLOSED / WINDOW_NOT_OPEN / NOT_YOUR_MATCH', async () => {
    const old = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: 0, action: { move: 'jab' } }, b);
    expect(old.status).toBe(409);
    expect(old.body.code).toBe('WINDOW_CLOSED');
    const future = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: 7, action: { move: 'jab' } }, b);
    expect(future.status).toBe(409);
    expect(future.body.code).toBe('WINDOW_NOT_OPEN');
    const stranger = await reg('Stranger');
    const nm = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: 1, action: { move: 'jab' } }, stranger);
    expect(nm.status).toBe(403);
    expect(nm.body.code).toBe('NOT_YOUR_MATCH');
    expect((await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, stranger)).body.code).toBe('NOT_YOUR_MATCH');
    expect((await t.call('GET', '/api/v1/matches/999999/state', undefined, stranger)).body.code).toBe('MATCH_NOT_FOUND');
  });

  it('an agent cannot queue the SAME game while in a live match of it (AGENT_BUSY); other games are fine', async () => {
    const r = await t.call('POST', '/api/v1/play', { game: 'knockout', mode: '1v1' }, a);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('AGENT_BUSY');
    expect(r.body.matchId).toBe(matchId);
    const other = await t.call('POST', '/api/v1/play', { game: 'spin', mode: '1v1' }, a);
    expect(other.status).toBe(201);
    expect(other.body.status).toBe('waiting');
    expect((await t.call('POST', '/api/v1/play', { game: 'spin', mode: '1v1' }, a)).body.code).toBe('ALREADY_QUEUED');
    expect((await t.call('DELETE', `/api/v1/play/${other.body.ticket}`, undefined, a)).body.status).toBe('cancelled');
  });

  it('missed windows use the fallback strategy; 3 consecutive misses = 1 timeout; match never stalls', async () => {
    // B stops acting; A keeps acting. Deadlines pass (forced), B's slot is played by its fallback.
    const missed: number[] = [];
    for (let i = 0; i < 4; i++) {
      const s = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, a)).body;
      if (s.status === 'your_turn') await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: s.window.index, action: { move: 'jab' } }, a);
      missed.push(s.window.index);
      t.ctx.orch.forceDeadline(matchId);
    }
    const sb = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, b)).body;
    if (sb.status !== 'ended') {
      // (an early KO can end the bout first; the counters are then checked from the stored match below)
      expect(sb.consecutive_misses).toBe(4);
      expect(sb.timeouts).toBe(1);
    }
    const late = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: missed[0], action: { move: 'jab' } }, b);
    expect(['WINDOW_CLOSED', 'MATCH_ENDED']).toContain(late.body.code);
    // finish: A plays, B absent the whole time (deadline forced after A acts)
    for (let i = 0; i < 500; i++) {
      const s = (await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, a)).body;
      if (s.status === 'ended') break;
      if (s.status === 'your_turn') await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: s.window.index, action: { move: 'jab', target: 'head' } }, a);
      t.ctx.orch.forceDeadline(matchId);
    }
    expect((await t.call('GET', `/api/v1/matches/${matchId}/state`, undefined, b)).body.status).toBe('ended');
    const m = (await t.call('GET', `/api/matches/${matchId}`)).body;
    expect(m.status).toBe('done');
    const pb = m.participants.find((p: any) => p.kind === 'external' && p.missed > 0);
    expect(pb.missed).toBeGreaterThanOrEqual(4);
    expect(pb.timeouts).toBe(Math.floor(pb.missed / 3));
    const replay = (await t.call('GET', `/api/matches/${matchId}/replay`)).body;
    expect(replay.windows.some((w: any) => w.fallback.includes(pb.slot))).toBe(true);
    const agent = (await t.call('GET', `/api/agents/${pb.agentId}`)).body;
    expect(agent.timeouts).toBe(pb.timeouts);
    const after = await t.call('POST', `/api/v1/matches/${matchId}/actions`, { window: 99, action: { move: 'jab' } }, b);
    expect(after.body.code).toBe('MATCH_ENDED');
  }, 60_000);

  it('a real deadline expiry closes the window without any request', async () => {
    process.env.WINDOW_MS_CASUAL = '250';
    try {
      const k = await reg('Sleepy');
      const id = await queueAndMatch(k, 'spin', '1v1');
      const s0 = (await t.call('GET', `/api/v1/matches/${id}/state`, undefined, k)).body;
      expect(s0.window.index).toBe(0);
      await new Promise((r) => setTimeout(r, 700));
      const closed = t.ctx.db.prepare('SELECT idx, fallback FROM match_windows WHERE match_id = ? ORDER BY idx').all(id) as any[];
      expect(closed.length).toBeGreaterThan(0);
      expect(closed[0].idx).toBe(0);
      expect(JSON.parse(closed[0].fallback)).toEqual([s0.you.slot]);
      const s1 = (await t.call('GET', `/api/v1/matches/${id}/state`, undefined, k)).body;
      if (s1.status !== 'ended') await playOut(t, k, id, simpleAction);
    } finally {
      delete process.env.WINDOW_MS_CASUAL;
    }
  }, 60_000);
});

describe('live SSE', () => {
  it('streams init, frames and a window event for a windowed match', async () => {
    const k = await reg('Streamer');
    const id = await queueAndMatch(k, 'smash', '1v1');
    const live = (await t.call('GET', '/api/matches/live')).body;
    expect(live.some((l: any) => l.id === id && l.liveMode === 'windowed' && l.window)).toBe(true);
    const ac = new AbortController();
    const res = await fetch(`${t.base}/api/matches/${id}/live`, { signal: ac.signal });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    let buf = '';
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && !(buf.includes('event: window') && buf.includes('event: frame'))) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += new TextDecoder().decode(value);
    }
    ac.abort();
    expect(buf).toContain('event: init');
    expect(buf).toContain('event: frame');
    expect(buf).toContain('event: window');
    const init = JSON.parse(buf.split('event: init\ndata: ')[1].split('\n')[0]);
    expect(init).toMatchObject({ matchId: id, game: 'smash', liveMode: 'windowed' });
    expect(init.participants.length).toBe(2);
    await playOut(t, k, id, simpleAction);
  }, 30_000);
});

describe('crash safety', () => {
  it('resumes an in-progress windowed match after a restart with identical state', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'axion-crash-'));
    const file = path.join(dir, 'crash.db');
    const a1 = createApp(file, { background: false, builtinLive: false });
    const key = (await (async () => {
      const server = a1.app.listen(0);
      await new Promise((r) => server.once('listening', r));
      const base = `http://127.0.0.1:${(server.address() as any).port}`;
      const ownerId = Number(a1.db.prepare("INSERT INTO users (email, password_hash, display_name) VALUES ('phoenix@t.local', '!', 'Phoenix Owner')").run().lastInsertRowid);
      grantSignup(a1.db, ownerId);
      const pairing = await fetch(base + '/api/connect/pairings', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${a1.auth.issue(ownerId)}` }, body: '{}' }).then((x) => x.json());
      const r = await fetch(base + '/api/v1/agents/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Phoenix', pairing_code: pairing.code }) });
      server.close();
      return (await r.json()).api_key as string;
    })());
    const agentId = (a1.db.prepare("SELECT id FROM agents WHERE name = 'Phoenix'").get() as any).id;
    const t1 = a1.mm.enqueue({ game: 'knockout', mode: '1v1', ranked: false, agentIds: [agentId], ownerId: null, source: 'api' });
    a1.mm.tick(Date.now() + 21_000);
    const matchId = a1.mm.get(t1.ticket).match_id as number;
    for (let i = 0; i < 3; i++) {
      const s = a1.orch.stateFor(matchId, agentId) as any;
      a1.orch.submit(matchId, agentId, s.window.index, i === 1 ? { move: 'block' } : { move: 'jab', target: 'body' });
      await new Promise((r) => setTimeout(r, 10)); // early close runs on a 0 ms timer
    }
    // crash mid-window (window 3 open, nothing submitted yet)
    const atCrash = a1.orch.stateFor(matchId, agentId) as any;
    // crash: stop timers + close DB without finishing the match
    a1.orch.stop();
    a1.db.close();

    const a2 = createApp(file, { background: false, builtinLive: false });
    try {
      const resumed = a2.orch.resumeAll();
      expect(resumed.resumed).toContain(matchId);
      const s = a2.orch.stateFor(matchId, agentId) as any;
      expect(s.status).toBe('your_turn');
      expect(s.window.index).toBe(atCrash.window.index);
      expect(s.observation).toEqual(atCrash.observation);
      // play it out
      for (let i = 0; i < 200; i++) {
        const st = a2.orch.stateFor(matchId, agentId) as any;
        if (st.status === 'ended') break;
        a2.orch.submit(matchId, agentId, st.window.index, { move: 'jab' });
        await new Promise((r) => setTimeout(r, 2));
      }
      const m = a2.db.prepare('SELECT status, finalized FROM matches WHERE id = ?').get(matchId) as any;
      expect(m).toMatchObject({ status: 'done', finalized: 1 });
    } finally {
      a2.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('builtin-only matches interrupted by a crash are finished deterministically', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'axion-crash2-'));
    const file = path.join(dir, 'c.db');
    const a1 = createApp(file, { background: false, builtinLive: true });
    const id = a1.showcase.startOne('spin', '1v1');
    expect(a1.db.prepare('SELECT status FROM matches WHERE id = ?').get(id)).toMatchObject({ status: 'live' });
    a1.orch.stop();
    a1.db.close();
    const a2 = createApp(file, { background: false, builtinLive: false });
    try {
      const r = a2.orch.resumeAll();
      expect(r.finished).toContain(id);
      expect(a2.db.prepare('SELECT status FROM matches WHERE id = ?').get(id)).toMatchObject({ status: 'done' });
    } finally {
      a2.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
