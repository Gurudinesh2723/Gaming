#!/usr/bin/env bash
# Local only: builds the program, starts solana-test-validator with it preloaded, runs the full security suite.
# Needs (Linux, macOS or WSL): Rust, Agave/Solana CLI (cargo-build-sbf, solana-test-validator), Node. No funds involved.
set -euo pipefail
cd "$(dirname "$0")/.."
cargo test --lib                                  # native unit tests (also run on Windows)
cargo build-sbf --manifest-path programs/withdrawal/Cargo.toml --sbf-out-dir target/deploy
PID=$(grep -oE 'declare_id!\("[A-Za-z0-9]+"' programs/withdrawal/src/lib.rs | grep -oE '"[^"]+"' | tr -d '"')
LEDGER=$(mktemp -d)
solana-test-validator --reset --quiet --ledger "$LEDGER" --bpf-program "$PID" target/deploy/withdrawal.so &
VAL=$!
trap 'kill $VAL 2>/dev/null; rm -rf "$LEDGER"' EXIT
for i in $(seq 1 60); do curl -s localhost:8899/health | grep -q ok && break; sleep 1; done
cd ../..
WITHDRAWAL_RPC=http://127.0.0.1:8899 WITHDRAWAL_PROGRAM_ID="$PID" npx vitest run --root . --dir contracts/withdrawal/tests --exclude "**/node_modules/**"
