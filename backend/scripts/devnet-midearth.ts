/**
 * DEVNET CHECK of the MidEarth core program proofs (throwaway keys only). Run: `npx tsx apps/server/scripts/devnet-midearth.ts`
 *
 * Sends, through the REAL server code path (RpcChain.buildProof, broadcast, getState, getFinalizedTransaction), to the deployed
 * midearth_core program (MIDEARTH_PROGRAM_ID, default 5sKg9Am8KvPFbwCuktC5TGCcCLUZYaTQa4JX9iQxHCqg) on public devnet:
 *   1  transfer_settlement         ENTRY_FEE    agent wallet -> treasury
 *   2  batch_transfer_settlement   PRIZE_PAYOUT treasury -> two agent wallets
 *   3  admin_approve_withdrawal    ticket, requester, amount
 *   4  admin_reject_withdrawal     requester, amount, fixed reason
 * and checks each one landed without error, logged the MidEarth lines, lists the agent wallet as an account, and decodes back to
 * exactly what was sent. Moves no tokens; costs about 0.00002 SOL of fees.
 *
 * Environment (optional): E2E_RPC_URL (devnet RPC), E2E_FUNDING_KEYPAIR (JSON secret key array of a DEVNET ONLY wallet that pays
 * the throwaway treasury instead of the RPC airdrop; never printed).
 * E2E_LOCAL=1 with a localhost E2E_RPC_URL: a local solana-test-validator that has the program loaded at the same address
 * (`solana program dump <id> deployed.so -u devnet`, then `solana-test-validator --bpf-program <id> deployed.so`).
 */
import crypto from 'node:crypto';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';

const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const E = process.env;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
if (E.NODE_ENV === 'production') throw new Error('refusing to run with NODE_ENV=production');
const RPC = E.E2E_RPC_URL?.trim() || 'https://api.devnet.solana.com';
if (/mainnet/i.test(RPC)) throw new Error('refusing an RPC url that mentions mainnet');
const LOCAL = E.E2E_LOCAL === '1';
if (LOCAL && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(RPC)) throw new Error('E2E_LOCAL needs a localhost E2E_RPC_URL');
if (LOCAL) E.WALLET_ALLOW_LOCALNET = '1';

const treasury = Keypair.generate();
const agents = [Keypair.generate().publicKey.toBase58(), Keypair.generate().publicKey.toBase58()];
const mint = Keypair.generate().publicKey.toBase58(); // the program only records the mint; no token moves
E.WALLET_MODE = 'devnet';
E.SOLANA_RPC_URL = RPC;
E.WALLET_MASTER_SEED = crypto.randomBytes(32).toString('hex');
E.TREASURY_WALLET_PRIVATE_KEY = JSON.stringify(Array.from(treasury.secretKey));
E.TREASURY_WALLET_ADDRESS = treasury.publicKey.toBase58();
E.ADMIN_WALLET_ADDRESS = Keypair.generate().publicKey.toBase58();
E.IDLE_MINT = mint;
E.IDLE_DECIMALS = '9';

