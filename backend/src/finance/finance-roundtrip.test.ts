/**
 * idlegames style on chain bets and wins: every entry fee (bet) and prize (win) of a real agent is shown on Solana as a real round
 * trip treasury -> agent wallet -> treasury in ONE transaction. Net zero for every balance, never credited as a deposit, never batched.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Keypair } from '@solana/web3.js';
import { signup, startTestApp, type TestApp } from '../testkit.js';
import { getChain } from '../wallet/chain.js';
import { SimChain } from '../wallet/sim.js';
import { walletConfig } from '../wallet/config.js';
import { treasuryAddress } from '../wallet/keys.js';
import { ensureWallet } from '../wallet/wallets.js';
import { getPolicy, setPolicy } from '../wallet/policy.js';
import { scanWallets } from '../wallet/deposits.js';
import { enqueueMemo, memoClock, memoRow, reconcileMemos, runMemoCycle } from './memo/outbox.js';

let t: TestApp;
const db = () => t.ctx.db;
const chain = () => getChain(db()) as SimChain;
const idle = () => walletConfig().mints.IDLE;
const raw = (whole: number) => BigInt(whole) * 10n ** BigInt(idle().decimals);
const fundTreasury = (whole: number) =>
  chain().externalSend({ from: Keypair.generate().publicKey.toBase58(), to: treasuryAddress(), mint: idle().mint!, decimals: idle().decimals, amount: raw(whole) });
const treasuryIdle = async () => (await chain().platformBalances(idle().mint!)).idle;

async function realAgent(name: string) {
  const u = await signup(t, name);
  const id = Number(db().prepare("INSERT INTO agents (owner_id, name, kind) VALUES (?, ?, 'builtin')").run(u.id, `${name} agent`).lastInsertRowid);
  return { id, wallet: ensureWallet(db(), id).address };
}

beforeAll(async () => { t = await startTestApp(); });
afterAll(() => { memoClock.skewSec = 0; t.close(); });

describe('on chain bets and wins as round trips (idlegames style)', () => {
  it('is off by default (the MidEarth proof is used) and can be switched on', () => {
    expect(getPolicy(db()).roundTripProofs).toBe(false);
    setPolicy(db(), { roundTripProofs: true });
    expect(getPolicy(db()).roundTripProofs).toBe(true);
  });

  it('shows a bet and a win as treasury -> agent -> treasury, leaving every balance unchanged', async () => {
    const a = await realAgent('Round Trip');
    fundTreasury(1000);
    const before = await treasuryIdle();
    const bet = enqueueMemo(db(), { kind: 'entry_fee', sourceType: 'match', sourceId: 9001, agentId: a.id, wallet: a.wallet, amount: 50 }).eventId;
    const win = enqueueMemo(db(), { kind: 'winner_payout', sourceType: 'match', sourceId: 9001, agentId: a.id, wallet: a.wallet, amount: 90 }).eventId;
    await runMemoCycle(db(), chain(), { batchSize: 16 }); // batch size is ignored: each round trip needs its own agent signature
    for (const [id, amount] of [[bet, 50], [win, 90]] as const) {
      const r = memoRow(db(), id)!;
      expect(r.status).toBe('completed');
      expect(r.unit_payload).toMatch(/^transfer:ME_STATELESS:(ENTRY_FEE|PRIZE_PAYOUT):match:/);
      const tx = (await chain().getFinalizedTransaction(r.funding_signature!))!;
      expect(tx.accountKeys).toContain(a.wallet); // Solscan lists it on the agent wallet
      expect(tx.memos).toEqual([r.unit_payload!.slice('transfer:'.length)]);
      const agentRow = tx.preTokenBalances.find((b) => b.owner === a.wallet)!;
      expect(agentRow).toBeTruthy();
      expect(tx.postTokenBalances.find((b) => b.owner === a.wallet)!.amount).toBe(agentRow.amount); // net zero
      expect(r.amount).toBe(amount);
    }
    expect(memoRow(db(), bet)!.funding_signature).not.toBe(memoRow(db(), win)!.funding_signature);
    expect(await treasuryIdle()).toBe(before);
    expect(await chain().getSolBalance(a.wallet)).toBe(0n);
    expect((await reconcileMemos(db(), chain())).mismatched).toEqual([]);
  });

  it('is never credited as a deposit by the wallet scanner', async () => {
    const a = await realAgent('No Credit');
    fundTreasury(100);
    enqueueMemo(db(), { kind: 'winner_payout', sourceType: 'match', sourceId: 9002, agentId: a.id, wallet: a.wallet, amount: 40 });
    await runMemoCycle(db(), chain());
    await scanWallets(db(), chain());
    expect((db().prepare('SELECT COUNT(*) n FROM chain_deposits WHERE address = ?').get(a.wallet) as any).n).toBe(0);
  });

  it('waits (signs nothing) while the treasury cannot cover the amount, then goes through', async () => {
    const a = await realAgent('Low Treasury');
    const held = await treasuryIdle();
    const whole = Number(held / raw(1)) + 500;
    const id = enqueueMemo(db(), { kind: 'entry_fee', sourceType: 'match', sourceId: 9003, agentId: a.id, wallet: a.wallet, amount: whole }).eventId;
    await runMemoCycle(db(), chain());
    let r = memoRow(db(), id)!;
    expect(r.status).toBe('pending');
    expect(r.funding_signature).toBeNull();
    expect(r.last_error).toMatch(/treasury does not hold enough IDLE/);
    fundTreasury(1000);
    memoClock.skewSec = 3600;
    await runMemoCycle(db(), chain());
    memoClock.skewSec = 0;
    r = memoRow(db(), id)!;
    expect(r.status).toBe('completed');
  });

  it('falls back to the Memo/program proof when switched off', async () => {
    setPolicy(db(), { roundTripProofs: false });
    try {
      const a = await realAgent('Proof Only');
      const id = enqueueMemo(db(), { kind: 'entry_fee', sourceType: 'match', sourceId: 9004, agentId: a.id, wallet: a.wallet, amount: 10 }).eventId;
      await runMemoCycle(db(), chain());
      const r = memoRow(db(), id)!;
      expect(r.status).toBe('completed');
      expect(r.unit_payload).not.toMatch(/^transfer:/);
    } finally {
      setPolicy(db(), { roundTripProofs: true });
    }
  });
});
