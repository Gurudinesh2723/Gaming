# 11 Security and Compliance

Status 2026-11-20. This is an engineering document, not legal advice. **Real money activation is not authorised by anything in this repository.**

## 1. No real money by default

| Switch | Default | Effect |
|---|---|---|
| `WALLET_MODE` | `sim` outside production, `off` in production | `off` disables every chain and wallet route. `sim` is refused in production |
| `devnet` / `mainnet` | Not selected unless configured | Real RPC only with a complete configuration (seed, treasury key and address, IDLE mint, RPC). An incomplete real config falls back to `off` |
| `WITHDRAWAL_PROGRAM_ENABLED` | off | The program path is never used unless this is `1` and the configuration is complete |
| `PAYMENT_MOCK` | mock provider disabled in production | No card provider is live; Coinflow answers `NOT_CONFIGURED` |
| Withdrawal policy | `autoWithdrawals` false, deposit required, bonus wagering required | A human settles |
| Hold | Reconciliation failure stops payouts | Fail closed |

Activating mainnet requires a deliberate set of environment values **and** the checklist in section 5 completed. Nothing in the code path asks the operator to skip it.

## 2. Threat model and controls

| Threat | Control | Evidence |
|---|---|---|
| Double credit of a deposit | UNIQUE (tx, address, asset), key `deposit:<id>` | `wallet.test.ts` |
| Double payout of a withdrawal | Sign then commit then broadcast; row claim `WHERE status = 'pending'`; same bytes on retry; chain nonce check before any program re sign; `reconciliation_required` instead of guessing | `wallet.test.ts`, `wallet-program.test.ts` |
| Double refund | One key `refund:withdraw:<id>` for every refusal path | `wallet-program.test.ts` |
| Forged attestation | Authority signature, exact message, program id, config PDA, mint, recipient, amount, request id, expiry all bound | sim tests, Rust native tests (doc 09) |
| Replay on chain | Per request nonce PDA | sim tests. **Not run on a validator** |
| Leaked authority key | Cannot move funds without the vault accepting; cap and pause on the program; TTL at most 1 hour; separate from admin | Design. Key custody is the open item |
| Compromised server | Treasury key is hot by design. Limit treasury float, reserve and daily caps | Policy only |
| Stolen player session | Payout address change waits a cooldown, only the registered address is paid, daily cap | `wallet.test.ts` |
| Bonus farming | Promo IDLE never withdrawable until wagered, hard floor independent of policy, deposit required by default | `wallet-program.test.ts`, `finance-ledger.test.ts` |
| Forged payment webhook | HMAC verification on the raw body before any state change | `finance-memo-providers.test.ts` |
| Chargeback after credit | Claw back or park for review, never a negative balance | same |
| Drift between ledgers | 12 reconciliation checks, hold on failure | `finance-ledger.test.ts`, `finance-load.test.ts` |
| Info leak | No key in the database or logs; the authority seed is never written (tested over `withdrawals`, `sim_txs`, `wallet_issues`, `audit_log`) | `wallet-program.test.ts` |
| Rogue or compromised admin account | Finance roles on every admin money route (`treasury_exec`, `finance_config`, `pause`, doc 10); two person approval for large transfers, large manual withdrawal approvals, role grants, big commission changes and loosened thresholds; requester can never approve; atomic once only execution; expiry; payload hash; every step audited | `finance-controls.test.ts` |
| Active incident | Global emergency pause stops payouts, revenue transfers and memo settlement in one switch, deposits still credit | `finance-controls.test.ts` |
| Misconfiguration | Flag without a complete configuration falls back to the transfer path and logs the problems only (no values) | `wallet-program.test.ts` |

## 3. Key management

