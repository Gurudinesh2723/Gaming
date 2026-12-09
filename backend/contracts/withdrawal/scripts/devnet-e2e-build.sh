#!/usr/bin/env bash
# DEVNET E2E build step. Generates a throwaway program id keypair (git ignored .keys/), rewrites declare_id! to it and builds
# the SBF binary. It does NOT airdrop and does NOT deploy: backend/scripts/devnet-e2e.ts funds a throwaway deployer and
# deploys. Never reads the owner's wallet or any server key.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .keys
[ -f .keys/e2e-program.json ] || solana-keygen new --no-bip39-passphrase --silent -o .keys/e2e-program.json
PID=$(solana-keygen pubkey .keys/e2e-program.json)
echo "throwaway program id (devnet): $PID"
sed -i -E "s/declare_id!\(\"[A-Za-z0-9]+\"\)/declare_id!(\"$PID\")/" programs/withdrawal/src/lib.rs
cargo build-sbf --manifest-path programs/withdrawal/Cargo.toml --sbf-out-dir target/deploy
ls -l target/deploy/withdrawal.so
