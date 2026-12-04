#!/usr/bin/env bash
# BTCX testnet signet miner. btcxtest is a signet: each block must be signed with one of the seed
# servers' block-signing keys, which the wallet "signer" holds (see setup.sh). This loop mines 110
# blocks back to back after launch, so the faucet's first coinbase outputs mature (100 confirmations)
# within minutes, and then one block every 8 to 12 minutes to MINER_ADDRESS. Mining uses Bitcoin
# Core's contrib/signet/miner and bitcoin-util grind; the difficulty stays at the signet minimum.
set -uo pipefail
: "${MINER_ADDRESS:?}"
MINER=/opt/btcx/src/core/contrib/signet/miner
# The signet miner adds -signet unless the cli command names the chain itself; btcx-cli also
# passes -btcxtest, and naming it twice is harmless.
mine() { # block time
  python3 "$MINER" --quiet --cli="btcx-cli -btcxtest -rpcwallet=signer" generate \
    --grind-cmd="/opt/btcx/bin/bitcoin-util grind" --address="$MINER_ADDRESS" --min-nbits --set-block-time="$1"
}
while true; do
  height=$(btcx-cli getblockcount) || { sleep 30; continue; }
  tip_time=$(btcx-cli getblockheader "$(btcx-cli getbestblockhash)" | jq -r .time) || { sleep 30; continue; }
  now=$(date +%s)
  if (( height < 110 )); then
    t=$(( now > tip_time ? now : tip_time + 1 ))
  else
    wait=$(( tip_time + 480 + RANDOM % 240 - now ))
    if (( wait > 0 )); then sleep "$wait"; continue; fi
    t=$now
  fi
  if mine "$t"; then
    echo "mined block $(( height + 1 ))"
  else
    echo "mining failed at height $(( height + 1 ))"; sleep 30
  fi
done
