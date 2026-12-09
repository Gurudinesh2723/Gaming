/**
 * Real Solana chain (devnet or mainnet) over JSON-RPC via @solana/web3.js.
 *
 * Safety rules:
 *  - the RPC's genesis hash is checked against the configured cluster before the first call (a devnet RPC can never be
 *    used as mainnet or the reverse);
 *  - inbound deposits are read at `finalized` commitment, outbound transactions are tracked at `confirmed`;
 *  - transactions are signed first, the signed bytes and last valid block height are persisted by the caller, and only then
 *    broadcast. A transaction is only ever declared dead ('expired') once the chain is past its last valid block height.
 */
import {
  ComputeBudgetProgram, Ed25519Program, SYSVAR_INSTRUCTIONS_PUBKEY, Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction,
} from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createCloseAccountInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync, unpackMint,
} from '@solana/spl-token';
import { log } from '../util.js';
import { GENESIS, walletConfig } from './config.js';
import { getTreasuryKeypair, base58Encode } from './keys.js';
import crypto from 'node:crypto';
import type { Chain, ChainTx, ProgramWithdrawal, SignedTx, TokBal, TxState } from './chain.js';
import { nonceAddress } from '../finance/attestation.js';
import { midearthProgramId } from './midearthCore.js';

const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const memoIx = (memo: string, signer: PublicKey) => new TransactionInstruction({ keys: [{ pubkey: signer, isSigner: true, isWritable: false }], programId: MEMO_PROGRAM, data: Buffer.from(memo.slice(0, 600)) });

export class RpcChain implements Chain {
  private conn: Connection;
  private checked = false;
  constructor(readonly mode: 'devnet' | 'mainnet', private readonly rpcUrl: string) {
    // A hung request must never block a deposit forever (the per deposit lock is held while a call is in flight): every request
    // times out, and network level failures are retried a few times. HTTP 429 is retried by web3.js itself.
    const timedFetch = (async (input: any, init?: any) => {
      for (let i = 0; ; i++) {
        try { return await fetch(input, { ...init, signal: AbortSignal.timeout(20_000) }); } catch (e) {
          if (i >= 3) throw e;
          await new Promise((r) => setTimeout(r, 500 * 2 ** i));
        }
      }
    }) as typeof fetch;
    this.conn = new Connection(rpcUrl, { commitment: 'confirmed', disableRetryOnRateLimit: false, fetch: timedFetch });
  }

  private async guard() {
    if (this.checked) return;
    const g = await this.conn.getGenesisHash();
    // Test only: a local solana-test-validator has its own genesis. Allowed ONLY on devnet mode, with the explicit opt in, and only when
    // the RPC host is this machine, so a public or mainnet RPC can never skip the check.
    const localOk = this.mode === 'devnet' && process.env.WALLET_ALLOW_LOCALNET === '1' && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(this.rpcUrl);
    if (!localOk && g !== GENESIS[this.mode]) throw new Error(`RPC genesis hash ${g} does not match ${this.mode}; refusing to use it`);
    await this.checkIdleMint();
    this.checked = true;
  }

  /**
   * The IDLE mint must be a classic SPL Token mint with the configured decimals: deposits only count classic token program
   * transfers (deposits.ts) and every amount is scaled by IDLE_DECIMALS, so a Token-2022 mint would never credit and a decimals
   * mismatch would credit the wrong amount. Throws (nothing runs) on a mismatch; logs the mint and freeze authorities once.
   */
  async checkIdleMint() {
    const idle = walletConfig().mints.IDLE;
    if (!idle.mint) throw new Error('IDLE_MINT is not set');
    const mint = new PublicKey(idle.mint);
    const info = await this.conn.getAccountInfo(mint, 'confirmed');
    if (!info) throw new Error(`IDLE_MINT ${idle.mint} does not exist on ${this.mode}`);
    if (info.owner.equals(TOKEN_2022_PROGRAM_ID)) throw new Error(`IDLE_MINT ${idle.mint} is a Token-2022 mint; only classic SPL Token mints are supported`);
    if (!info.owner.equals(TOKEN_PROGRAM_ID)) throw new Error(`IDLE_MINT ${idle.mint} is not a token mint (owner ${info.owner.toBase58()})`);
    const m = unpackMint(mint, info, TOKEN_PROGRAM_ID);
    if (m.decimals !== idle.decimals) throw new Error(`IDLE_MINT has ${m.decimals} decimals but IDLE_DECIMALS is ${idle.decimals}`);
    const r = {
      mint: idle.mint, program: 'spl-token', decimals: m.decimals, supplyRaw: m.supply.toString(),
      mintAuthority: m.mintAuthority?.toBase58() ?? null, freezeAuthority: m.freezeAuthority?.toBase58() ?? null,
    };
    // A freeze authority can freeze the treasury's IDLE; a live mint authority can inflate supply. Both are worth knowing about.
    (r.freezeAuthority ? log.warn : log.info)('wallet.idle_mint', r);
    return r;
  }

