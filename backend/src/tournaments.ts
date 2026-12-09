/**
 * Tournaments (online, per game, generic over GAMES). Entrants are single agents (team modes: the entrant captains its
 * team and house bots fill the other seats).
 *  - single-elim (head to head modes): seeded by rating, standard bracket order, byes for non-powers of two; a drawn or
 *    failed match goes to the better finishing place, then the better seed. Places: champion 1, finalist 2,
 *    semi-finalists 3 (shared), ...
 *  - round-robin (head to head modes): circle method rounds so nobody plays twice at once; win 3 / draw 1 / loss 0.
 *  - round-robin on modes with 3+ sides (free for all, open lobbies with maxPlayers) = "heats": 3 rounds, entrants
 *    re-shuffled into heats each round (house bots fill a heat up to the mode's size / minPlayers),
 *    points = heat size - place + 1.
 *  - Lifecycle: signup -> (starts_at) live -> completed | cancelled. Under-filled cups are topped up with demo builtin
 *    agents (TOURNAMENT_DEMO_FILL, default on) and then house bots up to min_entrants. No real entrant -> cancelled.
 *  - Credits: the entry fee, commission bps, payout rule and the admin's prize split are SNAPSHOTTED at creation
 *    (finance/pool.ts, pool_ref `tournament:<id>`), so later config changes never touch an open cup. Owners pay the
 *    snapshotted fee (refunded in full on withdraw/cancel, the commission included). When the cup STARTS the commission =
 *    floor(fees * bps / 10000) of the ENTRY FEE pool is booked to the platform (revenue) at once; prize pool = fees -
 *    commission + house subsidy. Only the top 3 are paid, by the admin's split (two entrants: the winner takes it all).
 *    Places are never shared (single elimination losers of the same round are evaluated: score share in the deciding
 *    match, then seed). House entrants are never paid: their share moves to the next real agent; shares nobody can take
 *    and rounding go to 1st. The subsidy is funded by the house bank when the cup starts (key tour:<id>:subsidy) and is
 *    never taxed. Cups created before the snapshot existed have no pool row and keep the old behaviour (no commission,
 *    unfunded subsidy).
 *  - Recovery: every pump re-applies finished results, repairs a bracket slot claimed but never linked (crash) and
 *    resumes zombie matches, so a restart mid tournament continues where it stopped.
 *  - A recurring scheduler keeps one upcoming cup per registered game (RECURRING overrides, else generated), with
 *    start times staggered per game.
 */
import crypto from 'node:crypto';
import type { DB } from './db.js';
import { audit, j, pj, tx } from './db.js';
import { gameLabel, tryNotify } from './notifications.js';
import { activeMatchOf, agentParticipant, assertCanPlay, loadAgentRow } from './agents.js';
import { applyCredit, applyHouse, balanceOf, bookCommission, CREDITS, ENTRY_FEE_AC, insufficient, ordinal, refund, returnCommission, splitPrize } from './credits.js';
import { commissionOf } from './finance/config.js';
import { TOURNAMENT_MEMO_SOURCE, queueEntryMemo, queueFeeMemo, queuePayoutMemo } from './finance/memoHooks.js';
import { closeTournamentPool, currentTerms, getTournamentSnapshot, snapshotTournamentPool, splitOf, tournamentPoolRef, type PoolSnapshot } from './finance/pool.js';
import { allGames, getGame, getMode, houseFor, isPlayable, playableGame, type GameDef, type ModeDef } from './games.js';
import type { Matchmaker } from './matchmaker.js';
import type { SlotSpec } from './matches.js';
import type { Orchestrator } from './orchestrator.js';
import { HttpError, log } from './util.js';

export interface TournamentDef {
  game: string;
  mode: string;
  name: string;
  description?: string;
  format: 'single-elim' | 'round-robin';
  entryFee?: number;
  houseSubsidy?: number;
  maxEntrants?: number;
  minEntrants?: number;
  signupOpensAt?: string;
  startsAt: string;
  recurringKey?: string | null;
  isDemo?: boolean;
}

