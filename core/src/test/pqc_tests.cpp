// Copyright (c) 2026 The Bitcoin2x developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <crypto/hex_base.h>
#include <crypto/sha256.h>
#include <pqc/pqc.h>
#include <pqc/pqc_internal.h>
#include <pqc/test/acvp_vectors.h>
#include <test/util/setup_common.h>
#include <util/strencodings.h>

#include <array>
#include <cstddef>
#include <map>
#include <optional>
#include <span>
#include <string>
#include <utility>
#include <vector>

#include <boost/test/unit_test.hpp>

namespace {

using pqc::Algo;
using Bytes = std::vector<unsigned char>;

constexpr std::array<Algo, 3> ALL_ALGOS{Algo::ML_DSA_44, Algo::ML_DSA_87, Algo::SLH_DSA_SHA2_128S};

std::string Sha256Hex(std::span<const unsigned char> data)
{
    unsigned char out[CSHA256::OUTPUT_SIZE];
    CSHA256().Write(data.data(), data.size()).Finalize(out);
    return HexStr(out);
}

//! len consecutive byte values starting at start (wrapping at 0xff).
Bytes Counting(unsigned char start, size_t len = 32)
{
    Bytes out(len);
    for (size_t i = 0; i < len; ++i) out[i] = static_cast<unsigned char>(start + i);
    return out;
}

//! The key, message and signature used by most tests: seed 00 01 .. 1f,
//! message 80 81 .. 9f (standing in for a 32-byte BIP 342 sighash).
struct Fixture {
    Bytes pubkey;
    Bytes seckey;
    Bytes msg{Counting(0x80)};
    Bytes sig;
};

//! Computed once per algorithm and shared by the test cases, because
//! SLH-DSA-SHA2-128s signing takes most of a second.
const Fixture& GetFixture(Algo algo)
{
    static std::map<Algo, Fixture> cache;
    auto it{cache.find(algo)};
    if (it == cache.end()) {
        Fixture f;
        BOOST_REQUIRE(pqc::KeyGenFromSeed(algo, Counting(0x00), f.pubkey, f.seckey));
        BOOST_REQUIRE(pqc::Sign(algo, f.seckey, f.msg, f.sig));
        it = cache.emplace(algo, std::move(f)).first;
    }
    return it->second;
}

//! Values below were computed once with this implementation and are pinned
//! so that the BTCX key derivation and signing never change silently (wallets
//! depend on them). Independent checks done when pinning: the seed expansion
//! against Python's hashlib.shake_256, and the ML-DSA public keys and
//! signatures against OpenSSL 4.0 (ML-DSA keygen from xi, verify). SLH-DSA
//! has no second implementation in the tree; its FIPS 205 conformance is
//! covered by the ACVP vectors below.
struct PinnedVector {
    Algo algo;
    const char* expanded_seed; //!< detail::ExpandSeed(algo, 00 01 .. 1f)
    const char* pubkey_sha256;
    const char* seckey_sha256;
    const char* sig_sha256; //!< Sign(seckey, 80 81 .. 9f)
};

constexpr std::array<PinnedVector, 3> PINNED{{
    {Algo::ML_DSA_44,
     "8da4d6d8235ee02f93caa037f40f9bb7e6a8a90e7bbee8002dfc6e147e978720",
     "8ae36f0a3fab403b12de1be0a35a7065bc4ad8987e618e77d960fec4606406dd",
     "e40f7c13fd4152887a13de6817153fcbe3b5331dcae37a8936049d8388fc75e9",
     "2aa42b5d1a8f9d6e40af42615c52099662a5962faf3a71de9048d03c93c67276"},
    {Algo::ML_DSA_87,
     "ea1f8c8a09ea850f318890b1d658f9f14966050d433166dbf7d605ae6436c39f",
     "00e9215a40ed3ee3a51503fcd62b229162c4a7623916a14fbc49a815bdcd85ab",
     "e5741b33aee2c089565c0c20c0624c9859c553e4912ec0a3d8abd73ce7af2d7c",
     "542f42d04a1cbb042a154187876e1c4baa3e323bd06e0cdd7bc1f1bc05618d17"},
    {Algo::SLH_DSA_SHA2_128S,
     "cecfd2bcd627a3a87a18d33484a1b905210f67f0626f9653de0422b51b8cce29aa882579ef2dfe701ab37ff70c2d74f7",
     "512a75d89f72c1b33bd391fee36888e96d58f4826b8d9380785cbf77b914cf35",
     "e4962e1481cadf6ada9df768aa0b8ab0685bce24967a2123b135440a94d2d34d",
     "719762c3017b2bb65dbad7a316bd389ffbc7ae21586600c785121baa52b91744"},
}};

} // namespace

