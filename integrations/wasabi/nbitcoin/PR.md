# Add BIP 360 P2MR addresses and script-path signing, and the BTCX test networks

## What

* `Bech32Type.P2MR_ADDRESS` and `P2MRAddress`: witness v2 with a 32-byte
  program (`OP_2 <merkle root>`), parsed from bech32m addresses on networks that
  register an encoder for it. No existing network registers one, so nothing
  changes for Bitcoin, Litecoin and the other built-in networks.
* `P2MR`: BIP 360 tree helpers (leaf and branch hashes, root from a control
  block, scriptPubKey), the script-path signature hash (BIP 341 with an explicit
  leaf hash, through the existing `GetSignatureHashTaproot`), and the BTCX
  wallet profile's hash-only HD derivation and key-generation seed.
* `P2MRSingleKey`: the single-key template (an `OP_CHECKSIGPQ` leaf at leaf
  version 0xc2 plus a padding leaf), its address, control block, input size,
  and `SignInput`, which takes the post-quantum signer as a callback. NBitcoin
  gets no ML-DSA code; callers use BouncyCastle or .NET 10's `MLDsa`.
* `ShakeDigest` (SHAKE256) next to the existing Keccak/SHA-3 digests.
* `NBitcoin.Altcoins.BTCX`: btcxtest (`tbtcx`, magic `f3b758d2`, ports
  19777/19776) and its regtest. BTCX has no mainnet, so it is not in
  `AltNetworkSets.GetAll()`.

## Why

BIP 360 (P2MR) removes Taproot's key path, so outputs expose no public key until
spent. btcxtest is a public test network that enforces BIP 360 plus a
post-quantum `OP_CHECKSIGPQ` in leaf version 0xc2, so wallets can try
quantum-resistant outputs now. Coins have no value. Details:
https://github.com/yoniassia/Bitcoin2x (docs/btcx-pq-leaf.md, integrations/SPEC.md).

## Testing

* `P2MRTests`: HD seeds, key-generation seed, leaf, padding leaf, merkle root,
  scriptPubKey, control block, addresses and seven sighash cases against the
  shared vectors (integrations/vectors in yoniassia/Bitcoin2x); witness layout
  from `SignInput`; btcxtest addresses are rejected on Bitcoin testnet.
* All offline unit tests pass. Tests that download a Bitcoin Core binary were
  not run.
* End to end against a BTCX regtest node: fund an NBitcoin-derived ML-DSA-87
  address, sign the spend with `P2MRSingleKey.SignInput` (BouncyCastle as the
  signer), and the node accepts and mines it.

Wasabi itself (network option, receive and send, fees) is a separate PR on top
of this one.
