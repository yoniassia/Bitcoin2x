# BTCX wallet integration profile (draft v2)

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

**v3 additions (5 Dec 2026, draft)**, used by the Sparrow and Electrum GUI
patches: SLH-DSA-SHA2-128s as an opt-in wallet algorithm, the hybrid template
(section 2.1), named wallet schemes and their sizes (section 5), how wallets
use the node's PSBT records (section 6) and the address pool a wallet without
xpubs needs (section 3.1). Nothing in v2 changed; every v2 vector still holds.

**v2 (4 Dec 2026)** follows two node changes. The key push in a 0xc2 leaf is now
`algorithm ID || public key`, so every address and vector changed. btcxtest was
relaunched as a BIP 325 signet with its own genesis block. v1 addresses and the
earlier testnet4-based btcxtest (and its coins) are gone.

## 1. Network: btcxtest

| | |
|---|---|
| Name / CLI flag | `btcxtest` (`bitcoind -btcxtest`) |
| Chain | BIP 325 signet with its own genesis block; P2MR and the post-quantum leaf from height 1 |
| Genesis block | `000003238ff124028657e0fe29fb5b1d5bcc151601b50b54ece72b8b774cade5` (header in the vectors file) |
| Signet challenge | `OP_1 <key1> <key2> OP_2 OP_CHECKMULTISIG` (the two BTCX seed servers), `512102acef…3152ae` |
| P2P magic | `f3 b7 58 d2` |
| Ports | P2P 19777, RPC 19776 |
| Bech32 HRP | `tbtcx` (P2MR addresses start `tbtcx1z`) |
| Base58, WIF, BIP 32 version bytes | Bitcoin testnet's (`m`/`n`, `2`, `tpub`/`tprv`) |
| BIP 44 coin type | 1 |
| Proof-of-work limit | signet's, `0x1e0377ae` |
| DNS seeds | `seed.testnet.bitcoin2x.org`, `seed2.testnet.bitcoin2x.org` |

Regtest on a BTCX node keeps Bitcoin's regtest values (HRP `bcrt`) and enforces
P2MR from block 0, so `bcrt1z…` addresses are spendable there.

Wallets should only *receive* to P2MR on networks that enforce BIP 360.
Sending to a witness v2 address is ordinary BIP 350 and works anywhere.

## 2. The single-key output

A P2MR output commits to a script tree with no key path. The single-key
template is a tree of exactly two leaves:

1. **Key leaf**, version `0xc2` (BTCX post-quantum tapscript):
   `<algo_id || pq_pubkey> OP_CHECKSIGPQ` (`0xbb`): one push of the one-byte
   algorithm ID followed by the raw public key, minimal (`OP_PUSHDATA2` for
   ML-DSA keys). For ML-DSA-87 the leaf is `4d 2110 02 <2592-byte key> bb`.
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

### 2.1 The hybrid output (draft v3)

Same tree shape, but the key leaf (still version `0xc2`) requires a BIP 340
Schnorr signature **and** a post-quantum one, so the coins stay safe if either
secp256k1 or the post-quantum scheme falls:

    <xonly_pubkey> OP_CHECKSIGVERIFY <algo_id || pq_pubkey> OP_CHECKSIGPQ
    20 <32-byte x-only key> ad 4d <len> <algo_id || pq_pubkey> bb      (ML-DSA keys)

The padding leaf is derived from this leaf's hash exactly as above. Both
signatures commit to the same BIP 341/342 message with this leaf's hash. Spend
witness: `[pq_signature, schnorr_signature, key_leaf, control_block]` (the
Schnorr signature is popped first). This is the order the node's
`p2mrfinalizepsbt` produces when the leaf's keys are listed in script order.

The Schnorr key is BIP 32 from the same root seed at
`m/360'/coin'/account'/change/index` (coin type 1 on every test network), used
as an x-only key without a Taproot tweak. The post-quantum key is the
BTCX/PQHD/v1 key for the same algorithm, account, change and index.
`vectors/btcx-wallet-vectors.json` has hybrid vectors (`hybrid`), and the e2e
test spends hybrid outputs signed both by the reference and by the node's PSBT
RPCs.

## 3. Keys

Algorithms, selected by the ID byte in front of the key (consensus fails a known
ID with the wrong key size; an unknown ID is reserved for soft forks and is
non-standard, so wallets must not use one):

| ID | Name | Standard | Public key | Signature | Default |
|---|---|---|---|---|---|
| `0x02` | `mldsa87` | FIPS 204 ML-DSA-87, CNSA 2.0 | 2592 B | 4627 B | yes, the only default |
| `0x01` | `mldsa44` | FIPS 204 ML-DSA-44 | 1312 B | 2420 B | |
| `0x03` | `slhdsa128s` | FIPS 205 SLH-DSA-SHA2-128s | 32 B | 7856 B | opt-in from draft v3 (slow to sign) |

