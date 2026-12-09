/**
 * The chain boundary. Everything the payment protocol needs from Solana goes through this interface, so the same
 * deposit and withdrawal code runs against the real RPC (`solana.ts`) and against the simulated chain (`sim.ts`) used for
 * localhost testing. Transactions are normalised to `ChainTx` (Solana's getTransaction shape, flattened) so the
 * deposit parser is one implementation for both.
 */
import { walletConfig } from './config.js';
import { RpcChain } from './solana.js';
import { SimChain } from './sim.js';
import type { DB } from '../db.js';

export interface TokBal { accountIndex: number; mint: string; owner: string | null; programId: string | null; amount: string; decimals: number }

export interface ChainTx {
  signature: string;
  slot: number | null;
  blockTime: number | null;
  /** null when the transaction succeeded. */
  err: unknown;
  accountKeys: string[];
  preBalances: number[];
  postBalances: number[];
  preTokenBalances: TokBal[];
  postTokenBalances: TokBal[];
  /** Memo program payloads in this transaction (filled by the simulated chain and by the RPC chain, which reads them from the compiled instructions). */
  memos?: string[];
  /** MidEarth core program instructions in this transaction (data base64, accounts in instruction order). */
  programCalls?: { programId: string; data: string; accounts: string[] }[];
}

/** Everything the withdrawal program path needs for one release (doc 09). The signature is the authority's over `message`. */
export interface ProgramWithdrawal {
  programId: string; configAdmin: string; config: string; vault: string; mint: string; decimals: number;
  to: string; amountRaw: bigint; requestId: Uint8Array; expiry: number;
  authority: string; message: Buffer; signature: Uint8Array;
}

export interface SignedTx { signature: string; rawB64: string; lastValidBlockHeight: number }
/** confirmed: landed OK. failed: landed and errored (nothing moved). expired: can never land. unknown: not seen yet. */
export type TxState = 'confirmed' | 'failed' | 'expired' | 'unknown';

export interface Chain {
  readonly mode: 'sim' | 'devnet' | 'mainnet';
  /** The finalized, successful-or-failed transaction, or null when unknown or not yet finalized. */
  getFinalizedTransaction(signature: string): Promise<ChainTx | null>;
  getSolBalance(address: string): Promise<bigint>;
  /** Raw token amount of a token account, or null when the account does not exist. */
  getTokenAccountBalance(tokenAccount: string): Promise<bigint | null>;
  /** Associated token account of `owner` for `mint`. */
  ata(owner: string, mint: string): string;
  /** Sweep: `from` (an agent wallet) → TREASURY. The treasury pays the gas and co-signs. Returns signed bytes; nothing is sent. */
  buildSweep(p: { asset: 'SOL' | 'SPL'; mint: string | null; decimals: number; fromSecret: Uint8Array; fromTokenAccount: string | null; amountRaw: bigint; memo: string }): Promise<SignedTx>;
  /** Payout: TREASURY → `to` for an SPL token. The treasury pays gas and creates the destination token account if needed. */
  buildPayout(p: { to: string; mint: string; decimals: number; amountRaw: bigint; memo: string }): Promise<SignedTx>;
  /**
   * Round trip, idlegames style: ONE transaction in which the TREASURY pays `amountRaw` of the SPL token to the agent wallet and the
   * agent wallet sends exactly that amount straight back. The treasury pays the gas and any token account rent (a token account the
   * round trip had to open is closed again, rent back to the treasury), so every balance ends where it started and Solscan shows both
   * transfers on the agent wallet. `agentSecret` is the derived key, used for this one signature only. Nothing is sent.
   */
  buildRoundTrip(p: { agentSecret: Uint8Array; mint: string; decimals: number; amountRaw: bigint; memo: string }): Promise<SignedTx>;
  /** Evidence only: a Memo program transaction signed and paid by the TREASURY. Moves no funds. Nothing is sent. */
  buildMemo(p: { memo: string }): Promise<SignedTx>;
  /**
   * Evidence only, MidEarth style: one transaction signed and paid by the TREASURY alone. With `call` it runs that MidEarth core
   * program instruction (no Memo instruction, like the reference); without it, a Memo program instruction carrying `memo`. The
   * `readonly` wallets (agent wallets) are placed in the transaction as read only non signers so explorers index it on their pages.
   * Moves no funds. Nothing is sent.
   */
  buildProof(p: { memo: string; readonly: string[]; call: import('./midearthCore.js').ProgramCall | null }): Promise<SignedTx>;
  /** Withdrawal program path: [ed25519 attestation, withdraw] signed and paid by the TREASURY as relayer. Nothing is sent. */
  buildProgramWithdrawal(p: ProgramWithdrawal): Promise<SignedTx>;
  /** True when the program's nonce account for this request id exists, i.e. the release already happened. Throws when the chain cannot be asked. */
  withdrawalNonceUsed(p: { programId: string; config: string; requestId: Uint8Array }): Promise<boolean>;
  /** Sends the signed bytes. Returns an error string, or null. Re-sending the same bytes can only ever land once. */
  broadcast(rawB64: string): Promise<string | null>;
  getState(signature: string, lastValidBlockHeight: number): Promise<TxState>;
  /** Polls getState until it leaves `unknown` or `ms` passes. */
  waitForState(signature: string, lastValidBlockHeight: number, ms: number): Promise<TxState>;
  /** Successful incoming signatures for an address since `sinceBlockTime` (unix seconds), oldest first. */
  listIncoming(address: string, sinceBlockTime: number | null): Promise<{ signature: string; blockTime: number }[]>;
  /** Native SOL and token balance (raw) of the treasury, for the admin console. */
  platformBalances(idleMint: string): Promise<{ sol: bigint; idle: bigint }>;
}

let cached: { key: string; chain: Chain } | null = null;

/** The chain for the current configuration. `db` is only used by the simulated chain. */
export function getChain(db: DB): Chain {
  const c = walletConfig();
  if (!c.enabled) throw new Error('Wallet is disabled');
  const key = `${c.mode}|${c.rpcUrl}`;
  if (cached?.key === key && (c.mode !== 'sim' || (cached.chain as SimChain).db === db)) return cached.chain;
  cached = { key, chain: c.mode === 'sim' ? new SimChain(db) : new RpcChain(c.mode as 'devnet' | 'mainnet', c.rpcUrl) };
  return cached.chain;
}
export function resetChainCache() {
  cached = null;
}

export const rawToDecimalString = (raw: bigint, decimals: number): string => {
  const neg = raw < 0n;
  const s = (neg ? -raw : raw).toString().padStart(decimals + 1, '0');
  const whole = s.slice(0, s.length - decimals) || '0';
  const frac = decimals ? s.slice(s.length - decimals).replace(/0+$/, '') : '';
  return `${neg ? '-' : ''}${whole}${frac ? '.' + frac : ''}`;
};
export const decimalToRaw = (value: string, decimals: number): bigint => {
  const [w, f = ''] = value.split('.');
  return BigInt(w || '0') * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals) || '0');
};
