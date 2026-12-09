# 13 Deployment and Rollback

Status 2026-11-19. The finance work is uncommitted on `games-wave-2`. Production runs from `main` (GitHub) on the owner's own server. The rules from the owner: test before push, no real money activation by default.

## 1. What a deploy changes in the database
All migrations are additive and run on boot (`db.ts` `additive`, `walletSchema`, `financeSchema`):

* New tables: `ledger_journals`, `ledger_entries`, `financial_configurations`, `financial_configuration_history`, `game_pool_financials`, `commission_allocations`, `revenue_settlements`, `reconciliation_runs`, `finance_roles`, `onchain_memo_events`, `payment_provider_events`, `provider_deposits`, `sim_withdrawal_nonces`.
* `backfillJournal` mirrors every existing `credit_tx` and `house_ledger` row once, idempotently.
* **`withdrawals` table rebuild** (`migrateWithdrawalsTable`): needed because SQLite cannot widen a CHECK. It runs once, inside one transaction, only when the table lacks the new statuses. Every row is copied unchanged (id, status, amounts, signature, attempts, note, timestamps) and new columns take defaults (`method` `transfer`). A failure rolls back and leaves the old table. The unique signature index and the other indexes are recreated. Covered by a test that rebuilds a table with rows in every old status.
* Behaviour changes on deploy: **30% default commission applies to new pools** (matches created before the deploy settle with no commission), reconciliation can set a hold that now also blocks withdrawal payouts, promo IDLE can never be withdrawn even if policy switches are off.

## 2. Pre deploy checklist
1. `npx tsc --noEmit -p apps/server` clean.
2. Full `npx vitest run` green (doc 12 has the last recorded result).
3. Back up the production database file (disk snapshot) **before** the first boot of the new build, because the withdrawals rebuild and the journal backfill write to it.
4. Confirm `WALLET_MODE` for the target. For production without a configured chain it must stay `off`.
5. Confirm `WITHDRAWAL_PROGRAM_ENABLED` is unset or `0`.
6. Confirm the owner has seen the default commission change (it alters every game's economics).
7. After boot: run `POST /api/admin/finance/reconciliation/run` and confirm `ok: true` before anything else. If it fails, the hold is set automatically; investigate, do not release.

## 3. Rollout order
1. Deploy with `WALLET_MODE=off` (or the existing mode). Ledger, commission and reconciliation are live; no chain code runs.
2. Watch one reconciliation cycle (`FINANCE_RECONCILE_MS`, default 10 minutes) and the commission summary.
3. Only then, separately and deliberately, devnet: set the devnet variables, fund the treasury with test tokens, run `scripts` in `programs/withdrawal` per `DEVNET.md`, enable the program flag on devnet only.
   Automated alternative with throwaway keys only: run the workflow `finance-chain-tests` manually with `devnet_e2e` ticked. It builds the program with a throwaway id, deploys it with a throwaway deployer, creates a test mint and runs deposit, game, memos, revenue, withdrawal and replay checks (`apps/server/scripts/devnet-e2e.ts`). The public devnet RPC airdrop is closed, so watch the job log for the printed throwaway bank address and send it about 5 devnet SOL from https://faucet.solana.com within `fund_wait_minutes` (or add a devnet only secret `DEVNET_FUNDING_KEYPAIR`). The report with signatures and explorer links is uploaded as the artifact `devnet-e2e-report`. Never put an owner or mainnet key in any secret for this job.
4. Mainnet is not part of this work and is blocked by doc 11 section 5.

## 4. Rollback

| Situation | Action |
|---|---|
| Bad deploy, no money moved | Redeploy the previous build. The new tables are unused by the old code and harmless. The rebuilt `withdrawals` table carries extra columns the old code ignores; its CHECK is wider, so old code still works. **Do not** restore an older database file unless you accept losing every ledger row since the backup |
| Commission change unwanted | Admin sets `commission_bps` to 0 (global, or per game), reason recorded. New pools then take no commission. Pools already settled keep their snapshot |
| Reconciliation hold set unexpectedly | Leave it. Read `GET /reconciliation`, fix the cause, run again, release with a reason |
| Program path misbehaving | Pause the program (admin multisig), set `WITHDRAWAL_PROGRAM_ENABLED=0`, redeploy or restart. Requests in `processing` continue to be reconciled. A request whose attestation is still valid stays on the program path until it expires |
| Withdrawal stuck `reconciliation_required` | Verify the signature or nonce on an explorer, resolve `paid` (with the signature) or `not_paid` with a note |
| Wrong status after a crash mid migration | The migration is one transaction; on restart it either already happened or runs again |
| Full revert to the pre finance database | Restore the backup taken in step 3. All finance rows and any ledger activity after the backup are lost; players keep only their earlier balances. Last resort, owner decision |

Rolling back **code** is always safe because nothing in the old code depends on the new tables. Rolling back **data** is destructive.

## 5. Environment variables introduced
`WITHDRAWAL_PROGRAM_ENABLED`, `WITHDRAWAL_PROGRAM_ID`, `WITHDRAWAL_CONFIG_ADMIN`, `WITHDRAWAL_VAULT_TOKEN_ACCOUNT`, `WITHDRAWAL_AUTHORITY_SEED` (secret), `WITHDRAWAL_ATTESTATION_TTL_SECS`, `WITHDRAWAL_MAX_PER_TX_AC`, plus earlier ones: `FINANCE_RECONCILE_MS`, `MEMO_WORKER_MS`, `ONCHAIN_PROOF_BATCH_SIZE`, `PAYMENT_MOCK`, `COINFLOW_*`. None has a value in the repository.

## 6. Not tested here
A live deploy, restoring a snapshot, a migration from a real production sized database, devnet or mainnet.
