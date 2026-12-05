# SPDX-License-Identifier: MIT
"""Offline tests for btcx_p2mr.py.

Run: python3 -m pytest integrations/_reference   (or: python3 integrations/_reference/test_btcx_p2mr.py)

* P2MR construction against the official BIP 360 vectors (core/src/test/data/p2mr_construction.json)
* key generation against the values pinned in core/src/test/pqc_tests.cpp
* the script-path signature message against Bitcoin Core's own functional test
  framework (core/test/functional/test_framework/script.py)
* a full sign + verify round trip
* the fixtures in integrations/vectors/btcx-wallet-vectors.json (which other
  language ports test against too)
"""

import hashlib
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, HERE)

import btcx_p2mr as b  # noqa: E402

PINNED_PUBKEY_SHA256 = {
    "mldsa44": "8ae36f0a3fab403b12de1be0a35a7065bc4ad8987e618e77d960fec4606406dd",
    "mldsa87": "00e9215a40ed3ee3a51503fcd62b229162c4a7623916a14fbc49a815bdcd85ab",
}
PINNED_EXPANSION = {
    "mldsa44": "8da4d6d8235ee02f93caa037f40f9bb7e6a8a90e7bbee8002dfc6e147e978720",
    "mldsa87": "ea1f8c8a09ea850f318890b1d658f9f14966050d433166dbf7d605ae6436c39f",
    "slhdsa128s": "cecfd2bcd627a3a87a18d33484a1b905210f67f0626f9653de0422b51b8cce29aa882579ef2dfe701ab37ff70c2d74f7",
}


def _tree_root(tree):
    if isinstance(tree, list):
        if len(tree) == 1:
            return _tree_root(tree[0])
        return b.tapbranch_hash(_tree_root(tree[0]), _tree_root(tree[1]))
    return b.tapleaf_hash(bytes.fromhex(tree["script"]), tree["leafVersion"])


class TestBech32(unittest.TestCase):
    def test_roundtrip_all_versions(self):
        for v in range(17):
            prog = bytes(range(32)) if v else bytes(20)
            a = b.encode_segwit_address("tbtcx", v, prog)
            self.assertEqual(b.decode_segwit_address("tbtcx", a), (v, prog))
        self.assertTrue(b.encode_segwit_address("tbtcx", 2, bytes(32)).startswith("tbtcx1z"))

    def test_wrong_hrp_and_checksum(self):
        a = b.encode_segwit_address("tbtcx", 2, bytes(32))
        self.assertEqual(b.decode_segwit_address("tb", a), (None, None))
        self.assertEqual(b.decode_segwit_address("tbtcx", a[:-1] + ("q" if a[-1] != "q" else "p")), (None, None))

    def test_live_faucet_address(self):
        # Witness v0 address of the live btcxtest faucet (memory/btcx-hetzner-testnet).
        v, p = b.decode_segwit_address("tbtcx", "tbtcx1q2fdawk0lgak6hn5p5mm274qdqs3jx73qd43qv9")
        self.assertEqual((v, len(p)), (0, 20))
        # A P2MR address seen on the live explorer (block 163,408).
        v, p = b.decode_segwit_address("tbtcx", "tbtcx1z90e29gn6zv4sjgk4l0qzpkac5muyj6v5spcxsvw02hp7q0zv05xq9mp2j7")
        self.assertEqual((v, len(p)), (2, 32))


class TestBIP360Vectors(unittest.TestCase):
    def test_construction(self):
        with open(os.path.join(REPO, "core", "src", "test", "data", "p2mr_construction.json")) as f:
            vectors = json.load(f)["test_vectors"]
        n = 0
        for v in vectors:
            tree = v["given"].get("scriptTree")
            if v["expected"].get("error") or tree is None:
                continue
            root = _tree_root(tree)
            self.assertEqual(root.hex(), v["intermediary"]["merkleRoot"], v["id"])
            self.assertEqual(b.p2mr_script_pubkey(root).hex(), v["expected"]["scriptPubKey"], v["id"])
            if v["expected"].get("bip350Address"):
                self.assertEqual(b.encode_segwit_address("bc", 2, root), v["expected"]["bip350Address"], v["id"])
            n += 1
        self.assertGreater(n, 3)


