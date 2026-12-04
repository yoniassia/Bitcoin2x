// Copyright (c) 2026 The Bitcoin2x developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

//! BTCX RPCs for BIP 360 Pay-to-Merkle-Root (P2MR) outputs and post-quantum keys.
//!
//! These are low-level tools: they build P2MR script trees, derive post-quantum keys from
//! seeds, and sign P2MR inputs. Wallet integration (descriptors) is planned; until then a
//! wallet can watch a P2MR address with importdescriptors addr(...), send to it with
//! sendtoaddress, and spend it with signp2mrtransaction.

#include <rpc/register.h> // IWYU pragma: associated

#include <addresstype.h>
#include <coins.h>
#include <core_io.h>
#include <crypto/sha256.h>
#include <hash.h>
#include <key.h>
#include <key_io.h>
#include <node/coin.h>
#include <policy/policy.h>
#include <pqc/pqc.h>
#include <psbt.h>
#include <primitives/transaction.h>
#include <pubkey.h>
#include <random.h>
#include <rpc/protocol.h>
#include <rpc/request.h>
#include <rpc/server.h>
#include <rpc/server_util.h>
#include <rpc/util.h>
#include <script/interpreter.h>
#include <script/script.h>
#include <script/script_error.h>
#include <streams.h>
#include <support/cleanse.h>
#include <tinyformat.h>
#include <uint256.h>
#include <univalue.h>
#include <util/result.h>
#include <util/strencodings.h>
#include <util/translation.h>

#include <algorithm>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace {

struct Leaf {
    uint8_t leaf_version;
    std::vector<unsigned char> script;
    uint256 hash;
    std::vector<uint256> path; //!< Merkle path from the leaf up to the root
};

std::string AlgoNames()
{
    return "\"mldsa87\" (ML-DSA-87, FIPS 204, NSA CNSA 2.0), \"mldsa44\" (ML-DSA-44, FIPS 204), \"slhdsa128s\" (SLH-DSA-SHA2-128s, FIPS 205)";
}

pqc::Algo ParseAlgo(const UniValue& v)
{
    const std::string name{v.isNull() ? "mldsa87" : v.get_str()};
    const auto algo{pqc::AlgoFromName(name)};
    if (!algo) throw JSONRPCError(RPC_INVALID_PARAMETER, strprintf("Unknown post-quantum algorithm '%s'. Use one of %s", name, AlgoNames()));
    return *algo;
}

std::vector<unsigned char> ParseSeed(const UniValue& v)
{
    std::vector<unsigned char> seed{ParseHexV(v, "seed")};
    if (seed.size() != pqc::SEED_SIZE) throw JSONRPCError(RPC_INVALID_PARAMETER, strprintf("seed must be %d bytes", pqc::SEED_SIZE));
    return seed;
}

//! Leaf script for a single post-quantum key: <algorithm ID || pubkey> OP_CHECKSIGPQ (leaf version 0xc2).
CScript PQLeafScript(pqc::Algo algo, const std::vector<unsigned char>& pubkey)
{
    std::vector<unsigned char> element;
    element.reserve(1 + pubkey.size());
    element.push_back(static_cast<unsigned char>(algo));
    element.insert(element.end(), pubkey.begin(), pubkey.end());
    return CScript() << element << OP_CHECKSIGPQ;
}

//! Build a balanced script tree over the leaves (pairing neighbours, an odd one moves up)
//! and fill each leaf's Merkle path. Returns the root.
uint256 BuildTree(std::vector<Leaf>& leaves)
{
    // Each node: hash plus the indices of the leaves below it.
    std::vector<std::pair<uint256, std::vector<size_t>>> level;
    for (size_t i = 0; i < leaves.size(); ++i) level.push_back({leaves[i].hash, {i}});
    while (level.size() > 1) {
        std::vector<std::pair<uint256, std::vector<size_t>>> next;
        for (size_t i = 0; i + 1 < level.size(); i += 2) {
            auto& [a_hash, a_leaves] = level[i];
            auto& [b_hash, b_leaves] = level[i + 1];
            for (size_t l : a_leaves) leaves[l].path.push_back(b_hash);
            for (size_t l : b_leaves) leaves[l].path.push_back(a_hash);
            std::vector<size_t> joined{a_leaves};
            joined.insert(joined.end(), b_leaves.begin(), b_leaves.end());
            next.push_back({ComputeTapbranchHash(a_hash, b_hash), std::move(joined)});
        }
        if (level.size() % 2 == 1) next.push_back(std::move(level.back()));
        level = std::move(next);
    }
    return level.at(0).first;
}

std::vector<unsigned char> ControlBlock(const Leaf& leaf)
{
    std::vector<unsigned char> control{static_cast<unsigned char>(leaf.leaf_version | 1)};
    for (const uint256& node : leaf.path) control.insert(control.end(), node.begin(), node.end());
    return control;
}

std::optional<int> ParseSighash(const UniValue& v)
{
    if (v.isNull()) return SIGHASH_DEFAULT;
    const auto parsed{SighashFromStr(v.get_str())};
    if (!parsed) throw JSONRPCError(RPC_INVALID_PARAMETER, util::ErrorString(parsed).original);
    return *parsed;
}

//! A signing key from the RPC "keys" argument.
struct SigningKey {
    bool schnorr{false};
    pqc::Algo algo{pqc::Algo::ML_DSA_87};
    CKey key;                          //!< Schnorr private key
    std::vector<unsigned char> seed;   //!< Post-quantum seed
    std::vector<unsigned char> element; //!< The key as it is pushed in a leaf script
};

