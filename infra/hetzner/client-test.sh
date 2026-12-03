#!/usr/bin/env bash
# End-to-end client test on the live btcxtest network, run from the GitHub runner as an outside user:
#   1. make an ML-DSA-87 key and a P2MR address (pqkeygen and createp2mraddress on a seed node)
#   2. ask the public faucet for coins over HTTPS, answering its challenge like a browser user
#   3. watch the funding transaction confirm on the public explorer API
#   4. spend the P2MR output with a post-quantum signature (signp2mrtransaction) and broadcast it
#   5. watch the spend confirm and check that the explorer reports it as a quantum-safe spend
#
# Usage: client-test.sh <explorer base URL> <seed node IPv4>
set -euo pipefail
cd "$(dirname "$0")"
source ./ssh.sh
BASE=${1:?usage: client-test.sh <explorer base URL> <seed node IPv4>}
NODE=${2:?}
ALGO=${ALGO:-mldsa87}
cli() { remote "$NODE" btcx-cli "$@"; }

wait_confirmed() { # txid -> prints the explorer's JSON once confirmed
  local json
  for _ in $(seq 90); do
    json=$(curl -fsS -m 20 "$BASE/api/tx/$1" || true)
    if [[ $(echo "$json" | jq -r '[.. | objects | select(has("confirmed")) | .confirmed][0] // false' 2>/dev/null) == true ]]; then
      echo "$json"; return 0
    fi
    sleep 30
  done
  echo "ERROR: $1 not confirmed after 45 minutes" >&2; return 1
}

echo "1. Key and P2MR address ($ALGO)"
key=$(cli pqkeygen "$ALGO")
pubkey=$(echo "$key" | jq -r .pubkey)
tree=$(cli createp2mraddress "'[{\"pubkey\":\"$pubkey\",\"algorithm\":\"$ALGO\"}]'")
addr=$(echo "$tree" | jq -r .address)
echo "   address: $addr"

echo "2. Faucet claim through $BASE/api/faucet"
# Coinbase coins are spendable after 100 confirmations; wait up to 40 minutes for the first ones.
for _ in $(seq 80); do
  status=$(curl -fsS -m 20 "$BASE/api/faucet" || echo '{}')
  [[ $(echo "$status" | jq -r '(.balance // 0) > 1') == true ]] && break
  echo "   waiting for a spendable faucet balance (now $(echo "$status" | jq -r '.balance // "unknown"'))"
  sleep 30
done
status=$(curl -fsS -m 20 "$BASE/api/faucet")
echo "   faucet: $(echo "$status" | jq -c 'del(.challenge)')"
question=$(echo "$status" | jq -r .challenge.question)
token=$(echo "$status" | jq -r .challenge.token)
expr=$(echo "$question" | sed -E 's/^What is (.*)\?$/\1/; s/×/*/')
answer=$(( expr ))
echo "   challenge: $question -> $answer"
claim=$(curl -sS -m 30 -H 'Content-Type: application/json' \
  -d "$(jq -n --arg a "$addr" --arg t "$token" --arg n "$answer" '{address:$a, token:$t, answer:$n}')" "$BASE/api/faucet")
echo "   claim: $claim"
fund=$(echo "$claim" | jq -r '.txid // empty')
[[ -n $fund ]] || { echo "ERROR: faucet claim failed"; exit 1; }

echo "3. Waiting for the funding transaction $fund"
wait_confirmed "$fund" >/dev/null
echo "   confirmed: $BASE/tx/$fund"

echo "4. Post-quantum spend"
tx=$(cli getrawtransaction "$fund" true)
vout=$(echo "$tx" | jq --arg a "$addr" '.vout[] | select(.scriptPubKey.address == $a) | .n')
value=$(echo "$tx" | jq -r --argjson n "$vout" '.vout[$n].value')
back=$(cli -rpcwallet=faucet getnewaddress returned bech32)
amount=$(printf '%.8f' "$(echo "$value - 0.0005" | bc)")
raw=$(cli createrawtransaction "'[{\"txid\":\"$fund\",\"vout\":$vout}]'" "'{\"$back\":$amount}'")
leaf_script=$(echo "$tree" | jq -r '.leaves[0].script')
control=$(echo "$tree" | jq -r '.leaves[0].control_block')
seed=$(echo "$key" | jq -r .seed)
signed=$(cli signp2mrtransaction "$raw" 0 "$leaf_script" "$control" "'[{\"algorithm\":\"$ALGO\",\"seed\":\"$seed\"}]'")
[[ $(echo "$signed" | jq -r .complete) == true ]] || { echo "ERROR: signing incomplete"; exit 1; }
echo "   witness: $(echo "$signed" | jq -r .witness_size) bytes"
spend=$(cli sendrawtransaction "$(echo "$signed" | jq -r .hex)")
echo "   spend: $spend (coins go back to the faucet)"

echo "5. Waiting for the spend"
json=$(wait_confirmed "$spend")
pq=$(echo "$json" | jq '[.. | objects | .pqSpends? // empty] | max // 0')
echo "   confirmed: $BASE/tx/$spend, quantum-safe inputs reported by the explorer: $pq"
(( pq >= 1 )) || { echo "ERROR: explorer does not report a quantum-safe spend"; exit 1; }
echo "CLIENT_TEST_OK fund=$fund spend=$spend address=$addr"

# Sample API responses for the website's explorer page (uploaded as a workflow artifact).
if [[ -n ${SAMPLES_DIR:-} ]]; then
  mkdir -p "$SAMPLES_DIR"
  curl -fsS -m 20 "$BASE/api" > "$SAMPLES_DIR/api.json"
  tip=$(jq -r '[.. | objects | .height? // empty] | max' "$SAMPLES_DIR/api.json")
  curl -fsS -m 20 "$BASE/api/block/$tip" > "$SAMPLES_DIR/block-tip.json" || true
  curl -fsS -m 20 "$BASE/api/tx/$spend" > "$SAMPLES_DIR/tx-p2mr-spend.json"
  curl -fsS -m 20 "$BASE/api/tx/$fund" > "$SAMPLES_DIR/tx-p2mr-fund.json"
  curl -fsS -m 20 "$BASE/api/address/$addr" > "$SAMPLES_DIR/address-p2mr.json" || true
  curl -sSI -m 20 -H 'Origin: https://bitcoin2x-website.vercel.app' "$BASE/api" > "$SAMPLES_DIR/api-cors-headers.txt"
  ls -l "$SAMPLES_DIR"
fi
