/**
 * Simulated chain for localhost development and tests (WALLET_MODE=sim). It speaks the same `Chain` interface and
 * produces the same normalised transactions as the real RPC, so deposit verification, sweeping, crediting, withdrawal
 * signing, broadcasting and reconciliation all run the production code paths. State lives in the local DB
 * (`sim_txs`, `sim_balances`), so it survives restarts. Never available in production (see config.ts).
 *
 * Block height is unix seconds; a transaction is valid for 150 blocks, like a real blockhash lifetime.
 */
import crypto from 'node:crypto';
import { Keypair } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import type { DB } from '../db.js';
import { tx as dbtx } from '../db.js';
import { base58Encode, getTreasuryKeypair } from './keys.js';
import { walletConfig } from './config.js';
import type { Chain, ChainTx, ProgramWithdrawal, SignedTx, TxState } from './chain.js';
import { encodeAttestation } from '../finance/attestation.js';
import { attestationSigner } from '../finance/withdrawalProgram.js';

const VALID_BLOCKS = 150;
/** Test hooks (never set in normal operation). */
export const simControl = {
  dropBroadcasts: false,
  /** broadcast() returns this error string and lands nothing (a rejected preflight, e.g. ProgramFailedToComplete). */
  rejectBroadcasts: null as string | null,
  clockSkewSec: 0,
  /** The transaction lands, but the caller gets a timeout error (an RPC that died after accepting the bytes). */
  landThenTimeout: false,
  /** getState and nonce lookups throw (RPC outage). */
  stateCheckDown: false,
};
/** Simulated withdrawal program state (the on chain Config account): pause switch and per transaction cap. */
export const simProgram: { paused: boolean; maxPerTxRaw: bigint | null } = { paused: false, maxPerTxRaw: null };
const nowSec = () => Math.floor(Date.now() / 1000) + simControl.clockSkewSec;

function ed25519Sign(seed32: Uint8Array, msg: Buffer): Buffer {
  const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(seed32)]);
  return crypto.sign(null, msg, crypto.createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' }));
}

interface RawTransfer {
  v: 1;
  kind: 'sol' | 'spl' | 'memo' | 'proof' | 'roundtrip';
  /** kind 'proof': read only accounts and the MidEarth core instruction (null = Memo program fallback). */
  proof?: { readonly: string[]; call: { programId: string; data: string; readonly: string[] } | null };
  /** Withdrawal program release (doc 09). Same checks as programs/withdrawal `withdraw`, in the same order. */
  program?: { programId: string; config: string; requestId: string; expiry: number; authority: string; message: string; signature: string };
  from: string;          // owner wallet of the debited balance
  to: string;            // owner wallet of the credited balance
  mint: string | null;
  decimals: number;
  amount: string;
  fromTokenAccount: string | null;
  feePayer: string;
  memo: string;
  lastValidBlockHeight: number;
  /** Signature of the fee payer over the body (the transaction id). */
  signature: string;
}

export class SimChain implements Chain {
  readonly mode = 'sim' as const;
  constructor(readonly db: DB) {}

