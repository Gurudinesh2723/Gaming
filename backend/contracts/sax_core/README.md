# sax_core: Proxplay.ai's own MidEarth core program

The on chain program the live server uses for match proofs (entry fees, prizes) and withdrawal decisions.

| | |
|---|---|
| Program id | `5sKg9Am8KvPFbwCuktC5TGCcCLUZYaTQa4JX9iQxHCqg` |
| Network | Solana devnet |
| Upgrade authority | `BjMr4BjVM2zca2Jm98oYDsnLEiwwbKHNvkQRVmKjSw4i` (owner wallet) |
| Deployed | 23 Nov 2026, slot 525353018; upgraded slot 525358774 (log label renamed) |
| Build sha256 | `d9d1c19ddf98e9ea931ecf5b6dbe551d71ec04b6e90eb039e86a0b7f478592e7` (227,824 bytes) |

The source is the MIDEARTH reference `midearth_core` (see `../midearth_core_reference`) with three changes: `declare_id!`
holds this project's program id, the four log lines read `[Proxplay.ai Protocol]` instead of `[MidEarth Core Protocol]`, and
**the Merkle vault is removed** (2026-12-09).

**Vault removed.** The reference's `initialize_vault`, `update_root` and `claim_tokens` (with `VaultConfig` and `ClaimTracker`)
are gone. `initialize_vault` was permissionless, so anyone could become the vault admin, and one admin key could drain it
(doc 09, findings F1 and F2, both High). This server never called them. The six instructions it uses (`transfer_settlement`,
`batch_transfer_settlement`, `admin_approve_withdrawal`, `admin_reject_withdrawal`, `log_game_event`, `log_game_event_batch`)
are unchanged byte for byte, so their discriminators, the server's encoders and the reference parity tests still apply. The error
enum is kept whole (unused codes included) so every remaining error keeps its number.

**Action for the upgrade authority:** the program deployed at the id above was built BEFORE this change and still contains the
vault. Rebuild and upgrade it (commands below). Until then, never send tokens to a vault of this program. `Cargo.lock` is
the reference lock file, so the dependency versions are the same.
The MIDEARTH deployment `3Y7souYVc9SKccWu1vucraYPnXahYJdJHqP99SdxA3cv` is not used by this project.

Build (WSL, Solana CLI 4.4.1): `cd programs/midearth_core && cargo build-sbf` → `target/deploy/midearth_core.so`.
Only the upgrade authority can upgrade it: `solana program deploy target/deploy/midearth_core.so --program-id 5sKg9Am8KvPFbwCuktC5TGCcCLUZYaTQa4JX9iQxHCqg --upgrade-authority <authority keypair> -u devnet`.
No keys live in this repository.