SigningKey ParseSigningKey(const UniValue& k)
{
    const UniValue& o{k.get_obj()};
    const std::string algo{o.find_value("algorithm").isNull() ? "mldsa87" : o.find_value("algorithm").get_str()};
    SigningKey ret;
    if (algo == "schnorr") {
        ret.schnorr = true;
        ret.key = DecodeSecret(o.find_value("privkey").get_str());
        if (!ret.key.IsValid()) throw JSONRPCError(RPC_INVALID_ADDRESS_OR_KEY, "Invalid private key");
        const XOnlyPubKey xonly{ret.key.GetPubKey()};
        ret.element.assign(xonly.begin(), xonly.end());
    } else {
        ret.algo = ParseAlgo(UniValue{algo});
        ret.seed = ParseSeed(o.find_value("seed"));
        std::vector<unsigned char> pubkey, seckey;
        if (!pqc::KeyGenFromSeed(ret.algo, ret.seed, pubkey, seckey)) throw JSONRPCError(RPC_INTERNAL_ERROR, "Key derivation failed");
        memory_cleanse(seckey.data(), seckey.size());
        ret.element.push_back(static_cast<unsigned char>(ret.algo));
        ret.element.insert(ret.element.end(), pubkey.begin(), pubkey.end());
    }
    return ret;
}

std::vector<unsigned char> SignWithKey(const SigningKey& k, uint8_t leaf_version, const uint256& sighash, int hashtype)
{
    std::vector<unsigned char> sig;
    if (k.schnorr) {
        sig.resize(64);
        uint256 aux;
        GetStrongRandBytes(aux);
        if (!k.key.SignSchnorr(sighash, sig, nullptr, aux)) throw JSONRPCError(RPC_INTERNAL_ERROR, "Schnorr signing failed");
    } else {
        if (leaf_version != P2MR_LEAF_PQ_TAPSCRIPT) throw JSONRPCError(RPC_INVALID_PARAMETER, "Post-quantum keys can only sign in 0xc2 leaves");
        std::vector<unsigned char> pubkey, seckey;
        if (!pqc::KeyGenFromSeed(k.algo, k.seed, pubkey, seckey)) throw JSONRPCError(RPC_INTERNAL_ERROR, "Key derivation failed");
        const bool ok{pqc::Sign(k.algo, seckey, sighash, sig)};
        memory_cleanse(seckey.data(), seckey.size());
        if (!ok) throw JSONRPCError(RPC_INTERNAL_ERROR, "Post-quantum signing failed");
    }
    if (hashtype != SIGHASH_DEFAULT) sig.push_back(static_cast<unsigned char>(hashtype));
    return sig;
}

//! Check a leaf version and control block, returning the leaf version.
uint8_t CheckControlBlock(const std::vector<unsigned char>& control)
{
    if (control.empty() || control.size() > P2MR_CONTROL_MAX_SIZE || (control.size() - P2MR_CONTROL_BASE_SIZE) % P2MR_CONTROL_NODE_SIZE != 0) {
        throw JSONRPCError(RPC_INVALID_PARAMETER, "Invalid P2MR control block size");
    }
    const uint8_t leaf_version = control[0] & TAPROOT_LEAF_MASK;
    if (leaf_version != TAPROOT_LEAF_TAPSCRIPT && leaf_version != P2MR_LEAF_PQ_TAPSCRIPT) {
        throw JSONRPCError(RPC_INVALID_PARAMETER, "Only leaf versions 0xc0 and 0xc2 can be signed");
    }
    return leaf_version;
}

//! Check that a spent output is P2MR and that the leaf and control block commit to it.
void CheckLeafMatches(const CTxOut& spent, uint8_t leaf_version, const std::vector<unsigned char>& script, const std::vector<unsigned char>& control)
{
    int witversion;
    std::vector<unsigned char> program;
    if (!spent.scriptPubKey.IsWitnessProgram(witversion, program) || witversion != 2 || program.size() != WITNESS_V2_P2MR_SIZE) {
        throw JSONRPCError(RPC_INVALID_PARAMETER, "The input does not spend a P2MR (witness v2, 32-byte) output");
    }
    if (ComputeP2MRMerkleRoot(control, ComputeTapleafHash(leaf_version, script)) != uint256{program}) {
        throw JSONRPCError(RPC_INVALID_PARAMETER, "The leaf script and control block do not match the output's Merkle root");
    }
}

//! The BIP 341/342 signature hash for spending a leaf (no annex, no OP_CODESEPARATOR).
uint256 LeafSighash(const CMutableTransaction& tx, unsigned int n_in, uint8_t leaf_version, const std::vector<unsigned char>& script,
                    int hashtype, const PrecomputedTransactionData& txdata)
{
    ScriptExecutionData execdata;
    execdata.m_annex_init = true;
    execdata.m_annex_present = false;
    execdata.m_tapleaf_hash = ComputeTapleafHash(leaf_version, script);
    execdata.m_tapleaf_hash_init = true;
    execdata.m_codeseparator_pos = 0xFFFFFFFFUL;
    execdata.m_codeseparator_pos_init = true;
    const SigVersion sigversion{leaf_version == TAPROOT_LEAF_TAPSCRIPT ? SigVersion::TAPSCRIPT : SigVersion::P2MR_PQ};
    uint256 sighash;
    if (!SignatureHashSchnorr(sighash, execdata, tx, n_in, hashtype, sigversion, txdata, MissingDataBehavior::FAIL)) {
        throw JSONRPCError(RPC_INVALID_PARAMETER, "Could not compute the signature hash (bad sighash type for this transaction?)");
    }
    return sighash;
}

//! The keys a leaf script checks signatures against, in script order: pushes followed by
//! OP_CHECKSIGPQ(VERIFY) in 0xc2 leaves, and 32-byte pushes followed by OP_CHECKSIG(VERIFY/ADD).
std::vector<std::vector<unsigned char>> LeafKeys(uint8_t leaf_version, const std::vector<unsigned char>& script_bytes)
{
    const CScript script(script_bytes.begin(), script_bytes.end());
    std::vector<std::vector<unsigned char>> keys;
    std::vector<unsigned char> data, prev;
    bool prev_push{false};
    opcodetype op;
    for (CScript::const_iterator pc{script.begin()}; script.GetOp(pc, op, data);) {
        if (prev_push) {
            const bool pq{leaf_version == P2MR_LEAF_PQ_TAPSCRIPT && (op == OP_CHECKSIGPQ || op == OP_CHECKSIGPQVERIFY) && !prev.empty()};
            const bool schnorr{(op == OP_CHECKSIG || op == OP_CHECKSIGVERIFY || op == OP_CHECKSIGADD) && prev.size() == 32};
            if (pq || schnorr) keys.push_back(prev);
        }
        prev_push = op <= OP_PUSHDATA4;
        prev = data;
    }
    return keys;
}

