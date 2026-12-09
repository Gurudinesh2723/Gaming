# 09 Withdrawal and Smart Contract

Status 2026-11-19. Code: `programs/withdrawal/` (new Anchor program), `programs/midearth_core_reference/` (verbatim copy of the owner supplied program, NOT deployed, audited below), `apps/server/src/finance/attestation.ts` (off-chain signer and encoder).

## 1. Honest trust model

A Solana program cannot read the MidEarth database. It cannot know a user has a balance. So the contract does not "approve withdrawals"; it enforces a narrow, auditable gate on a decision the server already made:

1. The server debits the user's ledger (existing `requestWithdrawal`, escrow by debit), then signs a 176 byte ed25519 **attestation** with a dedicated `authority` key.
2. The attestation binds: domain tag, program id, config PDA, mint, recipient wallet (token authority), amount, 16 byte request id, expiry.
3. The relayer sends one transaction: `[Ed25519Program instruction, withdraw instruction]`. The runtime verifies the signature before executing. The program then checks that the verified pubkey is `config.authority` and that the verified message is byte for byte what this `withdraw` call does, with all data inline in the precompile instruction (offset indexes must be 0xFFFF, so offsets cannot point at other instructions).
4. A per-request **nonce PDA** `["nonce", config, request_id]` is created with `init`. A second attempt with the same request id fails because the account exists: double payout is impossible on chain, independent of the database.
5. The vault is a token account owned by the **config PDA**; the program releases tokens with PDA signer seeds and `transfer_checked`. No private key controls the vault.

What this does NOT give you: if the authority key is stolen, the thief can mint attestations up to the per-tx cap until the admin pauses or rotates the authority. If the database is wrong, the chain pays what was signed. Mitigations: authority in a KMS or HSM (the encoder accepts any async signer), low `max_per_tx`, `set_paused`, `set_authority` rotation, short TTL (program enforces at most 3600 s), monitoring of `ME_WD` logs and `WithdrawalExecuted` events against the ledger (reconciliation).

## 2. Program surface

| Instruction | Who | Effect |
|---|---|---|
| `initialize(authority, max_per_tx)` | admin (signs, pays) | creates config PDA `["config", mint, admin]`; vault must be owned by config, same mint, no delegate, no close authority |
| `withdraw(request_id, amount, expiry)` | anyone (relayer) | checks below, creates nonce, transfers |
| `set_paused`, `set_max_per_tx`, `set_authority`, `propose_admin` | admin | config changes |
| `accept_admin` | pending admin | two step admin handover |

`withdraw` enforces, in order: not paused; amount > 0; amount <= `max_per_tx`; `now <= expiry`; `expiry <= now + 3600`; config PDA seeds; `has_one` mint and vault; vault mint; recipient token account mint and owner equal the recipient wallet and differ from the vault; ed25519 attestation; nonce init; checked add on `total_withdrawn`; `transfer_checked` with the mint's decimals. Only the classic SPL Token program is accepted (`Program<Token>`), so Token-2022 transfer-fee or hook mints are rejected by design.

Config PDA includes the admin in its seeds, so nobody can front run `initialize` for a mint (reference finding F1). Nonce accounts are not closed (rent paid by the relayer, about 0.0015 SOL each); a future `close_nonce` after expiry could reclaim it, but only once the attestation has expired, never earlier, or replay opens up.

## 3. Upgrade authority and keys (no hardcoded keys)

* The program id in `lib.rs` is a local test id. `scripts/devnet-setup.sh` generates a throwaway program keypair and rewrites it. Never reuse a devnet id on mainnet.
* Upgrade authority: on devnet it is the throwaway deployer. For mainnet (not part of this work) it must be a multisig (for example Squads) and ideally revoked after audit with `solana program set-upgrade-authority --final`. An upgradable program with a single hot key can be replaced by a malicious one that drains the vault, regardless of every check above.
* `admin` (pause, cap, rotate) should be a multisig. `authority` (signs attestations) is a separate, online key in a KMS. They must never be the same key.
* `.keys/` is git ignored. No key material exists in the repository.

