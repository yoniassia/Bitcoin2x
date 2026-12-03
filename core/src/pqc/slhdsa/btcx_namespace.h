/* BTCX addition (see src/pqc/README.md). Upstream SPHINCS+ prefixes most of its
 * external symbols with SPX_NAMESPACE() but leaves the NIST API functions and
 * the SHA-2 helpers with generic names (crypto_sign_verify, sha256, ...).
 * Rename them here so they cannot clash with other C code linked into the
 * same binary. This header is included from params.h, which every source and
 * header of this directory includes before it declares or uses any symbol. */
#ifndef BTCX_SLHDSA_NAMESPACE_H
#define BTCX_SLHDSA_NAMESPACE_H

#define crypto_sign_secretkeybytes SPX_NAMESPACE(crypto_sign_secretkeybytes)
#define crypto_sign_publickeybytes SPX_NAMESPACE(crypto_sign_publickeybytes)
#define crypto_sign_bytes SPX_NAMESPACE(crypto_sign_bytes)
#define crypto_sign_seedbytes SPX_NAMESPACE(crypto_sign_seedbytes)
#define crypto_sign_seed_keypair SPX_NAMESPACE(crypto_sign_seed_keypair)
#define crypto_sign_keypair SPX_NAMESPACE(crypto_sign_keypair)
#define crypto_sign_signature_with_optrand SPX_NAMESPACE(crypto_sign_signature_with_optrand)
#define crypto_sign_signature SPX_NAMESPACE(crypto_sign_signature)
#define crypto_sign_verify SPX_NAMESPACE(crypto_sign_verify)
#define crypto_sign SPX_NAMESPACE(crypto_sign)
#define crypto_sign_open SPX_NAMESPACE(crypto_sign_open)

#define sha256_inc_init SPX_NAMESPACE(sha256_inc_init)
#define sha256_inc_blocks SPX_NAMESPACE(sha256_inc_blocks)
#define sha256_inc_finalize SPX_NAMESPACE(sha256_inc_finalize)
#define sha256 SPX_NAMESPACE(sha256)
#define sha512_inc_init SPX_NAMESPACE(sha512_inc_init)
#define sha512_inc_blocks SPX_NAMESPACE(sha512_inc_blocks)
#define sha512_inc_finalize SPX_NAMESPACE(sha512_inc_finalize)
#define sha512 SPX_NAMESPACE(sha512)

#endif
