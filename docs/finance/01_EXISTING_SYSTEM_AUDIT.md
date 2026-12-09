# 01 Existing System Audit (Phase 0)

Audited 2026-11-19 on branch `games-wave-2` (clean tree). Read only: no financial code, schema or deployment was touched.
The project is **Proxplay.ai** (Express + `node:sqlite`, React/R3F web). "MidEarth" is the reference payment protocol that was ported into
`apps/server/src/wallet/` on 2026-11-18. There is **no separate MidEarth codebase** in this repository.

## Headline findings

1. **Coinflow does not exist in this repository.** A case insensitive search over source, docs, scripts and config finds nothing. There is no fiat checkout,
   no merchant auth, no webhook, no chargeback or KYC code. Historical sandbox services are not in this repo and were not probed.
   Fiat funding is therefore a missing capability that needs external credentials. Nothing was replaced or deleted.
2. **There is no Solana program.** No Anchor or native program and no memo code (the only "memo" matches are a free text column on ledger rows).
   On chain release today is a plain SPL transfer signed by the platform treasury key.
3. **The ledger is single entry, not double entry.** `credit_tx` (per user) and `house_ledger` (platform bank, may go negative) hold signed integer rows with a
   UNIQUE `idem_key` and a CHECK balance >= 0. Per match conservation (sum of user + house rows = 0) is tested. `users.credits` is a mutable cache beside it.
4. **Balances are per owner (user), not per agent.** Deposit wallets are per agent, but credits, bonus tracking, payout address and withdrawals are per user.
5. **There is no platform commission.** The pot is paid out in full by `computePayouts` (winner takes all for 2 to 4 players, 50/30/20 for FFA 5+, Core Run
   winner takes all). Entry fee is one global constant `ENTRY_FEE_AC = 50`, not per game. This contradicts the 30% default in the master prompt (see doc 02, D1).
6. **Money units are integers** (whole IDLE in the ledger, bigint raw strings on chain). No floating point in balances.

## Component table

| Component | Exists? | Working? | Reusable? | Changes required | Class |
|---|---|---|---|---|---|
| Agent authentication | Yes: `auth.ts` (sessions, `requireAuth`, `requireRole`), agent API keys in `v1.ts` | Yes (`agents.test.ts`, `play.test.ts`) | Yes | Finer admin RBAC than `role = admin` | Extend |
| Agent wallets | Yes: `wallet/wallets.ts` `ensureWallet`, `wallet/keys.ts` HD derivation from `WALLET_MASTER_SEED`, table `wallets` | Sim only (31 tests in `wallet.test.ts`); devnet path `wallet/solana.ts` never run on a live RPC | Yes | Document custody model (platform custodial, keys derived, never stored) | Reuse, document |
| Coinflow checkout | **No** | n/a | n/a | Whole capability missing | Requires external approval/configuration |
| Deposit confirmation | Yes: `wallet/deposits.ts` (`processDepositSignature`, `advanceDeposit`, `scanWallets`, `resumeOpenDeposits`), table `chain_deposits`, replay guard `uq_chain_deposits_addr_leg` | Sim only | Yes | States differ from the prompt (detected, verified, sweeping, swept, credited, rejected, failed). Missing REVERSED, REVIEW_REQUIRED. No provider event table | Extend |
| Treasury | Partial: `wallet/transfers.ts` `platformPosition` (treasury minus player credits, owed withdrawals, in flight transfers, reserve = surplus), `getTreasuryKeypair` | Sim only | Yes | Liabilities lump all credits together (no deposited vs earned vs promo split, no pool escrow line) | Extend |
| Virtual IDLE ledger | Partial: `credits.ts` `applyCredit`, `credit_tx`, `house_ledger`, `computePayouts`, settlement | Yes (`economy.test.ts`, `payouts.test.ts`, `concurrency.test.ts`) | Idempotency pattern yes | Not double entry; no journal id; no locked, pending or pending withdrawal buckets; per user only | Refactor safely (additive journal) |
| Game entry deduction | Yes: escrow in `insertMatch` (`entry:<matchId>:<agentId>`), `requireEntryBalance`; tournaments in `tournaments.ts` | Yes | Yes | Fee is global, not per game or pool. No pool snapshot row. House covers bots and unclaimed agents | Extend |
| Solana memo | **No** | n/a | n/a | Outbox, builder, submitter, reconciler | Implement missing |
| Revenue collection | Partial: `createRevenueTransfer`, `executeTransfer`, `autoRevenueSweep`, table `platform_transfers` (sign, commit, broadcast, reconcile, unique signature) | Sim only | Yes | Moves only surplus; no commission accrual, no per pool reference | Extend |
| Reward allocation | Yes: `computePayouts` (pure) + settlement in `credits.ts` | Yes | Yes | Rules are code constants, not per pool config; no commission step | Extend |
| Withdrawal verification | Yes, off chain: `wallet/withdrawals.ts` `requestWithdrawal` (min 1000, per request and daily caps, deposit required, bonus wagering lock, payout address cooldown), `settleWithdrawals`, `reconcileProcessing`, table `withdrawals` | Sim only | Yes | Smaller status set. No on chain program or signed attestation | Extend + implement missing |
| Admin commission settings | **No** commission. Policy store exists: `wallet/policy.ts` over `settings`; admin routes `walletAdminRouter`; admin tab "Treasury" | Yes | Yes | Add commission, per game fee, pool config, config history | Extend |
| Signup bonus | Yes: `grantSignup` 5000, `agentBonus` 200, `daily` 100; `BONUS_KINDS` in `withdrawals.ts` | Yes | Yes | Bonus mixed into one balance; locked amount derived (bonuses minus wagered). Per user | Refactor safely |
| Audit log | Partial: `audit_log`, `audit()` in `db.ts` | Yes | Yes | Not tamper evident | Extend |
| Reconciliation | Partial: `wallet_issues`, `checkPlatformBalances`, `reconcileTransfers`, `reconcileProcessing`, per match conservation | Sim only | Yes | No unified runs, no holds that block settlement | Extend |
| Smart contract | **No** | n/a | n/a | Whole component | Implement missing |
| Tests for new areas | Commission, memo, program, load: none | n/a | n/a | All of 17.x not already covered | Implement missing |

## Key files and tables

- Ledger: `apps/server/src/credits.ts`; tables `credit_tx`, `house_ledger`, `users.credits`; migrations in `apps/server/src/db.ts` (`schema_migrations`).
- Wallet: `apps/server/src/wallet/*.ts`.
- Tables: `wallets`, `chain_deposits`, `payout_addresses`, `withdrawals`, `platform_transfers`, `wallet_issues`, `price_samples`, `sim_*`, `settings`, `audit_log`.
- Modes: `WALLET_MODE = off | sim | devnet | mainnet`; sim refused in production; default off in production.
- Routes: `/api/wallet*` (player), admin wallet routes, agent API `GET /api/v1/wallet`, `POST /api/v1/wallet/deposit/verify`.
- Script: `scripts/wallet-devnet-setup.mjs`. `docs/CONTRACTS.md` still says "no payments" (stale).

## Environment protection in force

No deployment, key, treasury address, live DB or migration was touched. All financial work will use `WALLET_MODE=sim` or devnet on a throwaway SQLite file.
