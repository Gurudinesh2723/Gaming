// Full on-chain security tests against a LOCAL solana-test-validator with the program preloaded.
// Runs in CI on Linux (finance-chain-tests) via scripts/test-local.sh. Not runnable on the Windows dev machine (no SBF toolchain).
// Refuses to run against anything but localhost. Throwaway keypairs only.
import { beforeAll, describe, expect, it, vi } from 'vitest';

// Every test sends and confirms real transactions on a local validator: seconds each on a CI runner, so the 5 s default is too tight.
vi.setConfig({ testTimeout: 60_000 });
import crypto from 'node:crypto';
import {
  Connection, Keypair, PublicKey, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY, Transaction, TransactionInstruction, LAMPORTS_PER_SOL,
} from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, createMint, createAssociatedTokenAccount, getAssociatedTokenAddressSync, mintTo, getAccount } from '@solana/spl-token';
import { configAddress, nonceAddress, signAttestation, signerFromSeed } from '../../../src/finance/attestation';

const RPC = process.env.WITHDRAWAL_RPC ?? '';
const PROGRAM_ID = new PublicKey(process.env.WITHDRAWAL_PROGRAM_ID ?? '11111111111111111111111111111111');
const local = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(RPC);
const d = local ? describe : describe.skip;

const disc = (name: string) => crypto.createHash('sha256').update(`global:${name}`).digest().subarray(0, 8);
const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
const i64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
const DEC = 6;
const CAP = 1_000n * 10n ** BigInt(DEC);

