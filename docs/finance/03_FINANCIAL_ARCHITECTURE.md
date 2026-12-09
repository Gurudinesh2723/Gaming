# 03 Financial Architecture

Status 2026-11-19, branch `games-wave-2`, uncommitted. Everything below is built and tested on the **simulated chain** (`WALLET_MODE=sim`) and in memory databases. Nothing here has run against devnet or mainnet. No real money flow is active by default (see doc 11).

## 1. Principles

1. **Two ledgers, one rule.** Virtual IDLE (the game ledger, SQLite) is the only thing a match touches. On chain IDLE moves only for deposits, withdrawals and treasury to admin revenue transfers. A match never waits for a chain.
2. **Integers only.** Ledger amounts are whole IDLE integers. Raw token amounts on the chain side are decimal strings (bigint safe). Commission is `floor(pot * bps / 10000)`, the remainder stays with the players.
3. **Idempotency everywhere.** Every balance change has a UNIQUE `idem_key`. A replay writes nothing.
4. **Sign, commit, broadcast, reconcile.** An outgoing transaction is signed first, its signature and bytes are committed to the database, and only then broadcast. Outcomes come from asking the chain about the committed signature.
5. **Fail closed.** A hold, a missing configuration, an unreachable chain or a disagreement stops a payout. It never guesses.
6. **Evidence is not money.** Memos on Solana are public records. They never gate a balance or a match.

## 2. Custody model

| Wallet | Key held by this server | Role |
|---|---|---|
| Agent deposit wallets (one per claimed agent) | Derived on demand from `WALLET_MASTER_SEED` (HMAC, never stored). The database holds only the public address | Receive deposits, then swept to the treasury |
| **Treasury** | Yes, `TREASURY_WALLET_PRIVATE_KEY` from the environment, checked against `TREASURY_WALLET_ADDRESS` before every signature | Receives sweeps, pays gas, pays withdrawals (plain path), signs memos, sends revenue, is the relayer on the program path |
| **Admin (revenue) wallet** | **No.** Public address only (`ADMIN_WALLET_ADDRESS`) | Only ever receives revenue |
| Withdrawal vault (program path, optional) | **No key at all.** A token account owned by the program config PDA | Releases tokens only against a valid attestation |
| Attestation authority (program path, optional) | `WITHDRAWAL_AUTHORITY_SEED` from the environment (prefer a KMS signer) | Signs one 176 byte attestation per withdrawal. Cannot move funds alone |
| Program admin (pause, cap, rotate) | Not this server. Should be a multisig | Config changes on the program |

Custodial reality: the platform holds player funds in the treasury and the vault, and owes them to players through the ledger. This is custody. It carries the legal consequences listed in doc 11. The treasury plus vault must always cover what the ledger owes withdrawals in flight (`checkRevenueReserves`, a critical `wallet_issues` row when it does not).

Funds flow in one direction: `agent wallet -> treasury -> (withdrawal to player) | (revenue to admin wallet)`.

## 3. Components

| Layer | Files | Responsibility |
|---|---|---|
| Ledger | `credits.ts` (`applyCredit`, `applyHouse`, `escrowMatch`, `settleMatch`) | The single writer of balances, with `CHECK (credits >= 0)` |
| Journal | `finance/journal.ts`, `finance/schema.ts` | Additive double entry mirror, same transaction, zero sum per journal |
| Config and pools | `finance/config.ts`, `finance/pool.ts` | Commission, entry fee, payout rule with history. Snapshot per pool at creation |
| Revenue | `finance/revenue.ts` | Commission allocations, surplus rule, revenue settlements |
| Reconciliation | `finance/reconcile.ts` | 12 checks, runs table, settlement hold |
| Wallet | `wallet/*.ts` | Wallets, deposits, sweeps, withdrawals, transfers, chain boundary (`chain.ts`, `sim.ts`, `solana.ts`) |
| Withdrawal program | `programs/withdrawal/`, `finance/attestation.ts`, `finance/withdrawalProgram.ts` | Optional on chain gate, default off |
| Memos | `finance/memo/*`, `finance/memoHooks.ts` | Evidence outbox, retries, reconcile |
| Card provider | `finance/providers/*` | Webhook verified deposits (mock provider working, Coinflow skeleton) |
| API | `finance/routes.ts`, `wallet/service.ts` | Player and admin routes, finance roles |

## 4. Entity relationship diagram

