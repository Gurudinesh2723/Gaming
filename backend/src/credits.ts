/**
 * IDLE Tokens ledger — virtual, never purchasable, never redeemable.
 *
 * Invariants:
 *  - Every balance change is one `credit_tx` row with a UNIQUE `idem_key`; replaying an operation with the same key is a
 *    no-op that returns `{ applied: false }` (retries, crashes and double-finalization never double-pay or double-charge).
 *  - `users.credits` and `credit_tx.balance_after` both carry CHECK (>= 0): a debit that would go negative throws
 *    402 INSUFFICIENT_CREDITS and nothing is written.
 *  - Balance and tx row are written in the same transaction.
 *
 * Match economy (ENTRY_FEE_AC, default 50 per agent per match):
 *  - Escrow at match creation (insertMatch): `entry:<matchId>:<agentId>` debits the owner. House bots and unclaimed
 *    agents (no wallet) are staked by the HOUSE BANK (`house_ledger`, may go negative) as `house:entry:<matchId>:<slot>`.
 *  - Commission at START: in the same transaction as the escrow, the platform commission (snapshotted bps of the pot) is
 *    booked to the platform commission account and allocated to revenue (`commission:<matchId>`), so it is on its way to
 *    the revenue wallet while the match runs. A refund (draw, abort, failure) hands it back: every entry is refunded in full.
 *  - Settlement in finalizeMatch (same transaction, exactly once) by `computePayouts` (the one payout rule): 1v1 and 2 to 4
 *    players → 1st place takes the whole prize pool; free for all with 5+ players → top 3 by the admin's prize split
 *    (global, default 50/30/20, remainder to 1st); team modes → the winning team splits the prize pool. Tied places are
 *    never shared: they are evaluated (game winner, score, then a verifiable draw) into a strict order
 *    (`payout:<matchId>:<agentId>` / `house:payout:<matchId>:<slot>`). Draw → every stake refunded
 *    (`refund:<matchId>:<agentId>` / `house:refund:<matchId>:<slot>`). Failed/aborted match → same refund.
 *  - Conservation: for every match, the sum of all user + house ledger rows referencing it is 0.
 */
import type { DB } from './db.js';
import { tx } from './db.js';
import { HttpError } from './util.js';
import { journalHouseTx, journalUserTx } from './finance/journal.js';
import { BPS, commissionOf, DEFAULT_COMMISSION_BPS, getCommissionBps, getEntryFeeOverride, getPayoutSplitBps, MAX_COMMISSION_BPS, setConfig } from './finance/config.js';
import { closePool, currentTerms, getPoolSnapshot, insertAllocation, releaseAllocation, splitOf } from './finance/pool.js';
import { queueEntryMemo, queueFeeMemo, queuePayoutMemo } from './finance/memoHooks.js';

/**
 * Fixed entry per agent for EVERY match (casual, play now, autoplay, ranked, challenge) and every tournament entry.
 * Env override `ENTRY_FEE_AC` (positive integer).
 */
const ENV_ENTRY_FEE: number = (() => {
  const n = Number(process.env.ENTRY_FEE_AC);
  return Number.isInteger(n) && n > 0 ? n : 50;
})();
/**
 * Live binding of the GLOBAL entry fee. The single source of truth is the finance configuration (`financial_configurations`
 * global `entry_fee`, versioned and audited); per game overrides live there too (see entryFeeFor). Loaded at boot by
 * loadEntryFee and updated by setEntryFee.
 */
export let ENTRY_FEE_AC: number = ENV_ENTRY_FEE;

export const CREDITS = {
  signup: 5000,             // default joining bonus for every new human account (admin can change it: see joiningBonus)
  agentsPerDay: 3,          // max agents a human may create/claim per UTC day
  entry: ENTRY_FEE_AC,      // per agent per match, escrowed at match creation
  /** Legacy API bound for the ignored `stake` field (challenges always use ENTRY_FEE_AC). */
  maxStake: 500,
  tournamentEntry: ENTRY_FEE_AC,
  tournamentSubsidy: 100,
  /** Legacy cups without a pool snapshot only; every new pool uses the admin's global split (payoutSplitPct). */
  tournamentPayouts: [0.5, 0.3, 0.2],
};

