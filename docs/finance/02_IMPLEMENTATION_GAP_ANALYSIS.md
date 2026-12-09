# 02 Implementation Gap Analysis

## Already built (reuse, do not rewrite)
Per agent HD deposit wallets, deposit scanning with a replay guard, price quoting with a drop guard, sweep to treasury, revenue transfer from treasury surplus,
withdrawals with limits, payout address cooldown, bonus wagering lock, durable sign, commit, broadcast, reconcile for every outgoing transfer, idempotent integer
ledger with CHECK >= 0, match escrow and settlement with a conservation test, admin Treasury tab, player wallet page.

## Missing
| Gap | Prompt part | Proposed integration |
|---|---|---|
| Fiat funding (Coinflow) | 5 | External: needs merchant credentials and a verified capability list. Add a `payment_provider_events` table and a provider adapter interface now; wire Coinflow when approved |
| Platform commission (default 30%), per pool snapshot | 7, 8 | `game_pool_financials` row written at match creation (fee, commission bps, payout rule version). Settlement pays pot minus commission and posts commission to a `platform_commission` house account. It becomes real revenue only through the existing treasury surplus rule |
| Per game entry fee | 12.2 | `financial_configurations` with history, read at pool creation and snapshotted |
| Double entry journal | 3 | Additive `ledger_journals` + `ledger_entries` written in the same transaction as `applyCredit` / `applyHouse`. `credit_tx` stays the reader facing source; a reconciliation check proves both agree. No second parallel balance |
| Balance buckets (locked, pending, promo, withdrawable, pending withdrawal) | 2.2D | Projections from journal accounts, replacing the derived `withdrawableInfo` formula |
| Memo outbox and submitter | 6 | `onchain_memo_events` outbox, platform signed Memo program tx, retry, reconcile. Policy: matches do not wait for memo confirmation (memo is evidence, never a balance input) |
| Solana program for withdrawal approval | 10.3, 11 | Anchor program verifying an ed25519 signed attestation from a configured authority, with request id nonce PDA, expiry, cap and pause. Devnet only |
| Admin RBAC and two person approval | 12.6 | Roles `finance_view`, `finance_config`, `treasury_exec`, `pause`; approval table |
| Deposit states REVERSED, REVIEW_REQUIRED | 5.2 | Extend the CHECK list through a safe table rebuild migration |
| Reconciliation runs and settlement holds | 16 | `reconciliation_runs`; a failed run sets a hold that blocks revenue transfers and withdrawal settlement |
| Load tests 100 / 1,000 / 10,000 | 17.7 | Synthetic, in process, no chain |

## Decisions needed from the owner before Phases 3 and 4
- **D1 Commission vs current rules.** Today 100% of the pot is paid out. A 30% rake changes every game's economics and conflicts with the recorded payout rules. Options: (a) 30% on all paid pools, (b) default 0% and admin enables per game, (c) rake only on entries funded by real deposits.
- **D2 Fiat scope.** Coinflow code is absent. Build only the adapter interface now, or will credentials and docs be provided?
- **D3 Per agent vs per owner balance.** Balance is per user today. Per agent isolation touches every match path. Recommended: keep per owner balances and add per agent attribution on journal entries.
- **D4 Bonus withdrawals.** Keep promo IDLE non withdrawable (prompt default and current behavior).
- **D5 Anchor program.** May Rust and Anchor be installed here? If not, the program is written but unverified and reported that way.

## Order of work (matches the prompt's phases)
1. Journal layer and reconciliation foundations (additive, behind existing tests).
2. Deposit state extension, bonus bucket projection.
3. Pool snapshots, per game fee, memo outbox.
4. Commission accrual and settlement, reward changes (needs D1).
5. Withdrawal attestation and program (needs D5).
6. Admin and player UI.
7. Tests, load, docs 03 to 14, honest final report.