BOOST_FIXTURE_TEST_SUITE(pqc_tests, BasicTestingSetup)

BOOST_AUTO_TEST_CASE(params)
{
    BOOST_CHECK_EQUAL(pqc::SEED_SIZE, 32U);

    const auto& p44 = pqc::GetParams(Algo::ML_DSA_44);
    BOOST_CHECK(p44.algo == Algo::ML_DSA_44);
    BOOST_CHECK_EQUAL(std::string{p44.name}, "mldsa44");
    BOOST_CHECK_EQUAL(p44.pubkey_size, 1312U);
    BOOST_CHECK_EQUAL(p44.seckey_size, 2560U);
    BOOST_CHECK_EQUAL(p44.sig_size, 2420U);

    const auto& p87 = pqc::GetParams(Algo::ML_DSA_87);
    BOOST_CHECK(p87.algo == Algo::ML_DSA_87);
    BOOST_CHECK_EQUAL(std::string{p87.name}, "mldsa87");
    BOOST_CHECK_EQUAL(p87.pubkey_size, 2592U);
    BOOST_CHECK_EQUAL(p87.seckey_size, 4896U);
    BOOST_CHECK_EQUAL(p87.sig_size, 4627U);

    const auto& slh = pqc::GetParams(Algo::SLH_DSA_SHA2_128S);
    BOOST_CHECK(slh.algo == Algo::SLH_DSA_SHA2_128S);
    BOOST_CHECK_EQUAL(std::string{slh.name}, "slhdsa128s");
    BOOST_CHECK_EQUAL(slh.pubkey_size, 32U);
    BOOST_CHECK_EQUAL(slh.seckey_size, 64U);
    BOOST_CHECK_EQUAL(slh.sig_size, 7856U);

    // Consensus picks the algorithm from the public key length.
    BOOST_CHECK(p44.pubkey_size != p87.pubkey_size);
    BOOST_CHECK(p44.pubkey_size != slh.pubkey_size);
    BOOST_CHECK(p87.pubkey_size != slh.pubkey_size);

    BOOST_CHECK_EQUAL(pqc::detail::KeyGenInputSize(Algo::ML_DSA_44), 32U);
    BOOST_CHECK_EQUAL(pqc::detail::KeyGenInputSize(Algo::ML_DSA_87), 32U);
    BOOST_CHECK_EQUAL(pqc::detail::KeyGenInputSize(Algo::SLH_DSA_SHA2_128S), 48U);
    BOOST_CHECK_EQUAL(pqc::detail::KeyGenInputSize(static_cast<Algo>(0)), 0U);
}

BOOST_AUTO_TEST_CASE(algo_lookup)
{
    for (Algo algo : ALL_ALGOS) {
        const auto& params = pqc::GetParams(algo);
        BOOST_CHECK(pqc::AlgoFromPubKeySize(params.pubkey_size) == algo);
        BOOST_CHECK(pqc::AlgoFromName(params.name) == algo);
        // Secret key and signature sizes are not public key sizes.
        BOOST_CHECK(pqc::AlgoFromPubKeySize(params.seckey_size) == std::nullopt);
        BOOST_CHECK(pqc::AlgoFromPubKeySize(params.sig_size) == std::nullopt);
        BOOST_CHECK(pqc::AlgoFromPubKeySize(params.pubkey_size - 1) == std::nullopt);
        BOOST_CHECK(pqc::AlgoFromPubKeySize(params.pubkey_size + 1) == std::nullopt);
    }
    BOOST_CHECK(pqc::AlgoFromPubKeySize(0) == std::nullopt);
    BOOST_CHECK(pqc::AlgoFromPubKeySize(33) == std::nullopt); // compressed secp256k1 key
    // Algorithm IDs (the byte in front of a key in a 0xc2 leaf) are fixed by consensus.
    BOOST_CHECK(pqc::AlgoFromId(1) == Algo::ML_DSA_44);
    BOOST_CHECK(pqc::AlgoFromId(2) == Algo::ML_DSA_87);
    BOOST_CHECK(pqc::AlgoFromId(3) == Algo::SLH_DSA_SHA2_128S);
    for (const int id : {0, 4, 0x80, 0xff}) BOOST_CHECK(pqc::AlgoFromId(id) == std::nullopt);
    for (const char* bad : {"", "mldsa", "mldsa65", "MLDSA44", "ML-DSA-44", "mldsa44 ", "slhdsa128f", "slhdsa"}) {
        BOOST_CHECK(pqc::AlgoFromName(bad) == std::nullopt);
    }
}

