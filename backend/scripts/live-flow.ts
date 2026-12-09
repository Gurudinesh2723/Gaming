/**
 * Full payment flow against a RUNNING server on Solana DEVNET: register a player and an agent, find the agent's own deposit wallet,
 * send test IDLE to it from an outside wallet, verify the deposit, play games until the agent wins a reward, then list every
 * on chain transaction with a Solscan link. No withdrawal. Test tokens only.
 *
 * Usage: BASE_URL=https://... KEYS_FILE=<...-keys.json> npx tsx apps/server/scripts/live-flow.ts
 * Optional: DEPOSIT_IDLE (default 3000), MAX_GAMES (default 10), REPORT_PATH.
 */
import fs from 'node:fs';
import { Connection, Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';

const BASE = (process.env.BASE_URL ?? '').replace(/\/$/, '');
const keysFile = process.env.KEYS_FILE ?? '';
if (!BASE || !keysFile) throw new Error('set BASE_URL and KEYS_FILE');
const DEPOSIT_IDLE = Number(process.env.DEPOSIT_IDLE ?? 3000);
const MAX_GAMES = Number(process.env.MAX_GAMES ?? 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now();
const say = (m: string) => console.log(`[flow ${((Date.now() - T0) / 1000).toFixed(0).padStart(4)}s] ${m}`);
const solscan = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
const k = JSON.parse(fs.readFileSync(keysFile, 'utf8'));
const funder = Keypair.fromSecretKey(Uint8Array.from(k.funder));
const MINT = new PublicKey(k.mint);
const DECIMALS = Number(k.decimals);
const conn = new Connection('https://api.devnet.solana.com', 'confirmed');
const report: any = { base: BASE, startedAt: new Date().toISOString(), games: [], proofs: [], transactions: [] };

async function api(method: string, path: string, body?: unknown, token?: string): Promise<any> {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status === 429) { await sleep(2000 * (i + 1)); continue; }
    return { status: r.status, ...(await r.json().catch(() => ({}))) };
  }
  throw new Error(`${method} ${path} kept answering 429`);
}
const need = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg); };
/** The public devnet RPC rate limits (HTTP 429, 'Connection rate limits exceeded'): retry with a growing pause. */
async function rpc<T>(fn: () => Promise<T>, tries = 8): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e: any) {
      if (i >= tries - 1 || !/429|rate limit|fetch failed|timed out|ECONN/i.test(String(e?.message ?? e))) throw e;
      await sleep(2500 * (i + 1));
    }
  }
}

/** Poll the transaction status ourselves: web3.js confirmTransaction opens a subscription whose rate limit errors cannot be caught. */
async function waitConfirmed(sig: string, timeoutMs = 120_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const { value } = await rpc(() => conn.getSignatureStatuses([sig], { searchTransactionHistory: true }));
    const st = value[0];
    if (st?.err) throw new Error(`transaction ${sig} failed on chain: ${JSON.stringify(st.err)}`);
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return;
    await sleep(2500);
  }
  throw new Error(`transaction ${sig} was not confirmed in time`);
}

