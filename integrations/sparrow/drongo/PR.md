# BIP 360 P2MR support: btcxtest network, post-quantum addresses and wallets

**Draft for [sparrowwallet/drongo](https://github.com/sparrowwallet/drongo), test networks only.**
Two commits on `master` at `aa75a9b`. For review and discussion, not for merging while BIP 360 is
a proposal and the post-quantum leaf exists only on the BTCX test network.

## Motivation

BIP 360 (Pay-to-Merkle-Root, witness v2) removes Taproot's key path, so a coin exposes no public
key until it is spent: coins at rest are safe from a future quantum computer. Spending still needs
a signature a quantum computer cannot forge. The BTCX test network (`btcxtest`, a BIP 325 signet
with its own genesis block) enforces BIP 360 from block 1 and adds `OP_CHECKSIGPQ` in tapscript
leaf version `0xc2`, verifying NIST post-quantum signatures: ML-DSA-44 and ML-DSA-87 (FIPS 204)
and SLH-DSA-SHA2-128s (FIPS 205). This lets a wallet lock coins to a post-quantum key, optionally
together with a Schnorr key, and spend them today on coins without value. `OP_CHECKSIGPQ` is a
BTCX extension, not part of BIP 360. Details:
[docs/btcx-pq-leaf.md](https://github.com/yoniassia/Bitcoin2x/blob/master/docs/btcx-pq-leaf.md),
wallet rules (draft): [integrations/SPEC.md](https://github.com/yoniassia/Bitcoin2x/blob/master/integrations/SPEC.md).

## Scope

**1. The btcxtest network and P2MR addresses**

* `Network.BTCXTEST`: HRP `tbtcx`, its own signet genesis header (anchored at genesis until it
  completes a difficulty period), signet PoW limit, `isP2MREnforced()`.
* `P2MRAddress` / `ScriptType.P2MR` for witness v2 with a 32-byte program (address-only, like P2A).
* A `leafVersion` parameter for `hashForTaprootSignature` (existing overloads keep 0xc0).
* `com.sparrowwallet.drongo.p2mr`: the single-key leaf `<algorithm id || key> OP_CHECKSIGPQ` with
  its deterministic padding leaf (a depth-zero P2MR tree is anyone-can-spend), ML-DSA keys from a
  seed (BouncyCastle, already a dependency), a hash-only HD derivation from the wallet seed, and
  input signing. Signatures are byte-identical to the BTCX node.

**2. P2MR wallets**

* `PQKey`: SLH-DSA-SHA2-128s next to ML-DSA-44/87, byte-identical to the node.
* `P2MR`: the hybrid leaf `<xonly> OP_CHECKSIGVERIFY <id || pq key> OP_CHECKSIGPQ`, whose Schnorr
  key is the keystore's BIP 32 key at the address path.
* `P2MRScheme`: six wallet schemes (ML-DSA-87 default, ML-DSA-44, SLH-DSA-SHA2-128s, and each as
  hybrid) with exact witness and input sizes, used for fee estimation.
* `P2MRPSBT`: the proprietary PSBT input records (identifier `btcx`) the BTCX node's
  `p2mrupdatepsbt` / `p2mrsignpsbt` / `p2mrfinalizepsbt` use, so PSBTs (v0 or v2) can be signed by
  the node and the other way round; kept when xpubs are left out of an export.
* `P2MRWallet` and small `Wallet` hooks: addresses, signing, finalizing, validation. Post-quantum
  keys have no public derivation, so each address node keeps its post-quantum public key and the
  wallet derives an address pool whenever the seed is decrypted; `fillToIndex` never invents
  addresses beyond it.
* PSBTs accept P2MR witness UTXOs (still refused next to silent payment outputs, per BIP 375),
  default P2MR inputs to `SIGHASH_DEFAULT`, count `btcx` signature records in `isSigned()`;
  `Script.getToAddresses()` resolves P2MR outputs.
* `ScriptType.P2MR` is offered only where `Network.isP2MRAvailable()` (btcxtest, and regtest for a
  local BTCX node). Nothing changes on mainnet, testnet, testnet4 or signet.

## Disabled for post-quantum wallets

`Wallet.checkWallet()` rejects P2MR wallets that are multisig, have more than one keystore, have
no seed (xpub-only, watch-only or hardware keystores), or do not use `m/360'/coin'/account'`. There
are no output descriptors for P2MR wallets (`getOutputDescriptor` returns `addr(...)` per address).

## Testing

* `P2MRTest` (5): keys and signatures against the node's pinned values; addresses, control blocks
  and sighashes against the shared vectors.
* `P2MRWalletTest` (8): SLH-DSA against the node's pinned vector, scheme sizes, wallet addresses
  for every scheme against the reference implementation, the address pool with an encrypted seed,
  PSBT v2/v0 create, sign, finalize and extract (also after export without xpubs), leaf keys.
* Result: all 665 tests pass.
* End to end against a BTCX regtest node for all six schemes: the wallet's address matches the
  reference; the node funds it; the wallet's PSBT (v2, and its v0 export) is signed and finalized
  by the node; the wallet signs a PSBT v2 made by the node's `createpsbt`; its own spend is mined
  with a fee that matches its vsize.

## Known gaps

* No output descriptor for P2MR (none is specified), so wallets are restored from the seed and the scheme.
* Single key only: one post-quantum key, or one Schnorr and one post-quantum key in a hybrid leaf.
  No multisig, miniscript or multi-leaf trees.
* No watch-only P2MR wallets (they would need a list of keys, not an xpub) and no hardware wallets.
* The address pool grows only while the seed is decrypted.
