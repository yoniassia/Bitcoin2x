# BTCX post-quantum script leaves (P2MR leaf version 0xc2)

Status: **draft, BTCX testnet only**. This extends BIP 360 (Pay-to-Merkle-Root,
v0.12.1) with signature opcodes for NIST post-quantum signature schemes. It is
deployed on `btcxtest` and regtest as part of the `p2mr` buried deployment and
is never active on Bitcoin mainnet.

## Why a new leaf version

BIP 360 removes the Taproot key path, so coins in a P2MR output can only be
spent through a script leaf. Those leaves use BIP 342 tapscript (leaf version
0xc0), whose only signature check is BIP 340 Schnorr over secp256k1. Shor's
algorithm breaks Schnorr just as it breaks ECDSA, so P2MR alone protects coins
from long-exposure attacks (no public key in the output) but not from an
attacker who can break a key in the time between broadcast and confirmation.

BIP 360 reserves unknown leaf versions as "succeed unconditionally", so a soft
fork can give one of them new rules. BTCX uses leaf version **0xc2**.

## Rules

A 0xc2 leaf is executed exactly like a BIP 342 tapscript leaf (same opcodes,
same OP_SUCCESSx handling, same validation weight budget of 50 + witness size,
same sighash) with these differences:

1. **New opcodes.** `0xbb` is `OP_CHECKSIGPQ` and `0xbc` is
   `OP_CHECKSIGPQVERIFY`. In 0xc0 leaves and in Taproot these bytes stay
   OP_SUCCESS187 and OP_SUCCESS188.
2. **Larger stack elements.** The maximum push and stack element size is
   8192 bytes instead of 520, so post-quantum public keys and signatures fit.
   All other limits (1000 stack elements, the weight budget) are unchanged.

### OP_CHECKSIGPQ

Pops a public key (top) and a signature, like `OP_CHECKSIG`.

* The algorithm is selected by the public key size. Any other size fails the
  script (`SCRIPT_ERR_PQ_PUBKEYTYPE`). New algorithms will use a new leaf
  version rather than new key sizes.

  | Algorithm | Standard | Public key | Signature | Validation weight |
  |---|---|---|---|---|
  | ML-DSA-44 | FIPS 204, NIST level 2 | 1312 B | 2420 B | 150 |
  | ML-DSA-87 | FIPS 204, NIST level 5, CNSA 2.0 | 2592 B | 4627 B | 400 |
  | SLH-DSA-SHA2-128s | FIPS 205, NIST level 1 | 32 B | 7856 B | 1200 |

* An empty signature pushes false (the check fails without failing the script),
  as in BIP 342.
* Otherwise the signature is the raw post-quantum signature, optionally followed
  by one hash type byte (`0x01`, `0x02`, `0x03`, `0x81`, `0x82`, `0x83`). Without
  the extra byte the hash type is `SIGHASH_DEFAULT`. An explicit `0x00` byte is
  invalid. Any other size fails the script (`SCRIPT_ERR_PQ_SIG_SIZE`).
* The message is the 32-byte BIP 341/342 signature hash, computed with the
  leaf hash of the 0xc2 leaf, `key_version = 0x00` and the last executed
  `OP_CODESEPARATOR` position. Verification uses the algorithm's pure signing
  mode with an empty context string.
* A non-empty signature that does not verify fails the script
  (`SCRIPT_ERR_PQ_SIG`).
* Each non-empty signature subtracts the validation weight in the table from
  the tapscript budget. A script that goes below zero fails
  (`SCRIPT_ERR_TAPSCRIPT_VALIDATION_WEIGHT`).

### Validation weights

BIP 342 charges 50 units per Schnorr check against a budget of 50 plus the
witness size, which bounds the validation time of a block. A script can
duplicate one signature and check it many times, so post-quantum checks need
the same kind of bound even though their signatures are large. Each weight is
50 times the verification time relative to a BIP 340 check, measured on the
vendored reference code (single core, no AVX2):

| Check | Median verify time | Relative | Weight |
|---|---|---|---|
| BIP 340 Schnorr | 33 us | 1x | 50 |
| ML-DSA-44 | 97 us | 3x | 150 |
| ML-DSA-87 | 270 us | 8x | 400 |
| SLH-DSA-SHA2-128s | 636 us | 19.5x (+20% headroom, the cost varies by message) | 1200 |

A single-signature spend always fits its own budget, because the signature
alone is larger than its weight. The values are provisional until measured on
more hardware.

`OP_CHECKSIGPQVERIFY` is `OP_CHECKSIGPQ` followed by `OP_VERIFY`.

## Script templates

Post-quantum only (what `createp2mraddress` builds for `{"pubkey", "algorithm"}`):

    <pq_pubkey> OP_CHECKSIGPQ

Hybrid, requiring both a Schnorr and a post-quantum signature, so the output
stays safe if either scheme is broken:

    <xonly_pubkey> OP_CHECKSIGVERIFY <pq_pubkey> OP_CHECKSIGPQ

Witness for a P2MR spend: `[stack items..., leaf script, control block]`, where
the control block is `0xc3` (leaf version 0xc2 with the low bit set, as BIP 360
requires) followed by 32 bytes per Merkle path node.

## Depth-zero trees

BIP 360 v0.12.1 says a control block with no path nodes (a tree with a single
leaf whose hash is the output's program) succeeds without running the script.
Such outputs can be spent by anyone who learns the leaf. `createp2mraddress`
therefore always builds at least two leaves: given one leaf, it adds an
unspendable padding leaf (version `0xc0`) next to it:
`OP_RETURN <TaggedHash("BTCX/P2MRPad", leaf_hash)>`. The padding is derived from the leaf, so the
address depends only on the key and matches wallets that follow
[`integrations/SPEC.md`](../integrations/SPEC.md).

## Sizes and fees

A single-signature ML-DSA-87 input has a witness of about 7.3 kB, roughly
1.9 kvB of weight after the witness discount, compared with about 58 vB for a
Taproot key path input. ML-DSA-44 is about 1 kvB and SLH-DSA-SHA2-128s about
2 kvB. Block weight and the standard transaction weight limit are unchanged.

## Key generation

`pqkeygen` derives keys deterministically from a 32-byte seed. The seed is
first hashed with the domain tag `BTCX/pqc/keygen/v1` and the algorithm id, and
the result is used as the FIPS 204 / FIPS 205 key generation seed:

    input = SHAKE256("BTCX/pqc/keygen/v1" || algo_id || seed)

`algo_id` is one byte (0x01 ML-DSA-44, 0x02 ML-DSA-87, 0x03 SLH-DSA-SHA2-128s).
For ML-DSA the 32-byte output is ξ for `ML-DSA.KeyGen_internal`. For SLH-DSA
the 48-byte output is SK.seed || SK.prf || PK.seed for `slh_keygen_internal`.
Signing uses the FIPS deterministic variants (ML-DSA rnd = 0^32, SLH-DSA
opt_rand = PK.seed), so the same key and message always give the same
signature. Wallets store the seed, not the expanded secret key. Details and
test vectors: [src/pqc/README.md](../../src/pqc/README.md).