  // ------------------------------------------------------------------ balances
  private bal(owner: string, asset: string): bigint {
    const r = this.db.prepare('SELECT raw FROM sim_balances WHERE owner = ? AND asset = ?').get(owner, asset) as any;
    return r ? BigInt(r.raw) : 0n;
  }
  private setBal(owner: string, asset: string, raw: bigint) {
    this.db.prepare('INSERT INTO sim_balances (owner, asset, raw) VALUES (?, ?, ?) ON CONFLICT(owner, asset) DO UPDATE SET raw = excluded.raw').run(owner, asset, raw.toString());
  }
  async getSolBalance(address: string) {
    return this.bal(address, 'SOL');
  }
  async getTokenAccountBalance(tokenAccount: string) {
    const r = this.db.prepare('SELECT owner, asset FROM sim_token_accounts WHERE address = ?').get(tokenAccount) as any;
    return r ? this.bal(r.owner, r.asset) : null;
  }
  ata(owner: string, mint: string) {
    const a = getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true).toBase58();
    this.db.prepare('INSERT OR IGNORE INTO sim_token_accounts (address, owner, asset) VALUES (?, ?, ?)').run(a, owner, mint);
    return a;
  }
  async platformBalances(idleMint: string) {
    const treasury = getTreasuryKeypair().publicKey.toBase58();
    return { sol: this.bal(treasury, 'SOL'), idle: this.bal(treasury, idleMint) };
  }

  /** Dev faucet: mint `raw` of `asset` ('SOL' or a mint address) to any address with no transaction record. */
  faucet(address: string, asset: string, raw: bigint) {
    this.setBal(address, asset, this.bal(address, asset) + raw);
  }

  /** Simulate an outside wallet sending funds to `to` (a deposit address). Returns the transaction signature. */
  externalSend(p: { from: string; to: string; mint: string | null; decimals: number; amount: bigint }): string {
    const sig = base58Encode(crypto.randomBytes(64));
    this.record(
      { v: 1, kind: p.mint ? 'spl' : 'sol', from: p.from, to: p.to, mint: p.mint, decimals: p.decimals, amount: p.amount.toString(), fromTokenAccount: p.mint ? this.ata(p.from, p.mint) : null, feePayer: p.from, memo: '', lastValidBlockHeight: 0, signature: sig },
      true,
    );
    return sig;
  }

  // ------------------------------------------------------------------ transactions
  /** Applies a transfer and stores its normalised transaction. Idempotent per signature. */
  private record(t: RawTransfer, autoFund = false): void {
    dbtx(this.db, () => {
      if (this.db.prepare('SELECT 1 FROM sim_txs WHERE signature = ?').get(t.signature)) return;
      if (t.kind === 'proof') {
        // Stateless proof: no balance moves. The program call (or the memo fallback) is recorded as evidence.
        const blockTime = nowSec();
        const pr = t.proof!;
        // Like the RPC chain: the agent wallets are always in the transaction (compute budget accounts), plus the program's accounts.
        const ro = [...new Set([...pr.readonly, ...(pr.call?.readonly ?? [])])].filter((a) => a !== t.feePayer);
        const callAccounts = [...new Set(pr.call?.readonly ?? [])].filter((a) => a !== t.feePayer);
        const m: ChainTx = {
          signature: t.signature, slot: Math.floor(Date.now() / 400), blockTime, err: null, accountKeys: [t.feePayer, ...ro], preBalances: [], postBalances: [], preTokenBalances: [], postTokenBalances: [],
          memos: pr.call ? [] : [t.memo],
          programCalls: pr.call ? [{ programId: pr.call.programId, data: pr.call.data, accounts: [t.feePayer, ...callAccounts] }] : [],
        };
        this.db.prepare('INSERT INTO sim_txs (signature, body, block_time) VALUES (?, ?, ?)').run(t.signature, JSON.stringify(m), blockTime);
        return;
      }
      if (t.kind === 'roundtrip') {
        // Treasury -> agent -> treasury in one transaction: needs the treasury to hold the amount, every balance ends unchanged.
        const amount = BigInt(t.amount);
        const held = this.bal(t.from, t.mint!);
        if (held < amount) throw new Error(`insufficient simulated balance (${held} < ${amount})`);
        const blockTime = nowSec();
        const keys = [t.from, t.to, this.ata(t.from, t.mint!), this.ata(t.to, t.mint!)];
        const row = (i: number, owner: string, v: bigint) => ({ accountIndex: i, mint: t.mint!, owner, programId: TOKEN_PROGRAM_ID.toBase58(), amount: v.toString(), decimals: t.decimals });
        const agentBal = this.bal(t.to, t.mint!);
        const m: ChainTx = {
          signature: t.signature, slot: Math.floor(Date.now() / 400), blockTime, err: null, accountKeys: keys, preBalances: keys.map(() => 0), postBalances: keys.map(() => 0),
          preTokenBalances: [row(2, t.from, held), row(3, t.to, agentBal)], postTokenBalances: [row(2, t.from, held), row(3, t.to, agentBal)], memos: [t.memo],
        };
        this.db.prepare('INSERT INTO sim_txs (signature, body, block_time) VALUES (?, ?, ?)').run(t.signature, JSON.stringify(m), blockTime);
        return;
      }
      if (t.kind === 'memo') {
        // Memo program transaction: no balance moves, the payload is recorded as evidence.
        const blockTime = nowSec();
        const m: ChainTx = { signature: t.signature, slot: Math.floor(Date.now() / 400), blockTime, err: null, accountKeys: [t.feePayer], preBalances: [], postBalances: [], preTokenBalances: [], postTokenBalances: [], memos: [t.memo] };
        this.db.prepare('INSERT INTO sim_txs (signature, body, block_time) VALUES (?, ?, ?)').run(t.signature, JSON.stringify(m), blockTime);
        return;
      }
      const asset = t.mint ?? 'SOL';
      const amount = BigInt(t.amount);
      if (t.program) this.checkProgram(t, amount);
      const fromBal = this.bal(t.from, asset);
      if (fromBal < amount) {
        if (!autoFund) throw new Error(`insufficient simulated balance (${fromBal} < ${amount})`);
        this.setBal(t.from, asset, amount);
      }
      this.setBal(t.from, asset, this.bal(t.from, asset) - amount);
      this.setBal(t.to, asset, this.bal(t.to, asset) + amount);
      if (t.program) this.db.prepare('INSERT INTO sim_withdrawal_nonces (config, request_id, amount, recipient, signature) VALUES (?, ?, ?, ?, ?)').run(t.program.config, t.program.requestId, t.amount, t.to, t.signature);
      const slot = Math.floor(Date.now() / 400);
      const blockTime = nowSec();
      const keys: string[] = [t.from, t.to];
      const out: ChainTx = { signature: t.signature, slot, blockTime, err: null, accountKeys: keys, preBalances: [], postBalances: [], preTokenBalances: [], postTokenBalances: [] };
      if (!t.mint) {
        const fb = this.bal(t.from, 'SOL') + amount, tb = this.bal(t.to, 'SOL') - amount;
        out.preBalances = [Number(fb), Number(tb)];
        out.postBalances = [Number(fb - amount), Number(tb + amount)];
      } else {
        const fromTa = t.fromTokenAccount ?? this.ata(t.from, t.mint);
        const toTa = this.ata(t.to, t.mint);
        keys.push(fromTa, toTa);
        const fb = this.bal(t.from, t.mint) + amount, tb = this.bal(t.to, t.mint) - amount;
        const row = (i: number, owner: string, v: bigint) => ({ accountIndex: i, mint: t.mint!, owner, programId: TOKEN_PROGRAM_ID.toBase58(), amount: v.toString(), decimals: t.decimals });
        out.preBalances = keys.map(() => 0);
        out.postBalances = keys.map(() => 0);
        out.preTokenBalances = [row(2, t.from, fb), row(3, t.to, tb)];
        out.postTokenBalances = [row(2, t.from, fb - amount), row(3, t.to, tb + amount)];
      }
      this.db.prepare('INSERT INTO sim_txs (signature, body, block_time) VALUES (?, ?, ?)').run(t.signature, JSON.stringify(out), blockTime);
    });
  }

  /** Mirrors `withdraw` in programs/withdrawal: pause, amount, cap, expiry window, authority signature, exact message, nonce. */
  private checkProgram(t: RawTransfer, amount: bigint) {
    const g = t.program!;
    const now = nowSec();
    if (simProgram.paused) throw new Error('program error: Paused');
    if (amount <= 0n) throw new Error('program error: ZeroAmount');
    if (simProgram.maxPerTxRaw !== null && amount > simProgram.maxPerTxRaw) throw new Error('program error: ExceedsMaxPerTx');
    if (now > g.expiry) throw new Error('program error: AttestationExpired');
    if (g.expiry > now + 3600) throw new Error('program error: ExpiryTooFar');
    const authority = attestationSigner().publicKey;
    if (g.authority !== authority.toBase58()) throw new Error('program error: WrongAuthority');
    const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), authority.toBuffer()]);
    const message = Buffer.from(g.message, 'hex');
    const okSig = crypto.verify(null, message, crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' }), Buffer.from(g.signature, 'hex'));
    if (!okSig) throw new Error('program error: BadSignature');
    const expected = encodeAttestation({
      programId: new PublicKey(g.programId), config: new PublicKey(g.config), mint: new PublicKey(t.mint!), recipient: new PublicKey(t.to),
      amount, requestId: Buffer.from(g.requestId, 'hex'), expiry: g.expiry,
    });
    if (!expected.equals(message)) throw new Error('program error: AttestationMismatch');
    if (this.db.prepare('SELECT 1 FROM sim_withdrawal_nonces WHERE config = ? AND request_id = ?').get(g.config, g.requestId)) throw new Error('program error: NonceAlreadyUsed');
  }

  async buildProgramWithdrawal(p: ProgramWithdrawal): Promise<SignedTx> {
    const treasury = getTreasuryKeypair();
    const me = treasury.publicKey.toBase58();
    return this.sign(
      {
        v: 1, kind: 'spl', from: me, to: p.to, mint: p.mint, decimals: p.decimals, amount: p.amountRaw.toString(), fromTokenAccount: this.ata(me, p.mint),
        feePayer: me, memo: '', lastValidBlockHeight: nowSec() + VALID_BLOCKS,
        program: { programId: p.programId, config: p.config, requestId: Buffer.from(p.requestId).toString('hex'), expiry: p.expiry, authority: p.authority, message: p.message.toString('hex'), signature: Buffer.from(p.signature).toString('hex') },
      },
      [],
    );
  }

  async withdrawalNonceUsed(p: { programId: string; config: string; requestId: Uint8Array }): Promise<boolean> {
    if (simControl.stateCheckDown) throw new Error('simulated RPC outage');
    return !!this.db.prepare('SELECT 1 FROM sim_withdrawal_nonces WHERE config = ? AND request_id = ?').get(p.config, Buffer.from(p.requestId).toString('hex'));
  }

  async getFinalizedTransaction(signature: string): Promise<ChainTx | null> {
    const r = this.db.prepare('SELECT body FROM sim_txs WHERE signature = ?').get(signature) as any;
    return r ? (JSON.parse(r.body) as ChainTx) : null;
  }

  private sign(t: Omit<RawTransfer, 'signature'>, extraKeys: Keypair[]): SignedTx {
    const treasury = getTreasuryKeypair();
    const body = JSON.stringify(t);
    // The transaction id is the fee payer's signature; every other required signer signs the same bytes.
    const signature = base58Encode(ed25519Sign(treasury.secretKey.slice(0, 32), Buffer.from(body)));
    for (const k of extraKeys) ed25519Sign(k.secretKey.slice(0, 32), Buffer.from(body));
    const raw: RawTransfer = { ...t, signature };
    return { signature, rawB64: Buffer.from(JSON.stringify(raw)).toString('base64'), lastValidBlockHeight: t.lastValidBlockHeight };
  }

  async buildSweep(p: Parameters<Chain['buildSweep']>[0]): Promise<SignedTx> {
    const treasury = getTreasuryKeypair();
    const from = Keypair.fromSecretKey(p.fromSecret);
    return this.sign(
      { v: 1, kind: p.asset === 'SOL' ? 'sol' : 'spl', from: from.publicKey.toBase58(), to: treasury.publicKey.toBase58(), mint: p.mint, decimals: p.decimals, amount: p.amountRaw.toString(), fromTokenAccount: p.fromTokenAccount, feePayer: treasury.publicKey.toBase58(), memo: p.memo, lastValidBlockHeight: nowSec() + VALID_BLOCKS },
      [from],
    );
  }
  async buildPayout(p: Parameters<Chain['buildPayout']>[0]): Promise<SignedTx> {
    const treasury = getTreasuryKeypair();
    return this.sign(
      { v: 1, kind: 'spl', from: treasury.publicKey.toBase58(), to: p.to, mint: p.mint, decimals: p.decimals, amount: p.amountRaw.toString(), fromTokenAccount: this.ata(treasury.publicKey.toBase58(), p.mint), feePayer: treasury.publicKey.toBase58(), memo: p.memo, lastValidBlockHeight: nowSec() + VALID_BLOCKS },
      [],
    );
  }

  async buildRoundTrip(p: Parameters<Chain['buildRoundTrip']>[0]): Promise<SignedTx> {
    if (p.amountRaw <= 0n) throw new Error('round trip amount must be positive');
    const me = getTreasuryKeypair().publicKey.toBase58();
    const agent = Keypair.fromSecretKey(p.agentSecret);
    return this.sign(
      { v: 1, kind: 'roundtrip', from: me, to: agent.publicKey.toBase58(), mint: p.mint, decimals: p.decimals, amount: p.amountRaw.toString(), fromTokenAccount: this.ata(me, p.mint), feePayer: me, memo: p.memo, lastValidBlockHeight: nowSec() + VALID_BLOCKS },
      [agent],
    );
  }

  async buildMemo(p: Parameters<Chain['buildMemo']>[0]): Promise<SignedTx> {
    const treasury = getTreasuryKeypair();
    const me = treasury.publicKey.toBase58();
    // Mirror the packet limit: ~250 bytes of envelope plus the memo.
    if (250 + Buffer.byteLength(p.memo) > 1232) throw new Error('transaction too large for one packet (1232 bytes)');
    return this.sign({ v: 1, kind: 'memo', from: me, to: me, mint: null, decimals: 0, amount: '0', fromTokenAccount: null, feePayer: me, memo: p.memo, lastValidBlockHeight: nowSec() + VALID_BLOCKS }, []);
  }

  async buildProof(p: Parameters<Chain['buildProof']>[0]): Promise<SignedTx> {
    const me = getTreasuryKeypair().publicKey.toBase58();
    const call = p.call ? { programId: p.call.programId, data: p.call.data.toString('base64'), readonly: p.call.readonly } : null;
    // Mirror the packet limit: ~200 bytes of envelope, 32 bytes per read only account, plus the instruction data or the memo.
    const size = 200 + 32 * new Set([...p.readonly, ...(call?.readonly ?? [])]).size + (p.call ? p.call.data.length : Buffer.byteLength(p.memo));
    if (size > 1232) throw new Error('transaction too large for one packet (1232 bytes)');
    return this.sign({ v: 1, kind: 'proof', proof: { readonly: p.readonly, call }, from: me, to: me, mint: null, decimals: 0, amount: '0', fromTokenAccount: null, feePayer: me, memo: p.call ? '' : p.memo, lastValidBlockHeight: nowSec() + VALID_BLOCKS }, []);
  }

  async broadcast(rawB64: string): Promise<string | null> {
    if (simControl.rejectBroadcasts) return simControl.rejectBroadcasts;
    if (simControl.dropBroadcasts) return null; // the network swallowed it
    let t: RawTransfer;
    try {
      t = JSON.parse(Buffer.from(rawB64, 'base64').toString());
    } catch {
      return 'malformed transaction';
    }
    if (nowSec() > t.lastValidBlockHeight) return 'blockhash expired';
    try {
      this.record(t);
      return simControl.landThenTimeout ? 'request timed out' : null;
    } catch (e: any) {
      return String(e?.message ?? e);
    }
  }

  async getState(signature: string, lastValidBlockHeight: number): Promise<TxState> {
    if (simControl.stateCheckDown) throw new Error('simulated RPC outage');
    if (this.db.prepare('SELECT 1 FROM sim_txs WHERE signature = ?').get(signature)) return 'confirmed';
    return nowSec() > lastValidBlockHeight ? 'expired' : 'unknown';
  }
  async waitForState(signature: string, lastValidBlockHeight: number, ms: number): Promise<TxState> {
    const end = Date.now() + ms;
    for (;;) {
      const s = await this.getState(signature, lastValidBlockHeight);
      if (s !== 'unknown' || Date.now() >= end) return s;
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  async listIncoming(address: string, sinceBlockTime: number | null) {
    const rows = this.db.prepare('SELECT signature, body, block_time FROM sim_txs WHERE block_time >= ? ORDER BY block_time, rowid').all(sinceBlockTime ?? 0) as any[];
    const out: { signature: string; blockTime: number }[] = [];
    for (const r of rows) {
      const t = JSON.parse(r.body) as ChainTx;
      if (t.accountKeys.includes(address) || t.postTokenBalances.some((b) => b.owner === address)) out.push({ signature: r.signature, blockTime: r.block_time });
    }
    return out;
  }

  /** Test helper: the configured mint of an asset on this chain. */
  static mintOf(asset: 'IDLE' | 'USDC' | 'USDT'): string {
    return walletConfig().mints[asset].mint!;
  }
}
