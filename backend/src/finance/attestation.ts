/**
 * Off-chain signer and encoder for the withdrawal program (programs/withdrawal).
 *
 * The program cannot read the MidEarth database, so the server signs an ed25519 attestation AFTER it has debited the
 * user's ledger balance. The attestation is the only thing that authorises a vault release. The byte layout must match
 * `attestation_message` in programs/withdrawal/programs/withdrawal/src/lib.rs exactly:
 *
 *   domain "SAX_WITHDRAW_V01" (16) | program id (32) | config PDA (32) | mint (32) | recipient wallet (32)
 *   | amount u64 LE (8) | request id (16) | expiry unix seconds i64 LE (8)      = 176 bytes
 *
 * No key is hardcoded here. The caller passes the authority secret (from a KMS or env at runtime). Prefer a KMS that
 * signs without exporting the key; `signAttestation` accepts any async signer for that reason.
 */
import crypto from 'node:crypto';
import { Ed25519Program, PublicKey, TransactionInstruction } from '@solana/web3.js';

export const ATTESTATION_DOMAIN = Buffer.from('SAX_WITHDRAW_V01', 'ascii');
export const ATTESTATION_LEN = 176;
/** Must stay at or below the program's MAX_ATTESTATION_TTL_SECS (3600). */
export const MAX_TTL_SECS = 3600;
const U64_MAX = (1n << 64n) - 1n;

export interface AttestationParams {
  programId: PublicKey;
  config: PublicKey;
  mint: PublicKey;
  /** Recipient WALLET (token authority), not the token account. */
  recipient: PublicKey;
  /** Raw token units. */
  amount: bigint;
  /** 16 bytes. Derive from the withdrawal row id, so the same withdrawal always maps to the same nonce PDA. */
  requestId: Uint8Array;
  /** Unix seconds. */
  expiry: number;
}

/** UUID string (as used for withdrawals.id) to the 16 byte request id. */
export function requestIdFromUuid(uuid: string): Buffer {
  const hex = uuid.replace(/-/g, '');
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) throw new Error('request id must be a UUID');
  return Buffer.from(hex, 'hex');
}

export function encodeAttestation(p: AttestationParams): Buffer {
  if (p.requestId.length !== 16) throw new Error('requestId must be 16 bytes');
  if (p.amount <= 0n || p.amount > U64_MAX) throw new Error('amount out of range');
  if (!Number.isSafeInteger(p.expiry) || p.expiry <= 0) throw new Error('bad expiry');
  const amount = Buffer.alloc(8);
  amount.writeBigUInt64LE(p.amount);
  const expiry = Buffer.alloc(8);
  expiry.writeBigInt64LE(BigInt(p.expiry));
  const out = Buffer.concat([
    ATTESTATION_DOMAIN, p.programId.toBuffer(), p.config.toBuffer(), p.mint.toBuffer(), p.recipient.toBuffer(),
    amount, Buffer.from(p.requestId), expiry,
  ]);
  if (out.length !== ATTESTATION_LEN) throw new Error('attestation length mismatch');
  return out;
}

export function nonceAddress(programId: PublicKey, config: PublicKey, requestId: Uint8Array): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from('nonce'), config.toBuffer(), Buffer.from(requestId)], programId)[0];
}

export function configAddress(programId: PublicKey, mint: PublicKey, admin: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from('config'), mint.toBuffer(), admin.toBuffer()], programId)[0];
}

/** Anything that can produce an ed25519 signature over bytes, e.g. a KMS client. */
export type Ed25519Signer = { publicKey: PublicKey; sign(message: Uint8Array): Promise<Uint8Array> | Uint8Array };

/** Local signer from a 32 byte seed (never log or persist it). */
export function signerFromSeed(seed: Uint8Array): Ed25519Signer {
  if (seed.length !== 32) throw new Error('seed must be 32 bytes');
  const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(seed)]);
  const priv = crypto.createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
  const spki = crypto.createPublicKey(priv).export({ format: 'der', type: 'spki' }) as Buffer;
  return { publicKey: new PublicKey(spki.subarray(spki.length - 32)), sign: (m) => crypto.sign(null, Buffer.from(m), priv) };
}

export interface SignedAttestation {
  message: Buffer;
  signature: Uint8Array;
  /** Ed25519 precompile instruction. It MUST be placed immediately before the `withdraw` instruction. */
  ed25519Instruction: TransactionInstruction;
}

export async function signAttestation(signer: Ed25519Signer, p: AttestationParams, nowSecs = Math.floor(Date.now() / 1000)): Promise<SignedAttestation> {
  if (p.expiry <= nowSecs) throw new Error('attestation already expired');
  if (p.expiry > nowSecs + MAX_TTL_SECS) throw new Error(`expiry more than ${MAX_TTL_SECS}s ahead; the program would reject it`);
  const message = encodeAttestation(p);
  const signature = await signer.sign(message);
  if (signature.length !== 64) throw new Error('bad signature length');
  const ed25519Instruction = Ed25519Program.createInstructionWithPublicKey({
    publicKey: signer.publicKey.toBytes(), message, signature,
  });
  return { message, signature, ed25519Instruction };
}
