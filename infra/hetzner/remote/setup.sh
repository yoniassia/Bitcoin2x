#!/usr/bin/env bash
# Install or update a BTCX testnet server. Run as root from /opt/btcx/src/remote after the deploy
# workflow has copied the repository files and binaries to /opt/btcx/src. Safe to run again.
#
# Usage: setup.sh <roles>     roles: comma-separated, from seed,miner,explorer
# Environment: PEERS         space-separated IPv4 addresses of the other BTCX nodes
#              MINER_ADDRESS address the miner pays to (miner role)
#              EXPLORER_HOSTS hostnames Caddy serves the explorer on (explorer role)
#              NODE_VERSION  Node.js version for the explorer
set -euo pipefail
ROLES=",${1:?usage: setup.sh <roles>},"
has() { [[ $ROLES == *",$1,"* ]]; }
SRC=/opt/btcx/src
DATA=/var/lib/bitcoin
export DEBIAN_FRONTEND=noninteractive

apt-get update -q
apt-get install -y -q --no-install-recommends libevent-2.1-7t64 libevent-pthreads-2.1-7t64 \
  libevent-extra-2.1-7t64 libsqlite3-0 python3 jq bc rsync ca-certificates curl xz-utils

id bitcoin >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin bitcoin
install -d -o bitcoin -g bitcoin -m 750 "$DATA"
install -d -m 755 /opt/btcx/bin /etc/bitcoin /etc/btcx

# Binaries: replace them only when they changed, then restart the nodes that use them.
changed=0
for b in bitcoind bitcoin-cli bitcoin-util; do
  [[ -e $SRC/bin/$b ]] || continue
  if ! cmp -s "$SRC/bin/$b" "/opt/btcx/bin/$b"; then
    install -m 755 "$SRC/bin/$b" "/opt/btcx/bin/$b.new" && mv "/opt/btcx/bin/$b.new" "/opt/btcx/bin/$b"
    changed=1
  fi
done
install -m 755 "$SRC/remote/btcx-cli" /usr/local/bin/btcx-cli
install -m 755 "$SRC/remote/t4-cli" /usr/local/bin/t4-cli

# RPC login for the explorer, kept across deploys.
if has explorer; then
  if [[ ! -s /etc/btcx/explorer-rpc ]]; then
    (umask 077; printf 'salt=%s\npassword=%s\n' "$(openssl rand -hex 16)" "$(openssl rand -hex 32)" > /etc/btcx/explorer-rpc)
  fi
  rpc_salt=$(sed -n 's/^salt=//p' /etc/btcx/explorer-rpc)
  rpc_password=$(sed -n 's/^password=//p' /etc/btcx/explorer-rpc)
  rpc_hmac=$(printf '%s' "$rpc_password" | openssl dgst -sha256 -hmac "$rpc_salt" -r | cut -d' ' -f1)
  EXPLORER_RPCAUTH="explorer:${rpc_salt}\$${rpc_hmac}"
fi

# Node configuration
{
  echo "# Written by infra/hetzner/remote/setup.sh. Local changes are overwritten on the next deploy."
  echo "[btcxtest]"
  echo "server=1"
  echo "listen=1"
  echo "rpcbind=127.0.0.1"
  echo "rpcallowip=127.0.0.1"
  echo "rpccookieperms=group"
  echo "dbcache=1500"
  echo "maxmempool=300"
  has explorer && echo "txindex=1"
  # A new chain has no fee estimates yet; without a fallback fee the faucet wallet cannot send.
  echo "fallbackfee=0.00002"
  # The other BTCX servers may download blocks even while this node is in initial block download.
  for p in ${PEERS:-}; do echo "addnode=$p:19777"; echo "whitelist=download@$p"; done
  # The explorer logs in with its own password; the cookie file stays private to the bitcoin user.
  if has explorer; then echo "rpcauth=$EXPLORER_RPCAUTH"; fi
} > /etc/bitcoin/bitcoin.conf.new
if ! cmp -s /etc/bitcoin/bitcoin.conf.new /etc/bitcoin/bitcoin.conf; then changed=1; fi
mv /etc/bitcoin/bitcoin.conf.new /etc/bitcoin/bitcoin.conf
chmod 644 /etc/bitcoin/bitcoin.conf

install -m 644 "$SRC/remote/systemd/bitcoind@.service" /etc/systemd/system/
install -m 644 "$SRC/remote/systemd/btcx-miner.service" "$SRC/remote/systemd/btcx-explorer.service" /etc/systemd/system/

# Relaunch (2026-12-04): btcxtest used to be a fork of testnet4 and is now a signet with its own
# genesis block. Remove the old chain (and the testnet4 import) once; the new chain is marked.
if [[ ! -e $DATA/btcxtest/.signet ]]; then
  systemctl disable --now btcx-miner btcx-explorer btcx-import.timer btcx-import.service bitcoind@testnet4 2>/dev/null || true
  systemctl stop bitcoind@btcxtest 2>/dev/null || true
  rm -f /etc/systemd/system/btcx-import.service /etc/systemd/system/btcx-import.timer "$DATA/.import-done"
  rm -rf "$DATA/btcxtest" "$DATA/testnet4"
  install -d -o bitcoin -g bitcoin -m 750 "$DATA/btcxtest"
  touch "$DATA/btcxtest/.signet"
  changed=1
  echo "removed the old testnet4-fork chain data"
fi
systemctl daemon-reload

