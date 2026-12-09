/**
 * Memo payload formats, ported from the MIDEARTH reference (wallet/onchain_settlement.py, `_build` and `_start_batch`).
 *
 * Single proof (kind entry_fee, winner_payout; platform_fee uses the same shape with label PLATFORM_FEE):
 *   ME_STATELESS:<ENTRY_FEE|PRIZE_PAYOUT|PLATFORM_FEE>:<source_type>:<source_id first 8>:<wallet first 12>:<amount>IDLE:<settlement_id hex first 12>
 * Batched proof (up to 16 entries or payouts of one source in one transaction):
 *   ME_BATCH:<ENTRY|PAYOUT>:<source_id first 8>:<wallet first 6>:<amount>:<settlement_id hex first 6>|<next entry>|...
 *
 * Amounts: single memos print the amount with 6 decimals (the reference prints its Numeric(20,6) value, "50.000000"); batch memos
 * print it normalised ("50"). Both are derived from the same whole IDLE integer. No personal data: only public wallet address
 * prefixes and opaque ids. Identical inputs always give identical bytes.
 */
import crypto from 'node:crypto';
import { HASH_NAMESPACE } from '../../legacyBrand.js';

export type MemoKind = 'entry_fee' | 'winner_payout' | 'platform_fee' | 'withdrawal_approved' | 'withdrawal_rejected';
export const MEMO_KINDS: MemoKind[] = ['entry_fee', 'winner_payout', 'platform_fee', 'withdrawal_approved', 'withdrawal_rejected'];
/** Kinds that are proven by a MidEarth transfer settlement (agent wallet <-> treasury) and may be batched. */
export const SETTLEMENT_KINDS: MemoKind[] = ['entry_fee', 'winner_payout'];
/** Kinds that are never batched and carry no agent id: one per source. */
export const isPlatformKind = (k: MemoKind) => !SETTLEMENT_KINDS.includes(k);
/** Reference event labels (ev_label). */
export const EVENT_LABEL: Record<MemoKind, string> = {
  entry_fee: 'ENTRY_FEE', winner_payout: 'PRIZE_PAYOUT', platform_fee: 'PLATFORM_FEE', withdrawal_approved: 'WITHDRAWAL_APPROVED', withdrawal_rejected: 'WITHDRAWAL_REJECTED',
};
export const BATCH_TAG: Record<'entry_fee' | 'winner_payout', string> = { entry_fee: 'ENTRY', winner_payout: 'PAYOUT' };
/** Reference limits: ONCHAIN_PROOF_BATCH_SIZE 1..16, packet 1232 bytes. */
export const MAX_BATCH_SIZE = 16;
export const MAX_MEMO_BYTES = 560;

const SAFE_SOURCE = /^[a-z_]{1,16}$/;
const SAFE_ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const SAFE_WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export interface MemoItem { kind: MemoKind; sourceType: string; sourceId: string; wallet: string; amount: number; settlementId: string }

/** Deterministic 32 hex settlement id derived from the uniqueness key (the reference uses a random uuid; ours must be replayable). */
export const settlementIdFor = (kind: MemoKind, sourceType: string, sourceId: string, agentKey: string): string =>
  crypto.createHash('sha256').update(`${HASH_NAMESPACE}/memo/${kind}|${sourceType}|${sourceId}|${agentKey}`).digest('hex').slice(0, 32);

export function validateItem(i: MemoItem) {
  if (!MEMO_KINDS.includes(i.kind)) throw new Error(`bad memo kind ${i.kind}`);
  if (!SAFE_SOURCE.test(i.sourceType)) throw new Error('bad memo source type');
  if (!SAFE_ID.test(i.sourceId)) throw new Error('bad memo source id');
  if (!SAFE_WALLET.test(i.wallet)) throw new Error('bad memo wallet address');
  if (!Number.isSafeInteger(i.amount) || i.amount <= 0) throw new Error('memo amount must be a positive integer');
  if (!/^[0-9a-f]{32}$/.test(i.settlementId)) throw new Error('bad settlement id');
}

export function buildSingleMemo(i: MemoItem): string {
  validateItem(i);
  const p = `ME_STATELESS:${EVENT_LABEL[i.kind]}:${i.sourceType}:${i.sourceId.slice(0, 8)}:${i.wallet.slice(0, 12)}:${i.amount.toFixed(6)}IDLE:${i.settlementId.slice(0, 12)}`;
  if (Buffer.byteLength(p) > MAX_MEMO_BYTES) throw new Error('memo too long');
  return p;
}

export function buildBatchMemo(items: MemoItem[]): string {
  if (items.length < 1 || items.length > MAX_BATCH_SIZE) throw new Error(`batch size must be 1..${MAX_BATCH_SIZE}`);
  const kind = items[0].kind;
  if (isPlatformKind(kind)) throw new Error(`${kind} is never batched`);
  for (const i of items) {
    validateItem(i);
    if (i.kind !== kind || i.sourceId !== items[0].sourceId || i.sourceType !== items[0].sourceType) throw new Error('a batch holds one kind of one source');
  }
  const p = `ME_BATCH:${BATCH_TAG[kind as 'entry_fee' | 'winner_payout']}:${items[0].sourceId.slice(0, 8)}:` + items.map((r) => `${r.wallet.slice(0, 6)}:${r.amount}:${r.settlementId.slice(0, 6)}`).join('|');
  if (Buffer.byteLength(p) > MAX_MEMO_BYTES) throw new Error('memo too long');
  return p;
}

export function parseSingleMemo(p: string): { label: string; sourceType: string; source8: string; wallet12: string; amount: number; id12: string } | null {
  const m = /^ME_STATELESS:([A-Z_]+):([a-z_]+):([^:]+):([^:]+):(\d+\.\d{6})IDLE:([0-9a-f]{12})$/.exec(p);
  return m ? { label: m[1], sourceType: m[2], source8: m[3], wallet12: m[4], amount: Number(m[5]), id12: m[6] } : null;
}
export function parseBatchMemo(p: string): { tag: string; source8: string; entries: { wallet6: string; amount: number; id6: string }[] } | null {
  const m = /^ME_BATCH:(ENTRY|PAYOUT):([^:]+):(.+)$/.exec(p);
  if (!m) return null;
  const entries = m[3].split('|').map((e) => e.split(':'));
  if (entries.some((e) => e.length !== 3)) return null;
  return { tag: m[1], source8: m[2], entries: entries.map((e) => ({ wallet6: e[0], amount: Number(e[1]), id6: e[2] })) };
}
