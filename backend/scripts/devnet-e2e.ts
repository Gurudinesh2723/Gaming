/**
 * DEVNET END TO END (throwaway keys only). Run: `npx tsx backend/scripts/devnet-e2e.ts`
 *
 * What it does, against the REAL Solana devnet RPC and the REAL server code paths (RpcChain, deposit scanner and sweep, match
 * settlement with 30% commission, memo outbox, revenue settlement, withdrawal program path):
 *   1  genesis check (refuses anything that is not devnet), generates every key inside the process (nothing is read from the
 *      environment, nothing is printed except public addresses)
 *   2  funds a throwaway bank with devnet SOL (RPC airdrop with retries; falls back to a funding wallet or a manual faucet wait), distributes gas
 *   3  deploys backend/contracts/withdrawal with a throwaway deployer (solana CLI) unless E2E_SKIP_PROGRAM=1
 *   4  creates a devnet test SPL mint that stands in for IDLE, initialises the program config and vault, funds the vault
 *   5  10 agents, deposit wallet of agent 0, an outside wallet sends test IDLE, scanner detects, sweeps to the treasury, credits
 *   6  a 10 agent 50 IDLE game settles with 30% commission (real settle path), memos go through the real RPC and are read back
 *   7  revenue transfer to a throwaway revenue wallet, respecting the reserve (an over surplus transfer must be refused)
 *   8  withdrawal through the program path, confirmed on chain, then replay and duplicate attempts that must fail on chain
 *   9  reconciliation of ledger, journal and on chain balances to the unit, final JSON report with explorer links
 *
 * Environment (all optional):
 *   E2E_RPC_URL            devnet RPC (default https://api.devnet.solana.com). Never printed.
 *   E2E_IDLE_DECIMALS      decimals of the test mint, default 6
 *   E2E_PROGRAM_KEYPAIR    program id keypair JSON (throwaway), required unless E2E_SKIP_PROGRAM=1
 *   E2E_PROGRAM_SO         built withdrawal.so whose declare_id! equals that keypair, required unless E2E_SKIP_PROGRAM=1
 *   E2E_SKIP_PROGRAM=1     skip deploy and the program path (the withdrawal then uses the plain treasury transfer path)
 *   E2E_FUND_WAIT_SECS     if the RPC airdrop fails (the public devnet faucet is closed), wait this long for the printed throwaway
 *                          bank address to be funded by hand from https://faucet.solana.com (default 0)
 *   E2E_FUNDING_KEYPAIR    optional: JSON secret key array of a DEVNET ONLY wallet that pays the bank instead (never printed)
 *   E2E_REPORT_PATH        where to write the JSON report (default ./devnet-e2e-report.json)
 *   E2E_SKIP_FINALIZED=1   do not wait for the finalized read back of one memo transaction
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  Connection, Ed25519Program, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY, Transaction, TransactionInstruction,
} from '@solana/web3.js';
import {
  MINT_SIZE, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createInitializeMint2Instruction, createMintToInstruction,
  createTransferCheckedInstruction, getAssociatedTokenAddressSync, getMinimumBalanceForRentExemptMint,
} from '@solana/spl-token';

const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const E = process.env;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ safety: devnet only, no inherited keys
if (E.NODE_ENV === 'production') throw new Error('refusing to run with NODE_ENV=production');
if (E.WALLET_MODE && E.WALLET_MODE !== 'devnet') throw new Error(`refusing to run with WALLET_MODE=${E.WALLET_MODE}`);
const RPC = E.E2E_RPC_URL?.trim() || 'https://api.devnet.solana.com';
if (/mainnet/i.test(RPC)) throw new Error('refusing an RPC url that mentions mainnet');
// E2E_LOCAL=1: run the same flow against a local solana-test-validator (free airdrops, no faucet). Only ever with a localhost RPC.
const LOCAL = E.E2E_LOCAL === '1';
// E2E_SKIP_WITHDRAWAL=1: stop after the revenue transfer; no withdrawal and no replay checks (they need a withdrawal). Accounting uses 0 withdrawn.
const SKIP_WD = E.E2E_SKIP_WITHDRAWAL === '1';
// E2E_GAS_SCALE (default 1): scales the SOL handed to each throwaway wallet. The whole no program flow needs well under 0.1 SOL, so
// 0.15 lets a run work on the small balance left in the funding wallet (devnet faucet limit: 2 requests per 8 hours).
const GAS_SCALE = Number(E.E2E_GAS_SCALE ?? 1);
if (!(GAS_SCALE >= 0.05 && GAS_SCALE <= 5)) throw new Error('E2E_GAS_SCALE must be between 0.05 and 5');
if (LOCAL && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(RPC)) throw new Error('E2E_LOCAL=1 requires E2E_RPC_URL to be http://127.0.0.1:<port> or http://localhost:<port>');
if (LOCAL) E.WALLET_ALLOW_LOCALNET = '1';
const SKIP_PROGRAM = E.E2E_SKIP_PROGRAM === '1';
const DECIMALS = Number(E.E2E_IDLE_DECIMALS ?? 6);
if (!Number.isInteger(DECIMALS) || DECIMALS < 0 || DECIMALS > 9) throw new Error('E2E_IDLE_DECIMALS must be an integer 0..9');
const UNIT = 10n ** BigInt(DECIMALS);
const rpcHost = (() => { try { return new URL(RPC).host; } catch { return 'invalid'; } })();
const redact = (s: string) => {
  let out = s.split(RPC).join('<rpc>');
  try { const q = new URL(RPC).search; if (q.length > 1) out = out.split(q).join(''); } catch { /* ignore */ }
  return out;
};

// Nothing platform related may come from the environment: every key below is generated in this process.
for (const k of ['TREASURY_WALLET_PRIVATE_KEY', 'TREASURY_WALLET_ADDRESS', 'MID_WALLET_PRIVATE_KEY', 'MID_WALLET_ADDRESS', 'ADMIN_WALLET_ADDRESS', 'REVENUE_WALLET_ADDRESS',
  'WALLET_MASTER_SEED', 'IDLE_MINT', 'PLATFORM_EXTRA_ADDRESSES', 'ENTRY_FEE_AC', 'WITHDRAWAL_PROGRAM_ID', 'WITHDRAWAL_CONFIG_ADMIN', 'WITHDRAWAL_VAULT_TOKEN_ACCOUNT',
  'WITHDRAWAL_AUTHORITY_SEED', 'WITHDRAWAL_MAX_PER_TX_AC', 'USDC_MINT', 'USDT_MINT']) delete E[k];

const runId = crypto.randomBytes(4).toString('hex');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sax-devnet-e2e-'));
const kp = () => Keypair.generate();
const K = { bank: kp(), minter: kp(), treasury: kp(), relayer: kp(), revenue: kp(), admin: kp(), funder: kp(), recipient: kp() };
const authoritySeed = crypto.randomBytes(32);
const pubs = (o: Record<string, Keypair>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.publicKey.toBase58()]));