* Never commit keys. `.keys/` is git ignored. No key material exists in the repository.
* Environment values that are secrets: `WALLET_MASTER_SEED`, `TREASURY_WALLET_PRIVATE_KEY`, `WITHDRAWAL_AUTHORITY_SEED`, `COINFLOW_API_KEY`, `COINFLOW_WEBHOOK_SECRET`. Store them in the host secret store, not in files in the image.
* Prefer a KMS or HSM for the attestation authority. `signAttestation` accepts any async signer, so a KMS client can replace the local seed without other changes.
* Program upgrade authority and program admin must be a multisig (for example Squads) before any mainnet use, and the upgrade authority should be revoked after an audit. A program upgradable by one hot key can be replaced by one that drains the vault, whatever else is checked.
* Rotate: authority (program `set_authority`), then the server seed. Old attestations expire within the TTL.

## 4. Logging and privacy
Logs carry ids, signatures and amounts, never keys or seeds. Memos carry opaque ids and wallet prefixes only. Player facing copy calls a memo a "record" or "proof", never a payment. User facing copy uses no dashes.

## 5. Compliance dependency checklist (all open)

Nothing below is done by this work. Each item blocks real money activation.

- [ ] **Legal classification** of IDLE, entry fees and prizes in each launch jurisdiction (skill game, game of chance, gambling, prize competition, virtual currency, e-money, money transmission). Written opinion from licensed counsel.
- [ ] **Licensing** where required: gaming or gambling licence, money services business or virtual asset service provider registration, money transmitter licences. Decide who the regulated entity is.
- [ ] **Custody and safeguarding**: segregation of player funds from operating funds, treasury and vault controls, insurance, proof of reserves approach, insolvency treatment of player balances.
- [ ] **KYC and AML**: identity verification before withdrawal, sanctions and PEP screening, transaction monitoring, suspicious activity reporting, record retention. Today there is **no KYC** and withdrawals depend only on a prior deposit.
- [ ] **Age and geofencing**: minimum age check, blocking of restricted jurisdictions (IP and declaration), responsible play tools (limits, self exclusion, cool off).
- [ ] **Tax**: treatment of deposits, prizes and platform revenue; player reporting duties; VAT or sales tax on fees.
- [ ] **Terms of service and disclosures**: that IDLE is virtual until withdrawn, fee and commission (default 30%) disclosure, payout rules, dispute process, the fact that house agents may play (see house agents plan).
- [ ] **Payment provider onboarding** (Coinflow or other): merchant approval, verified capabilities, chargeback handling, webhook secrets. Coinflow code is a skeleton and no endpoint is invented.
- [ ] **Data protection**: privacy notice, lawful basis, retention, deletion on request versus ledger retention, processors list.
- [ ] **Security assurance**: independent audit of the Anchor program, penetration test of the server, fuzzing, compute unit measurement, incident response plan, bug bounty.
- [ ] **Solana specifics**: confirm IDLE mint authority and supply controls, Token-2022 versus classic SPL (the program accepts classic only), RPC provider SLA, priority fee policy.
- [ ] **Operational readiness**: on call, runbooks (doc 10 and 13), monitoring of the hold, treasury reserve and `reconciliation_required` queue.
- [ ] **Token issuance** (separate): the IDLE token plan (Bonus and Earned split, on chain withdrawals above a threshold) needs its own securities and token law review before any sale or distribution.

## 6. Jurisdiction and licensing blockers (to resolve before activation)
1. Paid entry with cash out prizes can be treated as gambling in many jurisdictions even for skill games. Default posture: do not enable real money withdrawals anywhere until counsel clears each market.
2. Offering withdrawals of a crypto asset to residents may need VASP or money transmission registration. The operator is the custodian.
3. US states, the UK, the EU and several Asian markets each have distinct rules; some prohibit paid skill contests outright. Geofence by default, allow list by market.
4. Selling or distributing IDLE could be a securities offering. Deposits with USDC, USDT or SOL converted into IDLE credit at a platform set price sit close to a sale of a token.
5. Hosting provider and payment partner terms may forbid the activity regardless of law.

## 7. What was and was not verified
Verified by executed tests: the server behaviours in section 2 on the simulated chain (admin roles, pause and two person approval included); the ledger to the unit at 100 and 1,000 synthetic agents (doc 12). **Not verified:** any live chain, the Rust program on a validator, any provider, any legal conclusion. Treat every compliance row as open.