// PSBT records for P2MR inputs (proprietary type 0xFC, identifier "btcx"), see docs/btcx-pq-leaf.md.
const std::vector<unsigned char> BTCX_PSBT_ID{'b', 't', 'c', 'x'};
constexpr uint64_t BTCX_PSBT_IN_LEAF{0x00}; //!< key data: control block; value: leaf script || leaf version
constexpr uint64_t BTCX_PSBT_IN_SIG{0x01};  //!< key data: leaf hash || SHA256(key element); value: signature

std::vector<unsigned char> RecordPrefix(uint64_t subtype)
{
    std::vector<unsigned char> prefix;
    VectorWriter w{prefix, 0};
    WriteCompactSize(w, PSBT_IN_PROPRIETARY);
    w << BTCX_PSBT_ID;
    WriteCompactSize(w, subtype);
    return prefix;
}

PSBTProprietary MakeRecord(uint64_t subtype, std::span<const unsigned char> keydata, std::vector<unsigned char> value)
{
    PSBTProprietary p;
    p.subtype = subtype;
    p.identifier = BTCX_PSBT_ID;
    p.key = RecordPrefix(subtype);
    p.key.insert(p.key.end(), keydata.begin(), keydata.end());
    p.value = std::move(value);
    return p;
}

//! The key data of a BTCX record of this subtype, or nullopt for any other record.
std::optional<std::vector<unsigned char>> RecordKeyData(const PSBTProprietary& p, uint64_t subtype)
{
    if (p.identifier != BTCX_PSBT_ID || p.subtype != subtype) return std::nullopt;
    const std::vector<unsigned char> prefix{RecordPrefix(subtype)};
    if (p.key.size() < prefix.size() || !std::equal(prefix.begin(), prefix.end(), p.key.begin())) return std::nullopt;
    return std::vector<unsigned char>(p.key.begin() + prefix.size(), p.key.end());
}

void PutRecord(std::set<PSBTProprietary>& records, PSBTProprietary p)
{
    records.erase(p);
    records.insert(std::move(p));
}

struct PSBTLeaf {
    uint8_t leaf_version;
    std::vector<unsigned char> script;
    std::vector<unsigned char> control;
    uint256 leaf_hash;
};

std::vector<PSBTLeaf> PSBTLeaves(const PSBTInput& input)
{
    std::vector<PSBTLeaf> leaves;
    for (const PSBTProprietary& p : input.m_proprietary) {
        const auto control{RecordKeyData(p, BTCX_PSBT_IN_LEAF)};
        if (!control || p.value.empty()) continue;
        PSBTLeaf leaf;
        leaf.leaf_version = p.value.back();
        leaf.script.assign(p.value.begin(), p.value.end() - 1);
        leaf.control = *control;
        leaf.leaf_hash = ComputeTapleafHash(leaf.leaf_version, leaf.script);
        leaves.push_back(std::move(leaf));
    }
    return leaves;
}

std::vector<unsigned char> SigKeyData(const uint256& leaf_hash, const std::vector<unsigned char>& element)
{
    std::vector<unsigned char> keydata(leaf_hash.begin(), leaf_hash.end());
    uint256 element_hash;
    CSHA256().Write(element.data(), element.size()).Finalize(element_hash.begin());
    keydata.insert(keydata.end(), element_hash.begin(), element_hash.end());
    return keydata;
}

PartiallySignedTransaction ParsePSBT(const UniValue& v)
{
    util::Result<PartiallySignedTransaction> psbt{DecodeBase64PSBT(v.get_str())};
    if (!psbt) throw JSONRPCError(RPC_DESERIALIZATION_ERROR, strprintf("TX decode failed %s", util::ErrorString(psbt).original));
    return *psbt;
}

std::string EncodePSBT(const PartiallySignedTransaction& psbt)
{
    DataStream ss{};
    ss << psbt;
    return EncodeBase64(ss);
}

//! The outputs spent by every input, from the PSBT's UTXO fields.
std::vector<CTxOut> PSBTSpentOutputs(const PartiallySignedTransaction& psbt)
{
    std::vector<CTxOut> spent;
    for (size_t i = 0; i < psbt.inputs.size(); ++i) {
        if (!psbt.inputs[i].GetUTXO(spent.emplace_back())) {
            throw JSONRPCError(RPC_INVALID_PARAMETER, strprintf("Input %d has no UTXO; the signature hash commits to all spent outputs, so run utxoupdatepsbt or p2mrupdatepsbt on a node first", i));
        }
    }
    return spent;
}

} // namespace

static RPCMethod pqkeygen()
{
    return RPCMethod{
        "pqkeygen",
        "Derive a post-quantum key pair from a 32-byte seed (a fresh random seed if none is given).\n"
        "The seed is the private key: anyone who has it can spend coins locked to the public key.\n"
        "Keys are derived deterministically, see docs/btcx-pq-leaf.md.\n",
        {
            {"algorithm", RPCArg::Type::STR, RPCArg::Default{"mldsa87"}, "One of " + AlgoNames()},
            {"seed", RPCArg::Type::STR_HEX, RPCArg::Optional::OMITTED, "32-byte seed in hex"},
        },
        RPCResult{
            RPCResult::Type::OBJ, "", "",
            {
                {RPCResult::Type::STR, "algorithm", "The algorithm"},
                {RPCResult::Type::STR_HEX, "seed", "The seed (secret)"},
                {RPCResult::Type::STR_HEX, "pubkey", "The public key"},
                {RPCResult::Type::NUM, "pubkey_size", "Public key size in bytes"},
                {RPCResult::Type::NUM, "signature_size", "Signature size in bytes"},
                {RPCResult::Type::NUM, "algorithm_id", "Algorithm ID byte that prefixes the key in leaf scripts (1 mldsa44, 2 mldsa87, 3 slhdsa128s)"},
                {RPCResult::Type::STR_HEX, "leaf_script", "Single-key P2MR leaf script <algorithm ID || pubkey> OP_CHECKSIGPQ (leaf version 0xc2)"},
            }},
        RPCExamples{
            HelpExampleCli("pqkeygen", "") + HelpExampleCli("pqkeygen", "mldsa44")
        },
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue {
            const pqc::Algo algo{ParseAlgo(request.params[0])};
            std::vector<unsigned char> seed(pqc::SEED_SIZE);
            if (request.params[1].isNull()) {
                GetStrongRandBytes(seed);
            } else {
                seed = ParseSeed(request.params[1]);
            }
            std::vector<unsigned char> pubkey, seckey;
            if (!pqc::KeyGenFromSeed(algo, seed, pubkey, seckey)) throw JSONRPCError(RPC_INTERNAL_ERROR, "Key generation failed");
            const auto& params{pqc::GetParams(algo)};
            UniValue ret(UniValue::VOBJ);
            ret.pushKV("algorithm", params.name);
            ret.pushKV("seed", HexStr(seed));
            ret.pushKV("pubkey", HexStr(pubkey));
            ret.pushKV("pubkey_size", (uint64_t)params.pubkey_size);
            ret.pushKV("signature_size", (uint64_t)params.sig_size);
            ret.pushKV("algorithm_id", (int)static_cast<uint8_t>(algo));
            ret.pushKV("leaf_script", HexStr(PQLeafScript(algo, pubkey)));
            return ret;
        },
    };
}

