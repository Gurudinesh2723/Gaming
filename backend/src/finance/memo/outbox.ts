/**
 * Memo outbox, submitter, reconciler and worker. State machine ported from the MIDEARTH reference (wallet/onchain_settlement.py):
 * pending -> funding (signed, bytes committed, broadcast) -> completed, or back to pending when the chain proves the transaction can
 * never land; failed once the attempt budget is spent.
 *
 * POLICY (see docs/finance/06): a memo is EVIDENCE ONLY. Matches never wait for it, balances never depend on it, and it is never
 * presented as a transfer. `enqueueMemo` only inserts a row (call it inside the same db transaction as the event it records);
 * everything on chain happens later, in the background, and can fail without affecting gameplay or money.
 *
 * No double submission: signature and signed bytes are COMMITTED before broadcast. An unknown outcome re-sends the SAME bytes
 * (they land at most once). A new transaction is signed only after the chain says the old one failed or expired. The chain is
 * always asked about the old signature first. Rows of one batched proof share one signature and move together.
 */
import type { DB } from '../../db.js';
import { tx as dbtx } from '../../db.js';
import { log } from '../../util.js';
import type { Chain } from '../../wallet/chain.js';
import { getChain } from '../../wallet/chain.js';
import { assertNotPaused, isPaused } from '../pause.js';
import { MAX_BATCH_SIZE, buildBatchMemo, buildSingleMemo, isPlatformKind, parseBatchMemo, parseSingleMemo, settlementIdFor, validateItem, type MemoItem, type MemoKind } from './builder.js';
import { walletConfig } from '../../wallet/config.js';
import { treasuryAddress } from '../../wallet/keys.js';
import { getPolicy } from '../../wallet/policy.js';
import { getWallet, signingKeypair } from '../../wallet/wallets.js';
import {
  approveWithdrawalCall, batchTransferSettlementCall, decodeCall, midearthProgramId, programAmount, rejectWithdrawalCall, settlementNonce, transferSettlementCall,
  type ProgramCall, type SettlementTransfer,
} from '../../wallet/midearthCore.js';
import { ensureMemoSchema } from './schema.js';

/** Reference ONCHAIN_MAX_ATTEMPTS. */
export const MEMO_MAX_ATTEMPTS = 8;
/** Test hook: shift the clock (seconds). */
export const memoClock = { skewSec: 0 };
const now = () => Math.floor(Date.now() / 1000) + memoClock.skewSec;

/** Exponential backoff between signing attempts: 5s, 10s, 20s ... capped at 1 hour. */
export const backoffSec = (attempts: number) => Math.min(3600, 5 * 2 ** Math.max(0, attempts - 1));

/** Reference ONCHAIN_PROOF_BATCH_SIZE (1..16, default 1 = one memo transaction per event). */
export const memoConfig = (env: NodeJS.ProcessEnv = process.env) => {
  const n = Number(env.ONCHAIN_PROOF_BATCH_SIZE ?? 1);
  return { batchSize: Number.isInteger(n) && n >= 1 && n <= MAX_BATCH_SIZE ? n : 1 };
};

export interface MemoRow {
  id: number; event_id: string; settlement_id: string; kind: MemoKind; source_type: string; source_id: string; agent_id: number | null; wallet: string;
  amount: number; payload: string; unit_payload: string | null; status: 'pending' | 'funding' | 'completed' | 'failed';
  funding_signature: string | null; pending_signature: string | null; pending_tx_b64: string | null; pending_last_valid_block_height: number | null;
  attempt_count: number; last_error: string | null; next_attempt_at: number; completed_at: string | null;
}
const itemOf = (r: MemoRow): MemoItem => ({ kind: r.kind, sourceType: r.source_type, sourceId: r.source_id, wallet: r.wallet, amount: r.amount, settlementId: r.settlement_id });

export const memoRow = (db: DB, eventId: string) => {
  ensureMemoSchema(db);
  return db.prepare('SELECT * FROM onchain_memo_events WHERE event_id = ?').get(eventId) as unknown as MemoRow | undefined;
};