BOOST_AUTO_TEST_CASE(keygen_determinism)
{
    const Bytes seed_a{Counting(0x00)};
    Bytes seed_b{seed_a};
    seed_b[31] ^= 0x01;
    for (Algo algo : ALL_ALGOS) {
        const auto& params = pqc::GetParams(algo);
        Bytes pk1, sk1, pk2, sk2, pk3, sk3;
        BOOST_REQUIRE(pqc::KeyGenFromSeed(algo, seed_a, pk1, sk1));
        BOOST_CHECK_EQUAL(pk1.size(), params.pubkey_size);
        BOOST_CHECK_EQUAL(sk1.size(), params.seckey_size);
        BOOST_REQUIRE(pqc::KeyGenFromSeed(algo, seed_a, pk2, sk2));
        BOOST_CHECK(pk1 == pk2);
        BOOST_CHECK(sk1 == sk2);
        BOOST_REQUIRE(pqc::KeyGenFromSeed(algo, seed_b, pk3, sk3));
        BOOST_CHECK(pk1 != pk3);
        BOOST_CHECK(sk1 != sk3);

        // KeyGenFromSeed is KeyGenInternal over the documented seed expansion.
        const Bytes input{pqc::detail::ExpandSeed(algo, seed_a)};
        BOOST_CHECK_EQUAL(input.size(), pqc::detail::KeyGenInputSize(algo));
        BOOST_REQUIRE(pqc::detail::KeyGenInternal(algo, input, pk2, sk2));
        BOOST_CHECK(pk1 == pk2);
        BOOST_CHECK(sk1 == sk2);

        if (algo == Algo::SLH_DSA_SHA2_128S) {
            // FIPS 205: SK = SK.seed || SK.prf || PK.seed || PK.root, PK = PK.seed || PK.root.
            BOOST_CHECK(Bytes(sk1.begin(), sk1.begin() + 48) == input);
            BOOST_CHECK(Bytes(sk1.begin() + 32, sk1.end()) == pk1);
        } else {
            // FIPS 204: pk and sk both start with rho.
            BOOST_CHECK(Bytes(pk1.begin(), pk1.begin() + 32) == Bytes(sk1.begin(), sk1.begin() + 32));
        }

        // Bad seeds are rejected and leave empty outputs.
        for (size_t bad_size : {size_t{0}, size_t{31}, size_t{33}, size_t{64}}) {
            BOOST_CHECK(!pqc::KeyGenFromSeed(algo, Bytes(bad_size, 0x42), pk2, sk2));
            BOOST_CHECK(pk2.empty() && sk2.empty());
            BOOST_CHECK(pqc::detail::ExpandSeed(algo, Bytes(bad_size, 0x42)).empty());
        }
        BOOST_CHECK(!pqc::detail::KeyGenInternal(algo, Bytes(input.size() + 1, 0), pk2, sk2));
    }

    // The algorithm is part of the derivation: one seed, unrelated keys.
    BOOST_CHECK(pqc::detail::ExpandSeed(Algo::ML_DSA_44, seed_a) != pqc::detail::ExpandSeed(Algo::ML_DSA_87, seed_a));

    Bytes pk, sk;
    for (Algo bad : {static_cast<Algo>(0), static_cast<Algo>(4), static_cast<Algo>(0xff)}) {
        BOOST_CHECK(!pqc::KeyGenFromSeed(bad, seed_a, pk, sk));
        BOOST_CHECK(pqc::detail::ExpandSeed(bad, seed_a).empty());
    }
}

BOOST_AUTO_TEST_CASE(pinned_vectors)
{
    for (const PinnedVector& v : PINNED) {
        const auto& params = pqc::GetParams(v.algo);
        BOOST_TEST_MESSAGE("pinned vector " << params.name);
        BOOST_CHECK_EQUAL(HexStr(pqc::detail::ExpandSeed(v.algo, Counting(0x00))), v.expanded_seed);
        const Fixture& f{GetFixture(v.algo)};
        BOOST_CHECK_EQUAL(Sha256Hex(f.pubkey), v.pubkey_sha256);
        BOOST_CHECK_EQUAL(Sha256Hex(f.seckey), v.seckey_sha256);
        BOOST_CHECK_EQUAL(Sha256Hex(f.sig), v.sig_sha256);
        BOOST_CHECK(pqc::Verify(v.algo, f.pubkey, f.msg, f.sig));
    }
    // The SLH-DSA public key is short enough to pin in full.
    Bytes pk, sk;
    BOOST_REQUIRE(pqc::KeyGenFromSeed(Algo::SLH_DSA_SHA2_128S, Counting(0x00), pk, sk));
    BOOST_CHECK_EQUAL(HexStr(pk), "aa882579ef2dfe701ab37ff70c2d74f7076b1e8de03503ef59c5f90de4a4046d");
}

