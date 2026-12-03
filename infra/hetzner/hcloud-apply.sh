#!/usr/bin/env bash
# Create (or find) the BTCX testnet servers on Hetzner Cloud. Idempotent: servers, firewalls and
# the SSH key that already exist are left as they are. Writes the inventory to $1 as lines of
# "name role-list ipv4".
#
# Needs: hcloud CLI, jq, HCLOUD_TOKEN, and the deploy key at $DEPLOY_KEY(.pub).
# Set PLAN_ONLY=1 to print prices and what would be created without creating anything.
set -euo pipefail
cd "$(dirname "$0")"
source ./testnet.conf
INVENTORY=${1:?usage: hcloud-apply.sh <inventory file>}
: "${DEPLOY_KEY:?}"
KEY_FP=$(ssh-keygen -l -E md5 -f "$DEPLOY_KEY.pub" | awk '{print $2}' | sed 's/^MD5://')
KEY_NAME="btcx-deploy-$(echo "$KEY_FP" | tr -d : | cut -c1-12)"

label_args=(--label "${LABEL}")

monthly_price() { # type location -> net EUR per month, or empty
  hcloud server-type describe "$1" -o json |
    jq -r --arg l "$2" '.prices[] | select(.location == $l) | .price_monthly.net' | head -1
}

existing=$(hcloud server list -l "$LABEL" -o json)
echo "Existing BTCX servers:"
echo "$existing" | jq -r '.[] | "  \(.name)  \(.server_type.name)  \(.location.name // .datacenter.location.name)  \(.public_net.ipv4.ip)  \(.status)"'

# Price check before anything is created.
total=0
missing=()
for entry in $SERVERS; do
  name=${entry%%:*}
  if echo "$existing" | jq -e --arg n "$name" '.[] | select(.name == $n)' >/dev/null; then
    t=$(echo "$existing" | jq -r --arg n "$name" '.[] | select(.name == $n) | .server_type.name')
    l=$(echo "$existing" | jq -r --arg n "$name" '.[] | select(.name == $n) | (.location.name // .datacenter.location.name)')
  else
    missing+=("$entry"); t=${SERVER_TYPES%% *}; l=${LOCATIONS%% *}
  fi
  p=$(monthly_price "$t" "$l"); p=${p:-0}
  echo "  $name: $t in $l, about EUR $(printf '%.2f' "$p")/month excl. VAT and IPv4"
  total=$(echo "$total + $p" | bc)
done
echo "Estimated total: EUR $(printf '%.2f' "$total")/month excl. VAT (plus about EUR 0.50 per IPv4 address)"
if (( $(echo "$total > $MAX_MONTHLY_EUR" | bc) )); then
  echo "::error::estimated cost EUR $total/month is above MAX_MONTHLY_EUR=$MAX_MONTHLY_EUR"; exit 1
fi
if [[ ${PLAN_ONLY:-0} == 1 ]]; then
  echo "Plan only: would create ${missing[*]:-nothing}"; exit 0
fi

# SSH key
if ! hcloud ssh-key describe "$KEY_NAME" >/dev/null 2>&1; then
  hcloud ssh-key create --name "$KEY_NAME" --public-key-from-file "$DEPLOY_KEY.pub" "${label_args[@]}"
fi

# Firewalls: every node accepts SSH and BTCX P2P; the explorer also accepts HTTP and HTTPS.
ensure_firewall() { # name rules-json
  if ! hcloud firewall describe "$1" >/dev/null 2>&1; then
    printf '%s' "$2" > "/tmp/$1.json"
    hcloud firewall create --name "$1" --rules-file "/tmp/$1.json" "${label_args[@]}"
  fi
}
rule() { printf '{"direction":"in","protocol":"tcp","port":"%s","source_ips":["0.0.0.0/0","::/0"],"description":"%s"}' "$1" "$2"; }
ensure_firewall btcx-node "[$(rule 22 ssh),$(rule 19777 btcx-p2p)]"
ensure_firewall btcx-web "[$(rule 80 http),$(rule 443 https)]"

for entry in "${missing[@]}"; do
  name=${entry%%:*}; roles=${entry#*:}
  fw=(--firewall btcx-node)
  [[ ,$roles, == *,explorer,* ]] && fw+=(--firewall btcx-web)
  created=0
  for t in $SERVER_TYPES; do
    for l in $LOCATIONS; do
      echo "Creating $name as $t in $l"
      if hcloud server create --name "$name" --type "$t" --location "$l" --image "$IMAGE" \
          --ssh-key "$KEY_NAME" "${fw[@]}" "${label_args[@]}" --label "roles=${roles//,/.}" \
          --user-data-from-file cloud-init.yaml; then
        created=1; break 2
      fi
    done
  done
  (( created )) || { echo "::error::could not create $name with any of: $SERVER_TYPES in $LOCATIONS"; exit 1; }
done

# Keep each server's roles label and firewalls in step with testnet.conf.
for entry in $SERVERS; do
  name=${entry%%:*}; roles=${entry#*:}
  hcloud server add-label --overwrite "$name" "roles=${roles//,/.}"
  if [[ ,$roles, == *,explorer,* ]]; then  # fails harmlessly when already applied
    hcloud firewall apply-to-resource btcx-web --type server --server "$name" 2>&1 | grep -v already || true
  fi
done

: > "$INVENTORY"
servers=$(hcloud server list -l "$LABEL" -o json)
for entry in $SERVERS; do
  name=${entry%%:*}; roles=${entry#*:}
  ip=$(echo "$servers" | jq -r --arg n "$name" '.[] | select(.name == $n) | .public_net.ipv4.ip')
  echo "$name $roles $ip" >> "$INVENTORY"
done
echo "Inventory:"; cat "$INVENTORY"