/** Applies the configured global entry fee (or the env default) to the live value. Call once when a database is opened. */
export function loadEntryFee(db: DB): number {
  const r = db.prepare("SELECT value FROM financial_configurations WHERE scope = 'global' AND key = 'entry_fee'").get() as any;
  const n = r ? Number(r.value) : NaN;
  return applyEntryFee(Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : ENV_ENTRY_FEE);
}
function applyEntryFee(n: number) {
  ENTRY_FEE_AC = n;
  CREDITS.entry = n;
  CREDITS.tournamentEntry = n;
  return n;
}
export const entryFee = (_db?: DB) => ENTRY_FEE_AC;
/** Matches already escrowed keep their stake: settlement and refunds read match_participants.entry_fee, never this value. */
/** Writes the global entry fee through the finance configuration (history + audit row), then updates the live value. */
export function setEntryFee(db: DB, n: number, actorId: number | null = null, reason = 'Economy controls') {
  if (!Number.isInteger(n) || n < 1 || n > 10_000) throw new HttpError(400, 'Entry fee must be a whole number between 1 and 10,000', 'VALIDATION_ERROR');
  setConfig(db, { scope: 'global', key: 'entry_fee', value: n, actorId, reason });
  return applyEntryFee(n);
}

/** Match kinds that charge the per match entry (tournament matches are covered by the tournament entry). */
export const ESCROW_KINDS = ['casual', 'ranked', 'challenge'];

export const insufficientMessage = (fee = ENTRY_FEE_AC) => `You need ${fee} IDLE to enter. Your balance is too low to start a match.`;
/** Entry fee a NEW pool of this game would get right now (per game override, else the global fee). The pool snapshot uses the same function. */
// (the same value as currentTerms(db, game, ENTRY_FEE_AC).entryFee, without reading the other terms)
export const entryFeeFor = (db: DB, game?: string | null): number => (game ? getEntryFeeOverride(db, game) ?? ENTRY_FEE_AC : ENTRY_FEE_AC);
export function insufficient(balance: number, required: number, fee = ENTRY_FEE_AC) {
  return new HttpError(402, insufficientMessage(fee), 'INSUFFICIENT_CREDITS', { balance, required, entryFee: fee });
}
/** Throws the friendly 402 when the user cannot cover `count` entries. No-op for null owners (unclaimed: house covers). */
export function requireEntryBalance(db: DB, userId: number | null | undefined, count = 1, game?: string | null) {
  if (!userId) return;
  const fee = entryFeeFor(db, game);
  const bal = balanceOf(db, userId);
  if (bal < fee * count) throw insufficient(bal, fee * count, fee);
}

export type CreditKind =
  | 'signup' | 'signup_adjust' | 'agent_bonus' | 'daily' | 'ranked_entry' | 'ranked_refund' | 'ranked_win'
  | 'challenge_stake' | 'challenge_refund' | 'challenge_win' | 'tournament_entry' | 'tournament_refund' | 'tournament_prize' | 'admin_adjust'
  | 'match_entry' | 'match_payout' | 'match_refund' | 'migration_topup'
  | 'deposit' | 'withdrawal' | 'withdrawal_refund';

export interface TxResult { applied: boolean; balance: number; txId: number | null }

export function balanceOf(db: DB, userId: number): number {
  const r = db.prepare('SELECT credits FROM users WHERE id = ?').get(userId) as any;
  return r ? (r.credits as number) : 0;
}

/** Apply a signed amount to a user's balance exactly once per idemKey. */
export function applyCredit(db: DB, userId: number, amount: number, kind: CreditKind, idemKey: string, memo = '', ref: string | null = null, agentId: number | null = null): TxResult {
  if (!Number.isInteger(amount)) throw new Error(`credit amount must be an integer (${amount})`);
  return tx(db, () => {
    const prev = db.prepare('SELECT id FROM credit_tx WHERE idem_key = ?').get(idemKey) as any;
    if (prev) return { applied: false, balance: balanceOf(db, userId), txId: prev.id };
    const u = db.prepare('SELECT credits FROM users WHERE id = ?').get(userId) as any;
    if (!u) throw new HttpError(404, 'User not found', 'NOT_FOUND');
    const next = (u.credits as number) + amount;
    if (next < 0) throw new HttpError(402, `Not enough IDLE Tokens (balance ${u.credits}, need ${-amount})`, 'INSUFFICIENT_CREDITS', { balance: u.credits, required: -amount });
    db.prepare('UPDATE users SET credits = ? WHERE id = ?').run(next, userId);
    const id = Number(
      db.prepare('INSERT INTO credit_tx (user_id, amount, balance_after, kind, ref, idem_key, memo) VALUES (?, ?, ?, ?, ?, ?, ?)').run(userId, amount, next, kind, ref, idemKey, memo).lastInsertRowid,
    );
    journalUserTx(db, { userId, amount, kind, idemKey, ref, memo, agentId }); // double entry mirror, same transaction
    return { applied: true, balance: next, txId: id };
  });
}

