// Copyright (c) 2026 The Bitcoin2x developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

//! Implementation of pqc.h on top of the vendored reference code in
//! src/pqc/mldsa (pq-crystals Dilithium, FIPS 204 final) and src/pqc/slhdsa
//! (SPHINCS+ with the FIPS 205 FORS bit order). See src/pqc/README.md for
//! provenance and local modifications.
//!
//! Exact behaviour (wallets and consensus depend on it, do not change it
//! without a new key derivation version / leaf version):
//!
//! Key generation (KeyGenFromSeed), seed is exactly 32 bytes:
//!   input = SHAKE256("BTCX/pqc/keygen/v1" || algo || seed, n)
//!   where "BTCX/pqc/keygen/v1" is 18 ASCII bytes, algo is one byte
//!   (0x01 ML-DSA-44, 0x02 ML-DSA-87, 0x03 SLH-DSA-SHA2-128s), and
//!    - ML-DSA-44/87: n = 32, input is xi of FIPS 204 Algorithm 6
//!      ML-DSA.KeyGen_internal(xi).
//!    - SLH-DSA-SHA2-128s: n = 48, input is SK.seed || SK.prf || PK.seed
//!      (16 bytes each) of FIPS 205 Algorithm 18 slh_keygen_internal.
//!   Key encodings are the FIPS ones: ML-DSA pkEncode/skEncode (the expanded
//!   2560/4896-byte secret key, not the 32-byte seed form), SLH-DSA
//!   PK = PK.seed || PK.root and SK = SK.seed || SK.prf || PK.seed || PK.root.
//!
//! Signing (Sign), deterministic, pure mode, empty context string:
//!   M' = 0x00 || 0x00 || msg  (FIPS 204 Algorithm 2 / FIPS 205 Algorithm 22
//!                              with ctx = "")
//!   - ML-DSA: ML-DSA.Sign_internal(sk, M', rnd = 32 zero bytes), i.e. the
//!     FIPS 204 "deterministic variant".
//!   - SLH-DSA: slh_sign_internal(M', SK, addrnd = PK.seed), i.e. the FIPS 205
//!     "deterministic variant".
//!
//! Verification (Verify): FIPS 204 ML-DSA.Verify / FIPS 205 slh_verify with
//! ctx = "", after checking the exact public key and signature sizes.
//!
//! Nothing in this file or in the vendored C code reads OS randomness: the C
//! code is built with LIBBITCOINPQC_EXPLICIT_ENTROPY, which removes every
//! function that calls randombytes(), and randombytes is not vendored.

#include <pqc/pqc.h>
#include <pqc/pqc_internal.h>

#include <array>
#include <cstdint>
#include <cstdlib>
#include <cstring>

#define LIBBITCOINPQC_EXPLICIT_ENTROPY 1
extern "C" {
#include <pqc/mldsa/api.h>
#include <pqc/mldsa/fips202.h>
#include <pqc/slhdsa/api.h>

// Declared in pqc/mldsa/sign.h, which can only be included for a single
// DILITHIUM_MODE per translation unit. FIPS 204 ML-DSA.Sign_internal with an
// explicit prefix ("pre", here M' minus the message) and explicit rnd.
int pqcrystals_dilithium2_ref_signature_internal(uint8_t* sig, size_t* siglen,
                                                 const uint8_t* m, size_t mlen,
                                                 const uint8_t* pre, size_t prelen,
                                                 const uint8_t rnd[32], const uint8_t* sk);
int pqcrystals_dilithium5_ref_signature_internal(uint8_t* sig, size_t* siglen,
                                                 const uint8_t* m, size_t mlen,
                                                 const uint8_t* pre, size_t prelen,
                                                 const uint8_t rnd[32], const uint8_t* sk);
} // extern "C"

