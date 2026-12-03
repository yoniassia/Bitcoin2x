#!/usr/bin/env bash
# End-to-end check on the live network, run on the explorer server: pay faucet coins to a fresh
# ML-DSA-87 P2MR address, wait for a block, spend it with a post-quantum signature, wait again.
set -euo pipefail
AMOUNT=${AMOUNT:-0.1}
ALGO=${ALGO:-mldsa87}
W=(-rpcwallet=faucet)
confirm() { # txid
  for _ in $(seq 120); do
    c=$(btcx-cli getrawtransaction "$1" true | jq -r '.confirmations // 0')
    (( c >= 1 )) && { echo "  confirmed in block $(btcx-cli getrawtransaction "$1" true | jq -r .blockhash)"; return; }
    sleep 30
  done
  echo "ERROR: $1 not confirmed after 60 minutes"; exit 1
}
bal=$(btcx-cli "${W[@]}" getbalances | jq -r .mine.trusted)
echo "faucet balance: $bal"
(( $(echo "$bal > $AMOUNT" | bc) )) || { echo "ERROR: faucet has no mature coins yet"; exit 1; }

key=$(btcx-cli pqkeygen "$ALGO")
tree=$(btcx-cli createp2mraddress "[{\"pubkey\":\"$(echo "$key" | jq -r .pubkey)\",\"algorithm\":\"$ALGO\"}]")
addr=$(echo "$tree" | jq -r .address)
echo "P2MR address ($ALGO): $addr"
fund=$(btcx-cli "${W[@]}" sendtoaddress "$addr" "$AMOUNT")
echo "funding tx: $fund"
confirm "$fund"

tx=$(btcx-cli getrawtransaction "$fund" true)
vout=$(echo "$tx" | jq --arg a "$addr" '.vout[] | select(.scriptPubKey.address == $a) | .n')
value=$(echo "$tx" | jq -r --argjson n "$vout" '.vout[$n].value')
back=$(btcx-cli "${W[@]}" getnewaddress)
raw=$(btcx-cli createrawtransaction "[{\"txid\":\"$fund\",\"vout\":$vout}]" "{\"$back\":$(printf '%.8f' "$(echo "$value - 0.001" | bc)")}")
leaf=$(echo "$tree" | jq '.leaves[0]')
signed=$(btcx-cli signp2mrtransaction "$raw" 0 "$(echo "$leaf" | jq -r .script)" "$(echo "$leaf" | jq -r .control_block)" \
  "[{\"algorithm\":\"$ALGO\",\"seed\":\"$(echo "$key" | jq -r .seed)\"}]")
[[ $(echo "$signed" | jq -r .complete) == true ]] || { echo "ERROR: signing incomplete: $signed"; exit 1; }
echo "witness size: $(echo "$signed" | jq -r .witness_size) bytes"
spend=$(btcx-cli sendrawtransaction "$(echo "$signed" | jq -r .hex)")
echo "P2MR spend tx: $spend"
confirm "$spend"
echo "P2MR_VERIFY_OK fund=$fund spend=$spend"
