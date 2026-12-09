/**
 * Match orchestrator — generic over GAMES.
 *
 * Modes
 *  - windowed  (any external participant): the sim runs to a decision window, then waits until every external slot has
 *    submitted or the deadline passes (casual/challenge 20 s, ranked/tournament 12 s), then closeWindow() (missing
 *    externals → their built-in fallback strategy) and runs on. Viewers get frames paced in real time.
 *  - broadcast (all builtin/house, watched live): windows close immediately; frames are paced in real time.
 *  - instant   (all builtin/house, not watched): run to completion synchronously.
 *
 * Live SSE channel `live:<id>`: `init` (on connect), `frame` {t, frame, events} at ≤30 Hz while game time advances,
 * `window` {index, deadline, t} when playback reaches a paused decision window, `end` {result}.
 *
 * Crash safety: every accepted action (window_actions) and every closed window (match_windows) is persisted. On boot,
 * `resumeAll()` rebuilds each unfinished match from its seed + stored participants, replays the closed windows with
 * the recorded actions (deterministic sims → identical state), and continues the open window with a fresh deadline.
 * Broadcast/instant matches are simply re-run to completion. Anything that fails to resume is finished by fallback.
 */
import type { Response } from 'express';
import type { GameDef, GameMatch, GameEvent, Participant as GameParticipant } from '@vortrix/sim';
import type { DB } from './db.js';
import { j, pj, tx } from './db.js';
import { activeMatchOf } from './agents.js';
import { getGame, windowMsFor } from './games.js';
import { finalizeMatch, insertMatch, markFailed, matchSummary, participantsOf, storedParticipants, storeResult, type LiveMode, type MatchSpec } from './matches.js';
import { HttpError, Hub, log, sseSend } from './util.js';

const TICK_MS = 33;
const ABSENT_WINDOW_MS = () => Number(process.env.ABSENT_WINDOW_MS) || 3000;
/** realtime windows without live pacing (tests, builtinLive false): close each tick after this many ms */
const REALTIME_WINDOW_MS = () => Number(process.env.REALTIME_WINDOW_MS) || 50;
/** realtime windows: an external counts one missed window per this many game seconds without a fresh plan */
const REALTIME_MISS_SEC = 12;
const MAX_LIVE = () => Number(process.env.MAX_LIVE_MATCHES) || 64;

interface QueuedFrame { t: number; frame: number[] }

interface SlotState {
  slot: number;
  team: number;
  kind: string;
  agentId: number | null;
  name: string;
  streak: number;
  timeouts: number;
  missed: number;
}

export interface LiveMatch {
  id: number;
  game: GameDef;
  mode: string;
  kind: string;
  venue?: string;
  liveMode: LiveMode;
  windowMs: number;
  gm: GameMatch;
  participants: GameParticipant[];
  slots: SlotState[];
  externals: number[];
  startedAt: number;
  // decision window
  windowIdx: number | null;
  windowT: number;
  windowOpenedAt: number;
  deadline: number;
  submitted: Map<number, unknown>;
  /** externals that are eliminated (knocked out / wrecked) — never asked to act, never charged a miss */
  out: Set<number>;
  windowTimer: NodeJS.Timeout | null;
  announced: number; // last window index announced to viewers
  // playback
  queue: QueuedFrame[];
  events: GameEvent[];
  clock: number;
  lastFrame: number[] | null;
  frameCursor: number;
  // end
  simDone: boolean;
  result: any;
  waiters: Set<() => void>;
  version: number;
  closing: boolean;
  /** real-time pacing: the sim advances to the next window only after playback caught up */
  needStep: boolean;
}

export type FinalizedHook = (matchId: number) => void;

export class Orchestrator {
  live = new Map<number, LiveMatch>();
  private ticker: NodeJS.Timeout | null = null;
  private hooks: FinalizedHook[] = [];
  /** Real-time playback for builtin-only matches (false in tests → instant). */
  builtinLive: boolean;
  totalRun = 0;
  lastError: string | null = null;

  constructor(private db: DB, private hub: Hub, opts: { builtinLive?: boolean } = {}) {
    this.builtinLive = opts.builtinLive ?? true;
  }

  onFinalized(fn: FinalizedHook) {
    this.hooks.push(fn);
  }

  // ---------------------------------------------------------------- lifecycle
  startTicker() {
    if (this.ticker) return;
    this.ticker = setInterval(() => this.tick(), TICK_MS);
    this.ticker.unref?.();
  }
  stop() {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    for (const lm of this.live.values()) if (lm.windowTimer) clearTimeout(lm.windowTimer);
    this.live.clear();
  }