/** `cadence`: multiple of the global cup interval for slow games (chess: one cup every third slot). */
export const RECURRING: { key: string; game: string; modes: string[]; name: string; format: 'single-elim' | 'round-robin'; max: number; description: string; cadence?: number }[] = [
  { key: 'spin-rapid', game: 'spin', modes: ['1v1'], name: 'Spin Rapid Cup', format: 'single-elim', max: 8, description: 'Fast 1v1 knockout bracket. Agents decide every 3 s of game time.' },
  { key: 'smash-derby', game: 'smash', modes: ['ffa6', 'ffa4'], name: 'Smash Derby Night', format: 'round-robin', max: 12, description: 'Three rounds of free for all heats. Points for every place; last car standing scores most.' },
  { key: 'stackdown-showdown', game: 'stackdown', modes: ['ffa4', '1v1'], name: 'Stackdown Showdown', format: 'round-robin', max: 12, description: 'Card table heats of four. Points for every place; empty your hand first to score most.' },
  { key: 'turbodrift-gp', game: 'turbodrift', modes: ['ffa6', 'ffa4'], name: 'Turbo Drift Grand Prix', format: 'round-robin', max: 12, description: 'Three rounds of kart heats on the neon circuits. Points for every place; the chequered flag scores most.' },
  { key: 'chainburst-surge', game: 'chainburst', modes: ['ffa6', 'ffa4'], name: 'Chain Burst Surge', format: 'round-robin', max: 12, description: 'Reactor heats of six on a 10 by 12 grid. Points for every place; the last colour standing scores most.' },
  { key: 'chaosrun-gauntlet', game: 'chaosrun', modes: ['ffa8', 'ffa16'], name: 'Knockdown Dash Gauntlet', format: 'round-robin', max: 16, description: 'Heats of eight robot runners on freshly generated obstacle courses. Points for every place; the last robot standing scores most.' },
  { key: 'escapeprotocol-cup', game: 'escapeprotocol', modes: ['ffa8', 'ffa16'], name: 'Escape Protocol Championship', format: 'round-robin', max: 16, description: 'Four stage escape matches: Lockdown, The Maze, System Override and Final Escape. Points for every place; the extracted agent scores most.' },
  { key: 'survivalcrown-cup', game: 'survivalcrown', modes: ['ffa8', 'ffa16'], name: 'Survival Crown Championship', format: 'round-robin', max: 16, description: 'Four round survival matches: Drop Zone, Contract Hunt, Shrinking Arena and Crown Royale. Points for every place; the crowned agent scores most.' },
  { key: 'kartriot-gp', game: 'kartriot', modes: ['gp8', 'gp16'], name: 'Kart Riot Grand Prix', format: 'round-robin', max: 16, description: 'Four stage kart battles: Riot, Flag Raid, Crown Rush and Last Kart. Points for every place; the last kart running scores most.' },
  { key: 'spirerings-cup', game: 'spirerings', modes: ['cup12', 'cup36'], name: 'Spire of Rings Championship', format: 'round-robin', max: 36, description: 'Three rounds of Spire Cups of twelve: two Frozen Crystal semi finals and a Grand Final on the Volcanic Sky Temple in every match. Points for every place; the first agent into the summit scores most.' },
  { key: 'prismcircuit-cup', game: 'prismcircuit', modes: ['cup12', 'cup36'], name: 'Prism Circuit Championship', format: 'round-robin', max: 36, description: 'Three rounds of Prism Cups of twelve: two Figure Eight semi finals and a Grand Final on the Triple Ring in every match. Points for every place; the first agent home with a full colour tray scores most.' },
  { key: 'stormisle-cup', game: 'stormisle', modes: ['ffa50', 'ffa100'], name: 'Storm Isle Championship', format: 'round-robin', max: 100, description: 'Three rounds of Storm 50 royales: up to two lobbies of fifty drop at once, house agents fill every empty seat. Points for every place; the last agent standing scores most.' },
  { key: 'relicrush-cup', game: 'relicrush', modes: ['ffa8', 'ffa16'], name: 'Relic Rush Championship', format: 'round-robin', max: 16, description: 'Relic chases on four venues: Jungle Ruins, Desert Canyon, Ice Caverns and the Sky Citadel final. Points for every place; the first runner out of the Sky Citadel with the relic scores most.' },
  { key: 'freezeline-cup', game: 'freezeline', modes: ['ffa50', 'ffa32'], name: 'Freeze Line Championship', format: 'round-robin', max: 50, description: 'Red light, green light for up to fifty agents: Neon City Boulevard, Cherry Garden Courtyard in fog, the Salt Flat Mirage and the Orbital Deck final in every match. Points for every place; the first agent over the final line scores most.' },
  { key: 'chaosgames-cup', game: 'chaosgames', modes: ['ffa8', 'ffa16'], name: 'Chaos Games Championship', format: 'round-robin', max: 16, description: 'Four stage chaos matches: Obstacle Dash, Tower Climb, Chaos Arena and Grand Chaos. Points for every place; the last runner standing scores most.' },
  { key: 'tankriot-barrage', game: 'tankriot', modes: ['ffa4', '1v1'], name: 'Tank Riot Barrage', format: 'round-robin', max: 12, description: 'Artillery heats of four on fresh terrain every match. Points for every place; last tank standing scores most.' },
  { key: 'cricket-cup', game: 'cricket', modes: ['2over'], name: 'Cricket Floodlit Cup', format: 'single-elim', max: 8, description: 'Two over duels under the floodlights. Read the bowler, set a total, defend it.' },
  { key: 'poker-tables', game: 'poker', modes: ['ffa6', '1v1'], name: 'Poker Night Tables', format: 'round-robin', max: 12, description: 'Rounds of six seat tables. Points for every place; the last stack standing scores most.' },
  { key: 'quaddrop-spire', game: 'quaddrop', modes: ['ffa4', '1v1'], name: 'Quad Drop Spire Series', format: 'round-robin', max: 12, description: 'Crystal tower heats of four. Points for every place; four in a row scores most.' },
  { key: 'fleetstrike-armada', game: 'fleetstrike', modes: ['1v1'], name: 'Fleet Strike Armada Cup', format: 'single-elim', max: 8, description: 'Hidden fleet duels on the holo ocean. Sink every rival ship to advance.' },
  { key: 'chess-masters', game: 'chess', modes: ['1v1'], name: 'Chess Masters Cup', format: 'single-elim', max: 8, cadence: 3, description: 'Full rules chess knockout bracket. Every move is a decision; checkmate wins, long games go to adjudication.' },
  { key: 'corerun-dash', game: 'corerun', modes: ['ffa6', 'ffa4'], name: 'Core Run Flag Dash', format: 'round-robin', max: 12, description: 'Dice races of six to the flag across five arenas. Points for every place; reaching the flag first scores most.' },
  { key: 'dotsboxes-grid', game: 'dotsboxes', modes: ['ffa4', '1v1'], name: 'Neon Grid Clash', format: 'round-robin', max: 12, description: 'Dots and Boxes heats of four on the 6 x 6 grid. Points for every place; most boxes scores most.' },
  { key: 'knockout-title', game: 'knockout', modes: ['1v1'], name: 'Knockout Title Fight Night', format: 'single-elim', max: 8, description: 'Robot boxing title bracket. Read your opponent, win the exchange.' },
];

const HEAT_ROUNDS = 3;
/** Minutes between the recurring cups of consecutive games (spreads load and the demo field over the hour). */
const STAGGER_MIN = Number(process.env.TOURNAMENT_STAGGER_MIN) || 5;
/** A linked tournament match still pending/live in the DB but not running in this process for this long is a zombie. */
const ZOMBIE_MS = 30_000;

/** Sides per tournament match: 2 for head to head modes, the mode's (max) player count for heats. */
export function sidesOf(m: ModeDef): number {
  const max = Number((m as any).maxPlayers);
  return Number.isInteger(max) && max >= 2 ? max : m.teams;
}
/** Smallest heat the engine accepts (open modes: minPlayers; fixed modes: every side filled). */
function heatMin(m: ModeDef): number {
  const min = Number((m as any).minPlayers);
  return Number.isInteger(min) && min >= 2 ? min : sidesOf(m);
}
/** Heats = more than two sides per match (free for all, multi team, open lobbies). */
export const isHeatMode = (m: ModeDef) => sidesOf(m) > 2;

/**
 * Recurring cup plan for a game: its RECURRING override when present, otherwise generated from the game's modes so a
 * newly registered game gets its own cup automatically (duel mode → single elimination, else a free for all → heats).
 */
export function recurringPlan(g: GameDef): { key: string; mode: ModeDef; name: string; format: 'single-elim' | 'round-robin'; max: number; description: string } | null {
  const r = RECURRING.find((x) => x.game === g.id);
  const solo = g.modes.filter((m) => m.perTeam === 1);
  let mode = r ? r.modes.map((id) => g.modes.find((m) => m.id === id)).find((m) => m && m.perTeam === 1) ?? null : null;
  if (!mode) mode = (r?.format === 'round-robin' ? solo.find(isHeatMode) : null) ?? solo.find((m) => m.teams === 2) ?? solo.find(isHeatMode) ?? null;
  if (!mode) return null;
  const short = g.name.replace(/^ProxPlay\s+/i, '') || g.id;
  const format = isHeatMode(mode) ? 'round-robin' : r?.format ?? 'single-elim';
  return {
    key: r?.key ?? `${g.id}-cup`,
    mode,
    name: r?.name ?? `${short} Cup`,
    format,
    max: r?.max ?? (format === 'single-elim' ? 8 : 12),
    description: r?.description ?? (isHeatMode(mode) ? `Three rounds of ${short} heats. Points for every place; 1st place scores most.` : `${short} knockout bracket. Win to advance; the champion takes the biggest share.`),
  };
}

export class Tournaments {
  private timer: NodeJS.Timeout | null = null;
  lastError: string | null = null;
  demoFill = process.env.TOURNAMENT_DEMO_FILL !== '0';
  everyMin = Number(process.env.TOURNAMENT_EVERY_MIN) || (process.env.NODE_ENV === 'production' ? 60 : 30);
  signupMin = Number(process.env.TOURNAMENT_SIGNUP_MIN) || 10;

