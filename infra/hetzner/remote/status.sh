#!/usr/bin/env bash
# One-screen status of a BTCX testnet server, printed by the deploy workflow.
set -uo pipefail
echo "== $(hostname)  $(date -u +%FT%TZ)"
df -h / | tail -1 | awk '{print "disk: " $3 " used of " $2 " (" $5 ")"}'
if info=$(btcx-cli getblockchaininfo 2>/dev/null); then
  echo "$info" | jq -r '"btcxtest: height \(.blocks), headers \(.headers), ibd \(.initialblockdownload), progress \(.verificationprogress*100|floor)%, size \(.size_on_disk/1e9|floor) GB"'
  btcx-cli getnetworkinfo | jq -r '"peers: \(.connections) (in \(.connections_in), out \(.connections_out))"'
  btcx-cli getdeploymentinfo | jq -r '"p2mr: active \(.deployments.p2mr.active) from height \(.deployments.p2mr.height)"'
  btcx-cli getpeerinfo | jq -r '.[] | "  peer \(.addr) \(.subver) height \(.synced_blocks)"'
else
  echo "btcxtest: node not responding"; systemctl status bitcoind@btcxtest --no-pager -n 5 | tail -6
fi
if systemctl is-enabled bitcoind@testnet4 >/dev/null 2>&1; then
  t4-cli getblockchaininfo 2>/dev/null | jq -r '"testnet4: height \(.blocks), headers \(.headers), progress \(.verificationprogress*100|floor)%"' || echo "testnet4: not responding"
  journalctl -u btcx-import --no-pager -n 3 -o cat 2>/dev/null | sed 's/^/  import: /'
fi
[[ -e /var/lib/bitcoin/.import-done ]] && echo "import: done"
if systemctl is-enabled btcx-miner >/dev/null 2>&1; then
  journalctl -u btcx-miner --no-pager -n 3 -o cat | sed 's/^/  miner: /'
fi
if systemctl is-enabled btcx-explorer >/dev/null 2>&1; then
  echo "explorer: $(curl -sS -m 5 http://127.0.0.1:3000/healthz 2>&1 | head -c 200)"
  echo "explorer api: $(curl -sS -m 10 http://127.0.0.1:3000/api 2>&1 | head -c 300)"
  journalctl -u btcx-explorer --no-pager -n 8 -o cat | sed 's/^/  explorer log: /'
  sudo -u btcx-explorer test -r /var/lib/bitcoin/btcxtest/.cookie && echo "  cookie readable by explorer" || echo "  cookie NOT readable by explorer"
  btcx-cli -rpcwallet=faucet getbalances 2>/dev/null | jq -r '"faucet: trusted \(.mine.trusted), immature \(.mine.immature)"'
fi