static RPCMethod createp2mraddress()
{
    return RPCMethod{
        "createp2mraddress",
        "Build a BIP 360 Pay-to-Merkle-Root (witness v2) script tree and return its address.\n"
        "Each leaf is either a key (post-quantum or BIP 340 Schnorr) or a raw script.\n"
        "Leaves are paired left to right into a balanced tree.\n"
        "A tree with a single leaf would have depth zero, which BIP 360 makes spendable by anyone who\n"
        "knows the leaf, so a single leaf is paired with an unspendable padding leaf (version 0xc0)\n"
        "OP_RETURN <TaggedHash(\"BTCX/P2MRPad\", leaf_hash)>, derived from the leaf so that the address\n"
        "depends only on the key (the BTCX wallet profile, integrations/SPEC.md).\n",
        {
            {"leaves", RPCArg::Type::ARR, RPCArg::Optional::NO, "The script tree leaves",
                {
                    {"", RPCArg::Type::OBJ, RPCArg::Optional::OMITTED, "",
                        {
                            {"pubkey", RPCArg::Type::STR_HEX, RPCArg::Optional::OMITTED, "A raw public key. Post-quantum keys make a <algorithm ID || pubkey> OP_CHECKSIGPQ leaf (version 0xc2); 32-byte Schnorr keys a <pubkey> OP_CHECKSIG leaf (version 0xc0)"},
                            {"algorithm", RPCArg::Type::STR, RPCArg::DefaultHint{"from the key size"}, "With pubkey: \"schnorr\" or one of " + AlgoNames() + ". Required for 32-byte keys, which could be Schnorr or SLH-DSA"},
                            {"script", RPCArg::Type::STR_HEX, RPCArg::Optional::OMITTED, "A raw leaf script, instead of pubkey"},
                            {"leaf_version", RPCArg::Type::NUM, RPCArg::Default{0xc2}, "Leaf version for a raw script: 192 (0xc0, BIP 342 tapscript) or 194 (0xc2, BTCX post-quantum tapscript)"},
                        },
                    },
                },
            },
        },
        RPCResult{
            RPCResult::Type::OBJ, "", "",
            {
                {RPCResult::Type::STR, "address", "The P2MR address"},
                {RPCResult::Type::STR_HEX, "scriptPubKey", "OP_2 <merkle root>"},
                {RPCResult::Type::STR_HEX, "merkle_root", "The script tree Merkle root (the witness program)"},
                {RPCResult::Type::ARR, "leaves", "",
                    {
                        {RPCResult::Type::OBJ, "", "",
                            {
                                {RPCResult::Type::NUM, "leaf_version", "Leaf version"},
                                {RPCResult::Type::STR_HEX, "script", "Leaf script"},
                                {RPCResult::Type::STR_HEX, "leaf_hash", "Tapleaf hash"},
                                {RPCResult::Type::NUM, "depth", "Depth in the tree"},
                                {RPCResult::Type::STR_HEX, "control_block", "Control block to spend this leaf"},
                                {RPCResult::Type::BOOL, "padding", "True for the unspendable padding leaf"},
                            }},
                    }},
            }},
        RPCExamples{
            HelpExampleCli("createp2mraddress", "'[{\"pubkey\":\"<mldsa87 pubkey>\"}]'")
        },
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue {
            const UniValue& in{request.params[0].get_array()};
            if (in.empty()) throw JSONRPCError(RPC_INVALID_PARAMETER, "At least one leaf is required");
            if (in.size() > 1024) throw JSONRPCError(RPC_INVALID_PARAMETER, "At most 1024 leaves");
            std::vector<Leaf> leaves;
            for (size_t i = 0; i < in.size(); ++i) {
                const UniValue& o{in[i].get_obj()};
                Leaf leaf;
                const bool has_key{!o.find_value("pubkey").isNull()};
                const bool has_script{!o.find_value("script").isNull()};
                if (has_key == has_script) throw JSONRPCError(RPC_INVALID_PARAMETER, strprintf("Leaf %d needs exactly one of pubkey or script", i));
                if (has_key) {
                    const std::vector<unsigned char> pubkey{ParseHexV(o.find_value("pubkey"), "pubkey")};
                    std::string algo{o.find_value("algorithm").isNull() ? "" : o.find_value("algorithm").get_str()};
                    if (algo.empty()) {
                        if (pubkey.size() == 32) throw JSONRPCError(RPC_INVALID_PARAMETER, strprintf("Leaf %d: a 32-byte key could be Schnorr or SLH-DSA; set algorithm", i));
                        const auto from_size{pqc::AlgoFromPubKeySize(pubkey.size())};
                        if (!from_size) throw JSONRPCError(RPC_INVALID_PARAMETER, strprintf("Leaf %d: unknown public key size %d", i, pubkey.size()));
                        algo = pqc::GetParams(*from_size).name;
                    }
                    if (algo == "schnorr") {
                        if (pubkey.size() != 32 || !XOnlyPubKey{pubkey}.IsFullyValid()) throw JSONRPCError(RPC_INVALID_PARAMETER, strprintf("Leaf %d: invalid x-only public key", i));
                        leaf.leaf_version = TAPROOT_LEAF_TAPSCRIPT;
                        CScript s{CScript() << pubkey << OP_CHECKSIG};
                        leaf.script.assign(s.begin(), s.end());
                    } else {
                        const pqc::Algo a{ParseAlgo(UniValue{algo})};
                        if (pubkey.size() != pqc::GetParams(a).pubkey_size) throw JSONRPCError(RPC_INVALID_PARAMETER, strprintf("Leaf %d: %s public keys are %d bytes", i, algo, pqc::GetParams(a).pubkey_size));
                        leaf.leaf_version = P2MR_LEAF_PQ_TAPSCRIPT;
                        CScript s{PQLeafScript(a, pubkey)};
                        leaf.script.assign(s.begin(), s.end());
                    }
                } else {
                    leaf.script = ParseHexV(o.find_value("script"), "script");
                    const UniValue& v{o.find_value("leaf_version")};
                    const int64_t version{v.isNull() ? P2MR_LEAF_PQ_TAPSCRIPT : v.getInt<int64_t>()};
                    if (version < 0 || version > 0xff || (version & 1) != 0) throw JSONRPCError(RPC_INVALID_PARAMETER, strprintf("Leaf %d: leaf_version must be an even byte", i));
                    leaf.leaf_version = static_cast<uint8_t>(version);
                }
                leaves.push_back(std::move(leaf));
            }
            bool padded{false};
            if (leaves.size() == 1) {
                // Avoid a depth-zero tree, which BIP 360 lets anyone spend. The padding leaf is derived from
                // the single leaf, so wallets following integrations/SPEC.md get the same address.
                const uint256 leaf_hash{ComputeTapleafHash(leaves[0].leaf_version, leaves[0].script)};
                const uint256 pad_data{(HashWriter{TaggedHash("BTCX/P2MRPad")} << leaf_hash).GetSHA256()};
                Leaf pad;
                pad.leaf_version = TAPROOT_LEAF_TAPSCRIPT;
                CScript s{CScript() << OP_RETURN << ToByteVector(pad_data)};
                pad.script.assign(s.begin(), s.end());
                leaves.push_back(std::move(pad));
                padded = true;
            }
            for (Leaf& leaf : leaves) leaf.hash = ComputeTapleafHash(leaf.leaf_version, leaf.script);
            const uint256 root{BuildTree(leaves)};
            const std::vector<unsigned char> program{root.begin(), root.end()};
            const CTxDestination dest{WitnessUnknown{2, program}};
            const CScript spk{GetScriptForDestination(dest)};

            UniValue ret(UniValue::VOBJ);
            ret.pushKV("address", EncodeDestination(dest));
            ret.pushKV("scriptPubKey", HexStr(spk));
            ret.pushKV("merkle_root", HexStr(program));
            UniValue arr(UniValue::VARR);
            for (size_t i = 0; i < leaves.size(); ++i) {
                const Leaf& leaf{leaves[i]};
                UniValue l(UniValue::VOBJ);
                l.pushKV("leaf_version", (int)leaf.leaf_version);
                l.pushKV("script", HexStr(leaf.script));
                l.pushKV("leaf_hash", HexStr(leaf.hash));
                l.pushKV("depth", (uint64_t)leaf.path.size());
                l.pushKV("control_block", HexStr(ControlBlock(leaf)));
                l.pushKV("padding", padded && i == leaves.size() - 1);
                arr.push_back(std::move(l));
            }
            ret.pushKV("leaves", std::move(arr));
            return ret;
        },
    };
}