systemctl enable bitcoind@btcxtest
if (( changed )); then systemctl restart bitcoind@btcxtest; else systemctl start bitcoind@btcxtest; fi
for _ in $(seq 60); do btcx-cli getblockchaininfo >/dev/null 2>&1 && break; sleep 2; done

if has miner; then
  # Block-signing wallet: this server's key (created once by signet-key.py) plus the other seed's
  # public key, as the 1-of-2 multisig in the chain's signet challenge. The key goes in on stdin.
  mypub=$(python3 -I "$SRC/remote/signet-key.py")
  challenge=$(btcx-cli getblockchaininfo | jq -r .signet_challenge)
  pk1=${challenge:4:66}; pk2=${challenge:72:66}
  wif=$(cat /etc/btcx/signet-key.wif)
  if [[ $mypub == "$pk1" ]]; then desc="multi(1,$wif,$pk2)"
  elif [[ $mypub == "$pk2" ]]; then desc="multi(1,$pk1,$wif)"
  else echo "this server's signing key $mypub is not in the signet challenge $challenge"; exit 1; fi
  if ! btcx-cli listwallets | jq -e 'index("signer")' >/dev/null; then
    btcx-cli loadwallet signer >/dev/null 2>&1 || btcx-cli -named createwallet wallet_name=signer blank=true load_on_startup=true >/dev/null
  fi
  if [[ $(btcx-cli -rpcwallet=signer listdescriptors | jq '.descriptors | length') == 0 ]]; then
    checksum=$(printf '%s\n' "$desc" | btcx-cli -stdin getdescriptorinfo | jq -r .checksum)
    printf '%s\n' "[{\"desc\":\"$desc#$checksum\",\"timestamp\":\"now\"}]" | btcx-cli -stdin -rpcwallet=signer importdescriptors | jq -e 'all(.[]; .success)' >/dev/null
    echo "block-signing wallet ready"
  fi
  unset wif desc

  if [[ -n ${MINER_ADDRESS:-} ]]; then
    echo "MINER_ADDRESS=$MINER_ADDRESS" > /etc/btcx/miner.env
    systemctl enable btcx-miner
    systemctl restart btcx-miner
  else
    echo "miner role but no MINER_ADDRESS yet; miner not started"
  fi
fi

if has explorer; then
  apt-get install -y -q --no-install-recommends caddy
  if [[ "$(/opt/node/bin/node --version 2>/dev/null)" != "v$NODE_VERSION" ]]; then
    tarball="node-v$NODE_VERSION-linux-x64.tar.xz"
    curl -fsSLO --output-dir /tmp "https://nodejs.org/dist/v$NODE_VERSION/$tarball"
    curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" | grep " $tarball\$" > /tmp/node.sha256
    (cd /tmp && sha256sum -c node.sha256)
    rm -rf /opt/node && mkdir -p /opt/node && tar -xJf "/tmp/$tarball" -C /opt/node --strip-components=1
  fi
  id btcx-explorer >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin -G bitcoin btcx-explorer
  install -d -o btcx-explorer -g btcx-explorer -m 750 /var/lib/btcx-explorer
  rsync -a --delete "$SRC/explorer/" /opt/btcx/explorer/
  # Rewritten on every deploy; only the faucet secret is kept.
  secret=$(sed -n 's/^BTCX_FAUCET_SECRET=//p' /etc/btcx/explorer.env 2>/dev/null || true)
  [[ -n $secret ]] || secret=$(openssl rand -hex 32)
  (
    umask 077
    cat > /etc/btcx/explorer.env <<ENV
BTCX_RPC_URL=http://127.0.0.1:19776
BTCX_RPC_USER=explorer
BTCX_RPC_PASSWORD=$rpc_password
BTCX_FAUCET_WALLET=faucet
BTCX_FAUCET_LOG=/var/lib/btcx-explorer/faucet-claims.jsonl
BTCX_FAUCET_FEE_RATE=2
BTCX_FAUCET_SECRET=$secret
BTCX_TRUST_PROXY=1
HOST=127.0.0.1
PORT=3000
ENV
  )
  chown root:btcx-explorer /etc/btcx/explorer.env; chmod 640 /etc/btcx/explorer.env
  # Faucet wallet, loaded at every start once created.
  for _ in $(seq 60); do btcx-cli getblockchaininfo >/dev/null 2>&1 && break; sleep 2; done
  if ! btcx-cli getblockchaininfo >/dev/null 2>&1; then
    echo "btcxtest node did not answer RPC:"
    systemctl status bitcoind@btcxtest --no-pager -n 30 || true
    tail -n 40 "$DATA/btcxtest/debug.log" 2>/dev/null || true
    exit 1
  fi
  if ! btcx-cli listwallets | jq -e 'index("faucet")' >/dev/null; then
    btcx-cli loadwallet faucet >/dev/null 2>&1 || btcx-cli -named createwallet wallet_name=faucet load_on_startup=true >/dev/null
  fi
  {
    echo "# Written by infra/hetzner/remote/setup.sh"
    echo "${EXPLORER_HOSTS// /, } {"
    echo "  encode gzip"
    echo "  reverse_proxy 127.0.0.1:3000"
    echo "}"
  } > /etc/caddy/Caddyfile
  systemctl enable btcx-explorer
  systemctl restart btcx-explorer
  systemctl reload caddy || systemctl restart caddy
fi
echo "setup done: roles ${ROLES//,/ }"