class TestKeys(unittest.TestCase):
    def test_seed_expansion(self):
        for algo, exp in PINNED_EXPANSION.items():
            self.assertEqual(b.expand_seed(algo, bytes(range(32))).hex(), exp)

    def test_pinned_pubkeys(self):
        for algo, exp in PINNED_PUBKEY_SHA256.items():
            k = b.pq_keygen(algo, bytes(range(32)))
            self.assertEqual(len(k.pubkey), b.ALGOS[algo][1])
            self.assertEqual(hashlib.sha256(k.pubkey).hexdigest(), exp)

    def test_hd(self):
        root = bytes(64)
        s1 = b.pq_hd_seed(root, "mldsa87", 0, 0, 0)
        self.assertNotEqual(s1, b.pq_hd_seed(root, "mldsa87", 0, 0, 1))
        self.assertNotEqual(s1, b.pq_hd_seed(root, "mldsa44", 0, 0, 0))
        self.assertNotEqual(s1, b.pq_hd_seed(root, "mldsa87", 0, 1, 0))
        self.assertEqual(len(s1), 32)


class TestTemplate(unittest.TestCase):
    def test_single_key(self):
        k = b.pq_keygen("mldsa87", bytes(range(32)))
        t = b.single_key_p2mr(k.pubkey)
        self.assertEqual(t.algo, "mldsa87")
        self.assertEqual(t.leaf_script[:4], b"\x4d\x21\x0a\x02")   # PUSHDATA2 2593, ID 0x02
        self.assertEqual(b.parse_pq_key_element(t.leaf_script[3:-1]), ("mldsa87", k.pubkey))
        self.assertEqual(t.leaf_script[-1], 0xBB)
        self.assertEqual(len(t.control_block), 33)
        self.assertEqual(t.control_block[0], 0xC3)
        self.assertEqual(b.merkle_root_from_control_block(t.control_block, t.leaf_hash), t.merkle_root)
        self.assertTrue(t.address().startswith("tbtcx1z"))
        self.assertEqual(b.decode_segwit_address("tbtcx", t.address()), (2, t.merkle_root))


class TestKeyElement(unittest.TestCase):
    def test_ids(self):
        self.assertEqual([b.ALGOS[a][0] for a in ("mldsa44", "mldsa87", "slhdsa128s")], [1, 2, 3])
        k = b.pq_keygen("mldsa44", bytes(32))
        elem = b.pq_key_element("mldsa44", k.pubkey)
        self.assertEqual(elem[0], 1)
        self.assertEqual(b.parse_pq_key_element(elem), ("mldsa44", k.pubkey))
        with self.assertRaises(ValueError):
            b.pq_key_element("mldsa87", k.pubkey)            # wrong size for the algorithm
        with self.assertRaises(ValueError):
            b.parse_pq_key_element(bytes([2]) + k.pubkey)     # known ID, wrong key size
        with self.assertRaises(ValueError):
            b.parse_pq_key_element(bytes([0x7f]) + k.pubkey)  # unknown ID
        with self.assertRaises(ValueError):
            b.parse_pq_key_element(b"")


class TestNetwork(unittest.TestCase):
    def test_signet_genesis(self):
        h = b.BTCXTEST.genesis_header
        self.assertEqual(len(h), 80)
        self.assertEqual(hashlib.sha256(hashlib.sha256(h).digest()).digest()[::-1].hex(), b.BTCXTEST.genesis)
        self.assertEqual(b.BTCXTEST.p2mr_height, 1)
        self.assertEqual(b.BTCXTEST.signet_challenge[0], 0x51)


class TestSighash(unittest.TestCase):
    def _framework(self):
        sys.path.insert(0, os.path.join(REPO, "core", "test", "functional"))
        from test_framework import messages, script  # noqa: F401
        return messages, script

    def _tx(self, n_in=2, n_out=2):
        tx = b.Tx(2, [b.TxIn(bytes([i + 1]) * 32, i, 0xFFFFFFFD - i) for i in range(n_in)],
                  [b.TxOut(10_000 * (j + 1), bytes([0x00, 0x14]) + bytes([j]) * 20) for j in range(n_out)], 7)
        k = b.pq_keygen("mldsa44", bytes(32))
        t = b.single_key_p2mr(k.pubkey)
        spent = [b.TxOut(50_000 + i, t.script_pubkey) for i in range(n_in)]
        return tx, spent, t

    def test_against_core_framework(self):
        messages, script = self._framework()
        tx, spent, t = self._tx()
        ctx = messages.tx_from_hex(tx.serialize().hex())
        utxos = [messages.CTxOut(o.value, o.script_pubkey) for o in spent]
        for ht in (0, 1, 2, 3, 0x81, 0x82, 0x83):
            for idx in (0, 1):
                ours = b.tapscript_sighash(tx, idx, spent, t.leaf_hash, ht)
                theirs = script.TaprootSignatureHash(ctx, utxos, ht, idx, scriptpath=True,
                                                     leaf_script=script.CScript(t.leaf_script),
                                                     leaf_ver=b.LEAF_PQ_TAPSCRIPT, codeseparator_pos=0xFFFFFFFF)
                self.assertEqual(ours, theirs, (ht, idx))

    def test_sign_and_verify(self):
        tx, spent, t = self._tx(1, 1)
        k = b.pq_keygen("mldsa44", bytes(32))
        wit = b.sign_single_key_input(tx, 0, spent, k)
        self.assertEqual(len(wit[0]), 2420)
        msg = b.tapscript_sighash(tx, 0, spent, t.leaf_hash)
        self.assertTrue(b.pq_verify(k.pubkey, wit[0], msg))
        self.assertFalse(b.pq_verify(k.pubkey, wit[0], bytes(32)))