  async getFinalizedTransaction(signature: string): Promise<ChainTx | null> {
    await this.guard();
    const t = await this.conn.getTransaction(signature, { commitment: 'finalized', maxSupportedTransactionVersion: 0 });
    if (!t) return null;
    const keys = t.transaction.message.getAccountKeys({ accountKeysFromLookups: t.meta?.loadedAddresses }).keySegments().flat().map((k) => k.toBase58());
    const tok = (rows: any[] | null | undefined): TokBal[] =>
      (rows ?? []).map((b) => ({ accountIndex: b.accountIndex, mint: b.mint, owner: b.owner ?? null, programId: b.programId ?? null, amount: b.uiTokenAmount.amount, decimals: b.uiTokenAmount.decimals }));
    // Memo program payloads (evidence). Works for legacy and v0 messages: `compiledInstructions` has the data decoded.
    const memos: string[] = [];
    const programCalls: { programId: string; data: string; accounts: string[] }[] = [];
    try {
      const core = midearthProgramId();
      for (const ci of (t.transaction.message as any).compiledInstructions ?? []) {
        const pid = keys[ci.programIdIndex];
        if (pid === MEMO_PROGRAM.toBase58()) memos.push(Buffer.from(ci.data).toString('utf8'));
        else if (core && pid === core) programCalls.push({ programId: pid, data: Buffer.from(ci.data).toString('base64'), accounts: (ci.accountKeyIndexes ?? []).map((i: number) => keys[i]) });
      }
    } catch { /* memos are evidence only: never fail a deposit read over them */ }
    return {
      signature,
      slot: t.slot,
      blockTime: t.blockTime ?? null,
      err: t.meta?.err ?? null,
      accountKeys: keys,
      preBalances: t.meta?.preBalances ?? [],
      postBalances: t.meta?.postBalances ?? [],
      preTokenBalances: tok(t.meta?.preTokenBalances),
      postTokenBalances: tok(t.meta?.postTokenBalances),
      memos,
      programCalls,
    };
  }

