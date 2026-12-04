// Copyright (c) 2026 The BTCX developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <addresstype.h>
#include <key_io.h>
#include <pqc/pqc.h>
#include <policy/policy.h>
#include <primitives/transaction.h>
#include <script/interpreter.h>
#include <script/script.h>
#include <script/script_error.h>
#include <script/solver.h>
#include <test/data/p2mr_construction.json.h>
#include <test/util/json.h>
#include <test/util/setup_common.h>
#include <test/util/transaction_utils.h>
#include <uint256.h>
#include <univalue.h>
#include <util/strencodings.h>

#include <boost/test/unit_test.hpp>

#include <array>
#include <cstdint>
#include <string>
#include <vector>

// BTCX: BIP 360 Pay-to-Merkle-Root construction vectors and spend rules, plus the
// post-quantum leaf version 0xc2 (docs/btcx-pq-leaf.md).
//
// src/test/data/p2mr_construction.json is copied unchanged from
// bitcoin/bips bip-0360/ref-impl/common/tests/data/ (BSD-3-Clause).

namespace {

void FlattenLeaves(const UniValue& tree, std::vector<UniValue>& leaves)
{
    if (tree.isArray()) {
        for (const UniValue& sub : tree.getValues()) FlattenLeaves(sub, leaves);
    } else if (tree.isObject()) {
        leaves.push_back(tree);
    }
}

//! 32 bytes in the order they are written (the vectors' leaf hashes and roots are not reversed).
uint256 Bytes32(const std::string& hex)
{
    const auto bytes{ParseHex(hex)};
    BOOST_REQUIRE_EQUAL(bytes.size(), 32U);
    return uint256{bytes};
}

CScript P2MRScriptPubKey(const uint256& root)
{
    return CScript{} << OP_2 << std::vector<unsigned char>(root.begin(), root.end());
}

//! Control block for one of two sibling leaves: control byte, then the sibling's leaf hash.
std::vector<unsigned char> ControlBlock(uint8_t leaf_version, const uint256& sibling)
{
    std::vector<unsigned char> control{static_cast<unsigned char>(leaf_version | 1)};
    control.insert(control.end(), sibling.begin(), sibling.end());
    return control;
}

uint256 BranchHash(const uint256& a, const uint256& b)
{
    // BIP 341 TapBranch: the two child hashes in lexicographic order.
    HashWriter ss{HASHER_TAPBRANCH};
    if (std::lexicographical_compare(a.begin(), a.end(), b.begin(), b.end())) {
        ss << a << b;
    } else {
        ss << b << a;
    }
    return ss.GetSHA256();
}

struct P2MRSpend {
    CMutableTransaction credit;
    CMutableTransaction spend;
    CScript spk;

    P2MRSpend(const CScript& leaf, uint8_t leaf_version, const CScript& other_leaf)
    {
        const uint256 leaf_hash{ComputeTapleafHash(leaf_version, leaf)};
        const uint256 other_hash{ComputeTapleafHash(TAPROOT_LEAF_TAPSCRIPT, other_leaf)};
        spk = P2MRScriptPubKey(BranchHash(leaf_hash, other_hash));
        credit = BuildCreditingTransaction(spk, 100000);
        CScriptWitness witness;
        witness.stack.emplace_back(leaf.begin(), leaf.end());
        witness.stack.push_back(ControlBlock(leaf_version, other_hash));
        spend = BuildSpendingTransaction(CScript{}, witness, CTransaction{credit});
    }

    std::vector<std::vector<unsigned char>>& Stack() { return spend.vin[0].scriptWitness.stack; }

    bool Verify(script_verify_flags flags, ScriptError& err)
    {
        PrecomputedTransactionData txdata;
        txdata.Init(spend, {credit.vout[0]});
        MutableTransactionSignatureChecker checker(&spend, 0, credit.vout[0].nValue, txdata, MissingDataBehavior::ASSERT_FAIL);
        return VerifyScript(CScript{}, spk, &spend.vin[0].scriptWitness, flags, checker, &err);
    }

