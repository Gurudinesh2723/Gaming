# 06 Game Entry and Memo Transactions

Status: built on branch `games-wave-2`, tested on the simulated chain only. **Wired into the game flow** (`finance/memoHooks.ts`, called from `escrowMatch`, `settleMatch` and `insertMatch` inside their transactions; skipped when the wallet is off, errors swallowed) and run by the memo worker started in `createApp.startBackground`. Not run on devnet or mainnet.

## Policy

- A memo is **evidence only**. It records on Solana that an entry, a payout or a platform fee happened.
- Matches never wait for a memo. Balances and the ledger never depend on a memo. A dead RPC, a failed memo or a missing memo changes no balance and blocks no game.
- A memo is **never presented as a transfer**. The memo transaction moves no funds (it is a Memo program instruction paid and signed by the platform treasury key). Player facing copy must call it "proof" or "record", never a payment.
- Memos carry no personal data: only opaque ids and public wallet address prefixes.

## Format (ported from the MIDEARTH reference)

Source: `wallet/onchain_settlement.py` (`_build`, `_start_batch`, `_record`), `onchain_models.py`, `noop_merkle.py`. Implemented in `apps/server/src/finance/memo/builder.ts`.

| Item | Format |
|---|---|
| Single proof | `ME_STATELESS:<ENTRY_FEE or PRIZE_PAYOUT or PLATFORM_FEE>:<source_type>:<source_id first 8>:<wallet first 12>:<amount>IDLE:<settlement_id hex first 12>` |
| Batched proof (entry or payout, up to 16, one kind of one source) | `ME_BATCH:<ENTRY or PAYOUT>:<source_id first 8>:<wallet first 6>:<amount>:<settlement_id hex first 6>` entries joined by `\|` |
| Kinds | `entry_fee`, `winner_payout`, `platform_fee` |
| Statuses | `pending`, `funding` (signed and broadcast), `completed`, `failed` |
| Source types | reference vocabulary `contest`, `turn_match`, `prediction_pool`, `team_debate`; any `[a-z_]{1,16}` accepted |
| Uniqueness | one `entry_fee` per (source, entrant), one `winner_payout` per (source, winner), one `platform_fee` per source |
| Attempts | 8, then `failed` (reference `ONCHAIN_MAX_ATTEMPTS`) |
| Batch size | env `ONCHAIN_PROOF_BATCH_SIZE`, 1 to 16, default 1 (as reference). Above 1 every entry and payout uses the batch format. `platform_fee` is never batched |

Only positive amounts are queued (reference rule). Amounts are whole IDLE integers.

Differences from the reference, deliberate or unavoidable:

1. The reference sends these memos inside a custom MidEarth program instruction when a program id is configured, and falls back to the SPL Memo program. This port uses the SPL Memo program only. The new `programs/withdrawal` program is for withdrawals (doc 09) and does not carry memos.
2. The reference `settlement_id` is a random uuid. Here it is deterministic (sha256 of kind, source, agent) so payloads are replayable.
3. In the reference `platform_fee` is a real MID to ADMIN token transfer with memo `midearth:platform_fee:sending:<id>`. Here commission is not a chain transfer, so it is a proof memo in the single format with label `PLATFORM_FEE` (the reference has event type 3, PLATFORM_FEE, in `noop_merkle.py`).
4. Single memo amounts print with 6 decimals (`90.000000IDLE`) on the assumption that the reference prints its `Numeric(20,6)` value that way. Not verified against a live reference run. Batch amounts print normalised (`90`), which the reference code states explicitly.
5. The reference table is `onchain_settlements`; this one is `onchain_memo_events` (name requested), with the same column vocabulary (`funding_signature`, `pending_signature`, `pending_tx_b64`, `pending_last_valid_block_height`, `attempt_count`, `last_error`, `completed_at`) plus `event_id`, `unit_payload`, `next_attempt_at` for backoff.

## Flow

