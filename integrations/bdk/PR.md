# Proposal: BIP 360 (P2MR) outputs with post-quantum keys in BDK

*Suggested venue: a GitHub Discussion or issue on bitcoindevkit/bdk_wallet,
cross-posted to rust-bitcoin/rust-miniscript. Not a code PR yet.*

## Summary

BIP 360 proposes Pay-to-Merkle-Root (P2MR): witness version 2, Taproot-style
script trees with no key path. With a post-quantum signature check in a leaf it
gives outputs that stay safe against a quantum attacker. btcxtest is a public
test network (Bitcoin testnet4 history to height 163,295) that enforces BIP 360
plus an `OP_CHECKSIGPQ` leaf (ML-DSA, SLH-DSA). Spec and node:
https://github.com/yoniassia/Bitcoin2x

We wrote `btcx-p2mr`, a small crate on rust-bitcoin 0.32 that builds single-key
P2MR outputs, derives ML-DSA keys from a wallet seed and signs spends, plus an
example wallet on `bdk_chain::SpkTxOutIndex` and `bdk_bitcoind_rpc`. It is
tested end to end against a BTCX node, and its signatures are byte-identical to
the node's reference signer.

## What we would like to discuss

1. Whether BDK wants experimental, feature-gated support for P2MR keychains on
   test networks, ahead of any soft fork.
2. The descriptor shape (`p2mr({pk_pq(...), ...})`?) and whether that belongs
   in rust-miniscript first.
3. How a non-EC keychain fits `KeychainTxOutIndex` and the signer API (there are
   no xpubs; watch-only needs explicit public keys).
4. Fee estimation for 2.4 to 4.6 kB signatures.

Code: https://github.com/yoniassia/Bitcoin2x/tree/master/integrations/bdk/btcx-p2mr

Happy to turn any of this into PRs if the direction is welcome.
