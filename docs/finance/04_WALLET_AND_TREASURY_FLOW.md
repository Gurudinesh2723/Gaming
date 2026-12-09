# 04 Wallet and Treasury Flow (as built)

Status: built on branch `games-wave-2`, exercised on the **simulated chain** and the **mock provider** only. Nothing has run on devnet or mainnet with this integration. Controls, custody and the ER diagram are in docs 03, 10 and 11.

## Two ledgers, one rule

- **Virtual IDLE** (the game ledger): `users.credits`, `credit_tx`, `house_ledger`, mirrored by the double entry journal (doc 05). Every match entry, prize, refund, bonus and commission lives here and nowhere else.
- **On chain IDLE** (Solana): only deposits, withdrawals and treasury to admin revenue transfers move real tokens. A match never waits for the chain.
- **Memos** are a third thing: public proof records on Solana (doc 06). They move no funds and never gate a balance or a match.

## Topology

```
agent wallet (one per claimed agent)  --sweep-->  TREASURY  --revenue transfer-->  ADMIN wallet (public address only)
                                                     |
                                                     +-- pays withdrawals, pays gas, signs memos
```

Wallet config is `WALLET_MODE` = `off | sim | devnet | mainnet` (`wallet/config.ts`). `off` is the production default.

## Flows

### Registration and wallet
1. Register: `grantSignup` credits 5000 IDLE once (idempotent key `signup:<userId>`). First agent adds a 200 IDLE bonus once.
2. Each claimed agent gets a permanent deposit wallet. It is derived from the master seed, only the public address is stored. The wallet worker (`backfillWallets`) provisions missing ones, `GET /api/wallet` provisions on demand, and the memo hook provisions on first use.

### Deposit (chain)
Player sends IDLE, USDC, USDT or SOL to an agent wallet, then `POST /api/wallet/deposit/verify` (or the scanner finds it). State machine `detected, verified, sweeping, swept, credited` in `wallet/deposits.ts`; the credit uses key `deposit:<id>`, so any number of verifies credit once. Conversion uses the quote at the time, floored.

### Deposit (card provider)
`POST /api/finance/checkout {provider, amountCents}` (logged in, wallet enabled) records a quote and returns a provider checkout URL. IDLE amount = floor(cents / 100 / IDLE price), whole IDLE. The provider calls `POST /api/webhooks/payments/:provider`. The route is mounted **before** the JSON parser and passes the raw bytes to `handleWebhook`, which verifies the signature, then credits only on a verified `SETTLED` that matches the quote (doc 06). Replays return `duplicate`. Providers: `mock` (sim and dev only, disabled in production or with `PAYMENT_MOCK=0`) and `coinflow` (skeleton, answers 503 `NOT_CONFIGURED`).

### Match entry, settlement, memos
`insertMatch` snapshots the pool (fee, commission bps, payout rule), then `escrowMatch` debits each owner (402 rolls everything back). In the same transaction `queueEntryMemo` inserts one memo row per owned agent. `settleMatch` pays prizes, posts commission to the house ledger and `commission_allocations`, closes the pool, and queues `winner_payout` memos and one `platform_fee` memo. Hooks are in `finance/memoHooks.ts`: they skip when the wallet is off, swallow their own errors, and are idempotent per (kind, source, agent). Refunds queue nothing.

### Withdrawal
`POST /api/wallet/withdraw` validates policy (minimum, caps, deposit required), applies the hard promo floor (`balanceBuckets.withdrawable`, enforced even when the admin policy switches are off), then in one transaction inserts the withdrawal and **debits the balance** (the reserve). Admin settles (or auto policy pays small ones). Settlement is refused with 423 while the finance reconciliation hold is set. Statuses: `pending, processing, completed, failed, manual_review, reconciliation_required, rejected` (state diagram in doc 03). A failed, cancelled or rejected withdrawal refunds once with key `refund:withdraw:<id>`; `processing` and `reconciliation_required` are never refunded by code. `pendingWithdrawal` in the buckets is the reserved amount in every open status.

Two payment paths: the plain treasury transfer (default) and, behind `WITHDRAWAL_PROGRAM_ENABLED=1`, the attestation plus withdrawal program path (doc 09). Both use the same sign, commit, broadcast, reconcile rule. The program path checks the chain for the request's nonce before signing anything new.

### Revenue
Commission accrues in the house ledger. It becomes revenue only through the surplus rule (treasury minus player balances, withdrawals and transfers in flight, and the reserve), moved by `settleRevenue` to the admin wallet in whole allocations. A failed reconciliation sets a hold that blocks this (never player balances or matches).

## Workers (started in `createApp.startBackground`, all respect `WALLET_MODE=off`)

| Worker | File | Cadence |
|---|---|---|
| Wallet worker (wallets, deposits, withdrawals, transfers, platform balance checks) | `wallet/service.ts` `WalletWorker` | `scanIntervalMs` |
| Memo worker (`runMemoCycle`) | `finance/memo/outbox.ts` via `FinanceWorker` | `MEMO_WORKER_MS`, default 15 s |
| Reconciliation (`runReconciliation` plus `reconcileMemos`) | `finance/service.ts` `FinanceWorker.reconcileTick` | `FINANCE_RECONCILE_MS`, default 10 min |

Provider deposits need no worker: they are webhook driven.

## HTTP surface

Player (login required): `GET /api/finance/me` (balance buckets `available`, `promoLocked`, `pendingWithdrawal`, `withdrawable`, `inPools`, `total`; `proofs` with signature and explorer URL; `history` rows labelled `ledger: virtual | on_chain` and `source`), `GET /api/finance/providers`, `POST /api/finance/checkout`, plus the existing `/api/wallet/*`.
Public to providers: `POST /api/webhooks/payments/:provider` (raw body).
Admin (`/api/admin/finance`, finance roles): `/treasury`, `/pools`, `/allocations`, `/commissions/pending`, `/withdrawals/queue` (open statuses including `manual_review` and `reconciliation_required`), `/memos`, `POST /memos/reconcile`, `/summary`, `/reconciliation`, config and revenue routes (doc 07). The admin wallet console `/api/admin/wallet/*` keeps withdrawal settle, decline, transfers, and now `POST /withdrawals/:id/review`, `/approve`, `/reject` and `/resolve` (doc 10).

Explorer links exist for devnet and mainnet only. On the simulated chain `explorerUrl` is null.

## Pre flight balance check
`requireEntryBalance(db, userId, count, game)` uses `entryFeeFor(db, game)`, which is the same `currentTerms` the pool snapshot reads. The matchmaker, challenges and autoplay pass the game. Tournaments and the agent list `autoplayPaused` flag still use the global fee.

## Not verified
Devnet or mainnet runs, real Coinflow, memo parsing from RPC, the production deploy of the new workers.