  async getSolBalance(address: string) {
    await this.guard();
    return BigInt(await this.conn.getBalance(new PublicKey(address), 'confirmed'));
  }
  async getTokenAccountBalance(tokenAccount: string) {
    await this.guard();
    try {
      return BigInt((await this.conn.getTokenAccountBalance(new PublicKey(tokenAccount), 'confirmed')).value.amount);
    } catch (e: any) {
      if (/could not find account|invalid param/i.test(String(e?.message))) return null;
      throw e;
    }
  }
  ata(owner: string, mint: string) {
    return getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true).toBase58();
  }
  async platformBalances(idleMint: string) {
    const treasury = getTreasuryKeypair().publicKey.toBase58();
    return { sol: await this.getSolBalance(treasury), idle: (await this.getTokenAccountBalance(this.ata(treasury, idleMint))) ?? 0n };
  }

  private async finish(tx: Transaction, signers: Keypair[], blockhash: string, lastValidBlockHeight: number): Promise<SignedTx> {
    tx.recentBlockhash = blockhash;
    tx.lastValidBlockHeight = lastValidBlockHeight;
    tx.sign(...signers);
    const sig = tx.signatures[0]?.signature;
    if (!sig) throw new Error('transaction was not signed');
    return { signature: base58Encode(sig), rawB64: tx.serialize().toString('base64'), lastValidBlockHeight };
  }

  async buildSweep(p: Parameters<Chain['buildSweep']>[0]): Promise<SignedTx> {
    await this.guard();
    const treasury = getTreasuryKeypair();
    const from = Keypair.fromSecretKey(p.fromSecret);
    const tx = new Transaction({ feePayer: treasury.publicKey });
    tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 })); // sweep: ATA create + transfer + a ~40k memo
    if (p.asset === 'SOL') {
      tx.add(SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: treasury.publicKey, lamports: p.amountRaw }));
    } else {
      const mint = new PublicKey(p.mint!);
      const dest = getAssociatedTokenAddressSync(mint, treasury.publicKey, true);
      tx.add(
        createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, dest, treasury.publicKey, mint),
        createTransferCheckedInstruction(new PublicKey(p.fromTokenAccount!), mint, dest, from.publicKey, p.amountRaw, p.decimals),
      );
    }
    tx.add(memoIx(p.memo, treasury.publicKey));
    const { blockhash, lastValidBlockHeight } = await this.conn.getLatestBlockhash('confirmed');
    return this.finish(tx, [treasury, from], blockhash, lastValidBlockHeight);
  }

  async buildPayout(p: Parameters<Chain['buildPayout']>[0]): Promise<SignedTx> {
    await this.guard();
    const treasury = getTreasuryKeypair();
    const mint = new PublicKey(p.mint);
    const to = new PublicKey(p.to);
    const src = getAssociatedTokenAddressSync(mint, treasury.publicKey, true);
    const dest = getAssociatedTokenAddressSync(mint, to, true);
    const tx = new Transaction({ feePayer: treasury.publicKey });
    tx.add(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }), // payout: ATA create + transfer + a ~40k memo
      createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, dest, to, mint),
      createTransferCheckedInstruction(src, mint, dest, treasury.publicKey, p.amountRaw, p.decimals),
      memoIx(p.memo, treasury.publicKey),
    );
    const { blockhash, lastValidBlockHeight } = await this.conn.getLatestBlockhash('confirmed');
    return this.finish(tx, [treasury], blockhash, lastValidBlockHeight);
  }

  async buildRoundTrip(p: Parameters<Chain['buildRoundTrip']>[0]): Promise<SignedTx> {
    await this.guard();
    if (p.amountRaw <= 0n) throw new Error('round trip amount must be positive');
    const treasury = getTreasuryKeypair();
    const agent = Keypair.fromSecretKey(p.agentSecret);
    const mint = new PublicKey(p.mint);
    const treasuryAta = getAssociatedTokenAddressSync(mint, treasury.publicKey, true);
    const agentAta = getAssociatedTokenAddressSync(mint, agent.publicKey, true);
    // Checked on every (re)build: a token account the agent's own deposit opened stays open (it may hold an unswept deposit). Only an
    // account this transaction opens is closed again. If a deposit lands in between, the close fails and the whole transaction with
    // it (nothing moves); the outbox signs a fresh one.
    const existed = (await this.conn.getAccountInfo(agentAta, 'confirmed')) !== null;
    const tx = new Transaction({ feePayer: treasury.publicKey });
    tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 })); // ATA create + 2 transfers + close + a ~40k memo
    if (!existed) tx.add(createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, agentAta, agent.publicKey, mint));
    tx.add(
      createTransferCheckedInstruction(treasuryAta, mint, agentAta, treasury.publicKey, p.amountRaw, p.decimals),
      createTransferCheckedInstruction(agentAta, mint, treasuryAta, agent.publicKey, p.amountRaw, p.decimals),
    );
    if (!existed) tx.add(createCloseAccountInstruction(agentAta, treasury.publicKey, agent.publicKey));
    tx.add(memoIx(p.memo, treasury.publicKey));
    const { blockhash, lastValidBlockHeight } = await this.conn.getLatestBlockhash('confirmed');
    return this.finish(tx, [treasury, agent], blockhash, lastValidBlockHeight);
  }

  /**
   * Withdrawal program path. Layout matches programs/withdrawal: the Ed25519Program instruction is IMMEDIATELY before
   * `withdraw`. The treasury is the relayer (fee payer, pays the nonce rent). Account order is the `Withdraw` struct order.
   */
  async buildProgramWithdrawal(p: ProgramWithdrawal): Promise<SignedTx> {
    await this.guard();
    const treasury = getTreasuryKeypair();
    const programId = new PublicKey(p.programId);
    const mint = new PublicKey(p.mint);
    const to = new PublicKey(p.to);
    const dest = getAssociatedTokenAddressSync(mint, to, true);
    const disc = crypto.createHash('sha256').update('global:withdraw').digest().subarray(0, 8);
    const amount = Buffer.alloc(8); amount.writeBigUInt64LE(p.amountRaw);
    const expiry = Buffer.alloc(8); expiry.writeBigInt64LE(BigInt(p.expiry));
    const withdraw = new TransactionInstruction({
      programId,
      data: Buffer.concat([disc, Buffer.from(p.requestId), amount, expiry]),
      keys: [
        { pubkey: treasury.publicKey, isSigner: true, isWritable: true },
        { pubkey: new PublicKey(p.configAdmin), isSigner: false, isWritable: false },
        { pubkey: new PublicKey(p.config), isSigner: false, isWritable: true },
        { pubkey: mint, isSigner: false, isWritable: false },
        { pubkey: new PublicKey(p.vault), isSigner: false, isWritable: true },
        { pubkey: to, isSigner: false, isWritable: false },
        { pubkey: dest, isSigner: false, isWritable: true },
        { pubkey: nonceAddress(programId, new PublicKey(p.config), p.requestId), isSigner: false, isWritable: true },
        { pubkey: SYSVAR_INSTRUCTIONS_PUBKEY, isSigner: false, isWritable: false },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
    });
    const edIx = Ed25519Program.createInstructionWithPublicKey({ publicKey: new PublicKey(p.authority).toBytes(), message: p.message, signature: p.signature });
    const tx = new Transaction({ feePayer: treasury.publicKey });
    tx.add(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }),
      createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, dest, to, mint),
      edIx,
      withdraw,
    );
    const { blockhash, lastValidBlockHeight } = await this.conn.getLatestBlockhash('confirmed');
    return this.finish(tx, [treasury], blockhash, lastValidBlockHeight);
  }

  async withdrawalNonceUsed(p: { programId: string; config: string; requestId: Uint8Array }): Promise<boolean> {
    await this.guard();
    const addr = nonceAddress(new PublicKey(p.programId), new PublicKey(p.config), p.requestId);
    return (await this.conn.getAccountInfo(addr, 'confirmed')) !== null;
  }

  async buildMemo(p: Parameters<Chain['buildMemo']>[0]): Promise<SignedTx> {
    await this.guard();
    const treasury = getTreasuryKeypair();
    const tx = new Transaction({ feePayer: treasury.publicKey });
    // The Memo program alone burns ~40k compute units for a short memo and ~4k more per batched entry (measured on devnet: 70 chars = 40k,
    // 10 entries = 83k). A 30k cap made every memo fail preflight with ProgramFailedToComplete. No priority fee is paid, so a roomy cap is free.
    tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }), memoIx(p.memo, treasury.publicKey));
    const { blockhash, lastValidBlockHeight } = await this.conn.getLatestBlockhash('confirmed');
    const signed = await this.finish(tx, [treasury], blockhash, lastValidBlockHeight);
    if (Buffer.from(signed.rawB64, 'base64').length > 1232) throw new Error('transaction too large for one packet (1232 bytes)');
    return signed;
  }

  async buildProof(p: Parameters<Chain['buildProof']>[0]): Promise<SignedTx> {
    await this.guard();
    const treasury = getTreasuryKeypair();
    const ro = [...new Set(p.readonly)].filter((a) => a !== treasury.publicKey.toBase58()).map((a) => ({ pubkey: new PublicKey(a), isSigner: false, isWritable: false }));
    const tx = new Transaction({ feePayer: treasury.publicKey });
    // Reference build_stateless_proof_transaction: the agent wallets ride on the compute budget instruction as read only accounts in
    // EVERY case (so a withdrawal decision, whose program accounts are only the authority, is still indexed on the requester's page).
    const cb = ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 });
    tx.add(new TransactionInstruction({ programId: cb.programId, data: cb.data, keys: ro }));
    if (p.call) {
      // Then the MidEarth core instruction with the treasury as the only signer. No Memo instruction.
      tx.add(new TransactionInstruction({
        programId: new PublicKey(p.call.programId),
        keys: [{ pubkey: treasury.publicKey, isSigner: true, isWritable: true }, ...p.call.readonly.filter((a) => a !== treasury.publicKey.toBase58()).map((a) => ({ pubkey: new PublicKey(a), isSigner: false, isWritable: false }))],
        data: p.call.data,
      }));
    } else {
      tx.add(memoIx(p.memo, treasury.publicKey)); // Memo fallback
    }
    const { blockhash, lastValidBlockHeight } = await this.conn.getLatestBlockhash('confirmed');
    const signed = await this.finish(tx, [treasury], blockhash, lastValidBlockHeight);
    if (Buffer.from(signed.rawB64, 'base64').length > 1232) throw new Error('transaction too large for one packet (1232 bytes)');
    return signed;
  }

  async broadcast(rawB64: string): Promise<string | null> {
    try {
      await this.guard();
      await this.conn.sendRawTransaction(Buffer.from(rawB64, 'base64'), { skipPreflight: false, maxRetries: 3 });
      return null;
    } catch (e: any) {
      const m = String(e?.message ?? e);
      // Re-sending bytes that already landed is not an error.
      return /already been processed/i.test(m) ? null : m.slice(0, 300);
    }
  }

  async getState(signature: string, lastValidBlockHeight: number): Promise<TxState> {
    await this.guard();
    const { value } = await this.conn.getSignatureStatuses([signature], { searchTransactionHistory: true });
    const s = value[0];
    if (s) {
      if (s.err) return 'failed';
      if (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized') return 'confirmed';
    }
    // Only declare it dead once the chain is provably past its last valid block height.
    return (await this.conn.getBlockHeight('confirmed')) > lastValidBlockHeight ? (s ? 'unknown' : 'expired') : 'unknown';
  }
  async waitForState(signature: string, lastValidBlockHeight: number, ms: number): Promise<TxState> {
    const end = Date.now() + ms;
    for (;;) {
      let s: TxState = 'unknown';
      try {
        s = await this.getState(signature, lastValidBlockHeight);
      } catch {
        /* transient RPC error: keep waiting */
      }
      if (s !== 'unknown' || Date.now() >= end) return s;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  /**
   * Successful incoming signatures for a deposit wallet. A plain SPL transfer into an EXISTING associated token account does not
   * list the owner wallet among the transaction's accounts, so `getSignaturesForAddress(wallet)` alone misses it. The wallet's
   * token accounts for every supported mint are scanned as well and the results merged by signature.
   */
  async listIncoming(address: string, sinceBlockTime: number | null) {
    await this.guard();
    const targets = new Set<string>([address]);
    for (const m of Object.values(walletConfig().mints)) if (m.mint) targets.add(this.ata(address, m.mint));
    const seen = new Map<string, { signature: string; blockTime: number }>();
    for (const target of targets) {
      let before: string | undefined;
      for (let page = 0; page < 5; page++) {
        const rows = await this.conn.getSignaturesForAddress(new PublicKey(target), { limit: 100, before }, 'finalized');
        if (!rows.length) break;
        let reachedOld = false;
        for (const r of rows) {
          if (r.blockTime && sinceBlockTime && r.blockTime < sinceBlockTime) { reachedOld = true; continue; }
          if (!r.err && r.blockTime) seen.set(r.signature, { signature: r.signature, blockTime: r.blockTime });
        }
        if (reachedOld || rows.length < 100) break;
        before = rows[rows.length - 1].signature;
      }
    }
    return [...seen.values()].sort((a, b) => a.blockTime - b.blockTime);
  }
}

export { TOKEN_PROGRAM_ID };