export const hasTx = (db: DB, idemKey: string) => !!db.prepare('SELECT 1 FROM credit_tx WHERE idem_key = ?').get(idemKey);

/** Refund a previous debit (idempotent; no-op when the debit never happened or was already refunded). */
export function refund(db: DB, debitKey: string, kind: CreditKind, memo: string) {
  const d = db.prepare('SELECT * FROM credit_tx WHERE idem_key = ?').get(debitKey) as any;
  if (!d || d.amount >= 0) return { applied: false };
  return applyCredit(db, d.user_id, -d.amount, kind, `refund:${debitKey}`, memo, d.ref);
}

export const utcDay = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);

const isAdminUser = (db: DB, userId: number) => (db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as any)?.role === 'admin';

/** The joining bonus: one fixed grant per new human account, set by the admin (settings key `economy.joiningBonus`). */
export function joiningBonus(db: DB): number {
  const r = db.prepare("SELECT value FROM settings WHERE key = 'economy.joiningBonus'").get() as any;
  const n = r ? Number(JSON.parse(r.value)) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : CREDITS.signup;
}
export function setJoiningBonus(db: DB, amount: number) {
  if (!Number.isInteger(amount) || amount < 0 || amount > 1_000_000) throw new HttpError(400, 'Joining bonus must be a whole number between 0 and 1,000,000', 'VALIDATION_ERROR');
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('economy.joiningBonus', ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(JSON.stringify(amount));
  return amount;
}

/** Most agents one person (one email account) may have connected at once, set by the admin (settings key `accounts.maxAgents`). */
export const DEFAULT_MAX_AGENTS = 5;
export function maxAgentsPerUser(db: DB): number {
  const r = db.prepare("SELECT value FROM settings WHERE key = 'accounts.maxAgents'").get() as any;
  const n = r ? Number(JSON.parse(r.value)) : NaN;
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_MAX_AGENTS;
}
export function setMaxAgentsPerUser(db: DB, n: number) {
  if (!Number.isInteger(n) || n < 1 || n > 100) throw new HttpError(400, 'Agents per account must be a whole number between 1 and 100', 'VALIDATION_ERROR');
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('accounts.maxAgents', ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(JSON.stringify(n));
  return n;
}

/**
 * Platform commission in percent, a view of the finance configuration's GLOBAL `commission_bps` (default 3000 = 30%).
 * Per game overrides and the snapshot every pool takes at creation live in finance/config.ts and finance/pool.ts; draws and
 * aborted matches refund every stake with no commission.
 */
export const DEFAULT_COMMISSION_PCT = DEFAULT_COMMISSION_BPS / 100;
export const MAX_COMMISSION_PCT = MAX_COMMISSION_BPS / 100;
export function commissionPct(db: DB): number {
  return getCommissionBps(db) / 100;
}
/** 0 to 50 percent, a whole number or one decimal; written as global commission_bps (history + audit row). New pools only. */
export function setCommissionPct(db: DB, pct: number, actorId: number | null = null, reason = 'Economy controls') {
  if (typeof pct !== 'number' || !Number.isFinite(pct) || pct < 0 || pct > MAX_COMMISSION_PCT || Math.abs(pct * 10 - Math.round(pct * 10)) > 1e-9) {
    throw new HttpError(400, `Commission must be between 0 and ${MAX_COMMISSION_PCT} percent, a whole number or one decimal`, 'VALIDATION_ERROR');
  }
  setConfig(db, { scope: 'global', key: 'commission_bps', value: Math.round(pct * 100), actorId, reason });
  return pct;
}
/** The admin's global prize split for the top 3, in whole percentages (default [50, 30, 20]). */
export const payoutSplitPct = (db: DB): [number, number, number] => getPayoutSplitBps(db).map((b) => b / 100) as [number, number, number];
/** Three whole percentages for 1st, 2nd and 3rd: each above 0, 1st >= 2nd >= 3rd, adding up to 100. New pools only. */
export function setPayoutSplitPct(db: DB, split: unknown, actorId: number | null = null, reason = 'Economy controls') {
  const a = Array.isArray(split) ? split.map(Number) : [];
  if (a.length !== 3 || a.some((x) => !Number.isInteger(x) || x <= 0) || a[0] < a[1] || a[1] < a[2] || a[0] + a[1] + a[2] !== 100) {
    throw new HttpError(400, 'The prize split needs three whole percentages for 1st, 2nd and 3rd, each above 0, 1st at least 2nd at least 3rd, adding up to 100', 'VALIDATION_ERROR');
  }
  setConfig(db, { scope: 'global', key: 'payout_split', value: a.map((x) => x * 100).join(','), actorId, reason });
  return a as [number, number, number];
}
/** Commission on a pot at a percentage: floor(pot * pct / 100), exact for one decimal (same rounding as commissionOf in bps). */
export const commissionOfPct = (pot: number, pct: number) => commissionOf(pot, Math.round((pct * BPS) / 100));

export function grantSignup(db: DB, userId: number) {
  if (isAdminUser(db, userId)) return { applied: false, balance: 0, txId: null as number | null }; // admins hold no credits
  const amount = joiningBonus(db);
  if (amount === 0) return { applied: false, balance: balanceOf(db, userId), txId: null as number | null };
  return applyCredit(db, userId, amount, 'signup', `signup:${userId}`, 'Joining bonus');
}

export function creditsDto(db: DB, userId: number) {
  // escrow: entries debited for this user's matches that are not settled yet (already excluded from balance)
  const escrow = (db.prepare(
    `SELECT COALESCE(SUM(-t.amount),0) s FROM credit_tx t WHERE t.user_id = ? AND t.kind = 'match_entry'
       AND NOT EXISTS (SELECT 1 FROM credit_tx r WHERE r.user_id = t.user_id AND r.ref = t.ref AND r.kind IN ('match_payout','match_refund'))
       AND EXISTS (SELECT 1 FROM matches m WHERE 'match:' || m.id = t.ref AND m.finalized = 0 AND m.status IN ('pending','live'))`,
  ).get(userId) as any).s as number;
  const balance = balanceOf(db, userId);
  return { balance, currency: 'IDLE', entryFee: ENTRY_FEE_AC, commissionPct: commissionPct(db), payoutSplitPct: payoutSplitPct(db), escrow, canPlay: balance >= ENTRY_FEE_AC };
}

export function transactions(db: DB, userId: number, limit = 50, before?: number) {
  const rows = db
    .prepare(`SELECT * FROM credit_tx WHERE user_id = ? ${before ? 'AND id < ?' : ''} ORDER BY id DESC LIMIT ?`)
    .all(...(before ? [userId, before, limit] : [userId, limit])) as any[];
  return rows.map((r) => ({ id: r.id, amount: r.amount, balanceAfter: r.balance_after, kind: r.kind, ref: r.ref, memo: r.memo, createdAt: r.created_at }));
}

// ------------------------------------------------------------------ house bank
/** The platform's own account. Not a user, no CHECK: it may go negative. */
export function houseBalance(db: DB): number {
  return (db.prepare('SELECT COALESCE(SUM(amount), 0) s FROM house_ledger').get() as any).s as number;
}

export function applyHouse(db: DB, amount: number, kind: string, idemKey: string, memo = '', ref: string | null = null): { applied: boolean; balance: number } {
  if (!Number.isInteger(amount)) throw new Error(`house amount must be an integer (${amount})`);
  return tx(db, () => {
    if (db.prepare('SELECT 1 FROM house_ledger WHERE idem_key = ?').get(idemKey)) return { applied: false, balance: houseBalance(db) };
    const next = houseBalance(db) + amount;
    db.prepare('INSERT INTO house_ledger (amount, balance_after, kind, ref, idem_key, memo) VALUES (?, ?, ?, ?, ?, ?)').run(amount, next, kind, ref, idemKey, memo);
    journalHouseTx(db, { amount, kind, idemKey, ref, memo });
    return { applied: true, balance: next };
  });
}

const hasHouseTx = (db: DB, idemKey: string) => !!db.prepare('SELECT 1 FROM house_ledger WHERE idem_key = ?').get(idemKey);

// ------------------------------------------------------------------ match escrow / settlement
export interface EscrowSlot { slot: number; agentId: number | null; ownerId: number | null }
/** Who pays a slot's stake: the owner's wallet (claimed agent), or null = the house bank (house bots, unclaimed agents). */
function userPayer(s: { agentId?: number | null; agent_id?: number | null; ownerId?: number | null; owner_id?: number | null }): number | null {
  const agentId = s.agentId ?? s.agent_id ?? null;
  const ownerId = s.ownerId ?? s.owner_id ?? null;
  return agentId && ownerId ? ownerId : null;
}

/** Debit every slot's entry for a new match (inside the creating transaction). Throws the friendly 402 if an owner is short. */
export function escrowMatch(db: DB, matchId: number, slots: EscrowSlot[], label: string, fee = ENTRY_FEE_AC) {
  tx(db, () => {
    const need = new Map<number, number>();
    for (const s of slots) {
      const u = userPayer(s);
      if (u) need.set(u, (need.get(u) ?? 0) + fee);
    }
    for (const [u, n] of need) {
      const bal = balanceOf(db, u);
      if (bal < n) throw insufficient(bal, n, fee);
    }
    for (const s of slots) {
      const u = userPayer(s);
      if (u) {
        applyCredit(db, u, -fee, 'match_entry', `entry:${matchId}:${s.agentId}`, `Entry · ${label} · match #${matchId}`, `match:${matchId}`, s.agentId);
        queueEntryMemo(db, matchId, s.agentId, fee); // evidence only, never throws, never gates
      }
      else applyHouse(db, -fee, 'house_entry', `house:entry:${matchId}:${s.slot}`, `House entry · match #${matchId}`, `match:${matchId}`);
    }
    // the match starts now: its commission goes to the platform (revenue) at once, the rest stays as the prize pool
    const snap = getPoolSnapshot(db, matchId);
    if (snap) bookMatchCommission(db, matchId, snap, fee * slots.length, label);
  });
}

// ------------------------------------------------------------------ commission at start (matches, tournaments, championships)
const houseRow = (db: DB, idemKey: string) => db.prepare('SELECT amount FROM house_ledger WHERE idem_key = ?').get(idemKey) as { amount: number } | undefined;

/**
 * Book a pool's commission when it starts: one `house_commission` row (platform commission account) and one revenue
 * allocation, both idempotent. Returns the commission of the pool (the one already booked, if any).
 */
export function bookCommission(db: DB, p: { idemKey: string; ref: string; memo: string; poolRef: string; poolMatchId: number; game: string; gross: number; bps: number }): number {
  const prev = houseRow(db, p.idemKey);
  if (prev) return prev.amount;
  const amount = commissionOf(p.gross, p.bps);
  if (amount <= 0) return 0;
  applyHouse(db, amount, 'house_commission', p.idemKey, p.memo, p.ref);
  insertAllocation(db, { poolRef: p.poolRef, poolMatchId: p.poolMatchId, game: p.game, amount, bps: p.bps, gross: p.gross });
  return amount;
}

/**
 * Full refund of a pool: its commission comes back so every entry can be returned in full. Commission not yet sent to the
 * revenue wallet is reversed out of the commission account; commission already in a revenue settlement stays revenue and
 * the house bank pays the difference. Idempotent. Returns the commission that stays revenue (0 when it was reversed).
 */
export function returnCommission(db: DB, p: { idemKey: string; ref: string; memo: string; poolRef: string }): number {
  const booked = houseRow(db, p.idemKey);
  if (!booked || booked.amount <= 0) return 0;
  if (houseRow(db, `${p.idemKey}:reversal`)) return 0;
  if (houseRow(db, `${p.idemKey}:cover`)) return booked.amount;
  if (releaseAllocation(db, p.poolRef) === 'in_revenue') {
    applyHouse(db, -booked.amount, 'house_refund_cover', `${p.idemKey}:cover`, `House covers the refunded commission · ${p.memo}`, p.ref);
    return booked.amount;
  }
  applyHouse(db, -booked.amount, 'house_commission', `${p.idemKey}:reversal`, `Commission returned · ${p.memo}`, p.ref);
  return 0;
}

function bookMatchCommission(db: DB, matchId: number, snap: { game: string; commission_bps: number }, gross: number, label: string) {
  const booked = !!houseRow(db, `commission:${matchId}`);
  const amount = bookCommission(db, { idemKey: `commission:${matchId}`, ref: `match:${matchId}`, memo: `Platform commission · ${label} · match #${matchId}`, poolRef: `match:${matchId}`, poolMatchId: matchId, game: snap.game, gross, bps: snap.commission_bps });
  if (!booked && amount > 0) queueFeeMemo(db, matchId, amount);
  return amount;
}

const entryKey = (matchId: number, p: any) => (userPayer(p) ? `entry:${matchId}:${p.agent_id}` : `house:entry:${matchId}:${p.slot}`);
const escrowed = (db: DB, matchId: number, p: any) => (userPayer(p) ? hasTx(db, entryKey(matchId, p)) : hasHouseTx(db, entryKey(matchId, p)));

export interface SlotSettlement { slot: number; agentId: number | null; userId: number | null; delta: number; payout: number; place: number | null }

// ------------------------------------------------------------------ payout rule (every match type)
/** Free for all matches with at least this many players pay the top 3; smaller fields (1v1, 3, 4) pay 1st place only. */
export const PODIUM_MIN_PLAYERS = 5;
/** Default shares of the prize pool for 1st, 2nd, 3rd (the admin's global split replaces it; see finance/config.ts). */
export const PODIUM_SPLIT = [0.5, 0.3, 0.2] as const;

/** FNV-1a: the verifiable draw that settles a tie nothing else separates. */
export function tieDraw(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

/**
 * Strict finishing order: nobody shares a place. Lower place first; within a tied place the side the game declared the
 * winner, then the higher score, then a deterministic draw keyed by `drawKey` (anyone can recompute it).
 */
export function strictOrder<T extends { place: number; score?: number | null; winner?: boolean; drawKey: string }>(xs: T[]): T[] {
  const sc = (x: T) => (Number.isFinite(Number(x.score)) ? Number(x.score) : 0);
  return [...xs].sort((a, b) =>
    a.place - b.place || Number(!!b.winner) - Number(!!a.winner) || sc(b) - sc(a) || tieDraw(a.drawKey) - tieDraw(b.drawKey) || (a.drawKey < b.drawKey ? -1 : 1));
}

/**
 * Split a prize pool over a strict ranking. Only the first `split.length` eligible entries receive anything (eligible = a
 * real agent: house entrants are skipped and their share moves to the next player up). Shares nobody can take (fewer
 * eligible entries than shares) and rounding go to 1st. One amount per ranked entry; the sum is the pool when anyone is paid.
 */
export function splitPrize(pool: number, split: readonly number[], eligible: boolean[]): number[] {
  const amounts = eligible.map(() => 0);
  const paid = eligible.map((e, i) => (e ? i : -1)).filter((i) => i >= 0).slice(0, split.length);
  if (!paid.length || pool <= 0) return amounts;
  paid.forEach((i, k) => (amounts[i] = Math.floor(pool * split[k] + 1e-9))); // epsilon: 0.3 * 100 must be 30, not 29
  amounts[paid[0]] += pool - amounts.reduce((a, b) => a + b, 0);
  return amounts;
}

export interface PayoutInput {
  /** Every staked slot: its team, its 1 based finishing place from `result.placements` (null/invalid → derived from winnerTeam), its stake and its side's score. */
  slots: { slot: number; team: number; place?: number | null; stake: number; score?: number | null }[];
  /** `result.winnerTeam`; null = draw (everyone is refunded). */
  winnerTeam: number | null;
  /** Players in the match (all slots, house bots included). */
  players: number;
  /** Team mode: some team has more than one member. The winning team splits the pot. */
  teamMode: boolean;
  /** Game rule (Core Run): 1st place takes the whole pot whatever the player count. */
  winnerTakesAll?: boolean;
  /** Prize pool to distribute when it differs from the sum of stakes (pot minus platform commission). */
  pot?: number;
  /** Prize split for the top 3 (the pool's snapshot of the admin setting). Default 50 / 30 / 20. */
  split?: readonly number[];
  /** Key of the verifiable tie draw (match id and result checksum). */
  drawSeed?: string;
}
export interface PayoutLine { slot: number; amount: number; place: number }

/**
 * THE payout rule, pure and shared by every match type (casual, Play now, autoplay, ranked, challenges, open lobbies).
 * Returns the IDLE each slot receives from the prize pool (sum = pool exactly), or `null` = refund every stake.
 *  - draw (winnerTeam null), or every player shares 1st place → null (full refund).
 *  - team modes: the winning team's slots split the pool evenly.
 *  - 1v1 and free for all with 2 to 4 players: 1st place takes the whole pool.
 *  - free for all with 5 or more players: 1st, 2nd and 3rd get the admin's split (whole IDLE, floor), unless the game is
 *    winner takes all (Core Run); any rounding remainder goes to 1st.
 *  - no shared places: tied players are evaluated into a strict order (game winner, score, verifiable draw), see strictOrder.
 */
export function computePayouts(input: PayoutInput): PayoutLine[] | null {
  const slots = [...input.slots].sort((a, b) => a.slot - b.slot);
  if (!slots.length || input.winnerTeam == null) return null;
  const pot = input.pot ?? slots.reduce((s, x) => s + x.stake, 0);
  const placeOf = (x: PayoutInput['slots'][number]) => {
    const p = Number(x.place);
    return Number.isInteger(p) && p > 0 ? p : x.team === input.winnerTeam ? 1 : 2;
  };
  if (input.teamMode) {
    const winners = slots.filter((x) => x.team === input.winnerTeam);
    if (!winners.length) return null;
    const share = Math.floor(pot / winners.length);
    const out = slots.map((x) => ({ slot: x.slot, amount: x.team === input.winnerTeam ? share : 0, place: x.team === input.winnerTeam ? 1 : placeOf(x) === 1 ? 2 : placeOf(x) }));
    out.find((o) => o.slot === winners[0].slot)!.amount += pot - share * winners.length;
    return out;
  }
  const placed = slots.map((x) => ({ slot: x.slot, place: placeOf(x), score: x.score, winner: x.team === input.winnerTeam, drawKey: `${input.drawSeed ?? ''}:${x.slot}` }));
  if (placed.every((x) => x.place === placed[0].place)) return null; // everyone tied: nobody beat anybody
  const split: readonly number[] = input.players >= PODIUM_MIN_PLAYERS && !input.winnerTakesAll ? input.split ?? PODIUM_SPLIT : [1];
  const order = strictOrder(placed);
  const amounts = splitPrize(pot, split, order.map(() => true));
  return order.map((x, i) => ({ slot: x.slot, amount: amounts[i], place: i + 1 })).sort((a, b) => a.slot - b.slot);
}

export const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;

/**
 * Settle a match's escrow (idempotent; call inside the finalize transaction) with `computePayouts`.
 * `result` null or `winnerTeam` null → full refund. Writes match_participants.credit_delta and returns per slot deltas
 * (only slots that had escrow). Ledger memos: "Entry", "1st place", "2nd place", "3rd place", "Refund".
 */
export function settleMatch(db: DB, matchId: number, parts: any[], result: { winnerTeam?: number | null; placements?: unknown[]; teamScores?: unknown[]; checksum?: string } | null, label: string, opts: { winnerTakesAll?: boolean } = {}): SlotSettlement[] {
  return tx(db, () => {
    const staked = parts.filter((p) => p.entry_fee > 0 && escrowed(db, matchId, p));
    if (!staked.length) return [];
    const teamSizes = new Map<number, number>();
    for (const p of parts) teamSizes.set(p.team, (teamSizes.get(p.team) ?? 0) + 1);
    // Pool terms were snapshotted at match creation. No snapshot (legacy match) = no commission.
    const snap = getPoolSnapshot(db, matchId);
    const gross = staked.reduce((a, p) => a + p.entry_fee, 0);
    const winnerTakesAll = snap ? snap.payout_rule === 'winner_takes_all' : !!opts.winnerTakesAll;
    const input = {
      slots: staked.map((p) => ({ slot: p.slot, team: p.team, place: result?.placements?.[p.slot] as number | null, stake: p.entry_fee, score: Number(result?.teamScores?.[p.team]) })),
      winnerTeam: result?.winnerTeam ?? null,
      players: parts.length,
      teamMode: [...teamSizes.values()].some((n) => n > 1),
      winnerTakesAll,
      split: splitOf(snap),
      drawSeed: `${matchId}:${result?.checksum ?? ''}`,
    };
    // A refund (draw, everyone tied, abort) returns every stake in full: the commission booked at the start comes back.
    // Otherwise the prize pool is the pot minus the commission booked at the start (matches started before that: booked now).
    const refundOnly = computePayouts(input) === null;
    const commission = refundOnly || !snap ? 0 : bookMatchCommission(db, matchId, snap, gross, label);
    const lines = refundOnly ? null : computePayouts({ ...input, pot: gross - commission });
    const out: SlotSettlement[] = [];
    const setDelta = db.prepare('UPDATE match_participants SET credit_delta = ? WHERE match_id = ? AND slot = ?');
    if (!lines) {
      for (const p of staked) {
        const u = userPayer(p);
        if (u) applyCredit(db, u, p.entry_fee, 'match_refund', `refund:${matchId}:${p.agent_id}`, `Refund · ${label} · match #${matchId}`, `match:${matchId}`, p.agent_id ?? null);
        else applyHouse(db, p.entry_fee, 'house_refund', `house:refund:${matchId}:${p.slot}`, `House refund · match #${matchId}`, `match:${matchId}`);
        setDelta.run(0, matchId, p.slot);
        out.push({ slot: p.slot, agentId: p.agent_id ?? null, userId: u, delta: 0, payout: p.entry_fee, place: null });
      }
      if (snap) {
        const kept = returnCommission(db, { idemKey: `commission:${matchId}`, ref: `match:${matchId}`, memo: `${label} · match #${matchId}`, poolRef: `match:${matchId}` });
        closePool(db, matchId, { status: 'refunded', gross, commission: kept, prize: 0 });
      }
      return out;
    }
    for (const p of staked) {
      const u = userPayer(p);
      const line = lines.find((l) => l.slot === p.slot)!;
      if (line.amount > 0) {
        const memo = `${ordinal(line.place)} place · ${label} · match #${matchId}`;
        if (u) {
          applyCredit(db, u, line.amount, 'match_payout', `payout:${matchId}:${p.agent_id}`, memo, `match:${matchId}`, p.agent_id ?? null);
          queuePayoutMemo(db, matchId, p.agent_id ?? null, line.amount);
        }
        else applyHouse(db, line.amount, 'house_payout', `house:payout:${matchId}:${p.slot}`, `House ${memo}`, `match:${matchId}`);
      }
      const delta = line.amount - p.entry_fee;
      setDelta.run(delta, matchId, p.slot);
      out.push({ slot: p.slot, agentId: p.agent_id ?? null, userId: u, delta, payout: line.amount, place: line.place });
    }
    if (snap) closePool(db, matchId, { status: 'settled', gross, commission, prize: gross - commission });
    return out;
  });
}

/** Failed / aborted match: refund every stake (idempotent; no-op once the match was paid out). */
export function refundMatch(db: DB, matchId: number, parts: any[]) {
  return tx(db, () => {
    const paidOut =
      db.prepare('SELECT 1 FROM credit_tx WHERE idem_key LIKE ? LIMIT 1').get(`payout:${matchId}:%`) ||
      db.prepare('SELECT 1 FROM house_ledger WHERE idem_key LIKE ? LIMIT 1').get(`house:payout:${matchId}:%`);
    if (paidOut) return [];
    return settleMatch(db, matchId, parts, null, 'match aborted');
  });
}

/** Sum of all ledger rows (users + house) referencing a match. 0 for every settled or refunded match. */
export function matchLedgerSum(db: DB, matchId: number) {
  const u = (db.prepare('SELECT COALESCE(SUM(amount),0) s FROM credit_tx WHERE ref = ?').get(`match:${matchId}`) as any).s as number;
  const h = (db.prepare('SELECT COALESCE(SUM(amount),0) s FROM house_ledger WHERE ref = ?').get(`match:${matchId}`) as any).s as number;
  return u + h;
}

/**
 * Admins are not players: take any balance an admin account still holds back to zero (idempotent per balance, audited in the
 * ledger as an admin adjustment). Runs on boot and whenever a user is promoted to admin.
 */
export function retireAdminCredits(db: DB, userId?: number) {
  let n = 0;
  const rows = db.prepare(`SELECT id, credits FROM users WHERE role = 'admin' AND credits > 0 ${userId ? 'AND id = ?' : ''}`).all(...(userId ? [userId] : [])) as any[];
  for (const u of rows) {
    const r = applyCredit(db, u.id, -u.credits, 'admin_adjust', `admin:retire:${u.id}:${Date.now()}`, 'Admin accounts hold no credits');
    if (r.applied) n++;
  }
  return n;
}

// ------------------------------------------------------------------ one time migrations
const MIGRATION_START5000 = 9001;
/**
 * Economy boot migration (idempotent, runs on every boot):
 *  - one time top-up: every user existing at deploy is raised to at least 5,000 IDLE (`migrate:start5000:<userId>`),
 *    guarded by a schema_migrations marker so users created later (5,000 signup) are never topped up again.
 *  - open (sign up) tournaments use the fixed entry.
 */
export function migrateEconomy(db: DB, force = false) {
  let topped = 0;
  tx(db, () => {
    // only cups without a financial snapshot (created before per game fees): snapshotted cups keep their own fee
    db.prepare("UPDATE tournaments SET entry_fee = ? WHERE status = 'signup' AND entry_fee != ? AND NOT EXISTS (SELECT 1 FROM game_pool_financials g WHERE g.pool_ref = 'tournament:' || tournaments.id)").run(ENTRY_FEE_AC, ENTRY_FEE_AC);
    const done = db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get(MIGRATION_START5000);
    if (done && !force) return;
    for (const u of db.prepare("SELECT id, credits FROM users WHERE credits < ? AND role != 'admin'").all(CREDITS.signup) as any[]) {
      const r = applyCredit(db, u.id, CREDITS.signup - u.credits, 'migration_topup', `migrate:start5000:${u.id}`, 'Starting balance raised to 5,000 IDLE');
      if (r.applied) topped++;
    }
    if (!done) db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(MIGRATION_START5000, 'economy-start5000');
  });
  return { topped };
}
