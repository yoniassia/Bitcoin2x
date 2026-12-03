#!/usr/bin/env bash
# BTCX testnet CPU miner. Waits until the node has the shared history up to the fork height, then
# mines 110 blocks back to back and then one block every 8 to 12 minutes to MINER_ADDRESS. Pausing between blocks keeps the
# difficulty near its minimum, so anyone can still CPU-mine on the test network.
set -uo pipefail
: "${MINER_ADDRESS:?}"
while true; do
  fork=$(( $(btcx-cli getdeploymentinfo | jq -r '.deployments.p2mr.height') - 1 )) || { sleep 30; continue; }
  height=$(btcx-cli getblockcount) || { sleep 30; continue; }
  if (( height < fork )); then
    echo "waiting for the shared history: at $height of $fork"; sleep 300; continue
  fi
  tip_time=$(btcx-cli getblockheader "$(btcx-cli getbestblockhash)" | jq -r .time)
  wait=$(( tip_time + 480 + RANDOM % 240 - $(date +%s) ))
  # The first 110 BTCX blocks are mined back to back, so that the faucet's first coinbase
  # outputs mature (100 confirmations) within minutes instead of a day. After that, pace them.
  if (( height > fork + 110 && wait > 0 )); then sleep "$wait"; continue; fi
  if out=$(btcx-cli generatetoaddress 1 "$MINER_ADDRESS" 500000000 2>&1); then
    echo "mined $(echo "$out" | jq -r '.[0] // "nothing"') at height $(( height + 1 ))"
  else
    echo "generatetoaddress failed: $out"; sleep 30
  fi
done
