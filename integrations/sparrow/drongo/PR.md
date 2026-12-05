# BIP 360 P2MR support: btcxtest network, post-quantum addresses and wallets

**Draft, test networks only.** For review and discussion, not for merging
while BIP 360 is a proposal and the post-quantum leaf (`OP_CHECKSIGPQ`, leaf
version 0xc2) exists only on the BTCX test network. Two commits.

## 1. The btcxtest network and BIP 360 P2MR addresses

* `Network.BTCXTEST`, the public test network for BIP 360: HRP `tbtcx`, its own signet
  genesis header (anchored at genesis until it completes a difficulty period),
  signet PoW limit `0x1e0377ae`, `isP2MREnforced()`.
* `P2MRAddress` / `ScriptType.P2MR` for witness v2 with a 32-byte program
  (address-only, modelled on P2A), and its input size for fee estimates.
* A `leafVersion` parameter for `hashForTaprootSignature` (the existing
  overloads keep using 0xc0).
* `com.sparrowwallet.drongo.p2mr`: single-key P2MR outputs with an ML-DSA key
  (leaf `<algorithm id || key> OP_CHECKSIGPQ`), ML-DSA key generation from a
  seed (BouncyCastle, already a dependency), a hash-only HD derivation from the
  wallet seed, and input signing.

## 2. P2MR wallets

* `PQKey`: SLH-DSA-SHA2-128s (algorithm ID 0x03) next to ML-DSA-44/87. Keys
  and deterministic signatures are byte-identical to the BTCX node.
* `P2MR`: the hybrid leaf `<xonly> OP_CHECKSIGVERIFY <id || pq key> OP_CHECKSIGPQ`
  (coins stay safe if either secp256k1 or the post-quantum scheme breaks); its
  Schnorr key is the keystore's BIP 32 key at the address path.
* `P2MRScheme`: the six wallet schemes and their exact witness and input sizes,
  used for fee estimation (`Wallet.getInputWeightUnits`, dummy inputs).
* `P2MRPSBT`: the BTCX proprietary PSBT input records (identifier `btcx`)
  that the node's `p2mrupdatepsbt` / `p2mrsignpsbt` / `p2mrfinalizepsbt`
  write and read, so wallet PSBTs (v0 or v2) can be signed by the node and the
  other way round. They are kept when xpubs are left out of an export.
* `P2MRWallet` and small `Wallet` hooks: addresses, signing, finalizing and
  validation for single key P2MR wallets with a seed. Post-quantum keys have
  no public derivation, so each address node keeps its post-quantum public key
  (`WalletNode.getP2MRPublicKey()`) and the wallet derives an address pool
  whenever the seed is decrypted; `fillToIndex` never makes up addresses
  beyond it.
* PSBTs accept P2MR witness UTXOs (still refused next to silent payment
  outputs, per BIP 375), default P2MR inputs to `SIGHASH_DEFAULT`, count BTCX
  signature records in `isSigned()`, and `Script.getToAddresses()` resolves
  P2MR outputs.
* `ScriptType.P2MR` is offered for single signature wallets only where
  `Network.isP2MRAvailable()` (btcxtest, and regtest for a local BTCX node).

## Why

BIP 360 (P2MR) removes Taproot's key path, so outputs expose no public key until
spent. btcxtest (a BIP 325 signet) enforces BIP 360 plus a post-quantum
`OP_CHECKSIGPQ` in tapscript leaf version 0xc2, so wallets can try
quantum-resistant outputs now. Coins have no value. Details:
https://github.com/yoniassia/Bitcoin2x (docs/btcx-pq-leaf.md, integrations/SPEC.md).

Nothing changes for existing networks. P2MR addresses on other networks parse
(they are valid BIP 350 addresses), but P2MR wallets cannot be created there.

## Testing

* `P2MRTest` (5): keys and signatures against values pinned in the BTCX node's
  unit tests, addresses, control blocks and sighashes against shared vectors.
* `P2MRWalletTest` (8): SLH-DSA against the node's pinned vector, scheme sizes,
  wallet addresses for every scheme against the reference implementation, the
  address pool with an encrypted seed, PSBT v2/v0 create, sign, finalize and
  extract (also after export without xpubs), leaf key parsing.
* All 665 tests pass.
* End to end against a BTCX regtest node, for all six schemes: the wallet's
  address matches the reference; the node funds it; the wallet's PSBT (v2, and
  its v0 export) is signed and finalized by the node; the wallet signs a PSBT v2
  from the node's `createpsbt`; the wallet's own spend is mined with a fee that
  matches its vsize.
