# Add the btcxtest network and BIP 360 P2MR addresses with post-quantum signing

## What

* `Network.BTCXTEST`, the public test network for BIP 360: HRP `tbtcx`, its own signet
  genesis header (anchored at genesis until it completes a difficulty period),
  signet PoW limit `0x1e0377ae`, `isP2MREnforced()`.
* `P2MRAddress` / `ScriptType.P2MR` for witness v2 with a 32-byte program
  (address-only, modelled on P2A), and its input size for fee estimates.
* A `leafVersion` parameter for `hashForTaprootSignature` (the existing
  overloads keep using 0xc0).
* `com.sparrowwallet.drongo.p2mr`: single-key P2MR outputs with an ML-DSA key
  (leaf `<algorithm id || key> OP_CHECKSIGPQ`),
  ML-DSA key generation from a seed (BouncyCastle, already a dependency), a
  hash-only HD derivation from the wallet seed, and input signing.

## Why

BIP 360 (P2MR) removes Taproot's key path, so outputs expose no public key until
spent. btcxtest (a BIP 325 signet) enforces BIP 360 plus a
post-quantum `OP_CHECKSIGPQ` in tapscript leaf version 0xc2, so wallets can try
quantum-resistant outputs now. Coins have no value. Details:
https://github.com/yoniassia/Bitcoin2x (docs/btcx-pq-leaf.md, integrations/SPEC.md).

Nothing changes for existing networks. P2MR addresses on other networks parse
(they are valid BIP 350 addresses), but `isP2MREnforced()` is false there, so
the app can refuse to receive to them.

## Testing

* `P2MRTest`: keys and signatures against values pinned in the BTCX node's unit
  tests (signatures are byte-identical: deterministic ML-DSA), addresses,
  control blocks and sighashes against shared vectors, address parsing and
  script type detection, signing and re-parsing.
* All existing tests pass (657).
* End to end against a BTCX regtest node: fund a drongo-derived address, sign
  the spend with drongo, node accepts and mines it.

The Sparrow side (a wallet type for post-quantum keystores, UI) is a separate
discussion; this PR is the library part only.
