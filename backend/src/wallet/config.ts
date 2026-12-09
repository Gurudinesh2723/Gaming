/**
 * Wallet (on chain payments) configuration. Read from the environment on every call so tests can change it.
 *
 *  WALLET_MODE   off | sim | devnet | mainnet
 *                sim      a simulated chain stored in the local DB (development and tests; refused in production)
 *                devnet   real Solana devnet RPC
 *                mainnet  real Solana mainnet RPC
 *                default: sim outside production, off in production
 *
 * Wallet topology (one direction, left to right):
 *
 *     AGENT wallets  ──sweep──▶  TREASURY  ──revenue──▶  ADMIN (revenue) wallet
 *
 *  - Every agent that has an owner has its OWN permanent deposit wallet, derived from WALLET_MASTER_SEED (hex, 32+ bytes);
 *    only the public address is stored, never a key.
 *  - TREASURY sits between the agent wallets and the admin wallet. It receives every swept deposit, pays gas, pays
 *    withdrawals and forwards revenue. It is the only platform wallet whose key this server holds
 *    (TREASURY_WALLET_PRIVATE_KEY, base58 or a JSON byte array, checked against TREASURY_WALLET_ADDRESS before every use).
 *  - ADMIN is the revenue wallet: a PUBLIC address (ADMIN_WALLET_ADDRESS, alias REVENUE_WALLET_ADDRESS) that only ever
 *    receives. Its key is never loaded here.
 *  (MID_WALLET_* are accepted as deprecated aliases of TREASURY_WALLET_*.)
 */
import crypto from 'node:crypto';
import { Keypair, PublicKey } from '@solana/web3.js';
import { HASH_NAMESPACE } from '../legacyBrand.js';

/** Stable, valid public keys standing in for token mints on the simulated chain. */
const simMint = (name: string) => Keypair.fromSeed(crypto.createHash('sha256').update(`${HASH_NAMESPACE}/sim/mint/${name}`).digest()).publicKey.toBase58();

/** The fixed master seed of the simulated chain. Public, so it is refused on devnet and mainnet. */
export const DEV_SIM_MASTER_SEED = crypto.createHash('sha256').update(`${HASH_NAMESPACE}/dev/sim/master-seed`).digest('hex');

export type WalletMode ='off' | 'sim' | 'devnet' | 'mainnet';
export type Asset = 'IDLE' | 'USDC' | 'USDT' | 'SOL';
export const ASSETS: Asset[] = ['IDLE', 'USDC', 'USDT', 'SOL'];

/** Genesis hash of each cluster: the RPC is checked against it before the first call so devnet can never be mistaken for mainnet. */
export const GENESIS: Record<'devnet' | 'mainnet', string> = {
  mainnet: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
  devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
};
const MAINNET_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const MAINNET_USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const DEVNET_USDC = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
export const WRAPPED_SOL = 'So11111111111111111111111111111111111111112';

export interface MintInfo { asset: Asset; mint: string | null; decimals: number }

export interface WalletConfig {
  mode: WalletMode;
  enabled: boolean;
  production: boolean;
  rpcUrl: string;
  masterSeedHex: string | undefined;
  /** The treasury: signs sweeps' gas, withdrawals and revenue transfers. */
  treasuryAddress: string | undefined;
  treasurySecret: string | undefined;
  /** The admin (revenue) wallet: PUBLIC address only, its key is never loaded by this server. */
  adminAddress: string | undefined;
  mints: Record<Asset, MintInfo>;
  /** Fixed USD prices used on sim and devnet (test mints have no market). */
  testPrices: { idle: string; sol: string };
  /** Deposits below this many IDLE (after conversion) are rejected as dust. */
  minDepositAc: number;
  minSolLamports: number;
  maxSweepAttempts: number;
  scanIntervalMs: number;
  verifyWaitMs: number;
  /** Warnings and fatal problems found while reading the config. */
  problems: string[];
}

function num(v: string | undefined, d: number, min: number, max: number) {
  if (v === undefined || v === '') return d;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
}