## 4. Off-chain side (`apps/server/src/finance/attestation.ts`)

`encodeAttestation`, `signAttestation(signer, params)` (refuses expired or more than 3600 s ahead), `signerFromSeed` for local signing, `requestIdFromUuid(withdrawals.id)`, PDA helpers `configAddress`, `nonceAddress`. **Wired (2026-11-19), flag default OFF.** `settleWithdrawals` (`wallet/withdrawals.ts`) uses the program path only when `WITHDRAWAL_PROGRAM_ENABLED=1` and `finance/withdrawalProgram.ts` reports a complete configuration (program id, config admin, vault token account, authority seed; the simulated chain has dev defaults). Then, per withdrawal: (1) reconcile in flight rows, refuse on a finance hold; (2) mirror cap check, over cap goes to `manual_review`; (3) ask the chain whether the nonce PDA for the request id exists, if yes mark `reconciliation_required` and send nothing, and if the chain cannot be asked send nothing; (4) check the vault holds the amount; (5) `signAttestation` with the authority from `WITHDRAWAL_AUTHORITY_SEED` (never logged or stored, TTL `WITHDRAWAL_ATTESTATION_TTL_SECS`, default 600); (6) `chain.buildProgramWithdrawal` builds `[compute budget, create ATA, Ed25519Program, withdraw]` signed by the treasury as relayer (`wallet/solana.ts`); (7) the usual durable claim (`method = 'program'`, `attestation_expiry`), then broadcast and reconcile. A retry after an expired blockhash uses the same request id, so the nonce PDA makes a double release impossible on chain, and the nonce check in step 3 stops the server signing again after a lost answer. Three failed program attempts move the request to `manual_review`. With the flag off, or incompletely configured, the plain transfer path runs unchanged. The real RPC builder is tested for instruction layout only; the Rust program has still never executed on a validator. The simulated chain (`wallet/sim.ts`) re implements the program's checks for server side tests (doc 03 section 7, doc 12).

## 5. Audit of the owner supplied `midearth_core` (reference copy)

Reviewed `lib.rs` (603 lines, Anchor 0.30.1) and how `onchain_settlement.py` uses it. Severity is my judgement.

| # | Finding | Severity |
|---|---|---|
| F1 | `initialize_vault` is permissionless and the vault PDA is seeded only by mint. Anyone can initialize first, become `admin`, and later set the Merkle root to drain any tokens deposited to a vault they control the config of. Fix: seed with admin or require upgrade authority (done in `withdrawal`). | High |
| F2 | One `admin` key controls `update_root` with no timelock, cap, pause or rate limit. A leaked key sets a root that lets an attacker claim the entire vault in one transaction. | High |
| F3 | `transfer_settlement`, `batch_transfer_settlement`, `admin_approve_withdrawal`, `admin_reject_withdrawal`, `log_game_event(_batch)` only require *any* signer and only emit logs. Anyone can publish "WITHDRAWAL_APPROVED", fake settlements or fake `ME_AUDIT` lines. They move no funds, but they must never be treated as evidence by indexers, support or backend code. | Medium |
| F4 | `claim_tokens` needs the agent to be a **signer** and lets the agent pick any `destination_token_account` of the right mint (owner unchecked). Fine for self custody, but it means custodial agents need keys and a bot with a leaked key sweeps the full claim. No per-claim cap. | Medium |
| F5 | Merkle leaf is `keccak(agent, total)`, not bound to vault, mint, epoch or a domain tag. Sorted pair hashing is used and leaf (40 bytes) differs in length from nodes (64 bytes), which limits second preimage tricks, but a cross-vault or cross-mint reuse of a root is not prevented. | Low to Medium |
| F6 | `initialize_vault` does not check the vault token account has no delegate or close authority, or that it is the ATA. | Low to Medium |
| F7 | `claim_tokens` mutates `claim_tracker.total_claimed_ever` before the CPI but all in one transaction, so it is atomic; replay is correctly prevented by the cumulative tracker. Good design, kept as a reference idea. | Info (positive) |
| F8 | Hardcoded 9 decimals in log formatting, unbounded `settlement_type` string, stale `solana-program 1.18` dependency, `Anchor.toml` lists a mainnet program id and `/root` wallet path, duplicate admin check in `update_root`, no admin rotation, no pause, no close path. | Low |
| Fix | **2026-12-09: F1, F2, F4, F5 and F6 are removed from this project's own program** (`contracts/sax_core`): the vault instructions and state are deleted there, the six log instructions are unchanged. The deployed program `5sKg9A…` still has the vault until the upgrade authority rebuilds and upgrades it (see `contracts/sax_core/README.md`). F3 still applies. | Fixed in source |
| F9 | Operationally (`onchain_settlement.py`): the "proof" flow makes real SPL transfers MID to agent wallet and back for audit theatre, costing fees and rent and exposing agent wallets to the sweep race the file itself describes. It is the stateless variant above that is cheap, but F3 applies to it. | Info |

