#!/usr/bin/env bash
# DEVNET ONLY. Refuses any other cluster. Uses throwaway keypairs generated under .keys/ (git ignored).
# It never reads the owner's wallet or the server's treasury key. Airdrop is devnet SOL for the throwaway deployer only.
set -euo pipefail
cd "$(dirname "$0")/.."
CLUSTER=devnet
RPC=https://api.devnet.solana.com
mkdir -p .keys
[ -f .keys/deployer.json ] || solana-keygen new --no-bip39-passphrase --silent -o .keys/deployer.json
[ -f .keys/program.json ]  || solana-keygen new --no-bip39-passphrase --silent -o .keys/program.json
[ -f .keys/authority.json ] || solana-keygen new --no-bip39-passphrase --silent -o .keys/authority.json
PID=$(solana-keygen pubkey .keys/program.json)
echo "program id (devnet): $PID"
sed -i -E "s/declare_id!\(\"[A-Za-z0-9]+\"\)/declare_id!(\"$PID\")/" programs/withdrawal/src/lib.rs
GENESIS=$(curl -s -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getGenesisHash"}' $RPC | grep -oE '"result":"[^"]+"' | cut -d'"' -f4)
[ "$GENESIS" = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" ] || { echo "RPC is not devnet (genesis $GENESIS). Aborting."; exit 1; }
cargo build-sbf --manifest-path programs/withdrawal/Cargo.toml --sbf-out-dir target/deploy
solana --url $RPC --keypair .keys/deployer.json airdrop 2 || echo "airdrop rate limited, fund .keys/deployer.json from https://faucet.solana.com"
echo "deployer: $(solana-keygen pubkey .keys/deployer.json)  balance: $(solana --url $RPC --keypair .keys/deployer.json balance)"
echo "Next: scripts/devnet-deploy.sh (spends devnet SOL only)"