BOOST_AUTO_TEST_CASE(sign_verify)
{
    for (Algo algo : ALL_ALGOS) {
        const auto& params = pqc::GetParams(algo);
        BOOST_TEST_MESSAGE("sign/verify " << params.name);
        const Fixture& f{GetFixture(algo)};
        BOOST_CHECK_EQUAL(f.sig.size(), params.sig_size);
        BOOST_CHECK(pqc::Verify(algo, f.pubkey, f.msg, f.sig));

        // Deterministic: the same key and message always give the same signature.
        Bytes sig2;
        BOOST_REQUIRE(pqc::Sign(algo, f.seckey, f.msg, sig2));
        BOOST_CHECK(sig2 == f.sig);

        // Empty message.
        Bytes empty_sig;
        BOOST_REQUIRE(pqc::Sign(algo, f.seckey, {}, empty_sig));
        BOOST_CHECK(empty_sig != f.sig);
        BOOST_CHECK(pqc::Verify(algo, f.pubkey, {}, empty_sig));
        BOOST_CHECK(!pqc::Verify(algo, f.pubkey, f.msg, empty_sig));
        BOOST_CHECK(!pqc::Verify(algo, f.pubkey, {}, f.sig));

        if (algo != Algo::SLH_DSA_SHA2_128S) { // SLH-DSA signing is slow; its long message case is an ACVP vector
            const Bytes long_msg{Counting(0x01, 1000)};
            Bytes long_sig;
            BOOST_REQUIRE(pqc::Sign(algo, f.seckey, long_msg, long_sig));
            BOOST_CHECK(pqc::Verify(algo, f.pubkey, long_msg, long_sig));
            BOOST_CHECK(!pqc::Verify(algo, f.pubkey, f.msg, long_sig));
        }
    }
}

BOOST_AUTO_TEST_CASE(verify_rejects)
{
    for (Algo algo : ALL_ALGOS) {
        const auto& params = pqc::GetParams(algo);
        BOOST_TEST_MESSAGE("verify rejects " << params.name);
        const Fixture& f{GetFixture(algo)};
        BOOST_REQUIRE(pqc::Verify(algo, f.pubkey, f.msg, f.sig));

        // Wrong message.
        for (size_t pos : {size_t{0}, size_t{31}}) {
            Bytes msg{f.msg};
            msg[pos] ^= 0x01;
            BOOST_CHECK(!pqc::Verify(algo, f.pubkey, msg, f.sig));
        }
        Bytes longer_msg{f.msg};
        longer_msg.push_back(0x00);
        BOOST_CHECK(!pqc::Verify(algo, f.pubkey, longer_msg, f.sig));
        BOOST_CHECK(!pqc::Verify(algo, f.pubkey, Bytes(f.msg.begin(), f.msg.end() - 1), f.sig));

        // Flipped signature bits: start, middle and end of the encoding.
        for (size_t pos : {size_t{0}, f.sig.size() / 2, f.sig.size() - 1}) {
            for (unsigned char bit : {0x01, 0x80}) {
                Bytes sig{f.sig};
                sig[pos] ^= bit;
                BOOST_CHECK(!pqc::Verify(algo, f.pubkey, f.msg, sig));
            }
        }

        // Flipped public key bits.
        for (size_t pos : {size_t{0}, f.pubkey.size() - 1}) {
            Bytes pubkey{f.pubkey};
            pubkey[pos] ^= 0x01;
            BOOST_CHECK(!pqc::Verify(algo, pubkey, f.msg, f.sig));
        }

        // Another key.
        Bytes other_pk, other_sk;
        BOOST_REQUIRE(pqc::KeyGenFromSeed(algo, Counting(0x01), other_pk, other_sk));
        BOOST_CHECK(!pqc::Verify(algo, other_pk, f.msg, f.sig));

        // Wrong-size public keys.
        Bytes pk_long{f.pubkey};
        pk_long.push_back(0x00);
        BOOST_CHECK(!pqc::Verify(algo, pk_long, f.msg, f.sig));
        BOOST_CHECK(!pqc::Verify(algo, Bytes(f.pubkey.begin(), f.pubkey.end() - 1), f.msg, f.sig));
        BOOST_CHECK(!pqc::Verify(algo, {}, f.msg, f.sig));

        // Wrong-size signatures.
        Bytes sig_long{f.sig};
        sig_long.push_back(0x00);
        BOOST_CHECK(!pqc::Verify(algo, f.pubkey, f.msg, sig_long));
        BOOST_CHECK(!pqc::Verify(algo, f.pubkey, f.msg, Bytes(f.sig.begin(), f.sig.end() - 1)));
        BOOST_CHECK(!pqc::Verify(algo, f.pubkey, f.msg, {}));
        BOOST_CHECK(!pqc::Verify(algo, f.pubkey, f.msg, Bytes(params.sig_size + 1000, 0x00)));

        // Right sizes for another algorithm.
        for (Algo other : ALL_ALGOS) {
            if (other == algo) continue;
            BOOST_CHECK(!pqc::Verify(other, f.pubkey, f.msg, f.sig));
        }

        // All-zero inputs of the right size.
        BOOST_CHECK(!pqc::Verify(algo, Bytes(params.pubkey_size, 0x00), f.msg, Bytes(params.sig_size, 0x00)));
        BOOST_CHECK(!pqc::Verify(algo, f.pubkey, f.msg, Bytes(params.sig_size, 0x00)));
        BOOST_CHECK(!pqc::Verify(algo, f.pubkey, f.msg, Bytes(params.sig_size, 0xff)));
    }

    for (Algo bad : {static_cast<Algo>(0), static_cast<Algo>(4)}) {
        BOOST_CHECK(!pqc::Verify(bad, Bytes(32, 0), Bytes(32, 0), Bytes(7856, 0)));
    }
}

