# BDK (Bitcoin Dev Kit): P2MR post-quantum keychain

**Status: working library, tested end to end.** [`btcx-p2mr/`](btcx-p2mr/) is a
Rust crate on rust-bitcoin 0.32 (the version BDK 2.x uses) plus an example
wallet built on BDK's own chain crates. BDK itself is not patched: P2MR needs
descriptor support in rust-miniscript first, so the upstream step is a proposal
([PR.md](PR.md)), not a code PR.

| | |
|---|---|
| Upstream | [bitcoindevkit/bdk_wallet](https://github.com/bitcoindevkit/bdk_wallet) (MIT or Apache-2.0) |
| Crate | `btcx-p2mr` 0.1 (MIT or Apache-2.0), deps `bitcoin` 0.32, `fips204` 0.4, `sha3` 0.10 |
| Example | [`examples/bdk_p2mr_wallet.rs`](btcx-p2mr/examples/bdk_p2mr_wallet.rs): `bdk_chain::SpkTxOutIndex` + `bdk_bitcoind_rpc::Emitter` |
| Draft upstream text | [PR.md](PR.md) (a discussion/issue for bdk_wallet and rust-miniscript) |

## What the crate does

* btcxtest network constants, P2MR address encoding (`tbtcx1z…`, bech32m v2)
  and decoding of any segwit address on a given HRP;
* the single-key template of [../SPEC.md](../SPEC.md) (`SingleKeyP2mr`);
* ML-DSA-44/87 keys from a 32-byte seed and the BTCX/PQHD/v1 derivation;
* deterministic signing that is **byte-identical to the BTCX node**
  (checked against the signatures pinned in `core/src/test/pqc_tests.cpp`);
* the BIP 341/342 script-path sighash via rust-bitcoin's `SighashCache`, and
  witness construction (`sign_input`).

The example wallet syncs from a BTCX node over RPC, tracks the first 20
receive and change P2MR scripts, shows the balance and sends with fee and
change. CI funds two of its outputs on regtest, spends them in one
transaction and checks the change.

## Build and test

    cd integrations/bdk/btcx-p2mr
    cargo test --release
    cargo run --release --example bdk_p2mr_wallet -- --root-seed <hex> --network btcxtest \
        --rpc http://127.0.0.1:19776 --cookie ~/.bitcoin/btcxtest/.cookie address 0

## Path to BDK proper

1. rust-bitcoin: an `Address` that accepts a custom HRP (or a `KnownHrp` for
   btcxtest) and a `LeafVersion` constant for 0xc2. Today the crate encodes
   addresses with `bech32` directly.
2. rust-miniscript: a `p2mr(...)` descriptor with `pk_pq(...)` leaves.
3. BDK: a keychain whose keys are post-quantum, a signer for them, and fee
   estimation with the larger witness. Liana and other BDK wallets then follow.
