/**
 * ProxPlay's own deployment of the MidEarth core program (source: programs/sax_core, the reference
 * programs/midearth_core_reference code with only declare_id! changed). Upgrade authority: the owner's wallet
 * BjMr4BjVM2zca2Jm98oYDsnLEiwwbKHNvkQRVmKjSw4i. The MIDEARTH deployment 3Y7sou... is never used.
 * Reference source: programs/midearth_core_reference/src/lib.rs, identical to the MIDEARTH reference
 * `solana/programs/midearth_core`). Encoders are a byte for byte port of the reference backend
 * (backend/app/modules/wallet/solana_client.py: make_midearth_transfer_instruction, make_midearth_batch_transfer_instruction).
 *
 *   transfer_settlement        one proof: ENTRY_FEE (agent wallet -> TREASURY) or PRIZE_PAYOUT (TREASURY -> agent wallet)
 *   batch_transfer_settlement  up to 16 proofs of one pool in one transaction
 *   admin_approve_withdrawal   the admin's approval of a withdrawal ticket, recorded on chain
 *   admin_reject_withdrawal    the admin's rejection of a withdrawal ticket, recorded on chain
 *
 * Every instruction is signed and paid by the TREASURY only (one signature). The agent wallet sits in the transaction as a read only,
 * non signer account, so explorers list the proof on the agent wallet's own page. The program moves no tokens: the real money moves
 * (deposit sweep, platform fee, withdrawal) are plain SPL transfers.
 *
 * MIDEARTH_PROGRAM_ID selects the program (default: our own 5sKg9A... on devnet). Set it to "off" to fall back
 * to plain Memo program proofs.
 */
import crypto from 'node:crypto';
import { PublicKey } from '@solana/web3.js';

export const DEFAULT_MIDEARTH_PROGRAM_ID = '5sKg9Am8KvPFbwCuktC5TGCcCLUZYaTQa4JX9iQxHCqg';
/** lib.rs MAX_MATCH_ID_LEN and MAX_BATCH_EVENTS. */
export const MAX_POOL_ID_LEN = 64;
export const MAX_PROGRAM_BATCH = 16;

export type SettlementType = 'ENTRY_FEE' | 'PRIZE_PAYOUT';

/**
 * The program prints every amount as IDLE with 9 decimals (lib.rs: amount / 1_000_000_000). It records amounts, it never moves
 * tokens, so proofs carry whole IDLE in those 9 decimal program units whatever the mint's decimals are (the live devnet mint has
 * 6): the explorer then shows "50.00 IDLE" for a 50 IDLE entry.
 */
export const PROGRAM_DECIMALS = 9;
export const programAmount = (wholeIdle: number | bigint) => BigInt(wholeIdle) * 10n ** BigInt(PROGRAM_DECIMALS);

/** The configured program id, or null when proofs fall back to the Memo program. */
export function midearthProgramId(env: NodeJS.ProcessEnv = process.env): string | null {
  const v = (env.MIDEARTH_PROGRAM_ID ?? DEFAULT_MIDEARTH_PROGRAM_ID).trim();
  if (!v || /^(off|none|0|false)$/i.test(v)) return null;
  new PublicKey(v); // throws on a malformed id
  return v;
}

/** Anchor instruction discriminator: sha256("global:<name>")[0..8]. */
export const discriminator = (name: string) => crypto.createHash('sha256').update(`global:${name}`).digest().subarray(0, 8);

const u64 = (v: bigint) => {
  if (v < 0n || v >= 1n << 64n) throw new Error('u64 out of range');
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(v);
  return b;
};
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const str = (s: string) => {
  const b = Buffer.from(s, 'utf8');
  return Buffer.concat([u32(b.length), b]);
};
const key = (k: string) => new PublicKey(k).toBuffer();

function checkPoolId(poolId: string) {
  if (!poolId || Buffer.byteLength(poolId) > MAX_POOL_ID_LEN) throw new Error(`pool id must be 1..${MAX_POOL_ID_LEN} bytes`);
}

/** Reference nonce: settlement_id (a 128 bit id) modulo 2^63. Our settlement ids are 32 hex characters. */
export const settlementNonce = (settlementIdHex: string) => BigInt(`0x${settlementIdHex}`) % (1n << 63n);

export interface SettlementTransfer { from: string; to: string; amountRaw: bigint; mint: string; settlementType: SettlementType; nonce: bigint }

export function encodeTransferSettlement(t: SettlementTransfer & { poolId: string }): Buffer {
  if (t.amountRaw <= 0n) throw new Error('amount must be positive');
  checkPoolId(t.poolId);
  return Buffer.concat([discriminator('transfer_settlement'), key(t.from), key(t.to), u64(t.amountRaw), key(t.mint), str(t.poolId), str(t.settlementType), u64(t.nonce)]);
}

export function encodeBatchTransferSettlement(transfers: SettlementTransfer[], poolId: string): Buffer {
  if (transfers.length < 1 || transfers.length > MAX_PROGRAM_BATCH) throw new Error(`batch size must be 1..${MAX_PROGRAM_BATCH}`);
  checkPoolId(poolId);
  const items = transfers.map((t) => {
    if (t.amountRaw <= 0n) throw new Error('amount must be positive');
    return Buffer.concat([key(t.from), key(t.to), u64(t.amountRaw), key(t.mint), str(t.settlementType), u64(t.nonce)]);
  });
  return Buffer.concat([discriminator('batch_transfer_settlement'), u32(transfers.length), ...items, str(poolId)]);
}

