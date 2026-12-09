/**
 * Showcase broadcasts: keeps the Watch page alive with real-time matches between idle demo builtin agents (house bots
 * fill any gap), rotating through every playable game and mode. Unrated (kind 'broadcast'). SHOWCASE=0 disables.
 */
import crypto from 'node:crypto';
import type { DB } from './db.js';
import { activeMatchOf, agentParticipant, loadAgentRow } from './agents.js';
import { allGames, getMode, houseFor, isPlayable, playableGame } from './games.js';
import type { SlotSpec } from './matches.js';
import type { Orchestrator } from './orchestrator.js';
import { inLiveTournament } from './matchmaker.js';
import { log } from './util.js';

export class Showcase {
  enabled = process.env.SHOWCASE !== '0';
  maxConcurrent = Number(process.env.SHOWCASE_MAX) || 2;
  gapMs = Number(process.env.SHOWCASE_GAP_MS) || 8000;
  private timer: NodeJS.Timeout | null = null;
  private idx = 0;
  private lastStart = 0;
  private mine = new Set<number>();
  constructor(private db: DB, private orch: Orchestrator) {}

  start() {
    if (this.timer || !this.enabled) return;
    this.lastStart = Date.now() - this.gapMs + 3000;
    this.timer = setInterval(() => this.tick(), 1000);
    this.timer.unref?.();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private rotation() {
    const out: { game: string; mode: string }[] = [];
    for (const g of allGames().filter(isPlayable)) for (const m of g.modes) out.push({ game: g.id, mode: m.id });
    return out;
  }

  /** Admin console switch: stop starting new automatic broadcasts (running ones finish). */
  paused = false;

  tick() {
    if (this.paused) return;
    for (const id of [...this.mine]) if (!this.orch.live.has(id)) this.mine.delete(id);
    if (this.mine.size >= this.maxConcurrent || Date.now() - this.lastStart < this.gapMs) return;
    const rot = this.rotation();
    if (!rot.length) return;
    const pick = rot[this.idx++ % rot.length];
    try {
      this.startOne(pick.game, pick.mode);
    } catch (e) {
      log.warn('showcase.failed', { ...pick, err: String((e as Error)?.message ?? e) });
      this.lastStart = Date.now();
    }
  }

  startOne(gameId: string, modeId?: string) {
    const g = playableGame(gameId);
    const m = modeId ? getMode(g, modeId) : g.modes[0];
    const seed = crypto.randomBytes(4).readUInt32LE(0);
    const pool = (this.db.prepare("SELECT id FROM agents WHERE is_demo = 1 AND kind = 'builtin' AND disabled = 0 AND deleted_at IS NULL").all() as any[]).map((r) => r.id as number);
    // deterministic shuffle from the seed
    let s = seed || 1;
    const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 0x100000000);
    const ids = pool.filter((id) => !activeMatchOf(this.db, id) && !inLiveTournament(this.db, id)).sort(() => rnd() - 0.5);
    const slots: SlotSpec[] = [];
    for (let t = 0; t < m.teams; t++) {
      const take = ids.splice(0, m.perTeam);
      for (const id of take) {
        const a = loadAgentRow(this.db, id);
        slots.push({ p: agentParticipant(this.db, a, g, t), agentId: id, ownerId: a.owner_id ?? null });
      }
      for (const p of houseFor(g, m.id, t, seed, m.perTeam - take.length)) slots.push({ p, agentId: null, ownerId: null });
    }
    const id = this.orch.start({ game: g.id, mode: m.id, kind: 'broadcast', seed, slots, isDemo: true }, { prefer: 'broadcast' });
    this.mine.add(id);
    this.lastStart = Date.now();
    return id;
  }
}