When reading a leaf, take the algorithm from the ID, never from the key size.

A key is generated from a 32-byte seed exactly as the node's `pqkeygen`:

    xi = SHAKE256("BTCX/pqc/keygen/v1" || algo_id || seed, 32)   # algo_id 0x01 ML-DSA-44, 0x02 ML-DSA-87
    (pk, sk) = ML-DSA.KeyGen_internal(xi)

    xi = SHAKE256("BTCX/pqc/keygen/v1" || 0x03 || seed, 48)       # SLH-DSA-SHA2-128s
    (pk, sk) = slh_keygen_internal(SK.seed = xi[0:16], SK.prf = xi[16:32], PK.seed = xi[32:48])

SLH-DSA signs deterministically (`opt_rand = PK.seed`), pure mode, empty
context. [`_reference/slhdsa_sha2_128s.py`](_reference/slhdsa_sha2_128s.py)
is a standard-library Python implementation that matches the node byte for
byte (key generation about 0.25 s, signing about 2 s).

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

### 3.1 Address pool (draft v3)

Without xpubs a wallet cannot derive new addresses while its seed is
encrypted. Wallets therefore derive a pool of addresses when the seed is
available (at creation, and whenever the user enters the password to sign) and
store only the addresses (32-byte Merkle roots), never per-address secrets.
When the pool runs low the wallet tells the user to unlock it; it must never
hand out an address it has not derived from the seed. The GUI patches keep at
least twice the gap limit ahead of the last used index.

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
| ML-DSA-87 single key | about 7.27 kB | about 1,858 vB per input (1,899 vB for a 1-in, 1-out transaction) |
| ML-DSA-44 single key | about 3.77 kB | about 986 vB |
| Taproot key path, for comparison | 66 B | 57.5 vB |

Block weight and standardness limits are unchanged, so fee estimation must use
the real witness size.

Wallet schemes (draft v3), the names the GUI patches use, with the size of one
input (`vectors/btcx-wallet-vectors.json`, `input_size`; the e2e test checks
them against mined transactions):

| Scheme | Leaf | Witness | Input vsize |
|---|---|---|---|
| `mldsa87` (default) | `<0x02 \|\| pk> OP_CHECKSIGPQ` | 7,265 B | 1,858 vB |
| `mldsa44` | `<0x01 \|\| pk> OP_CHECKSIGPQ` | 3,778 B | 986 vB |
| `slhdsa128s` | `<0x03 \|\| pk> OP_CHECKSIGPQ` | 7,930 B | 2,024 vB |
| `hybrid-mldsa87` | `<x> OP_CHECKSIGVERIFY <0x02 \|\| pk> OP_CHECKSIGPQ` | 7,364 B | 1,882 vB |
| `hybrid-mldsa44` | `<x> OP_CHECKSIGVERIFY <0x01 \|\| pk> OP_CHECKSIGPQ` | 3,877 B | 1,011 vB |
| `hybrid-slhdsa128s` | `<x> OP_CHECKSIGVERIFY <0x03 \|\| pk> OP_CHECKSIGPQ` | 8,029 B | 2,049 vB |

A wallet holds one scheme; its coins all use it.

## 6. PSBT (draft v3)

The node keeps P2MR leaves in proprietary input records (type `0xFC`,
identifier `btcx`): subtype `0x00` maps a control block to
`leaf_script || leaf_version`, subtype `0x01` maps
`leaf_hash || SHA256(key element)` to a signature, with the
`p2mrupdatepsbt` / `p2mrsignpsbt` / `p2mrfinalizepsbt` RPCs
([docs/btcx-pq-leaf.md#psbt](../docs/btcx-pq-leaf.md#psbt)). The key element
is `algo_id || pq_pubkey` for the post-quantum key and the 32-byte x-only key
for the Schnorr key of a hybrid leaf. Wallets:

* write a `0x00` leaf record for every P2MR input they own in a PSBT they
  create or export (the updater role), plus `PSBT_IN_WITNESS_UTXO` for every
  input, because the signature message commits to all spent outputs;
* sign by adding `0x01` records (the signer role) and, when they hold all of a
  leaf's keys, finalize to `PSBT_IN_FINAL_SCRIPTWITNESS` and drop their `btcx`
  records, as `p2mrfinalizepsbt` does;
* read PSBT version 0 and version 2 (BIP 370). Bitcoin Core, and so the BTCX
  node, creates version 2 by default (`createpsbt`, `walletcreatefundedpsbt`);
  `p2mrupdatepsbt`, `p2mrsignpsbt` and `p2mrfinalizepsbt` accept both;
* keep records they do not understand.

## 7. What is not specified yet

Output descriptors (`p2mr(...)`), multi-key templates, hardware-wallet key
export, and watch-only P2MR wallets (they need a list of addresses, not an
xpub). Proposals welcome in
[GitHub issues](https://github.com/yoniassia/Bitcoin2x/issues).