async function main() {
  // 1. player + agent
  const email = `flow.${Date.now()}@example.com`;
  const password = `Flow-${Math.random().toString(36).slice(2)}-12345`;
  const reg = await api('POST', '/api/auth/register', { email, password, displayName: 'Payment Flow Test' });
  need(reg.token, `register failed: ${reg.status} ${reg.error ?? ''}`);
  say(`registered player ${email}`);
  const ag = await api('POST', '/api/agents', { name: `Flow Agent ${Math.random().toString(36).slice(2, 7)}`, kind: 'builtin' }, reg.token);
  need(ag.agent?.id, `agent create failed: ${ag.status} ${ag.error ?? ''}`);
  const agentId = ag.agent.id as number;
  say(`registered agent #${agentId} "${ag.agent.name}"`);

  // 2. the agent's own deposit wallet
  let w = await api('GET', '/api/wallet', undefined, reg.token);
  need(w.enabled, 'the wallet is not enabled on this server (WALLET_MODE is off): set the devnet settings and redeploy');
  let wallet = (w.wallets ?? []).find((x: any) => x.agentId === agentId);
  for (let i = 0; i < 6 && !wallet; i++) { await sleep(3000); w = await api('GET', '/api/wallet', undefined, reg.token); wallet = (w.wallets ?? []).find((x: any) => x.agentId === agentId); }
  need(wallet?.address, 'the agent has no deposit wallet');
  report.agent = { id: agentId, depositWallet: wallet.address, network: w.network };
  say(`agent deposit wallet ${wallet.address} (${w.network})`);
  const balStart = (await api('GET', '/api/finance/me', undefined, reg.token)).balance;

  // 3. an outside wallet sends test IDLE to the agent's wallet
  const to = new PublicKey(wallet.address);
  const ata = getAssociatedTokenAddressSync(MINT, to);
  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(funder.publicKey, ata, to, MINT),
    createTransferCheckedInstruction(getAssociatedTokenAddressSync(MINT, funder.publicKey), MINT, ata, funder.publicKey, BigInt(DEPOSIT_IDLE) * 10n ** BigInt(DECIMALS), DECIMALS),
  );
  tx.feePayer = funder.publicKey;
  const bh = await rpc(() => conn.getLatestBlockhash('confirmed'));
  tx.recentBlockhash = bh.blockhash; tx.sign(funder);
  const depositSig = await rpc(() => conn.sendRawTransaction(tx.serialize()));
  await waitConfirmed(depositSig);
  report.transactions.push({ label: `deposit: outside wallet sends ${DEPOSIT_IDLE} test IDLE to the agent wallet`, signature: depositSig, solscan: solscan(depositSig) });
  say(`deposit sent ${depositSig}`);

  // 4. the server verifies it, sweeps it to the treasury and credits virtual IDLE
  for (let i = 0; i < 6; i++) { const v = await api('POST', '/api/wallet/deposit/verify', { signature: depositSig, agentId }, reg.token); if (v.status === 200) break; await sleep(5000); }
  let credited: any = null;
  for (let i = 0; i < 60 && !credited; i++) {
    const s = await api('GET', '/api/wallet', undefined, reg.token);
    credited = (s.deposits ?? []).find((d: any) => d.signature === depositSig && d.status === 'credited');
    const cur = (s.deposits ?? []).find((d: any) => d.signature === depositSig);
    if (!credited) { if (i % 3 === 0) say(`deposit status: ${cur?.status ?? 'not seen yet'}`); await sleep(5000); }
  }
  need(credited, 'the deposit was not credited in time');
  say(`deposit credited: ${credited.ac} virtual IDLE`);
  // the sweep transaction (agent wallet to treasury): find it on chain by its memo
  const sigs = await rpc(() => conn.getSignaturesForAddress(to, { limit: 20 }));
  const sweep = sigs.find((x) => /sax:sweep/.test(x.memo ?? ''));
  if (sweep) { report.transactions.push({ label: 'sweep: agent wallet to treasury', signature: sweep.signature, solscan: solscan(sweep.signature) }); say(`sweep ${sweep.signature}`); }

  // 5. play until the agent is paid a prize
  let won = false;
  for (let g = 1; g <= MAX_GAMES && !won; g++) {
    const before = (await api('GET', '/api/finance/me', undefined, reg.token)).balance;
    const pn = await api('POST', '/api/play/now', { agentId }, reg.token);
    need(pn.status === 201 || pn.status === 200, `play failed: ${pn.status} ${pn.error ?? ''}`);
    let matchId = pn.matchId as number | null;
    for (let i = 0; i < 90 && !matchId; i++) { await sleep(2000); const t = await api('GET', `/api/play/${pn.ticketId}`, undefined, reg.token); matchId = t.matchId ?? null; }
    need(matchId, 'no match was created');
    let m: any = null;
    for (let i = 0; i < 120; i++) { m = await api('GET', `/api/matches/${matchId}`); if (m.status === 'done' || m.status === 'failed' || m.status === 'aborted') break; await sleep(3000); }
    await sleep(2500);
    const after = (await api('GET', '/api/finance/me', undefined, reg.token));
    const paid = (after.proofs ?? []).some((p: any) => p.kind === 'winner_payout' && p.matchId === matchId);
    report.games.push({ game: pn.game, matchId, status: m?.status, balanceBefore: before, balanceAfter: after.balance, paidPrize: paid });
    say(`game ${g}: ${pn.game} match #${matchId} ${m?.status}; balance ${before} -> ${after.balance}${paid ? ' (prize paid)' : ''}`);
    won = paid;
  }
  need(won, `no prize won in ${MAX_GAMES} games; raise MAX_GAMES`);

  // 6. the on chain proofs (memo transactions): wait until every one of them is final
  say('waiting for the memo transactions to be written on chain');
  let proofs: any[] = [];
  for (let i = 0; i < 40; i++) {
    proofs = (await api('GET', '/api/finance/me', undefined, reg.token)).proofs ?? [];
    if (proofs.length && proofs.every((p) => p.status === 'completed' || p.status === 'failed')) break;
    await sleep(8000);
  }
  report.proofs = proofs.map((p) => ({ kind: p.kind, matchId: p.matchId, amount: p.amount, status: p.status, signature: p.signature, solscan: p.signature ? solscan(p.signature) : null }));
  const final = await api('GET', '/api/finance/me', undefined, reg.token);
  report.balances = { start: balStart, end: final.balance, buckets: final.buckets };
  report.finishedAt = new Date().toISOString();
  const all = [...report.transactions, ...report.proofs.map((p: any) => ({ label: `${p.kind} memo (match #${p.matchId}, ${p.amount} IDLE, ${p.status})`, signature: p.signature, solscan: p.solscan }))];
  console.log('\n=====FLOW REPORT BEGIN=====');
  console.log(JSON.stringify({ ...report, allTransactions: all }, null, 2));
  console.log('=====FLOW REPORT END=====');
  if (process.env.REPORT_PATH) fs.writeFileSync(process.env.REPORT_PATH, JSON.stringify({ ...report, allTransactions: all }, null, 2));
}
main().then(() => process.exit(0)).catch((e) => { console.error('[flow] FAILED:', String(e?.message ?? e).slice(0, 500)); process.exit(1); });
