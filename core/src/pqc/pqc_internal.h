// Copyright (c) 2026 The Bitcoin2x developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#ifndef BITCOIN_PQC_PQC_INTERNAL_H
#define BITCOIN_PQC_PQC_INTERNAL_H

//! Lower-level entry points behind pqc.h. They exist so tests can check the
//! FIPS key generation against NIST ACVP vectors (which start from the raw
//! FIPS inputs, not from a BTCX seed) and so the BTCX seed expansion can be
//! checked on its own. Consensus and wallet code should use pqc.h only.

#include <pqc/pqc.h>

#include <cstddef>
#include <span>
#include <string_view>
#include <vector>

namespace pqc::detail {

//! Domain separation string of the KeyGenFromSeed expansion (18 ASCII bytes,
//! no terminator, no length prefix).
inline constexpr std::string_view KEYGEN_DOMAIN{"BTCX/pqc/keygen/v1"};

//! Bytes of FIPS key generation input for an algorithm: 32 for ML-DSA (the
//! FIPS 204 seed xi), 48 for SLH-DSA-SHA2-128s (FIPS 205 SK.seed || SK.prf ||
//! PK.seed, 16 bytes each). 0 for an unknown algorithm.
size_t KeyGenInputSize(Algo algo);

//! The BTCX seed expansion used by KeyGenFromSeed:
//!   SHAKE256(KEYGEN_DOMAIN || uint8_t(algo) || seed, KeyGenInputSize(algo))
//! Returns an empty vector for an unknown algorithm or a seed that is not
//! SEED_SIZE bytes.
std::vector<unsigned char> ExpandSeed(Algo algo, std::span<const unsigned char> seed);

//! FIPS 204 ML-DSA.KeyGen_internal(xi), or FIPS 205
//! slh_keygen_internal(SK.seed, SK.prf, PK.seed) with the three values
//! concatenated in that order. input must be KeyGenInputSize(algo) bytes.
//! Returns false (and clears both outputs) on bad input.
bool KeyGenInternal(Algo algo, std::span<const unsigned char> input,
                    std::vector<unsigned char>& pubkey, std::vector<unsigned char>& seckey);

} // namespace pqc::detail

#endif // BITCOIN_PQC_PQC_INTERNAL_H
