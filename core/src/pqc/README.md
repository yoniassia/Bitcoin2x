# src/pqc: post-quantum signatures for BTCX

`pqc.h` / `pqc.cpp` give BTCX three NIST post-quantum signature schemes, used
by P2MR leaves with leaf version 0xc2:

| Algorithm          | Standard        | Public key | Secret key | Signature |
| ------------------ | --------------- | ---------: | ---------: | --------: |
| ML-DSA-44          | FIPS 204        |  1312 B    |  2560 B    |  2420 B   |
| ML-DSA-87          | FIPS 204        |  2592 B    |  4896 B    |  4627 B   |
| SLH-DSA-SHA2-128s  | FIPS 205        |    32 B    |    64 B    |  7856 B   |

All three are used in pure mode with an empty context string. Consensus picks
the algorithm from the public key length.

## Exact behaviour (wallets depend on this)

**Key derivation.** `pqc::KeyGenFromSeed(algo, seed)` takes a 32-byte seed and
computes

    input = SHAKE256("BTCX/pqc/keygen/v1" || algo || seed, n)

where `"BTCX/pqc/keygen/v1"` is the 18 ASCII bytes of that string (no
terminator, no length prefix), `algo` is one byte (`0x01` ML-DSA-44, `0x02`
ML-DSA-87, `0x03` SLH-DSA-SHA2-128s), and

* ML-DSA-44 / ML-DSA-87: `n = 32`; `input` is the seed xi of FIPS 204
  Algorithm 6, `ML-DSA.KeyGen_internal(xi)`.
* SLH-DSA-SHA2-128s: `n = 48`; `input` is `SK.seed || SK.prf || PK.seed`
  (16 bytes each, in that order) of FIPS 205 Algorithm 18,
  `slh_keygen_internal`.

Keys use the FIPS encodings: ML-DSA `pkEncode` / `skEncode` (the expanded
secret key, not the 32-byte seed form), SLH-DSA `PK = PK.seed || PK.root` and
`SK = SK.seed || SK.prf || PK.seed || PK.root`.