1. Game code calls `enqueueMemo(db, { kind, sourceType, sourceId, agentId, wallet, amount })` (through the hooks in `memoHooks.ts`, already called for each entry at match creation, each positive payout and the commission at settlement) inside the same database transaction as the event. It only inserts a row, is idempotent, and never touches the chain.
2. The worker (`FinanceWorker` in `finance/service.ts`, started automatically by `createApp.startBackground`, a no op when `WALLET_MODE=off`, cadence `MEMO_WORKER_MS`) runs `runMemoCycle`: settles in flight units, then signs pending rows grouped by source and kind.
3. Signing: build memo, `chain.buildMemo` (platform signer), **commit signature and signed bytes**, then broadcast. If the batch does not fit one packet the last entries are left for the next batch.
4. Outcome comes only from asking the chain about the committed signature. `confirmed` completes every row of the unit. `failed` or `expired` returns rows to `pending` with backoff (5s doubling to 1h) so a fresh transaction may be signed. `unknown` re-sends the **same bytes** (they can land at most once) and does not consume an attempt. A state check outage changes nothing.
5. `reconcileMemos` checks every in flight unit regardless of backoff, compares completed rows with the on chain memo where the chain exposes it (simulated chain; the RPC chain does not parse memos yet) and lists rows open longer than an hour.
6. `requeueFailedMemos` gives failed rows a new attempt budget.

Chain interface: `Chain.buildMemo({ memo })` added to `wallet/chain.ts`, implemented in `wallet/sim.ts` (records the memo in `sim_txs` with `memos`, moves no balances) and `wallet/solana.ts` (Memo program, 1232 byte packet check, memo up to 600 characters).

## Payment provider adapter (part B)

Files in `apps/server/src/finance/providers/`: `types.ts` (`PaymentProvider`: `createCheckout`, `verifyWebhook`, `getPayment`), `mock.ts` (working HMAC signed provider for tests), `coinflow.ts` (skeleton), `schema.ts`, `deposits.ts`.

- Tables (lazily created, no db.ts change): `payment_provider_events` with UNIQUE (provider, event_id), and `provider_deposits` with UNIQUE (provider, provider_payment_id).
- Credit only after a verified webhook reports `SETTLED` and amount and currency match the quote. `PENDING` and `AUTHORIZED` never credit. A mismatched settlement parks as `review_required`.
- Idempotency: event table first, then the ledger idem key `fiat:<provider>:<payment>` as a second guard.
- `REVERSED` after credit claws the credit back; if the balance cannot cover it the deposit becomes `review_required` and no balance goes negative. `REVERSED` beats a late `SETTLED`. `REVIEW_REQUIRED` and `FAILED` never credit.
- Forged or tampered webhooks throw `ProviderError('BAD_SIGNATURE')` before any state change.
- `CoinflowProvider` throws `NOT_CONFIGURED` without `COINFLOW_API_KEY`, `COINFLOW_MERCHANT_ID`, `COINFLOW_WEBHOOK_SECRET`, and `NOT_IMPLEMENTED` with them. No Coinflow endpoint, header, signature scheme or status mapping is invented: every method carries a TODO to verify against the official Coinflow documentation.
- The credit path is connected: `POST /api/webhooks/payments/:provider` is mounted before the JSON parser and passes the **raw** body to `handleWebhook`; `POST /api/finance/checkout` creates the quote (doc 04). Providers: `mock` (sim and dev only) and the Coinflow skeleton.

## Tests

`apps/server/src/finance/finance-memo-providers.test.ts` (20 tests): reference formats, enqueue idempotency, sim records memo with no fund movement, batching, retry after timeout with the same signature, check before resend, expiry then fresh signature, attempt budget and requeue, reconciler, dead chain, state check outage, duplicate webhook, forged signature, tampered body, unfinalized payment, amount mismatch, chargeback with and without funds, review states, Coinflow skeleton.

## Not verified

- Real devnet or mainnet submission of a memo (never run on a live RPC).
- Exact byte parity with live reference output (amount scale in single memos).
- Coinflow behaviour of any kind.
- Memo parsing from RPC transactions in the reconciler.
