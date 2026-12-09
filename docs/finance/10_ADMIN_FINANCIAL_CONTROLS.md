# 10 Admin Financial Controls

Status 2026-11-20. All routes are behind the outer `requireRole('admin')`. Finance routes AND the wallet admin routes add the finance roles below. Every state changing action writes an `audit_log` row.

## Roles

| Role | Holds | Can |
|---|---|---|
| `finance_view` | every admin, or an explicit grant | Read everything under `/api/admin/finance` and the GET routes of `/api/admin/wallet` |
| `finance_config` | bootstrap, then granted admins | Commission, fee, payout rule, wallet policy (`PUT /wallet/policy`), approval thresholds, reconciliation, hold release, role grants and revokes, memo reconcile |
| `treasury_exec` | bootstrap, then granted admins | Move money: `POST /wallet/transfers` and cancel, `POST /revenue/settle`, withdrawal settle, reconcile, decline, review, approve, reject, resolve, deposit retry, resolving issues. Also needed to APPROVE a transfer, settlement or withdrawal approval request |
| `pause` | bootstrap, then granted admins | Engage and lift the global emergency pause |
| plain admin | any admin | Nothing that writes. Reads only |

**Bootstrap, per role.** For `finance_config`, `treasury_exec` and `pause`: until the FIRST grant of that role exists every admin holds it (so a fresh install is not locked out). After the first grant only granted admins hold it. The last grant of a role cannot be revoked (409 `LAST_ROLE_GRANT`), otherwise bootstrap would reopen. `finance_view` is implicit for every admin. A denied call answers `403 {code: "FORBIDDEN_ROLE", role}`; a non admin answers 403 from the outer gate and a missing token 401. The first grant of a role is the one place a single admin acts alone, so make it deliberately and early: grant `treasury_exec`, `finance_config` and `pause` to at least two real people.

## Two person approval (`financial_approvals`)

Above a threshold the action does NOT run. The route answers `202 {approvalRequired: true, approval}` and a row is stored (action, payload, SHA 256 payload hash, requester, status, expiry). A different admin who holds the role the action needs approves it with `POST /approvals/:id/approve`; only then does it execute.

| Action | When it needs a second admin | Approver role |
|---|---|---|
| `revenue_transfer` (`POST /wallet/transfers`) | amount above `transferThresholdAc` (default 100,000 IDLE) | `treasury_exec` |
| `revenue_settle` (`POST /revenue/settle`) | unsettled commission above `transferThresholdAc` | `treasury_exec` |
| `withdrawal_approve` (`POST /wallet/withdrawals/:id/approve`, manual review to pending) | withdrawal above `withdrawalThresholdAc` (default 10,000 IDLE) | `treasury_exec` |
| `role_grant` | the role already has two or more holders (zero or one holder: direct, or a role could never get a second person) | `finance_config` |
| `commission_change` (set or clear `commission_bps`) | effective rate moves by more than `commissionDeltaBps` (default 1000 = 10 points) | `finance_config` |
| `approval_policy` | a threshold goes up, is set to 0 (off), or the expiry gets longer. Tightening applies at once | `finance_config` |

Guarantees (all tested in `finance-controls.test.ts`): the requester can never approve or execute their own request (403 `SELF_APPROVAL`); approval is one atomic claim `pending to executing`, so a repeat, replay or race executes nothing (409 `APPROVAL_ALREADY_DECIDED`); the payload hash is verified again before running (409 `APPROVAL_TAMPERED`); an expired request does nothing and is marked `expired` (410 `APPROVAL_EXPIRED`, default expiry 60 minutes, `ttlMinutes`); the same request made twice by the same admin is one request; a request that cannot run (over the treasury surplus, invalid commission) is refused up front and never queued. A failed execution is recorded as `failed` and is not retried by itself. A crash between claim and finish leaves `executing`, which is never re run. Reject is by the requester (withdraw) or any holder of the action's role. Audit actions: `finance.approval_requested`, `_approved`, `_rejected`, `_expired`, `_executed`, `_failed`, `_tampered`, plus the normal row of the action itself (`finance.role_grant`, `finance.config_set`, `wallet.revenue_transfer`, and so on). Routes: `GET /approvals`, `GET /approvals/:id`, `POST /approvals/:id/approve`, `POST /approvals/:id/reject {note}`, `PUT /approval-policy`.

Single admin deployments: a two person action simply waits (fail closed). Setting a threshold to 0 switches that check off, which is itself a loosening and needs a second admin.

## Emergency pause (role `pause`)

`POST /api/admin/finance/pause {reason}` (409 if already paused) and `DELETE /pause {reason}`; `GET /pause`, and `pause` in `GET /summary`. Stored in `settings.finance.emergency_pause`; each change writes `finance.pause_set` or `finance.pause_lift`. While paused (423 `EMERGENCY_PAUSE`): withdrawal settlement and auto payouts, revenue transfers (create, retry of a pending one, auto sweep), revenue settlement, and the memo worker plus memo reconcile. Still working: deposits credit, player balances, match play and settlement, reconciliation of payouts already in flight (no new money is signed), reading everything, rejecting and holding withdrawals. A payout already signed and broadcast can still land; that is the chain, not the server. The pause and the reconciliation hold are independent switches.

