#!/usr/bin/env bash
# Run by btcx-import.timer on the import server. Copies testnet4 blocks up to the BTCX fork height
# into the btcxtest node once the local testnet4 node has them. When the copy is complete it marks
# itself done, stops the testnet4 node and deletes its data to free the disk.
set -euo pipefail
DATA=/var/lib/bitcoin
[[ -e $DATA/.import-done ]] && exit 0

# The fork height is the last shared block: the p2mr deployment starts one block later.
fork=$(( $(btcx-cli getdeploymentinfo | jq -r '.deployments.p2mr.height') - 1 ))
t4=$(t4-cli getblockchaininfo) || { echo "testnet4 node not ready"; exit 0; }
t4_blocks=$(echo "$t4" | jq -r .blocks)
btcx_blocks=$(btcx-cli getblockcount)
echo "fork height $fork, testnet4 node at $t4_blocks, btcxtest node at $btcx_blocks"

if (( btcx_blocks < fork )); then
  if (( t4_blocks < btcx_blocks + 1 )); then echo "waiting for testnet4 to sync"; exit 0; fi
  cookie_url() { echo "http://$(sudo -u bitcoin cat "$DATA/$1/.cookie")@127.0.0.1:$2"; }
  # Credentials go through the environment, not the command line.
  SRC_URL=$(cookie_url testnet4 48332) DST_URL=$(cookie_url btcxtest 19778) \
    python3 -I - "$fork" <<'PY'
import os, runpy, sys
fork = sys.argv[1]
sys.argv = ["import-parent-blocks.py", "--source", os.environ["SRC_URL"], "--dest", os.environ["DST_URL"],
            "--fork-height", fork]
runpy.run_path("/opt/btcx/src/contrib/import-parent-blocks.py", run_name="__main__")
PY
  btcx_blocks=$(btcx-cli getblockcount)
fi

if (( btcx_blocks >= fork )); then
  want=$(t4-cli getblockhash "$fork")
  have=$(btcx-cli getblockhash "$fork")
  if [[ $want != "$have" ]]; then
    echo "ERROR: btcxtest block $fork is $have, testnet4 has $want"; exit 1
  fi
  echo "import complete at fork height $fork ($have)"
  touch "$DATA/.import-done"
  systemctl disable --now btcx-import.timer || true
  systemctl disable --now bitcoind@testnet4
  rm -rf "$DATA/testnet4"
fi
