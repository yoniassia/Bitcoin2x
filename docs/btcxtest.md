# btcxtest: the BTCX public test network

`btcxtest` is stage one of a proposed Bitcoin soft fork. It is a signet (BIP 325)
of its own with BIP 360 P2MR plus the BTCX post-quantum leaf (see
[btcx-pq-leaf.md](btcx-pq-leaf.md)) active from block 1. Wallets, exchanges,
custodians and pool software can integrate and test quantum-safe outputs on it
now, before the Bitcoin community has agreed on any soft fork.

Coins on btcxtest have no value, the same as testnet coins.

## Parameters

| | btcxtest |
|---|---|
| Command-line flag | `-btcxtest` (or `-chain=btcxtest`) |
| Kind | signet: every block carries a signature from a block-signing key |
| Block-signing challenge | 1-of-2 multisig over the keys of `btcx-seed1` and `btcx-seed2`: `512102acef62092c53321461f6dc4a4153901446d2cfa25d9271131f10f4843740a284210375652f3213e537faf30f61c6b3b2026f6cafb9b5267f1e881b3c425078e7143152ae` (`getblockchaininfo` shows it as `signet_challenge`) |
| Genesis block | own: `000003238ff124028657e0fe29fb5b1d5bcc151601b50b54ece72b8b774cade5` (4 December 2026) |
| Network magic | `f3 b7 58 d2` |
| P2P port | 19777 |
| RPC port | 19776 (19778 is the default Tor onion bind port, P2P + 1) |
| Bech32 prefix | `tbtcx` (P2MR: `tbtcx1z...`) |
| Base58 prefixes | testnet ones |
| Proof of work | signet minimum (`0x1e0377ae`), 10-minute blocks |
| P2MR + post-quantum leaf | active from height 1 |
| Data directory | `~/.bitcoin/btcxtest/` |
| DNS seeds | `seed.testnet.bitcoin2x.org`, `seed2.testnet.bitcoin2x.org` |

### Why a signet

btcxtest was first launched on 2026-12-03 as a fork of Bitcoin testnet4 at height 163,295. That
dragged in about 35 GB of testnet4 history, needed an import server, left the chain open to
anyone with more hash rate, and kept testnet4 transactions replayable. It was relaunched as a
signet on 2026-12-04, about 120 blocks in: a new node now needs well under 1 GB, nothing has to
be imported, and blocks can only come from the signing keys. Coins and addresses from the first
chain are gone.

The trade-off is that outside miners cannot add blocks to btcxtest. Pool and mining software is
tested against `getblocktemplate` on regtest, or on a private signet that anyone can mine
(`-signet -signetchallenge=51`).

### Replay protection

btcxtest has its own genesis block, so no transaction from another chain is valid on it.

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

The block explorer and faucet are at https://explorer.bitcoin2x.org (also
https://5-222-62-161.sslip.io). The servers are set up by `infra/hetzner/` (see its README).

## Block production

`btcx-seed1` mines and signs a block every 8 to 12 minutes with Bitcoin Core's
`contrib/signet/miner` (see `infra/hetzner/remote/miner.sh`). Each seed server keeps
its own signing key in `/etc/btcx/signet-key.wif`; either key satisfies the challenge,
so `btcx-seed2` can take over if `btcx-seed1` is lost.

## Using P2MR

    bitcoin-cli -btcxtest pqkeygen mldsa87
    bitcoin-cli -btcxtest createp2mraddress '[{"pubkey":"<pubkey hex>","algorithm":"mldsa87"}]'
    # send coins to the tbtcx1z... address, then build a spend with createrawtransaction
    bitcoin-cli -btcxtest signp2mrtransaction <hex> 0 <leaf script> <control block> \
        '[{"algorithm":"mldsa87","seed":"<seed hex>"}]' '[{"txid":...,"vout":...,"scriptPubKey":...,"amount":...}]'

Or with a PSBT, where the keys can stay on an offline machine:

    bitcoin-cli -btcxtest createpsbt '[{"txid":...,"vout":...}]' '[{"tbtcx1q...":0.999}]'
    bitcoin-cli -btcxtest p2mrupdatepsbt <psbt> '[{"input_index":0,"leaf_script":"<leaf script>","control_block":"<control block>"}]'
    bitcoin-cli -btcxtest p2mrsignpsbt <psbt> '[{"algorithm":"mldsa87","seed":"<seed hex>"}]'   # offline
    bitcoin-cli -btcxtest p2mrfinalizepsbt <psbt>                                             # returns the hex

The PSBT format is in [btcx-pq-leaf.md](btcx-pq-leaf.md#psbt).
See `help createp2mraddress` and `help signp2mrtransaction` for all fields, and
`core/test/functional/feature_btcx_p2mr.py` for complete examples.

## Regtest

On `-regtest` the `p2mr` deployment is active from height 0 (override with
`-testactivationheight=p2mr@<height>`). Regtest keeps the `bcrt` prefix so the
upstream test suite runs unchanged; P2MR regtest addresses are `bcrt1z...`.