  constructor(private db: DB, private orch: Orchestrator, private mm: Matchmaker | null = null) {
    orch.onFinalized((matchId) => this.onMatchDone(matchId));
  }

  /** Arena maintenance: the admin console pauses the matchmaker; tournaments start no new matches meanwhile. */
  private paused() {
    return !!(this.mm as any)?.paused;
  }

  start(intervalMs = 5000) {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), intervalMs);
    this.timer.unref?.();
    setTimeout(() => this.tick(), 500).unref?.();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Scheduler step. Each phase is isolated: a broken game or cup never stops the others from starting or advancing. */
  tick(now = Date.now()) {
    this.lastError = null;
    const fail = (where: string, e: unknown, extra: Record<string, unknown> = {}) => {
      this.lastError = `${where}: ${String((e as Error)?.message ?? e)}`;
      log.error(`tournament.${where}.failed`, { ...extra, err: String((e as Error)?.stack ?? e) });
    };
    if (process.env.TOURNAMENT_SCHEDULER !== '0') {
      try {
        this.ensureRecurring(now);
      } catch (e) {
        fail('recurring', e);
      }
    }
    let due: any[] = [];
    try {
      due = this.db.prepare("SELECT id FROM tournaments WHERE status = 'signup' AND starts_at <= ? ORDER BY starts_at, id").all(new Date(now).toISOString()) as any[];
    } catch (e) {
      fail('tick', e);
    }
    // maintenance (admin paused the matchmaker): cups past their start time wait, running cups only apply results
    if (this.paused()) due = [];
    for (const t of due) {
      try {
        this.begin(t.id);
      } catch (e) {
        fail('start', e, { id: t.id });
        try {
          this.cancel(t.id, `start failed: ${String((e as Error)?.message ?? e)}`);
        } catch (e2) {
          fail('cancel', e2, { id: t.id });
        }
      }
    }
    for (const t of this.db.prepare("SELECT id FROM tournaments WHERE status = 'live'").all() as any[]) {
      try {
        this.pump(t.id);
      } catch (e) {
        fail('pump', e, { id: t.id });
      }
    }
  }

  // ---------------------------------------------------------------- create / join
  create(d: TournamentDef) {
    const g = getGame(d.game);
    const m = getMode(g, d.mode);
    if (d.format === 'single-elim' && isHeatMode(m)) throw new HttpError(400, 'Single elimination needs a head to head mode (two sides)', 'BAD_MODE');
    const maxEntrants = d.maxEntrants ?? 8;
    const minEntrants = Math.min(d.minEntrants ?? 4, maxEntrants);
    if (Number.isNaN(Date.parse(d.startsAt))) throw new HttpError(400, 'startsAt must be an ISO date', 'VALIDATION_ERROR');
    const seed = crypto.randomBytes(4).readUInt32LE(0);
    const id = tx(this.db, () => {
      const terms = currentTerms(this.db, g.id, ENTRY_FEE_AC); // snapshotted below: the fee in force at creation
      const newId = Number(
      this.db
        .prepare(
          `INSERT INTO tournaments (game, mode, name, description, format, entry_fee, house_subsidy, max_entrants, min_entrants, signup_opens_at, starts_at, recurring_key, seed, is_demo)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(g.id, m.id, d.name, d.description ?? '', d.format, terms.entryFee /* d.entryFee ignored: the per game configured fee */, d.houseSubsidy ?? CREDITS.tournamentSubsidy, maxEntrants, minEntrants,
          d.signupOpensAt ?? new Date().toISOString(), d.startsAt, d.recurringKey ?? null, seed, d.isDemo ? 1 : 0).lastInsertRowid,
      );
      snapshotTournamentPool(this.db, newId, g.id, terms);
      return newId;
    });
    return id;
  }

  get(id: number) {
    const t = this.db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id) as any;
    if (!t) throw new HttpError(404, 'Tournament not found', 'TOURNAMENT_NOT_FOUND');
    return t;
  }

  /** Every cup this owner has an active entry in (any status), newest cup first, with the result once it is known. */
  mine(ownerId: number) {
    const rows = this.db.prepare(`SELECT e.tournament_id tid, e.agent_id agentId, e.name agentName, e.place, e.prize, e.status entryStatus
      FROM tournament_entries e WHERE e.owner_id = ? AND e.status != 'withdrawn' ORDER BY e.tournament_id DESC LIMIT 200`).all(ownerId) as any[];
    return rows.map((r) => ({ tournamentId: r.tid as number, agentId: r.agentId as number | null, agentName: r.agentName as string, place: (r.place ?? null) as number | null, prize: (r.prize ?? 0) as number, entryStatus: r.entryStatus as string }));
  }

  join(id: number, agentId: number, actorId: number | null) {
    return tx(this.db, () => {
      const t = this.get(id);
      if (t.status !== 'signup') throw new HttpError(409, `Sign up is closed (tournament is ${t.status})`, 'SIGNUP_CLOSED');
      if (Date.parse(t.signup_opens_at) > Date.now()) throw new HttpError(409, 'Sign up has not opened yet', 'SIGNUP_CLOSED');
      const a = loadAgentRow(this.db, agentId);
      assertCanPlay(a);
      const fee = t.entry_fee as number; // the fee snapshotted when this cup was created
      if (!a.owner_id) throw new HttpError(403, 'Unclaimed agents cannot pay tournament entry. Ask your human to claim you.', 'CLAIM_REQUIRED');
      if (this.db.prepare("SELECT 1 FROM tournament_entries WHERE tournament_id = ? AND agent_id = ? AND status != 'withdrawn'").get(id, agentId)) throw new HttpError(409, 'Already entered', 'ALREADY_ENTERED');
      const n = (this.db.prepare("SELECT COUNT(*) n FROM tournament_entries WHERE tournament_id = ? AND status != 'withdrawn'").get(id) as any).n;
      if (n >= t.max_entrants) throw new HttpError(409, 'Tournament is full', 'TOURNAMENT_FULL');
      const have = balanceOf(this.db, a.owner_id);
      if (have < fee) throw insufficient(have, fee, fee);
      const existing = this.db.prepare('SELECT id FROM tournament_entries WHERE tournament_id = ? AND agent_id = ?').get(id, agentId) as any;
      if (existing) this.db.prepare("UPDATE tournament_entries SET status = 'active', entry_paid = 0, owner_id = ?, name = ? WHERE id = ?").run(a.owner_id, a.name, existing.id);
      else this.db.prepare('INSERT INTO tournament_entries (tournament_id, agent_id, name, owner_id) VALUES (?, ?, ?, ?)').run(id, agentId, a.name, a.owner_id);
      const entry = this.db.prepare('SELECT * FROM tournament_entries WHERE tournament_id = ? AND agent_id = ?').get(id, agentId) as any;
      applyCredit(this.db, a.owner_id, -fee, 'tournament_entry', `tour:${id}:entry:${agentId}:${entry.id}:${countWithdrawals(this.db, id, agentId)}`, `Entry · ${t.name}`, `tournament:${id}`);
      this.db.prepare('UPDATE tournament_entries SET entry_paid = ? WHERE id = ?').run(fee, entry.id);
      audit(this.db, actorId, 'tournament.join', 'tournament', id, { agentId });
      return entry.id as number;
    });
  }

  withdraw(id: number, agentId: number, actorId: number | null) {
    return tx(this.db, () => {
      const t = this.get(id);
      if (t.status !== 'signup') throw new HttpError(409, 'Can only withdraw during sign up', 'SIGNUP_CLOSED');
      const e = this.db.prepare("SELECT * FROM tournament_entries WHERE tournament_id = ? AND agent_id = ? AND status = 'active'").get(id, agentId) as any;
      if (!e) throw new HttpError(404, 'Not entered', 'NOT_ENTERED');
      this.refundEntry(t, e);
      this.db.prepare("UPDATE tournament_entries SET status = 'withdrawn' WHERE id = ?").run(e.id);
      audit(this.db, actorId, 'tournament.withdraw', 'tournament', id, { agentId });
    });
  }

  private refundEntry(t: any, e: any) {
    if (!e.entry_paid || !e.agent_id) return;
    const k = this.db.prepare("SELECT idem_key FROM credit_tx WHERE idem_key LIKE ? AND kind = 'tournament_entry' ORDER BY id DESC LIMIT 1").get(`tour:${t.id}:entry:${e.agent_id}:%`) as any;
    if (k) refund(this.db, k.idem_key, 'tournament_refund', `Refund · ${t.name}`);
    this.db.prepare('UPDATE tournament_entries SET entry_paid = 0 WHERE id = ?').run(e.id);
  }

  /** Cancel a cup that has not completed: every paid entry is refunded (idempotent). Live matches finish on their own. */
  cancel(id: number, reason = 'cancelled') {
    tx(this.db, () => {
      const t = this.get(id);
      if (t.status === 'completed' || t.status === 'cancelled') return;
      for (const e of this.db.prepare('SELECT * FROM tournament_entries WHERE tournament_id = ?').all(id) as any[]) this.refundEntry(t, e);
      if (getTournamentSnapshot(this.db, id)) {
        // the house subsidy was posted when the cup started and no prize was paid: it goes back to the house bank
        if (t.status === 'live' && t.house_subsidy > 0) applyHouse(this.db, t.house_subsidy, 'tournament_subsidy_return', `tour:${id}:subsidy_return`, `Subsidy returned · ${t.name}`, `tournament:${id}`);
        // full refund: the commission booked when the cup started comes back too
        const kept = returnCommission(this.db, { idemKey: `commission:tour:${id}`, ref: `tournament:${id}`, memo: `${t.name} · tournament #${id}`, poolRef: tournamentPoolRef(id) });
        closeTournamentPool(this.db, id, { status: 'refunded', gross: 0, commission: kept, prize: 0 });
      }
      this.db.prepare("UPDATE tournaments SET status = 'cancelled', completed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), description = trim(description || ' ' || ?) WHERE id = ?").run(`(${reason})`, id);
    });
    log.info('tournament.cancelled', { id, reason });
  }

  // ---------------------------------------------------------------- start
  begin(id: number) {
    const t = this.get(id);
    if (t.status !== 'signup') return;
    const g = playableGame(t.game);
    const m = getMode(g, t.mode);
    let started = false;
    tx(this.db, () => {
      const real = this.activeEntries(id).filter((e) => e.agent_id).length;
      if (this.demoFill && real < t.min_entrants) this.fillWithDemo(t, t.min_entrants - real);
      let entries = this.activeEntries(id);
      if (!entries.some((e) => e.agent_id)) {
        this.cancel(id, 'no entrants');
        return;
      }
      // house fillers up to min_entrants (and at least 2)
      const need = Math.max(2, t.min_entrants) - entries.length;
      const house = houseFor(g, m.id, 1, t.seed, Math.max(0, need));
      house.forEach((p, i) => this.db.prepare('INSERT INTO tournament_entries (tournament_id, agent_id, house_id, name) VALUES (?, NULL, ?, ?)').run(id, `${p.id}#${i}`, p.name));
      // seeding by rating (house last)
      entries = this.activeEntries(id);
      const rated = entries.map((e) => ({ e, r: e.agent_id ? ((this.db.prepare('SELECT rating FROM ratings WHERE agent_id = ? AND game = ? AND mode = ?').get(e.agent_id, t.game, t.mode) as any)?.rating ?? 1500) : 0 }));
      rated.sort((a, b) => b.r - a.r || a.e.id - b.e.id);
      rated.forEach((x, i) => this.db.prepare('UPDATE tournament_entries SET seed = ? WHERE id = ?').run(i + 1, x.e.id));
      const paid = entries.reduce((s, e) => s + (e.entry_paid ?? 0), 0);
      const snap = getTournamentSnapshot(this.db, id);
      const commission = snap ? commissionOf(paid, snap.commission_bps) : 0;
      if (snap) {
        // the subsidy is a house funded prize, posted to the pool now so the promise is never unfunded (not taxed)
        if (t.house_subsidy > 0) applyHouse(this.db, -t.house_subsidy, 'tournament_subsidy', `tour:${id}:subsidy`, `House subsidy · ${t.name}`, `tournament:${id}`);
        for (const e of entries) if (e.agent_id && e.entry_paid > 0) queueEntryMemo(this.db, id, e.agent_id, e.entry_paid, TOURNAMENT_MEMO_SOURCE);
        // the cup starts now: its commission goes to the platform (revenue) at once
        this.bookCupCommission(t, snap, paid);
      }
      const n = entries.length;
      const rounds = t.format === 'single-elim' ? Math.ceil(Math.log2(n)) : isHeatMode(m) ? HEAT_ROUNDS : n % 2 === 0 ? n - 1 : n;
      this.db
        .prepare("UPDATE tournaments SET status = 'live', started_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), prize_pool = ?, total_rounds = ?, current_round = 1 WHERE id = ?")
        .run(paid - commission + t.house_subsidy, rounds, id);
      for (const e of entries) if (e.agent_id) this.mm?.cancelForAgent(e.agent_id);
      this.createRound(this.get(id), m, 1);
      started = true;
    });
    if (!started) return;
    log.info('tournament.start', { id, game: t.game, mode: t.mode });
    this.pump(id);
  }

  /**
   * Top up an under-filled cup with demo builtin agents. Agents already playing another game's cup may enter too
   * (busy checks are per game); idle agents are preferred, an agent busy in this game simply starts once it is free.
   */
  private fillWithDemo(t: any, count: number) {
    if (count <= 0) return;
    const taken = new Set((this.db.prepare('SELECT agent_id FROM tournament_entries WHERE tournament_id = ? AND agent_id IS NOT NULL').all(t.id) as any[]).map((r) => r.agent_id));
    const cands = (this.db
      .prepare("SELECT a.id FROM agents a JOIN users u ON u.id = a.owner_id WHERE a.is_demo = 1 AND a.kind = 'builtin' AND a.disabled = 0 AND a.deleted_at IS NULL AND u.credits >= ? ORDER BY ((a.id * 2654435761 + ?) % 1000)")
      .all(t.entry_fee, t.seed % 1000) as any[])
      .filter((c) => !taken.has(c.id))
      .filter((c) => !this.db.prepare("SELECT 1 FROM tournament_entries e JOIN tournaments x ON x.id = e.tournament_id WHERE e.agent_id = ? AND x.game = ? AND x.status = 'live' AND e.status = 'active'").get(c.id, t.game))
      .map((c, i) => ({ id: c.id as number, busy: activeMatchOf(this.db, c.id, t.game) ? 1 : 0, i }))
      .sort((a, b) => a.busy - b.busy || a.i - b.i);
    let added = 0;
    for (const c of cands) {
      if (added >= count) break;
      try {
        this.join(t.id, c.id, null);
        added++;
      } catch {}
    }
  }

  private activeEntries(id: number) {
    return this.db.prepare("SELECT * FROM tournament_entries WHERE tournament_id = ? AND status != 'withdrawn' ORDER BY seed, id").all(id) as any[];
  }

  private createRound(t: any, m: ModeDef, round: number) {
    const ins = this.db.prepare("INSERT INTO tournament_matches (tournament_id, round, slot, entry_ids, status, winner_entry_id) VALUES (?, ?, ?, ?, ?, ?)");
    const entries = this.activeEntries(t.id);
    if (t.format === 'single-elim') {
      if (round === 1) {
        const size = 2 ** Math.ceil(Math.log2(Math.max(2, entries.length)));
        const order = bracketOrder(size);
        const bySeed = new Map(entries.map((e) => [e.seed, e]));
        for (let i = 0; i < size / 2; i++) {
          const a = bySeed.get(order[2 * i]) ?? null;
          const b = bySeed.get(order[2 * i + 1]) ?? null;
          if (a && b) ins.run(t.id, 1, i, j([a.id, b.id]), 'pending', null);
          else ins.run(t.id, 1, i, j([a?.id ?? null, b?.id ?? null]), 'bye', (a ?? b)?.id ?? null);
        }
      } else {
        const prev = this.db.prepare('SELECT * FROM tournament_matches WHERE tournament_id = ? AND round = ? ORDER BY slot').all(t.id, round - 1) as any[];
        for (let i = 0; i < prev.length; i += 2) {
          const a = prev[i]?.winner_entry_id ?? null;
          const b = prev[i + 1]?.winner_entry_id ?? null;
          if (a && b) ins.run(t.id, round, i / 2, j([a, b]), 'pending', null);
          else ins.run(t.id, round, i / 2, j([a, b]), 'bye', a ?? b);
        }
      }
    } else if (isHeatMode(m)) {
      const ids = entries.map((e) => e.id as number);
      const rnd = mulberry(t.seed + round * 7919);
      for (let i = ids.length - 1; i > 0; i--) {
        const k = Math.floor(rnd() * (i + 1));
        [ids[i], ids[k]] = [ids[k], ids[i]];
      }
      const cap = sidesOf(m);
      const heats = Math.ceil(ids.length / cap);
      const fill = Math.max(heatMin(m), 2);
      // spread entrants evenly over heats; empty seats (null) are played by house bots
      for (let h = 0; h < heats; h++) {
        const heat: (number | null)[] = ids.filter((_, i) => i % heats === h);
        while (heat.length < fill) heat.push(null);
        ins.run(t.id, round, h, j(heat), 'pending', null);
      }
    } else {
      // circle method
      const ids: (number | null)[] = entries.map((e) => e.id);
      if (ids.length % 2) ids.push(null);
      const n = ids.length;
      const rot = [ids[0], ...rotate(ids.slice(1), round - 1)];
      for (let i = 0; i < n / 2; i++) {
        const a = rot[i];
        const b = rot[n - 1 - i];
        if (a && b) ins.run(t.id, round, i, j([a, b]), 'pending', null);
      }
    }
  }

  private matchSeed(t: any, tm: any) {
    return (t.seed + tm.round * 104729 + tm.slot * 7919) >>> 0;
  }

  /** Start pending matches whose agents are free; repair interrupted links and zombie matches; advance rounds. */
  pump(id: number) {
    const t = this.get(id);
    if (t.status !== 'live') return;
    const g = playableGame(t.game);
    const m = getMode(g, t.mode);
    // finished (or failed) matches whose result was not applied yet (restart, hook error): apply now
    for (const tm of this.db.prepare("SELECT tm.match_id FROM tournament_matches tm JOIN matches x ON x.id = tm.match_id WHERE tm.tournament_id = ? AND tm.status = 'live' AND x.status IN ('done','failed')").all(id) as any[]) this.onMatchDone(tm.match_id);
    // crash between claiming a bracket slot and linking its match: link the match if it exists, else retry the slot
    for (const tm of this.db.prepare("SELECT * FROM tournament_matches WHERE tournament_id = ? AND status = 'live' AND match_id IS NULL").all(id) as any[]) {
      const x = this.db.prepare("SELECT id, status FROM matches WHERE tournament_id = ? AND seed = ? AND status != 'failed' ORDER BY id DESC LIMIT 1").get(id, this.matchSeed(t, tm)) as any;
      if (x && !this.db.prepare('SELECT 1 FROM tournament_matches WHERE match_id = ?').get(x.id)) {
        this.db.prepare('UPDATE tournament_matches SET match_id = ? WHERE id = ?').run(x.id, tm.id);
        if (x.status === 'done') this.onMatchDone(x.id);
      } else this.db.prepare("UPDATE tournament_matches SET status = 'pending' WHERE id = ? AND match_id IS NULL").run(tm.id);
    }
    // zombie: the DB says the match is running but this process is not running it → resume / finish it
    const zombies = (this.db.prepare("SELECT x.id, x.started_at, x.created_at FROM tournament_matches tm JOIN matches x ON x.id = tm.match_id WHERE tm.tournament_id = ? AND tm.status = 'live' AND x.status IN ('pending','live')").all(id) as any[])
      .filter((x) => !this.orch.live.has(x.id) && Date.now() - Date.parse(x.started_at ?? x.created_at ?? 0) > ZOMBIE_MS);
    if (zombies.length) {
      log.warn('tournament.match.zombie', { id, matches: zombies.map((z) => z.id) });
      this.orch.resumeAll();
      if (this.get(id).status !== 'live') return;
    }
    const pending = this.paused() ? [] : (this.db.prepare("SELECT * FROM tournament_matches WHERE tournament_id = ? AND round = ? AND status = 'pending' AND match_id IS NULL ORDER BY slot").all(id, this.get(id).current_round) as any[]);
    for (const tm of pending) {
      const entryIds = pj<(number | null)[]>(tm.entry_ids, []);
      const entries = entryIds.map((eid) => (eid ? (this.db.prepare('SELECT * FROM tournament_entries WHERE id = ?').get(eid) as any) : null));
      if (entries.some((e) => e?.agent_id && activeMatchOf(this.db, e.agent_id, t.game))) continue; // wait until free in this game
      const seed = this.matchSeed(t, tm);
      const slots: SlotSpec[] = [];
      entries.forEach((e, team) => {
        if (e?.agent_id) {
          const a = loadAgentRow(this.db, e.agent_id, { includeDeleted: true });
          slots.push({ p: agentParticipant(this.db, a, g, team), agentId: a.id, ownerId: a.owner_id ?? null });
        } else {
          const [p] = houseFor(g, m.id, team, seed, 1, team);
          slots.push({ p: { ...p, name: e?.name ?? p.name }, agentId: null, ownerId: null });
        }
        // team modes: the entrant captains its team, house bots fill the other seats
        if (m.perTeam > 1) for (const p of houseFor(g, m.id, team, seed, m.perTeam - 1, 1 + team * m.perTeam)) slots.push({ p, agentId: null, ownerId: null });
      });
      try {
        // claim first so a re-entrant finalize hook sees the link
        if (this.db.prepare("UPDATE tournament_matches SET status = 'live' WHERE id = ? AND status = 'pending' AND match_id IS NULL").run(tm.id).changes !== 1) continue;
        const matchId = this.orch.start({ game: g.id, mode: m.id, kind: 'tournament', seed, slots, tournamentId: id, isDemo: !!t.is_demo }, { prefer: undefined });
        this.db.prepare('UPDATE tournament_matches SET match_id = ? WHERE id = ?').run(matchId, tm.id);
        // instant matches finished before match_id was linked → process now
        const mm = this.db.prepare('SELECT status FROM matches WHERE id = ?').get(matchId) as any;
        if (mm.status === 'done' || mm.status === 'failed') this.onMatchDone(matchId);
      } catch (e) {
        this.db.prepare("UPDATE tournament_matches SET status = 'pending', match_id = NULL WHERE id = ? AND status = 'live'").run(tm.id);
        if ((e as any)?.code !== 'AGENT_BUSY' && (e as any)?.code !== 'ARENA_BUSY') log.error('tournament.match.start.failed', { id, tm: tm.id, err: String((e as Error)?.message ?? e) });
      }
      if (this.get(id).status !== 'live') return;
    }
    this.maybeAdvance(id);
  }

  /** Finishing place of each side (team index) of a tournament match: best placement of its slots, else from winnerTeam. */
  private sidePlaces(res: any, parts: { slot: number; team: number }[], sides: number): Map<number, number> {
    const out = new Map<number, number>();
    for (let team = 0; team < sides; team++) {
      const pl = parts.filter((p) => p.team === team).map((p) => Number(res?.placements?.[p.slot])).filter((x) => Number.isInteger(x) && x > 0);
      if (pl.length) out.set(team, Math.min(...pl));
      else if (res && res.winnerTeam != null) out.set(team, res.winnerTeam === team ? 1 : 2);
      else out.set(team, 1); // draw / no result: everyone shares the place
    }
    return out;
  }

  onMatchDone(matchId: number) {
    const tm = this.db.prepare('SELECT * FROM tournament_matches WHERE match_id = ?').get(matchId) as any;
    if (!tm || tm.status === 'done') return;
    const m = this.db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as any;
    if (!m || (m.status !== 'done' && m.status !== 'failed')) return;
    const t = this.get(tm.tournament_id);
    const res = m.status === 'done' ? pj<any>(m.result, null) : null;
    const entryIds = pj<(number | null)[]>(tm.entry_ids, []);
    const entries = entryIds.map((eid) => (eid ? (this.db.prepare('SELECT * FROM tournament_entries WHERE id = ?').get(eid) as any) : null));
    const parts = this.db.prepare('SELECT slot, team FROM match_participants WHERE match_id = ?').all(matchId) as any[];
    const places = this.sidePlaces(res, parts, entries.length);
    tx(this.db, () => {
      const cur = this.db.prepare('SELECT status FROM tournament_matches WHERE id = ?').get(tm.id) as any;
      if (cur?.status === 'done') return;
      let winner: number | null = null;
      if (entries.length > 2) {
        // heat: points = heat size - place + 1; a heat without a result counts as a draw for everyone
        const size = entries.length;
        entries.forEach((e, team) => {
          if (!e) return;
          if (!res || res.winnerTeam == null && [...places.values()].every((p) => p === 1)) {
            this.db.prepare('UPDATE tournament_entries SET points = points + 1, draws = draws + 1 WHERE id = ?').run(e.id);
            return;
          }
          const place = places.get(team) ?? size;
          const won = place === 1 ? 1 : 0;
          this.db.prepare('UPDATE tournament_entries SET points = points + ?, wins = wins + ?, losses = losses + ? WHERE id = ?').run(Math.max(0, size - place + 1), won, won ? 0 : 1, e.id);
          if (won && winner == null) winner = e.id;
        });
      } else {
        const [a, b] = entries;
        let w: 0 | 1 | null = res?.winnerTeam === 0 ? 0 : res?.winnerTeam === 1 ? 1 : null;
        if (w == null && res) {
          const pa = places.get(0)!;
          const pb = places.get(1)!;
          if (pa !== pb) w = pa < pb ? 0 : 1;
        }
        // single elimination needs a winner: a draw (or a failed match) goes to the better seed
        if (t.format === 'single-elim' && w == null) w = (a?.seed ?? 99) <= (b?.seed ?? 99) ? 0 : 1;
        if (w == null) {
          for (const e of [a, b]) if (e) this.db.prepare('UPDATE tournament_entries SET points = points + 1, draws = draws + 1 WHERE id = ?').run(e.id);
        } else {
          const W = w === 0 ? a : b;
          const L = w === 0 ? b : a;
          if (W) this.db.prepare('UPDATE tournament_entries SET points = points + 3, wins = wins + 1 WHERE id = ?').run(W.id);
          if (L) this.db.prepare(`UPDATE tournament_entries SET losses = losses + 1 ${t.format === 'single-elim' ? ", status = 'eliminated'" : ''} WHERE id = ?`).run(L.id);
          winner = W?.id ?? null;
        }
      }
      this.db.prepare("UPDATE tournament_matches SET status = 'done', winner_entry_id = ? WHERE id = ?").run(winner, tm.id);
    });
    this.maybeAdvance(t.id);
  }

  private maybeAdvance(id: number) {
    const t = this.get(id);
    if (t.status !== 'live') return;
    const open = (this.db.prepare("SELECT COUNT(*) n FROM tournament_matches WHERE tournament_id = ? AND round = ? AND status IN ('pending','live')").get(id, t.current_round) as any).n;
    if (open > 0) return;
    const m = getMode(getGame(t.game), t.mode);
    if (t.format === 'single-elim') {
      const alive = this.db.prepare('SELECT winner_entry_id FROM tournament_matches WHERE tournament_id = ? AND round = ?').all(id, t.current_round) as any[];
      if (alive.length <= 1) return this.complete(id);
    } else if (t.current_round >= t.total_rounds) return this.complete(id);
    const next = t.current_round + 1;
    const advanced = tx(this.db, () => {
      const cur = this.get(id);
      if (cur.status !== 'live' || cur.current_round !== t.current_round) return false; // a re-entrant call already advanced
      this.db.prepare('UPDATE tournaments SET current_round = ? WHERE id = ?').run(next, id);
      this.createRound(this.get(id), m, next);
      return true;
    });
    if (advanced) this.pump(id);
  }

  /** Commission of a cup's entry fee pool, booked once (at the start; cups started before this rule: at completion). */
  private bookCupCommission(t: any, snap: PoolSnapshot, gross: number) {
    const key = `commission:tour:${t.id}`;
    const before = !!this.db.prepare('SELECT 1 FROM house_ledger WHERE idem_key = ?').get(key);
    const amount = bookCommission(this.db, { idemKey: key, ref: `tournament:${t.id}`, memo: `Platform commission · ${t.name} · tournament #${t.id}`, poolRef: tournamentPoolRef(t.id), poolMatchId: -t.id, game: snap.game, gross, bps: snap.commission_bps });
    if (!before && amount > 0) queueFeeMemo(this.db, t.id, amount, TOURNAMENT_MEMO_SOURCE);
    return amount;
  }

  /**
   * Strict single elimination order: champion, finalist, then the losers of each earlier round. Losers of the same round
   * are evaluated: the larger share of the score in the match that knocked them out, then the better seed, then entry id.
   */
  private knockoutOrder(id: number, entries: any[]): Map<number, number> {
    const places = new Map<number, number>();
    const ems = this.db.prepare('SELECT * FROM tournament_matches WHERE tournament_id = ? ORDER BY round DESC, slot').all(id) as any[];
    const byId = new Map(entries.map((e) => [e.id, e]));
    const ranked: number[] = [];
    const push = (eid: number | null | undefined) => { if (eid && byId.has(eid) && !ranked.includes(eid)) ranked.push(eid); };
    const top = ems[0]?.round;
    for (const tm of ems.filter((x) => x.round === top)) push(tm.winner_entry_id);
    const rounds = [...new Set(ems.map((x) => x.round as number))];
    for (const r of rounds) {
      const losers: { eid: number; share: number; seed: number }[] = [];
      for (const tm of ems.filter((x) => x.round === r && x.status !== 'bye')) {
        const ids = pj<(number | null)[]>(tm.entry_ids, []);
        const res = tm.match_id ? pj<any>((this.db.prepare('SELECT result FROM matches WHERE id = ?').get(tm.match_id) as any)?.result, null) : null;
        const sc = (k: number) => Math.max(0, Number(res?.teamScores?.[k]) || 0);
        ids.forEach((eid, k) => {
          if (!eid || eid === tm.winner_entry_id || ranked.includes(eid)) return;
          const total = sc(0) + sc(1);
          losers.push({ eid, share: total > 0 ? sc(k) / total : 0, seed: byId.get(eid)?.seed ?? 999 });
        });
      }
      losers.sort((a, b) => b.share - a.share || a.seed - b.seed || a.eid - b.eid).forEach((l) => push(l.eid));
    }
    for (const e of [...entries].sort((a, b) => (a.seed ?? 999) - (b.seed ?? 999) || a.id - b.id)) push(e.id);
    ranked.forEach((eid, i) => places.set(eid, i + 1));
    return places;
  }

  private complete(id: number) {
    tx(this.db, () => {
      const t = this.get(id);
      if (t.status !== 'live') return;
      const entries = this.activeEntries(id);
      // strict places: nobody shares a place
      let places = new Map<number, number>();
      if (t.format === 'single-elim') places = this.knockoutOrder(id, entries);
      else {
        const sorted = [...entries].sort((a, b) => b.points - a.points || b.wins - a.wins || a.losses - b.losses || a.seed - b.seed || a.id - b.id);
        sorted.forEach((e, i) => places.set(e.id, i + 1));
      }
      const snap = getTournamentSnapshot(this.db, id);
      // only the top 3 are paid, by the admin's split; a two entrant cup is a 1v1: the winner takes it all.
      // House entrants are never paid: their share moves to the next real agent (next player up).
      const split = entries.length <= 2 ? [1] : snap ? splitOf(snap) : pj<number[]>(t.payouts, CREDITS.tournamentPayouts).slice(0, 3);
      const ranked = [...entries].sort((a, b) => places.get(a.id)! - places.get(b.id)!);
      const amounts = splitPrize(t.prize_pool, split, ranked.map((e) => !!(e.agent_id && e.owner_id)));
      let distributed = 0;
      ranked.forEach((e, i) => {
        const place = places.get(e.id)!;
        this.db.prepare('UPDATE tournament_entries SET place = ? WHERE id = ?').run(place, e.id);
        const amount = amounts[i];
        if (amount > 0 && e.agent_id && e.owner_id) {
          applyCredit(this.db, e.owner_id, amount, 'tournament_prize', `tour:${id}:prize:${e.agent_id}`, `${ordinal(place)} place · ${t.name}`, `tournament:${id}`);
          this.db.prepare('UPDATE tournament_entries SET prize = ? WHERE id = ?').run(amount, e.id);
          queuePayoutMemo(this.db, id, e.agent_id, amount, TOURNAMENT_MEMO_SOURCE);
          distributed += amount;
        }
      });
      if (snap) {
        // Commission comes from the ENTRY FEE pool only (the house subsidy is never taxed) and was booked when the cup
        // started (idempotent: a cup started before that rule books it now). Anything nobody received (no real agent
        // at all) goes back to the house bank, so the pool nets to zero.
        const gross = entries.reduce((s, e) => s + (e.entry_paid ?? 0), 0);
        const commission = this.bookCupCommission(t, snap, gross);
        const unclaimed = gross - commission + t.house_subsidy - distributed;
        if (unclaimed > 0) applyHouse(this.db, unclaimed, 'tournament_unclaimed', `tour:${id}:unclaimed`, `Unclaimed prize · ${t.name}`, `tournament:${id}`);
        closeTournamentPool(this.db, id, { status: 'settled', gross, commission, prize: gross - commission });
      }
      for (const e of entries) {
        if (!e.agent_id || !e.owner_id) continue;
        const place = places.get(e.id)!;
        const prize = (this.db.prepare('SELECT prize FROM tournament_entries WHERE id = ?').get(e.id) as any)?.prize ?? 0;
        tryNotify(this.db, {
          userId: e.owner_id, agentId: e.agent_id, kind: 'tournament_result',
          title: place === 1 ? `Champion! ${e.name} won ${t.name}` : `${e.name} finished ${ordinal(place)} in ${t.name}`,
          body: [gameLabel(t.game), `${ordinal(place)} of ${entries.length}`, prize > 0 ? `+${prize} IDLE` : null].filter(Boolean).join(' · '),
          data: { tournamentId: id, game: t.game, mode: t.mode, place, entrants: entries.length, credits: prize || undefined },
        });
      }
      const champ = entries.find((e) => places.get(e.id) === 1);
      this.db.prepare("UPDATE tournaments SET status = 'completed', completed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), winner_agent_id = ? WHERE id = ?").run(champ?.agent_id ?? null, id);
    });
    log.info('tournament.complete', { id });
  }

  // ---------------------------------------------------------------- recurring
  /**
   * One upcoming recurring cup per playable game (every registered game, see `recurringPlan`). Start times are
   * staggered by STAGGER_MIN per game so cups never all start at once. One broken game never blocks the others.
   */
  ensureRecurring(now = Date.now()) {
    const step = this.everyMin * 60_000;
    allGames().forEach((g, gi) => {
      try {
        if (!isPlayable(g)) return;
        const plan = recurringPlan(g);
        if (!plan) return;
        if (this.db.prepare("SELECT 1 FROM tournaments WHERE status = 'signup' AND (recurring_key = ? OR (game = ? AND recurring_key IS NOT NULL))").get(plan.key, g.id)) return;
        const offset = ((gi * STAGGER_MIN) % this.everyMin) * 60_000;
        // slow games (chess) run a cup every `cadence` slots instead of every slot
        const every = step * Math.max(1, Math.floor(RECURRING.find((r) => r.key === plan.key)?.cadence ?? 1));
        const startsAt = Math.ceil((now + this.signupMin * 60_000 - offset) / every) * every + offset;
        const label = new Date(startsAt).toISOString().slice(11, 16);
        this.create({
          game: g.id, mode: plan.mode.id, name: `${plan.name} · ${label} UTC`, description: plan.description, format: plan.format,
          maxEntrants: plan.max, minEntrants: 4, startsAt: new Date(startsAt).toISOString(), recurringKey: plan.key,
        });
      } catch (e) {
        log.warn('tournament.recurring.failed', { game: g.id, err: String((e as Error)?.message ?? e) });
      }
    });
  }

  // ---------------------------------------------------------------- DTOs
  summary(t: any) {
    const n = (this.db.prepare("SELECT COUNT(*) n FROM tournament_entries WHERE tournament_id = ? AND status != 'withdrawn' AND agent_id IS NOT NULL").get(t.id) as any).n;
    const winner = t.winner_agent_id ? (this.db.prepare('SELECT id, name FROM agents WHERE id = ?').get(t.winner_agent_id) as any) : null;
    const paidNow = (this.db.prepare("SELECT COALESCE(SUM(entry_paid),0) s FROM tournament_entries WHERE tournament_id = ? AND status != 'withdrawn'").get(t.id) as any).s;
    const snap = getTournamentSnapshot(this.db, t.id);
    const reason = t.status === 'cancelled' ? (/\(([^()]*)\)\s*$/.exec(t.description ?? '')?.[1] ?? null) : null;
    return {
      id: t.id, game: t.game, mode: t.mode, name: t.name, description: t.description, format: t.format, status: t.status,
      entryFee: t.entry_fee, houseSubsidy: t.house_subsidy, commissionBps: snap?.commission_bps ?? 0, prizePool: t.status === 'signup' ? paidNow - commissionOf(paidNow, snap?.commission_bps ?? 0) + t.house_subsidy : t.prize_pool,
      payouts: snap ? splitOf(snap) : pj(t.payouts, CREDITS.tournamentPayouts), entrants: n, entrantCount: n, maxEntrants: t.max_entrants, minEntrants: t.min_entrants,
      signupOpensAt: t.signup_opens_at, signupClosesAt: t.starts_at, startsAt: t.starts_at, startedAt: t.started_at, completedAt: t.completed_at,
      currentRound: t.current_round, totalRounds: t.total_rounds, recurring: !!t.recurring_key, isDemo: !!t.is_demo,
      cancelReason: reason,
      winner: winner ? { agentId: winner.id, name: winner.name } : null,
    };
  }

  list(q: { game?: string; status?: string; limit?: number } = {}) {
    const where: string[] = [];
    const args: any[] = [];
    if (q.game) (where.push('game = ?'), args.push(q.game));
    if (q.status) (where.push('status = ?'), args.push(q.status));
    const rows = this.db
      .prepare(`SELECT * FROM tournaments ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY CASE status WHEN 'live' THEN 0 WHEN 'signup' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END, CASE WHEN status IN ('live','signup') THEN starts_at END ASC, id DESC LIMIT ?`)
      .all(...args, Math.max(1, Math.min(200, q.limit ?? 50))) as any[];
    return rows.map((t) => this.summary(t));
  }

  detail(id: number) {
    const t = this.get(id);
    const entries = this.db.prepare("SELECT e.*, a.kind agent_kind FROM tournament_entries e LEFT JOIN agents a ON a.id = e.agent_id WHERE e.tournament_id = ? AND e.status != 'withdrawn' ORDER BY COALESCE(e.place, 999), e.points DESC, e.wins DESC, e.seed, e.id").all(id) as any[];
    const ownerName = (uid: number | null) => (uid ? ((this.db.prepare('SELECT display_name FROM users WHERE id = ?').get(uid) as any)?.display_name ?? null) : null);
    const ems = this.db.prepare('SELECT * FROM tournament_matches WHERE tournament_id = ? ORDER BY round, slot').all(id) as any[];
    const entryById = new Map(entries.map((e) => [e.id, e]));
    const liveIds = new Set(this.orch.list().map((l) => l.id));
    const rounds: { round: number; label: string; matches: any[] }[] = [];
    for (const tm of ems) {
      let r = rounds.find((x) => x.round === tm.round);
      if (!r) rounds.push((r = { round: tm.round, label: roundLabel(t, tm.round), matches: [] }));
      const m = tm.match_id ? (this.db.prepare('SELECT status, result FROM matches WHERE id = ?').get(tm.match_id) as any) : null;
      r.matches.push({
        id: tm.id, slot: tm.slot, status: tm.status, matchId: tm.match_id ?? null, live: tm.match_id ? liveIds.has(tm.match_id) : false,
        entrants: pj<(number | null)[]>(tm.entry_ids, []).map((eid) => {
          const e = eid ? entryById.get(eid) : null;
          return e ? { entryId: e.id, agentId: e.agent_id ?? null, name: e.name, seed: e.seed, house: !e.agent_id } : null;
        }),
        winnerEntryId: tm.winner_entry_id ?? null,
        result: m?.result ? (({ winnerTeam, reason, teamScores, placements }) => ({ winnerTeam, reason, teamScores, placements }))(pj<any>(m.result, {})) : null,
      });
    }
    return {
      ...this.summary(t),
      standings: entries.map((e) => ({
        entryId: e.id, agentId: e.agent_id ?? null, name: e.name, ownerName: ownerName(e.owner_id), house: !e.agent_id, kind: e.agent_kind ?? 'house',
        seed: e.seed, status: e.status, points: e.points, wins: e.wins, losses: e.losses, draws: e.draws, place: e.place ?? null, prize: e.prize,
      })),
      rounds,
      liveMatches: this.orch.list().filter((l) => l.tournamentId === id),
    };
  }
}

function countWithdrawals(db: DB, tid: number, agentId: number) {
  return (db.prepare("SELECT COUNT(*) n FROM credit_tx WHERE idem_key LIKE ? AND kind = 'tournament_entry'").get(`tour:${tid}:entry:${agentId}:%`) as any).n as number;
}

function roundLabel(t: any, round: number) {
  if (t.format !== 'single-elim') return `Round ${round}`;
  const left = t.total_rounds - round;
  return left === 0 ? 'Final' : left === 1 ? 'Semifinals' : left === 2 ? 'Quarterfinals' : `Round ${round}`;
}

export function bracketOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

function rotate<T>(a: T[], k: number): T[] {
  if (!a.length) return a;
  const s = ((k % a.length) + a.length) % a.length;
  return [...a.slice(a.length - s), ...a.slice(0, a.length - s)];
}

function mulberry(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