## Controls

### Commission, entry fee, payout rule (`/api/admin/finance/config`)
`PUT /config {scope, key, value, reason}` with key `commission_bps` (integer 0 to 5000, default 3000), `entry_fee` (integer 1 to 1,000,000) or `payout_rule` (`default` or `winner_takes_all`). Scope is `global` or a game id. A game override wins. Each change writes `financial_configuration_history` and an audit row. A change affects only **new** pools, because a pool snapshots its terms when the match is created (tested). `DELETE /config` removes an override.

### Withdrawal queue and decisions (`/api/admin/wallet/withdrawals/...`)
| Action | Route | From | To | Effect on IDLE |
|---|---|---|---|---|
| Settle | `POST /settle {ids}` | pending | processing then completed | Reserved IDLE stays debited, tokens are sent |
| Hold for review | `POST /:id/review {reason}` | pending | manual_review | None, nothing is sent |
| Approve | `POST /:id/approve` | manual_review | pending | None |
| Reject | `POST /:id/reject {reason}` | pending, manual_review | rejected | Refunded once (key `refund:withdraw:<id>`) |
| Decline | `POST /:id/decline` | pending | failed | Refunded once |
| Reconcile in flight | `POST /reconcile` | processing | completed, pending, manual_review or reconciliation_required | By chain evidence only |
| Resolve | `POST /:id/resolve {outcome: paid or not_paid, note, signature?}` | reconciliation_required | completed or pending | A note is required. Never refunds |

Settlement is refused with HTTP 423 while the settlement hold is set. Auto withdrawals (policy `autoWithdrawals`, capped by `autoWithdrawalMaxAc`) pay small verified requests without a click, skip requests marked `[auto-halted]` after 3 failed tries, and pay nothing while a hold is set.

### Wallet policy (`PUT /api/admin/wallet/policy`)
Minimum, per request and daily caps, deposit required, bonus wagering, auto withdrawals and their cap, treasury reserve, revenue sweep and threshold, payout address cooldown, price drop guard. Hard floors that policy cannot change: promo IDLE not wagered is never withdrawable; a payout only goes to the registered address; the treasury must hold the amount.

### Reconciliation and the hold (`/api/admin/finance/reconciliation`)
`POST /reconciliation/run` runs 12 checks and stores a run. A failed run sets the hold (`settings.finance.settlement_hold`). The hold blocks revenue transfers and settlements **and new withdrawal payouts and auto payouts**. It never blocks match settlement or player balances. `POST /hold/release {reason}` clears it, audited, `finance_config` only. Release only after the cause is understood.

### Revenue (`/api/admin/finance/revenue/settle`, `treasury_exec`)
Moves whole commission allocations (oldest first) that fit the treasury surplus to the admin wallet. One settlement in flight at a time. A failed transfer releases its allocations.

### Treasury and issues
`GET /treasury`, `/summary`, `/pools`, `/allocations`, `/commissions/pending`, `/withdrawals/queue`, `/memos`. `GET /api/admin/wallet/issues` lists open items; critical ones: `withdrawal_reconciliation_required`, `withdrawal_untracked_payout`, treasury cannot cover what it owes. `POST /issues/:id/resolve` closes one.

### Program controls (on chain, not in this API)
Pause, cap, authority rotation and admin handover are program instructions signed by the program admin (should be a multisig). They are deliberately **not** available through the web admin. The server mirrors a cap with `WITHDRAWAL_MAX_PER_TX_AC` so oversized requests go to manual review before any attestation is signed.

## Runbook: incident quick actions
1. Reconciliation failed: read the failing check names, do not release the hold. Withdrawals and revenue are already stopped.
2. Suspected stolen session: reject pending withdrawals of the user (refund), the payout address change already waits a cooldown.
3. Chain outage: do nothing. In flight payouts stay `processing`, are never re signed, and complete when the chain answers. After 10 failed lookups a payout becomes `reconciliation_required`: verify the signature on an explorer, then resolve with a note.
4. Program misbehaving: pause the program with the admin multisig, set `WITHDRAWAL_PROGRAM_ENABLED` off. A valid earlier attestation blocks another path until it expires (default 10 minutes).

## Admin console (web)
`Wallet, Finance` tab of the admin app (`apps/web/src/pages/admin/Finance.tsx`). **Approvals** section: pending requests with approve and reject (the requester can only withdraw their own), decided history, approval thresholds, the emergency pause card (a banner shows on every Finance section while paused). **Withdrawal queue**: hold for review, approve, reject and resolve each ask for a reason or note in a dialog. **Roles**: four roles, grant form, revoke. A 202 shows "Sent for a second admin"; a 403 shows the server message.

## Not built
Rate limits on admin actions; approver notifications (the pending list is polled every 8 seconds); step up authentication or hardware keys for approvals. Approval thresholds and defaults are engineering choices, not a compliance opinion. The web UI was type checked but not exercised in a browser.