export function walletConfig(env: NodeJS.ProcessEnv = process.env): WalletConfig {
  const production = env.NODE_ENV === 'production';
  const problems: string[] = [];
  let mode = (env.WALLET_MODE || (production ? 'off' : 'sim')).trim().toLowerCase() as WalletMode;
  if (!['off', 'sim', 'devnet', 'mainnet'].includes(mode)) {
    problems.push(`WALLET_MODE "${env.WALLET_MODE}" is not off|sim|devnet|mainnet; wallet disabled`);
    mode = 'off';
  }
  if (mode === 'sim' && production) {
    problems.push('WALLET_MODE=sim is refused in production (the simulated chain would mint free credits); wallet disabled');
    mode = 'off';
  }
  const real = mode === 'devnet' || mode === 'mainnet';
  const sim = mode === 'sim';

  const idleMint = env.IDLE_MINT?.trim() || null;
  const idleDecimals = num(env.IDLE_DECIMALS, 9, 0, 12);
  const mints: Record<Asset, MintInfo> = {
    IDLE: { asset: 'IDLE', mint: sim ? idleMint || simMint('idle') : idleMint, decimals: idleDecimals },
    USDC: { asset: 'USDC', mint: env.USDC_MINT?.trim() || (mode === 'mainnet' ? MAINNET_USDC : mode === 'devnet' ? DEVNET_USDC : simMint('usdc')), decimals: 6 },
    USDT: { asset: 'USDT', mint: env.USDT_MINT?.trim() || (mode === 'mainnet' ? MAINNET_USDT : simMint('usdt')), decimals: 6 },
    SOL: { asset: 'SOL', mint: null, decimals: 9 },
  };

  let masterSeedHex = env.WALLET_MASTER_SEED?.trim() || undefined;
  const treasurySecret = (env.TREASURY_WALLET_PRIVATE_KEY || env.MID_WALLET_PRIVATE_KEY)?.trim() || undefined;
  const treasuryEnvAddress = (env.TREASURY_WALLET_ADDRESS || env.MID_WALLET_ADDRESS)?.trim() || undefined;
  if (sim) {
    // Development only: a fixed seed so the simulated wallets survive restarts.
    masterSeedHex ??= DEV_SIM_MASTER_SEED;
  }
  if (real) {
    if (!masterSeedHex || !/^[0-9a-fA-F]{64,}$/.test(masterSeedHex)) problems.push('WALLET_MASTER_SEED must be at least 32 bytes of hex');
    // The dev seed is public (it is in this source file): every wallet derived from it can be emptied by anyone.
    else if (masterSeedHex.toLowerCase() === DEV_SIM_MASTER_SEED) problems.push('WALLET_MASTER_SEED is the public development seed; generate a new one (openssl rand -hex 32)');
    if (!treasurySecret) problems.push('TREASURY_WALLET_PRIVATE_KEY is not set');
    if (!treasuryEnvAddress) problems.push('TREASURY_WALLET_ADDRESS is not set');
    if (!mints.IDLE.mint) problems.push('IDLE_MINT is not set');
    if (mode === 'mainnet' && !env.SOLANA_RPC_URL?.trim()) problems.push('SOLANA_RPC_URL is not set');
    if (mode === 'mainnet' && /^https?:\/\/(localhost|127\.)/.test(env.SOLANA_RPC_URL ?? '')) problems.push('SOLANA_RPC_URL points at localhost on mainnet');
  }
  if (real && problems.length > 0) mode = 'off';

  // TREASURY and ADMIN (revenue): validated addresses, never equal to each other. ADMIN is public only.
  const simAddr = (n: string) => Keypair.fromSeed(crypto.createHash('sha256').update(`${HASH_NAMESPACE}/sim/platform/${n}`).digest()).publicKey.toBase58();
  const pub = (name: string, v: string | undefined, dflt?: string) => {
    const a = v?.trim() || dflt;
    if (!a) return undefined;
    try {
      const pk = new PublicKey(a);
      if (!PublicKey.isOnCurve(pk.toBytes())) throw new Error('off curve');
      return pk.toBase58();
    } catch {
      problems.push(`${name} is not a valid Solana wallet address; ignored`);
      return undefined;
    }
  };
  const treasuryAddress = treasuryEnvAddress;
  let adminAddress = pub('ADMIN_WALLET_ADDRESS', env.ADMIN_WALLET_ADDRESS || env.REVENUE_WALLET_ADDRESS, sim ? simAddr('admin') : undefined);
  if (adminAddress && adminAddress === treasuryAddress) { problems.push('ADMIN_WALLET_ADDRESS must differ from TREASURY_WALLET_ADDRESS; ignored'); adminAddress = undefined; }

  return {
    mode,
    enabled: mode !== 'off',
    production,
    rpcUrl: env.SOLANA_RPC_URL?.trim() || (mode === 'devnet' ? 'https://api.devnet.solana.com' : ''),
    masterSeedHex,
    treasuryAddress,
    treasurySecret,
    adminAddress,
    mints,
    // 1 on chain IDLE is one ledger IDLE. Prices only matter for SOL, USDC and USDT deposits: IDLE per unit = usd / idleUsd.
    testPrices: { idle: env.TEST_IDLE_USD_PRICE || '0.01', sol: env.TEST_SOL_USD_PRICE || '150' },
    minDepositAc: Math.floor(num(env.MIN_DEPOSIT_AC, 1, 1, 1e9)),
    minSolLamports: Math.floor(num(env.MIN_SOL_DEPOSIT_LAMPORTS, 100_000, 0, 1e12)),
    maxSweepAttempts: Math.floor(num(env.ONCHAIN_MAX_ATTEMPTS, 6, 1, 50)),
    scanIntervalMs: Math.floor(num(env.DEPOSIT_SCAN_INTERVAL_SECONDS, 60, 5, 3600)) * 1000,
    verifyWaitMs: Math.floor(num(env.DEPOSIT_VERIFY_WAIT_SECONDS, 45, 0, 300)) * 1000,
    problems,
  };
}

