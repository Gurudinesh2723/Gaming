# 12 Test Results

Recorded 2026-11-19 on the Windows 11 dev machine, Node 24 (`node:sqlite`), vitest 2.1.9. Only commands that were executed are listed, with what they printed. Everything ran against the **simulated chain** or in memory databases. No live chain, no validator, no payment provider.

## 1. Type checks

| Command | Result |
|---|---|
| `npx tsc --noEmit -p apps/server` | exit 0, no errors |
| `cd apps/web && npx tsc --noEmit -p .` | no errors printed (run while another agent was editing `apps/web`) |

## 2. Full suite

Command: `npx vitest run` (repo root)

```
Test Files  1 failed | 41 passed | 1 skipped (43)
     Tests  551 passed | 14 skipped (565)
  Duration  101.65s
```

* **The one failed file is not a test failure.** `programs/midearth_core_reference/midearth.test.ts` (0 tests ran) cannot load `@coral-xyz/anchor`, which is not installed. It is the verbatim owner supplied reference copy, never deployed. Install the package or exclude that folder from vitest to get a green run. I did not change either.
* 14 skipped: 13 in `programs/withdrawal/tests/integration.test.ts` (need a local `solana-test-validator`, never run) and 1 env gated 10,000 agent load test.
* Finance relevant files in that run: `wallet.test.ts` 31 passed, `wallet-program.test.ts` 20 passed, `finance/finance-ledger.test.ts` 16, `finance/finance-e2e.test.ts` 7, `finance/finance-memo-providers.test.ts` 20, `finance/finance-load.test.ts` 4 passed 1 skipped, `economy.test.ts` 22, `payouts.test.ts` 18, `programs/withdrawal/tests/attestation.test.ts` 5.

## 3. Withdrawal program path and lifecycle

Command: `npx vitest run apps/server/src/wallet-program.test.ts` (20 of 20 passed; also inside the full run)

Covered, on the simulated chain whose program checks mirror `programs/withdrawal`:
flag off uses the transfer path (no nonce rows); flag without a complete configuration stays inactive; program path pays once and records the nonce; **replay** of the same request id with a different signature is rejected (`NonceAlreadyUsed`) and pays nothing; forged authority, tampered amount, wrong recipient and expired attestation are rejected, an honest one is accepted; **paused** program rejects, request escalates to `manual_review` after 3 attempts with funds still reserved, then pays once after approval; **cap** rejection and the off chain cap mirror to manual review; **expired attestation** is never reused (same bytes cannot land, fresh attestation pays once); **RPC timeout after submission** (bytes landed, answer lost) is recognised and paid once; **chain outage after submission** stays `processing`, never re signed, completes once, 10 failed lookups become `reconciliation_required`, refused for blind reject, resolved by an admin with a note; **chain checked before resubmitting** (an existing nonce parks the request, nothing sent); an earlier valid attestation blocks switching paths; the authority seed is not found in `withdrawals`, `sim_txs`, `wallet_issues`, `audit_log`; manual review hold, approve, reject with single refund, reject refused from in flight states; reconciliation hold blocks settlement and auto payouts while in flight payouts still reconcile; **promo only balance is never withdrawable even with every policy switch off**; finance reconcile agrees afterwards; the `withdrawals` table migration keeps every row, accepts the new statuses, is idempotent, and keeps the unique signature index; the real RPC builder produces `[compute budget, create ATA, ed25519, withdraw]` with the ed25519 instruction immediately before `withdraw`, correct discriminator, request id, amount and expiry, 11 accounts and a verifying signature (no network, stubbed connection).

What this does **not** prove: the Rust program on a validator, a real RPC, real fees, real blockhash behaviour. The simulation is my re implementation of the program's checks; if it differs from the Rust, these tests would not notice (the native Rust tests in doc 09 cover the Rust logic).

## 4. Load and property tests