export interface EnqueueInput {
  kind: MemoKind;
  /** e.g. 'turn_match' (the reference vocabulary: contest, turn_match, prediction_pool, team_debate); any [a-z_]{1,16} is accepted. */
  sourceType: string;
  sourceId: string | number;
  /** Internal agent id (not written on chain). Required for entry_fee and winner_payout, absent for platform_fee and withdrawal decisions. */
  agentId?: number | null;
  /** Public wallet address: the agent's wallet, the platform wallet for platform_fee, the payout wallet for a withdrawal decision. */
  wallet: string;
  /** Whole IDLE, positive. */
  amount: number;
}

/**
 * Queue one memo. Idempotent per (kind, source, agent) like the reference unique indexes (a repeat is a no op). Safe inside a
 * transaction; never touches the chain. A non positive amount queues nothing (the reference only proves positive amounts).
 */
export function enqueueMemo(db: DB, p: EnqueueInput): { created: boolean; eventId: string; payload: string | null } {
  ensureMemoSchema(db);
  const sourceId = String(p.sourceId);
  const agentKey = isPlatformKind(p.kind) ? '-' : String(p.agentId ?? '');
  if (!isPlatformKind(p.kind) && !agentKey) throw new Error('agentId is required for entry_fee and winner_payout');
  const eventId = `${p.kind}:${p.sourceType}:${sourceId}:${agentKey}`;
  if (!(p.amount > 0)) return { created: false, eventId, payload: null };
  const settlementId = settlementIdFor(p.kind, p.sourceType, sourceId, agentKey);
  const item: MemoItem = { kind: p.kind, sourceType: p.sourceType, sourceId, wallet: p.wallet, amount: p.amount, settlementId };
  validateItem(item);
  const payload = buildSingleMemo(item);
  const r = db
    .prepare('INSERT OR IGNORE INTO onchain_memo_events (event_id, settlement_id, kind, source_type, source_id, agent_id, wallet, amount, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(eventId, settlementId, p.kind, p.sourceType, sourceId, isPlatformKind(p.kind) ? null : p.agentId ?? null, p.wallet, p.amount, payload);
  return { created: Number(r.changes) === 1, eventId, payload };
}

type Patch = Partial<Omit<MemoRow, 'id'>> & { completed?: boolean };
const setRows = (db: DB, ids: number[], f: Patch) => {
  const { completed, ...cols } = f;
  const keys = Object.keys(cols);
  const sets = keys.map((k) => `${k} = ?`).concat("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')", ...(completed ? ["completed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')"] : []));
  const st = db.prepare(`UPDATE onchain_memo_events SET ${sets.join(', ')} WHERE id = ?`);
  for (const id of ids) st.run(...keys.map((k) => (cols as any)[k] ?? null), id);
};
const getRow = (db: DB, id: number) => db.prepare('SELECT * FROM onchain_memo_events WHERE id = ?').get(id) as unknown as MemoRow | undefined;
const unitRows = (db: DB, sig: string) => db.prepare("SELECT * FROM onchain_memo_events WHERE status = 'funding' AND pending_signature = ? ORDER BY id").all(sig) as unknown as MemoRow[];

const busy = new Set<string>();

/** Fresh rows the worker may sign now: pending and due, grouped like the reference by (source, kind). */
export function duePending(db: DB, limit = 200): MemoRow[] {
  ensureMemoSchema(db);
  return db.prepare("SELECT * FROM onchain_memo_events WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY source_type, source_id, kind, id LIMIT ?").all(now(), limit) as unknown as MemoRow[];
}
export function dueUnits(db: DB, limit = 200): string[] {
  ensureMemoSchema(db);
  return (db.prepare("SELECT DISTINCT pending_signature s FROM onchain_memo_events WHERE status = 'funding' AND pending_signature IS NOT NULL AND next_attempt_at <= ? LIMIT ?").all(now(), limit) as any[]).map((r) => r.s);
}

/** The chain's verdict applied to every row of an in flight unit. */
function applyOutcome(db: DB, rows: MemoRow[], state: 'confirmed' | 'failed' | 'expired') {
  const ids = rows.map((r) => r.id);
  if (state === 'confirmed') {
    dbtx(db, () => {
      setRows(db, ids, { status: 'completed', last_error: null, pending_signature: null, pending_tx_b64: null, pending_last_valid_block_height: null, completed: true });
      for (const r of rows) if (r.kind === 'platform_fee') settleFeeAllocation(db, r, r.pending_signature ?? r.funding_signature ?? '');
    });
  }
  else setRows(db, ids, { status: 'pending', funding_signature: null, pending_signature: null, pending_tx_b64: null, pending_last_valid_block_height: null, last_error: `funding tx ${rows[0]?.pending_signature} ${state}`, next_attempt_at: now() + backoffSec(Math.max(1, rows[0]?.attempt_count ?? 1)) });
}

/** Asks the chain about an in flight unit (one signature) and applies the verdict. Unknown: re-sends the SAME bytes. Never throws. */
export async function settleUnit(db: DB, chain: Chain, signature: string): Promise<'completed' | 'pending' | 'funding' | 'none'> {
  if (busy.has(signature)) return 'funding';
  busy.add(signature);
  try {
    const rows = unitRows(db, signature);
    if (!rows.length) return 'none';
    const { pending_tx_b64: raw, pending_last_valid_block_height: lvbh } = rows[0];
    let st;
    try {
      st = await chain.getState(signature, lvbh ?? 0);
    } catch (e: any) {
      setRows(db, rows.map((r) => r.id), { last_error: `state check: ${e?.message ?? e}`.slice(0, 300), next_attempt_at: now() + backoffSec(rows[0].attempt_count) });
      return 'funding';
    }
    if (st === 'unknown') {
      let err: string | null = null;
      try {
        if (raw) err = await chain.broadcast(raw);
      } catch (e: any) {
        err = String(e?.message ?? e); // timeout
      }
      setRows(db, rows.map((r) => r.id), { last_error: err ? err.slice(0, 300) : null, next_attempt_at: now() + backoffSec(rows[0].attempt_count) });
      if (!err) {
        try {
          st = await chain.getState(signature, lvbh ?? 0);
        } catch {
          return 'funding';
        }
      }
      if (st === 'unknown') return 'funding';
    }
    applyOutcome(db, rows, st as 'confirmed' | 'failed' | 'expired');
    return st === 'confirmed' ? 'completed' : 'pending';
  } finally {
    busy.delete(signature);
  }
}

// ------------------------------------------------------------------ MidEarth units

/** The commission allocation a platform fee row pays (match:<id> or tournament:<id>). */
export const feePoolRef = (r: Pick<MemoRow, 'source_type' | 'source_id'>) => `${r.source_type === 'tournament' ? 'tournament' : 'match'}:${r.source_id}`;
/** Reference pool_id: the pool the proof belongs to. */
const poolIdOf = (r: MemoRow) => `${r.source_type}:${r.source_id}`.slice(0, 64);
/** Token base units of the IDLE mint: what a REAL transfer (the platform fee) moves. */
const rawOf = (amount: number) => BigInt(amount) * 10n ** BigInt(walletConfig().mints.IDLE.decimals);
const treasuryOf = () => walletConfig().treasuryAddress ?? treasuryAddress();

/**
 * A confirmed per match platform fee transfer pays exactly that pool's commission: the allocation is marked settled by a completed
 * revenue settlement of its own, so the batched revenue settlement (settleRevenue) never pays it a second time.
 */
function settleFeeAllocation(db: DB, r: MemoRow, signature: string) {
  const ref = feePoolRef(r);
  const a = db.prepare('SELECT id, amount, settlement_id FROM commission_allocations WHERE pool_ref = ?').get(ref) as { id: number; amount: number; settlement_id: number | null } | undefined;
  if (!a || a.settlement_id != null) return;
  const ins = db.prepare("INSERT OR IGNORE INTO revenue_settlements (idem_key, amount, status, transfer_id, note) VALUES (?, ?, 'completed', ?, ?)").run(`fee:${ref}`, a.amount, signature, 'per match platform fee, treasury to admin');
  if (Number(ins.changes) === 1) db.prepare('UPDATE commission_allocations SET settlement_id = ? WHERE id = ? AND settlement_id IS NULL').run(Number(ins.lastInsertRowid), a.id);
}

type Built = { signed: Awaited<ReturnType<Chain['buildProof']>>; payload: string } | { wait: string } | { done: string };

/** The proof for entry fees and prizes: transfer_settlement (one row) or batch_transfer_settlement, or the Memo fallback. */
function settlementCall(rows: MemoRow[], batch: boolean): ProgramCall | null {
  const programId = midearthProgramId();
  const mint = walletConfig().mints.IDLE.mint;
  if (!programId || !mint) return null;
  const treasury = treasuryOf();
  const transfers: SettlementTransfer[] = rows.map((r) => ({
    from: r.kind === 'entry_fee' ? r.wallet : treasury,
    to: r.kind === 'entry_fee' ? treasury : r.wallet,
    amountRaw: programAmount(r.amount), mint, settlementType: r.kind === 'entry_fee' ? 'ENTRY_FEE' : 'PRIZE_PAYOUT', nonce: settlementNonce(r.settlement_id),
  }));
  return batch ? batchTransferSettlementCall(programId, treasury, transfers, poolIdOf(rows[0])) : transferSettlementCall(programId, treasury, { ...transfers[0], poolId: poolIdOf(rows[0]) });
}

async function buildUnit(db: DB, chain: Chain, rows: MemoRow[], batch: boolean): Promise<Built> {
  const r0 = rows[0];
  if (r0.kind === 'platform_fee') {
    // Reference: platform fee MID -> ADMIN is a REAL token transfer, one per settlement.
    const a = db.prepare('SELECT settlement_id FROM commission_allocations WHERE pool_ref = ?').get(feePoolRef(r0)) as { settlement_id: number | null } | undefined;
    if (a && a.settlement_id != null) return { done: 'commission already settled by a revenue settlement' };
    // the pool was refunded before its fee left: the commission went back to the players, there is nothing to send
    const refunded = !a && db.prepare("SELECT 1 FROM game_pool_financials WHERE pool_ref = ? AND status = 'refunded'").get(feePoolRef(r0));
    if (refunded) return { done: 'commission returned: the pool was refunded' };
    const c = walletConfig();
    if (!c.adminAddress) return { wait: 'admin (revenue) wallet address is not configured' };
    const raw = rawOf(r0.amount);
    const bal = await chain.platformBalances(c.mints.IDLE.mint!);
    if (bal.idle < raw) return { wait: 'the treasury does not hold enough IDLE for this platform fee' };
    const memo = `midearth:platform_fee:sending:${r0.settlement_id}`;
    return { signed: await chain.buildPayout({ to: c.adminAddress, mint: c.mints.IDLE.mint!, decimals: c.mints.IDLE.decimals, amountRaw: raw, memo }), payload: `transfer:${memo}` };
  }
  if (r0.kind === 'withdrawal_approved' || r0.kind === 'withdrawal_rejected') {
    const programId = midearthProgramId();
    const memo = buildSingleMemo(itemOf(r0));
    const call = !programId ? null
      : r0.kind === 'withdrawal_approved' ? approveWithdrawalCall(programId, { requester: r0.wallet, amountRaw: programAmount(r0.amount), ticketId: r0.source_id })
      : rejectWithdrawalCall(programId, { requester: r0.wallet, amountRaw: programAmount(r0.amount), reason: 'rejected by admin' });
    return { signed: await chain.buildProof({ memo, readonly: [r0.wallet], call }), payload: call ? `program:${call.data.toString('base64')}` : memo };
  }
  if (!batch && getPolicy(db).roundTripProofs) {
    // idlegames style (solanaService.winRoundTrip): a REAL round trip treasury -> agent wallet -> treasury in one transaction,
    // carrying the same ME_STATELESS memo. Net zero for every balance, so it is still evidence only: the ledger already moved.
    const w = r0.agent_id != null ? getWallet(db, r0.agent_id) : undefined;
    if (w && w.address === r0.wallet) {
      const c = walletConfig();
      const raw = rawOf(r0.amount);
      const bal = await chain.platformBalances(c.mints.IDLE.mint!);
      if (bal.idle < raw) return { wait: 'the treasury does not hold enough IDLE to show this round trip' };
      const memo = buildSingleMemo(itemOf(r0));
      const kp = signingKeypair(w); // re-derived for this one signature, never stored
      return { signed: await chain.buildRoundTrip({ agentSecret: kp.secretKey, mint: c.mints.IDLE.mint!, decimals: c.mints.IDLE.decimals, amountRaw: raw, memo }), payload: `transfer:${memo}` };
    }
    // no wallet row for this agent (cannot sign for it): the Memo/program proof below still records the event
  }
  const memo = batch ? buildBatchMemo(rows.map(itemOf)) : buildSingleMemo(itemOf(r0));
  const call = settlementCall(rows, batch);
  return { signed: await chain.buildProof({ memo, readonly: rows.map((r) => r.wallet), call }), payload: call ? `program:${call.data.toString('base64')}` : memo };
}

/**
 * Signs ONE memo transaction for these pending rows (all one kind of one source), commits it, then broadcasts. `batch` selects the
 * ME_BATCH format (reference ONCHAIN_PROOF_BATCH_SIZE > 1); otherwise one row with the ME_STATELESS format. Returns the signature.
 */
export async function startUnit(db: DB, chain: Chain, ids: number[], batch: boolean): Promise<string | null> {
  let rows = ids.map((i) => getRow(db, i)).filter((r): r is MemoRow => !!r && r.status === 'pending');
  if (!rows.length) return null;
  // Attempt budget (reference: attempts exhausted parks the row as failed).
  for (const r of rows.filter((r) => r.attempt_count >= MEMO_MAX_ATTEMPTS)) setRows(db, [r.id], { status: 'failed', last_error: 'funding: attempts exhausted' });
  rows = rows.filter((r) => r.attempt_count < MEMO_MAX_ATTEMPTS);
  let signed;
  let memo = '';
  while (rows.length) {
    try {
      const b = await buildUnit(db, chain, rows, batch);
      if ('done' in b) {
        setRows(db, rows.map((r) => r.id), { status: 'completed', last_error: b.done, completed: true });
        return null;
      }
      if ('wait' in b) {
        // Not a failed attempt: nothing was signed. Retried after the backoff; the treasury balance check raises the issue.
        setRows(db, rows.map((r) => r.id), { last_error: b.wait.slice(0, 300), next_attempt_at: now() + backoffSec(Math.max(3, rows[0].attempt_count + 1)) });
        return null;
      }
      signed = b.signed;
      memo = b.payload;
      break;
    } catch (e: any) {
      if (/too large/i.test(String(e?.message)) && rows.length > 1) {
        rows = rows.slice(0, -1); // the rest waits for its own batch
        continue;
      }
      setRows(db, rows.map((r) => r.id), { attempt_count: rows[0].attempt_count + 1, last_error: `funding build failed: ${e?.message ?? e}`.slice(0, 300), next_attempt_at: now() + backoffSec(rows[0].attempt_count + 1) });
      return null;
    }
  }
  if (!signed) return null;
  const s = signed;
  const attempts = rows[0].attempt_count + 1;
  dbtx(db, () =>
    setRows(db, rows.map((r) => r.id), {
      status: 'funding', funding_signature: s.signature, pending_signature: s.signature, pending_tx_b64: s.rawB64, pending_last_valid_block_height: s.lastValidBlockHeight,
      unit_payload: memo, attempt_count: attempts, last_error: null, next_attempt_at: now() + backoffSec(attempts),
    }),
  ); // durable claim BEFORE broadcast
  try {
    // broadcast() RETURNS an error string (a rejected preflight, a rate limit); it does not throw. Ignoring it hid a real failure
    // (every memo was rejected and silently re signed forever), so it is recorded on the rows and the next pass asks the chain.
    const berr = await chain.broadcast(s.rawB64);
    if (berr) {
      setRows(db, rows.map((r) => r.id), { last_error: `broadcast: ${berr}`.slice(0, 300) });
      log.warn('memo broadcast error', { signature: s.signature, err: berr });
    }
  } catch (e: any) {
    setRows(db, rows.map((r) => r.id), { last_error: String(e?.message ?? e).slice(0, 300) }); // timeout: next pass asks the chain
    return s.signature;
  }
  await settleUnit(db, chain, s.signature);
  return s.signature;
}

/** One worker cycle: settle in flight units first, then sign the pending rows (grouped by source and kind, chunked by batch size). */
export async function runMemoCycle(db: DB, chain?: Chain, opts: { batchSize?: number; limit?: number } = {}) {
  const out = { settled: 0, started: 0 };
  if (isPaused(db)) return out; // emergency pause: no memo is signed or settled until it is lifted
  let c: Chain;
  try {
    c = chain ?? getChain(db);
  } catch {
    return out; // wallet off: memos simply wait
  }
  // Round trips are one per event (each needs its own agent signature), so they are never batched.
  const size = getPolicy(db).roundTripProofs ? 1 : opts.batchSize ?? memoConfig().batchSize;
  for (const sig of dueUnits(db, opts.limit)) {
    if ((await settleUnit(db, c, sig)) !== 'funding') out.settled++;
  }
  const groups = new Map<string, MemoRow[]>();
  for (const r of duePending(db, opts.limit)) {
    const k = size > 1 && !isPlatformKind(r.kind) ? `${r.source_type}|${r.source_id}|${r.kind}` : `single|${r.id}`; // platform kinds are never batched
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(r);
  }
  for (const rows of groups.values()) {
    const batchMode = size > 1 && !isPlatformKind(rows[0].kind);
    for (let i = 0; i < rows.length; i += batchMode ? size : 1) {
      const chunk = rows.slice(i, i + (batchMode ? size : 1));
      if (await startUnit(db, c, chunk.map((r) => r.id), batchMode)) out.started++;
    }
  }
  return out;
}

/**
 * Reconciler: checks every in flight unit against the chain (ignoring backoff), and for completed rows compares the stored unit
 * payload with the memo on chain where the chain exposes it (the simulated chain). Also lists rows stuck open for too long.
 */
export async function reconcileMemos(db: DB, chain?: Chain, opts: { stuckAfterSec?: number } = {}) {
  ensureMemoSchema(db);
  assertNotPaused(db);
  const c = chain ?? getChain(db);
  const out = { checked: 0, completed: 0, requeued: 0, mismatched: [] as string[], stillUnknown: 0, stuck: [] as string[] };
  const sigs = (db.prepare("SELECT DISTINCT pending_signature s FROM onchain_memo_events WHERE status = 'funding' AND pending_signature IS NOT NULL").all() as any[]).map((r) => r.s as string);
  for (const sig of sigs) {
    out.checked++;
    const r = await settleUnit(db, c, sig);
    if (r === 'completed') out.completed++;
    else if (r === 'pending') out.requeued++;
    else out.stillUnknown++;
  }
  const done = db.prepare("SELECT * FROM onchain_memo_events WHERE status = 'completed' AND funding_signature IS NOT NULL AND unit_payload IS NOT NULL").all() as unknown as MemoRow[];
  for (const r of done) {
    const t = await c.getFinalizedTransaction(r.funding_signature!).catch(() => null);
    const u = r.unit_payload!;
    const mismatch = () => {
      if (out.mismatched.includes(r.event_id)) return;
      out.mismatched.push(r.event_id);
      setRows(db, [r.id], { last_error: 'on chain proof differs from stored payload' });
      log.warn('memo mismatch', { eventId: r.event_id });
    };
    if (u.startsWith('program:')) {
      const data = u.slice('program:'.length);
      if (t?.programCalls && !t.programCalls.some((p) => p.data === data)) mismatch();
      if (!programDescribes(Buffer.from(data, 'base64'), r)) mismatch();
    } else if (u.startsWith('transfer:')) {
      const m = u.slice('transfer:'.length);
      if (t?.memos?.length && !t.memos.includes(m)) mismatch();
      // a round trip carries the row's own ME_STATELESS memo: it must name this row's settlement id and amount
      const single = m.startsWith('ME_STATELESS:') ? parseSingleMemo(m) : null;
      if (m.startsWith('ME_STATELESS:') && !(single && single.id12 === r.settlement_id.slice(0, 12) && single.amount === r.amount)) mismatch();
    } else {
      if (t?.memos?.length && !t.memos.includes(u)) mismatch();
      // The memo must also describe this row (single: its id prefix, batch: its entry).
      const single = parseSingleMemo(u);
      const batch = parseBatchMemo(u);
      const ok = single ? single.id12 === r.settlement_id.slice(0, 12) && single.amount === r.amount : !!batch?.entries.some((e) => e.id6 === r.settlement_id.slice(0, 6) && e.amount === r.amount);
      if (!ok) mismatch();
    }
  }
  const cutoff = now() - (opts.stuckAfterSec ?? 3600);
  const open = db.prepare("SELECT event_id, created_at FROM onchain_memo_events WHERE status IN ('pending','funding')").all() as any[];
  for (const o of open) if (Math.floor(Date.parse(o.created_at) / 1000) < cutoff) out.stuck.push(o.event_id);
  return out;
}

/** True when the MidEarth instruction data proves exactly this row (its nonce, wallet and amount; or its withdrawal ticket). */
function programDescribes(data: Buffer, r: MemoRow): boolean {
  const d = decodeCall(data);
  if (!d) return false;
  const raw = programAmount(r.amount);
  if (d.ix === 'admin_approve_withdrawal') return r.kind === 'withdrawal_approved' && d.requester === r.wallet && d.amountRaw === raw && d.ticketId === r.source_id;
  if (d.ix === 'admin_reject_withdrawal') return r.kind === 'withdrawal_rejected' && d.requester === r.wallet && d.amountRaw === raw;
  const nonce = settlementNonce(r.settlement_id);
  return d.transfers.some((x) => x.nonce === nonce && x.amountRaw === raw && (r.kind === 'entry_fee' ? x.from === r.wallet && x.settlementType === 'ENTRY_FEE' : x.to === r.wallet && x.settlementType === 'PRIZE_PAYOUT'));
}

/** Admin: give failed memos a fresh attempt budget (a row with signed bytes in flight is re-checked against the chain first). */
export function requeueFailedMemos(db: DB): number {
  ensureMemoSchema(db);
  return Number(db.prepare("UPDATE onchain_memo_events SET status = CASE WHEN pending_signature IS NULL THEN 'pending' ELSE 'funding' END, attempt_count = 0, next_attempt_at = 0 WHERE status = 'failed'").run().changes);
}

export function memoStats(db: DB) {
  ensureMemoSchema(db);
  const rows = db.prepare('SELECT status, COUNT(*) n FROM onchain_memo_events GROUP BY status').all() as any[];
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)])) as Record<string, number>;
}

/** Background worker. Not started automatically: wire `startMemoWorker(db)` where other workers start. Returns a stop function. */
export function startMemoWorker(db: DB, opts: { intervalMs?: number } = {}) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runMemoCycle(db);
    } catch (e: any) {
      log.error('memo worker', { err: String(e?.message ?? e) });
    } finally {
      running = false;
    }
  }, opts.intervalMs ?? 15_000);
  timer.unref?.();
  return () => clearInterval(timer);
}