Reused from it: PDA owned vault with signer seeds, `transfer_checked`, cumulative claim thinking (the nonce PDA is the per request equivalent), `InitSpace`, `ME_` log prefix, error code style. Not reused: permissionless init, single mutable root authority, unauthenticated event instructions.

## 6. Tests: exactly what ran

Toolchain facts for this Windows 11 machine (no admin rights, no WSL, no Docker, no Visual Studio):

* Installed: Rust 1.100 via rustup (default toolchain switched to `stable-x86_64-pc-windows-gnu`), WinLibs MinGW-w64 gcc in `~/sbf-tools/mingw64`, Anza platform-tools v1.58 in `~/sbf-tools/pt` (about 580 MB archive).
* Agave/Solana CLI has **no Windows release** (v4.4.1 ships Linux and macOS only), so `cargo build-sbf`, `solana-test-validator` and `anchor` are unavailable here. The SBF toolchain from platform-tools is a `windows-msvc` host build and needs the MSVC linker and Windows SDK to compile proc macros; neither is installed and installing them needs admin or accepting a Microsoft license through a third party tool. I did not do that. WSL is not installed and needs admin and a reboot.
* Result: **the program was never compiled to SBF and never executed on a validator**.

Ran and passed:

1. `cargo test --lib` in `programs/withdrawal`, native gnu build, **17 of 17 passed**. They exercise the real verification code (`check_ed25519_data`, `check_policy`, `attestation_message`) on bytes laid out exactly like web3.js `Ed25519Program` output: valid attestation; non-authority signer; wrong amount; wrong mint; wrong recipient; wrong request id; wrong expiry; wrong program id; wrong config; instruction index pointing at another instruction; truncated and multi signature data; stable 176 byte layout; paused; over cap (and exact cap passes); zero; expired (and boundary passes); expiry too far; i64 overflow.
2. `apps/server` vitest on `programs/withdrawal/tests/attestation.test.ts`, **5 of 5 passed**: layout equals the Rust constants, input validation, real ed25519 signature verifies and an altered message does not (the forged signature case at the cryptographic level), web3.js ed25519 instruction offsets match what the Rust parser requires, TTL guards, key derivation matches web3.js.

Written but NOT run (skipped without a local validator; 13 tests):

`programs/withdrawal/tests/integration.test.ts` runs against `solana-test-validator`: valid payout, forged signature (corrupted signature bytes, runtime precompile rejects), non-authority, wrong amount, wrong mint, wrong recipient, token account owned by someone else, **replay**, expired, over cap, paused then unpaused, pause by non-admin, missing ed25519 instruction. Run with `scripts/test-local.sh` on Linux, macOS or WSL. Until that run passes, these account level behaviours are **unverified**: nonce PDA replay rejection, Anchor account constraints (mint, owner), PDA signer transfer, sysvar loading, and the exact error codes. The native tests prove the attestation and policy logic, not the account wiring. Treat the program as not yet reviewed or deployable.

Also not done: independent third party audit, fuzzing, compute unit measurement, the `anchor` CLI/IDL, mainnet anything, any run of the program path against a live or local validator (the wiring in `withdrawals.ts` is tested against the simulated program only).
