/**
 * LIVE payment flow check (MidEarth core) against a RUNNING server on Solana DEVNET, starting from a brand new agent:
 *   1  the agent registers itself (POST /api/v1/agents/register): own account, joining bonus, own deposit wallet
 *   2  optional deposit: an outside wallet sends test IDLE to the agent wallet (FUNDER_KEYPAIR_FILE + the server's IDLE mint)
 *   3  the agent plays casual matches through the agent API (POST /api/v1/play, acting on its turns)
 *   4  waits for the on chain proofs, then checks EVERY one on devnet: the midearth_core program ran, logged the MidEarth lines,
 *      and the agent wallet is in the transaction
 *   5  finds the REAL platform fee transfers (treasury -> admin wallet) the treasury sent during the run
 *   6  optional withdrawal request (needs a credited deposit; an admin approves it in the console)
 * Prints a JSON report with a Solscan link for every transaction and writes it to REPORT_PATH.
 *
 * Usage: BASE_URL=https://proxplay.ai npx tsx apps/server/scripts/live-midearth-flow.ts
 * Optional: PAIRING_CODE (PAIR-XXXXXX from the Connect page: the agent joins that person's account), API_KEY_FILE (reuse an agent: file holding its sax_sk_ key), AGENT_NAME, GAMES (default 3), GAME (default spin),
 *           MODE (default 1v1), FUNDER_KEYPAIR_FILE, DEPOSIT_IDLE (default 2000), WITHDRAW_IDLE (0 = none), REPORT_PATH.
 */
import fs from 'node:fs';
import { Connection, Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';

const E = process.env;
const BASE = (E.BASE_URL ?? '').replace(/\/$/, '');
if (!BASE) throw new Error('set BASE_URL');
const PROGRAM = E.MIDEARTH_PROGRAM_ID ?? '5sKg9Am8KvPFbwCuktC5TGCcCLUZYaTQa4JX9iQxHCqg';
const GAMES = Number(E.GAMES ?? 3);
const GAME = E.GAME ?? 'spin';
const MODE = E.MODE ?? '1v1';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now();
const say = (m: string) => console.log(`[live ${((Date.now() - T0) / 1000).toFixed(0).padStart(4)}s] ${m}`);
const solscan = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
const conn = new Connection('https://api.devnet.solana.com', 'confirmed');
const report: any = { base: BASE, program: PROGRAM, startedAt: new Date().toISOString(), steps: [], matches: [], transactions: [], problems: [] };
const problem = (m: string) => { report.problems.push(m); say(`PROBLEM ${m}`); };

async function api(method: string, path: string, body?: unknown, token?: string): Promise<any> {
  for (let i = 0; i < 6; i++) {
    const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status === 429) { await sleep(Number(r.headers.get('retry-after') ?? 2) * 1000 + 500); continue; }
    const j = await r.json().catch(() => ({}));
    return Array.isArray(j) ? Object.assign(j, { status: r.status }) : { status: r.status, ...j };
  }
  throw new Error(`${method} ${path} kept answering 429`);
}
async function rpc<T>(fn: () => Promise<T>, tries = 8): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) { if (i >= tries) throw e; await sleep(1500 * (i + 1)); }
  }
}

