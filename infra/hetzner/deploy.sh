#!/usr/bin/env bash
# Copy the node binaries and scripts to every server in the inventory and run remote/setup.sh.
# The explorer goes first, so that the miner can be pointed at the faucet wallet's address.
set -euo pipefail
cd "$(dirname "$0")/../.."
source infra/hetzner/testnet.conf
source infra/hetzner/ssh.sh
INVENTORY=${1:?usage: deploy.sh <inventory file>}

push_files() { # ip
  remote "$1" 'cloud-init status --wait >/dev/null 2>&1 || true; mkdir -p /opt/btcx/src/core/contrib/signet /opt/btcx/src/core/test/functional; command -v rsync >/dev/null || (apt-get update -q && apt-get install -y -q rsync)'
  rsync -az --delete -e "ssh ${SSH_OPTS[*]}" dist/bin/ "root@$1:/opt/btcx/src/bin/"
  rsync -az --delete -e "ssh ${SSH_OPTS[*]}" infra/hetzner/remote/ "root@$1:/opt/btcx/src/remote/"
  rsync -az --delete -e "ssh ${SSH_OPTS[*]}" --exclude test/ --exclude data/ explorer/ "root@$1:/opt/btcx/src/explorer/"
  # The signet miner (Bitcoin Core's contrib/signet/miner) and the test framework modules it imports.
  rsync -az -e "ssh ${SSH_OPTS[*]}" core/contrib/signet/miner "root@$1:/opt/btcx/src/core/contrib/signet/"
  rsync -az --delete -e "ssh ${SSH_OPTS[*]}" --exclude __pycache__ core/test/functional/test_framework/ "root@$1:/opt/btcx/src/core/test/functional/test_framework/"
}

mapfile -t lines < <(awk '$2 ~ /explorer/ {print; next} {rest = rest $0 "\n"} END {printf "%s", rest}' "$INVENTORY")
all_ips=$(awk '{print $3}' "$INVENTORY")
miner_address=""
for line in "${lines[@]}"; do
  read -r name roles ip <<< "$line"
  echo "::group::$name ($roles) at $ip"
  wait_ssh "$ip"
  push_files "$ip"
  peers=$(echo "$all_ips" | grep -vx "$ip" | tr '\n' ' ')
  hosts="$EXPLORER_HOST ${ip//./-}.sslip.io"
  remote "$ip" "PEERS='$peers' MINER_ADDRESS='$miner_address' EXPLORER_HOSTS='$hosts' NODE_VERSION='$NODE_VERSION' /opt/btcx/src/remote/setup.sh '$roles'"
  if [[ ,$roles, == *,explorer,* ]]; then
    # One fixed miner address, labelled so the next deploy finds it again.
    miner_address=$(remote "$ip" 'if a=$(btcx-cli -rpcwallet=faucet getaddressesbylabel miner 2>/dev/null); then echo "$a" | jq -r "keys[0]"; else btcx-cli -rpcwallet=faucet getnewaddress miner bech32; fi')
    [[ $miner_address == tbtcx1* ]] || { echo "::error::bad miner address '$miner_address'"; exit 1; }
    echo "miner pays to the faucet wallet: $miner_address"
    echo "explorer: https://${ip//./-}.sslip.io (and https://$EXPLORER_HOST once its DNS record exists)"
  fi
  echo "::endgroup::"
done
