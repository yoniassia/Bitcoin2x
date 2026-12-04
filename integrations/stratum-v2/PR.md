# Accept btcxtest (tbtcx) segwit addresses in coinbase_reward_script

## What

`CoinbaseRewardScript::from_descriptor` decodes `addr(tbtcx1…)` itself, since
rust-bitcoin only knows Bitcoin's HRPs. Any witness version is accepted,
including BIP 360 P2MR (v2). These outputs are marked not OK for mainnet. No
other behaviour changes.

## Why

btcxtest is a public test network for BIP 360 (Pay-to-Merkle-Root) with
post-quantum signatures, so miners can try quantum-resistant payout outputs
before any soft fork. Coins have no value. Node and spec:
https://github.com/yoniassia/Bitcoin2x

P2MR payouts already work with `raw(5220…)` or a regtest `addr(bcrt1z…)`; this
lets operators paste the address their wallet shows.

## Testing

* `fixed_vector_btcx_p2mr`: one P2MR output as a `tbtcx1z…` address (both
  cases), `bcrt1z…` and `raw()`, a btcxtest P2WPKH, and a bad checksum.
* End to end against a BTCX regtest `bitcoin-node`: the pool takes templates
  over IPC (Core 32 interface), the translator connects, a stratum v1 client
  mines a block paying a P2MR address through it, the node accepts the block,
  and the matured coinbase is spent.
