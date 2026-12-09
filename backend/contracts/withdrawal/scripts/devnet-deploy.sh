#!/usr/bin/env bash
# DEVNET ONLY deploy with the throwaway deployer from devnet-setup.sh. Upgrade authority = that throwaway key.
set -euo pipefail
cd "$(dirname "$0")/.."
RPC=https://api.devnet.solana.com
case "${1:-}" in --url) echo "do not pass --url; this script is devnet only"; exit 1;; esac
solana --url $RPC --keypair .keys/deployer.json program deploy target/deploy/withdrawal.so \
  --program-id .keys/program.json --upgrade-authority .keys/deployer.json
solana --url $RPC program show "$(solana-keygen pubkey .keys/program.json)"
