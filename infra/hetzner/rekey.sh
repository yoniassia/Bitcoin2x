#!/usr/bin/env bash
# After HCLOUD_TOKEN is rotated the derived SSH key changes. Boot each server once into Hetzner's
# rescue system with the new key, add the key to the installed system, and boot it again.
set -euo pipefail
cd "$(dirname "$0")"
source ./testnet.conf
source ./ssh.sh
INVENTORY=${1:?usage: rekey.sh <inventory file>}
KEY_FP=$(ssh-keygen -l -E md5 -f "$DEPLOY_KEY.pub" | awk '{print $2}' | sed 's/^MD5://')
KEY_NAME="btcx-deploy-$(echo "$KEY_FP" | tr -d : | cut -c1-12)"
hcloud ssh-key describe "$KEY_NAME" >/dev/null 2>&1 ||
  hcloud ssh-key create --name "$KEY_NAME" --public-key-from-file "$DEPLOY_KEY.pub" --label "$LABEL"
pub=$(cat "$DEPLOY_KEY.pub")
while read -r name roles ip; do
  if remote "$ip" true 2>/dev/null; then echo "$name: key already works"; continue; fi
  echo "$name: rescue boot"
  hcloud server enable-rescue --ssh-key "$KEY_NAME" "$name"
  hcloud server reboot "$name"
  sleep 30; rm -f "${RUNNER_TEMP:-/tmp}/known_hosts"; wait_ssh "$ip"
  remote "$ip" "mount /dev/sda1 /mnt && mkdir -p /mnt/root/.ssh && echo '$pub' >> /mnt/root/.ssh/authorized_keys && umount /mnt && reboot" || true
  sleep 30; rm -f "${RUNNER_TEMP:-/tmp}/known_hosts"; wait_ssh "$ip"
  echo "$name: rekeyed"
done < "$INVENTORY"