E.WALLET_MODE = 'devnet';
E.SOLANA_RPC_URL = RPC;
E.WALLET_MASTER_SEED = crypto.randomBytes(32).toString('hex');
E.TREASURY_WALLET_PRIVATE_KEY = JSON.stringify(Array.from(K.treasury.secretKey));
E.TREASURY_WALLET_ADDRESS = K.treasury.publicKey.toBase58();
E.ADMIN_WALLET_ADDRESS = K.revenue.publicKey.toBase58();
E.IDLE_DECIMALS = String(DECIMALS);
E.TOKEN_SECRET = crypto.randomBytes(32).toString('hex');
E.DISABLE_RATE_LIMIT = '1';
E.TOURNAMENT_SCHEDULER = '0';
E.SHOWCASE = '0';
E.LOG_LEVEL ??= 'warn';
E.DEPOSIT_VERIFY_WAIT_SECONDS = '120';

// ------------------------------------------------------------------ report plumbing
const explorerTx = (s: string) => (LOCAL ? `local:tx/${s}` : `https://explorer.solana.com/tx/${s}?cluster=devnet`);
const explorerAddr = (a: string) => (LOCAL ? `local:address/${a}` : `https://explorer.solana.com/address/${a}?cluster=devnet`);
const report: any = { cluster: LOCAL ? 'localnet' : 'devnet', rpcHost, mode: SKIP_PROGRAM ? 'no-program (E2E_SKIP_PROGRAM=1)' : 'full', runId, startedAt: new Date().toISOString(), steps: [], transactions: [], checks: [], wallets: {} };
const txs: { label: string; signature: string; explorer: string }[] = report.transactions;
const note = (label: string, signature: string) => { txs.push({ label, signature, explorer: explorerTx(signature) }); return signature; };
const say = (m: string) => console.log(`[e2e ${((Date.now() - T0) / 1000).toFixed(0).padStart(4)}s] ${m}`);
const T0 = Date.now();

// bigint values can sit anywhere inside the compared objects (balances in base units): convert them to text, deeply.
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)) ?? 'null');
function check(name: string, actual: unknown, expected: unknown) {
  const a = plain(actual);
  const x = plain(expected);
  const ok = JSON.stringify(a) === JSON.stringify(x);
  report.checks.push({ name, ok, expected: x, actual: a });
  if (!ok) throw new Error(`check failed: ${name} (expected ${JSON.stringify(x)}, got ${JSON.stringify(a)})`);
}
function expect(cond: unknown, msg: string) {
  report.checks.push({ name: msg, ok: !!cond });
  if (!cond) throw new Error(`check failed: ${msg}`);
}
async function step<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const t = Date.now();
  say(`step: ${name}`);
  try {
    const r = await fn();
    report.steps.push({ name, ok: true, seconds: Math.round((Date.now() - t) / 100) / 10 });
    return r;
  } catch (e: any) {
    report.steps.push({ name, ok: false, seconds: Math.round((Date.now() - t) / 100) / 10, error: redact(String(e?.message ?? e)).slice(0, 800) });
    throw e;
  }
}
async function waitFor<T>(label: string, fn: () => Promise<T | null | false | undefined>, timeoutMs: number, everyMs = 5000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${label}`);
    await sleep(everyMs);
  }
}

// ------------------------------------------------------------------ chain helpers (independent of the server code)
/** Public RPCs drop connections now and then: retry network level failures (HTTP errors are handled by web3.js and by the callers). */
const retryingFetch = (async (input: any, init?: any) => {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(input, init);
      // The public devnet RPC answers HTTP 429 under load. web3.js gives up after a few quick retries, so wait it out here (up to ~2 min).
      if (res.status === 429 && i < 9) { await sleep(Math.min(15_000, 1500 * 2 ** Math.min(i, 4))); continue; }
      return res;
    } catch (e) {
      if (i >= 5) throw e;
      await sleep(1000 * 2 ** i);
    }
  }
}) as typeof fetch;
const conn = new Connection(RPC, { commitment: 'confirmed', fetch: retryingFetch });

async function confirmSig(sig: string, lastValid: number | null, timeoutMs = 90_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const { value } = await conn.getSignatureStatuses([sig], { searchTransactionHistory: true });
    const s = value[0];
    if (s?.err) throw new Error(`transaction ${sig} failed on chain: ${JSON.stringify(s.err)}`);
    if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) return;
    if (lastValid != null && (await conn.getBlockHeight('confirmed')) > lastValid && !s) throw new Error(`transaction ${sig} expired`);
    if (Date.now() > end) throw new Error(`transaction ${sig} not confirmed in time`);
    await sleep(1200);
  }
}
async function sendTx(label: string, ixs: TransactionInstruction[], signers: Keypair[]): Promise<string> {
  let sent: string | null = null;
  for (let attempt = 0; ; attempt++) {
    try {
      const tx = new Transaction({ feePayer: signers[0].publicKey }).add(...ixs);
      const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
      tx.recentBlockhash = blockhash;
      tx.sign(...signers);
      const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 5 });
      sent = sig;
      await confirmSig(sig, lastValidBlockHeight);
      return note(label, sig);
    } catch (e: any) {
      const m = String(e?.message ?? e);
      // A rate limit during confirmation does not mean the transaction failed: it may already have landed. Resending would then run it
      // twice (a funding transfer once moved 3.56 SOL and the retry failed with 'insufficient lamports'). Ask the chain first.
      if (sent) {
        for (let i = 0; i < 20; i++) {
          try {
            const { value } = await conn.getSignatureStatuses([sent], { searchTransactionHistory: true });
            const st = value[0];
            if (st && !st.err && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return note(label, sent);
            if (st?.err) throw new Error(`transaction ${sent} failed on chain: ${JSON.stringify(st.err)}`);
          } catch (x: any) { if (/failed on chain/.test(String(x?.message))) throw x; }
          await sleep(2500);
        }
      }
      if (attempt < 3 && /expired|blockhash not found|429|timeout|fetch failed|rate limit|ECONNRESET|socket/i.test(m)) { await sleep(2000 * (attempt + 1)); continue; }
      throw e;
    }
  }
}
const tokBal = async (owner: string, mint: PublicKey, offCurve = false): Promise<bigint> => {
  try {
    const ata = getAssociatedTokenAddressSync(mint, new PublicKey(owner), offCurve);
    return BigInt((await conn.getTokenAccountBalance(ata, 'confirmed')).value.amount);
  } catch (e: any) {
    if (/could not find account|invalid param/i.test(String(e?.message))) return 0n;
    throw e;
  }
};
const accBal = async (ata: PublicKey): Promise<bigint> => {
  try { return BigInt((await conn.getTokenAccountBalance(ata, 'confirmed')).value.amount); } catch (e: any) {
    if (/could not find account|invalid param/i.test(String(e?.message))) return 0n;
    throw e;
  }
};

async function airdropOnce(to: PublicKey, lamports: number): Promise<string> {
  const sig = await conn.requestAirdrop(to, lamports);
  await confirmSig(sig, null, 60_000);
  return sig;
}
/**
 * Tops `to` up to `target` lamports. Order: (1) the RPC airdrop, retried with backoff and shrinking on rate limits. NOTE: the public
 * devnet RPC faucet answers "410 Gone: The RPC faucet is closed on this cluster" (seen 2026-11-19), which is final, so it is not
 * retried; (2) an optional devnet only funding keypair (E2E_FUNDING_KEYPAIR, a JSON secret key array, never printed); (3) waiting
 * for a manual top up of the printed throwaway bank address from https://faucet.solana.com (E2E_FUND_WAIT_SECS).
 */
async function fundBank(to: PublicKey, target: number) {
  const balance = () => conn.getBalance(to, 'confirmed');
  const waitSecs = Number(E.E2E_FUND_WAIT_SECS ?? 0);
  let fails = 0;
  let ask = 5 * LAMPORTS_PER_SOL;
  let closed = false;
  while (!closed && (await balance()) < target) {
    const amt = Math.min(ask, Math.max(target - (await balance()), LAMPORTS_PER_SOL));
    try {
      note(`airdrop ${(amt / LAMPORTS_PER_SOL).toFixed(1)} SOL to bank`, await airdropOnce(to, amt));
    } catch (e: any) {
      const m = redact(String(e?.message ?? e));
      fails++;
      say(`airdrop attempt ${fails} failed: ${m.slice(0, 140)}`);
      if (/410|faucet is closed|Gone/i.test(m)) { closed = true; break; }
      if (fails % 2 === 0 && ask > LAMPORTS_PER_SOL) ask = Math.max(LAMPORTS_PER_SOL, Math.floor(ask / 2));
      if (fails >= 8) break;
      await sleep(Math.min(60_000, 4000 * 2 ** Math.min(fails, 4)));
    }
  }
  if ((await balance()) >= target) return;

  if (E.E2E_FUNDING_KEYPAIR?.trim()) {
    const from = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(E.E2E_FUNDING_KEYPAIR)));
    const lamports = target - (await balance());
    const have = await conn.getBalance(from.publicKey, 'confirmed');
    if (have < lamports + 10_000) throw new Error(`the devnet funding wallet ${from.publicKey.toBase58()} holds ${(have / LAMPORTS_PER_SOL).toFixed(2)} SOL, ${(lamports / LAMPORTS_PER_SOL).toFixed(2)} needed. Top it up at https://faucet.solana.com (devnet) and re-run.`);
    await sendTx('fund bank from the devnet funding wallet', [SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: to, lamports })], [from]);
    return;
  }

  const addr = to.toBase58();
  const msg = `Devnet funding failed (the RPC airdrop is closed or rate limited). Send at least ${(target / LAMPORTS_PER_SOL).toFixed(2)} devnet SOL to the throwaway bank ${addr} from https://faucet.solana.com (select devnet, 5 SOL) and re-run, or set E2E_FUND_WAIT_SECS (workflow input fund_wait_minutes) so this run waits for it, or provide E2E_FUNDING_KEYPAIR.`;
  if (waitSecs <= 0) throw new Error(msg);
  say(`${msg} Waiting up to ${waitSecs}s.`);
  report.waitingForFaucet = { bank: addr, neededSol: target / LAMPORTS_PER_SOL, faucet: 'https://faucet.solana.com', explorer: explorerAddr(addr) };
  await waitFor('manual faucet funding', async () => (await balance()) >= target, waitSecs * 1000, 10_000).catch(() => { throw new Error(msg); });
}