class TestDraftV3(unittest.TestCase):
    """SLH-DSA-SHA2-128s keys, the hybrid template, sizes and PSBT records (SPEC.md draft v3)."""

    def test_slhdsa_pinned(self):
        # core/src/test/pqc_tests.cpp pinned_vectors: seed 00..1f, message 80..9f, deterministic signing
        k = b.pq_keygen("slhdsa128s", bytes(range(32)))
        self.assertEqual(k.pubkey.hex(), "aa882579ef2dfe701ab37ff70c2d74f7076b1e8de03503ef59c5f90de4a4046d")
        sig = k.sign(bytes(range(0x80, 0xA0)))
        self.assertEqual(len(sig), 7856)
        self.assertEqual(hashlib.sha256(sig).hexdigest(), "719762c3017b2bb65dbad7a316bd389ffbc7ae21586600c785121baa52b91744")
        self.assertTrue(b.pq_verify(k.pubkey, sig, bytes(range(0x80, 0xA0)), "slhdsa128s"))
        self.assertFalse(b.pq_verify(k.pubkey, sig, bytes(32), "slhdsa128s"))

    def test_bip340_bip32(self):
        # BIP 340 test vector 0 and BIP 32 test vector 1 (m/0H/1)
        sig = b.schnorr_sign(bytes(32), 3, bytes(32))
        self.assertEqual(b.xonly_pubkey(3).hex(), "f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9")
        self.assertEqual(sig.hex(), "e907831f80848d1069a5371b402410364bdf1c5f8307b0084c55f1cE2dca821525f66a4a85ea8b71e482a74f382d2ce5ebeee8fdb2172f477df4900d310536c0".lower())
        self.assertTrue(b.schnorr_verify(bytes(32), b.xonly_pubkey(3), sig))
        self.assertFalse(b.schnorr_verify(bytes([1]) * 32, b.xonly_pubkey(3), sig))
        self.assertEqual(b.bip32_derive_privkey(bytes.fromhex("000102030405060708090a0b0c0d0e0f"), [b.HARDENED, 1]),
                         0x3c6cb8d0f6a264c91ea8b5030fadaa8e538b020f0a387421a12de9319dc93368)

    def test_hybrid_sign(self):
        k = b.pq_keygen("mldsa44", bytes(32))
        sk = b.bip32_derive_privkey(bytes(64), b.hybrid_schnorr_path(0, 0, 0))
        t = b.hybrid_p2mr(b.xonly_pubkey(sk), k.pubkey, "mldsa44")
        self.assertEqual(t.leaf_script[:2], bytes([0x20]) + t.xonly[:1])
        self.assertEqual(t.leaf_script[33], b.OP_CHECKSIGVERIFY)
        self.assertEqual(t.leaf_script[34:37], bytes([0x4d]) + (1313).to_bytes(2, "little"))
        self.assertEqual(t.leaf_script[37], 0x01)
        self.assertEqual(t.leaf_script[-1], b.OP_CHECKSIGPQ)
        tx = b.Tx(2, [b.TxIn(bytes(32), 0)], [b.TxOut(1000, t.script_pubkey)])
        spent = [b.TxOut(5000, t.script_pubkey)]
        wit = b.sign_hybrid_input(tx, 0, spent, sk, k)
        self.assertEqual([len(w) for w in wit], [2420, 64, len(t.leaf_script), 33])
        msg = b.tapscript_sighash(tx, 0, spent, t.leaf_hash)
        self.assertTrue(b.pq_verify(k.pubkey, wit[0], msg))
        self.assertTrue(b.schnorr_verify(msg, t.xonly, wit[1]))
        self.assertEqual(b.estimate_witness_size("hybrid-mldsa44"), sum(len(b.compact_size(len(w))) + len(w) for w in wit) + 1)

    def test_psbt_records(self):
        key, value = b.btcx_leaf_record(b"\x51", bytes([0xc3]) + bytes(32))
        self.assertEqual(key[:6], bytes.fromhex("fc0462746378"))
        self.assertEqual(b.parse_btcx_psbt_key(key), (0, bytes([0xc3]) + bytes(32)))
        self.assertEqual(value, bytes([0x51, 0xc2]))
        key, value = b.btcx_sig_record(bytes(32), b"\x02" + bytes(2592), b"sig")
        subtype, keydata = b.parse_btcx_psbt_key(key)
        self.assertEqual((subtype, len(keydata)), (1, 64))
        self.assertIsNone(b.parse_btcx_psbt_key(bytes.fromhex("fc04616263640000")))