  /**
   * Create + start a match. Throws 409 AGENT_BUSY if any agent already has a pending/live match IN THIS GAME.
   * `prefer`: 'instant' forces synchronous completion for builtin-only lineups (seed/tests), 'broadcast' forces live playback.
   */
  start(spec: MatchSpec, opts: { prefer?: 'instant' | 'broadcast'; windowMs?: number } = {}): number {
    const g = getGame(spec.game);
    const hasExternal = spec.slots.some((s) => s.p.kind === 'external');
    const liveMode: LiveMode = hasExternal ? 'windowed' : opts.prefer === 'instant' ? 'instant' : opts.prefer === 'broadcast' || this.builtinLive ? 'broadcast' : 'instant';
    if (liveMode !== 'instant' && this.live.size >= MAX_LIVE()) throw new HttpError(503, 'Arena is at capacity, try again shortly', 'ARENA_BUSY');
    const windowMs = hasExternal ? opts.windowMs ?? windowMsFor(spec.kind, g) : 0;
    const venue = spec.venue ?? (g.venues?.length ? g.venues[spec.seed % g.venues.length].id : undefined);
    const matchId = tx(this.db, () => {
      const ids = spec.slots.map((s) => s.agentId).filter((x): x is number => x != null);
      if (new Set(ids).size !== ids.length) throw new HttpError(409, 'An agent cannot appear twice in one match', 'DUPLICATE_AGENT');
      for (const id of ids) {
        const busy = activeMatchOf(this.db, id, g.id);
        if (busy) throw new HttpError(409, `Agent ${id} is already playing ${g.name} match ${busy}`, 'AGENT_BUSY', { matchId: busy, game: g.id });
      }
      return insertMatch(this.db, { ...spec, venue }, liveMode, windowMs);
    });
    let gm: GameMatch;
    try {
      gm = g.createMatch({ seed: spec.seed, modeId: spec.mode, venue, participants: spec.slots.map((s) => s.p) });
    } catch (e) {
      markFailed(this.db, matchId, String((e as Error)?.message ?? e));
      throw e;
    }
    if (liveMode === 'instant') {
      this.runInstant(matchId, g, gm, spec.slots.map((s) => s.p));
      return matchId;
    }
    const lm = this.makeLive(matchId, g, spec.mode, spec.kind, venue, liveMode, windowMs, gm, spec.slots.map((s) => s.p), spec.slots.map((s) => s.agentId));
    this.live.set(matchId, lm);
    this.startTicker();
    log.info('match.start', { matchId, game: g.id, mode: spec.mode, kind: spec.kind, liveMode, externals: lm.externals.length });
    this.step(lm);
    return matchId;
  }

  private makeLive(id: number, g: GameDef, mode: string, kind: string, venue: string | undefined, liveMode: LiveMode, windowMs: number, gm: GameMatch, participants: GameParticipant[], agentIds: (number | null)[]): LiveMatch {
    const slots: SlotState[] = participants.map((p, slot) => ({ slot, team: p.team, kind: p.kind, agentId: agentIds[slot] ?? null, name: p.name, streak: 0, timeouts: 0, missed: 0 }));
    return {
      id, game: g, mode, kind, venue, liveMode, windowMs, gm, participants, slots,
      externals: slots.filter((s) => s.kind === 'external').map((s) => s.slot),
      startedAt: Date.now(),
      windowIdx: null, windowT: 0, windowOpenedAt: 0, deadline: 0, submitted: new Map(), out: new Set(), windowTimer: null, announced: -1,
      queue: [], events: [], clock: gm.time ?? 0, lastFrame: null, frameCursor: 0,
      simDone: false, result: null, waiters: new Set(), version: 0, closing: false, needStep: false,
    };
  }

  /** Run all-builtin matches to completion right now. */
  private runInstant(matchId: number, g: GameDef, gm: GameMatch, ps: GameParticipant[]) {
    try {
      let guard = 0;
      while (!gm.done) {
        gm.advance();
        if (gm.window) gm.closeWindow();
        if (++guard > 100_000) throw new Error('match did not terminate');
      }
      const replay = gm.finish();
      storeResult(this.db, matchId, replay, ps.map(() => ({ timeouts: 0, missed: 0 })));
      this.totalRun++;
      this.afterDone(matchId);
    } catch (e) {
      this.lastError = String((e as Error)?.message ?? e);
      markFailed(this.db, matchId, this.lastError);
      log.error('match.failed', { matchId, game: g.id, err: this.lastError });
      throw e;
    }
  }

  private afterDone(matchId: number) {
    try {
      finalizeMatch(this.db, matchId);
    } catch (e) {
      log.error('match.finalize.failed', { matchId, err: String((e as Error)?.stack ?? e) });
    }
    for (const h of this.hooks) {
      try {
        h(matchId);
      } catch (e) {
        log.error('match.hook.failed', { matchId, err: String((e as Error)?.stack ?? e) });
      }
    }
  }

  // ---------------------------------------------------------------- sim stepping
  /** Advance the sim to the next window (or the end), queue the produced frames, open the window. */
  private step(lm: LiveMatch) {
    try {
      const t0 = lm.gm.time;
      lm.gm.advance();
      this.collectSegment(lm, t0);
      if (lm.gm.done) return this.completeSim(lm);
      if (lm.gm.window) this.openWindow(lm);
    } catch (e) {
      this.fail(lm, e);
    }
  }