/** Admin tunable policy (settings table, keys `wallet.*`) with safe defaults. All amounts in IDLE. */
export interface WalletPolicy {
  minWithdrawalAc: number;
  maxWithdrawalPerRequestAc: number; // 0 = no cap
  maxDailyWithdrawalAc: number;      // 0 = no cap
  withdrawalRequiresDeposit: boolean;
  bonusWageringRequired: boolean;
  autoWithdrawals: boolean;
  autoWithdrawalMaxAc: number;       // 0 = no cap
  treasuryReserveAc: number;         // IDLE always kept in the treasury on top of everything owed to players
  revenueSweepEnabled: boolean;      // forward the surplus to the ADMIN (revenue) wallet automatically
  revenueSweepThresholdAc: number;   // forward when the surplus reaches this
  payoutAddressCooldownHours: number;
  depositPriceMaxDropPct: number;
  /** idlegames style: every entry fee (bet) and prize (win) is shown on chain as a real round trip treasury -> agent wallet -> treasury. Off = Memo/program proofs. */
  roundTripProofs: boolean;
  /** idlegames style: every 10 minutes one transaction records the Merkle root of the matches finished since the last one. */
  resultAnchoring: boolean;
}
export const POLICY_DEFAULTS: WalletPolicy = {
  minWithdrawalAc: 1000,
  maxWithdrawalPerRequestAc: 100_000,
  maxDailyWithdrawalAc: 250_000,
  withdrawalRequiresDeposit: true,
  bonusWageringRequired: true,
  autoWithdrawals: false,
  autoWithdrawalMaxAc: 10_000,
  treasuryReserveAc: 10_000,
  revenueSweepEnabled: false,
  revenueSweepThresholdAc: 100_000,
  payoutAddressCooldownHours: 24,
  depositPriceMaxDropPct: 0.1,
  roundTripProofs: false, // off: the previous MidEarth (5sKg9A...) proof is used; the idlegames round trip stays in code
  resultAnchoring: false,
};
