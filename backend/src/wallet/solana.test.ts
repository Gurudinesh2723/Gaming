/** RpcChain fixes with a stubbed connection (no network): token account scanning and memo extraction. */
import { describe, expect, it } from 'vitest';
import { Keypair, PublicKey, Transaction, TransactionInstruction, SystemProgram } from '@solana/web3.js';
import { MintLayout, MINT_SIZE, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { RpcChain } from './solana.js';
import { walletConfig } from './config.js';

const MEMO = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const rpcWith = (conn: any) => {
  const rpc = new RpcChain('devnet', 'http://127.0.0.1:1');
  (rpc as any).checked = true;
  (rpc as any).conn = conn;
  return rpc;
};

describe('RpcChain listIncoming', () => {
  it('also scans the wallet token accounts, because a transfer into an existing token account does not list the wallet', async () => {
    const wallet = Keypair.generate().publicKey.toBase58();
    const mint = walletConfig().mints.IDLE.mint!;
    const rpc = rpcWith({});
    const ata = rpc.ata(wallet, mint);
    const asked: string[] = [];
    (rpc as any).conn = {
      getSignaturesForAddress: async (a: PublicKey) => {
        asked.push(a.toBase58());
        if (a.toBase58() === ata) return [{ signature: 'sigB', blockTime: 200, err: null }, { signature: 'sigFail', blockTime: 150, err: { InstructionError: [0, 'x'] } }];
        if (a.toBase58() === wallet) return [{ signature: 'sigA', blockTime: 100, err: null }, { signature: 'sigB', blockTime: 200, err: null }];
        return [];
      },
    };
    const out = await rpc.listIncoming(wallet, null);
    expect(asked).toContain(wallet);
    expect(asked).toContain(ata);
    expect(out.map((o) => o.signature)).toEqual(['sigA', 'sigB']); // merged, de duplicated, failed skipped, oldest first
  });
});

describe('RpcChain getFinalizedTransaction memos', () => {
  it('returns the memo program payloads of a legacy transaction', async () => {
    const payer = Keypair.generate();
    const tx = new Transaction({ feePayer: payer.publicKey });
    tx.add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 }));
    tx.add(new TransactionInstruction({ keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: false }], programId: MEMO, data: Buffer.from('ME_STATELESS:ENTRY_FEE:match:1:abc:50.000000IDLE:0123456789ab') }));
    tx.recentBlockhash = Keypair.generate().publicKey.toBase58();
    const msg = tx.compileMessage();
    const rpc = rpcWith({
      getTransaction: async () => ({ slot: 5, blockTime: 9, transaction: { message: msg }, meta: { err: null, preBalances: [], postBalances: [], preTokenBalances: [], postTokenBalances: [], loadedAddresses: undefined } }),
    });
    const t = await rpc.getFinalizedTransaction('sig');
    expect(t?.memos).toEqual(['ME_STATELESS:ENTRY_FEE:match:1:abc:50.000000IDLE:0123456789ab']);
  });
});

describe('RpcChain IDLE mint check', () => {
  const mintData = (decimals: number, freeze: PublicKey | null) => {
    const b = Buffer.alloc(MINT_SIZE);
    const auth = Keypair.generate().publicKey;
    MintLayout.encode({ mintAuthorityOption: 1, mintAuthority: auth, supply: 5n, decimals, isInitialized: true, freezeAuthorityOption: freeze ? 1 : 0, freezeAuthority: freeze ?? PublicKey.default }, b);
    return b;
  };
  const withAccount = (acct: any) => rpcWith({ getAccountInfo: async () => acct });
  const dec = walletConfig().mints.IDLE.decimals;

  it('accepts a classic SPL mint with the configured decimals and reports its authorities', async () => {
    const freeze = Keypair.generate().publicKey;
    const r = await withAccount({ owner: TOKEN_PROGRAM_ID, data: mintData(dec, freeze), lamports: 1, executable: false }).checkIdleMint();
    expect(r.decimals).toBe(dec);
    expect(r.freezeAuthority).toBe(freeze.toBase58());
    expect(r.mintAuthority).toBeTruthy();
  });
  it('refuses a Token-2022 mint, a non mint, a missing mint and a decimals mismatch', async () => {
    await expect(withAccount({ owner: TOKEN_2022_PROGRAM_ID, data: mintData(dec, null), lamports: 1, executable: false }).checkIdleMint()).rejects.toThrow(/Token-2022/);
    await expect(withAccount({ owner: SystemProgram.programId, data: Buffer.alloc(0), lamports: 1, executable: false }).checkIdleMint()).rejects.toThrow(/not a token mint/);
    await expect(withAccount(null).checkIdleMint()).rejects.toThrow(/does not exist/);
    await expect(withAccount({ owner: TOKEN_PROGRAM_ID, data: mintData(dec === 6 ? 9 : 6, null), lamports: 1, executable: false }).checkIdleMint()).rejects.toThrow(/decimals/);
  });
});

describe('RpcChain buildRoundTrip (idlegames winRoundTrip)', () => {
  const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
  const build = async (existed: boolean) => {
    const agent = Keypair.generate();
    const rpc = rpcWith({
      getAccountInfo: async () => (existed ? { owner: TOKEN_PROGRAM_ID, data: Buffer.alloc(165), lamports: 1, executable: false } : null),
      getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1234 }),
    });
    const c = walletConfig().mints.IDLE;
    const s = await rpc.buildRoundTrip({ agentSecret: agent.secretKey, mint: c.mint!, decimals: c.decimals, amountRaw: 5n * 10n ** BigInt(c.decimals), memo: 'ME_STATELESS:test' });
    const tx = Transaction.from(Buffer.from(s.rawB64, 'base64'));
    return { tx, agent, s, programs: tx.instructions.map((i) => i.programId.toBase58()) };
  };

  it('opens the agent token account, pays in, pays back and closes it again, signed by treasury and agent', async () => {
    const { tx, agent, s, programs } = await build(false);
    const T = TOKEN_PROGRAM_ID.toBase58();
    expect(programs.slice(1)).toEqual([ATA_PROGRAM, T, T, T, MEMO.toBase58()]);
    expect(tx.verifySignatures()).toBe(true);
    expect(tx.signatures.map((x) => x.publicKey.toBase58())).toContain(agent.publicKey.toBase58());
    expect(s.lastValidBlockHeight).toBe(1234);
  });

  it('leaves an existing token account open (it may hold an unswept deposit)', async () => {
    const { programs } = await build(true);
    const T = TOKEN_PROGRAM_ID.toBase58();
    expect(programs.slice(1)).toEqual([T, T, MEMO.toBase58()]);
  });
});