export function encodeApproveWithdrawal(p: { requester: string; amountRaw: bigint; ticketId: string }): Buffer {
  if (p.amountRaw <= 0n) throw new Error('amount must be positive');
  return Buffer.concat([discriminator('admin_approve_withdrawal'), key(p.requester), u64(p.amountRaw), str(p.ticketId)]);
}
export function encodeRejectWithdrawal(p: { requester: string; amountRaw: bigint; reason: string }): Buffer {
  return Buffer.concat([discriminator('admin_reject_withdrawal'), key(p.requester), u64(p.amountRaw), str(p.reason)]);
}

/** A program instruction in chain neutral form: the TREASURY is always account 0 (signer, writable); `readonly` follow as non signers. */
export interface ProgramCall { programId: string; data: Buffer; readonly: string[] }

/**
 * transfer_settlement accounts, as the reference builds them: [authority (signer, writable), beneficiary (read only)], where the
 * beneficiary is the side that is not the treasury (the agent wallet).
 */
export function transferSettlementCall(programId: string, treasury: string, t: SettlementTransfer & { poolId: string }): ProgramCall {
  return { programId, data: encodeTransferSettlement(t), readonly: [t.from === treasury ? t.to : t.from] };
}
/** batch_transfer_settlement accounts: [authority, ...each distinct agent wallet (read only)]. */
export function batchTransferSettlementCall(programId: string, treasury: string, transfers: SettlementTransfer[], poolId: string): ProgramCall {
  const seen = new Set([treasury]);
  const ro: string[] = [];
  for (const t of transfers) for (const w of [t.from, t.to]) if (!seen.has(w)) { seen.add(w); ro.push(w); }
  return { programId, data: encodeBatchTransferSettlement(transfers, poolId), readonly: ro };
}
/** admin_approve_withdrawal / admin_reject_withdrawal accounts: [authority] only (the requester is named in the data). */
export const approveWithdrawalCall = (programId: string, p: { requester: string; amountRaw: bigint; ticketId: string }): ProgramCall =>
  ({ programId, data: encodeApproveWithdrawal(p), readonly: [] });
export const rejectWithdrawalCall = (programId: string, p: { requester: string; amountRaw: bigint; reason: string }): ProgramCall =>
  ({ programId, data: encodeRejectWithdrawal(p), readonly: [] });

// ------------------------------------------------------------------ decoding (reconciliation and tests)
class Reader {
  o = 0;
  constructor(private b: Buffer) {}
  take(n: number) {
    if (this.o + n > this.b.length) throw new Error('short instruction data');
    const s = this.b.subarray(this.o, this.o + n);
    this.o += n;
    return s;
  }
  key = () => new PublicKey(this.take(32)).toBase58();
  u64 = () => this.take(8).readBigUInt64LE();
  u32 = () => this.take(4).readUInt32LE();
  str = () => this.take(this.u32()).toString('utf8');
  end() {
    if (this.o !== this.b.length) throw new Error('trailing instruction data');
  }
}

export type DecodedCall =
  | { ix: 'transfer_settlement'; poolId: string; transfers: SettlementTransfer[] }
  | { ix: 'batch_transfer_settlement'; poolId: string; transfers: SettlementTransfer[] }
  | { ix: 'admin_approve_withdrawal'; requester: string; amountRaw: bigint; ticketId: string }
  | { ix: 'admin_reject_withdrawal'; requester: string; amountRaw: bigint; reason: string };

const IX_NAMES = ['transfer_settlement', 'batch_transfer_settlement', 'admin_approve_withdrawal', 'admin_reject_withdrawal'] as const;

/** Decodes instruction data of the four instructions above; null for anything else. */
export function decodeCall(data: Buffer): DecodedCall | null {
  const name = IX_NAMES.find((n) => discriminator(n).equals(data.subarray(0, 8)));
  if (!name) return null;
  const r = new Reader(data.subarray(8));
  try {
    if (name === 'transfer_settlement') {
      const from = r.key(), to = r.key(), amountRaw = r.u64(), mint = r.key(), poolId = r.str(), settlementType = r.str() as SettlementType, nonce = r.u64();
      r.end();
      return { ix: name, poolId, transfers: [{ from, to, amountRaw, mint, settlementType, nonce }] };
    }
    if (name === 'batch_transfer_settlement') {
      const n = r.u32();
      const transfers: SettlementTransfer[] = [];
      for (let i = 0; i < n; i++) transfers.push({ from: r.key(), to: r.key(), amountRaw: r.u64(), mint: r.key(), settlementType: r.str() as SettlementType, nonce: r.u64() });
      const poolId = r.str();
      r.end();
      return { ix: name, poolId, transfers };
    }
    if (name === 'admin_approve_withdrawal') {
      const requester = r.key(), amountRaw = r.u64(), ticketId = r.str();
      r.end();
      return { ix: name, requester, amountRaw, ticketId };
    }
    const requester = r.key(), amountRaw = r.u64(), reason = r.str();
    r.end();
    return { ix: name, requester, amountRaw, reason };
  } catch {
    return null;
  }
}