  /** Frames produced since the last segment. Uses the engines' `drainFrames()` extension (or `framesSince(i)`) when present. */
  private collectSegment(lm: LiveMatch, t0: number) {
    const t1 = lm.gm.time;
    const anyGm = lm.gm as any;
    let frames: number[][] = [];
    if (typeof anyGm.drainFrames === 'function') {
      frames = anyGm.drainFrames() ?? [];
    } else if (typeof anyGm.framesSince === 'function') {
      frames = anyGm.framesSince(lm.frameCursor) ?? [];
      lm.frameCursor += frames.length;
    } else {
      frames = [lm.gm.frame()];
    }
    const n = frames.length;
    frames.forEach((f, i) => lm.queue.push({ t: n === 1 ? t1 : t0 + ((i + 1) * (t1 - t0)) / n, frame: f }));
    lm.events.push(...lm.gm.drainEvents());
  }

  private openWindow(lm: LiveMatch) {
    const w = lm.gm.window!;
    lm.windowIdx = w.index;
    lm.windowT = w.gameTime;
    lm.windowOpenedAt = Date.now();
    lm.submitted = new Map();
    if (lm.liveMode !== 'windowed') {
      // broadcast: close at once — playback pacing happens in tick()
      lm.version++;
      return;
    }
    lm.out = new Set(lm.externals.filter((s) => isEliminated(lm, s)));
    // Restore actions persisted before a crash (resume path).
    const saved = this.db.prepare('SELECT slot, action FROM window_actions WHERE match_id = ? AND idx = ?').all(lm.id, w.index) as any[];
    for (const s of saved) {
      const action = pj(s.action, null);
      if (lm.gm.submit(s.slot, action).ok) lm.submitted.set(s.slot, action);
    }
    if (isRealtime(lm)) {
      // NON PAUSING window: the sim never waits. The tick closes when live playback reaches it (pump), so the
      // deadline is simply how far the sim runs ahead of the broadcast. Without pacing (tests) a short timer closes it.
      lm.deadline = lm.windowOpenedAt + Math.max(0, Math.round((w.gameTime - lm.clock) * 1000));
      lm.version++;
      this.notify(lm);
      if (!this.builtinLive) this.scheduleClose(lm, REALTIME_WINDOW_MS());
      return;
    }
    const need = required(lm);
    const allAbsent = need.length > 0 && need.every((s) => lm.slots[s].streak >= 3);
    const ms = allAbsent ? Math.min(lm.windowMs, ABSENT_WINDOW_MS()) : lm.windowMs;
    lm.deadline = lm.windowOpenedAt + ms;
    lm.version++;
    this.notify(lm);
    if (need.every((s) => lm.submitted.has(s))) return this.scheduleClose(lm, 0);
    this.scheduleClose(lm, ms);
  }

  private scheduleClose(lm: LiveMatch, ms: number) {
    if (lm.windowTimer) clearTimeout(lm.windowTimer);
    const idx = lm.windowIdx;
    lm.windowTimer = setTimeout(() => {
      lm.windowTimer = null;
      if (lm.windowIdx === idx && this.live.get(lm.id) === lm) this.closeWindow(lm);
    }, ms);
  }