async function main() {
  const conn = new Connection(RPC, 'confirmed');
  if (!LOCAL && (await conn.getGenesisHash()) !== DEVNET_GENESIS) throw new Error('RPC is not devnet; refusing');
  const { RpcChain } = await import('../src/wallet/solana.js');
  const core = await import('../src/wallet/midearthCore.js');
  const programId = core.midearthProgramId();
  if (!programId) throw new Error('MIDEARTH_PROGRAM_ID is off');
  const info = await conn.getAccountInfo(new PublicKey(programId));
  if (!info?.executable) throw new Error(`program ${programId} is not deployed on devnet`);
  console.log(`program ${programId} executable on ${LOCAL ? 'the local validator' : 'devnet'}; treasury ${treasury.publicKey.toBase58()}`);

  // Fund the throwaway treasury with a little SOL for fees.
  const need = 0.01 * LAMPORTS_PER_SOL;
  if (E.E2E_FUNDING_KEYPAIR?.trim()) {
    const from = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(E.E2E_FUNDING_KEYPAIR)));
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: treasury.publicKey, lamports: need }));
    await conn.sendTransaction(tx, [from]).then((s) => conn.confirmTransaction(s, 'confirmed'));
  } else {
    let ok = false;
    for (let i = 0; i < 5 && !ok; i++) {
      try {
        const s = await conn.requestAirdrop(treasury.publicKey, 0.05 * LAMPORTS_PER_SOL);
        await conn.confirmTransaction(s, 'confirmed');
        ok = true;
      } catch (e) {
        console.log(`airdrop attempt ${i + 1} failed: ${String((e as Error).message).slice(0, 120)}`);
        await sleep(3000 * (i + 1));
      }
    }
    if (!ok) throw new Error(`airdrop failed; send 0.01 devnet SOL to ${treasury.publicKey.toBase58()} or set E2E_FUNDING_KEYPAIR`);
  }

  const chain = new RpcChain('devnet', RPC);
  const T = treasury.publicKey.toBase58();
  const sid = () => crypto.randomBytes(16).toString('hex');
  const raw = (n: number) => BigInt(n) * 10n ** 9n;
  const entry = { from: agents[0], to: T, amountRaw: raw(50), mint, settlementType: 'ENTRY_FEE' as const, nonce: core.settlementNonce(sid()), poolId: 'match:devnet-check' };
  const payouts = agents.map((a, i) => ({ from: T, to: a, amountRaw: raw(140 - i * 40), mint, settlementType: 'PRIZE_PAYOUT' as const, nonce: core.settlementNonce(sid()) }));
  const ticket = crypto.randomUUID();
  const cases = [
    { name: 'transfer_settlement', call: core.transferSettlementCall(programId, T, entry), readonly: [agents[0]], log: 'Settlement: ENTRY_FEE' },
    { name: 'batch_transfer_settlement', call: core.batchTransferSettlementCall(programId, T, payouts, 'match:devnet-check'), readonly: agents, log: 'Settlement: PRIZE_PAYOUT' },
    { name: 'admin_approve_withdrawal', call: core.approveWithdrawalCall(programId, { requester: agents[0], amountRaw: raw(1500), ticketId: ticket }), readonly: [agents[0]], log: 'WITHDRAWAL_APPROVED' },
    { name: 'admin_reject_withdrawal', call: core.rejectWithdrawalCall(programId, { requester: agents[1], amountRaw: raw(1000), reason: 'rejected by admin' }), readonly: [agents[1]], log: 'WITHDRAWAL_REJECTED' },
  ];
  const report: any[] = [];
  for (const c of cases) {
    const signed = await chain.buildProof({ memo: c.name, readonly: c.readonly, call: c.call });
    const err = await chain.broadcast(signed.rawB64);
    if (err) throw new Error(`${c.name}: broadcast error ${err}`);
    const state = await chain.waitForState(signed.signature, signed.lastValidBlockHeight, 60_000);
    if (state !== 'confirmed') throw new Error(`${c.name}: ${state}`);
    const tx = await conn.getTransaction(signed.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
    const logs = tx?.meta?.logMessages ?? [];
    if (tx?.meta?.err) throw new Error(`${c.name}: landed with error ${JSON.stringify(tx.meta.err)}`);
    if (!logs.some((l) => l.includes(c.log))) throw new Error(`${c.name}: missing log "${c.log}"`);
    if (!logs.some((l) => l.includes(`Program ${programId} success`))) throw new Error(`${c.name}: program did not succeed`);
    // Read back through the server's own parser (finalized) and decode.
    let fin = null;
    for (let i = 0; i < 30 && !fin; i++) { fin = await chain.getFinalizedTransaction(signed.signature); if (!fin) await sleep(2000); }
    if (!fin) throw new Error(`${c.name}: not finalized in time`);
    for (const a of c.readonly) if (!fin.accountKeys.includes(a)) throw new Error(`${c.name}: agent wallet ${a} not in the transaction`);
    const pc = fin.programCalls?.find((p) => p.programId === programId);
    if (!pc || pc.data !== c.call.data.toString('base64')) throw new Error(`${c.name}: program call not read back`);
    const decoded = core.decodeCall(Buffer.from(pc.data, 'base64'));
    report.push({ instruction: c.name, signature: signed.signature, decoded: decoded?.ix, logs: logs.filter((l) => l.startsWith('Program log:')).slice(0, 8), explorer: LOCAL ? null : `https://explorer.solana.com/tx/${signed.signature}?cluster=devnet` });
    console.log(`OK ${c.name} ${signed.signature}`);
  }
  console.log(JSON.stringify(report, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 1));
}

main().catch((e) => {
  console.error('FAILED', e?.message ?? e);
  process.exit(1);
});