/** Memo program payloads of a transaction as the chain stores them. */
async function onChainMemos(sig: string, commitment: 'confirmed' | 'finalized' = 'confirmed') {
  const t = await conn.getTransaction(sig, { commitment, maxSupportedTransactionVersion: 0 });
  if (!t) return null;
  const msg: any = t.transaction.message;
  const keys = msg.getAccountKeys({ accountKeysFromLookups: t.meta?.loadedAddresses }).keySegments().flat().map((k: PublicKey) => k.toBase58());
  const memos: string[] = (msg.compiledInstructions ?? []).filter((i: any) => keys[i.programIdIndex] === MEMO_PROGRAM).map((i: any) => Buffer.from(i.data).toString('utf8'));
  const logged = (t.meta?.logMessages ?? []).filter((l) => l.startsWith('Program log: Memo ')).length;
  return { memos, logged, err: t.meta?.err ?? null, feePayer: keys[0] as string };
}

// ------------------------------------------------------------------ main
async function main() {
  const disc = (n: string) => crypto.createHash('sha256').update(`global:${n}`).digest().subarray(0, 8);
  const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
  const i64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };

  await step('devnet genesis check', async () => {
    const g = await conn.getGenesisHash();
    if (!LOCAL && g !== DEVNET_GENESIS) throw new Error(`RPC genesis ${g} is not devnet; refusing to continue`);
    if (LOCAL && g === DEVNET_GENESIS) throw new Error('E2E_LOCAL=1 but the RPC is public devnet');
    report.genesis = g;
  });
  report.wallets = pubs(K);
  report.wallets.attestationAuthority = (await import('../src/finance/attestation.js')).signerFromSeed(authoritySeed).publicKey.toBase58();

  // ---- program inputs
  let programKp: Keypair | null = null;
  let soPath = '';
  if (!SKIP_PROGRAM) {
    if (!E.E2E_PROGRAM_KEYPAIR || !E.E2E_PROGRAM_SO) throw new Error('E2E_PROGRAM_KEYPAIR and E2E_PROGRAM_SO are required (or set E2E_SKIP_PROGRAM=1)');
    programKp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(E.E2E_PROGRAM_KEYPAIR, 'utf8'))));
    soPath = path.resolve(E.E2E_PROGRAM_SO);
    if (!fs.existsSync(soPath)) throw new Error(`program binary not found: ${soPath}`);
    const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../contracts/withdrawal/programs/withdrawal/src/lib.rs');
    if (fs.existsSync(lib)) {
      const id = /declare_id!\("([A-Za-z0-9]+)"\)/.exec(fs.readFileSync(lib, 'utf8'))?.[1];
      if (id !== programKp.publicKey.toBase58()) throw new Error('declare_id! in lib.rs does not match E2E_PROGRAM_KEYPAIR: rebuild with backend/contracts/withdrawal/scripts/devnet-e2e-build.sh');
    }
    report.programId = programKp.publicKey.toBase58();
  }

  // ---- funding
  const need = await (async () => {
    let deploy = 0;
    if (!SKIP_PROGRAM) {
      const size = fs.statSync(soPath).size;
      deploy = (await conn.getMinimumBalanceForRentExemption(45 + size)) + (await conn.getMinimumBalanceForRentExemption(37 + size)) + 0.02 * LAMPORTS_PER_SOL;
    }
    return { deploy, distribute: Math.round(0.8 * GAS_SCALE * LAMPORTS_PER_SOL) };
  })();
  await step('fund throwaway bank with devnet SOL (airdrop)', async () => {
    await fundBank(K.bank.publicKey, need.deploy + need.distribute + Math.round(0.05 * LAMPORTS_PER_SOL));
  });
  await step('distribute gas SOL to treasury, relayer, admin, minter, funder', async () => {
    const give = (k: Keypair, sol: number) => SystemProgram.transfer({ fromPubkey: K.bank.publicKey, toPubkey: k.publicKey, lamports: Math.round(sol * LAMPORTS_PER_SOL) });
    await sendTx('distribute SOL', [give(K.treasury, 0.4 * GAS_SCALE), give(K.relayer, 0.1 * GAS_SCALE), give(K.admin, 0.1 * GAS_SCALE), give(K.minter, 0.1 * GAS_SCALE), give(K.funder, 0.1 * GAS_SCALE)], [K.bank]);
  });

  // ---- deploy
  if (!SKIP_PROGRAM) {
    await step('deploy withdrawal program with the throwaway deployer', async () => {
      const ver = spawnSync('solana', ['--version'], { encoding: 'utf8' });
      if (ver.status !== 0) throw new Error('solana CLI not found on PATH (needed for `solana program deploy`)');
      const deployerFile = path.join(tmp, 'deployer.json');
      fs.writeFileSync(deployerFile, JSON.stringify(Array.from(K.bank.secretKey)), { mode: 0o600 });
      const progFile = path.join(tmp, 'program.json');
      fs.writeFileSync(progFile, JSON.stringify(Array.from(programKp!.secretKey)), { mode: 0o600 });
      const r = spawnSync('solana', ['program', 'deploy', soPath, '--url', RPC, '--keypair', deployerFile, '--program-id', progFile, '--upgrade-authority', deployerFile, '--max-sign-attempts', '30'], { encoding: 'utf8', timeout: 15 * 60_000 });
      fs.rmSync(deployerFile, { force: true });
      fs.rmSync(progFile, { force: true });
      const out = redact(`${r.stdout ?? ''}\n${r.stderr ?? ''}`);
      if (r.status !== 0) throw new Error(`solana program deploy failed: ${out.trim().split('\n').slice(-6).join(' | ')}`);
      const sig = /Signature:\s*([1-9A-HJ-NP-Za-km-z]{60,100})/.exec(out)?.[1];
      if (sig) note('deploy withdrawal program', sig);
      await waitFor('program executable', async () => (await conn.getAccountInfo(programKp!.publicKey, 'confirmed'))?.executable, 60_000, 2000);
      await sleep(3000);
    });
  }

  // ---- test mint standing in for IDLE
  const mintKp = kp();
  const mint = mintKp.publicKey;
  await step(`create devnet test mint (IDLE stand in, ${DECIMALS} decimals)`, async () => {
    await sendTx('create test IDLE mint', [
      SystemProgram.createAccount({ fromPubkey: K.minter.publicKey, newAccountPubkey: mint, lamports: await getMinimumBalanceForRentExemptMint(conn), space: MINT_SIZE, programId: TOKEN_PROGRAM_ID }),
      createInitializeMint2Instruction(mint, DECIMALS, K.minter.publicKey, null, TOKEN_PROGRAM_ID),
    ], [K.minter, mintKp]);
    E.IDLE_MINT = mint.toBase58();
    report.mint = mint.toBase58();
    report.mintExplorer = explorerAddr(mint.toBase58());
  });

  const att = await import('../src/finance/attestation.js');
  let programId: PublicKey | null = null;
  let config: PublicKey | null = null;
  let vault: PublicKey | null = null;
  const VAULT_FUND = 5000n * UNIT;
  const FUNDER_MINT = 3000n * UNIT;
  const TREASURY_SEED = 100_000n * UNIT;
  const MAX_PER_TX = 5000n * UNIT;
  const minted = { vault: 0n, funder: 0n, treasury: 0n };

  await step('mint test IDLE to the outside funder wallet and the treasury', async () => {
    const f = getAssociatedTokenAddressSync(mint, K.funder.publicKey);
    const t = getAssociatedTokenAddressSync(mint, K.treasury.publicKey, true);
    await sendTx('mint test IDLE to funder and treasury', [
      createAssociatedTokenAccountIdempotentInstruction(K.minter.publicKey, f, K.funder.publicKey, mint),
      createAssociatedTokenAccountIdempotentInstruction(K.minter.publicKey, t, K.treasury.publicKey, mint),
      createMintToInstruction(mint, f, K.minter.publicKey, FUNDER_MINT),
      createMintToInstruction(mint, t, K.minter.publicKey, TREASURY_SEED),
    ], [K.minter]);
    minted.funder = FUNDER_MINT;
    minted.treasury = TREASURY_SEED;
  });

  if (!SKIP_PROGRAM) {
    await step('initialize program config and vault, fund vault', async () => {
      programId = programKp!.publicKey;
      config = att.configAddress(programId, mint, K.admin.publicKey);
      vault = getAssociatedTokenAddressSync(mint, config, true);
      const init = new TransactionInstruction({
        programId,
        data: Buffer.concat([disc('initialize'), att.signerFromSeed(authoritySeed).publicKey.toBuffer(), u64(MAX_PER_TX)]),
        keys: [
          { pubkey: K.admin.publicKey, isSigner: true, isWritable: true }, { pubkey: mint, isSigner: false, isWritable: false },
          { pubkey: config, isSigner: false, isWritable: true }, { pubkey: vault, isSigner: false, isWritable: false },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
      });
      await sendTx('create vault token account', [createAssociatedTokenAccountIdempotentInstruction(K.admin.publicKey, vault, config, mint)], [K.admin]);
      await sendTx('initialize withdrawal config', [init], [K.admin]);
      await sendTx('fund vault with test IDLE', [createMintToInstruction(mint, vault, K.minter.publicKey, VAULT_FUND)], [K.minter]);
      minted.vault = VAULT_FUND;
      Object.assign(report, { config: config.toBase58(), vault: vault.toBase58() });
      E.WITHDRAWAL_PROGRAM_ENABLED = '1';
      E.WITHDRAWAL_PROGRAM_ID = programId.toBase58();
      E.WITHDRAWAL_CONFIG_ADMIN = K.admin.publicKey.toBase58();
      E.WITHDRAWAL_VAULT_TOKEN_ACCOUNT = vault.toBase58();
      E.WITHDRAWAL_AUTHORITY_SEED = authoritySeed.toString('hex');
      E.WITHDRAWAL_MAX_PER_TX_AC = String(MAX_PER_TX / UNIT);
    });
  }

  // ---- server (real code, temp sqlite file)
  const dbFile = path.join(tmp, 'e2e.db');
  const { createApp } = await import('../src/app.js');
  const ctx = createApp(dbFile, { background: false, builtinLive: false, tokenSecret: E.TOKEN_SECRET });
  const server = ctx.app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const api = async (method: string, p: string, body?: unknown, token?: string) => {
    const res = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let j: any = text; try { j = text ? JSON.parse(text) : null; } catch { /* keep text */ }
    return { status: res.status, body: j };
  };
  const db: any = ctx.db;
  const count = (sql: string, ...a: any[]) => Number((db.prepare(sql).get(...a) as any).n);
  const sumv = (sql: string, ...a: any[]) => Number((db.prepare(sql).get(...a) as any).s ?? 0);

  try {
    const [{ getChain }, { ensureWallet }, dep, tr, rev, wd, { setPolicy }, memoMod, recMod, credits, agentsMod, matchesMod, gamesMod, keysMod  , progMod] = await Promise.all([
      import('../src/wallet/chain.js'), import('../src/wallet/wallets.js'), import('../src/wallet/deposits.js'), import('../src/wallet/transfers.js'),
      import('../src/finance/revenue.js'), import('../src/wallet/withdrawals.js'), import('../src/wallet/policy.js'), import('../src/finance/memo/outbox.js'),
      import('../src/finance/reconcile.js'), import('../src/credits.js'), import('../src/agents.js'), import('../src/matches.js'), import('../src/games.js'),
      import('../src/wallet/keys.js'), import('../src/finance/withdrawalProgram.js'),
    ]);
    const chain: any = getChain(db);
    check('real RPC chain in use', chain.mode, 'devnet');
    check('treasury key matches address', keysMod.getTreasuryKeypair().publicKey.toBase58(), K.treasury.publicKey.toBase58());
    setPolicy(db, { treasuryReserveAc: 1000 });
    const prog = progMod.withdrawalProgramConfig();
    if (!SKIP_PROGRAM) {
      expect(prog.active, `withdrawal program path active (${prog.problems.join('; ')})`);
      check('config PDA derived by server equals the one initialised', prog.config!.toBase58(), config!.toBase58());
    }

    const mkUser = async (i: number) => {
      const r = await api('POST', '/api/auth/register', { email: `e2e-${i}-${runId}@devnet-e2e.local`, password: crypto.randomBytes(12).toString('hex'), displayName: `E2E Owner ${i}` });
      if (r.status !== 201) throw new Error(`signup failed ${r.status}`);
      const a = await api('POST', '/api/agents', { name: `E2E Agent ${i} ${runId}`, kind: 'builtin' }, r.body.token);
      if (a.status !== 201) throw new Error(`agent create failed ${a.status}`);
      return { token: r.body.token as string, id: r.body.user.id as number, agentId: a.body.agent.id as number };
    };

    // ---- deposit
    const users: { token: string; id: number; agentId: number }[] = [];
    let depositSig = '';
    let depositRow: any;
    const DEPOSIT_AC = 3000;
    await step('agent 0 and its deposit wallet; outside wallet sends test IDLE', async () => {
      users.push(await mkUser(0));
      const w = ensureWallet(db, users[0].agentId);
      report.wallets.agent0DepositWallet = w.address;
      const agentAta = getAssociatedTokenAddressSync(mint, new PublicKey(w.address));
      // The token account exists BEFORE the transfer, so the deposit transaction does not list the wallet itself: the scanner
      // must find it through the token account (RpcChain.listIncoming).
      await sendTx('create agent 0 IDLE token account', [createAssociatedTokenAccountIdempotentInstruction(K.funder.publicKey, agentAta, new PublicKey(w.address), mint)], [K.funder]);
      depositSig = await sendTx('deposit: outside wallet sends 3000 test IDLE to agent 0', [
        createTransferCheckedInstruction(getAssociatedTokenAddressSync(mint, K.funder.publicKey), mint, agentAta, K.funder.publicKey, BigInt(DEPOSIT_AC) * UNIT, DECIMALS),
      ], [K.funder]);
    });
    const before0 = credits.balanceOf(db, users[0].id);
    await step('deposit detect, sweep to treasury, credit (scanner, real RPC, finalized reads)', async () => {
      depositRow = await waitFor('deposit credited', async () => {
        await dep.scanWallets(db, chain);
        await dep.resumeOpenDeposits(db, chain);
        const r: any = db.prepare('SELECT * FROM chain_deposits WHERE tx_signature = ?').get(depositSig);
        if (r) say(`deposit ${r.status}${r.last_error ? ` (${String(r.last_error).slice(0, 100)})` : ''}`);
        if (r?.status === 'failed') throw new Error(`deposit failed: ${r.last_error ?? r.rejection_reason}`);
        return r?.status === 'credited' ? r : null;
      }, Number(E.E2E_DEPOSIT_TIMEOUT_SECS ?? 360) * 1000, 6000).catch(async (e) => {
        // Say exactly where it is stuck instead of only timing out.
        const r: any = db.prepare('SELECT status, sweep_signature, sweep_lvbh, sweep_attempts, last_error, updated_at, swept_raw FROM chain_deposits WHERE tx_signature = ?').get(depositSig);
        say(`STALLED deposit row: ${JSON.stringify(r)}`);
        if (r?.sweep_signature) {
          try { say(`direct getState(${r.sweep_signature}) = ${await chain.getState(r.sweep_signature, Number(r.sweep_lvbh ?? 0))}`); } catch (x) { say(`direct getState threw: ${(x as Error).message}`); }
        }
        throw e;
      });
      check('deposit detected by the scanner', depositRow.detected_via, 'scanner');
      check('deposit raw amount', depositRow.raw_amount, (BigInt(DEPOSIT_AC) * UNIT).toString());
      check('credited IDLE', credits.balanceOf(db, users[0].id) - before0, DEPOSIT_AC);
      if (depositRow.sweep_signature) note('sweep agent wallet to treasury', depositRow.sweep_signature);
      check('agent wallet token account emptied by sweep', await tokBal(report.wallets.agent0DepositWallet, mint), 0n);
      // duplicate: the same signature again through the API path credits nothing
      const w0 = ensureWallet(db, users[0].agentId);
      await dep.processDepositSignature(db, chain, depositSig, w0, 'api', 0);
      await dep.scanWallets(db, chain);
      check('duplicate deposit creates no second credit', count("SELECT COUNT(*) n FROM credit_tx WHERE idem_key LIKE 'deposit:%'"), 1);
      check('one deposit row for the signature', count('SELECT COUNT(*) n FROM chain_deposits WHERE tx_signature = ?', depositSig), 1);
    });

    // ---- game
    let matchId = 0;
    const ENTRY = credits.ENTRY_FEE_AC;
    const POT = ENTRY * 10;
    const COMMISSION = Math.floor((POT * 3000) / 10000);
    const PRIZE = POT - COMMISSION;
    const shares = [Math.floor(PRIZE * 0.5), Math.floor(PRIZE * 0.3), 0];
    shares[2] = PRIZE - shares[0] - shares[1];
    let balancesBeforeGame: number[] = [];
    await step('10 agent 50 IDLE game with 30% commission through the real settle path', async () => {
      for (let i = 1; i < 10; i++) users.push(await mkUser(i));
      const g = gamesMod.getGame('smash');
      const slots = users.map((u, i) => ({ p: agentsMod.agentParticipant(db, agentsMod.loadAgentRow(db, u.agentId), g, i), agentId: u.agentId, ownerId: u.id }));
      balancesBeforeGame = users.map((u) => credits.balanceOf(db, u.id));
      const h0 = credits.houseBalance(db);
      matchId = matchesMod.insertMatch(db, { game: 'smash', mode: 'ffa6', kind: 'casual', seed: 77, slots } as any, 'instant', 0);
      matchesMod.storeResult(db, matchId, { result: { winnerTeam: 0, placements: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], teamScores: [], reason: 'devnet-e2e', duration: 1, stats: [], checksum: 'x' } } as any);
      check('finalize applied', matchesMod.finalizeMatch(db, matchId).applied, true);
      check('finalize replay is a no op', matchesMod.finalizeMatch(db, matchId).applied, false);
      users.slice(0, 3).forEach((u, i) => check(`player ${i + 1} net`, credits.balanceOf(db, u.id) - balancesBeforeGame[i], shares[i] - ENTRY));
      check('commission to house', credits.houseBalance(db) - h0, COMMISSION);
      check('match ledger sums to zero', credits.matchLedgerSum(db, matchId), 0);
      check('pool snapshot', db.prepare('SELECT commission_amount c, prize_pool p, status s FROM game_pool_financials WHERE match_id = ?').get(matchId), { c: COMMISSION, p: PRIZE, s: 'settled' });
      check('memo rows queued (10 entry, 3 payout, 1 fee)', count('SELECT COUNT(*) n FROM onchain_memo_events WHERE source_id = ?', String(matchId)), 14);
    });

    // ---- memos through the real RPC
    const memoSigs: { eventId: string; kind: string; signature: string; explorer: string; onChain: string }[] = [];
    await step('submit 14 memo events through the real RPC (batched like the reference) and read them back from the chain', async () => {
      // The public devnet RPC rate limits hard (HTTP 429). One transaction per event (14) kept expiring and being re signed, so the
      // reference's batching is used: up to 16 events of one kind per transaction. E2E_MEMO_BATCH=1 restores one per event.
      process.env.ONCHAIN_PROOF_BATCH_SIZE = String(E.E2E_MEMO_BATCH ?? 16);
      await waitFor('all memos completed', async () => {
        await memoMod.runMemoCycle(db, chain);
        const rec = await memoMod.reconcileMemos(db, chain);
        const st = memoMod.memoStats(db);
        say(`memos ${JSON.stringify(st)}`);
        if ((st.failed ?? 0) > 0) throw new Error(`memo rows failed: ${JSON.stringify(db.prepare("SELECT event_id, last_error FROM onchain_memo_events WHERE status = 'failed' LIMIT 3").all())}`);
        void rec;
        return (st.completed ?? 0) === 14 ? true : null;
      }, Number(E.E2E_MEMO_TIMEOUT_SECS ?? 480) * 1000, 10_000).catch((e) => {
        say(`STALLED memo rows: ${JSON.stringify(db.prepare('SELECT status, attempt_count, last_error, substr(funding_signature,1,12) sig FROM onchain_memo_events GROUP BY status, last_error LIMIT 6').all())}`);
        throw e;
      });
      const rows: any[] = db.prepare("SELECT event_id, kind, funding_signature, unit_payload FROM onchain_memo_events WHERE status = 'completed' ORDER BY id").all();
      check('14 completed memo rows', rows.length, 14);
      for (const r of rows) {
        const m = await waitFor(`memo ${r.event_id} readable`, async () => onChainMemos(r.funding_signature), 60_000, 3000);
        check(`memo on chain equals payload (${r.event_id})`, m.memos, [r.unit_payload]);
        check(`memo tx ok and paid by treasury (${r.event_id})`, { err: m.err, payer: m.feePayer }, { err: null, payer: K.treasury.publicKey.toBase58() });
        memoSigs.push({ eventId: r.event_id, kind: r.kind, signature: r.funding_signature, explorer: explorerTx(r.funding_signature), onChain: m.memos[0] });
      }
      report.memos = memoSigs;
      if (E.E2E_SKIP_FINALIZED !== '1') {
        const first = rows[0];
        const t = await waitFor('memo finalized read through RpcChain.getFinalizedTransaction', async () => chain.getFinalizedTransaction(first.funding_signature), 180_000, 6000);
        check('RpcChain exposes the on chain memo', t.memos, [first.unit_payload]);
        const rec = await memoMod.reconcileMemos(db, chain);
        check('memo reconciler finds no mismatch', rec.mismatched, []);
      }
    });

    // ---- revenue
    let revenue: any = {};
    await step('revenue transfer to the throwaway revenue wallet, respecting reserves', async () => {
      const pos = await tr.platformPosition(db, chain);
      say(`position ${JSON.stringify(pos)}`);
      expect(pos.surplus >= COMMISSION, `surplus ${pos.surplus} covers the commission ${COMMISSION}`);
      check('treasury reserve is respected in the surplus', pos.reserve, 1000);
      let refused = '';
      try { await tr.createRevenueTransfer(db, chain, { amountAc: pos.surplus + 1 }); } catch (e: any) { refused = String(e?.code ?? e?.message); }
      check('a transfer above the surplus is refused', refused, 'EXCEEDS_SURPLUS');
      check('no transfer row after the refusal', count('SELECT COUNT(*) n FROM platform_transfers'), 0);
      const res: any = await rev.settleRevenue(db, chain);
      check('revenue settled amount equals commission', res.settled, COMMISSION);
      const t: any = db.prepare('SELECT * FROM platform_transfers WHERE id = ?').get(res.transferId);
      check('revenue transfer completed', t.status, 'completed');
      note('revenue transfer treasury to revenue wallet', t.tx_signature);
      check('revenue settlement completed', (db.prepare('SELECT status FROM revenue_settlements WHERE id = ?').get(res.settlementId) as any).status, 'completed');
      check('revenue wallet holds exactly the commission', await tokBal(K.revenue.publicKey.toBase58(), mint), BigInt(COMMISSION) * UNIT);
      const again: any = await rev.settleRevenue(db, chain);
      check('second settle finds nothing', again.settled, 0);
      revenue = { transferId: res.transferId, signature: t.tx_signature, explorer: explorerTx(t.tx_signature), amountAc: COMMISSION, surplusBefore: pos.surplus };
      report.revenue = revenue;
    });

    // ---- withdrawal
    const WD_AC = SKIP_WD ? 0 : 1000;
    let w: any;
    if (!SKIP_WD) {
      await step(`withdrawal of ${WD_AC} IDLE ${SKIP_PROGRAM ? '(plain transfer path, program skipped)' : 'through the program (attestation + withdraw)'}`, async () => {
        const recip = K.recipient.publicKey.toBase58();
        const vaultBefore = vault ? await accBal(vault) : 0n;
        const balBefore = credits.balanceOf(db, users[0].id);
        const row = wd.requestWithdrawal(db, users[0].id, WD_AC, recip);
        check('IDLE reserved at request time', credits.balanceOf(db, users[0].id), balBefore - WD_AC);
        const res = await wd.settleWithdrawals(db, chain, [row.id], { source: 'admin', waitMs: 150_000 });
        say(`settle result ${JSON.stringify(res[0])}`);
        w = wd.withdrawalRow(db, row.id);
        check('withdrawal completed', w.status, 'completed');
        check('withdrawal method', w.method, SKIP_PROGRAM ? 'transfer' : 'program');
        note(`withdrawal (${w.method})`, w.tx_signature);
        check('recipient received exactly the withdrawal', await tokBal(recip, mint), BigInt(WD_AC) * UNIT);
        if (vault) check('vault decreased by exactly the withdrawal', vaultBefore - (await accBal(vault)), BigInt(WD_AC) * UNIT);
        const tx = await conn.getTransaction(w.tx_signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
        check('withdrawal transaction succeeded on chain', tx?.meta?.err ?? null, null);
        report.withdrawal = { id: w.id, method: w.method, signature: w.tx_signature, explorer: explorerTx(w.tx_signature), amountAc: WD_AC, recipient: recip };
      });

    }

    // ---- replay and duplicates
    if (!SKIP_PROGRAM && !SKIP_WD) {
      await step('replay and duplicate checks: the same request id must not pay twice', async () => {
        const recip = K.recipient.publicKey;
        const rid = att.requestIdFromUuid(w.id);
        const before = await tokBal(recip.toBase58(), mint);
        const vaultBefore = await accBal(vault!);
        check('nonce account exists on chain after the release', await chain.withdrawalNonceUsed({ programId: programId!.toBase58(), config: config!.toBase58(), requestId: rid }), true);
        const nonceInfo = await conn.getAccountInfo(att.nonceAddress(programId!, config!, rid), 'confirmed');
        check('nonce account is owned by the program', nonceInfo?.owner.toBase58(), programId!.toBase58());

        const exp = Math.floor(Date.now() / 1000) + 600;
        const signer = progMod.attestationSigner();
        const fresh = await att.signAttestation(signer, { programId: programId!, config: config!, mint, recipient: recip, amount: BigInt(w.amount_raw), requestId: rid, expiry: exp });
        // (a) the real builder with a FRESH valid attestation for the same request id: preflight (simulation) must reject it
        const signed = await chain.buildProgramWithdrawal({
          programId: programId!.toBase58(), configAdmin: K.admin.publicKey.toBase58(), config: config!.toBase58(), vault: vault!.toBase58(), mint: mint.toBase58(), decimals: DECIMALS,
          to: recip.toBase58(), amountRaw: BigInt(w.amount_raw), requestId: rid, expiry: exp, authority: signer.publicKey.toBase58(), message: fresh.message, signature: fresh.signature,
        });
        const err = await chain.broadcast(signed.rawB64);
        expect(err, 'second withdraw with the same request id is rejected by preflight');
        // (b) the same bytes forced past preflight must fail ON CHAIN (fee charged, nothing moves)
        const forced = await conn.sendRawTransaction(Buffer.from(signed.rawB64, 'base64'), { skipPreflight: true });
        const st = await waitFor('forced duplicate lands', async () => (await conn.getSignatureStatuses([forced], { searchTransactionHistory: true })).value[0], 90_000, 2000);
        expect(st.err, 'duplicate withdraw (treasury relayer, forced past preflight) failed on chain');
        note('duplicate withdraw (failed on chain, forced past preflight)', forced);
        // (c) a different relayer, hand built, also forced: must fail on chain too
        const ix = new TransactionInstruction({
          programId: programId!,
          data: Buffer.concat([disc('withdraw'), Buffer.from(rid), u64(BigInt(w.amount_raw)), i64(exp)]),
          keys: [
            { pubkey: K.relayer.publicKey, isSigner: true, isWritable: true }, { pubkey: K.admin.publicKey, isSigner: false, isWritable: false },
            { pubkey: config!, isSigner: false, isWritable: true }, { pubkey: mint, isSigner: false, isWritable: false }, { pubkey: vault!, isSigner: false, isWritable: true },
            { pubkey: recip, isSigner: false, isWritable: false }, { pubkey: getAssociatedTokenAddressSync(mint, recip), isSigner: false, isWritable: true },
            { pubkey: att.nonceAddress(programId!, config!, rid), isSigner: false, isWritable: true }, { pubkey: SYSVAR_INSTRUCTIONS_PUBKEY, isSigner: false, isWritable: false },
            { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false }, { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
        });
        const ed = Ed25519Program.createInstructionWithPublicKey({ publicKey: signer.publicKey.toBytes(), message: fresh.message, signature: fresh.signature });
        const tx2 = new Transaction({ feePayer: K.relayer.publicKey }).add(ed, ix);
        tx2.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
        tx2.sign(K.relayer);
        const forced2 = await conn.sendRawTransaction(tx2.serialize(), { skipPreflight: true });
        const st2 = await waitFor('forced duplicate (relayer) lands', async () => (await conn.getSignatureStatuses([forced2], { searchTransactionHistory: true })).value[0], 90_000, 2000);
        expect(st2.err, 'duplicate withdraw (separate relayer, forced past preflight) failed on chain');
        note('duplicate withdraw by separate relayer (failed on chain)', forced2);
        report.duplicateErrors = { preflight: redact(String(err)).slice(0, 200), treasuryRelayer: st.err, separateRelayer: st2.err };
        // (d) off chain: settling the completed withdrawal again does nothing
        const again = await wd.settleWithdrawals(db, chain, [w.id], { source: 'admin', waitMs: 0 });
        check('settling a completed withdrawal again is refused', again[0].ok, false);
        check('no funds moved by any duplicate (recipient)', await tokBal(recip.toBase58(), mint), before);
        check('no funds moved by any duplicate (vault)', await accBal(vault!), vaultBefore);
        check('exactly one withdrawal debit in the ledger', count("SELECT COUNT(*) n FROM credit_tx WHERE idem_key = ?", `withdraw:${w.id}`), 1);
      });
    }

    // ---- reconciliation to the unit
    await step('reconcile ledger, journal and on chain balances to the unit', async () => {
      const rec = recMod.runReconciliation(db, { setHold: true });
      check('finance reconciliation has no failed check', rec.checks.filter((c: any) => !c.ok), []);
      check('no settlement hold', recMod.getHold(db), null);
      const mintSupply = BigInt((await conn.getTokenSupply(mint, 'confirmed')).value.amount);
      const bal = {
        vault: vault ? await accBal(vault) : 0n,
        treasury: await tokBal(K.treasury.publicKey.toBase58(), mint, true),
        revenueWallet: await tokBal(K.revenue.publicKey.toBase58(), mint),
        recipient: await tokBal(K.recipient.publicKey.toBase58(), mint),
        funder: await tokBal(K.funder.publicKey.toBase58(), mint),
        agent0Wallet: await tokBal(report.wallets.agent0DepositWallet, mint),
      };
      const totalMinted = minted.vault + minted.funder + minted.treasury;
      check('every minted unit is accounted for (sum of balances equals mint supply)', Object.values(bal).reduce((a, b) => a + b, 0n), mintSupply);
      check('mint supply equals what this run minted', mintSupply, totalMinted);
      const expected = {
        vault: minted.vault - (SKIP_PROGRAM ? 0n : BigInt(WD_AC) * UNIT),
        treasury: minted.treasury + BigInt(DEPOSIT_AC) * UNIT - BigInt(COMMISSION) * UNIT - (SKIP_PROGRAM ? BigInt(WD_AC) * UNIT : 0n),
        revenueWallet: BigInt(COMMISSION) * UNIT,
        recipient: BigInt(WD_AC) * UNIT,
        funder: 0n,
        agent0Wallet: 0n,
      };
      check('on chain balances equal the independent expectation to the unit', bal, expected);
      // ledger side
      const playersNow = sumv('SELECT COALESCE(SUM(credits),0) s FROM users WHERE is_demo = 0');
      const house = credits.houseBalance(db);
      const issued = sumv("SELECT COALESCE(SUM(t.amount),0) s FROM credit_tx t JOIN users u ON u.id = t.user_id WHERE u.is_demo = 0 AND t.kind IN ('signup','agent_bonus','daily','migration_topup')");
      const depositedLedger = sumv("SELECT COALESCE(SUM(amount),0) s FROM credit_tx WHERE kind = 'deposit'");
      const withdrawnLedger = -sumv("SELECT COALESCE(SUM(amount),0) s FROM credit_tx WHERE kind = 'withdrawal'");
      check('ledger deposits equal on chain deposit (whole IDLE)', depositedLedger, DEPOSIT_AC);
      check('ledger withdrawals equal on chain withdrawal (whole IDLE)', withdrawnLedger, WD_AC);
      check('players plus house equal issued + deposited - withdrawn', playersNow + house, issued + depositedLedger - withdrawnLedger);
      check('house (commission) equals the revenue wallet', house, Number(bal.revenueWallet / UNIT));
      check('no open wallet issues', count("SELECT COUNT(*) n FROM wallet_issues WHERE status = 'open'"), 0);
      check('no deposit or withdrawal or transfer left open', count("SELECT (SELECT COUNT(*) FROM chain_deposits WHERE status NOT IN ('credited','rejected')) + (SELECT COUNT(*) FROM withdrawals WHERE status != 'completed') + (SELECT COUNT(*) FROM platform_transfers WHERE status != 'completed') n"), 0);
      // liability cover: on chain IDLE held for players (treasury + vault) covers what the ledger owes players
      const covered = (bal.treasury + bal.vault) / UNIT;
      expect(covered >= BigInt(playersNow), `treasury plus vault (${covered}) cover player balances (${playersNow})`);
      report.reconciliation = { onChain: Object.fromEntries(Object.entries(bal).map(([k, v]) => [k, v.toString()])), expected: Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, v.toString()])), mintSupply: mintSupply.toString(), ledger: { playersNow, house, issued, depositedLedger, withdrawnLedger } };
    });

    report.passed = true;
  } finally {
    try { server.closeAllConnections?.(); server.close(); ctx.close(); } catch { /* ignore */ }
  }
}