BOOST_AUTO_TEST_CASE(sign_rejects)
{
    const Bytes msg{Counting(0x80)};
    for (Algo algo : ALL_ALGOS) {
        const auto& params = pqc::GetParams(algo);
        Bytes sig{0x01};
        for (size_t bad_size : {size_t{0}, params.seckey_size - 1, params.seckey_size + 1, size_t{32}}) {
            BOOST_CHECK(!pqc::Sign(algo, Bytes(bad_size, 0x42), msg, sig));
            BOOST_CHECK(sig.empty());
        }
    }
    Bytes sig;
    BOOST_CHECK(!pqc::Sign(static_cast<Algo>(0), Bytes(64, 0x42), msg, sig));
}

BOOST_AUTO_TEST_CASE(acvp_keygen_vectors)
{
    for (const auto& v : pqc_test_vectors::ACVP_KEYGEN) {
        BOOST_TEST_MESSAGE(v.source);
        const Bytes input{ParseHex(v.input)};
        BOOST_REQUIRE_EQUAL(input.size(), pqc::detail::KeyGenInputSize(v.algo));
        Bytes pk, sk;
        BOOST_REQUIRE(pqc::detail::KeyGenInternal(v.algo, input, pk, sk));
        BOOST_CHECK_EQUAL(Sha256Hex(pk), v.pubkey_sha256);
        BOOST_CHECK_EQUAL(Sha256Hex(sk), v.seckey_sha256);
    }
}

BOOST_AUTO_TEST_CASE(acvp_siggen_vectors)
{
    for (const auto& v : pqc_test_vectors::ACVP_SIGGEN) {
        BOOST_TEST_MESSAGE(v.source);
        const auto& params = pqc::GetParams(v.algo);
        const Bytes sk{ParseHex(v.seckey)};
        const Bytes pk{ParseHex(v.pubkey)};
        const Bytes msg{ParseHex(v.msg)};
        BOOST_REQUIRE_EQUAL(sk.size(), params.seckey_size);
        BOOST_REQUIRE_EQUAL(pk.size(), params.pubkey_size);
        BOOST_REQUIRE(pqc::AlgoFromPubKeySize(pk.size()) == v.algo);
        Bytes sig;
        BOOST_REQUIRE(pqc::Sign(v.algo, sk, msg, sig));
        BOOST_CHECK_EQUAL(Sha256Hex(sig), v.sig_sha256);
        BOOST_CHECK(pqc::Verify(v.algo, pk, msg, sig));
        Bytes bad_msg{msg};
        bad_msg[0] ^= 0x01;
        BOOST_CHECK(!pqc::Verify(v.algo, pk, bad_msg, sig));
    }
}

BOOST_AUTO_TEST_SUITE_END()
