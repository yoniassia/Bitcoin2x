# BTCX node (`core/`)

`core/` is Bitcoin Core v32.1 with three additions:

1. **BIP 360 Pay-to-Merkle-Root (P2MR)**, v0.12.1: SegWit version 2 outputs
   that commit only to a script tree Merkle root (`bc1z...` on mainnet,
   `tbtcx1z...` on btcxtest). There is no key path, so no public key is exposed
   while coins sit in the output.
2. **Post-quantum signatures in P2MR leaves**: leaf version 0xc2 adds
   `OP_CHECKSIGPQ` / `OP_CHECKSIGPQVERIFY` for ML-DSA-44, ML-DSA-87 (the
   CNSA 2.0 algorithm, used by default) and SLH-DSA-SHA2-128s.
   Spec: [btcx-pq-leaf.md](btcx-pq-leaf.md).
3. **btcxtest**, a public test network (a signet of its own) where both
   rules are active. Parameters: [btcxtest.md](btcxtest.md).

Both consensus changes are a soft fork: a buried deployment named `p2mr`. It is
active on btcxtest from block 1 and on regtest from block 0. It is
never active on Bitcoin mainnet, testnet3, testnet4 or signet, where the node
behaves like Bitcoin Core v32.1 (witness v2 outputs stay non-standard).

Everything else is upstream Bitcoin Core, and the changes are kept to what the
soft fork, the test network and its RPCs need. The whole difference from
upstream is in [`patches/`](../patches/), with a summary of every changed file.

## Names and data directory

BTCX keeps Bitcoin Core's names, so that the diff stays small and the upstream
test suite runs unchanged: the binaries are
`bitcoind`, `bitcoin-cli`, `bitcoin-wallet`, `bitcoin-tx`, `bitcoin-util` and
`bitcoin-qt`, the configuration file is `bitcoin.conf`, and the data directory is
Bitcoin Core's (`~/.bitcoin` on Linux). btcxtest data goes into its own
subdirectory, `~/.bitcoin/btcxtest/`, the same way signet uses
`~/.bitcoin/signet/`, and settings for it go in a `[btcxtest]` section.

Run the binaries from the build directory, or install them under their own
prefix (`cmake --install build --prefix ~/btcx`), so they never replace a
Bitcoin Core installation you use for mainnet. Pass `-datadir` to keep BTCX
completely apart.

## Build

Same dependencies as Bitcoin Core v32.1 ([build-unix.md](../core/doc/build-unix.md),
[build-osx.md](../core/doc/build-osx.md), [build-windows-msvc.md](../core/doc/build-windows-msvc.md)).
The post-quantum code is vendored in `core/src/pqc/` and needs no extra libraries.

    cd core
    cmake -B build -DENABLE_IPC=OFF -DWITH_ZMQ=OFF -DBUILD_GUI=OFF
    cmake --build build -j$(nproc)
    build/bin/bitcoind -btcxtest -daemon
    build/bin/bitcoin-cli -btcxtest getblockchaininfo

## Test

From `core/`:

    ctest --test-dir build -j$(nproc)                 # unit tests, including P2MR and pqc tests
    build/test/functional/test_runner.py -j$(nproc)    # functional tests
    build/test/functional/feature_btcx_p2mr.py         # just the BTCX end-to-end test

GitHub Actions runs the unit tests, the BTCX tests and the closest upstream functional tests for every
pull request that touches `core/`, and the whole functional suite nightly
([`btcx-ci.yml`](../.github/workflows/btcx-ci.yml)).

`p2mr_tests` checks the 7 official BIP 360 construction vectors and every P2MR spend rule.
`pqc_tests` checks the post-quantum code against NIST ACVP vectors.

`feature_btcx_p2mr.py` covers post-quantum spends with every algorithm, mixed
Schnorr and post-quantum trees, hybrid leaves, every failure path, the BIP 360
depth-zero rule, and the soft-fork behaviour: a node without the rules accepts
a block that steals from a P2MR output, and a node with the rules rejects it.

## New RPCs (category `btcx`)

| RPC | What it does |
|---|---|
| `pqkeygen ( "algorithm" "seed" )` | Generates or derives a post-quantum key pair (`mldsa87` by default, `mldsa44`, `slhdsa128s`). |
| `createp2mraddress [leaves]` | Builds a P2MR address from post-quantum keys or raw leaf scripts and returns every leaf's control block. |
| `signp2mrtransaction "hex" n "leaf_script" "control_block" [keys] ( [prevtxs] "sighashtype" )` | Signs one P2MR input with post-quantum or Schnorr keys and adds the witness. |
| `p2mrupdatepsbt "psbt" [leaves]` | PSBT updater: records the leaf each P2MR input spends (and fills missing UTXOs). |
| `p2mrsignpsbt "psbt" [keys] ( "sighashtype" )` | PSBT signer: signs the recorded leaves with the given keys. Needs no UTXO set, so it runs offline. |
| `p2mrfinalizepsbt "psbt"` | PSBT finalizer: builds and checks the P2MR witnesses; returns the transaction when complete. |

`decodescript`, `getrawtransaction` and `getblock` label P2MR outputs
`witness_v2_p2mr`, and the wallet can send to P2MR addresses like any other
bech32m address. The wallet does not yet hold post-quantum keys itself (keys
are passed to `signp2mrtransaction` or `p2mrsignpsbt`); that is the next milestone.
The PSBT records are described in [btcx-pq-leaf.md](btcx-pq-leaf.md#psbt).

## Where the changes are

[`patches/README.md`](../patches/README.md) lists every file that differs from
Bitcoin Core v32.1 and why, and [`patches/`](../patches/) holds the diff itself.
Upstream's own README is [core/README.md](../core/README.md).
