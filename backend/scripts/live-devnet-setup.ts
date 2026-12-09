/**
 * Creates everything a LIVE server needs to run the payment protocol on Solana DEVNET, with throwaway keys only:
 *   master seed, treasury wallet, revenue wallet, a test IDLE mint, test IDLE for the treasury and for an outside "funder" wallet.
 * It funds the new wallets from FUNDING_KEYPAIR_FILE (a devnet only wallet) and writes the secrets to OUT_FILE (never printed).
 * Usage: FUNDING_KEYPAIR_FILE=... OUT_FILE=... npx tsx apps/server/scripts/live-devnet-setup.ts
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { Connection, Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID, MINT_SIZE, createInitializeMint2Instruction, createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction, getAssociatedTokenAddressSync, getMinimumBalanceForRentExemptMint,
} from '@solana/spl-token';

const RPC = 'https://api.devnet.solana.com';
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const DECIMALS = 6;
const UNIT = 10n ** BigInt(DECIMALS);
const keyFile = process.env.FUNDING_KEYPAIR_FILE!;
const outFile = process.env.OUT_FILE!;
if (!keyFile || !outFile) throw new Error('set FUNDING_KEYPAIR_FILE and OUT_FILE');
if (process.env.NODE_ENV === 'production') throw new Error('refusing to run with NODE_ENV=production');

const conn = new Connection(RPC, 'confirmed');
const kp = () => Keypair.generate();
const funding = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(keyFile, 'utf8'))));

async function main() {
  if ((await conn.getGenesisHash()) !== DEVNET_GENESIS) throw new Error('RPC is not devnet; refusing');
  const have = await conn.getBalance(funding.publicKey, 'confirmed');
  console.log(`funding wallet ${funding.publicKey.toBase58()} holds ${(have / LAMPORTS_PER_SOL).toFixed(3)} SOL`);
  const treasury = kp(), revenue = kp(), minter = kp(), funder = kp(), mint = kp();
  const seed = crypto.randomBytes(32).toString('hex');

  // gas: treasury pays memos and payouts; minter creates the mint and token accounts; funder sends test IDLE to the demo agent
  const give = (to: Keypair, sol: number) => SystemProgram.transfer({ fromPubkey: funding.publicKey, toPubkey: to.publicKey, lamports: Math.round(sol * LAMPORTS_PER_SOL) });
  const need = 0.08 + 0.04 + 0.03 + 0.01;
  if (have < need * LAMPORTS_PER_SOL) throw new Error(`funding wallet needs about ${need} SOL, has ${(have / LAMPORTS_PER_SOL).toFixed(3)}`);
  const s1 = await sendAndConfirmTransaction(conn, new Transaction().add(give(treasury, 0.08), give(minter, 0.04), give(funder, 0.03)), [funding]);
  console.log('funded wallets:', s1);

  const rent = await getMinimumBalanceForRentExemptMint(conn);
  const tAta = getAssociatedTokenAddressSync(mint.publicKey, treasury.publicKey, true);
  const fAta = getAssociatedTokenAddressSync(mint.publicKey, funder.publicKey);
  const tx = new Transaction().add(
    SystemProgram.createAccount({ fromPubkey: minter.publicKey, newAccountPubkey: mint.publicKey, lamports: rent, space: MINT_SIZE, programId: TOKEN_PROGRAM_ID }),
    createInitializeMint2Instruction(mint.publicKey, DECIMALS, minter.publicKey, null, TOKEN_PROGRAM_ID),
    createAssociatedTokenAccountIdempotentInstruction(minter.publicKey, tAta, treasury.publicKey, mint.publicKey),
    createAssociatedTokenAccountIdempotentInstruction(minter.publicKey, fAta, funder.publicKey, mint.publicKey),
    createMintToInstruction(mint.publicKey, tAta, minter.publicKey, 1_000_000n * UNIT),
    createMintToInstruction(mint.publicKey, fAta, minter.publicKey, 100_000n * UNIT),
  );
  const s2 = await sendAndConfirmTransaction(conn, tx, [minter, mint]);
  console.log('created test IDLE mint and minted:', s2);

  const env = [
    '# DEVNET ONLY. Paste these into the server environment. Never commit this file. Delete it afterwards.',
    'WALLET_MODE=devnet',
    `WALLET_MASTER_SEED=${seed}`,
    `TREASURY_WALLET_PRIVATE_KEY=${JSON.stringify(Array.from(treasury.secretKey))}`,
    `TREASURY_WALLET_ADDRESS=${treasury.publicKey.toBase58()}`,
    `ADMIN_WALLET_ADDRESS=${revenue.publicKey.toBase58()}`,
    `IDLE_MINT=${mint.publicKey.toBase58()}`,
    `IDLE_DECIMALS=${DECIMALS}`,
    '',
  ].join('\n');
  fs.writeFileSync(outFile, env, { mode: 0o600 });
  // the demo funder key (outside wallet that will send test IDLE to the demo agent) and the revenue key, kept for the owner
  fs.writeFileSync(outFile.replace(/\.env$/, '') + '-keys.json', JSON.stringify({ funder: Array.from(funder.secretKey), minter: Array.from(minter.secretKey), revenue: Array.from(revenue.secretKey), mint: mint.publicKey.toBase58(), decimals: DECIMALS }), { mode: 0o600 });
  console.log(JSON.stringify({
    treasury: treasury.publicKey.toBase58(), revenueWallet: revenue.publicKey.toBase58(), funder: funder.publicKey.toBase58(),
    mint: mint.publicKey.toBase58(), decimals: DECIMALS, treasuryIdle: '1,000,000', funderIdle: '100,000',
    left: `${((await conn.getBalance(funding.publicKey, 'confirmed')) / LAMPORTS_PER_SOL).toFixed(3)} SOL in the funding wallet`,
  }, null, 2));
}
main().catch((e) => { console.error('FAILED:', String(e?.message ?? e).slice(0, 400)); process.exit(1); });
