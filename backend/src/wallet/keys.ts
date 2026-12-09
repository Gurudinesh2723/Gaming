/**
 * Key management. No private key is ever stored in the database.
 *
 *   seed = HMAC-SHA256(masterSeed, "<DERIVATION_NAMESPACE>/solana/<scope>/v<version>/<id>")  →  Ed25519 keypair
 *
 * Every AGENT's deposit wallet is derived this way from its agent id. The database keeps only the public address plus
 * (scope, version), enough to re-derive the key later and useless without the master seed. The domain separator keeps key
 * families disjoint; ids are server generated agent ids.
 * The TREASURY is an existing funded wallet: its secret comes from the environment and is checked against
 * TREASURY_WALLET_ADDRESS before every use, so a wrong secret can never sign as another wallet.
 * The ADMIN (revenue) wallet has no key here at all.
 */
import crypto from 'node:crypto';
import { Keypair } from '@solana/web3.js';
import { DERIVATION_NAMESPACE } from '../legacyBrand.js';
import { walletConfig } from './config.js';

export const AGENT_WALLET_SCOPE = 'agent-wallet';
export const AGENT_WALLET_KEY_VERSION = 1;

function masterSeed(): Buffer {
  const hex = walletConfig().masterSeedHex;
  if (!hex) throw new Error('Wallet master seed is not configured');
  const seed = Buffer.from(hex, 'hex');
  if (seed.length < 32) throw new Error('Wallet master seed must be at least 32 bytes');
  return seed;
}

export function deriveKeypair(scope: string, id: string | number, version = 1): Keypair {
  if (!scope || scope.includes('/')) throw new Error('Invalid derivation scope');
  const msg = `${DERIVATION_NAMESPACE}/solana/${scope}/v${Math.trunc(version)}/${id}`;
  return Keypair.fromSeed(crypto.createHmac('sha256', masterSeed()).update(msg).digest());
}

export const deriveAgentKeypair = (agentId: number, version = AGENT_WALLET_KEY_VERSION) => deriveKeypair(AGENT_WALLET_SCOPE, agentId, version);

// The Bitcoin/Solana base58 alphabet: 58 characters, NO 0 O I l (lowercase L). A 59 character version here once produced wrong
// transaction signatures on a real RPC (the chain never saw them), so a test pins this against the bs58 library.
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58Decode(s: string): Buffer {
  let n = 0n;
  for (const ch of s) {
    const i = B58.indexOf(ch);
    if (i < 0) throw new Error('not base58');
    n = n * 58n + BigInt(i);
  }
  let hex = n.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  const body = n === 0n ? Buffer.alloc(0) : Buffer.from(hex, 'hex');
  let zeros = 0;
  for (const ch of s) {
    if (ch === '1') zeros++;
    else break;
  }
  return Buffer.concat([Buffer.alloc(zeros), body]);
}
export function base58Encode(buf: Uint8Array): string {
  let n = BigInt('0x' + (Buffer.from(buf).toString('hex') || '0'));
  let out = '';
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of buf) {
    if (b === 0) out = '1' + out;
    else break;
  }
  return out;
}

function parseSecret(secret: string): Keypair {
  const s = secret.trim();
  if (s.startsWith('[')) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s)));
  return Keypair.fromSecretKey(base58Decode(s));
}

/** The treasury wallet. In sim mode with no configured key a deterministic dev key is used. */
export function getTreasuryKeypair(): Keypair {
  const c = walletConfig();
  let kp: Keypair;
  if (c.treasurySecret) {
    try {
      kp = parseSecret(c.treasurySecret);
    } catch {
      throw new Error('Treasury wallet secret is not a valid Solana secret key');
    }
  } else if (c.mode === 'sim') {
    kp = deriveKeypair('treasury-sim', 'treasury');
  } else {
    throw new Error('Treasury wallet is not configured');
  }
  const expected = c.treasuryAddress;
  if (expected && kp.publicKey.toBase58() !== expected) throw new Error('Treasury wallet secret does not match TREASURY_WALLET_ADDRESS, refusing to sign');
  return kp;
}
export const treasuryAddress = () => getTreasuryKeypair().publicKey.toBase58();