static RPCMethod signp2mrtransaction()
{
    return RPCMethod{
        "signp2mrtransaction",
        "Sign one P2MR (witness v2) input of a raw transaction by spending the given leaf.\n"
        "The signature message is the BIP 341/342 one, so the amounts and scripts of all inputs are needed:\n"
        "they are looked up in the UTXO set and mempool unless given in prevtxs.\n"
        "The witness is set to [signatures..., leaf script, control block]; signatures are produced in reverse\n"
        "order of the keys list, so list keys in the order their public keys appear in the leaf script.\n"
        "Other inputs are left as they are; sign them with signrawtransactionwithwallet or signrawtransactionwithkey first.\n",
        {
            {"hexstring", RPCArg::Type::STR, RPCArg::Optional::NO, "The transaction hex string"},
            {"input_index", RPCArg::Type::NUM, RPCArg::Optional::NO, "Index of the P2MR input to sign"},
            {"leaf_script", RPCArg::Type::STR_HEX, RPCArg::Optional::NO, "The leaf script being spent"},
            {"control_block", RPCArg::Type::STR_HEX, RPCArg::Optional::NO, "Its control block (from createp2mraddress)"},
            {"keys", RPCArg::Type::ARR, RPCArg::Optional::NO, "Signing keys, in the order their public keys appear in the leaf script",
                {
                    {"", RPCArg::Type::OBJ, RPCArg::Optional::OMITTED, "",
                        {
                            {"algorithm", RPCArg::Type::STR, RPCArg::Default{"mldsa87"}, "\"schnorr\" or one of " + AlgoNames()},
                            {"seed", RPCArg::Type::STR_HEX, RPCArg::Optional::OMITTED, "Post-quantum key seed (from pqkeygen)"},
                            {"privkey", RPCArg::Type::STR, RPCArg::Optional::OMITTED, "Schnorr private key (WIF)"},
                        },
                    },
                },
            },
            {"prevtxs", RPCArg::Type::ARR, RPCArg::Optional::OMITTED, "Outputs spent by the transaction that are not in the UTXO set or mempool",
                {
                    {"", RPCArg::Type::OBJ, RPCArg::Optional::OMITTED, "",
                        {
                            {"txid", RPCArg::Type::STR_HEX, RPCArg::Optional::NO, "The transaction id"},
                            {"vout", RPCArg::Type::NUM, RPCArg::Optional::NO, "The output number"},
                            {"scriptPubKey", RPCArg::Type::STR_HEX, RPCArg::Optional::NO, "Output script"},
                            {"amount", RPCArg::Type::AMOUNT, RPCArg::Optional::NO, "The amount"},
                        },
                    },
                },
            },
            {"sighashtype", RPCArg::Type::STR, RPCArg::Default{"DEFAULT"}, "DEFAULT, ALL, NONE, SINGLE, or with |ANYONECANPAY"},
        },
        RPCResult{
            RPCResult::Type::OBJ, "", "",
            {
                {RPCResult::Type::STR_HEX, "hex", "The transaction with the input's witness set"},
                {RPCResult::Type::BOOL, "complete", "Whether this input now verifies under standard script rules"},
                {RPCResult::Type::STR, "error", /*optional=*/true, "Script error, if it does not verify"},
                {RPCResult::Type::NUM, "witness_size", "Serialized size of the input's witness in bytes"},
            }},
        RPCExamples{
            HelpExampleCli("signp2mrtransaction", "\"rawtx\" 0 \"<leaf script>\" \"<control block>\" '[{\"algorithm\":\"mldsa87\",\"seed\":\"<seed>\"}]'")
        },
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue {
            CMutableTransaction mtx;
            if (!DecodeHexTx(mtx, request.params[0].get_str())) {
                throw JSONRPCError(RPC_DESERIALIZATION_ERROR, "TX decode failed. Make sure the tx has at least one input.");
            }
            const int64_t n_in{request.params[1].getInt<int64_t>()};
            if (n_in < 0 || n_in >= (int64_t)mtx.vin.size()) throw JSONRPCError(RPC_INVALID_PARAMETER, "input_index out of range");
            const std::vector<unsigned char> script{ParseHexV(request.params[2], "leaf_script")};
            const std::vector<unsigned char> control{ParseHexV(request.params[3], "control_block")};
            const uint8_t leaf_version{CheckControlBlock(control)};
            const int hashtype{*ParseSighash(request.params[6])};

            // Collect the spent outputs.
            std::map<COutPoint, Coin> coins;
            for (const CTxIn& txin : mtx.vin) coins[txin.prevout];
            if (!request.params[5].isNull()) {
                for (const UniValue& p : request.params[5].get_array().getValues()) {
                    const UniValue& o{p.get_obj()};
                    const Txid txid{Txid::FromUint256(ParseHashO(o, "txid"))};
                    const int vout{o.find_value("vout").getInt<int>()};
                    if (vout < 0) throw JSONRPCError(RPC_INVALID_PARAMETER, "vout cannot be negative");
                    const std::vector<unsigned char> spk{ParseHexV(o.find_value("scriptPubKey"), "scriptPubKey")};
                    Coin coin;
                    coin.out.scriptPubKey = CScript(spk.begin(), spk.end());
                    coin.out.nValue = AmountFromValue(o.find_value("amount"));
                    coins[COutPoint{txid, (uint32_t)vout}] = std::move(coin);
                }
            }
            std::map<COutPoint, Coin> missing;
            for (const auto& [outpoint, coin] : coins) {
                if (coin.IsSpent()) missing[outpoint];
            }
            if (!missing.empty()) {
                node::FindCoins(EnsureAnyNodeContext(request.context), missing);
                for (auto& [outpoint, coin] : missing) {
                    if (coin.IsSpent()) throw JSONRPCError(RPC_INVALID_PARAMETER, strprintf("Spent output %s not found; pass it in prevtxs", outpoint.ToString()));
                    coins[outpoint] = std::move(coin);
                }
            }
            std::vector<CTxOut> spent_outputs;
            for (const CTxIn& txin : mtx.vin) spent_outputs.push_back(coins.at(txin.prevout).out);
            const CTxOut& spent{spent_outputs[n_in]};
            CheckLeafMatches(spent, leaf_version, script, control);

            PrecomputedTransactionData txdata;
            txdata.Init(mtx, std::vector<CTxOut>{spent_outputs}, /*force=*/true);
            const uint256 sighash{LeafSighash(mtx, n_in, leaf_version, script, hashtype, txdata)};

            std::vector<std::vector<unsigned char>> sigs;
            for (const UniValue& k : request.params[4].get_array().getValues()) {
                sigs.push_back(SignWithKey(ParseSigningKey(k), leaf_version, sighash, hashtype));
            }

            CScriptWitness& witness{mtx.vin[n_in].scriptWitness};
            witness.stack.clear();
            for (auto it = sigs.rbegin(); it != sigs.rend(); ++it) witness.stack.push_back(*it);
            witness.stack.push_back(script);
            witness.stack.push_back(control);

            // Check the result under standard rules.
            PrecomputedTransactionData check_data;
            check_data.Init(mtx, std::vector<CTxOut>{spent_outputs}, /*force=*/true);
            ScriptError serror{SCRIPT_ERR_OK};
            const bool complete{VerifyScript(mtx.vin[n_in].scriptSig, spent.scriptPubKey, &mtx.vin[n_in].scriptWitness,
                                             STANDARD_SCRIPT_VERIFY_FLAGS | SCRIPT_VERIFY_P2MR,
                                             MutableTransactionSignatureChecker(&mtx, n_in, spent.nValue, check_data, MissingDataBehavior::FAIL), &serror)};

            UniValue ret(UniValue::VOBJ);
            ret.pushKV("hex", EncodeHexTx(CTransaction(mtx)));
            ret.pushKV("complete", complete);
            if (!complete) ret.pushKV("error", ScriptErrorString(serror));
            ret.pushKV("witness_size", (uint64_t)::GetSerializeSize(witness.stack));
            return ret;
        },
    };
}

