#!/usr/bin/env bash
# Save and print sample explorer API responses (for testing the website's explorer page offline).
# Usage: explorer-samples.sh <explorer base URL> <out dir> [P2MR spend txid] [P2MR fund txid] [P2MR address]
# Each file is printed between "=== SAMPLE <name> ===" and "=== END <name> ===" lines in the log.
set -uo pipefail
BASE=$1; OUT=$2; SPEND=${3:-}; FUND=${4:-}; ADDR=${5:-}
mkdir -p "$OUT"
get() { curl -fsS -m 20 "$BASE$2" > "$OUT/$1" || echo "failed: $2" >&2; }
get api.json /api
tip=$(jq -r '[.. | objects | .height? // empty] | max' "$OUT/api.json")
get block-tip.json "/api/block/$tip"
[[ -n $SPEND ]] && get tx-p2mr-spend.json "/api/tx/$SPEND"
[[ -n $FUND ]] && get tx-p2mr-fund.json "/api/tx/$FUND"
[[ -n $ADDR ]] && get address-p2mr.json "/api/address/$ADDR"
curl -sSI -m 20 -H 'Origin: https://bitcoin2x-website.vercel.app' "$BASE/api" > "$OUT/api-cors-headers.txt"
for f in "$OUT"/*; do
  n=$(basename "$f"); echo "=== SAMPLE $n ==="; cat "$f"; echo; echo "=== END $n ==="
done