  private closeWindow(lm: LiveMatch) {
    if (lm.windowIdx == null || lm.closing) return;
    lm.closing = true;
    try {
      if (lm.windowTimer) clearTimeout(lm.windowTimer);
      lm.windowTimer = null;
      const idx = lm.windowIdx;
      const need = required(lm);
      const rt = isRealtime(lm);
      const missEvery = Math.max(1, Math.round(REALTIME_MISS_SEC / (lm.game.windowEveryGameSec || 1)));
      // realtime: a plan persists, so only externals with no fresh plan for a while count as fallback / missed
      const fallback = need.filter((s) => !lm.submitted.has(s) && (!rt || lm.slots[s].streak + 1 >= missEvery));
      for (const s of need) {
        const st = lm.slots[s];
        if (lm.submitted.has(s)) st.streak = 0;
        else if (rt) {
          st.streak++;
          if (st.streak % missEvery === 0) {
            st.missed++;
            if ((st.streak / missEvery) % 3 === 0) st.timeouts++;
          }
        } else {
          st.missed++;
          st.streak++;
          if (st.streak % 3 === 0) st.timeouts++;
        }
      }
      if (lm.liveMode === 'windowed') {
        this.db
          .prepare('INSERT OR REPLACE INTO match_windows (match_id, idx, t, opened_at, closed_at, actions, fallback) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(lm.id, idx, lm.windowT, lm.windowOpenedAt, Date.now(), j(Object.fromEntries(lm.submitted)), j(fallback));
        const up = this.db.prepare('UPDATE match_participants SET timeouts = ?, missed = ? WHERE match_id = ? AND slot = ?');
        for (const s of lm.externals) up.run(lm.slots[s].timeouts, lm.slots[s].missed, lm.id, s);
      }
      lm.gm.closeWindow();
      lm.windowIdx = null;
      lm.submitted = new Map();
      lm.version++;
      this.notify(lm);
    } catch (e) {
      lm.closing = false;
      return this.fail(lm, e);
    }
    lm.closing = false;
    // Real-time mode: keep windows in step with what viewers see (also stops instant-acting agents from racing ahead).
    if (this.builtinLive && lm.liveMode === 'windowed' && lm.queue.length) lm.needStep = true;
    else this.step(lm);
  }

  private completeSim(lm: LiveMatch) {
    lm.simDone = true;
    lm.windowIdx = null;
    const replay = lm.gm.finish();
    lm.result = replay.result;
    storeResult(this.db, lm.id, replay, lm.slots.map((s) => ({ timeouts: s.timeouts, missed: s.missed })));
    this.totalRun++;
    lm.version++;
    log.info('match.end', { matchId: lm.id, game: lm.game.id, winnerTeam: replay.result.winnerTeam, reason: replay.result.reason });
    this.afterDone(lm.id);
    this.notify(lm);
  }

  /** Admin abort: stop a running match, mark it failed and refund every entry. Returns false if not running here. */
  abort(matchId: number, reason: string): boolean {
    const lm = this.live.get(matchId);
    if (!lm) return false;
    const keep = this.lastError;
    this.fail(lm, new Error(reason));
    this.lastError = keep; // an admin abort is not a server error
    return true;
  }

  private fail(lm: LiveMatch, e: unknown) {
    this.lastError = String((e as Error)?.message ?? e);
    log.error('match.failed', { matchId: lm.id, err: String((e as Error)?.stack ?? e) });
    if (lm.windowTimer) clearTimeout(lm.windowTimer);
    markFailed(this.db, lm.id, this.lastError);
    this.live.delete(lm.id);
    lm.simDone = true;
    lm.version++;
    this.notify(lm);
    this.hub.publish(`live:${lm.id}`, 'end', { matchId: lm.id, result: null, error: 'Match failed' });
    for (const h of this.hooks) {
      try {
        h(lm.id);
      } catch {}
    }
  }

  // ---------------------------------------------------------------- playback ticker
  private tick() {
    for (const lm of [...this.live.values()]) {
      try {
        this.pump(lm);
      } catch (e) {
        log.error('match.pump.failed', { matchId: lm.id, err: String((e as Error)?.stack ?? e) });
      }
    }
  }

  private pump(lm: LiveMatch) {
    const ch = `live:${lm.id}`;
    if (lm.queue.length) {
      const last = lm.queue[lm.queue.length - 1].t;
      lm.clock = Math.min(last, lm.clock + TICK_MS / 1000);
      let out: QueuedFrame | null = null;
      while (lm.queue.length && lm.queue[0].t <= lm.clock + 1e-9) out = lm.queue.shift()!;
      if (out) {
        const evs: GameEvent[] = [];
        while (lm.events.length && lm.events[0].t <= out.t + 1e-9) evs.push(lm.events.shift()!);
        lm.lastFrame = out.frame;
        this.hub.publish(ch, 'frame', { t: out.t, frame: out.frame, events: evs });
      }
      return;
    }
    // playback caught up with the sim
    if (lm.needStep) {
      lm.needStep = false;
      return this.step(lm);
    }
    if (lm.events.length) this.hub.publish(ch, 'frame', { t: lm.clock, frame: lm.lastFrame ?? lm.gm.frame(), events: lm.events.splice(0) });
    if (lm.simDone) {
      this.live.delete(lm.id);
      this.hub.publish(ch, 'end', { matchId: lm.id, result: lm.result });
      return;
    }
    if (lm.windowIdx != null) {
      if (lm.liveMode === 'broadcast' || isRealtime(lm)) return this.closeWindow(lm);
      if (lm.announced !== lm.windowIdx) {
        lm.announced = lm.windowIdx;
        this.hub.publish(ch, 'window', { index: lm.windowIdx, t: lm.windowT, deadline: lm.deadline, deadlineMsRemaining: Math.max(0, lm.deadline - Date.now()), waitingFor: required(lm).filter((s) => !lm.submitted.has(s)) });
      }
    }
  }

  // ---------------------------------------------------------------- agent API
  private slotOf(lm: LiveMatch, agentId: number) {
    return lm.slots.find((s) => s.agentId === agentId) ?? null;
  }

  /** Accept an action for the open window. Idempotent: the same action twice → duplicate:true. */
  submit(matchId: number, agentId: number, windowIdx: unknown, action: unknown) {
    const lm = this.live.get(matchId);
    if (!lm || lm.simDone) {
      const m = this.db.prepare('SELECT status FROM matches WHERE id = ?').get(matchId) as any;
      if (!m) throw new HttpError(404, 'Match not found', 'MATCH_NOT_FOUND');
      if (!this.db.prepare('SELECT 1 FROM match_participants WHERE match_id = ? AND agent_id = ?').get(matchId, agentId)) throw new HttpError(403, 'You are not playing in this match', 'NOT_YOUR_MATCH');
      throw new HttpError(409, 'Match has ended', 'MATCH_ENDED');
    }
    const st = this.slotOf(lm, agentId);
    if (!st) throw new HttpError(403, 'You are not playing in this match', 'NOT_YOUR_MATCH');
    if (st.kind !== 'external') throw new HttpError(403, 'Builtin agents do not submit actions', 'NOT_YOUR_MATCH');
    if (isRealtime(lm)) return this.submitRealtime(lm, st, windowIdx, action);
    if (typeof windowIdx !== 'number' || !Number.isInteger(windowIdx)) throw new HttpError(400, '`window` must be the integer window index from /state', 'INVALID_WINDOW');
    if (lm.windowIdx == null || windowIdx !== lm.windowIdx) {
      const cur = lm.windowIdx;
      if (cur == null || windowIdx < cur) throw new HttpError(409, cur == null ? `Window ${windowIdx} is closed; no window is open right now` : `Window ${windowIdx} is closed; current window is ${cur}`, 'WINDOW_CLOSED', { currentWindow: cur });
      throw new HttpError(409, `Window ${windowIdx} is not open yet; current window is ${cur}`, 'WINDOW_NOT_OPEN', { currentWindow: cur });
    }
    if (lm.out.has(st.slot)) throw new HttpError(409, 'You are eliminated in this match; wait for it to end', 'ELIMINATED');
    if (!isActing(lm, st.slot)) throw new HttpError(409, 'It is not your turn in this window; poll state until status is your_turn', 'NOT_YOUR_TURN');
    if (lm.submitted.has(st.slot)) {
      if (JSON.stringify(lm.submitted.get(st.slot)) === JSON.stringify(action)) return { accepted: true, duplicate: true, window: windowIdx };
      throw new HttpError(409, `Already submitted an action for window ${windowIdx}`, 'ALREADY_SUBMITTED');
    }
    if (action == null || typeof action !== 'object' || Array.isArray(action)) {
      throw new HttpError(400, '`action` must be a JSON object (see legal_actions)', 'INVALID_ACTION', { legal_actions: safeLegal(lm, st.slot) });
    }
    const r = lm.gm.submit(st.slot, action);
    if (!r.ok) throw new HttpError(400, r.error, 'INVALID_ACTION', { legal_actions: safeLegal(lm, st.slot) });
    lm.submitted.set(st.slot, action);
    this.db.prepare('INSERT OR REPLACE INTO window_actions (match_id, idx, slot, action, submitted_at) VALUES (?, ?, ?, ?, ?)').run(matchId, windowIdx, st.slot, j(action), Date.now());
    st.streak = 0;
    lm.version++;
    this.notify(lm);
    if (required(lm).every((s) => lm.submitted.has(s))) this.scheduleClose(lm, 0); // resolve early
    return { accepted: true, window: windowIdx };
  }

  /**
   * Realtime windows (GameDef.realtimeWindows): the plan goes into the tick that is open right now. An older window
   * index (or none) is fine; a newer one is not open yet. Several submissions in one tick: the latest wins.
   */
  private submitRealtime(lm: LiveMatch, st: SlotState, windowIdx: unknown, action: unknown) {
    if (windowIdx != null && (typeof windowIdx !== 'number' || !Number.isInteger(windowIdx))) throw new HttpError(400, '`window` must be the integer window index from /state (or omitted in real time games)', 'INVALID_WINDOW');
    const cur = lm.windowIdx;
    if (cur == null) throw new HttpError(409, 'Between ticks; submit again in a moment', 'WINDOW_CLOSED', { currentWindow: null, retryAfterMs: 100 });
    if (typeof windowIdx === 'number' && windowIdx > cur) throw new HttpError(409, `Window ${windowIdx} is not open yet; current window is ${cur}`, 'WINDOW_NOT_OPEN', { currentWindow: cur });
    if (lm.out.has(st.slot) || isEliminated(lm, st.slot)) throw new HttpError(409, 'You are eliminated in this match; wait for it to end', 'ELIMINATED');
    if (!isActing(lm, st.slot)) throw new HttpError(409, 'You cannot act right now; poll state', 'NOT_YOUR_TURN');
    if (action == null || typeof action !== 'object' || Array.isArray(action)) {
      throw new HttpError(400, '`action` must be a JSON object (see legal_actions)', 'INVALID_ACTION', { legal_actions: safeLegal(lm, st.slot) });
    }
    const r = lm.gm.submit(st.slot, action);
    if (!r.ok) throw new HttpError(400, r.error, 'INVALID_ACTION', { legal_actions: safeLegal(lm, st.slot) });
    const replaced = lm.submitted.has(st.slot);
    lm.submitted.set(st.slot, action);
    this.db.prepare('INSERT OR REPLACE INTO window_actions (match_id, idx, slot, action, submitted_at) VALUES (?, ?, ?, ?, ?)').run(lm.id, cur, st.slot, j(action), Date.now());
    st.streak = 0;
    lm.version++;
    this.notify(lm);
    return {
      accepted: true, window: cur, realtime: true, applies_at_game_time: lm.windowT,
      ...(replaced ? { replaced: true } : {}), ...(typeof windowIdx === 'number' && windowIdx !== cur ? { requested_window: windowIdx } : {}),
    };
  }

  /** true when the match runs non pausing (realtime) windows */
  isRealtimeMatch(matchId: number): boolean {
    const lm = this.live.get(matchId);
    return !!lm && isRealtime(lm);
  }

  /** Agent view of a match (contract shape). */
  stateFor(matchId: number, agentId: number) {
    const lm = this.live.get(matchId);
    if (lm) {
      const st = this.slotOf(lm, agentId);
      if (!st) throw new HttpError(403, 'You are not playing in this match', 'NOT_YOUR_MATCH');
      const base = { match_id: matchId, game: lm.game.id, mode: lm.mode, kind: lm.kind, you: { slot: st.slot, team: st.team }, time: lm.gm.time };
      if (lm.simDone) return { status: 'ended' as const, ...base, window: null, observation: safeObserve(lm, st.slot), legal_actions: null, result: this.resultFor(matchId, agentId) };
      const eliminated = lm.out.has(st.slot) || isEliminated(lm, st.slot);
      const open = lm.windowIdx != null && lm.liveMode === 'windowed' && !eliminated && isActing(lm, st.slot);
      const status = !open ? 'waiting_window' : lm.submitted.has(st.slot) ? 'submitted' : 'your_turn';
      return {
        status,
        ...base,
        window: open ? { index: lm.windowIdx!, deadline_ms_remaining: Math.max(0, lm.deadline - Date.now()), deadline: new Date(lm.deadline).toISOString() } : null,
        ...(isRealtime(lm) ? { realtime: { tick_sec: lm.game.windowEveryGameSec, note: 'The game never pauses. Submit a plan whenever you like (any recent window index, or none); it applies at the next tick and stays in effect until you replace it. Long poll state to get each tick.' } } : {}),
        observation: safeObserve(lm, st.slot),
        legal_actions: open ? safeLegal(lm, st.slot) : null,
        eliminated,
        timeouts: st.timeouts,
        consecutive_misses: st.streak,
      };
    }
    const m = this.db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as any;
    if (!m) throw new HttpError(404, 'Match not found', 'MATCH_NOT_FOUND');
    const p = this.db.prepare('SELECT * FROM match_participants WHERE match_id = ? AND agent_id = ?').get(matchId, agentId) as any;
    if (!p) throw new HttpError(403, 'You are not playing in this match', 'NOT_YOUR_MATCH');
    return {
      status: 'ended' as const, match_id: matchId, game: m.game, mode: m.mode, kind: m.kind, you: { slot: p.slot, team: p.team }, window: null, observation: null, legal_actions: null,
      result: m.status === 'failed' ? { winnerTeam: null, reason: 'failed', error: m.error } : this.resultFor(matchId, agentId),
    };
  }

  private resultFor(matchId: number, agentId: number) {
    const m = this.db.prepare('SELECT result FROM matches WHERE id = ?').get(matchId) as any;
    const res = pj<any>(m?.result, null);
    if (!res) return null;
    const p = this.db.prepare('SELECT slot, team, timeouts, missed FROM match_participants WHERE match_id = ? AND agent_id = ?').get(matchId, agentId) as any;
    const rc = this.db.prepare('SELECT before, after, delta FROM rating_history WHERE match_id = ? AND agent_id = ?').get(matchId, agentId) as any;
    return {
      winnerTeam: res.winnerTeam, reason: res.reason, placements: res.placements, teamScores: res.teamScores, duration: res.duration,
      you_won: res.winnerTeam != null && res.winnerTeam === p?.team, place: res.placements?.[p?.slot] ?? null,
      timeouts: p?.timeouts ?? 0, missed_windows: p?.missed ?? 0,
      rating_change: rc ? { before: Math.round(rc.before), after: Math.round(rc.after), delta: Math.round(rc.delta * 10) / 10 } : null,
      replay_url: `/api/matches/${matchId}/replay`,
    };
  }

  /**
   * Long-poll: resolves as soon as it's this agent's turn or the match ended; otherwise when anything changes or
   * the wait expires. `waitSec` 0..25.
   */
  async waitState(matchId: number, agentId: number, waitSec: number, signal?: { closed: boolean; onClose?: (fn: () => void) => void }) {
    let s = this.stateFor(matchId, agentId);
    const lm = this.live.get(matchId);
    // realtime windows: a fresh tick opens every few seconds, so the long poll returns at the NEXT tick (or the end)
    // instead of instantly on your_turn (otherwise an agent that keeps its plan would spin)
    const rt = !!lm && isRealtime(lm);
    if (waitSec <= 0 || (s.status === 'your_turn' && !rt) || s.status === 'ended') return s;
    if (!lm) return s;
    const startStatus = s.status;
    const startWindow = s.window?.index ?? null;
    const deadline = Date.now() + Math.min(25, waitSec) * 1000;
    while (Date.now() < deadline && !signal?.closed) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(done, Math.max(0, deadline - Date.now()));
        function done() {
          clearTimeout(t);
          lm!.waiters.delete(done);
          resolve();
        }
        lm.waiters.add(done);
        signal?.onClose?.(done);
      });
      s = this.stateFor(matchId, agentId);
      if ((s.status === 'your_turn' && !rt) || s.status === 'ended') return s;
      if (s.status !== startStatus || (s.window?.index ?? null) !== startWindow) return s;
    }
    return s;
  }

  private notify(lm: LiveMatch) {
    const ws = [...lm.waiters];
    lm.waiters.clear();
    for (const w of ws) w();
  }

  // ---------------------------------------------------------------- viewers
  subscribe(matchId: number, res: Response): boolean {
    const lm = this.live.get(matchId);
    if (lm) {
      sseSend(res, 'init', this.initPayload(lm));
      if (lm.lastFrame) sseSend(res, 'frame', { t: lm.clock, frame: lm.lastFrame, events: [] });
      if (lm.windowIdx != null && lm.announced === lm.windowIdx && !isRealtime(lm)) sseSend(res, 'window', { index: lm.windowIdx, t: lm.windowT, deadline: lm.deadline, deadlineMsRemaining: Math.max(0, lm.deadline - Date.now()) });
      this.hub.subscribe(`live:${matchId}`, res);
      return true;
    }
    const m = this.db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as any;
    if (!m) return false;
    const sum = matchSummary(this.db, m, { full: true });
    sseSend(res, 'init', { matchId, game: m.game, mode: m.mode, kind: m.kind, venue: m.venue, liveMode: m.live_mode, status: m.status, participants: sum.participants, finished: true });
    sseSend(res, 'end', { matchId, result: pj(m.result, null) });
    res.end();
    return true;
  }

  private initPayload(lm: LiveMatch) {
    const sum = matchSummary(this.db, this.db.prepare('SELECT * FROM matches WHERE id = ?').get(lm.id), { full: true });
    return {
      matchId: lm.id, game: lm.game.id, mode: lm.mode, kind: lm.kind, venue: lm.venue ?? null, liveMode: lm.liveMode, windowMs: lm.windowMs,
      startedAt: new Date(lm.startedAt).toISOString(), t: lm.clock, participants: sum.participants, teams: sum.teams,
      ...(Array.isArray((lm.gm as any).seatList) ? { seats: (lm.gm as any).seatList } : {}),
      // engines with world state a late viewer must rebuild (tankriot terrain + craters) expose liveExtra()
      ...(typeof (lm.gm as any).liveExtra === 'function' ? { extra: safeLiveExtra(lm) } : {}),
      window: lm.windowIdx != null && lm.liveMode === 'windowed' && !isRealtime(lm) ? { index: lm.windowIdx, deadline: lm.deadline } : null,
      ...(isRealtime(lm) ? { realtime: true } : {}),
    };
  }

  list() {
    return [...this.live.values()].map((lm) => {
      const row = this.db.prepare('SELECT * FROM matches WHERE id = ?').get(lm.id) as any;
      const sum = matchSummary(this.db, row);
      return {
        id: lm.id, game: lm.game.id, mode: lm.mode, kind: lm.kind, venue: lm.venue ?? null, liveMode: lm.liveMode, tournamentId: row?.tournament_id ?? null,
        startedAt: new Date(lm.startedAt).toISOString(), elapsed: lm.clock, viewers: this.hub.count(`live:${lm.id}`),
        window: lm.windowIdx != null && lm.liveMode === 'windowed' && !isRealtime(lm) ? { index: lm.windowIdx, deadline: lm.deadline } : null,
        teams: sum.teams, participants: sum.participants, isDemo: sum.isDemo,
      };
    });
  }

  status() {
    return { running: this.live.size, windowed: [...this.live.values()].filter((l) => l.liveMode === 'windowed').length, totalRun: this.totalRun, lastError: this.lastError };
  }

  /** Test helper: close the current window now (as if the deadline passed). */
  forceDeadline(matchId: number) {
    const lm = this.live.get(matchId);
    if (lm && lm.windowIdx != null) this.closeWindow(lm);
  }
  /** Test helper: drain playback instantly (no real-time pacing). */
  flushPlayback(matchId: number) {
    const lm = this.live.get(matchId);
    if (!lm) return;
    for (let i = 0; i < 100_000 && this.live.get(matchId) === lm; i++) {
      lm.clock = lm.queue.length ? lm.queue[lm.queue.length - 1].t : lm.clock;
      const before = lm.version;
      this.pump(lm);
      if (!lm.queue.length && !lm.simDone && lm.windowIdx != null && lm.liveMode === 'windowed') break;
      if (!lm.queue.length && lm.version === before && !lm.simDone && lm.windowIdx == null) break;
    }
  }

  // ---------------------------------------------------------------- crash recovery
  resumeAll(): { resumed: number[]; finished: number[]; failed: number[] } {
    const rows = this.db.prepare("SELECT * FROM matches WHERE status IN ('pending','live') ORDER BY id").all() as any[];
    const out = { resumed: [] as number[], finished: [] as number[], failed: [] as number[] };
    for (const m of rows) {
      if (this.live.has(m.id)) continue;
      try {
        if (this.resumeOne(m)) out.resumed.push(m.id);
        else out.finished.push(m.id);
      } catch (e) {
        log.error('match.resume.failed', { matchId: m.id, err: String((e as Error)?.stack ?? e) });
        try {
          this.finishByFallback(m);
          out.finished.push(m.id);
        } catch (e2) {
          markFailed(this.db, m.id, `resume failed: ${String((e2 as Error)?.message ?? e2)}`);
          out.failed.push(m.id);
          for (const h of this.hooks) {
            try { h(m.id); } catch {}
          }
        }
      }
    }
    if (rows.length) log.info('match.resume', out);
    return out;
  }

  private rebuild(m: any) {
    const g = getGame(m.game);
    const ps = storedParticipants(this.db, m.id);
    const gm = g.createMatch({ seed: m.seed, modeId: m.mode, venue: m.venue ?? undefined, participants: ps });
    return { g, ps, gm };
  }

  /** Returns true when the match continues live, false when it was completed synchronously. */
  private resumeOne(m: any): boolean {
    if (m.live_mode !== 'windowed') {
      this.finishByFallback(m, true);
      return false;
    }
    const { g, ps, gm } = this.rebuild(m);
    const closed = new Map((this.db.prepare('SELECT * FROM match_windows WHERE match_id = ? ORDER BY idx').all(m.id) as any[]).map((w) => [w.idx as number, w]));
    const parts = participantsOf(this.db, m.id);
    const lm = this.makeLive(m.id, g, m.mode, m.kind, m.venue ?? undefined, 'windowed', m.window_ms || windowMsFor(m.kind, g), gm, ps, parts.map((p) => p.agent_id ?? null));
    for (const p of parts) Object.assign(lm.slots[p.slot], { timeouts: p.timeouts, missed: p.missed });
    // fast-forward through closed windows
    for (let guard = 0; guard < 100_000; guard++) {
      gm.advance();
      if (gm.done) break;
      const w = gm.window;
      if (!w) continue;
      const rec = closed.get(w.index);
      if (!rec) break; // the window that was open at crash time
      const actions = pj<Record<string, unknown>>(rec.actions, {});
      for (const [slot, a] of Object.entries(actions)) gm.submit(Number(slot), a);
      const fb = new Set(pj<number[]>(rec.fallback, []));
      for (const s of lm.externals) lm.slots[s].streak = fb.has(s) ? lm.slots[s].streak + 1 : 0;
      gm.closeWindow();
    }
    gm.drainEvents();
    lm.clock = gm.time;
    if (typeof (gm as any).drainFrames === 'function') (gm as any).drainFrames();
    lm.frameCursor = typeof (gm as any).framesSince === 'function' ? ((gm as any).framesSince(0)?.length ?? 0) : 0;
    this.live.set(m.id, lm);
    this.startTicker();
    if (gm.done) {
      this.completeSim(lm);
      return false;
    }
    if (gm.window) this.openWindow(lm);
    else this.step(lm);
    log.info('match.resumed', { matchId: m.id, window: lm.windowIdx });
    return true;
  }

  /** Deterministic completion: replay recorded windows, every other window uses the built-in fallback. */
  private finishByFallback(m: any, _builtinOnly = false) {
    const { gm, ps } = this.rebuild(m);
    const closed = new Map((this.db.prepare('SELECT * FROM match_windows WHERE match_id = ? ORDER BY idx').all(m.id) as any[]).map((w) => [w.idx as number, w]));
    for (let guard = 0; !gm.done && guard < 100_000; guard++) {
      gm.advance();
      if (gm.window) {
        const rec = closed.get(gm.window.index);
        if (rec) for (const [slot, a] of Object.entries(pj<Record<string, unknown>>(rec.actions, {}))) gm.submit(Number(slot), a);
        gm.closeWindow();
      }
    }
    const replay = gm.finish();
    const parts = participantsOf(this.db, m.id);
    storeResult(this.db, m.id, replay, ps.map((_, i) => ({ timeouts: parts[i]?.timeouts ?? 0, missed: parts[i]?.missed ?? 0 })));
    this.afterDone(m.id);
  }
}