    //! BIP 342 signature hash of input 0 for a leaf, as OP_CHECKSIGPQ computes it.
    uint256 SigHash(const CScript& leaf, uint8_t leaf_version, uint8_t hashtype)
    {
        PrecomputedTransactionData txdata;
        txdata.Init(spend, {credit.vout[0]});
        ScriptExecutionData execdata;
        execdata.m_annex_init = true;
        execdata.m_annex_present = false;
        execdata.m_tapleaf_hash_init = true;
        execdata.m_tapleaf_hash = ComputeTapleafHash(leaf_version, leaf);
        execdata.m_codeseparator_pos_init = true;
        execdata.m_codeseparator_pos = 0xFFFFFFFFUL;
        uint256 hash;
        BOOST_REQUIRE(SignatureHashSchnorr(hash, execdata, spend, 0, hashtype, SigVersion::P2MR_PQ, txdata, MissingDataBehavior::ASSERT_FAIL));
        return hash;
    }
};

constexpr script_verify_flags CONSENSUS_FLAGS{SCRIPT_VERIFY_P2SH | SCRIPT_VERIFY_WITNESS | SCRIPT_VERIFY_TAPROOT | SCRIPT_VERIFY_P2MR};

} // namespace

BOOST_FIXTURE_TEST_SUITE(p2mr_tests, BasicTestingSetup)

BOOST_AUTO_TEST_CASE(bip360_construction_vectors)
{
    UniValue tests;
    BOOST_REQUIRE(tests.read(json_tests::p2mr_construction));
    int checked{0};
    for (const UniValue& vec : tests["test_vectors"].getValues()) {
        const UniValue& expected{vec["expected"]};
        if (!expected.exists("scriptPathControlBlocks")) continue; // error cases are about wallet construction
        const std::string id{vec["id"].get_str()};

        std::vector<UniValue> leaves;
        FlattenLeaves(vec["given"]["scriptTree"], leaves);
        const UniValue& leaf_hashes{vec["intermediary"]["leafHashes"]};
        const UniValue& controls{expected["scriptPathControlBlocks"]};
        BOOST_REQUIRE_EQUAL(leaves.size(), leaf_hashes.size());
        BOOST_REQUIRE_EQUAL(leaves.size(), controls.size());
        const uint256 root{Bytes32(vec["intermediary"]["merkleRoot"].get_str())};

        for (size_t i = 0; i < leaves.size(); ++i) {
            const auto script{ParseHex(leaves[i]["script"].get_str())};
            const uint8_t leaf_version{static_cast<uint8_t>(leaves[i]["leafVersion"].getInt<int>())};
            const uint256 leaf_hash{ComputeTapleafHash(leaf_version, script)};
            BOOST_CHECK_MESSAGE(leaf_hash == Bytes32(leaf_hashes[i].get_str()), id << " leaf " << i);
            const auto control{ParseHex(controls[i].get_str())};
            BOOST_CHECK_EQUAL((control.size() - P2MR_CONTROL_BASE_SIZE) % P2MR_CONTROL_NODE_SIZE, 0U);
            BOOST_CHECK_EQUAL(control[0] & 1, 1);
            BOOST_CHECK_EQUAL(control[0] & TAPROOT_LEAF_MASK, leaf_version);
            BOOST_CHECK_MESSAGE(ComputeP2MRMerkleRoot(control, leaf_hash) == root, id << " control block " << i);
        }

        const CScript spk{P2MRScriptPubKey(root)};
        BOOST_CHECK_EQUAL(HexStr(spk), expected["scriptPubKey"].get_str());
        std::vector<std::vector<unsigned char>> solutions;
        BOOST_CHECK(Solver(spk, solutions) == TxoutType::WITNESS_V2_P2MR);
        CTxDestination dest;
        BOOST_REQUIRE(ExtractDestination(spk, dest));
        BOOST_CHECK_EQUAL(EncodeDestination(dest), expected["bip350Address"].get_str());
        ++checked;
    }
    BOOST_CHECK_EQUAL(checked, 7);
}

