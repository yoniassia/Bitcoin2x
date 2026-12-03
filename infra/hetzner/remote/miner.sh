#!/usr/bin/env bash
# BTCX testnet CPU miner. Waits until the node has the shared history up to the fork height, then
# mines one block every 8 to 12 minutes to MINER_ADDRESS. Pausing between blocks keeps the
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
  # Right after the fork the tip is old; mine the first BTCX blocks without waiting.
  if (( height > fork && wait > 0 )); then sleep "$wait"; continue; fi
  if out=$(btcx-cli generatetoaddress 1 "$MINER_ADDRESS" 500000000 2>&1); then
    echo "mined $(echo "$out" | jq -r '.[0] // "nothing"') at height $(( height + 1 ))"
  else
    echo "generatetoaddress failed: $out"; sleep 30
  fi
done