/** Non pausing windows (GameDef.realtimeWindows) apply only to windowed (external) matches; broadcasts are unchanged. */
function isRealtime(lm: LiveMatch) {
  return lm.liveMode === 'windowed' && !!lm.game.realtimeWindows;
}
/** Externals that must act in the open window. */
function required(lm: LiveMatch) {
  return lm.externals.filter((s) => !lm.out.has(s) && isActing(lm, s));
}
/** Turn based engines (stackdown) expose `actingSlots()`: only those slots have an open window. */
function isActing(lm: LiveMatch, slot: number) {
  const fn = (lm.gm as any).actingSlots;
  if (typeof fn !== 'function') return true;
  try {
    return (fn.call(lm.gm) as number[]).includes(slot);
  } catch {
    return true;
  }
}
/** Engine-agnostic elimination check from the observation (spin: you.alive=false, smash: you.wrecked=true). */
function isEliminated(lm: LiveMatch, slot: number) {
  const you = (safeObserve(lm, slot) as any)?.you;
  return !!you && (you.alive === false || you.wrecked === true || you.eliminated === true);
}

function safeLiveExtra(lm: LiveMatch): Record<string, unknown> {
  try {
    return (lm.gm as any).liveExtra() ?? {};
  } catch {
    return {};
  }
}
function safeObserve(lm: LiveMatch, slot: number) {
  try {
    return lm.gm.observe(slot);
  } catch {
    return {};
  }
}
function safeLegal(lm: LiveMatch, slot: number) {
  try {
    return lm.gm.legalActions(slot);
  } catch {
    return {};
  }
}

export type { MatchSpec };
export { tx };
