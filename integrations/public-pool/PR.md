# Support NETWORK=btcxtest, the BIP 360 (P2MR) test network

## What

`NETWORK=btcxtest` runs public-pool against a BTCX node. btcxtest shares
Bitcoin testnet4's history up to height 163,295 and then enforces BIP 360
(Pay-to-Merkle-Root, witness v2) plus post-quantum signatures, so miners can
try quantum-resistant payout addresses before any soft fork. Coins have no
value. Node and spec: https://github.com/yoniassia/Bitcoin2x

* `src/models/btcx.ts`: the bitcoinjs-lib network (testnet prefixes, bech32 `tbtcx`)
  and helpers.
* Payout address validation and coinbase scripts use `bitcoinjs.address.toOutputScript`
  on btcxtest, since `bitcoin-address-validation` does not know the prefix. This also
  covers P2MR (`tbtcx1z…`).
* On regtest, P2MR payout addresses (`bcrt1z…`) are accepted too, for testing
  against a local BTCX node. No change for mainnet or testnet.

## Testing

`src/models/btcx.spec.ts` (address handling, validator, a coinbase paying a P2MR
script). Existing `MiningJob` specs pass. End to end against a BTCX regtest
node: a block from public-pool's job paying a P2MR address is accepted, and the
matured coinbase is spent.