static RPCMethod p2mrupdatepsbt()
{
    return RPCMethod{
        "p2mrupdatepsbt",
        "PSBT updater for P2MR inputs: record which leaf an input will spend, so that p2mrsignpsbt can sign it\n"
        "(also offline) and p2mrfinalizepsbt can build its witness. The leaf goes into a proprietary input record\n"
        "(identifier \"btcx\", see docs/btcx-pq-leaf.md). Inputs without a UTXO get one from the UTXO set or mempool.\n",
        {
            {"psbt", RPCArg::Type::STR, RPCArg::Optional::NO, "A base64 PSBT"},
            {"leaves", RPCArg::Type::ARR, RPCArg::Optional::NO, "The leaves to spend",
                {
                    {"", RPCArg::Type::OBJ, RPCArg::Optional::OMITTED, "",
                        {
                            {"input_index", RPCArg::Type::NUM, RPCArg::Optional::NO, "Index of the P2MR input"},
                            {"leaf_script", RPCArg::Type::STR_HEX, RPCArg::Optional::NO, "The leaf script it will spend"},
                            {"control_block", RPCArg::Type::STR_HEX, RPCArg::Optional::NO, "Its control block (from createp2mraddress)"},
                        },
                    },
                },
            },
        },
        RPCResult{RPCResult::Type::STR, "", "The updated base64 PSBT"},
        RPCExamples{
            HelpExampleCli("p2mrupdatepsbt", "\"psbt\" '[{\"input_index\":0,\"leaf_script\":\"<leaf script>\",\"control_block\":\"<control block>\"}]'")
        },
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue {
            PartiallySignedTransaction psbt{ParsePSBT(request.params[0])};
            // Fill missing UTXOs from the node.
            std::map<COutPoint, Coin> missing;
            for (const PSBTInput& input : psbt.inputs) {
                CTxOut utxo;
                if (!input.GetUTXO(utxo)) missing[input.GetOutPoint()];
            }
            if (!missing.empty()) {
                node::FindCoins(EnsureAnyNodeContext(request.context), missing);
                for (PSBTInput& input : psbt.inputs) {
                    const auto it{missing.find(input.GetOutPoint())};
                    if (it != missing.end() && !it->second.IsSpent()) input.witness_utxo = it->second.out;
                }
            }
            for (const UniValue& l : request.params[1].get_array().getValues()) {
                const UniValue& o{l.get_obj()};
                const int64_t n_in{o.find_value("input_index").getInt<int64_t>()};
                if (n_in < 0 || n_in >= (int64_t)psbt.inputs.size()) throw JSONRPCError(RPC_INVALID_PARAMETER, "input_index out of range");
                PSBTInput& input{psbt.inputs[n_in]};
                const std::vector<unsigned char> script{ParseHexV(o.find_value("leaf_script"), "leaf_script")};
                const std::vector<unsigned char> control{ParseHexV(o.find_value("control_block"), "control_block")};
                const uint8_t leaf_version{CheckControlBlock(control)};
                CTxOut utxo;
                if (!input.GetUTXO(utxo)) throw JSONRPCError(RPC_INVALID_PARAMETER, strprintf("Input %d: spent output not found", n_in));
                CheckLeafMatches(utxo, leaf_version, script, control);
                std::vector<unsigned char> value{script};
                value.push_back(leaf_version);
                PutRecord(input.m_proprietary, MakeRecord(BTCX_PSBT_IN_LEAF, control, std::move(value)));
            }
            return EncodePSBT(psbt);
        },
    };
}