d('withdrawal program (local validator)', () => {
  const conn = new Connection(RPC || 'http://127.0.0.1:8899', 'confirmed');
  const admin = Keypair.generate();
  const relayer = Keypair.generate();
  const user = Keypair.generate();
  const authority = signerFromSeed(crypto.randomBytes(32));
  let mint: PublicKey, otherMint: PublicKey, config: PublicKey, vault: PublicKey, userAta: PublicKey, otherUserAta: PublicKey;

  const send = async (ixs: TransactionInstruction[], signers: Keypair[]) => {
    const tx = new Transaction().add(...ixs);
    return conn.sendTransaction(tx, signers, { skipPreflight: false }).then((s) => conn.confirmTransaction(s, 'confirmed'));
  };
  const expectFail = async (p: Promise<unknown>, re?: RegExp) => {
    let msg = '';
    try { await p; } catch (e: any) { msg = String(e?.message ?? e) + JSON.stringify(e?.logs ?? ''); }
    expect(msg, 'transaction should have failed').not.toBe('');
    if (re) expect(msg).toMatch(re);
  };

  const withdrawIx = (o: { requestId: Buffer; amount: bigint; expiry: number; recipient?: PublicKey; recipientAta?: PublicKey; mintKey?: PublicKey }) =>
    new TransactionInstruction({
      programId: PROGRAM_ID,
      data: Buffer.concat([disc('withdraw'), o.requestId, u64(o.amount), i64(o.expiry)]),
      keys: [
        { pubkey: relayer.publicKey, isSigner: true, isWritable: true },
        { pubkey: admin.publicKey, isSigner: false, isWritable: false },
        { pubkey: config, isSigner: false, isWritable: true },
        { pubkey: o.mintKey ?? mint, isSigner: false, isWritable: false },
        { pubkey: vault, isSigner: false, isWritable: true },
        { pubkey: o.recipient ?? user.publicKey, isSigner: false, isWritable: false },
        { pubkey: o.recipientAta ?? userAta, isSigner: false, isWritable: true },
        { pubkey: nonceAddress(PROGRAM_ID, config, o.requestId), isSigner: false, isWritable: true },
        { pubkey: SYSVAR_INSTRUCTIONS_PUBKEY, isSigner: false, isWritable: false },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
    });
  const rid = () => crypto.randomBytes(16);
  const now = () => Math.floor(Date.now() / 1000);
  /** Sign for `signedAs` params but submit `submit` params, to test mismatches. */
  async function attempt(submit: { requestId?: Buffer; amount?: bigint; expiry?: number; recipient?: PublicKey; recipientAta?: PublicKey; mintKey?: PublicKey } = {}, signed: Partial<{ amount: bigint; mint: PublicKey; recipient: PublicKey; requestId: Buffer; expiry: number }> = {}, signer = authority) {
    const requestId = submit.requestId ?? rid();
    const amount = submit.amount ?? 10n * 10n ** BigInt(DEC);
    const expiry = submit.expiry ?? now() + 300;
    const att = await signAttestation(signer, {
      programId: PROGRAM_ID, config, mint: signed.mint ?? submit.mintKey ?? mint, recipient: signed.recipient ?? submit.recipient ?? user.publicKey,
      amount: signed.amount ?? amount, requestId: signed.requestId ?? requestId, expiry: signed.expiry ?? expiry,
    }, expiry > now() ? now() : expiry - 1);
    return send([att.ed25519Instruction, withdrawIx({ requestId, amount, expiry, recipient: submit.recipient, recipientAta: submit.recipientAta, mintKey: submit.mintKey })], [relayer]);
  }

  beforeAll(async () => {
    for (const k of [admin, relayer]) await conn.confirmTransaction(await conn.requestAirdrop(k.publicKey, 5 * LAMPORTS_PER_SOL), 'confirmed');
    mint = await createMint(conn, admin, admin.publicKey, null, DEC);
    otherMint = await createMint(conn, admin, admin.publicKey, null, DEC);
    config = configAddress(PROGRAM_ID, mint, admin.publicKey);
    // vault: ATA owned by the config PDA
    vault = getAssociatedTokenAddressSync(mint, config, true);
    await createAssociatedTokenAccount(conn, admin, mint, config, undefined, undefined, undefined, true);
    await mintTo(conn, admin, mint, vault, admin, 100_000n * 10n ** BigInt(DEC));
    userAta = await createAssociatedTokenAccount(conn, admin, mint, user.publicKey);
    otherUserAta = await createAssociatedTokenAccount(conn, admin, otherMint, user.publicKey);
    await send([new TransactionInstruction({
      programId: PROGRAM_ID, data: Buffer.concat([disc('initialize'), authority.publicKey.toBuffer(), u64(CAP)]),
      keys: [
        { pubkey: admin.publicKey, isSigner: true, isWritable: true }, { pubkey: mint, isSigner: false, isWritable: false },
        { pubkey: config, isSigner: false, isWritable: true }, { pubkey: vault, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
    })], [admin]);
  }, 120_000);

  const bal = async (a: PublicKey) => (await getAccount(conn, a)).amount;
  const setPaused = (p: boolean, who = admin) => send([new TransactionInstruction({
    programId: PROGRAM_ID, data: Buffer.concat([disc('set_paused'), Buffer.from([p ? 1 : 0])]),
    keys: [
      { pubkey: who.publicKey, isSigner: true, isWritable: false }, { pubkey: admin.publicKey, isSigner: false, isWritable: false },
      { pubkey: config, isSigner: false, isWritable: true },
    ],
  })], [who]);

  it('pays out with a valid attestation', async () => {
    const before = await bal(userAta);
    await attempt({ amount: 10n * 10n ** BigInt(DEC) });
    expect((await bal(userAta)) - before).toBe(10n * 10n ** BigInt(DEC));
  });
  it('rejects a forged signature (valid pubkey, garbage signature; the runtime precompile fails)', async () => {
    const requestId = rid(); const expiry = now() + 300;
    const att = await signAttestation(authority, { programId: PROGRAM_ID, config, mint, recipient: user.publicKey, amount: 5n, requestId, expiry });
    const data = Buffer.from(att.ed25519Instruction.data);
    data[48] ^= 0xff; // corrupt the signature bytes
    const bad = new TransactionInstruction({ programId: att.ed25519Instruction.programId, keys: [], data });
    await expectFail(send([bad, withdrawIx({ requestId, amount: 5n, expiry })], [relayer]));
  });
  it('rejects an attestation signed by a non-authority key', async () => {
    await expectFail(attempt({}, {}, signerFromSeed(crypto.randomBytes(32))), /WrongAuthority|0x17/);
  });
  it('rejects a wrong amount (signed 10, submitted 11)', async () => {
    await expectFail(attempt({ amount: 11n * 10n ** BigInt(DEC) }, { amount: 10n * 10n ** BigInt(DEC) }));
  });
  it('rejects a wrong mint (signed for the real mint, submitted for another)', async () => {
    await expectFail(attempt({ mintKey: otherMint, recipientAta: otherUserAta }, { mint }));
  });
  it('rejects a wrong recipient (signed for user, paid to attacker)', async () => {
    const attacker = Keypair.generate();
    const atkAta = await createAssociatedTokenAccount(conn, admin, mint, attacker.publicKey);
    await expectFail(attempt({ recipient: attacker.publicKey, recipientAta: atkAta }, { recipient: user.publicKey }));
  });
  it('rejects a token account not owned by the recipient wallet', async () => {
    const attacker = Keypair.generate();
    const atkAta = await createAssociatedTokenAccount(conn, admin, mint, attacker.publicKey);
    await expectFail(attempt({ recipientAta: atkAta }));
  });
  it('rejects a replay of the same request id', async () => {
    const requestId = rid();
    const before = await bal(userAta);
    await attempt({ requestId });
    const paid = await bal(userAta);
    expect(paid - before).toBe(10n * 10n ** BigInt(DEC));
    // A byte identical resend would be dropped by the runtime's duplicate filter and prove nothing. Re sign with a different
    // expiry so it is a brand new, validly signed transaction: only the nonce PDA (init on an existing account) can stop it.
    await expectFail(attempt({ requestId, expiry: now() + 299 }), /already in use|custom program error|0x0/);
    expect(await bal(userAta)).toBe(paid); // nothing paid twice
  });
  it('rejects an expired attestation', async () => {
    await expectFail(attempt({ expiry: now() - 5 }));
  });
  it('rejects over the per tx cap', async () => {
    await expectFail(attempt({ amount: CAP + 1n }));
  });
  it('rejects while paused, and works again after unpause', async () => {
    await setPaused(true);
    await expectFail(attempt());
    await setPaused(false);
    await attempt();
  });
  it('rejects pause by a non-admin', async () => {
    await expectFail(setPaused(true, relayer));
  });
  it('rejects a missing ed25519 instruction', async () => {
    const requestId = rid();
    await expectFail(send([withdrawIx({ requestId, amount: 1n, expiry: now() + 300 })], [relayer]));
  });
});
