# BTCX testnet on Hetzner Cloud

Scripts that create and run the live `btcxtest` network: two Ubuntu 24.04 servers on Hetzner
Cloud, managed from GitHub Actions (`.github/workflows/btcx-testnet.yml`).

| Server | Roles | What runs there |
|---|---|---|
| `btcx-seed1` | seed, import, miner | BTCX node; a testnet4 node until the shared history is copied; CPU miner |
| `btcx-seed2` | seed, explorer | BTCX node with `-txindex`, explorer and faucet, Caddy for HTTPS |

Server types, locations, names and the cost limit are in [`testnet.conf`](testnet.conf).
At Hetzner's prices from June 2026, two CX33 servers cost about EUR 18 a month before VAT,
including their IPv4 addresses.

## Setup

1. In the Hetzner Console create a project (for example `btcx-testnet`), then an API token under
   Security, API tokens, with read and write access. A token only reaches its own project.
2. Add it to this repository as the Actions secret `HCLOUD_TOKEN`.
3. Run the **BTCX testnet (Hetzner)** workflow with task `apply`, either from the Actions tab or by
   committing `apply` to [`task`](task).

The workflow derives an SSH key from the token (see [`derive-ssh-key.py`](derive-ssh-key.py)), so
it needs no other secret. After rotating the token, run the task `rekey` once: it boots each
server into Hetzner's rescue system with the new key and adds the key to the server.

## Tasks

| Task | Does |
|---|---|
| `plan` | Shows prices, existing servers and the testnet4 tip. Changes nothing. |
| `apply` | Builds `bitcoind` and `bitcoin-cli`, creates missing servers, installs or updates all of them. |
| `status` | Prints each server's node height, peers, import progress, miner log, explorer health. |
| `verify` | Client test from outside: claims faucet coins over the public API for a new ML-DSA-87 P2MR address, spends them with a post-quantum signature, and checks the explorer reports it. |
| `rekey` | Installs the SSH key derived from the current token, through rescue mode. |

## Launch sequence

1. `btcx-seed1` syncs testnet4 (about 31 GB, a few hours).
2. `btcx-import.timer` copies testnet4 blocks up to the fork height into the BTCX node with
   [`contrib/import-parent-blocks.py`](../../contrib/import-parent-blocks.py), checks that the fork
   block hashes match, then stops the testnet4 node and deletes its data.
3. `btcx-miner` mines the first 110 BTCX blocks back to back, so the faucet has mature coins, and then one block every 8 to 12 minutes, paid to the
   faucet wallet on `btcx-seed2`. Coinbase coins mature after 100 blocks.
4. The other nodes download the history from `btcx-seed1` over the BTCX P2P network.

## On a server

    btcx-cli getblockchaininfo          # bitcoin-cli -btcxtest as the bitcoin user
    t4-cli getblockchaininfo            # testnet4 node, import server only
    journalctl -u btcx-import -u btcx-miner -u btcx-explorer -f
    /opt/btcx/src/remote/status.sh

Node data lives in `/var/lib/bitcoin`, configuration in `/etc/bitcoin/bitcoin.conf` (written by
[`remote/setup.sh`](remote/setup.sh) on every deploy). The servers accept SSH only with keys and
expose only port 19777 (BTCX P2P), plus 80 and 443 on the explorer. RPC listens on localhost only.

## DNS

Point these A records at the servers' IPv4 addresses (printed by `apply` and `status`):

| Name | Server |
|---|---|
| `seed.testnet.bitcoin2x.org` | `btcx-seed1` |
| `seed2.testnet.bitcoin2x.org` | `btcx-seed2` |
| `explorer.bitcoin2x.org` | `btcx-seed2` |

Until `explorer.bitcoin2x.org` resolves, the explorer is reachable at
`https://<explorer IPv4 with dashes>.sslip.io`, for which Caddy also gets a certificate.

## Removing the network

    hcloud server delete btcx-seed1 btcx-seed2
    hcloud firewall delete btcx-node btcx-web

Or delete the whole Hetzner project.
