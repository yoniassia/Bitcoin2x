# BTCX Core

BTCX Core is Bitcoin Core v32.1 with three additions:

1. **BIP 360 Pay-to-Merkle-Root (P2MR)**, v0.12.1: SegWit version 2 outputs
   that commit only to a script tree Merkle root (`bc1z...` on mainnet,
   `tbtcx1z...` on btcxtest). There is no key path, so no public key is exposed
   while coins sit in the output.
2. **Post-quantum signatures in P2MR leaves**: leaf version 0xc2 adds
   `OP_CHECKSIGPQ` / `OP_CHECKSIGPQVERIFY` for ML-DSA-44, ML-DSA-87 (the
   CNSA 2.0 algorithm, used by default) and SLH-DSA-SHA2-128s.
   Spec: [doc/btcx/pq-leaf.md](doc/btcx/pq-leaf.md).
3. **btcxtest**, a public test network forked from Bitcoin testnet4 where both
   rules are active. Parameters: [doc/btcx/btcxtest.md](doc/btcx/btcxtest.md).

Both consensus changes are a soft fork: a buried deployment named `p2mr`. It is
active on btcxtest after the fork height and on regtest from block 0. It is
never active on Bitcoin mainnet, testnet3, testnet4 or signet, where BTCX Core
behaves like Bitcoin Core v32.1 (witness v2 outputs stay non-standard).

## Build

Same dependencies as Bitcoin Core v32.1 ([doc/build-unix.md](doc/build-unix.md),
[doc/build-osx.md](doc/build-osx.md), [doc/build-windows-msvc.md](doc/build-windows-msvc.md)).
The post-quantum code is vendored in `src/pqc/` and needs no extra libraries.

    cmake -B build -DENABLE_IPC=OFF -DWITH_ZMQ=OFF -DBUILD_GUI=OFF
    cmake --build build -j$(nproc)

This builds the upstream-named binaries plus `btcx*` names that point to them:

| BTCX name | Target |
|---|---|
| `btcxd` | `bitcoind` |
| `btcx-cli` | `bitcoin-cli` |
| `btcx-wallet` | `bitcoin-wallet` |
| `btcx-tx` | `bitcoin-tx` |
| `btcx-util` | `bitcoin-util` |
| `btcx-qt` | `bitcoin-qt` (with `-DBUILD_GUI=ON`) |
| `btcx` | `bitcoin` |

The upstream names are kept so that the whole upstream test suite runs
unchanged. The default data directory is `~/.btcx` (`%LOCALAPPDATA%\BTCX` on
Windows, `~/Library/Application Support/BTCX` on macOS).

## Test

    ctest --test-dir build -j$(nproc)                 # unit tests, including P2MR and pqc tests
    build/test/functional/test_runner.py -j$(nproc)    # functional tests
    build/test/functional/feature_btcx_p2mr.py         # just the BTCX end-to-end test

The same suites run on GitHub Actions for every pull request that touches `core/`
([`.github/workflows/btcx-ci.yml`](../.github/workflows/btcx-ci.yml)).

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

`decodescript`, `getrawtransaction` and `getblock` label P2MR outputs
`witness_v2_p2mr`, and the wallet can send to P2MR addresses like any other
bech32m address. The wallet does not yet hold post-quantum keys itself (keys
are passed to `signp2mrtransaction`); that is the next milestone.

## Where the changes are

| Area | Files |
|---|---|
| P2MR verification, 0xc2 leaves, PQ opcodes | `src/script/interpreter.{h,cpp}`, `src/script/script.{h,cpp}`, `src/script/script_error.{h,cpp}` |
| Post-quantum primitives (vendored, MIT) | `src/pqc/` |
| Deployment, chain parameters, fork-height difficulty | `src/consensus/params.h`, `src/deploymentinfo.cpp`, `src/kernel/chainparams.{h,cpp}`, `src/pow.cpp`, `src/validation.cpp` |
| btcxtest chain type | `src/util/chaintype.{h,cpp}`, `src/chainparams{,base}.cpp`, `src/common/args.cpp` |
| Policy and output types | `src/policy/policy.{h,cpp}`, `src/script/solver.{h,cpp}`, `src/addresstype.cpp` |
| RPC and wallet | `src/rpc/btcx.cpp`, `src/rpc/rawtransaction.cpp`, `src/wallet/*` |
| Tests | `src/test/p2mr_tests.cpp`, `src/test/pqc_tests.cpp`, `src/test/script_tests.cpp`, `test/functional/feature_btcx_p2mr.py` |
| Tools | `contrib/btcx/import-parent-blocks.py` |
| CI | `../.github/workflows/btcx-ci.yml` |

Everything else is upstream Bitcoin Core v32.1 (commit `f0de87f0`). Upstream's
own README is [README.md](README.md).