BOOST_AUTO_TEST_CASE(p2mr_script_path_rules)
{
    const CScript leaf{CScript{} << OP_TRUE};
    const CScript other{CScript{} << OP_RETURN};
    ScriptError err;

    {
        P2MRSpend s{leaf, TAPROOT_LEAF_TAPSCRIPT, other};
        BOOST_CHECK(s.Verify(CONSENSUS_FLAGS, err));
        // Before activation it is an upgradable witness program: valid, non-standard.
        BOOST_CHECK(s.Verify(CONSENSUS_FLAGS & ~SCRIPT_VERIFY_P2MR, err));
        BOOST_CHECK(!s.Verify((CONSENSUS_FLAGS & ~SCRIPT_VERIFY_P2MR) | SCRIPT_VERIFY_DISCOURAGE_UPGRADABLE_WITNESS_PROGRAM, err));
        BOOST_CHECK_EQUAL(err, SCRIPT_ERR_DISCOURAGE_UPGRADABLE_WITNESS_PROGRAM);
        BOOST_CHECK(s.Verify(STANDARD_SCRIPT_VERIFY_FLAGS, err));
    }
    {
        // The control block's low bit must be set.
        P2MRSpend s{leaf, TAPROOT_LEAF_TAPSCRIPT, other};
        s.Stack().back()[0] &= 0xfe;
        BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS, err));
        BOOST_CHECK_EQUAL(err, SCRIPT_ERR_P2MR_CONTROL_PARITY);
    }
    {
        // Wrong size: not 1 + 32m bytes.
        P2MRSpend s{leaf, TAPROOT_LEAF_TAPSCRIPT, other};
        s.Stack().back().resize(1 + 32 + 1);
        BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS, err));
        BOOST_CHECK_EQUAL(err, SCRIPT_ERR_P2MR_WRONG_CONTROL_SIZE);
    }
    {
        // Path does not commit to the program.
        P2MRSpend s{leaf, TAPROOT_LEAF_TAPSCRIPT, other};
        s.Stack().back()[5] ^= 1;
        BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS, err));
        BOOST_CHECK_EQUAL(err, SCRIPT_ERR_WITNESS_PROGRAM_MISMATCH);
    }
    {
        // One element: no script and control block.
        P2MRSpend s{leaf, TAPROOT_LEAF_TAPSCRIPT, other};
        s.Stack().erase(s.Stack().begin());
        BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS, err));
        BOOST_CHECK_EQUAL(err, SCRIPT_ERR_P2MR_WITNESS_TOO_SHORT);
    }
    {
        // Exactly two elements where the last looks like an annex.
        P2MRSpend s{leaf, TAPROOT_LEAF_TAPSCRIPT, other};
        s.Stack().back() = {ANNEX_TAG};
        BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS, err));
        BOOST_CHECK_EQUAL(err, SCRIPT_ERR_P2MR_WITNESS_TOO_SHORT);
    }
    {
        // An annex after script and control block is allowed by consensus.
        P2MRSpend s{leaf, TAPROOT_LEAF_TAPSCRIPT, other};
        s.Stack().push_back({ANNEX_TAG, 0x01});
        BOOST_CHECK(s.Verify(CONSENSUS_FLAGS, err));
    }
    {
        // The executed leaf must succeed: the OP_RETURN sibling fails.
        P2MRSpend s{other, TAPROOT_LEAF_TAPSCRIPT, leaf};
        BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS, err));
        BOOST_CHECK_EQUAL(err, SCRIPT_ERR_OP_RETURN);
    }
    {
        // Unknown leaf versions succeed (reserved for future soft forks) but are non-standard.
        P2MRSpend s{other, 0xc4, leaf};
        BOOST_CHECK(s.Verify(CONSENSUS_FLAGS, err));
        BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS | SCRIPT_VERIFY_DISCOURAGE_UPGRADABLE_TAPROOT_VERSION, err));
    }
    {
        // A P2SH-wrapped v2 program is not P2MR.
        std::vector<std::vector<unsigned char>> solutions;
        P2MRSpend s{leaf, TAPROOT_LEAF_TAPSCRIPT, other};
        BOOST_CHECK(Solver(GetScriptForDestination(ScriptHash(s.spk)), solutions) == TxoutType::SCRIPTHASH);
    }
}

