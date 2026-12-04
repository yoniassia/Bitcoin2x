# SPDX-License-Identifier: MIT
"""Regenerate btcx-wallet-vectors.json from the Python reference implementation.

python3 integrations/vectors/generate.py > integrations/vectors/btcx-wallet-vectors.json

Every value here is also checked against a real BTCX node (createp2mraddress,
testmempoolaccept) by integrations/tools/e2e/run_e2e.py in CI.
"""
import hashlib
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_reference"))
import btcx_p2mr as b  # noqa: E402

ROOT_SEEDS = ["00" * 64, bytes(range(64)).hex(), "000102030405060708090a0b0c0d0e0f"]
out = {"comment": "BTCX wallet integration vectors v2 (draft): algorithm-ID key elements, btcxtest signet. See integrations/SPEC.md.",
       "network": {"name": b.BTCXTEST.name, "hrp": b.BTCXTEST.hrp, "genesis": b.BTCXTEST.genesis,
                   "magic": b.BTCXTEST.magic.hex(), "p2p_port": b.BTCXTEST.p2p_port, "rpc_port": b.BTCXTEST.rpc_port,
                   "p2mr_height": b.BTCXTEST.p2mr_height, "signet_challenge": b.BTCXTEST.signet_challenge.hex(),
                   "genesis_header": b.BTCXTEST.genesis_header.hex()},
       "single_key": [], "sighash": []}
for rs in ROOT_SEEDS:
    for algo in ("mldsa87", "mldsa44"):
        for path in ([0, 0, 0], [0, 0, 1], [0, 1, 0]):
            seed = b.pq_hd_seed(bytes.fromhex(rs), algo, *path)
            k = b.pq_keygen(algo, seed)
            t = b.single_key_p2mr(k.pubkey, algo)
            out["single_key"].append({
                "root_seed": rs, "algorithm": algo, "path": path, "pq_seed": seed.hex(),
                "pubkey_sha256": hashlib.sha256(k.pubkey).hexdigest(),
                "algorithm_id": b.ALGOS[algo][0],
                "leaf_script_prefix": t.leaf_script[:4].hex(),
                "leaf_script_sha256": hashlib.sha256(t.leaf_script).hexdigest(),
                "leaf_hash": t.leaf_hash.hex(), "padding_script": t.padding_script.hex(),
                "merkle_root": t.merkle_root.hex(), "script_pubkey": t.script_pubkey.hex(),
                "control_block": t.control_block.hex(),
                "address_btcxtest": t.address(b.BTCXTEST), "address_regtest": t.address(b.BTCX_REGTEST),
            })
k = b.pq_keygen("mldsa87", b.pq_hd_seed(bytes(64), "mldsa87", 0, 0, 0))
t = b.single_key_p2mr(k.pubkey, "mldsa87")
tx = {"version": 2, "locktime": 0,
      "vin": [{"txid": "11" * 32, "vout": 0, "sequence": 0xFFFFFFFD}, {"txid": "22" * 32, "vout": 3, "sequence": 0xFFFFFFFF}],
      "vout": [{"value": 99_950_000, "script_pubkey": "0014" + "ab" * 20}, {"value": 1_000, "script_pubkey": t.script_pubkey.hex()}]}
spent = [{"value": 100_000_000, "script_pubkey": t.script_pubkey.hex()}, {"value": 5_000, "script_pubkey": "5120" + "cd" * 32}]
T = b.Tx(2, [b.TxIn(bytes.fromhex(i["txid"]), i["vout"], i["sequence"]) for i in tx["vin"]],
         [b.TxOut(o["value"], bytes.fromhex(o["script_pubkey"])) for o in tx["vout"]], 0)
S = [b.TxOut(o["value"], bytes.fromhex(o["script_pubkey"])) for o in spent]
for ht in (0, 1, 2, 3, 0x81, 0x82, 0x83):
    out["sighash"].append({"tx": tx, "spent": spent, "index": 0, "leaf_hash": t.leaf_hash.hex(), "hash_type": ht,
                           "sighash": b.tapscript_sighash(T, 0, S, t.leaf_hash, ht).hex()})
json.dump(out, sys.stdout, indent=1)
print()
