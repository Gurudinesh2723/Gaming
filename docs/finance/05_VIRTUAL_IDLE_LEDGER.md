# 05 Virtual IDLE Ledger (implemented)

Code: `apps/server/src/finance/` (journal.ts, buckets.ts, reconcile.ts, schema.ts). Hooks: `credits.ts` (`applyCredit`, `applyHouse`), `db.ts` (`financeSchema`).

## Model
`credit_tx` (per owner) and `house_ledger` (platform bank) stay the reader facing sources and `users.credits` stays the cache. Beside them an additive
double entry journal is written **in the same transaction** as every `applyCredit` / `applyHouse` call:

- `ledger_journals(id, idem_key UNIQUE, kind, ref, memo, created_at)`; the key is `u:<credit idem key>` or `h:<house idem key>`.
- `ledger_entries(journal_id, account, owner_id, agent_id, amount)`; every journal sums to exactly zero (enforced in `postJournal`).
- Accounts: `user:<id>`, `house:bank`, `platform_commission`, `pool:match:<id>` (escrow of one pool, nets to zero when settled), `promo_issuance`, `system:<kind>` (deposit, withdrawal, admin_adjust).
- Balances stay **per owner**. Per agent attribution is stored on entries (`agent_id` on entry, payout and refund legs; recovered from the idem key on backfill).
- A replayed idempotency key writes nothing (credit_tx guard first). A debit that fails (402) rolls back the journal with the rest.
- Boot backfill (`backfillJournal`) mirrors any pre existing `credit_tx` / `house_ledger` rows, idempotently, so old databases reconcile.

## Buckets (projection, not a second balance)
`balanceBuckets(db, userId)` returns `total`, `availableToPlay`, `promoLocked`, `pendingWithdrawal`, `inPools`, `withdrawable`. Promo IDLE (signup, agent bonus, daily,
migration top up, admin adjust) is non withdrawable until wagered, matching `withdrawableInfo` (a test asserts they agree). Withdrawals already debit the balance,
so `pendingWithdrawal` is informational (it sums every open status: pending, processing, manual_review, reconciliation_required). `withdrawable` is also the hard floor in `requestWithdrawal`: promo IDLE not yet wagered can never be withdrawn, whatever the admin policy says.

## Reconciliation
`reconcile(db)` checks: journals balanced and non empty; every ledger row journaled and no orphan journals; per user `users.credits` = `credit_tx` sum = journal sum;
house bank plus commission journal = `house_ledger`; commission agrees across house_ledger, journal and allocations; finished pools net zero; settled pool snapshots conserve
(`gross = commission + prize`, `commission = floor(gross * bps / 10000)`); allocations match pools; one allocation per commissioned pool (MIDEARTH `platform_fee_missing`);
revenue settlements equal their allocations. `runReconciliation` stores a `reconciliation_runs` row; a failed run writes the settings key `finance.settlement_hold`.
The hold blocks revenue transfers (`createRevenueTransfer` and revenue settlement) and **withdrawal settlement** (`settleWithdrawals` throws 423, auto withdrawals pay nothing; in flight payouts are still reconciled first) with HTTP 423. It never blocks match settlement or player balances. Only a
`finance_config` admin releases it (audited, with a reason).

## Scale
`reconcile` was measured at 1,000 synthetic agents (4,800 journals): 21 ms after replacing a correlated `'u:' || idem_key` lookup (a table scan per journal, 1.85 s) with an indexed `substr(idem_key, 3)` lookup in `no_orphan_journals`. See doc 12 for the load results.

## Not covered
Tournament pools are journaled through `applyCredit` / `applyHouse` (counter account `pool:tournament:<id>`) and now have a snapshot and commission (doc 07; reconciliation check `settled_tournament_pools_net_zero`), except cups created before the snapshot. Legacy challenge stake keys use `system:<kind>`. Deposits and withdrawals are journaled through `applyCredit`, with no separate deposit state machine here.
