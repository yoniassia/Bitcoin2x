#!/usr/bin/env python3
# Copyright (c) 2026 The Bitcoin2x developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""BTCX: BIP 360 Pay-to-Merkle-Root (P2MR) with post-quantum leaf scripts.

Covers, end to end on regtest:
- pqkeygen / createp2mraddress / signp2mrtransaction RPCs
- funding P2MR addresses from the wallet and spending them with ML-DSA-87,
  ML-DSA-44 and SLH-DSA-SHA2-128s signatures (leaf version 0xc2)
- a BIP 342 Schnorr leaf (0xc0) and a hybrid Schnorr + ML-DSA leaf in one tree
- PSBT signing of P2MR inputs (p2mrupdatepsbt / p2mrsignpsbt / p2mrfinalizepsbt), with the
  signer on another node and a wallet input in the same transaction
- invalid signatures, wrong control blocks and the depth-zero rule of BIP 360
- soft-fork behaviour: a node without the P2MR rules (node 1) refuses to relay
  P2MR spends but accepts blocks with them, and accepts a block that breaks the
  P2MR rules, which an upgraded node (node 0) rejects.
"""

from decimal import Decimal

from test_framework.key import compute_xonly_pubkey, generate_privkey, TaggedHash
from test_framework.messages import COIN, CTransaction, CTxIn, CTxInWitness, CTxOut, COutPoint, ser_string, sha256, tx_from_hex
from test_framework.script import CScript, OP_2, OP_CHECKSIGPQ, OP_CHECKSIGVERIFY, OP_RETURN, OP_TRUE
from test_framework.segwit_addr import encode_segwit_address
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, assert_greater_than, assert_raises_rpc_error
from test_framework.wallet_util import bytes_to_wif

ALGOS = {
    # name: (pubkey size, signature size)
    "mldsa87": (2592, 4627),
    "mldsa44": (1312, 2420),
    "slhdsa128s": (32, 7856),
}


class BTCXP2MRTest(BitcoinTestFramework):
    def set_test_params(self):
        self.num_nodes = 2
        self.setup_clean_chain = True
        # Node 1 runs without the P2MR rules, like a Bitcoin node that has not upgraded.
        self.extra_args = [["-txindex"], ["-testactivationheight=p2mr@100000"]]

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def fund(self, address, amount=Decimal("1.0")):
        node = self.nodes[0]
        txid = node.sendtoaddress(address, amount)
        self.generate(node, 1)
        tx = node.getrawtransaction(txid, True)
        vout = next(o["n"] for o in tx["vout"] if o["scriptPubKey"].get("address") == address)
        assert_equal(tx["vout"][vout]["scriptPubKey"]["type"], "witness_v2_p2mr")
        return txid, vout, tx["vout"][vout]["value"]

    def spend_tx(self, txid, vout, value):
        node = self.nodes[0]
        dest = node.getnewaddress()
        return node.createrawtransaction([{"txid": txid, "vout": vout}], {dest: value - Decimal("0.001")})

    def run_test(self):
        node = self.nodes[0]
        self.generate(node, 110)

        self.log.info("Deployment info reports p2mr")
        info = node.getdeploymentinfo()["deployments"]["p2mr"]
        assert_equal(info["type"], "buried")
        assert info["active"]
        assert not self.nodes[1].getdeploymentinfo()["deployments"]["p2mr"]["active"]

        self.test_single_key_template()
        self.test_pq_spends()
        self.test_mixed_tree()
        self.test_psbt()
        self.test_failures()
        self.test_depth_zero()
        self.test_soft_fork()

    def test_single_key_template(self):
        """createp2mraddress builds the single-key template of integrations/SPEC.md."""
        self.log.info("createp2mraddress builds the SPEC single-key template")
        node = self.nodes[0]
        # Seed and public key of the first single-key vector in integrations/vectors/btcx-wallet-vectors.json.
        key = node.pqkeygen("mldsa87", "65599b860a86cf5508f582ecfe4a4f8ecddbc0fb738fa445acca13bd4ebc2db7")
        pubkey = bytes.fromhex(key["pubkey"])
        assert_equal(sha256(pubkey).hex(), "6fbc63a26781c8b8036c01089374ba82856b8ad5c4836e0c97f68eef98b77c36")
        assert_equal(key["algorithm_id"], 2)
        # Key leaf (0xc2): <0x02 || pubkey> OP_CHECKSIGPQ. Padding leaf (0xc0): OP_RETURN <TaggedHash("BTCX/P2MRPad", key leaf hash)>.
        key_leaf = CScript([bytes([2]) + pubkey, OP_CHECKSIGPQ])
        assert_equal(key["leaf_script"], key_leaf.hex())
        key_hash = TaggedHash("TapLeaf", bytes([0xc2]) + ser_string(key_leaf))
        pad_leaf = CScript([OP_RETURN, TaggedHash("BTCX/P2MRPad", key_hash)])
        pad_hash = TaggedHash("TapLeaf", bytes([0xc0]) + ser_string(pad_leaf))
        root = TaggedHash("TapBranch", b"".join(sorted([key_hash, pad_hash])))
        tree = node.createp2mraddress([{"pubkey": key["pubkey"]}])
        assert_equal(tree["leaves"][0]["script"], key_leaf.hex())
        assert_equal(tree["leaves"][0]["leaf_hash"], key_hash.hex())
        assert_equal(tree["leaves"][1]["script"], pad_leaf.hex())
        assert_equal(tree["leaves"][0]["control_block"], "c3" + pad_hash.hex())
        assert_equal(tree["merkle_root"], root.hex())
        assert_equal(tree["address"], encode_segwit_address("bcrt", 2, root))
        # The same two leaves given explicitly give the same address.
        explicit = node.createp2mraddress([{"script": key_leaf.hex(), "leaf_version": 0xc2}, {"script": pad_leaf.hex(), "leaf_version": 0xc0}])
        assert_equal(explicit["address"], tree["address"])

    def test_pq_spends(self):
        node = self.nodes[0]
        for algo, (pk_size, sig_size) in ALGOS.items():
            self.log.info(f"Spend a P2MR output with a {algo} key")
            key = node.pqkeygen(algo)
            assert_equal(key["algorithm"], algo)
            assert_equal(key["pubkey_size"], pk_size)
            assert_equal(len(key["pubkey"]), 2 * pk_size)
            # Same seed, same key
            assert_equal(node.pqkeygen(algo, key["seed"])["pubkey"], key["pubkey"])

            leaf = {"pubkey": key["pubkey"]}
            if algo == "slhdsa128s":
                assert_raises_rpc_error(-8, "set algorithm", node.createp2mraddress, [leaf])
                leaf["algorithm"] = algo
            tree = node.createp2mraddress([leaf])
            address = tree["address"]
            assert address.startswith("bcrt1z")
            # A single key is padded with an unspendable leaf so the tree is not depth zero.
            assert_equal(len(tree["leaves"]), 2)
            assert tree["leaves"][1]["padding"]
            # The padding leaf is OP_RETURN <TaggedHash("BTCX/P2MRPad", key leaf hash)>, so the address
            # depends only on the key (integrations/SPEC.md).
            assert_equal(tree["leaves"][1]["script"],
                         "6a20" + TaggedHash("BTCX/P2MRPad", bytes.fromhex(tree["leaves"][0]["leaf_hash"])).hex())
            assert_equal(node.createp2mraddress([leaf])["address"], tree["address"])
            pq_leaf = tree["leaves"][0]
            assert_equal(pq_leaf["leaf_version"], 0xc2)
            assert_equal(pq_leaf["script"], key["leaf_script"])
            assert_equal(pq_leaf["depth"], 1)

            v = node.validateaddress(address)
            assert v["isvalid"]
            assert_equal(v["witness_version"], 2)
            assert_equal(node.decodescript(tree["scriptPubKey"])["type"], "witness_v2_p2mr")

            txid, vout, value = self.fund(address)
            raw = self.spend_tx(txid, vout, value)
            signed = node.signp2mrtransaction(raw, 0, pq_leaf["script"], pq_leaf["control_block"],
                                              [{"algorithm": algo, "seed": key["seed"]}])
            assert signed["complete"], signed
            tx = tx_from_hex(signed["hex"])
            witness = tx.wit.vtxinwit[0].scriptWitness.stack
            assert_equal(len(witness), 3)
            assert_equal(len(witness[0]), sig_size)
            assert_equal(witness[2][0], 0xc3)  # leaf version 0xc2 with the low bit set
            decoded = node.decoderawtransaction(signed["hex"])
            self.log.info(f"  {algo}: witness {signed['witness_size']} bytes, tx vsize {decoded['vsize']} vB, weight {decoded['weight']} WU")

            # Not yet broadcast: the unupgraded node refuses to relay it.
            res = self.nodes[1].testmempoolaccept([signed["hex"]])[0]
            assert not res["allowed"]
            assert "reserved for soft-fork upgrades" in res["reject-reason"], res
            assert node.testmempoolaccept([signed["hex"]])[0]["allowed"]

            spend_txid = node.sendrawtransaction(signed["hex"])
            self.generate(node, 1)  # also checks that node 1 accepts the block
            assert_equal(node.getrawtransaction(spend_txid, True)["confirmations"], 1)

            # A signature hash type byte can be appended.
            txid, vout, value = self.fund(address)
            raw = self.spend_tx(txid, vout, value)
            signed = node.signp2mrtransaction(raw, 0, pq_leaf["script"], pq_leaf["control_block"],
                                              [{"algorithm": algo, "seed": key["seed"]}], None, "ALL")
            assert signed["complete"], signed
            assert_equal(len(tx_from_hex(signed["hex"]).wit.vtxinwit[0].scriptWitness.stack[0]), sig_size + 1)
            node.sendrawtransaction(signed["hex"])
            self.generate(node, 1)

    def test_mixed_tree(self):
        node = self.nodes[0]
        self.log.info("Tree with a Schnorr leaf, an ML-DSA-87 leaf and a hybrid Schnorr + ML-DSA-44 leaf")
        priv = generate_privkey()
        xonly, _ = compute_xonly_pubkey(priv)
        wif = bytes_to_wif(priv)
        pq87 = node.pqkeygen("mldsa87")
        pq44 = node.pqkeygen("mldsa44")
        hybrid = CScript([xonly, OP_CHECKSIGVERIFY, bytes([1]) + bytes.fromhex(pq44["pubkey"]), OP_CHECKSIGPQ])
        tree = node.createp2mraddress([
            {"pubkey": xonly.hex(), "algorithm": "schnorr"},
            {"pubkey": pq87["pubkey"]},
            {"script": hybrid.hex(), "leaf_version": 0xc2},
        ])
        assert_equal(len(tree["leaves"]), 3)
        schnorr_leaf, pq_leaf, hybrid_leaf = tree["leaves"]
        assert_equal(schnorr_leaf["leaf_version"], 0xc0)
        assert_equal([leaf["depth"] for leaf in tree["leaves"]], [2, 2, 1])

        self.log.info("  spend the BIP 342 Schnorr leaf")
        txid, vout, value = self.fund(tree["address"])
        signed = node.signp2mrtransaction(self.spend_tx(txid, vout, value), 0, schnorr_leaf["script"],
                                          schnorr_leaf["control_block"], [{"algorithm": "schnorr", "privkey": wif}])
        assert signed["complete"], signed
        node.sendrawtransaction(signed["hex"])
        self.generate(node, 1)

        self.log.info("  spend the hybrid leaf (both signatures needed)")
        txid, vout, value = self.fund(tree["address"])
        raw = self.spend_tx(txid, vout, value)
        keys = [{"algorithm": "schnorr", "privkey": wif}, {"algorithm": "mldsa44", "seed": pq44["seed"]}]
        signed = node.signp2mrtransaction(raw, 0, hybrid_leaf["script"], hybrid_leaf["control_block"], keys)
        assert signed["complete"], signed
        only_schnorr = node.signp2mrtransaction(raw, 0, hybrid_leaf["script"], hybrid_leaf["control_block"], keys[:1])
        assert not only_schnorr["complete"]
        node.sendrawtransaction(signed["hex"])
        self.generate(node, 1)

        self.log.info("  spend the ML-DSA-87 leaf")
        txid, vout, value = self.fund(tree["address"])
        signed = node.signp2mrtransaction(self.spend_tx(txid, vout, value), 0, pq_leaf["script"],
                                          pq_leaf["control_block"], [{"seed": pq87["seed"]}])
        assert signed["complete"], signed
        node.sendrawtransaction(signed["hex"])
        self.generate(node, 1)

    def test_psbt(self):
        node, offline = self.nodes
        self.log.info("PSBT: update on the node, sign on another node, finalize")
        key = node.pqkeygen()
        tree = node.createp2mraddress([{"pubkey": key["pubkey"]}])
        leaf = tree["leaves"][0]
        txid, vout, value = self.fund(tree["address"])
        psbt = node.createpsbt([{"txid": txid, "vout": vout}], {node.getnewaddress(): value - Decimal("0.001")})
        # Nothing recorded yet: the finalizer has nothing to do.
        assert not node.p2mrfinalizepsbt(psbt)["complete"]
        assert_raises_rpc_error(-8, "do not match", node.p2mrupdatepsbt, psbt,
                                [{"input_index": 0, "leaf_script": tree["leaves"][1]["script"], "control_block": leaf["control_block"]}])
        psbt = node.p2mrupdatepsbt(psbt, [{"input_index": 0, "leaf_script": leaf["script"], "control_block": leaf["control_block"]}])
        decoded = node.decodepsbt(psbt)["inputs"][0]
        assert_equal(decoded["witness_utxo"]["scriptPubKey"]["hex"], tree["scriptPubKey"])
        record = decoded["proprietary"][0]
        assert_equal((record["identifier"], record["subtype"]), (b"btcx".hex(), 0))
        assert_equal(record["value"], leaf["script"] + "c2")

        # Node 1 has no UTXOs for this; the PSBT carries everything the signer needs.
        signed = offline.p2mrsignpsbt(psbt, [{"seed": key["seed"]}, {"algorithm": "mldsa44", "seed": node.pqkeygen("mldsa44")["seed"]}])
        assert_equal(signed["signatures"], 1)  # the ML-DSA-44 key is not in the leaf
        sig_record = [r for r in node.decodepsbt(signed["psbt"])["inputs"][0]["proprietary"] if r["subtype"] == 1][0]
        assert_equal(len(sig_record["value"]), 2 * ALGOS["mldsa87"][1])
        final = node.p2mrfinalizepsbt(signed["psbt"])
        assert final["complete"], final
        assert "proprietary" not in node.decodepsbt(final["psbt"])["inputs"][0]
        assert_equal(node.finalizepsbt(final["psbt"])["hex"], final["hex"])
        node.sendrawtransaction(final["hex"])
        self.generate(node, 1)

        self.log.info("PSBT: a hybrid leaf signed by two signers, combined, next to a wallet input")
        priv = generate_privkey()
        xonly, _ = compute_xonly_pubkey(priv)
        pq44 = node.pqkeygen("mldsa44")
        hybrid = CScript([xonly, OP_CHECKSIGVERIFY, bytes([1]) + bytes.fromhex(pq44["pubkey"]), OP_CHECKSIGPQ])
        tree = node.createp2mraddress([{"script": hybrid.hex()}])
        leaf = tree["leaves"][0]
        txid, vout, value = self.fund(tree["address"])
        wallet_utxo = node.listunspent()[0]
        psbt = node.createpsbt([{"txid": txid, "vout": vout}, {"txid": wallet_utxo["txid"], "vout": wallet_utxo["vout"]}],
                               {node.getnewaddress(): value + wallet_utxo["amount"] - Decimal("0.001")})
        psbt = node.p2mrupdatepsbt(psbt, [{"input_index": 0, "leaf_script": leaf["script"], "control_block": leaf["control_block"]}])
        processed = node.walletprocesspsbt(psbt)
        assert not processed["complete"]
        psbt = processed["psbt"]
        schnorr = node.p2mrsignpsbt(psbt, [{"algorithm": "schnorr", "privkey": bytes_to_wif(priv)}])["psbt"]
        pq = offline.p2mrsignpsbt(psbt, [{"algorithm": "mldsa44", "seed": pq44["seed"]}])["psbt"]
        only_one = node.p2mrfinalizepsbt(schnorr)
        assert not only_one["complete"]
        assert "input 0" in only_one["errors"][0]
        final = node.p2mrfinalizepsbt(node.combinepsbt([schnorr, pq]))
        assert final["complete"], final
        node.sendrawtransaction(final["hex"])
        self.generate(node, 1)

    def test_failures(self):
        node = self.nodes[0]
        self.log.info("Invalid spends are rejected")
        key = node.pqkeygen("mldsa87")
        other = node.pqkeygen("mldsa87")
        tree = node.createp2mraddress([{"pubkey": key["pubkey"]}, {"pubkey": other["pubkey"]}])
        leaf, other_leaf = tree["leaves"]
        txid, vout, value = self.fund(tree["address"])
        raw = self.spend_tx(txid, vout, value)

        # Wrong key for the leaf
        res = node.signp2mrtransaction(raw, 0, leaf["script"], leaf["control_block"], [{"seed": other["seed"]}])
        assert not res["complete"]
        assert_equal(res["error"], "Invalid post-quantum signature")
        assert_raises_rpc_error(-26, "Invalid post-quantum signature", node.sendrawtransaction, res["hex"])

        # Corrupted signature
        good = node.signp2mrtransaction(raw, 0, leaf["script"], leaf["control_block"], [{"seed": key["seed"]}])
        tx = tx_from_hex(good["hex"])
        sig = bytearray(tx.wit.vtxinwit[0].scriptWitness.stack[0])
        sig[100] ^= 1
        tx.wit.vtxinwit[0].scriptWitness.stack[0] = bytes(sig)
        assert_raises_rpc_error(-26, "Invalid post-quantum signature", node.sendrawtransaction, tx.serialize().hex())

        # Truncated signature
        tx.wit.vtxinwit[0].scriptWitness.stack[0] = bytes(sig[:-2])
        assert_raises_rpc_error(-26, "Invalid post-quantum signature size", node.sendrawtransaction, tx.serialize().hex())

        # Leaf script with the other leaf's control block
        assert_raises_rpc_error(-8, "do not match", node.signp2mrtransaction, raw, 0, leaf["script"],
                                other_leaf["control_block"], [{"seed": key["seed"]}])
        tx = tx_from_hex(good["hex"])
        tx.wit.vtxinwit[0].scriptWitness.stack[2] = bytes.fromhex(other_leaf["control_block"])
        assert_raises_rpc_error(-26, "Witness program hash mismatch", node.sendrawtransaction, tx.serialize().hex())

        # Control block low bit cleared
        tx = tx_from_hex(good["hex"])
        control = bytearray(tx.wit.vtxinwit[0].scriptWitness.stack[2])
        control[0] &= 0xfe
        tx.wit.vtxinwit[0].scriptWitness.stack[2] = bytes(control)
        assert_raises_rpc_error(-26, "P2MR control block low bit must be set", node.sendrawtransaction, tx.serialize().hex())

        # Witness with only one element: non-standard, and invalid in a block
        tx = tx_from_hex(good["hex"])
        tx.wit.vtxinwit[0].scriptWitness.stack = [b"\x01"]
        assert_raises_rpc_error(-26, "bad-witness-nonstandard", node.sendrawtransaction, tx.serialize().hex())
        assert_raises_rpc_error(-25, "P2MR witness must have a script and a control block",
                                self.generateblock, node, node.getnewaddress(), [tx.serialize().hex()])

        # The good one still works
        node.sendrawtransaction(good["hex"])
        self.generate(node, 1)

    def test_depth_zero(self):
        node = self.nodes[0]
        self.log.info("BIP 360: a depth-zero tree succeeds without running its script")
        # The leaf script would fail if it ran (OP_RETURN), but with m = 0 it is never executed.
        script = bytes([0x6a])
        leaf_hash = TaggedHash("TapLeaf", bytes([0xc0, len(script)]) + script)
        address = encode_segwit_address("bcrt", 2, leaf_hash)
        txid, vout, value = self.fund(address)
        tx = CTransaction()
        tx.vin = [CTxIn(COutPoint(int(txid, 16), vout))]
        dest = bytes.fromhex(node.getaddressinfo(node.getnewaddress())["scriptPubKey"])
        tx.vout = [CTxOut(int((value - Decimal("0.001")) * COIN), CScript(dest))]
        tx.wit.vtxinwit = [CTxInWitness()]
        tx.wit.vtxinwit[0].scriptWitness.stack = [script, bytes([0xc1])]
        node.sendrawtransaction(tx.serialize().hex())
        self.generate(node, 1)

    def test_soft_fork(self):
        node, old = self.nodes
        self.log.info("Soft fork: an unupgraded node accepts a block that breaks the P2MR rules, an upgraded one does not")
        key = node.pqkeygen("mldsa87")
        tree = node.createp2mraddress([{"pubkey": key["pubkey"]}])
        leaf = tree["leaves"][0]
        txid, vout, value = self.fund(tree["address"])
        self.sync_all()
        self.disconnect_nodes(0, 1)

        # Steal the output with a garbage signature: valid under the old rules (anyone can spend witness v2).
        tx = CTransaction()
        tx.vin = [CTxIn(COutPoint(int(txid, 16), vout))]
        tx.vout = [CTxOut(int((value - Decimal("0.001")) * COIN), CScript([OP_TRUE]))]
        tx.wit.vtxinwit = [CTxInWitness()]
        tx.wit.vtxinwit[0].scriptWitness.stack = [b"\x00" * ALGOS["mldsa87"][1], bytes.fromhex(leaf["script"]), bytes.fromhex(leaf["control_block"])]
        theft = tx.serialize().hex()

        block_hash = self.generateblock(old, old.getnewaddress(), [theft], sync_fun=self.no_op)["hash"]
        block_hex = old.getblock(block_hash, 0)
        assert_equal(old.getbestblockhash(), block_hash)
        result = node.submitblock(block_hex)
        assert result is not None and "script-verify-flag-failed (Invalid post-quantum signature)" in result, result
        assert block_hash != node.getbestblockhash()

        # And the honest spend is still valid for the upgraded node.
        signed = node.signp2mrtransaction(self.spend_tx(txid, vout, value), 0, leaf["script"], leaf["control_block"], [{"seed": key["seed"]}])
        assert signed["complete"]
        node.sendrawtransaction(signed["hex"])
        tip = self.generate(node, 1, sync_fun=self.no_op)[0]
        assert_greater_than(node.getblockcount(), 0)
        assert_equal(node.getbestblockhash(), tip)


if __name__ == '__main__':
    BTCXP2MRTest(__file__).main()
