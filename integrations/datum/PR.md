# Accept btcxtest and BIP 360 P2MR pool addresses

`addr_2_output_script()` now accepts:

* `tbtcx1…` addresses, from btcxtest, the public BIP 360 test network
  (testnet4 history to height 163,295, then P2MR and post-quantum signatures,
  https://github.com/yoniassia/Bitcoin2x). Before, the `tb` prefix check chose
  the `tb` HRP and decoding failed.
* witness v2 programs of 32 bytes (BIP 360 Pay-to-Merkle-Root).

* regtest `bcrt1…` addresses, which matched the `bc` prefix and failed to
  decode.

Mainnet and testnet behaviour is unchanged. Tested with a standalone harness
around `addr_2_output_script()` (P2MR and v0 on btcxtest, plus existing tb1q and
bc1p vectors, and a 20-byte v2 program that must be rejected), and end to end: the gateway in
solo mode against a BTCX regtest node serves a job paying a P2MR address, the
solved block is accepted and its coinbase spent.

Note that this also lets a mainnet `bc1z…` (witness v2) pool address through,
which would be unspendable until a soft fork. If you prefer, I can gate v2 on
the tbtcx prefix only.