BOOST_AUTO_TEST_CASE(p2mr_depth_zero)
{
    // BIP 360: with no path nodes the leaf hash must equal the program, and the script is not run.
    const CScript leaf{CScript{} << OP_RETURN};
    const uint256 leaf_hash{ComputeTapleafHash(TAPROOT_LEAF_TAPSCRIPT, leaf)};
    const CScript spk{P2MRScriptPubKey(leaf_hash)};
    CMutableTransaction credit{BuildCreditingTransaction(spk, 1000)};
    CScriptWitness witness;
    witness.stack.emplace_back(leaf.begin(), leaf.end());
    witness.stack.push_back({TAPROOT_LEAF_TAPSCRIPT | 1});
    CMutableTransaction spend{BuildSpendingTransaction(CScript{}, witness, CTransaction{credit})};
    PrecomputedTransactionData txdata;
    txdata.Init(spend, {credit.vout[0]});
    ScriptError err;
    BOOST_CHECK(VerifyScript(CScript{}, spk, &spend.vin[0].scriptWitness, CONSENSUS_FLAGS,
                             MutableTransactionSignatureChecker(&spend, 0, 1000, txdata, MissingDataBehavior::ASSERT_FAIL), &err));
}

BOOST_AUTO_TEST_CASE(pq_leaf_signatures)
{
    std::array<unsigned char, pqc::SEED_SIZE> seed{};
    seed[0] = 0x42;
    std::vector<unsigned char> pubkey, seckey;
    BOOST_REQUIRE(pqc::KeyGenFromSeed(pqc::Algo::ML_DSA_44, seed, pubkey, seckey));
    // The key element is a one-byte algorithm ID followed by the raw key.
    std::vector<unsigned char> key_element{static_cast<unsigned char>(pqc::Algo::ML_DSA_44)};
    key_element.insert(key_element.end(), pubkey.begin(), pubkey.end());
    const CScript leaf{CScript{} << key_element << OP_CHECKSIGPQ};
    const CScript other{CScript{} << OP_RETURN};
    ScriptError err;

    // Pushes over 520 bytes are only allowed in 0xc2 leaves.
    {
        const CScript big_push{CScript{} << pubkey << OP_DROP << OP_TRUE};
        P2MRSpend s{big_push, TAPROOT_LEAF_TAPSCRIPT, other};
        BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS, err));
        BOOST_CHECK_EQUAL(err, SCRIPT_ERR_PUSH_SIZE);
        P2MRSpend pq{big_push, P2MR_LEAF_PQ_TAPSCRIPT, other};
        BOOST_CHECK(pq.Verify(CONSENSUS_FLAGS, err));
    }

    for (const uint8_t hashtype : {uint8_t{SIGHASH_DEFAULT}, uint8_t{SIGHASH_ALL}, uint8_t{SIGHASH_SINGLE | SIGHASH_ANYONECANPAY}}) {
        P2MRSpend s{leaf, P2MR_LEAF_PQ_TAPSCRIPT, other};
        std::vector<unsigned char> sig;
        BOOST_REQUIRE(pqc::Sign(pqc::Algo::ML_DSA_44, seckey, s.SigHash(leaf, P2MR_LEAF_PQ_TAPSCRIPT, hashtype), sig));
        if (hashtype != SIGHASH_DEFAULT) sig.push_back(hashtype);
        s.Stack().insert(s.Stack().begin(), sig);
        BOOST_CHECK_MESSAGE(s.Verify(CONSENSUS_FLAGS, err), ScriptErrorString(err));
        BOOST_CHECK(s.Verify(STANDARD_SCRIPT_VERIFY_FLAGS, err));

        // Flipped bit
        s.Stack()[0][10] ^= 1;
        BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS, err));
        BOOST_CHECK_EQUAL(err, SCRIPT_ERR_PQ_SIG);
        s.Stack()[0][10] ^= 1;

        // Wrong size
        s.Stack()[0].push_back(0x01);
        if (hashtype == SIGHASH_DEFAULT) s.Stack()[0].push_back(0x01);
        BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS, err));
        BOOST_CHECK_EQUAL(err, SCRIPT_ERR_PQ_SIG_SIZE);
    }

    {
        // An explicit SIGHASH_DEFAULT byte is invalid.
        P2MRSpend s{leaf, P2MR_LEAF_PQ_TAPSCRIPT, other};
        std::vector<unsigned char> sig;
        BOOST_REQUIRE(pqc::Sign(pqc::Algo::ML_DSA_44, seckey, s.SigHash(leaf, P2MR_LEAF_PQ_TAPSCRIPT, SIGHASH_DEFAULT), sig));
        sig.push_back(SIGHASH_DEFAULT);
        s.Stack().insert(s.Stack().begin(), sig);
        BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS, err));
        BOOST_CHECK_EQUAL(err, SCRIPT_ERR_PQ_SIG_HASHTYPE);
    }
    {
        // An empty signature makes OP_CHECKSIGPQ push false.
        P2MRSpend s{leaf, P2MR_LEAF_PQ_TAPSCRIPT, other};
        s.Stack().insert(s.Stack().begin(), std::vector<unsigned char>{});
        BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS, err));
        BOOST_CHECK_EQUAL(err, SCRIPT_ERR_EVAL_FALSE);
    }
    {
        // The first byte of the key element is the algorithm ID. A known ID with the wrong key size
        // (for example a bare key with no ID in front) fails the script.
        for (const auto& [id, size] : std::vector<std::pair<uint8_t, size_t>>{{1, 2592}, {1, 1311}, {2, 1312}, {3, 1312}, {3, 31}, {1, 0}, {2, 2593}}) {
            std::vector<unsigned char> element{id};
            element.resize(1 + size, 0x02);
            const CScript bad_leaf{CScript{} << element << OP_CHECKSIGPQ};
            P2MRSpend s{bad_leaf, P2MR_LEAF_PQ_TAPSCRIPT, other};
            s.Stack().insert(s.Stack().begin(), std::vector<unsigned char>(64, 0x01));
            BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS, err));
            BOOST_CHECK_EQUAL(err, SCRIPT_ERR_PQ_PUBKEYTYPE);
        }
        // So does an empty key element.
        const CScript empty_leaf{CScript{} << std::vector<unsigned char>{} << OP_CHECKSIGPQ};
        P2MRSpend s{empty_leaf, P2MR_LEAF_PQ_TAPSCRIPT, other};
        s.Stack().insert(s.Stack().begin(), std::vector<unsigned char>(64, 0x01));
        BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS, err));
        BOOST_CHECK_EQUAL(err, SCRIPT_ERR_PQ_PUBKEYTYPE);
    }
    {
        // An unknown algorithm ID is reserved for soft forks: it succeeds with a non-empty signature
        // under consensus rules (whatever the key size), fails with an empty one, and is non-standard.
        for (const uint8_t id : {uint8_t{0}, uint8_t{4}, uint8_t{0xff}}) {
            std::vector<unsigned char> element{id};
            element.resize(33, 0x02);
            const CScript future_leaf{CScript{} << element << OP_CHECKSIGPQ};
            P2MRSpend s{future_leaf, P2MR_LEAF_PQ_TAPSCRIPT, other};
            s.Stack().insert(s.Stack().begin(), std::vector<unsigned char>(64, 0x01));
            BOOST_CHECK_MESSAGE(s.Verify(CONSENSUS_FLAGS, err), ScriptErrorString(err));
            BOOST_CHECK(!s.Verify(STANDARD_SCRIPT_VERIFY_FLAGS, err));
            BOOST_CHECK_EQUAL(err, SCRIPT_ERR_DISCOURAGE_UPGRADABLE_PUBKEYTYPE);
            P2MRSpend empty_sig{future_leaf, P2MR_LEAF_PQ_TAPSCRIPT, other};
            empty_sig.Stack().insert(empty_sig.Stack().begin(), std::vector<unsigned char>{});
            BOOST_CHECK(!empty_sig.Verify(CONSENSUS_FLAGS, err));
            BOOST_CHECK_EQUAL(err, SCRIPT_ERR_EVAL_FALSE);
        }
    }
    {
        // In a 0xc0 leaf, 0xbb is still OP_SUCCESS187: valid by consensus, non-standard.
        const CScript success_leaf{CScript{} << OP_CHECKSIGPQ};
        P2MRSpend s{success_leaf, TAPROOT_LEAF_TAPSCRIPT, other};
        BOOST_CHECK(s.Verify(CONSENSUS_FLAGS, err));
        BOOST_CHECK(!s.Verify(CONSENSUS_FLAGS | SCRIPT_VERIFY_DISCOURAGE_OP_SUCCESS, err));
        BOOST_CHECK_EQUAL(err, SCRIPT_ERR_DISCOURAGE_OP_SUCCESS);
    }
}

BOOST_AUTO_TEST_SUITE_END()
