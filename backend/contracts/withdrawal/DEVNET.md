# Devnet instructions (devnet only, never mainnet)

Requires Linux, macOS or WSL2 with: Rust, the Agave/Solana CLI (`cargo-build-sbf`, `solana`, `solana-test-validator`), Node 20+. Windows native cannot build SBF (see docs/finance/09).

1. Local first, no network: `bash scripts/test-local.sh`. Must pass all 17 Rust tests and 13 integration tests before anything else.
2. `bash scripts/devnet-setup.sh`
   * generates throwaway keypairs in `.keys/` (git ignored): `deployer`, `program`, `authority`;
   * rewrites `declare_id!` with the new devnet program id;
   * checks the RPC genesis hash is devnet and aborts otherwise;
   * builds and requests a devnet airdrop for the throwaway deployer only (use https://faucet.solana.com if rate limited).
3. `bash scripts/devnet-deploy.sh` deploys with the throwaway deployer as upgrade authority. It spends devnet SOL only.
4. Initialize with a devnet test mint: create a vault ATA owned by the config PDA (`configAddress(programId, mint, admin)` from `apps/server/src/finance/attestation.ts`, ATA with `allowOwnerOffCurve`), call `initialize(authority_pubkey, max_per_tx)`, fund the vault with test tokens.
5. Sign attestations server side with `signAttestation`; the authority secret must come from env or KMS at runtime, never from the repo.

Rules: do not use the owner's wallet or the platform treasury key anywhere in these scripts; do not change the RPC to mainnet; before any mainnet work the upgrade authority becomes a multisig and the program gets an independent audit.

## Devnet funding note (checked 2026-11-19)

The public devnet RPC faucet is closed: `requestAirdrop` and `solana airdrop` answer `410 Gone: The RPC faucet is closed on this cluster`. The `airdrop 2` line in `devnet-setup.sh` therefore only prints its fallback message. Fund the throwaway deployer from https://faucet.solana.com (devnet) by hand. A program deploy needs roughly twice the rent of the binary at its peak (about 3.5 SOL for a 250 KB program, the buffer share is refunded).

## Full devnet end to end

`apps/server/scripts/devnet-e2e.ts` runs the whole money flow on devnet with throwaway keys (see its header), driven by the manual workflow input `devnet_e2e` in `.github/workflows/finance-chain-tests.yml`. Locally: `bash scripts/devnet-e2e-build.sh`, then `E2E_PROGRAM_KEYPAIR=programs/withdrawal/.keys/e2e-program.json E2E_PROGRAM_SO=programs/withdrawal/target/deploy/withdrawal.so E2E_FUND_WAIT_SECS=1500 npx tsx apps/server/scripts/devnet-e2e.ts` from the repository root. It prints the throwaway bank address and waits for you to fund it, then prints a JSON report.