namespace pqc {
namespace {

constexpr std::array<AlgoParams, 3> ALL_PARAMS{{
    {Algo::ML_DSA_44, "mldsa44", 1312, 2560, 2420},
    {Algo::ML_DSA_87, "mldsa87", 2592, 4896, 4627},
    {Algo::SLH_DSA_SHA2_128S, "slhdsa128s", 32, 64, 7856},
}};

static_assert(pqcrystals_dilithium2_PUBLICKEYBYTES == 1312);
static_assert(pqcrystals_dilithium2_SECRETKEYBYTES == 2560);
static_assert(pqcrystals_dilithium2_BYTES == 2420);
static_assert(pqcrystals_dilithium5_PUBLICKEYBYTES == 2592);
static_assert(pqcrystals_dilithium5_SECRETKEYBYTES == 4896);
static_assert(pqcrystals_dilithium5_BYTES == 4627);
static_assert(CRYPTO_PUBLICKEYBYTES == 32);
static_assert(CRYPTO_SECRETKEYBYTES == 64);
static_assert(CRYPTO_BYTES == 7856);
static_assert(CRYPTO_SEEDBYTES == 48);
static_assert(SPX_N == 16);

constexpr size_t MLDSA_KEYGEN_INPUT_SIZE{32}; //!< FIPS 204 xi
constexpr size_t SLHDSA_KEYGEN_INPUT_SIZE{3 * SPX_N}; //!< SK.seed || SK.prf || PK.seed

//! M' prefix for pure mode with an empty context: IntegerToBytes(0, 1) ||
//! IntegerToBytes(|ctx|, 1) (FIPS 204 Algorithm 2 line 10, FIPS 205
//! Algorithm 22 line 8).
constexpr std::array<unsigned char, 2> PURE_EMPTY_CTX_PREFIX{0x00, 0x00};

//! rnd for the FIPS 204 deterministic signing variant.
constexpr std::array<unsigned char, 32> MLDSA_DETERMINISTIC_RND{};

const AlgoParams* FindParams(Algo algo)
{
    for (const AlgoParams& params : ALL_PARAMS) {
        if (params.algo == algo) return &params;
    }
    return nullptr;
}

//! The reference code passes message pointers to memcpy, which must not be
//! null even for length 0; std::span may hold a null pointer when empty.
const unsigned char* NonNullData(std::span<const unsigned char> s)
{
    static const unsigned char EMPTY{0};
    return s.empty() ? &EMPTY : s.data();
}

//! Overwrite secret material in a way the compiler cannot elide.
void Wipe(std::span<unsigned char> s)
{
    volatile unsigned char* p = s.data();
    for (size_t i = 0; i < s.size(); ++i) p[i] = 0;
}

//! FIPS 205 M' for pure mode with an empty context.
std::vector<unsigned char> SlhDsaPureMessage(std::span<const unsigned char> msg)
{
    std::vector<unsigned char> mprime;
    mprime.reserve(PURE_EMPTY_CTX_PREFIX.size() + msg.size());
    mprime.insert(mprime.end(), PURE_EMPTY_CTX_PREFIX.begin(), PURE_EMPTY_CTX_PREFIX.end());
    mprime.insert(mprime.end(), msg.begin(), msg.end());
    return mprime;
}

} // namespace

const AlgoParams& GetParams(Algo algo)
{
    const AlgoParams* params = FindParams(algo);
    // Only reachable with a value that is not an Algo enumerator, which is a
    // programming error; callers validate untrusted input with
    // AlgoFromPubKeySize / AlgoFromName first.
    if (params == nullptr) std::abort();
    return *params;
}

std::optional<Algo> AlgoFromId(uint8_t id)
{
    for (const AlgoParams& params : ALL_PARAMS) {
        if (static_cast<uint8_t>(params.algo) == id) return params.algo;
    }
    return std::nullopt;
}

std::optional<Algo> AlgoFromPubKeySize(size_t size)
{
    for (const AlgoParams& params : ALL_PARAMS) {
        if (params.pubkey_size == size) return params.algo;
    }
    return std::nullopt;
}

std::optional<Algo> AlgoFromName(std::string_view name)
{
    for (const AlgoParams& params : ALL_PARAMS) {
        if (name == params.name) return params.algo;
    }
    return std::nullopt;
}

namespace detail {

size_t KeyGenInputSize(Algo algo)
{
    switch (algo) {
    case Algo::ML_DSA_44:
    case Algo::ML_DSA_87:
        return MLDSA_KEYGEN_INPUT_SIZE;
    case Algo::SLH_DSA_SHA2_128S:
        return SLHDSA_KEYGEN_INPUT_SIZE;
    }
    return 0;
}

std::vector<unsigned char> ExpandSeed(Algo algo, std::span<const unsigned char> seed)
{
    const size_t out_size{KeyGenInputSize(algo)};
    if (out_size == 0 || seed.size() != SEED_SIZE) return {};

    std::array<unsigned char, KEYGEN_DOMAIN.size() + 1 + SEED_SIZE> in;
    std::memcpy(in.data(), KEYGEN_DOMAIN.data(), KEYGEN_DOMAIN.size());
    in[KEYGEN_DOMAIN.size()] = static_cast<unsigned char>(algo);
    std::memcpy(in.data() + KEYGEN_DOMAIN.size() + 1, seed.data(), SEED_SIZE);

    std::vector<unsigned char> out(out_size);
    shake256(out.data(), out.size(), in.data(), in.size());
    Wipe(in);
    return out;
}

bool KeyGenInternal(Algo algo, std::span<const unsigned char> input,
                    std::vector<unsigned char>& pubkey, std::vector<unsigned char>& seckey)
{
    pubkey.clear();
    seckey.clear();
    const AlgoParams* params = FindParams(algo);
    if (params == nullptr || input.size() != KeyGenInputSize(algo)) return false;

    pubkey.resize(params->pubkey_size);
    seckey.resize(params->seckey_size);
    int ret{-1};
    switch (algo) {
    case Algo::ML_DSA_44:
        ret = pqcrystals_dilithium2_ref_seed_keypair(pubkey.data(), seckey.data(), input.data());
        break;
    case Algo::ML_DSA_87:
        ret = pqcrystals_dilithium5_ref_seed_keypair(pubkey.data(), seckey.data(), input.data());
        break;
    case Algo::SLH_DSA_SHA2_128S:
        ret = crypto_sign_seed_keypair(pubkey.data(), seckey.data(), input.data());
        break;
    }
    if (ret != 0) {
        Wipe(seckey);
        pubkey.clear();
        seckey.clear();
        return false;
    }
    return true;
}

} // namespace detail

bool KeyGenFromSeed(Algo algo, std::span<const unsigned char> seed,
                    std::vector<unsigned char>& pubkey, std::vector<unsigned char>& seckey)
{
    pubkey.clear();
    seckey.clear();
    if (FindParams(algo) == nullptr || seed.size() != SEED_SIZE) return false;
    std::vector<unsigned char> input{detail::ExpandSeed(algo, seed)};
    const bool ok{detail::KeyGenInternal(algo, input, pubkey, seckey)};
    Wipe(input);
    return ok;
}

bool Sign(Algo algo, std::span<const unsigned char> seckey, std::span<const unsigned char> msg,
          std::vector<unsigned char>& sig)
{
    sig.clear();
    const AlgoParams* params = FindParams(algo);
    if (params == nullptr || seckey.size() != params->seckey_size) return false;

    sig.resize(params->sig_size);
    size_t siglen{0};
    int ret{-1};
    switch (algo) {
    case Algo::ML_DSA_44:
        ret = pqcrystals_dilithium2_ref_signature_internal(sig.data(), &siglen, NonNullData(msg), msg.size(),
                                                           PURE_EMPTY_CTX_PREFIX.data(), PURE_EMPTY_CTX_PREFIX.size(),
                                                           MLDSA_DETERMINISTIC_RND.data(), seckey.data());
        break;
    case Algo::ML_DSA_87:
        ret = pqcrystals_dilithium5_ref_signature_internal(sig.data(), &siglen, NonNullData(msg), msg.size(),
                                                           PURE_EMPTY_CTX_PREFIX.data(), PURE_EMPTY_CTX_PREFIX.size(),
                                                           MLDSA_DETERMINISTIC_RND.data(), seckey.data());
        break;
    case Algo::SLH_DSA_SHA2_128S: {
        const std::vector<unsigned char> mprime{SlhDsaPureMessage(msg)};
        // SK = SK.seed || SK.prf || PK.seed || PK.root; the deterministic
        // variant uses PK.seed as opt_rand.
        const unsigned char* pk_seed{seckey.data() + 2 * SPX_N};
        ret = crypto_sign_signature_with_optrand(sig.data(), &siglen, mprime.data(), mprime.size(), pk_seed,
                                                 seckey.data());
        break;
    }
    }
    if (ret != 0 || siglen != params->sig_size) {
        sig.clear();
        return false;
    }
    return true;
}

bool Verify(Algo algo, std::span<const unsigned char> pubkey, std::span<const unsigned char> msg,
            std::span<const unsigned char> sig)
{
    const AlgoParams* params = FindParams(algo);
    if (params == nullptr || pubkey.size() != params->pubkey_size || sig.size() != params->sig_size) return false;

    // ML-DSA.Verify with ctx = "" builds the same two-byte M' prefix internally.
    static const unsigned char EMPTY_CTX{0};
    switch (algo) {
    case Algo::ML_DSA_44:
        return pqcrystals_dilithium2_ref_verify(sig.data(), sig.size(), NonNullData(msg), msg.size(),
                                                &EMPTY_CTX, 0, pubkey.data()) == 0;
    case Algo::ML_DSA_87:
        return pqcrystals_dilithium5_ref_verify(sig.data(), sig.size(), NonNullData(msg), msg.size(),
                                                &EMPTY_CTX, 0, pubkey.data()) == 0;
    case Algo::SLH_DSA_SHA2_128S: {
        const std::vector<unsigned char> mprime{SlhDsaPureMessage(msg)};
        return crypto_sign_verify(sig.data(), sig.size(), mprime.data(), mprime.size(), pubkey.data()) == 0;
    }
    }
    return false;
}

} // namespace pqc