static RPCMethod p2mrsignpsbt()
{
    return RPCMethod{
        "p2mrsignpsbt",
        "PSBT signer for P2MR inputs: sign every leaf recorded by p2mrupdatepsbt with each given key that appears\n"
        "in it, and add the signatures as proprietary input records. Needs only the PSBT, so it works offline.\n",
        {
            {"psbt", RPCArg::Type::STR, RPCArg::Optional::NO, "A base64 PSBT"},
            {"keys", RPCArg::Type::ARR, RPCArg::Optional::NO, "Signing keys",
                {
                    {"", RPCArg::Type::OBJ, RPCArg::Optional::OMITTED, "",
                        {
                            {"algorithm", RPCArg::Type::STR, RPCArg::Default{"mldsa87"}, "\"schnorr\" or one of " + AlgoNames()},
                            {"seed", RPCArg::Type::STR_HEX, RPCArg::Optional::OMITTED, "Post-quantum key seed (from pqkeygen)"},
                            {"privkey", RPCArg::Type::STR, RPCArg::Optional::OMITTED, "Schnorr private key (WIF)"},
                        },
                    },
                },
            },
            {"sighashtype", RPCArg::Type::STR, RPCArg::DefaultHint{"the input's PSBT sighash type, else DEFAULT"}, "DEFAULT, ALL, NONE, SINGLE, or with |ANYONECANPAY"},
        },
        RPCResult{
            RPCResult::Type::OBJ, "", "",
            {
                {RPCResult::Type::STR, "psbt", "The base64 PSBT with the new signatures"},
                {RPCResult::Type::NUM, "signatures", "Number of signatures added"},
            }},
        RPCExamples{
            HelpExampleCli("p2mrsignpsbt", "\"psbt\" '[{\"algorithm\":\"mldsa87\",\"seed\":\"<seed>\"}]'")
        },
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue {
            PartiallySignedTransaction psbt{ParsePSBT(request.params[0])};
            std::vector<SigningKey> keys;
            for (const UniValue& k : request.params[1].get_array().getValues()) keys.push_back(ParseSigningKey(k));
            const std::optional<CMutableTransaction> tx{psbt.GetUnsignedTx()};
            if (!tx) throw JSONRPCError(RPC_DESERIALIZATION_ERROR, "PSBT has no transaction");
            std::optional<PrecomputedTransactionData> txdata;
            int added{0};
            for (unsigned int i = 0; i < psbt.inputs.size(); ++i) {
                PSBTInput& input{psbt.inputs[i]};
                if (PSBTInputSigned(input)) continue;
                for (const PSBTLeaf& leaf : PSBTLeaves(input)) {
                    const auto leaf_keys{LeafKeys(leaf.leaf_version, leaf.script)};
                    if (!txdata) {
                        txdata.emplace();
                        txdata->Init(*tx, PSBTSpentOutputs(psbt), /*force=*/true);
                    }
                    CTxOut utxo;
                    input.GetUTXO(utxo);
                    CheckLeafMatches(utxo, leaf.leaf_version, leaf.script, leaf.control);
                    const int hashtype{request.params[2].isNull() ? input.sighash_type.value_or(SIGHASH_DEFAULT) : *ParseSighash(request.params[2])};
                    const uint256 sighash{LeafSighash(*tx, i, leaf.leaf_version, leaf.script, hashtype, *txdata)};
                    for (const SigningKey& key : keys) {
                        if (std::find(leaf_keys.begin(), leaf_keys.end(), key.element) == leaf_keys.end()) continue;
                        if (!key.schnorr && leaf.leaf_version != P2MR_LEAF_PQ_TAPSCRIPT) continue;
                        PutRecord(input.m_proprietary, MakeRecord(BTCX_PSBT_IN_SIG, SigKeyData(leaf.leaf_hash, key.element),
                                                                  SignWithKey(key, leaf.leaf_version, sighash, hashtype)));
                        ++added;
                    }
                }
            }
            UniValue ret(UniValue::VOBJ);
            ret.pushKV("psbt", EncodePSBT(psbt));
            ret.pushKV("signatures", added);
            return ret;
        },
    };
}