class TestVectorsFile(unittest.TestCase):
    def test_vectors(self):
        path = os.path.join(REPO, "integrations", "vectors", "btcx-wallet-vectors.json")
        with open(path) as f:
            data = json.load(f)
        for v in data["single_key"]:
            seed = b.pq_hd_seed(bytes.fromhex(v["root_seed"]), v["algorithm"], *v["path"])
            self.assertEqual(seed.hex(), v["pq_seed"])
            k = b.pq_keygen(v["algorithm"], seed)
            self.assertEqual(hashlib.sha256(k.pubkey).hexdigest(), v["pubkey_sha256"])
            t = b.single_key_p2mr(k.pubkey, v["algorithm"])
            self.assertEqual(t.leaf_script[:4].hex(), v["leaf_script_prefix"])
            self.assertEqual(hashlib.sha256(t.leaf_script).hexdigest(), v["leaf_script_sha256"])
            self.assertEqual(t.padding_script.hex(), v["padding_script"])
            self.assertEqual(t.merkle_root.hex(), v["merkle_root"])
            self.assertEqual(t.control_block.hex(), v["control_block"])
            self.assertEqual(t.address(b.BTCXTEST), v["address_btcxtest"])
            self.assertEqual(t.address(b.BTCX_REGTEST), v["address_regtest"])
        for v in data["sighash"]:
            tx = b.Tx(v["tx"]["version"], [b.TxIn(bytes.fromhex(i["txid"]), i["vout"], i["sequence"]) for i in v["tx"]["vin"]],
                      [b.TxOut(o["value"], bytes.fromhex(o["script_pubkey"])) for o in v["tx"]["vout"]], v["tx"]["locktime"])
            spent = [b.TxOut(o["value"], bytes.fromhex(o["script_pubkey"])) for o in v["spent"]]
            got = b.tapscript_sighash(tx, v["index"], spent, bytes.fromhex(v["leaf_hash"]), v["hash_type"])
            self.assertEqual(got.hex(), v["sighash"])
        for v in data["slhdsa128s_single_key"]:
            k = b.pq_keygen("slhdsa128s", b.pq_hd_seed(bytes.fromhex(v["root_seed"]), "slhdsa128s", *v["path"]))
            self.assertEqual(k.pubkey.hex(), v["pubkey"])
            t = b.single_key_p2mr(k.pubkey, "slhdsa128s")
            self.assertEqual(t.leaf_script.hex(), v["leaf_script"])
            self.assertEqual(t.address(b.BTCXTEST), v["address_btcxtest"])
        for v in data["hybrid"]:
            rs, algo = bytes.fromhex(v["root_seed"]), b.scheme_algo(v["scheme"])
            sk = b.bip32_derive_privkey(rs, b.hybrid_schnorr_path(*v["path"]))
            self.assertEqual(b.xonly_pubkey(sk).hex(), v["xonly_pubkey"])
            k = b.pq_keygen(algo, b.pq_hd_seed(rs, algo, *v["path"]))
            t = b.hybrid_p2mr(b.xonly_pubkey(sk), k.pubkey, algo)
            self.assertEqual(hashlib.sha256(t.leaf_script).hexdigest(), v["leaf_script_sha256"])
            self.assertEqual(t.control_block.hex(), v["control_block"])
            self.assertEqual(t.address(b.BTCX_REGTEST), v["address_regtest"])
        for v in data["input_size"]:
            self.assertEqual(b.estimate_input_vsize(v["scheme"]), v["input_vsize"])


if __name__ == "__main__":
    unittest.main()
