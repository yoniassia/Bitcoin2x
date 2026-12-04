# BTCX wallet integration profile (draft v1)

What a wallet, library or pool needs to send to, receive to and spend from
BIP 360 Pay-to-Merkle-Root (P2MR) outputs with post-quantum keys on the BTCX
testnet. Consensus rules are in [docs/btcx-pq-leaf.md](../docs/btcx-pq-leaf.md)
and [docs/btcxtest.md](../docs/btcxtest.md); this file only fixes the wallet-side
choices that consensus leaves open, so that different wallets find the same
addresses from the same seed.

Reference implementation: [`_reference/btcx_p2mr.py`](_reference/btcx_p2mr.py).
Test vectors: [`vectors/btcx-wallet-vectors.json`](vectors/btcx-wallet-vectors.json)
(regenerate with `vectors/generate.py`). Every port in this folder is tested
against those vectors, and CI checks the reference against a real BTCX node.

**Status: draft.** Anything below may change before a BIP is written. Nothing
here is part of BIP 360.

## 1. Network: btcxtest

| | |
|---|---|
| Name / CLI flag | `btcxtest` (`bitcoind -btcxtest`) |
| Genesis block | Bitcoin testnet4's, `00000000da84f2ba…0da8bf043` |
| Shared history | testnet4 up to height 163,295; first BTCX block 163,296 |
| P2P magic | `f3 b7 58 d2` |
| Ports | P2P 19777, RPC 19776 |
| Bech32 HRP | `tbtcx` (P2MR addresses start `tbtcx1z`) |
| Base58, WIF, BIP 32 version bytes | Bitcoin testnet's (`m`/`n`, `2`, `tpub`/`tprv`) |
| BIP 44 coin type | 1 |
| Proof-of-work limit | `0x1d00ffff` up to the fork, `0x1e00ffff` from it |
| DNS seeds | `seed.testnet.bitcoin2x.org`, `seed2.testnet.bitcoin2x.org` |

Regtest on a BTCX node keeps Bitcoin's regtest values (HRP `bcrt`) and enforces
P2MR from block 0, so `bcrt1z…` addresses are spendable there.

Wallets should only *receive* to P2MR on networks that enforce BIP 360.
Sending to a witness v2 address is ordinary BIP 350 and works anywhere.

## 2. The single-key output

A P2MR output commits to a script tree with no key path. The single-key
template is a tree of exactly two leaves:

1. **Key leaf**, version `0xc2` (BTCX post-quantum tapscript):
   `<pq_pubkey> OP_CHECKSIGPQ` (`0xbb`), the push being minimal
   (`OP_PUSHDATA2` for ML-DSA keys).
2. **Padding leaf**, version `0xc0`:
   `OP_RETURN <TaggedHash("BTCX/P2MRPad", key_leaf_hash)>` (a 32-byte push).

A depth-zero tree (one leaf) is anyone-can-spend under BIP 360 v0.12.1, so the
second leaf is required. Deriving it from the key leaf keeps the address a pure
function of the public key. The node's `createp2mraddress` adds the same padding
leaf when given a single key, so it returns the same address.

    key_leaf_hash = TaggedHash("TapLeaf", 0xc2 || compact_size(len) || key_leaf)
    pad_leaf_hash = TaggedHash("TapLeaf", 0xc0 || compact_size(len) || pad_leaf)
    merkle_root   = TaggedHash("TapBranch", sorted(key_leaf_hash, pad_leaf_hash))
    scriptPubKey  = OP_2 <merkle_root>
    address       = bech32m("tbtcx", 2, merkle_root)

Spend witness: `[signature, key_leaf, control_block]` with
`control_block = 0xc3 || pad_leaf_hash` (33 bytes).

`createp2mraddress '[{"script":"<key_leaf>","leaf_version":194},{"script":"<pad_leaf>","leaf_version":192}]'`
on a BTCX node returns the same address; the e2e test checks this.

## 3. Keys

Algorithms (selected by public key size, as in consensus):

| Name | Standard | Public key | Signature | Default |
|---|---|---|---|---|
| `mldsa87` | FIPS 204 ML-DSA-87, CNSA 2.0 | 2592 B | 4627 B | yes |
| `mldsa44` | FIPS 204 ML-DSA-44 | 1312 B | 2420 B | |
| `slhdsa128s` | FIPS 205 SLH-DSA-SHA2-128s | 32 B | 7856 B | not in wallet profile v1 |

A key is generated from a 32-byte seed exactly as the node's `pqkeygen`:

    xi = SHAKE256("BTCX/pqc/keygen/v1" || algo_id || seed, 32)   # algo_id 0x01 ML-DSA-44, 0x02 ML-DSA-87
    (pk, sk) = ML-DSA.KeyGen_internal(xi)

### HD derivation (BTCX/PQHD/v1)

    seed(account, change, index) = TaggedHash("BTCX/PQHD/v1",
        compact_size(len(root_seed)) || root_seed || algo_id ||
        LE32(account) || LE32(change) || LE32(index))

`root_seed` is the wallet's BIP 32 root seed (the 64-byte BIP 39 / Electrum
seed output, 16 to 64 bytes). The derivation uses hashes only: there is no
elliptic-curve step, so breaking every secp256k1 key the wallet ever published
reveals nothing about its post-quantum keys. There are no "xpubs": a watch-only
wallet needs the list of public keys or addresses.

Gap limit: as BIP 44 (20), over `change` 0 (receive) and 1 (change).

## 4. Signing

The message is the BIP 341 signature hash with the BIP 342 extension
(`ext_flag = 1`, `key_version = 0`, `codesep_pos = 0xffffffff`) and the key
leaf's hash, which is what BIP 360 specifies for P2MR leaves. Hash types are
BIP 341's; `SIGHASH_DEFAULT` adds no byte, any other appends one byte.

The signature is ML-DSA in pure mode with an empty context over the 32-byte
hash. The node signs deterministically (`rnd = 0^32`); hedged signatures are
equally valid. The Rust (fips204) and Java (BouncyCastle) ports here produce
signatures byte-identical to the node's.

## 5. Fees and sizes

| Input | Witness | vsize |
|---|---|---|
| ML-DSA-87 single key | about 7.26 kB | about 1,857 vB per input (1,899 vB for a 1-in, 1-out transaction) |
| ML-DSA-44 single key | about 3.77 kB | about 986 vB |
| Taproot key path, for comparison | 66 B | 57.5 vB |

Block weight and standardness limits are unchanged, so fee estimation must use
the real witness size.

## 6. What is not specified yet

PSBT fields for P2MR leaves and post-quantum keys, output descriptors
(`p2mr(...)`), multi-key and hybrid (Schnorr + PQ) templates, hardware-wallet
key export, and SLH-DSA in wallets. Proposals welcome in
[GitHub issues](https://github.com/yoniassia/Bitcoin2x/issues).