static RPCMethod p2mrfinalizepsbt()
{
    return RPCMethod{
        "p2mrfinalizepsbt",
        "PSBT finalizer for P2MR inputs: for each input with a recorded leaf, build the witness\n"
        "[signatures in reverse key order, an empty one for each key that did not sign, leaf script, control block]\n"
        "from the signature records, and keep it as the input's final witness if it verifies under standard rules.\n"
        "Then finalizepsbt (or the returned hex, when complete) gives the transaction.\n",
        {
            {"psbt", RPCArg::Type::STR, RPCArg::Optional::NO, "A base64 PSBT"},
        },
        RPCResult{
            RPCResult::Type::OBJ, "", "",
            {
                {RPCResult::Type::STR, "psbt", "The base64 PSBT"},
                {RPCResult::Type::BOOL, "complete", "Whether every input is now finalized"},
                {RPCResult::Type::STR_HEX, "hex", /*optional=*/true, "The network transaction, when complete"},
                {RPCResult::Type::ARR, "errors", /*optional=*/true, "Why recorded P2MR inputs could not be finalized",
                    {{RPCResult::Type::STR, "", "Input index and script error"}}},
            }},
        RPCExamples{
            HelpExampleCli("p2mrfinalizepsbt", "\"psbt\"")
        },
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue {
            PartiallySignedTransaction psbt{ParsePSBT(request.params[0])};
            const std::optional<CMutableTransaction> tx{psbt.GetUnsignedTx()};
            if (!tx) throw JSONRPCError(RPC_DESERIALIZATION_ERROR, "PSBT has no transaction");
            std::optional<PrecomputedTransactionData> txdata;
            UniValue errors(UniValue::VARR);
            for (unsigned int i = 0; i < psbt.inputs.size(); ++i) {
                PSBTInput& input{psbt.inputs[i]};
                if (PSBTInputSigned(input)) continue;
                const std::vector<PSBTLeaf> leaves{PSBTLeaves(input)};
                if (leaves.empty()) continue;
                if (!txdata) {
                    txdata.emplace();
                    txdata->Init(*tx, PSBTSpentOutputs(psbt), /*force=*/true);
                }
                CTxOut utxo;
                input.GetUTXO(utxo);
                std::string error;
                for (const PSBTLeaf& leaf : leaves) {
                    std::map<std::vector<unsigned char>, std::vector<unsigned char>> sigs;
                    for (const PSBTProprietary& p : input.m_proprietary) {
                        if (auto keydata{RecordKeyData(p, BTCX_PSBT_IN_SIG)}) sigs[*keydata] = p.value;
                    }
                    const auto leaf_keys{LeafKeys(leaf.leaf_version, leaf.script)};
                    CScriptWitness witness;
                    for (auto it = leaf_keys.rbegin(); it != leaf_keys.rend(); ++it) {
                        const auto sig{sigs.find(SigKeyData(leaf.leaf_hash, *it))};
                        witness.stack.push_back(sig == sigs.end() ? std::vector<unsigned char>{} : sig->second);
                    }
                    witness.stack.push_back(leaf.script);
                    witness.stack.push_back(leaf.control);
                    ScriptError serror{SCRIPT_ERR_OK};
                    if (VerifyScript(CScript{}, utxo.scriptPubKey, &witness, STANDARD_SCRIPT_VERIFY_FLAGS | SCRIPT_VERIFY_P2MR,
                                     MutableTransactionSignatureChecker(&*tx, i, utxo.nValue, *txdata, MissingDataBehavior::FAIL), &serror)) {
                        input.final_script_witness = std::move(witness);
                        // Like BIP 174 finalizers, drop the data only the signer and finalizer need.
                        for (auto it = input.m_proprietary.begin(); it != input.m_proprietary.end();) {
                            it = it->identifier == BTCX_PSBT_ID ? input.m_proprietary.erase(it) : std::next(it);
                        }
                        error.clear();
                        break;
                    }
                    error = ScriptErrorString(serror);
                }
                if (!error.empty()) errors.push_back(strprintf("input %d: %s", i, error));
            }
            UniValue ret(UniValue::VOBJ);
            ret.pushKV("psbt", EncodePSBT(psbt));
            CMutableTransaction final_tx;
            PartiallySignedTransaction copy{psbt};
            const bool complete{FinalizeAndExtractPSBT(copy, final_tx)};
            ret.pushKV("complete", complete);
            if (complete) ret.pushKV("hex", EncodeHexTx(CTransaction(final_tx)));
            if (!errors.empty()) ret.pushKV("errors", std::move(errors));
            return ret;
        },
    };
}

void RegisterBTCXRPCCommands(CRPCTable& t)
{
    static const CRPCCommand commands[]{
        {"btcx", &pqkeygen},
        {"btcx", &createp2mraddress},
        {"btcx", &signp2mrtransaction},
        {"btcx", &p2mrupdatepsbt},
        {"btcx", &p2mrsignpsbt},
        {"btcx", &p2mrfinalizepsbt},
    };
    for (const auto& c : commands) {
        t.appendCommand(c.name, &c);
    }
}