For seed `00 01 02 .. 1f` the expansion is (pinned in `src/test/pqc_tests.cpp`
and checked against Python's `hashlib.shake_256`):

    ML-DSA-44   8da4d6d8235ee02f93caa037f40f9bb7e6a8a90e7bbee8002dfc6e147e978720
    ML-DSA-87   ea1f8c8a09ea850f318890b1d658f9f14966050d433166dbf7d605ae6436c39f
    SLH-DSA     cecfd2bcd627a3a87a18d33484a1b905210f67f0626f9653de0422b51b8cce29
                aa882579ef2dfe701ab37ff70c2d74f7

**Signing** is deterministic: `M' = 0x00 || 0x00 || msg` (pure mode, empty
context), then

* ML-DSA: `ML-DSA.Sign_internal(sk, M', rnd = 0^32)`, the FIPS 204
  deterministic variant;
* SLH-DSA: `slh_sign_internal(M', SK, addrnd = PK.seed)`, the FIPS 205
  deterministic variant.

**Verification** is FIPS 204 `ML-DSA.Verify` / FIPS 205 `slh_verify` with an
empty context, after checking the exact public key and signature sizes.

`pqc_internal.h` exposes the seed expansion and the raw FIPS key generation
for tests only.

## Randomness

The library never reads OS randomness. The C code is built with
`LIBBITCOINPQC_EXPLICIT_ENTROPY=1`, which compiles out every upstream function
that calls `randombytes()` (`crypto_sign_keypair`, `crypto_sign_signature`,
`crypto_sign`), and no `randombytes.c` / `randombytes.h` is vendored, so a
build without that define fails instead of silently pulling in an RNG.

## Vendored code

Taken from **libbitcoinpqc**, https://github.com/cryptoquick/libbitcoinpqc,
commit `813cdc1933e2adb7767bd5b6e610673bde4b5ec7` (2 Dec 2026), MIT
(`LICENSE.libbitcoinpqc`). Only its copies of the two NIST reference
implementations are used, not its own wrapper library:

* `mldsa/` from `dilithium/ref/`: pq-crystals Dilithium, upstream
  https://github.com/pq-crystals/dilithium commit
  `d35ba3fe5449bee3e6d43e1f296c3ca818bd36be` (the FIPS 204 final version:
  64-byte tr, lambda/4-byte c~, (k, l) appended to xi in KeyGen, context
  prefix). Licence: CC0 / Apache-2.0 / GPL-2.0 (`mldsa/LICENSE`,
  `mldsa/AUTHORS.md`). Files: `api.h config.h fips202.c fips202.h ntt.c ntt.h
  packing.c packing.h params.h poly.c poly.h polyvec.c polyvec.h reduce.c
  reduce.h rounding.c rounding.h sign.c sign.h symmetric.h symmetric-shake.c`.
* `slhdsa/` from `sphincsplus/ref/`: SPHINCS+, upstream
  https://github.com/sphincs/sphincsplus commit
  `7ec789ace6874d875f4bb84cb61b81155398167e`. Licence:
  `(LicenseRef-SPHINCS-PLUS-Public-Domain OR CC0-1.0 OR 0BSD OR MIT-0) AND MIT`
  (`slhdsa/LICENSE`, `slhdsa/LICENSES/`). Files: `address.c address.h api.h
  context.h fors.c fors.h hash.h hash_sha2.c merkle.c merkle.h
  params/params-sphincs-sha2-128s.h sha2.c sha2.h sha2_offsets.h thash.h
  thash_sha2_simple.c utils.c utils.h utilsx1.c utilsx1.h wots.c wots.h
  wotsx1.c wotsx1.h sign.c`, plus `params.h` (modified, see below).

Not vendored: AVX2 / other optimised variants, `randombytes.*`, the NIST KAT
generators and test programs, the SHAKE and Haraka SPHINCS+ variants.

### Changes relative to the upstream projects

Made by libbitcoinpqc (kept as is):

* `mldsa/sign.c`, `mldsa/sign.h`, `mldsa/api.h`: key generation split into
  `crypto_sign_seed_keypair(pk, sk, xi)`; functions that call `randombytes()`
  guarded by `LIBBITCOINPQC_EXPLICIT_ENTROPY`.
* `slhdsa/sign.c`, `slhdsa/api.h`: `crypto_sign_signature_with_optrand()` takes
  opt_rand explicitly; `randombytes()` callers guarded the same way.
* `slhdsa/fors.c`: FORS message-to-index bit order changed to FIPS 205
  (`base_2b`), from the sphincsplus `bas/fips205` branch. Upstream master
  still has the SPHINCS+ 3.1 order; without this change signatures are
  SPHINCS+ 3.1, not SLH-DSA.

Made for BTCX:

* `slhdsa/params.h`: includes `params/params-sphincs-sha2-128s.h` directly
  instead of selecting a parameter set with `-DPARAMS=...`, then
  `btcx_namespace.h`.
* `slhdsa/params/params-sphincs-sha2-128s.h`: `SPX_NAMESPACE(s)` is
  `btcx_slhdsa_sha2_128s_##s` instead of `SPX_##s`.
* `slhdsa/btcx_namespace.h` (new): prefixes the symbols upstream leaves
  generic (`crypto_sign_*`, `sha256*`, `sha512*`).

With these, every external symbol of the C code is prefixed
(`pqcrystals_dilithium2_ref_*`, `pqcrystals_dilithium5_ref_*`,
`pqcrystals_dilithium_fips202_ref_*`, `btcx_slhdsa_sha2_128s_*`) and nothing
clashes when the ML-DSA code is built twice.

## Build

`CMakeLists.txt` builds the ML-DSA code twice as object libraries
(`DILITHIUM_MODE=2` for ML-DSA-44, `5` for ML-DSA-87), `fips202.c` and the
SLH-DSA code once, and packs them with `pqc.cpp` into the static library
`bitcoin_pqc`, which `bitcoin_consensus` links. The C code gets the flags the
secp256k1 subtree gets (RelWithDebInfo C flags for every configuration,
hidden visibility, the sanitizer flags, `APPEND_CPPFLAGS` / `APPEND_CFLAGS`)
rather than `core_interface`, whose warning flags are C++-only and break C
compilation with GCC under `-Werror`.

## Conformance

`src/test/pqc_tests.cpp` checks one NIST ACVP keyGen vector and the
deterministic, pure, empty-context ACVP sigGen vector for each algorithm
(`test/acvp_vectors.h`, from https://github.com/usnistgov/ACVP-Server commit
`c719d09ba78c58c8a2083f0967c23fafb2e088bc`). When this code was vendored it
also passed every ACVP keyGen, sigGen (deterministic and hedged, external and
internal interface, any context) and sigVer case for the three parameter sets
except pre-hash and external-mu (60 keyGen, 148 sigGen, 88 sigVer), the
libbitcoinpqc ACVP and OpenSSL vectors, and a cross-check against OpenSSL 4.0
ML-DSA (keygen from xi, signatures both ways).
