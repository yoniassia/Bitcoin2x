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
| `apply` | Creates missing servers, then installs the node release named by `NODE_RELEASE` in [`testnet.conf`](testnet.conf) (built by [`btcx-release.yml`](../../.github/workflows/btcx-release.yml)) on all of them. To deploy new node code, publish a release and bump `NODE_RELEASE`. |
| `status` | Prints each server's node height, peers, import progress, miner log, explorer health. |
| `verify` | Client test from outside: claims faucet coins over the public API for a new ML-DSA-87 P2MR address, spends them with a post-quantum signature, and checks the explorer reports it. |
| `rekey` | Installs the SSH key derived from the current token, through rescue mode. |
| `signet-keys` | Creates each server's block-signing key in `/etc/btcx/signet-key.wif` if it is missing (root only, never printed) and prints the public keys for the btcxtest signet challenge. |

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

`bitcoin2x.org` uses GoDaddy's nameservers (`ns19.domaincontrol.com`, `ns20.domaincontrol.com`), so
these records are added at GoDaddy, not at the web host or Hetzner:

| Type | Name | Value | TTL | Server |
|---|---|---|---|---|
| A | `explorer` | `5.222.62.161` | 1 hour | `btcx-seed2` (explorer and faucet) |
| A | `seed.testnet` | `178.105.98.246` | 1 hour | `btcx-seed1` |
| A | `seed2.testnet` | `5.222.62.161` | 1 hour | `btcx-seed2` |

The IPv4 addresses are printed by the `apply` and `status` tasks; they stay the same unless a server
is deleted and created again.

Steps at GoDaddy:

1. Sign in at [dcc.godaddy.com](https://dcc.godaddy.com) and open **My Products**, then **Domains**.
2. Next to `bitcoin2x.org`, choose **DNS** (or open the domain and choose **Manage DNS**).
3. Under **DNS Records**, choose **Add New Record**.
4. Type `A`, Name `explorer` (only the part before `.bitcoin2x.org`), Value `5.222.62.161`,
   TTL 1 Hour. Save.
5. Add the other two the same way, with Names `seed.testnet` and `seed2.testnet`.
6. Leave the existing records alone. The `@` A records (216.150.1.1 and 216.150.16.1) and any `www`
   record serve the website.

New records usually work within minutes; GoDaddy says up to 48 hours. To check:

    nslookup explorer.bitcoin2x.org          # should print 5.222.62.161
    curl -sI https://explorer.bitcoin2x.org/api

When `explorer.bitcoin2x.org` first resolves, Caddy on `btcx-seed2` gets its HTTPS certificate on the
first request, which takes a few seconds. Until then the explorer is reachable at
`https://5-222-62-161.sslip.io` (the explorer IPv4 with dashes), for which Caddy also has a
certificate. The website's explorer page tries `explorer.bitcoin2x.org` first and falls back to it.

The two `seed` names are DNS seeds in the node's chain parameters, so new nodes find the network
through them; until they resolve, nodes connect through the IP addresses in `docs/btcxtest.md`.

## Removing the network

    hcloud server delete btcx-seed1 btcx-seed2
    hcloud firewall delete btcx-node btcx-web

Or delete the whole Hetzner project.
