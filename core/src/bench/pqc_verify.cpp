// Copyright (c) 2026 The Bitcoin2x developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// BTCX: post-quantum signature verification and signing, the costs behind the validation weights
// of OP_CHECKSIGPQ (docs/btcx-pq-leaf.md). Compare with SignSchnorr / VerifySchnorr-style benches.

#include <bench/bench.h>
#include <key.h>
#include <pqc/pqc.h>
#include <pubkey.h>
#include <random.h>
#include <uint256.h>

#include <array>
#include <cassert>
#include <vector>

namespace {
struct PQKey {
    std::vector<unsigned char> pubkey, seckey, sig;
    uint256 msg;
};

PQKey MakeKey(pqc::Algo algo)
{
    PQKey k;
    std::array<unsigned char, pqc::SEED_SIZE> seed{};
    seed[0] = static_cast<unsigned char>(algo);
    assert(pqc::KeyGenFromSeed(algo, seed, k.pubkey, k.seckey));
    k.msg = uint256::ONE;
    assert(pqc::Sign(algo, k.seckey, k.msg, k.sig));
    return k;
}

void BenchVerify(benchmark::Bench& bench, pqc::Algo algo)
{
    const PQKey k{MakeKey(algo)};
    bench.unit("verify").run([&] {
        const bool ok{pqc::Verify(algo, k.pubkey, k.msg, k.sig)};
        assert(ok);
    });
}

void BenchSign(benchmark::Bench& bench, pqc::Algo algo)
{
    PQKey k{MakeKey(algo)};
    bench.unit("sign").run([&] {
        k.sig.clear();
        const bool ok{pqc::Sign(algo, k.seckey, k.msg, k.sig)};
        assert(ok);
    });
}
} // namespace

static void PQVerifyMLDSA44(benchmark::Bench& bench) { BenchVerify(bench, pqc::Algo::ML_DSA_44); }
static void PQVerifyMLDSA87(benchmark::Bench& bench) { BenchVerify(bench, pqc::Algo::ML_DSA_87); }
static void PQVerifySLHDSA128s(benchmark::Bench& bench) { BenchVerify(bench, pqc::Algo::SLH_DSA_SHA2_128S); }
static void PQSignMLDSA44(benchmark::Bench& bench) { BenchSign(bench, pqc::Algo::ML_DSA_44); }
static void PQSignMLDSA87(benchmark::Bench& bench) { BenchSign(bench, pqc::Algo::ML_DSA_87); }

//! Schnorr (BIP 340) verification, the 50-weight reference the PQ weights are scaled against.
static void PQReferenceVerifySchnorr(benchmark::Bench& bench)
{
    ECC_Context ecc_context{};
    CKey key;
    key.MakeNewKey(true);
    const XOnlyPubKey pub{key.GetPubKey()};
    const uint256 msg{uint256::ONE};
    std::vector<unsigned char> sig(64);
    assert(key.SignSchnorr(msg, sig, nullptr, uint256{}));
    bench.unit("verify").run([&] {
        const bool ok{pub.VerifySchnorr(msg, sig)};
        assert(ok);
    });
}

BENCHMARK(PQVerifyMLDSA44);
BENCHMARK(PQVerifyMLDSA87);
BENCHMARK(PQVerifySLHDSA128s);
BENCHMARK(PQSignMLDSA44);
BENCHMARK(PQSignMLDSA87);
BENCHMARK(PQReferenceVerifySchnorr);