Commands: `npx vitest run apps/server/src/finance/finance-load.test.ts` (100 and 1,000 agents, duplicate prevention, overdraw property) and `npx tsx apps/server/src/finance/load-run.ts 10000` (10,000 agents, env gated in vitest with `LOAD_10K=1`). The wallet is `off`: **no chain activity, no wallet, no memo for any simulated player** (asserted: `sim_txs`, `wallets`, `onchain_memo_events` row count is 0).

Workload: N owners with 5,000 signup IDLE each; round 1 all 1v1 pairs, round 2 free for all of 5 (50/30/20 podium); 50 IDLE entry, 30% commission; matches run concurrently interleaved between escrow and settlement; then every escrow and settlement is delivered again (replay). Expected balances, commission and supply are computed independently inside the harness.

| Agents | Matches | Journals | Ledger entries | Play time | Matches/s | Ledger rows/s | Replay time | Reconcile | Balances wrong | Duplicate rows after replay | Supply vs issued | Commission vs expected |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 100 | 70 | 480 | 960 | 0.9 to 2.1 s | 33 to 75 | 180 to 405 | 0.5 to 1.4 s | 3 to 12 ms | 0 | 0 | 500,000 = 500,000 | 3,000 = 3,000 |
| 1,000 | 700 | 4,800 | 9,600 | 6.6 to 8.5 s | 82 to 106 | 446 to 576 | 5.0 to 5.5 s | 18 to 21 ms | 0 | 0 | 5,000,000 = 5,000,000 | 30,000 = 30,000 |
| 10,000 | 7,000 | 48,000 | 96,000 | 67.4 s | 104 | 564 | 70.8 s | 369 ms | 0 | 0 | 50,000,000 = 50,000,000 | 300,000 = 300,000 |

(Ranges are separate runs, the full suite run being slower because other tests ran in parallel. 10,000 agents ran once, about 2.5 minutes in total, which is why it is a script and an env gated test.)

All reconciliation checks passed at every size, balances matched the expectation **to the unit** for every agent, replay created no row and moved no balance, players plus house equal exactly the issued supply.

Also asserted: 200 concurrent applications of one idempotency key move money once (and 50 for the house); 2,000 random debits and credits never overdraw and a refused debit leaves no trace in any ledger.

**Performance finding fixed during this work.** `reconcile` took 1,854 ms at 1,000 agents and grew with the square of the journal count, because `no_orphan_journals` compared `'u:' || t.idem_key` (an expression that cannot use the unique index, so it scanned `credit_tx` for every journal). It now looks up `substr(j.idem_key, 3)` against the indexed key: 21 ms at 1,000 agents and 369 ms at 10,000.

Throughput is about 100 matches per second and 500 to 600 ledger rows per second on this machine (single process, in memory SQLite, every operation in its own transaction with a double entry mirror). That is far above the current need but it is one writer; real concurrency across processes, disk I/O (WAL on the server disk) and HTTP overhead are **not** measured here. The existing `concurrency.test.ts` covers parallel HTTP access.

## 4b. CI on Linux (reported by the owner, 2026-11-19)

The GitHub Actions workflow `finance-chain-tests` (`.github/workflows/finance-chain-tests.yml`, branch `finance-devnet-ci`) is **green on Linux (ubuntu-24.04)**, confirmed by the owner: the withdrawal program **builds to SBF** and the **validator security suite passed (13 tests)** on a local `solana-test-validator`. I did not run it myself; this is the owner's report of the CI result. This supersedes the earlier statements that the program was never compiled and that the 13 integration tests were never run. It is a local validator only: **not a devnet or mainnet verification**.

## 4c. Devnet end to end script (added, not yet run to completion)