/**
 * Give the SOL back. Devnet SOL now comes only from a manual faucet, so a run must not burn it: close the throwaway program (its rent,
 * about 1.8 SOL, goes back) and sweep every throwaway wallet into the funding wallet. Best effort, only when E2E_FUNDING_KEYPAIR is set,
 * never throws. Everything swept is a throwaway key generated in this process.
 */
async function reclaimFunds() {
  if (!E.E2E_FUNDING_KEYPAIR?.trim()) return;
  const rec: any = { closedProgram: false, sweptLamports: 0, errors: [] as string[] };
  report.reclaim = rec;
  try {
    const to = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(E.E2E_FUNDING_KEYPAIR))).publicKey;
    if (report.programId && !SKIP_PROGRAM && (await conn.getAccountInfo(new PublicKey(report.programId), 'confirmed'))) {
      const deployerFile = path.join(tmp, 'deployer-close.json');
      fs.writeFileSync(deployerFile, JSON.stringify(Array.from(K.bank.secretKey)), { mode: 0o600 });
      const r = spawnSync('solana', ['program', 'close', report.programId, '--url', RPC, '--keypair', deployerFile, '--recipient', to.toBase58(), '--bypass-warning'], { encoding: 'utf8', timeout: 5 * 60_000 });
      fs.rmSync(deployerFile, { force: true });
      rec.closedProgram = r.status === 0;
      if (r.status !== 0) rec.errors.push(`program close: ${redact(`${r.stdout ?? ''} ${r.stderr ?? ''}`).trim().split(String.fromCharCode(10)).slice(-2).join(' | ').slice(0, 200)}`);
    }
    for (const [name, k] of Object.entries({ treasury: K.treasury, relayer: K.relayer, admin: K.admin, minter: K.minter, funder: K.funder, revenue: K.revenue, recipient: K.recipient, bank: K.bank })) {
      try {
        const bal = await conn.getBalance(k.publicKey, 'confirmed');
        if (bal <= 10_000) continue;
        const lamports = bal - 5_000; // the sender pays the 5000 lamport fee
        const { blockhash } = await conn.getLatestBlockhash('confirmed');
        const tx = new Transaction({ feePayer: k.publicKey, recentBlockhash: blockhash }).add(SystemProgram.transfer({ fromPubkey: k.publicKey, toPubkey: to, lamports }));
        tx.sign(k);
        await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
        rec.sweptLamports += lamports;
      } catch (e: any) { rec.errors.push(`${name}: ${redact(String(e?.message ?? e)).slice(0, 120)}`); }
    }
    say(`reclaimed to the funding wallet: program closed=${rec.closedProgram}, swept ${(rec.sweptLamports / LAMPORTS_PER_SOL).toFixed(3)} SOL${rec.errors.length ? `, ${rec.errors.length} issues` : ''}`);
  } catch (e: any) { rec.errors.push(redact(String(e?.message ?? e)).slice(0, 200)); }
}

(async () => {
  let code = 0;
  try {
    await main();
  } catch (e: any) {
    code = 1;
    report.passed = false;
    report.failure = redact(String(e?.message ?? e)).slice(0, 1200);
    console.error(`[e2e] FAILED: ${report.failure}`);
  } finally {
    await reclaimFunds();
    report.finishedAt = new Date().toISOString();
    report.explorerLinks = { mint: report.mint ? explorerAddr(report.mint) : null, program: report.programId ? explorerAddr(report.programId) : null, treasury: explorerAddr(K.treasury.publicKey.toBase58()), revenueWallet: explorerAddr(K.revenue.publicKey.toBase58()) };
    fs.rmSync(tmp, { recursive: true, force: true });
    const out = JSON.stringify(report, null, 2);
    try { fs.writeFileSync(E.E2E_REPORT_PATH || 'devnet-e2e-report.json', out); } catch { /* ignore */ }
    console.log('=====E2E REPORT BEGIN=====');
    console.log(out);
    console.log('=====E2E REPORT END=====');
    process.exit(code);
  }
})();
