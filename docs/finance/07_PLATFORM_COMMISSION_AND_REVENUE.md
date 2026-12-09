# 07 Platform Commission and Revenue (implemented)

Code: `finance/config.ts`, `pool.ts`, `revenue.ts`, `roles.ts`, `routes.ts`; hooks in `matches.ts` (`insertMatch`), `credits.ts` (`settleMatch`, `computePayouts` optional `pot`), `wallet/transfers.ts` (hold check), `app.ts` (mount).

## Configuration
`financial_configurations(scope, key, value, version)` with `financial_configuration_history` and an `audit_log` row for every change. Scope is `global` or a game id; a game
override wins. Keys: `commission_bps` (integer basis points, default **3000 = 30%**, admin ceiling 5000), `entry_fee` (per game, falls back to `ENTRY_FEE_AC` 50), `payout_rule`
(`default` or `winner_takes_all`; default comes from the game). No floating point anywhere: `commission = floor(pot * bps / 10000)`.
The per game fee applies to match escrow, to tournaments and to every pre flight balance check (`requireEntryBalance` reads the same `currentTerms`; the matchmaker, its re-check before a match, challenges, autoplay and tournament join all use the game). `autoplayPaused` on the agent list is not per game, so it pauses only when the owner cannot cover the cheapest game's fee. The DTO fields `entryFee` of the autoplay ticket use the game fee; the account wide `creditsDto.entryFee` and `canPlay` still show the global 50 (informational).

## Pool snapshot
`game_pool_financials` is written in `insertMatch` before escrow with fee, commission bps, payout rule and `rule_version` (latest history id). Settlement reads only this row, so a later
change never affects an accepted entry (tested). Matches created before this feature have no row and settle with **no commission** (grandfathered).

## Settlement
1. gross = sum of staked entries. If the rule yields a refund (draw, tie for first, abort, failed match): every stake returns in full, **commission 0**, pool marked `refunded`.
2. Otherwise commission = floor(gross * bps / 10000); the rest goes through the unchanged `computePayouts` (it gained an optional `pot`); tie and rounding remainders stay with the players (1st).
3. Commission is posted to the house ledger as `house_commission` (journal account `platform_commission`) with key `commission:<matchId>`, plus one `commission_allocations` row (UNIQUE `pool_ref`). Replays are no ops.
Example 1v1: pot 100, commission 30, winner receives 70 (net +20). At 25%: commission 25, winner 75. FFA of 6: pot 300, commission 90, prize 210 split 105 / 63 / 42.
When the opponent is a house bot, the house pays that stake and also receives the commission; this is a ledger movement inside the house, not real revenue.

Alignment with the MIDEARTH reference (read only): per pool cut percentage snapshotted at pool creation; draw or cancel refunds in full with zero cut; one platform fee per settlement source
(unique); amounts recomputed in reconciliation from the snapshot; treasury must cover queued withdrawals and transfers (critical issue) and liability above the treasury is a warning. Differences: the reference
mirrors every fee on chain one by one, ours accrues in the ledger and moves in batches; rounding remainders go to the winner here (the reference sends some remainders to the platform).

## Tournaments (same model, `tournaments.ts`)
- **Snapshot at creation**: `create()` writes the fee, commission bps, payout rule and rule version from `currentTerms` into `game_pool_financials` with `pool_ref = tournament:<id>` and `match_id = -<id>` (negative, never collides with a match). `tournaments.entry_fee` holds the snapshotted fee and `join` charges exactly that, whatever the config says later. The boot migration only resets the fee of open cups that have no snapshot.
- **Commission from the entry fee pool only**: at completion commission = floor(sum of paid entry fees * bps / 10000), posted as `house_commission` with key `commission:tour:<id>` (journal account `platform_commission`) plus one `commission_allocations` row (`pool_ref` `tournament:<id>`, UNIQUE), so revenue settlement and the `commission_agrees`, `allocations_match_pools`, `pool_snapshots_conserve` checks include it. The pool row closes as `settled` with gross, commission and `prize_pool = gross - commission` (fees part).
- **House subsidy is a separate, funded, untaxed source**: when the cup starts the house bank pays it into the pool (`tournament_subsidy`, key `tour:<id>:subsidy`, ledger ref `tournament:<id>`). Total prize pool = fees - commission + subsidy, stored in `tournaments.prize_pool`. A prize is never promised without funds.
- **Unclaimed shares**: house entrants never receive prizes; their share and rounding remainders return to the house bank (`tournament_unclaimed`, key `tour:<id>:unclaimed`), so the pool nets to zero.
- **Cancel** (sign up or live): every paid entry is refunded in full, no commission, no allocation; a live cup also returns the subsidy (`tournament_subsidy_return`); the pool closes `refunded`. A withdraw during sign up refunds that entry.
- **Idempotency**: entry keys carry the entry id and withdraw count, prizes use `tour:<id>:prize:<agent>`, and the subsidy, unclaimed and commission keys are unique per tournament, so a replayed settlement (also after a restart) posts nothing twice. Reconciliation adds `settled_tournament_pools_net_zero` (journal escrow `pool:tournament:<id>` is zero for every finished snapshotted cup).
- **Memos**: entry memos are queued when the cup starts (so a withdrawn entry never gets one), winner memos per prize and one platform fee memo, with source type `tournament` (`finance/memoHooks.ts`, evidence only).
- **Grandfathered**: cups created before the snapshot have no pool row and keep the old behaviour (no commission, subsidy not posted). Example, 4 entrants at 50: fees 200, commission 60, subsidy 100, prize pool 240; at 25% commission 50, prize pool 250.

## Revenue
Commission becomes revenue only through the existing treasury surplus rule (treasury minus player balances, withdrawals and transfers in flight, and the reserve). `settleRevenue` takes whole allocations
oldest first while their running total fits the surplus, creates a `revenue_settlements` row (states `pending`, `sending`, `completed`, `failed`, following the reference platform_fee machine), links the
allocations, then calls the existing `createRevenueTransfer`. A failed transfer releases its allocations (the retry). One settlement may be in flight at a time. `checkRevenueReserves` raises the
reference style reserve issues. The hold (see doc 05) blocks all of it, and since the doc 09 wiring it also blocks withdrawal payouts.

## Admin API (`/api/admin/finance`, behind `requireRole('admin')`)
`finance_view`: every admin. `finance_config`: any admin until the first grant exists, then only granted admins (grants only to admin accounts, audited).
GET `/summary`, `/treasury`, `/commissions/pending`, `/withdrawals/queue`, `/memos`, `/config`, `/config/history`, `/pools`, `/allocations`, `/users/:id/buckets`, `/reconciliation`, `/revenue/settlements`, `/roles`;
PUT/DELETE `/config`; POST `/memos/reconcile`, `/reconciliation/run`, `/hold/release`, `/revenue/settle`, `/roles`; DELETE `/roles`. Controls overview: doc 10.

## Existing test expectations changed (each due to the 30% commission)
`economy.test.ts` and `payouts.test.ts`: 1v1 winner nets +20 not +50 (prize 70); human pair total drops by 30; house bot matches add the commission to the bank; FFA6 pays 105 / 63 / 42;
2v2 winners +20 each; tournaments (`economy.test.ts` 5 entrant cup: pool 250 + 100 becomes 275 so places pay 137 / 82 / 27 + 27, `tournaments.test.ts` restart test: 2 entrants pay 85 + 51); the engine wide test and N 2..10 test compute expectations through the same rake. Refund paths are unchanged (no commission).