`apps/server/scripts/devnet-e2e.ts` plus the manual workflow job `devnet-e2e` (input `devnet_e2e`) were added. `npx tsc --noEmit -p apps/server` is clean with the script included, and `npx vitest run apps/server/src/wallet apps/server/src/finance` passed (6 files, 98 passed, 1 skipped, plus the new `wallet/solana.test.ts`, 2 tests, stubbed connection). What was actually executed against the live devnet RPC from the dev machine: the genesis hash check (matched devnet) and the funding step, which **failed**: the public devnet RPC faucet answers `410 Gone: The RPC faucet is closed on this cluster`, so no SOL could be obtained and nothing after funding ran (no mint, no deploy, no deposit, no memo, no withdrawal). The failure path prints the throwaway address and the faucet link, as designed. **Devnet is not verified.** See doc 13 for how the owner runs it (fund the printed throwaway bank from https://faucet.solana.com or provide a devnet only funding key secret).

Real RPC code reviewed against `@solana/web3.js` 1.98 and `spl-token` 0.4 and fixed (stubbed tests only, never live): the deposit scanner missed SPL deposits into an existing token account (`listIncoming` now also scans the wallet's token accounts), and `getFinalizedTransaction` never returned the memo payloads, so the memo reconciler could not compare the chain with the stored payload (it now reads them from the compiled instructions).

## 4d. Local validator, full flow (run by me on Ubuntu 26.04 / WSL2, 2026-11-20)

Environment: Ubuntu on WSL2 (8 cores), Node 24.14.1, Rust 1.100, Solana/Agave CLI 4.4.1, `solana-test-validator` 4.4.1.

* `bash programs/withdrawal/scripts/test-local.sh`: `tsc` clean, **17 of 17** Rust tests, program built with `cargo build-sbf`, **18 of 18** vitest tests (the 13 validator security tests against a real local validator plus the 5 attestation tests).
* `E2E_LOCAL=1 npx tsx apps/server/scripts/devnet-e2e.ts` against a local validator (real `RpcChain`, real server code, throwaway keys, test mint standing in for IDLE): **15 of 15 steps, 86 of 86 checks, `passed: true`, exit 0** (second run; the first run passed 78 of 78 checks and failed only on a script bug, a `JSON.stringify` of a bigint in the comparison helper, fixed in the same change). The steps: deposit detect, sweep to treasury and credit through the scanner with finalized reads; a 10 agent 50 IDLE game with 30% commission through the real settle path; 14 memo events sent batched through the RPC and read back from the chain; revenue transfer to the revenue wallet within the reserve; a 1000 IDLE withdrawal through the program (attestation plus `withdraw`); replay and duplicate attempts that must not pay twice; reconciliation of ledger, journal and on chain balances to the base unit (vault 4,000 + treasury 102,850 + revenue wallet 150 + recipient 1,000 = mint supply 108,000 IDLE; players 53,850 + house 150 = issued 52,000 + deposited 3,000 - withdrawn 1,000).

Bugs found by the real chain runs (the simulated chain could never show them), all fixed with tests: the server's base58 encoder used a 59 character alphabet (every signature it produced was invalid on a real RPC, so a sweep that landed was never seen: deposit stuck in `sweeping`; it is also on `main` from the earlier wallet port, wallets are off in production); the memo transaction compute cap of 30,000 units made every memo fail preflight (the Memo program needs about 40,000, plus about 4,000 per batched entry) and the error string returned by `broadcast()` was ignored; the RPC client had no request timeout. A real 16 entry batched memo was also confirmed on public devnet and read back identically.

What this is NOT: a local validator is not a public network. No transaction of this flow has run on public devnet (the faucet is closed and devnet funding needs the owner) and none on mainnet. Local validator timing and RPC rate limits differ from public RPC providers.

## 5. What was not run

* `programs/withdrawal/tests/integration.test.ts` and the SBF build were not run on the Windows dev machine; they are green in CI on Linux (section 4b, owner reported).
* The devnet end to end script did not complete on PUBLIC devnet (faucet closed, section 4c). It passes in full on a local validator (section 4d). Apart from one memo batch, no devnet transaction was sent, no mainnet transaction, no real provider, no real KYC.
* Load with disk backed SQLite, with HTTP, with deposits and withdrawals for the simulated players (by design: no chain per simulated player).
* The web UI for the new admin actions.
