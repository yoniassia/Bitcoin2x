# Run a BTCX testnet node

Any Ubuntu 22.04 or 24.04 server can run a `btcxtest` node, on x86-64 or ARM64. One script
([`contrib/install-node.sh`](../contrib/install-node.sh)) downloads the release binaries from
[GitHub releases](https://github.com/yoniassia/Bitcoin2x/releases), checks them against the release's
`SHA256SUMS`, installs them as the systemd service `bitcoind@btcxtest`, opens the P2P port and connects to the seed
nodes. Running it again updates the node and keeps the chain data and any settings you added.

## What the server needs

| | Minimum | Comfortable |
|---|---|---|
| CPU | 1 vCPU | 2 or more |
| Memory | 1 GB (the script adds swap below 3 GB) | 4 GB |
| Disk | 15 GB with `BTCX_PRUNE=2000` | 60 GB for the full chain (about 35 GB today) |
| Network | TCP 19777 open inbound | |

A full (unpruned) node also serves the history to new nodes, which is what the network needs most.

## Install

    curl -fsSL https://raw.githubusercontent.com/yoniassia/Bitcoin2x/master/contrib/install-node.sh | sudo bash

Options go in front of `bash`, for example `sudo BTCX_PRUNE=2000 bash`:

| Variable | Default | Meaning |
|---|---|---|
| `BTCX_RELEASE` | latest release | release tag to install, for example `btcx-v0.1.0` |
| `BTCX_BUILD` | `0` | `1` builds from source instead (20 to 60 minutes; needs about 1.5 GB of memory per job) |
| `BTCX_REF` | `master` | branch or tag to build with `BTCX_BUILD=1` |
| `BTCX_PRUNE` | unset (full chain) | keep only this many MB of blocks (550 or more) |
| `BTCX_TXINDEX` | `0` | `1` keeps a transaction index, for an explorer |
| `BTCX_OPEN_PORT` | `1` | `0` leaves ufw and iptables alone |

Then check it:

    btcx-cli getblockchaininfo     # blocks rises to the tip shown at https://explorer.bitcoin2x.org
    btcx-cli getconnectioncount    # 2 or more once the seeds are reached
    btcx-cli getpeerinfo | jq -r '.[].addr'

The seed nodes are `seed.testnet.bitcoin2x.org` (178.105.98.246) and `seed2.testnet.bitcoin2x.org`
(5.222.62.161), both on port 19777. Your own settings go after the `# --- local settings ---` line
in `/etc/bitcoin/bitcoin.conf`, where the script keeps them on the next run.

To check that others can reach your node, run from another machine `nc -vz <your IP> 19777`, or
look for `inbound` peers in `btcx-cli getpeerinfo` after a while.

## Oracle Cloud (Always Free)

Oracle's Always Free tier includes Arm (Ampere A1) servers. Since June 2026 the free allowance is
2 OCPUs and 12 GB of memory in total, and 200 GB of block storage for all boot and block volumes.
Free servers must be in your home region, and Oracle may reclaim one that stays idle for a week
(CPU, network and memory all under 20%); a syncing and serving node is normally above that.

1. **Create the server.** In the Oracle Cloud console open Compute, Instances, Create instance.
   - Image: Canonical Ubuntu 24.04 (the "aarch64" build is picked for Arm shapes).
   - Shape: Change shape, Ampere, `VM.Standard.A1.Flex`, 2 OCPUs and 12 GB memory (or 1 OCPU and
     6 GB, to keep half the allowance for a second server).
   - Networking: create a new virtual cloud network with a public subnet, and keep "Assign a public
     IPv4 address" on.
   - SSH keys: upload your public key, or download the generated private key.
   - Boot volume: tick "Specify a custom boot volume size" and enter 100 GB.
   - If you see "Out of host capacity", try another availability domain or try again later.
2. **Open port 19777 in Oracle's firewall.** Open the instance, then its subnet, then the security
   list (usually "Default Security List for vcn-..."). Add an ingress rule: source CIDR
   `0.0.0.0/0`, IP protocol TCP, destination port range `19777`. If the subnet uses a network
   security group instead, add the same rule there.
3. **Log in:** `ssh ubuntu@<public IP>` (add `-i <downloaded key>` if Oracle generated the key).
4. **Install:**

       curl -fsSL https://raw.githubusercontent.com/yoniassia/Bitcoin2x/master/contrib/install-node.sh | sudo bash

   Oracle's Ubuntu images also block ports inside the server with iptables rules. The script adds
   an accept rule for 19777 before Oracle's reject rule and saves it, so it survives reboots. To
   check: `sudo iptables -L INPUT -n --line-numbers` shows the 19777 rule above the `REJECT` line.
5. **Watch it sync:** `btcx-cli getblockchaininfo`. On 2 OCPUs the build takes about 40 minutes
   and the sync another hour or two.

## Other simple clouds

All three below work the same way: create an Ubuntu 24.04 server with SSH key login, allow TCP
19777 in the provider's firewall if you use one, then run the install command. Prices are their
list prices for the plans named, and change over time.

- **Hetzner Cloud** (what the seeds run on). CX23 or CAX11 (Arm), 2 vCPU, 4 GB, 40 GB disk, a few
  euros a month. Firewalls: add an inbound TCP 19777 rule, or attach no firewall.
- **DigitalOcean.** A Basic Droplet with 2 GB memory and 50 GB disk. Cloud Firewalls are off
  unless you create one; if you do, add inbound TCP 19777.
- **Vultr.** A Cloud Compute (Regular Performance) server with 2 GB memory and 55 GB disk. Vultr's
  Ubuntu images turn ufw on, and the script opens 19777 in ufw for you.
- **Akamai (Linode).** A Shared CPU Linode 2 GB with 50 GB disk. Cloud Firewall is optional; if
  you attach one, add inbound TCP 19777.

On any of them a 1 GB plan also works with `BTCX_PRUNE=2000`; the script adds swap for the build.

## Vercel, Cloudflare and other serverless platforms

A node can't run on Vercel or Cloudflare (Workers, Pages, or Containers). A node is a long-running
process that keeps a 35 GB database on disk and accepts inbound TCP connections on port 19777.
Serverless functions stop after seconds or minutes, have no lasting disk, and only answer HTTP.
Cloudflare Containers also lose their disk when they stop and don't take raw inbound TCP. These
platforms suit the website and an explorer front end, which is how `bitcoin2x.org` is served,
but the node itself needs a virtual server such as the ones above.

## Updating and removing

Update to the latest code: run the install command again. Remove everything:

    sudo systemctl disable --now bitcoind@btcxtest
    sudo rm -rf /var/lib/bitcoin /opt/btcx /etc/bitcoin /etc/systemd/system/bitcoind@.service /usr/local/bin/btcx-cli
    sudo userdel bitcoin