```mermaid
erDiagram
  users ||--o{ credit_tx : "owns rows"
  users ||--o{ ledger_entries : "account user:id"
  users ||--o{ withdrawals : requests
  users ||--o{ chain_deposits : receives
  users ||--o{ payout_addresses : registers
  users ||--o{ finance_roles : "granted"
  agents ||--o| wallets : "one deposit wallet"
  wallets ||--o{ chain_deposits : "address"
  ledger_journals ||--|{ ledger_entries : "sums to zero"
  credit_tx ||--|| ledger_journals : "u:idem_key"
  house_ledger ||--|| ledger_journals : "h:idem_key"
  matches ||--|| game_pool_financials : "snapshot at creation"
  game_pool_financials ||--o| commission_allocations : "one per commissioned pool"
  revenue_settlements ||--o{ commission_allocations : "groups"
  revenue_settlements ||--o| platform_transfers : "pays"
  matches ||--o{ onchain_memo_events : "evidence"
  payment_provider_events ||--o| provider_deposits : "verified webhook"
  provider_deposits ||--|| credit_tx : "fiat:provider:payment"
  chain_deposits ||--|| credit_tx : "deposit:id"
  withdrawals ||--|| credit_tx : "withdraw:id and refund:withdraw:id"
  withdrawals ||--o| sim_withdrawal_nonces : "sim program nonce"
  reconciliation_runs }o--|| settings : "sets finance.settlement_hold"
  financial_configurations ||--o{ financial_configuration_history : "every change"
  users { int id PK
    int credits "cache, CHECK >= 0" }
  credit_tx { int id PK
    text idem_key UK
    int amount
    text kind
    text ref }
  ledger_journals { int id PK
    text idem_key UK
    text kind }
  ledger_entries { int id PK
    int journal_id FK
    text account
    int agent_id
    int amount }
  game_pool_financials { text pool_ref PK
    int entry_fee
    int commission_bps
    text payout_rule
    text status }
  commission_allocations { text pool_ref UK
    int amount
    int settlement_id FK }
  withdrawals { text id PK
    int amount_ac
    text status "pending processing completed failed manual_review reconciliation_required rejected"
    text method "transfer or program"
    text tx_signature UK
    int attestation_expiry }
  chain_deposits { text id PK
    text tx_signature
    text status }
```

## 5. Money in, money out

**Deposit** (chain): player sends IDLE, USDC, USDT or SOL to an agent wallet, then verifies. State machine `detected, verified, sweeping, swept, credited`. Unique per (transaction, address, asset). The credit uses key `deposit:<id>`.
**Deposit** (card): verified webhook, credit only on `SETTLED` matching the quote, chargebacks claw back or park for review. Provider code is a skeleton for Coinflow.
**Match**: `escrowMatch` debits each owner, `settleMatch` pays prizes from `pot - commission`, posts commission to the house ledger and one allocation per pool, closes the pool snapshot. A refund path (draw, abort, failed match) returns stakes in full with zero commission.
**Revenue**: commission becomes revenue only through the surplus rule (treasury minus player balances, withdrawals and transfers in flight, and the reserve), moved to the admin wallet in whole allocations.
**Withdrawal**: see section 6.

## 6. Withdrawal state machine

```mermaid
stateDiagram-v2
  [*] --> pending: request (IDLE debited = reserved)
  pending --> processing: sign and commit bytes
  pending --> manual_review: admin hold, or above program cap
  manual_review --> pending: admin approves
  manual_review --> rejected: admin rejects (refund once)
  pending --> rejected: admin rejects (refund once)
  pending --> failed: user cancels or admin declines (refund once)
  processing --> completed: chain confirms the committed signature
  processing --> pending: provably cannot land (expired or failed)
  processing --> manual_review: program path failed 3 times
  processing --> reconciliation_required: 10 failed lookups, or chain and row disagree
  pending --> reconciliation_required: nonce exists on chain without a recorded signature
  reconciliation_required --> completed: admin resolves "paid"
  reconciliation_required --> pending: admin resolves "not paid"
```

Rules that always hold: funds are debited at request time and stay reserved in every open status; refunds use the single key `refund:withdraw:<id>`, so no path can refund twice; `processing` and `reconciliation_required` are never refunded or re-signed by code, only an admin decision moves them; a settlement is refused while the finance reconciliation hold is set (in flight payouts are still reconciled first); promo IDLE that has not been wagered can never be withdrawn, a hard floor that holds even if the admin policy switches are off.

Two payment paths, chosen per settlement:

* **Transfer path (default).** Treasury signs an SPL transfer to the registered payout address.
* **Program path (flag `WITHDRAWAL_PROGRAM_ENABLED=1`, default off).** The server signs a 176 byte attestation (domain, program, config PDA, mint, recipient, amount, request id from the withdrawal uuid, expiry), prepares `[create ATA, Ed25519Program, withdraw]` with the treasury as relayer. The program creates a per request nonce account, so a second release of the same request is impossible on chain. Before signing anything new the server asks the chain whether that nonce exists; if it does the request becomes `reconciliation_required` and nothing is sent. If the chain cannot be asked, nothing is sent.

Misconfigured flag (any required value missing) falls back to the transfer path with a warning, never to a half configured program path. An earlier attestation that is still valid blocks switching paths until it expires.

## 7. Simulated program

`wallet/sim.ts` re implements the program's checks in the same order as `programs/withdrawal` `withdraw`: paused, zero amount, cap, `now <= expiry`, `expiry <= now + 3600`, authority signature (real ed25519 verification), exact message bytes, nonce replay, then balance. Controls for tests: `simProgram.paused`, `simProgram.maxPerTxRaw`, `simControl.landThenTimeout`, `simControl.stateCheckDown`, `simControl.dropBroadcasts`, `simControl.clockSkewSec`. The simulation is **not** the program: it proves the server's behaviour around the program, not the Rust (see doc 09 and 12 for what ran).

## 8. Known architectural gaps

* No separate deposit ledger state beyond `chain_deposits`; deposits and withdrawals are journaled through `applyCredit` with a counter account.
* Tournament prize pools have no commission or snapshot.
* Balances are per owner; per agent attribution lives on journal entries.
* The on chain vault is not funded or exercised by any server code path outside tests. The server sends the program path only when explicitly enabled.
* No two person approval workflow (gap analysis item 12.6). Roles are `finance_view` and `finance_config` only.
