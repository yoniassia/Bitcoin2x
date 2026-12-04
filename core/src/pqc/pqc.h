// Copyright (c) 2026 The Bitcoin2x developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#ifndef BITCOIN_PQC_PQC_H
#define BITCOIN_PQC_PQC_H

//! Post-quantum signature primitives used by BTCX P2MR leaves (leaf version 0xc2).
//!
//! Algorithms (all NIST-standardised, pure mode, empty context string):
//!  - ML-DSA-44         (FIPS 204)  pk 1312 B, sk 2560 B, sig 2420 B
//!  - ML-DSA-87         (FIPS 204)  pk 2592 B, sk 4896 B, sig 4627 B  (NSA CNSA 2.0)
//!  - SLH-DSA-SHA2-128s (FIPS 205)  pk   32 B, sk   64 B, sig 7856 B  (hash-based)
//!
//! In consensus a public key is carried as a one-byte algorithm ID followed by
//! the raw key (see AlgoFromId), so a new scheme with a colliding key size can be
//! added later. The enum values below are those IDs.
//!
//! This header has no dependency on the rest of Bitcoin Core so it can be
//! compiled and tested on its own.

#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <string_view>
#include <vector>

namespace pqc {

enum class Algo : uint8_t {
    ML_DSA_44 = 1,
    ML_DSA_87 = 2,
    SLH_DSA_SHA2_128S = 3,
};

struct AlgoParams {
    Algo algo;
    const char* name; //!< "mldsa44", "mldsa87", "slhdsa128s"
    size_t pubkey_size;
    size_t seckey_size;
    size_t sig_size;
};

//! Size of the seed every key is derived from.
static constexpr size_t SEED_SIZE = 32;

const AlgoParams& GetParams(Algo algo);
//! The algorithm for a one-byte algorithm ID (the Algo value), or nullopt for an unknown ID.
std::optional<Algo> AlgoFromId(uint8_t id);
//! The algorithm whose raw public key has this size. Only a hint for user input: consensus uses
//! AlgoFromId.
std::optional<Algo> AlgoFromPubKeySize(size_t size);
std::optional<Algo> AlgoFromName(std::string_view name);

//! Deterministically derive a key pair from a 32-byte seed. The same seed and
//! algorithm always give the same key pair. Returns false on bad input.
bool KeyGenFromSeed(Algo algo, std::span<const unsigned char> seed,
                    std::vector<unsigned char>& pubkey, std::vector<unsigned char>& seckey);

//! Deterministic signature over an arbitrary message (BTCX signs the 32-byte
//! BIP 342 signature hash). Returns false on bad input.
bool Sign(Algo algo, std::span<const unsigned char> seckey, std::span<const unsigned char> msg,
          std::vector<unsigned char>& sig);

//! Verify. Returns false for any malformed key or signature size.
bool Verify(Algo algo, std::span<const unsigned char> pubkey, std::span<const unsigned char> msg,
            std::span<const unsigned char> sig);

} // namespace pqc

#endif // BITCOIN_PQC_PQC_H
