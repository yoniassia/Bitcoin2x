# btcxtest: the BTCX public test network

`btcxtest` is stage one of a proposed Bitcoin soft fork. It is a test network
that shares Bitcoin testnet4's history and then turns on BIP 360 P2MR plus the
BTCX post-quantum leaf (see [btcx-pq-leaf.md](btcx-pq-leaf.md)). Miners, wallets,
exchanges and custodians can integrate and test quantum-safe outputs on it now,
before the Bitcoin community has agreed on any soft fork.

Coins on btcxtest have no value, the same as testnet coins.

## Parameters

| | btcxtest | testnet4 (parent) |
|---|---|---|
| Command-line flag | `-btcxtest` (or `-chain=btcxtest`) | `-testnet4` |
| Genesis block | testnet4 genesis | same |
| Last shared block | height 163,295 | |
| First BTCX block | height 163,296 | |
| Network magic | `f3 b7 58 d2` | `1c 16 3f 28` |
| P2P port | 19777 | 48333 |
| RPC port | 19776 (19778 is the default Tor onion bind port, P2P + 1) | 48332 |
| Bech32 prefix | `tbtcx` (P2MR: `tbtcx1z...`) | `tb` |
| Base58 prefixes | testnet ones | same |
| Proof-of-work limit | `0x1e00ffff` after the fork | `0x1d00ffff` |
| BIP 94 rules (timewarp fix, 20-minute rule) | kept | yes |
| P2MR + post-quantum leaf | active from height 163,296 | no |
| Data directory | `~/.bitcoin/btcxtest/` | `~/.bitcoin/testnet4/` |
| DNS seeds | `seed.testnet.bitcoin2x.org`, `seed2.testnet.bitcoin2x.org` | |

The fork height must be one less than a multiple of 2016 so that the first
BTCX block starts a difficulty period. It was fixed at launch on 2026-12-03 to
the most recent such height below the testnet4 tip (164,641 that day), so that
BTCX keeps testnet4's coins and history up to then. The testnet4 block at
height 163,295 is the last block both chains share.

### Difficulty at the fork

Testnet4's real hash rate will not follow BTCX. The first BTCX block is
therefore mined at the new, 256 times lower proof-of-work limit, and normal
retargeting takes over from there. Up to the fork height the testnet4 limit
still applies, so the shared history validates exactly as on testnet4.

### Replay protection

Not implemented yet. A testnet4 transaction that spends only pre-fork coins is
also valid on btcxtest. This is acceptable for a test network but must be
solved (for example with a sighash change or a required marker output) before
any value-bearing split. On Bitcoin mainnet the intended path is a soft fork,
where no split and therefore no replay problem exists.

## Running a node

To set up a server (Oracle Cloud Always Free, Hetzner, DigitalOcean, Vultr, Linode) with one
command, see [run-a-node.md](run-a-node.md). By hand:

    bitcoind -btcxtest -daemon
    bitcoin-cli -btcxtest getblockchaininfo

A new node finds peers through the DNS seeds `seed.testnet.bitcoin2x.org` and
`seed2.testnet.bitcoin2x.org`. The public BTCX seed nodes are:

| Seed node | Address | Location |
|---|---|---|
| btcx-seed1 | `178.105.98.246:19777` | Nuremberg, Germany |
| btcx-seed2 | `5.222.62.161:19777` | Helsinki, Finland |

To connect to them directly, add them to `bitcoin.conf`:

    [btcxtest]
    addnode=178.105.98.246:19777
    addnode=5.222.62.161:19777

The seed nodes serve the whole chain, including the shared testnet4 history, so a
new node syncs from them like any Bitcoin node. The block explorer and faucet are
at https://explorer.bitcoin2x.org (also https://5-222-62-161.sslip.io). The servers
are set up by `infra/hetzner/` (see its README).

BTCX nodes use their own magic from block 0, so they never connect to testnet4
nodes and cannot download the shared history from them. To build a seed node
from scratch, import the history from a synced testnet4 node instead:

    bitcoind -testnet4 -server -rpcuser=t4 -rpcpassword=...
    bitcoind -btcxtest -server -rpcuser=btcx -rpcpassword=...
    contrib/import-parent-blocks.py \
        --source http://t4:PASS@127.0.0.1:48332 \
        --dest http://btcx:PASS@127.0.0.1:19776

Each block is fully validated by the BTCX node.

## Mining

    bitcoin-cli -btcxtest createwallet miner
    bitcoin-cli -btcxtest -rpcwallet=miner getnewaddress
    bitcoin-cli -btcxtest generatetoaddress 1 <address>   # CPU mining, small difficulty only

For real mining, use any `getblocktemplate` pool or miner pointed at the BTCX node's
RPC port. Templates include P2MR spends once they are in the mempool.

## Using P2MR

    bitcoin-cli -btcxtest pqkeygen mldsa87
    bitcoin-cli -btcxtest createp2mraddress '[{"pubkey":"<pubkey hex>","algorithm":"mldsa87"}]'
    # send coins to the tbtcx1z... address, then build a spend with createrawtransaction
    bitcoin-cli -btcxtest signp2mrtransaction <hex> 0 <leaf script> <control block> \
        '[{"algorithm":"mldsa87","seed":"<seed hex>"}]' '[{"txid":...,"vout":...,"scriptPubKey":...,"amount":...}]'

See `help createp2mraddress` and `help signp2mrtransaction` for all fields, and
`core/test/functional/feature_btcx_p2mr.py` for complete examples.

## Regtest

On `-regtest` the `p2mr` deployment is active from height 0 (override with
`-testactivationheight=p2mr@<height>`). Regtest keeps the `bcrt` prefix so the
upstream test suite runs unchanged; P2MR regtest addresses are `bcrt1z...`.
