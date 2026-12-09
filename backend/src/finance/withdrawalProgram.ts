/**
 * Configuration for the on chain withdrawal program path (doc 09). Default OFF: the plain treasury transfer keeps paying
 * withdrawals unless WITHDRAWAL_PROGRAM_ENABLED=1 AND everything the program path needs is configured.
 *
 *   WITHDRAWAL_PROGRAM_ENABLED   1 to switch the path on (anything else keeps it off)
 *   WITHDRAWAL_PROGRAM_ID        deployed program id (required on devnet and mainnet)
 *   WITHDRAWAL_CONFIG_ADMIN      the admin the program config PDA was initialised with (public key)
 *   WITHDRAWAL_VAULT_TOKEN_ACCOUNT  the vault token account owned by the config PDA
 *   WITHDRAWAL_AUTHORITY_SEED    64 hex characters, the ed25519 seed of the attestation authority key. Secret: never logged,
 *                                never stored in the database, never returned by any route. Prefer a KMS signer in production.
 *   WITHDRAWAL_ATTESTATION_TTL_SECS  attestation lifetime, 30 to 3600, default 600
 *   WITHDRAWAL_MAX_PER_TX_AC     optional off chain mirror of the program cap (IDLE). Larger requests go to manual review.
 *
 * On the simulated chain every value has a deterministic development default so tests exercise the same code.
 */
import crypto from 'node:crypto';
import { Keypair, PublicKey } from '@solana/web3.js';
import { HASH_NAMESPACE } from '../legacyBrand.js';
import { walletConfig } from '../wallet/config.js';
import { configAddress, signerFromSeed, type Ed25519Signer } from './attestation.js';

export interface WithdrawalProgramConfig {
  flag: boolean;
  /** Flag on and complete configuration. Only then does settlement use the program path. */
  active: boolean;
  programId: PublicKey | null;
  configAdmin: PublicKey | null;
  config: PublicKey | null;
  vault: string | null;
  mint: PublicKey | null;
  decimals: number;
  ttlSecs: number;
  maxPerTxAc: number;
  problems: string[];
}

const simKey = (name: string) => Keypair.fromSeed(crypto.createHash('sha256').update(`${HASH_NAMESPACE}/sim/withdrawal-program/${name}`).digest());
const pk = (v: string | undefined, name: string, problems: string[]) => {
  if (!v?.trim()) return null;
  try { return new PublicKey(v.trim()); } catch { problems.push(`${name} is not a valid public key`); return null; }
};

/** Dev seed for the sim chain only. */
const SIM_AUTHORITY_SEED = crypto.createHash('sha256').update(`${HASH_NAMESPACE}/sim/withdrawal-program/authority`).digest();

export function withdrawalProgramConfig(env: NodeJS.ProcessEnv = process.env): WithdrawalProgramConfig {
  const c = walletConfig();
  const flag = env.WITHDRAWAL_PROGRAM_ENABLED === '1';
  const problems: string[] = [];
  const sim = c.mode === 'sim';
  const idle = c.mints.IDLE;
  let programId = pk(env.WITHDRAWAL_PROGRAM_ID, 'WITHDRAWAL_PROGRAM_ID', problems);
  let configAdmin = pk(env.WITHDRAWAL_CONFIG_ADMIN, 'WITHDRAWAL_CONFIG_ADMIN', problems);
  let vault = env.WITHDRAWAL_VAULT_TOKEN_ACCOUNT?.trim() || null;
  if (sim) {
    programId ??= simKey('program').publicKey;
    configAdmin ??= simKey('admin').publicKey;
    vault ??= simKey('vault').publicKey.toBase58();
  }
  if (flag) {
    if (!c.enabled) problems.push('WALLET_MODE is off');
    if (!programId) problems.push('WITHDRAWAL_PROGRAM_ID is not set');
    if (!configAdmin) problems.push('WITHDRAWAL_CONFIG_ADMIN is not set');
    if (!vault) problems.push('WITHDRAWAL_VAULT_TOKEN_ACCOUNT is not set');
    if (!sim && !/^[0-9a-fA-F]{64}$/.test(env.WITHDRAWAL_AUTHORITY_SEED ?? '')) problems.push('WITHDRAWAL_AUTHORITY_SEED must be 64 hex characters');
    if (!idle.mint) problems.push('IDLE_MINT is not set');
  }
  const mint = idle.mint ? new PublicKey(idle.mint) : null;
  const ttl = Math.floor(Number(env.WITHDRAWAL_ATTESTATION_TTL_SECS ?? 600));
  return {
    flag,
    active: flag && problems.length === 0,
    programId, configAdmin,
    config: programId && configAdmin && mint ? configAddress(programId, mint, configAdmin) : null,
    vault, mint, decimals: idle.decimals,
    ttlSecs: Number.isFinite(ttl) ? Math.min(3600, Math.max(30, ttl)) : 600,
    maxPerTxAc: Math.max(0, Math.floor(Number(env.WITHDRAWAL_MAX_PER_TX_AC ?? 0)) || 0),
    problems,
  };
}

/** The attestation signer. The seed comes from the environment at call time and is never logged or persisted. */
export function attestationSigner(env: NodeJS.ProcessEnv = process.env): Ed25519Signer {
  const hex = env.WITHDRAWAL_AUTHORITY_SEED?.trim();
  if (hex) {
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error('WITHDRAWAL_AUTHORITY_SEED must be 64 hex characters');
    return signerFromSeed(Buffer.from(hex, 'hex'));
  }
  if (walletConfig().mode === 'sim') return signerFromSeed(SIM_AUTHORITY_SEED);
  throw new Error('WITHDRAWAL_AUTHORITY_SEED is not configured');
}