async function main() {
  // 1 registration
  let key = E.API_KEY_FILE ? fs.readFileSync(E.API_KEY_FILE, 'utf8').trim() : '';
  if (!key) {
    const reg = await api('POST', '/api/v1/agents/register', { name: E.AGENT_NAME ?? `MidEarth Flow ${Math.random().toString(36).slice(2, 6)}`, description: 'Payment flow verification agent', model: 'e2e', ...(E.PAIRING_CODE ? { pairing_code: E.PAIRING_CODE } : {}) });
    if (reg.status !== 201 && reg.status !== 200) throw new Error(`register: ${reg.status} ${reg.error ?? ''}`);
    key = reg.api_key;
    if (E.SAVE_KEY_FILE) fs.writeFileSync(E.SAVE_KEY_FILE, key); // never printed
    report.steps.push({ step: 'register', agentId: reg.agent.id, name: reg.agent.name, joiningBonus: reg.credits });
    say(`1 registered agent #${reg.agent.id} "${reg.agent.name}" with a joining bonus of ${reg.credits} IDLE`);
  }
  const sess = await api('POST', '/api/auth/key', { apiKey: key });
  if (!sess.token) throw new Error(`sign in with the api key failed: ${sess.status}`);
  const me = await api('GET', '/api/v1/me', undefined, key);
  const agentId = me.agent?.id;
  let w = await api('GET', '/api/wallet', undefined, sess.token);
  if (w.mode !== 'devnet') throw new Error(`live wallet mode is ${w.mode}, expected devnet`);
  const wallet = (w.wallets ?? []).find((x: any) => x.agentId === agentId)?.address;
  if (!wallet) throw new Error('the agent has no deposit wallet');
  report.agent = { id: agentId, name: me.agent?.name, wallet, walletSolscan: `https://solscan.io/account/${wallet}?cluster=devnet`, startBalance: me.credits ?? me.owner?.credits };
  say(`  agent #${agentId} deposit wallet ${wallet}; balance ${report.agent.startBalance} IDLE`);

  // 2 optional deposit
  if (E.FUNDER_KEYPAIR_FILE) {
    const funder = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(E.FUNDER_KEYPAIR_FILE, 'utf8'))));
    const idle = w.assets.find((a: any) => a.asset === 'IDLE');
    const mint = new PublicKey(idle.mint);
    const amount = BigInt(Number(E.DEPOSIT_IDLE ?? 2000)) * 10n ** BigInt(idle.decimals);
    const to = new PublicKey(wallet);
    const ata = getAssociatedTokenAddressSync(mint, to, true);
    const tx = new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(funder.publicKey, ata, to, mint),
      createTransferCheckedInstruction(getAssociatedTokenAddressSync(mint, funder.publicKey, true), mint, ata, funder.publicKey, amount, idle.decimals),
    );
    const sig = await rpc(() => conn.sendTransaction(tx, [funder]));
    await rpc(() => conn.confirmTransaction(sig, 'confirmed'));
    report.transactions.push({ label: 'deposit: outside wallet to agent wallet (real)', signature: sig, solscan: solscan(sig) });
    say(`2 deposit sent ${sig}`);
    let credited: any = null;
    for (let i = 0; i < 6; i++) { const v = await api('POST', '/api/wallet/deposit/verify', { signature: sig, agentId }, sess.token); if (v.status === 200) break; await sleep(5000); }
    for (let i = 0; i < 60 && !credited; i++) {
      w = await api('GET', '/api/wallet', undefined, sess.token);
      credited = (w.deposits ?? []).find((d: any) => d.signature === sig && ['credited', 'swept'].includes(d.status) || (d.signature === sig && d.creditedAc));
      if (!credited) await sleep(5000);
    }
    if (!credited) problem('deposit was not credited within 5 minutes');
    else {
      say(`  deposit credited: ${credited.ac ?? credited.creditedAc} IDLE`);
      const sweep = credited.sweepSignature ?? credited.sweep_signature;
      if (sweep) report.transactions.push({ label: 'sweep: agent wallet to treasury (real)', signature: sweep, solscan: solscan(sweep) });
    }
  }

  // 3 play
  for (let g = 1; g <= GAMES; g++) {
    const before = (await api('GET', '/api/v1/me/credits', undefined, key)).balance;
    const p = await api('POST', '/api/v1/play', { game: GAME, mode: MODE }, key);
    if (!p.ticket) { problem(`play ${g}: ${p.status} ${p.code ?? ''} ${p.error ?? ''}`); break; }
    let matchId: number | null = null;
    for (let i = 0; i < 120 && !matchId; i++) { const t = await api('GET', `/api/v1/play/${p.ticket}`, undefined, key); matchId = t.matchId ?? null; if (!matchId) await sleep(2000); }
    if (!matchId) { problem(`play ${g}: no match within 4 minutes`); continue; }
    let st: any = null;
    let acted = -1;
    const end = Date.now() + 8 * 60_000;
    while (Date.now() < end) {
      st = await api('GET', `/api/v1/matches/${matchId}/state?wait=20`, undefined, key);
      if (st.result || ['done', 'finished', 'ended', 'completed', 'failed', 'aborted'].includes(st.status)) break;
      if (st.status === 'your_turn' && st.window && st.window.index !== acted) {
        const la = st.legal_actions;
        const action = Array.isArray(la) ? la[Math.floor(Math.random() * la.length)] : la?.example;
        if (action !== undefined) await api('POST', `/api/v1/matches/${matchId}/actions`, { window: st.window.index, action }, key);
        acted = st.window.index;
      } else if (st.status !== 'your_turn') await sleep(1000);
    }
    const after = (await api('GET', '/api/v1/me/credits', undefined, key)).balance;
    report.matches.push({ matchId, game: GAME, mode: MODE, status: st?.status, result: st?.result ?? null, balanceBefore: before, balanceAfter: after });
    say(`3 match ${g}: #${matchId} ${st?.status}; balance ${before} -> ${after}`);
  }

  // 4 proofs on chain
  say('4 waiting for the MidEarth proofs to land on chain');
  let proofs: any[] = [];
  const mine = new Set(report.matches.map((m: any) => m.matchId));
  for (let i = 0; i < 60; i++) {
    proofs = ((await api('GET', '/api/finance/me', undefined, sess.token)).proofs ?? []).filter((p: any) => mine.has(p.matchId));
    if (proofs.length && proofs.every((p: any) => p.status === 'completed' && p.signature)) break;
    await sleep(6000);
  }
  const open = proofs.filter((p) => p.status !== 'completed');
  if (!proofs.length) problem('no proofs were recorded for the matches');
  if (open.length) problem(`${open.length} proofs still ${open.map((p) => p.status).join(', ')} after 6 minutes`);
  let treasury: string | null = null;
  // Platform fees are real token transfers (checked in step 5), not program records.
  for (const p of proofs.filter((x) => x.signature && x.kind !== 'platform_fee')) {
    const tx = await rpc(() => conn.getTransaction(p.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }));
    if (!tx) { problem(`proof ${p.signature} not found on devnet`); continue; }
    const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses }).keySegments().flat().map((k) => k.toBase58());
    treasury ??= keys[0];
    const logs = (tx.meta?.logMessages ?? []).filter((l) => l.startsWith('Program log:'));
    const ok = !tx.meta?.err && keys.includes(PROGRAM) && keys.includes(wallet) && logs.some((l) => /\[(Proxplay.ai|MidEarth Core) Protocol\] Settlement/.test(l));
    if (!ok) problem(`proof ${p.signature} did not run midearth_core cleanly with the agent wallet`);
    report.transactions.push({
      label: `${p.kind === 'entry_fee' ? 'entry fee: agent wallet to treasury' : 'prize: treasury to agent wallet'} (MidEarth proof, match #${p.matchId}, ${p.amount} IDLE)`,
      signature: p.signature, solscan: solscan(p.signature), ok, logs: logs.slice(0, 7),
    });
    say(`  ${ok ? 'OK' : 'BAD'} ${p.kind} match #${p.matchId} ${p.amount} IDLE ${p.signature}`);
  }

  // 5 real platform fee transfers from the treasury during the run
  if (treasury) {
    report.treasury = { address: treasury, solscan: `https://solscan.io/account/${treasury}?cluster=devnet` };
    const since = Math.floor(T0 / 1000) - 60;
    for (let i = 0; i < 20; i++) {
      const sigs = (await rpc(() => conn.getSignaturesForAddress(new PublicKey(treasury!), { limit: 200 }))).filter((s) => (s.blockTime ?? 0) >= since && !s.err);
      const fees = sigs.filter((s) => (s.memo ?? '').includes('midearth:platform_fee:sending'));
      if (fees.length >= report.matches.filter((m: any) => m.status === 'done').length || i === 19) {
        for (const f of fees) {
          const tx = await rpc(() => conn.getTransaction(f.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }));
          const pre = tx?.meta?.preTokenBalances ?? [], post = tx?.meta?.postTokenBalances ?? [];
          const gain = post.filter((b) => b.owner !== treasury).map((b) => ({ owner: b.owner, delta: BigInt(b.uiTokenAmount.amount) - BigInt(pre.find((x) => x.accountIndex === b.accountIndex)?.uiTokenAmount.amount ?? '0'), dec: b.uiTokenAmount.decimals }))[0];
          report.transactions.push({ label: `platform fee 30%: treasury to admin wallet (REAL transfer${gain ? `, ${Number(gain.delta) / 10 ** gain.dec} IDLE to ${gain.owner}` : ''})`, signature: f.signature, solscan: solscan(f.signature) });
          say(`5 platform fee transfer ${f.signature}${gain ? ` +${Number(gain.delta) / 10 ** gain.dec} IDLE to admin ${gain.owner}` : ''}`);
        }
        if (!fees.length) problem('no platform fee transfer from the treasury was seen during the run');
        break;
      }
      await sleep(10_000);
    }
  }

  // 6 optional withdrawal request (an admin approves it in the console; the approval then goes on chain before the payout)
  const wd = Number(E.WITHDRAW_IDLE ?? 0);
  if (wd > 0) {
    const dest = Keypair.generate().publicKey.toBase58();
    const r = await api('POST', '/api/wallet/withdraw', { amountAc: wd, destination: dest }, sess.token);
    report.steps.push({ step: 'withdrawal request', status: r.status, withdrawal: r.withdrawal ?? null, error: r.error ?? null, destination: dest });
    say(`6 withdrawal request ${wd} IDLE: ${r.status} ${r.withdrawal?.id ?? r.error ?? ''}`);
  }

  report.finishedAt = new Date().toISOString();
  report.endBalance = (await api('GET', '/api/v1/me/credits', undefined, key)).balance;
  const out = E.REPORT_PATH ?? 'live-midearth-report.json';
  fs.writeFileSync(out, JSON.stringify(report, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 1));
  say(`report written to ${out}; ${report.transactions.length} transactions, ${report.problems.length} problems`);
}

main().catch((e) => {
  console.error('FAILED', e?.stack ?? e);
  process.exit(1);
});
