#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""End-to-end checks of the BTCX integrations against a real BTCX node (regtest).

    run_e2e.py --bitcoind core/build/bin/bitcoind \
        [--electrum DIR] [--bdk-example BIN] [--drongo-classpath CP] [--ckpool BIN]

For every integration given, it derives a single-key P2MR address with that
integration's own code, has the node fund it, signs the ML-DSA-87 spend with
that integration's code and requires the node to accept it into the mempool and
a block. The reference implementation (integrations/_reference) always runs,
and its addresses are also cross-checked with the node's createp2mraddress.

ckpool: the pool pays its coinbase to a P2MR address; a minimal stratum client
takes a job from ckpool, the script solves the (trivial) regtest proof of work
for it and submits the block to the node, then spends that coinbase output
with a post-quantum signature after it matures.

Prints one line per check and a JSON summary; exits non-zero if any check failed.
"""

import argparse
import base64
import hashlib
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import traceback
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "_reference"))
import btcx_p2mr as ref  # noqa: E402

ROOT_SEED = bytes(64)          # the all-zero root seed of the shared vectors
RPC_USER, RPC_PASS = "btcx", "e2e"


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


class RPC:
    def __init__(self, port):
        self.url = f"http://127.0.0.1:{port}/"
        self.auth = base64.b64encode(f"{RPC_USER}:{RPC_PASS}".encode()).decode()

    def __call__(self, method, *params, wallet=None):
        url = self.url + (f"wallet/{wallet}" if wallet else "")
        req = urllib.request.Request(url, json.dumps({"jsonrpc": "1.0", "id": 1, "method": method, "params": list(params)}).encode(),
                                     {"Authorization": "Basic " + self.auth, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                out = json.loads(r.read())
        except urllib.error.HTTPError as e:
            out = json.loads(e.read())
        if out.get("error"):
            raise RuntimeError(f"{method}: {out['error']}")
        return out["result"]

    def __getattr__(self, name):
        return lambda *p, **kw: self(name, *p, **kw)


class Node:
    def __init__(self, bitcoind, extra_args=()):
        self.dir = tempfile.mkdtemp(prefix="btcx-e2e-")
        # bitcoin-node (built with -DENABLE_IPC=ON) also serves the IPC socket Stratum V2 templates come from
        self.ipc = os.path.basename(bitcoind) == "bitcoin-node"
        if self.ipc:
            extra_args = (*extra_args, "-ipcbind=unix")
        self.rpc_port, self.p2p_port = free_port(), free_port()
        self.proc = subprocess.Popen([bitcoind, "-regtest", f"-datadir={self.dir}", f"-rpcport={self.rpc_port}", f"-port={self.p2p_port}",
                                      f"-rpcuser={RPC_USER}", f"-rpcpassword={RPC_PASS}", "-server", "-listen=0", "-txindex",
                                      "-fallbackfee=0.0001", "-printtoconsole=0", *extra_args], stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
        self.rpc = RPC(self.rpc_port)
        for _ in range(120):
            try:
                self.rpc.getblockchaininfo()
                break
            except Exception:
                time.sleep(0.5)
        else:
            raise RuntimeError("bitcoind did not start")
        self.rpc.createwallet("w")
        self.addr = self.rpc.getnewaddress(wallet="w")
        self.rpc.generatetoaddress(101, self.addr)

    def stop(self):
        try:
            self.rpc.stop()
            self.proc.wait(30)
        except Exception:
            self.proc.kill()
        shutil.rmtree(self.dir, ignore_errors=True)

    def fund(self, address, amount=1.0):
        """Send `amount` to address and confirm it. Returns (txid, vout, sats, spk hex)."""
        txid = self.rpc.sendtoaddress(address, amount, wallet="w")
        self.rpc.generatetoaddress(1, self.addr)
        tx = self.rpc.getrawtransaction(txid, True)
        for o in tx["vout"]:
            if o["scriptPubKey"].get("address") == address:
                return txid, o["n"], int(round(o["value"] * 1e8)), o["scriptPubKey"]["hex"]
        raise RuntimeError("funding output not found")

    def unsigned_spend(self, txid, vout, sats, fee=100_000):
        dest = self.rpc.getnewaddress(wallet="w")
        return self.rpc.createrawtransaction([{"txid": txid, "vout": vout}], [{dest: (sats - fee) / 1e8}])

    def accept_and_mine(self, raw):
        res = self.rpc.testmempoolaccept([raw])[0]
        if not res["allowed"]:
            raise RuntimeError(f"node refused the spend: {res.get('reject-reason')}")
        txid = self.rpc.sendrawtransaction(raw)
        self.rpc.generatetoaddress(1, self.addr)
        conf = self.rpc.getrawtransaction(txid, True).get("confirmations", 0)
        if conf < 1:
            raise RuntimeError("spend not mined")
        dec = self.rpc.decoderawtransaction(raw)
        return {"txid": txid, "vsize": dec["vsize"], "witness_items": len(dec["vin"][0]["txinwitness"])}


def ref_spend_tx(unsigned_hex, sats, spk):
    """Parse a 1-input transaction from createrawtransaction into the reference Tx type."""
    b = bytes.fromhex(unsigned_hex)
    version = struct.unpack_from("<i", b, 0)[0]
    pos = 4
    assert b[pos] == 1
    pos += 1
    txid = b[pos:pos + 32][::-1]
    vout, = struct.unpack_from("<I", b, pos + 32)
    pos += 36
    sl = b[pos]
    pos += 1 + sl
    seq, = struct.unpack_from("<I", b, pos)
    pos += 4
    nout = b[pos]
    pos += 1
    outs = []
    for _ in range(nout):
        v, = struct.unpack_from("<q", b, pos)
        pos += 8
        n = b[pos]
        pos += 1
        outs.append(ref.TxOut(v, b[pos:pos + n]))
        pos += n
    lock, = struct.unpack_from("<I", b, pos)
    return ref.Tx(version, [ref.TxIn(txid, vout, seq)], outs, lock), [ref.TxOut(sats, bytes.fromhex(spk))]


# ---------------------------------------------------------------------------


def check_reference(node):
    out = {}
    for algo in ("mldsa87", "mldsa44"):
        for index in (0, 1):
            k = ref.pq_keygen(algo, ref.pq_hd_seed(ROOT_SEED, algo, 0, 0, index))
            t = ref.single_key_p2mr(k.pubkey)
            got = node.rpc.createp2mraddress([{"script": t.leaf_script.hex(), "leaf_version": ref.LEAF_PQ_TAPSCRIPT},
                                              {"script": t.padding_script.hex(), "leaf_version": ref.LEAF_TAPSCRIPT}])
            if got["address"] != t.address(ref.BTCX_REGTEST) or got["leaves"][0]["control_block"] != t.control_block.hex():
                raise RuntimeError(f"createp2mraddress disagrees for {algo}/{index}")
    k = ref.pq_keygen("mldsa87", ref.pq_hd_seed(ROOT_SEED, "mldsa87", 0, 0, 0))
    t = ref.single_key_p2mr(k.pubkey)
    txid, vout, sats, spk = node.fund(t.address(ref.BTCX_REGTEST))
    tx, spent = ref_spend_tx(node.unsigned_spend(txid, vout, sats), sats, spk)
    ref.sign_single_key_input(tx, 0, spent, k)
    out.update(node.accept_and_mine(tx.serialize().hex()))
    out["createp2mraddress_matches"] = 4
    return out


def _wif(privkey: int) -> str:
    """Testnet/regtest WIF of a compressed private key (for p2mrsignpsbt's Schnorr keys)."""
    payload = b"\xef" + privkey.to_bytes(32, "big") + b"\x01"
    data = payload + hashlib.sha256(hashlib.sha256(payload).digest()).digest()[:4]
    alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
    n, s = int.from_bytes(data, "big"), ""
    while n:
        n, r = divmod(n, 58)
        s = alphabet[r] + s
    return "1" * (len(data) - len(data.lstrip(b"\0"))) + s


def check_reference_schemes(node):
    """The draft v3 schemes: SLH-DSA-SHA2-128s and hybrid (Schnorr + post-quantum) leaves.

    For each: createp2mraddress given only the key leaf adds the same padding leaf; a
    reference-signed spend is accepted and mined; and the node's PSBT roles (v2, the node's
    default) sign the same leaf with the same records the wallets write, deterministic
    post-quantum signatures byte-identical to the reference's.
    """
    out = {}
    for scheme in ("slhdsa128s", "hybrid-mldsa87", "hybrid-slhdsa128s"):
        algo = ref.scheme_algo(scheme)
        for index, signer in ((0, "reference"), (1, "psbt")):
            k = ref.pq_keygen(algo, ref.pq_hd_seed(ROOT_SEED, algo, 0, 0, index))
            if ref.scheme_is_hybrid(scheme):
                sk = ref.bip32_derive_privkey(ROOT_SEED, ref.hybrid_schnorr_path(0, 0, index))
                t = ref.hybrid_p2mr(ref.xonly_pubkey(sk), k.pubkey, algo)
                keys = [{"algorithm": "schnorr", "privkey": _wif(sk)}, {"algorithm": algo, "seed": k.seed.hex()}]
            else:
                sk = None
                t = ref.single_key_p2mr(k.pubkey, algo)
                keys = [{"algorithm": algo, "seed": k.seed.hex()}]
            got = node.rpc.createp2mraddress([{"script": t.leaf_script.hex(), "leaf_version": ref.LEAF_PQ_TAPSCRIPT}])
            if got["address"] != t.address(ref.BTCX_REGTEST) or got["leaves"][0]["control_block"] != t.control_block.hex():
                raise RuntimeError(f"createp2mraddress disagrees for {scheme}/{index}")
            txid, vout, sats, spk = node.fund(t.address(ref.BTCX_REGTEST))
            unsigned = node.unsigned_spend(txid, vout, sats)
            tx, spent = ref_spend_tx(unsigned, sats, spk)
            if signer == "reference":
                if sk is None:
                    ref.sign_single_key_input(tx, 0, spent, k)
                else:
                    ref.sign_hybrid_input(tx, 0, spent, sk, k)
                res = node.accept_and_mine(tx.serialize().hex())
            else:
                psbt = node.rpc.converttopsbt(unsigned)
                psbt = node.rpc.p2mrupdatepsbt(psbt, [{"input_index": 0, "leaf_script": t.leaf_script.hex(),
                                                       "control_block": t.control_block.hex()}])
                signed = node.rpc.p2mrsignpsbt(psbt, keys)
                if signed["signatures"] != len(keys):
                    raise RuntimeError(f"p2mrsignpsbt made {signed['signatures']} signatures for {scheme}")
                msg = ref.tapscript_sighash(tx, 0, spent, t.leaf_hash)
                pq_sig = k.sign(msg)
                decoded = node.rpc.decodepsbt(signed["psbt"])
                values = [bytes.fromhex(p["value"]) for p in decoded["inputs"][0].get("proprietary", []) if p["subtype"] == ref.BTCX_PSBT_IN_SIG]
                if algo != "mldsa87" and algo != "mldsa44" and pq_sig not in values:
                    raise RuntimeError(f"{scheme}: the node's deterministic SLH-DSA signature differs from the reference's")
                fin = node.rpc.p2mrfinalizepsbt(signed["psbt"])
                if not fin["complete"]:
                    raise RuntimeError(f"p2mrfinalizepsbt incomplete for {scheme}: {fin.get('errors')}")
                res = node.accept_and_mine(fin["hex"])
            out[f"{scheme}_{signer}_vsize"] = res["vsize"]
            if res["vsize"] > ref.estimate_input_vsize(scheme) + 60:
                raise RuntimeError(f"{scheme}: vsize {res['vsize']} far above the estimate {ref.estimate_input_vsize(scheme)}")
    return out


def check_electrum(node, electrum_dir):
    sys.path.insert(0, electrum_dir)
    from electrum import constants, p2mr, bitcoin  # noqa
    constants.BitcoinRegtest.set_as_network()
    k = p2mr.derive_key(ROOT_SEED, 0)
    t = p2mr.single_key_p2mr(k.pubkey)
    addr = t.address()
    if addr != ref.single_key_p2mr(k.pubkey).address(ref.BTCX_REGTEST):
        raise RuntimeError("electrum address differs from the reference")
    if not bitcoin.is_p2mr_address(addr):
        raise RuntimeError("electrum does not recognise its own P2MR address")
    txid, vout, sats, spk = node.fund(addr)
    rtx, spent = ref_spend_tx(node.unsigned_spend(txid, vout, sats), sats, spk)
    tx = p2mr.Tx(rtx.version, [p2mr.TxIn(i.txid, i.vout, i.sequence) for i in rtx.vin],
                 [p2mr.TxOut(o.value, o.script_pubkey) for o in rtx.vout], rtx.locktime)
    p2mr.sign_single_key_input(tx, 0, [p2mr.TxOut(sats, bytes.fromhex(spk))], k)
    return {"address": addr, **node.accept_and_mine(tx.serialize().hex())}


def check_bdk(node, example):
    base = [example, "--root-seed", ROOT_SEED.hex(), "--network", "regtest", "--rpc", f"http://127.0.0.1:{node.rpc_port}",
            "--user", RPC_USER, "--pass", RPC_PASS]
    info = json.loads(subprocess.check_output(base + ["address", "0"]))
    node.fund(info["address"], 1.0)
    node.fund(info["address"], 0.5)
    bal = json.loads(subprocess.check_output(base + ["balance"]))
    if bal["balance_sat"] != 150_000_000 or bal["utxos"] != 2:
        raise RuntimeError(f"bdk balance {bal}")
    dest = node.rpc.getnewaddress(wallet="w")
    sent = json.loads(subprocess.check_output(base + ["send", dest, "120000000", "3"]))
    node.rpc.generatetoaddress(1, node.addr)
    if node.rpc.getrawtransaction(sent["txid"], True).get("confirmations", 0) < 1:
        raise RuntimeError("bdk spend not mined")
    after = json.loads(subprocess.check_output(base + ["balance"]))
    expected_change = 150_000_000 - 120_000_000 - sent["fee_sat"]
    if after["balance_sat"] != expected_change:
        raise RuntimeError(f"bdk change {after} != {expected_change}")
    return {"address": info["address"], "inputs": 2, **sent, "change_sat": after["balance_sat"]}


def check_drongo(node, classpath):
    runner = os.path.join(HERE, "DrongoE2E.java")
    java = [os.environ.get("JAVA", "java"), "-cp", classpath, runner]
    addr = subprocess.check_output(java + ["address", ROOT_SEED.hex()], text=True).split()[-1]
    if addr != ref.single_key_p2mr(ref.pq_keygen("mldsa87", ref.pq_hd_seed(ROOT_SEED, "mldsa87", 0, 0, 0)).pubkey).address(ref.BTCX_REGTEST):
        raise RuntimeError(f"drongo address {addr} differs from the reference")
    txid, vout, sats, spk = node.fund(addr)
    unsigned = node.unsigned_spend(txid, vout, sats)
    signed = subprocess.check_output(java + ["sign", ROOT_SEED.hex(), unsigned, str(sats)], text=True).split()[-1]
    return {"address": addr, **node.accept_and_mine(signed)}


def check_drongo_wallet(node, classpath):
    """Sparrow's wallet layer (drongo Wallet, PSBT) for every P2MR scheme, interoperating with the node's PSBT RPCs.

    Per scheme: the wallet of the BIP39 test mnemonic must give the reference address; the node funds it; the wallet's own
    PSBT (v2) must decode on the node and carry the btcx leaf record so that p2mrsignpsbt + p2mrfinalizepsbt complete it
    (checked with testmempoolaccept); the wallet must sign a PSBT v2 made by the node's createpsbt; and the wallet's own
    signed transaction must be accepted and mined, with a fee that matches its vsize.
    """
    runner = os.path.join(HERE, "DrongoE2E.java")
    java = [os.environ.get("JAVA", "java"), "-cp", classpath, runner]
    seed = hashlib.pbkdf2_hmac("sha512", ("abandon " * 11 + "about").encode(), b"mnemonic", 2048)
    out = {}
    for scheme in ref.SCHEMES:
        algo = ref.scheme_algo(scheme)
        k = ref.pq_keygen(algo, ref.pq_hd_seed(seed, algo, 0, 0, 0))
        if ref.scheme_is_hybrid(scheme):
            t = ref.hybrid_p2mr(ref.xonly_pubkey(ref.bip32_derive_privkey(seed, ref.hybrid_schnorr_path(0, 0, 0))), k.pubkey, algo)
        else:
            t = ref.single_key_p2mr(k.pubkey, algo)
        addr = subprocess.check_output(java + ["wallet-address", scheme], text=True).split()[-1]
        if addr != t.address(ref.BTCX_REGTEST):
            raise RuntimeError(f"{scheme}: drongo wallet address {addr} differs from the reference")
        txid, vout, sats, spk = node.fund(addr)
        funding = node.rpc.getrawtransaction(txid)
        dest = node.rpc.getnewaddress(wallet="w")
        height = str(node.rpc.getblockcount())
        printed = subprocess.check_output(java + ["wallet-psbt", scheme, funding, dest, str(sats // 2), "2.0", height], text=True)
        lines = [line for line in printed.splitlines() if line and " " not in line]   # drongo may log to stdout
        psbt, export, own = lines[-3], lines[-2], lines[-1]
        keys_out = subprocess.check_output(java + ["wallet-keys", scheme], text=True).split()
        keys = ([{"algorithm": "schnorr", "privkey": keys_out[1]}] if ref.scheme_is_hybrid(scheme) else []) + [{"algorithm": algo, "seed": keys_out[0]}]
        for version, candidate in ((2, psbt), (0, export)):
            decoded = node.rpc.decodepsbt(candidate)
            if decoded.get("psbt_version", 0) != version:
                raise RuntimeError(f"{scheme}: expected a PSBT v{version} from the wallet")
            if not any(p["identifier"] == "62746378" and p["subtype"] == 0 for p in decoded["inputs"][0].get("proprietary", [])):
                raise RuntimeError(f"{scheme}: the wallet's PSBT v{version} has no btcx leaf record")
            signed = node.rpc.p2mrsignpsbt(candidate, keys)
            fin = node.rpc.p2mrfinalizepsbt(signed["psbt"])
            if not fin["complete"] or not node.rpc.testmempoolaccept([fin["hex"]])[0]["allowed"]:
                raise RuntimeError(f"{scheme}: the node could not sign and finalize the wallet's PSBT v{version}: {fin.get('errors')}")
        node_psbt = node.rpc.createpsbt([{"txid": txid, "vout": vout}], [{dest: round((sats - 300_000) / 1e8, 8)}])
        node_psbt = node.rpc.p2mrupdatepsbt(node_psbt, [])
        from_node = subprocess.check_output(java + ["wallet-sign-psbt", scheme, funding, node_psbt, height], text=True).split()[-1]
        res = node.rpc.testmempoolaccept([from_node])[0]
        if not res["allowed"]:
            raise RuntimeError(f"{scheme}: the wallet's signature on the node's PSBT v2 was refused: {res.get('reject-reason')}")
        mined = node.accept_and_mine(own)
        fee = sats - sum(int(round(o["value"] * 1e8)) for o in node.rpc.decoderawtransaction(own)["vout"])
        if abs(fee - 2 * mined["vsize"]) > 4:
            raise RuntimeError(f"{scheme}: fee {fee} does not match vsize {mined['vsize']} at 2 sat/vB")
        out[scheme] = {"vsize": mined["vsize"], "fee": fee}
    return out


def check_embit(node, embit_src):
    sys.path.insert(0, embit_src)
    from embit import p2mr as ep2mr, script as escript  # noqa
    from embit.networks import NETWORKS
    from embit.transaction import Transaction
    k = ep2mr.PQPrivateKey.from_root_seed(ROOT_SEED, 0, 0, 3)
    t = ep2mr.SingleKeyP2MR(k.pubkey)
    addr = t.address(NETWORKS["regtest"])
    want = ref.single_key_p2mr(ref.pq_keygen("mldsa87", ref.pq_hd_seed(ROOT_SEED, "mldsa87", 0, 0, 3)).pubkey).address(ref.BTCX_REGTEST)
    if addr != want:
        raise RuntimeError(f"embit address {addr} differs from the reference {want}")
    if escript.address_to_scriptpubkey(addr) != t.script_pubkey():
        raise RuntimeError("embit does not parse its own P2MR address")
    txid, vout, sats, spk = node.fund(addr)
    tx = Transaction.parse(bytes.fromhex(node.unsigned_spend(txid, vout, sats)))
    ep2mr.sign_input(tx, 0, [t.script_pubkey()], [sats], k)
    return {"address": addr, **node.accept_and_mine(tx.serialize().hex())}


def check_bitcoinjs(node, lib_dir):
    js = ["node", os.path.join(HERE, "bitcoinjs_e2e.mjs"), lib_dir]
    info = json.loads(subprocess.check_output(js + ["address", ROOT_SEED.hex()], text=True))
    want = ref.single_key_p2mr(ref.pq_keygen("mldsa87", ref.pq_hd_seed(ROOT_SEED, "mldsa87", 0, 0, 5)).pubkey).address(ref.BTCX_REGTEST)
    if info["address"] != want:
        raise RuntimeError(f"bitcoinjs-lib address {info['address']} differs from the reference {want}")
    txid, vout, sats, spk = node.fund(info["address"])
    signed = subprocess.check_output(js + ["sign", ROOT_SEED.hex(), node.unsigned_spend(txid, vout, sats), str(sats)], text=True).split()[-1]
    return {"address": info["address"], **node.accept_and_mine(signed)}


def check_nbitcoin(node, tool):
    """tool: the NBitcoinE2E binary (tools/e2e/nbitcoin) built against the patched NBitcoin."""
    info = json.loads(subprocess.check_output([tool, "address", ROOT_SEED.hex()], text=True))
    want = ref.single_key_p2mr(ref.pq_keygen("mldsa87", ref.pq_hd_seed(ROOT_SEED, "mldsa87", 0, 0, 11)).pubkey).address(ref.BTCX_REGTEST)
    if info["address"] != want:
        raise RuntimeError(f"NBitcoin address {info['address']} differs from the reference {want}")
    txid, vout, sats, spk = node.fund(info["address"])
    signed = subprocess.check_output([tool, "sign", ROOT_SEED.hex(), node.unsigned_spend(txid, vout, sats), str(sats)], text=True).split()[-1]
    return {"address": info["address"], **node.accept_and_mine(signed)}


# --- ckpool ----------------------------------------------------------------

def sha256d(b):
    return hashlib.sha256(hashlib.sha256(b).digest()).digest()


def parse_varint(b, pos):
    n = b[pos]
    if n < 0xfd:
        return n, pos + 1
    if n == 0xfd:
        return struct.unpack_from("<H", b, pos + 1)[0], pos + 3
    if n == 0xfe:
        return struct.unpack_from("<I", b, pos + 1)[0], pos + 5
    return struct.unpack_from("<Q", b, pos + 1)[0], pos + 9


def parse_legacy_coinbase(b):
    pos = 4
    nin, pos = parse_varint(b, pos)
    assert nin == 1
    pos += 36
    sl, pos = parse_varint(b, pos)
    pos += sl + 4
    in_end = pos
    nout, pos = parse_varint(b, pos)
    outs = []
    for _ in range(nout):
        v, = struct.unpack_from("<q", b, pos)
        pos += 8
        n, pos = parse_varint(b, pos)
        outs.append((v, b[pos:pos + n]))
        pos += n
    return {"version": b[:4], "inputs": b[4:in_end], "outputs": b[in_end:pos], "locktime": b[pos:pos + 4], "outs": outs}


def mine_via_stratum(node, port, username, t, k, proc, logpath):
    """Take a job from a stratum v1 server, check its coinbase pays the P2MR output t,
    solve and submit the block, then spend the matured coinbase with key k."""
    # A server can accept a connection before it has a block template and then drop
    # the client (ckpool does this while its stratifier starts), so reconnect until
    # a job arrives or the deadline passes.
    en1 = en2size = job = None
    deadline = time.time() + 60
    while job is None and time.time() < deadline:
        if proc.poll() is not None:
            raise RuntimeError("stratum server exited: " + open(logpath).read()[-2000:])
        try:
            sock = socket.create_connection(("127.0.0.1", port), timeout=5)
        except OSError:
            time.sleep(0.5)
            continue
        en1 = en2size = None
        try:
            sock.sendall((json.dumps({"id": 1, "method": "mining.subscribe", "params": ["btcx-e2e/1"]}) + "\n" +
                          json.dumps({"id": 2, "method": "mining.authorize", "params": [username, "x"]}) + "\n").encode())
            buf = b""
            sock.settimeout(2)
            while job is None and time.time() < deadline:
                try:
                    chunk = sock.recv(65536)
                except (socket.timeout, TimeoutError):
                    if proc.poll() is not None:
                        break
                    continue
                if not chunk:
                    break
                buf += chunk
                while b"\n" in buf and job is None:
                    line, buf = buf.split(b"\n", 1)
                    if not line.strip():
                        continue
                    m = json.loads(line)
                    if m.get("id") == 1 and m.get("result"):
                        en1, en2size = m["result"][1], m["result"][2]
                    elif m.get("method") == "mining.notify":
                        job = m["params"]
        except OSError:
            pass
        if job is None:
            sock.close()
            time.sleep(0.5)
    if job is None or en1 is None:
        logs = open(logpath).read()[-4000:]
        raise RuntimeError(f"no stratum job within 60 s (subscribed: {en1 is not None}); server log:\n{logs}")
    _, prevhash, coinb1, coinb2, branches, version, nbits, ntime = job[:8]
    coinbase = bytes.fromhex(coinb1 + en1 + "00" * en2size + coinb2)
    cb = parse_legacy_coinbase(coinbase)
    p2mr_outs = [v for v, spk in cb["outs"] if spk == t.script_pubkey]
    if not p2mr_outs or p2mr_outs[0] <= 0:
        raise RuntimeError(f"coinbase does not pay the P2MR address: {[(v, s.hex()) for v, s in cb['outs']]}")
    root = sha256d(coinbase)
    for br in branches:
        root = sha256d(root + bytes.fromhex(br))
    ph = bytes.fromhex(prevhash)
    ph = b"".join(ph[i:i + 4][::-1] for i in range(0, 32, 4))   # stratum word order -> internal
    if ph[::-1].hex() != node.rpc.getbestblockhash():
        raise RuntimeError("stratum prevhash does not match the node tip")
    target = int(nbits[2:], 16) << (8 * (int(nbits[:2], 16) - 3))
    head = struct.pack("<I", int(version, 16)) + ph + root + struct.pack("<I", int(ntime, 16)) + struct.pack("<I", int(nbits, 16))
    for nonce in range(1 << 20):
        h = sha256d(head + struct.pack("<I", nonce))
        if int.from_bytes(h, "little") <= target:
            break
    header = head + struct.pack("<I", nonce)
    has_commitment = any(spk[:6] == bytes.fromhex("6a24aa21a9ed") for v, spk in cb["outs"])
    if has_commitment:
        cbw = cb["version"] + b"\x00\x01" + cb["inputs"] + cb["outputs"] + b"\x01\x20" + bytes(32) + cb["locktime"]
    else:
        cbw = coinbase
    if branches:
        raise RuntimeError("expected an empty mempool (coinbase-only block)")
    res = node.rpc.submitblock((header + b"\x01" + cbw).hex())
    if res is not None:
        raise RuntimeError(f"submitblock: {res}")
    blk = node.rpc.getblock(node.rpc.getbestblockhash(), 2)
    cbtx = blk["tx"][0]
    n = [o["n"] for o in cbtx["vout"] if o["scriptPubKey"]["hex"] == t.script_pubkey.hex()][0]
    sats = int(round(cbtx["vout"][n]["value"] * 1e8))
    node.rpc.generatetoaddress(100, node.addr)
    tx, spent = ref_spend_tx(node.unsigned_spend(cbtx["txid"], n, sats), sats, t.script_pubkey.hex())
    ref.sign_single_key_input(tx, 0, spent, k)
    spend = node.accept_and_mine(tx.serialize().hex())
    return {"payout": t.address(ref.BTCX_REGTEST), "block_height": blk["height"], "coinbase_p2mr_sat": sats, "matured_spend": spend}


# Development keys from sv2-apps' config examples (the authority's secret key is public).
SV2_DEV_KEYS = {
    "static_private_key": "2Zdzjqd9c7EB4C9FBuqyDNzErruL4DNrJHoL5jhdE6QVArUTR8",
    "certificate": "11HpWbvGUzBwSTTVZMX6Dc1bVAupxFfvzkFqWfcQzXwVWWeCFQ6rQTDtrNbv4ncSx11gBb1trRbuhuCuXNptqbQBHnyx4VJKULV9e4AWew",
    "authority_public_key": "9auqWEzQDVyd2oe1JVGFLMLHZtCo2FFqZwtKA5gd9xbuEu7PH72",
}


def check_sv2(node, pool_bin, tproxy_bin):
    """SRI pool (Stratum V2, templates over the node's IPC socket) paying a P2MR coinbase,
    reached through the SRI translator by a stratum v1 miner."""
    if not node.ipc:
        raise RuntimeError("the Stratum V2 check needs bitcoin-node built with -DENABLE_IPC=ON (--bitcoind)")
    k = ref.pq_keygen("mldsa87", ref.pq_hd_seed(ROOT_SEED, "mldsa87", 0, 0, 12))
    t = ref.single_key_p2mr(k.pubkey)
    payout = t.address(ref.BTCX_REGTEST)
    work = tempfile.mkdtemp(prefix="btcx-sv2-")
    pool_port, sv1_port = free_port(), free_port()
    with open(os.path.join(work, "pool.toml"), "w") as f:
        f.write("".join(f'{k_} = "{v}"\n' for k_, v in SV2_DEV_KEYS.items()) + f"""listen_address = "127.0.0.1:{pool_port}"
coinbase_reward_script = "addr({payout})"
server_id = 1
pool_signature = "BTCX e2e"
shares_per_minute = 6.0
share_batch_size = 10

[template_provider_type.BitcoinCoreIpc]
version = 32
network = "regtest"
data_dir = "{node.dir}"
fee_threshold = 100
min_interval = 5
""")
    with open(os.path.join(work, "tproxy.toml"), "w") as f:
        f.write(f"""downstream_address = "127.0.0.1"
downstream_port = {sv1_port}
max_supported_version = 2
min_supported_version = 2
downstream_extranonce2_size = 4
verify_payout = false
aggregate_channels = true
supported_extensions = []

[downstream_difficulty_config]
min_individual_miner_hashrate = 100000.0
shares_per_minute = 6.0
enable_vardiff = false
job_keepalive_interval_secs = 60

[[upstreams]]
address = "127.0.0.1"
port = {pool_port}
authority_pubkey = "{SV2_DEV_KEYS['authority_public_key']}"
user_identity = "btcx-e2e"
""")
    logpath = os.path.join(work, "sv2.log")
    log = open(logpath, "w")
    pool = subprocess.Popen([pool_bin, "-c", os.path.join(work, "pool.toml")], stdout=log, stderr=subprocess.STDOUT)
    tproxy = None
    try:
        for _ in range(60):   # the translator gives up if the pool is not listening yet
            try:
                socket.create_connection(("127.0.0.1", pool_port), timeout=1).close()
                break
            except OSError:
                if pool.poll() is not None:
                    raise RuntimeError("SRI pool exited: " + open(logpath).read()[-3000:])
                time.sleep(0.5)
        tproxy = subprocess.Popen([tproxy_bin, "-c", os.path.join(work, "tproxy.toml")], stdout=log, stderr=subprocess.STDOUT)
        return mine_via_stratum(node, sv1_port, "btcx-e2e.worker", t, k, tproxy, logpath)
    finally:
        for p_ in (tproxy, pool):
            if p_:
                p_.terminate()
                try:
                    p_.wait(10)
                except subprocess.TimeoutExpired:
                    p_.kill()
        log.close()


def check_ckpool(node, ckpool_bin):
    k = ref.pq_keygen("mldsa87", ref.pq_hd_seed(ROOT_SEED, "mldsa87", 0, 0, 7))
    t = ref.single_key_p2mr(k.pubkey)
    payout = t.address(ref.BTCX_REGTEST)
    work = tempfile.mkdtemp(prefix="btcx-ckpool-")
    port = free_port()
    conf = {"btcd": [{"url": f"127.0.0.1:{node.rpc_port}", "auth": RPC_USER, "pass": RPC_PASS, "notify": False}],
            "btcaddress": payout, "serverurl": [f"127.0.0.1:{port}"], "mindiff": 1, "startdiff": 1,
            "logdir": os.path.join(work, "logs"), "blockpoll": 100}
    with open(os.path.join(work, "ckpool.conf"), "w") as f:
        json.dump(conf, f)
    log = open(os.path.join(work, "stdout.log"), "w")
    proc = subprocess.Popen([ckpool_bin, "-c", os.path.join(work, "ckpool.conf"), "-s", os.path.join(work, "sock"), "-k", "-l", "7"],
                            stdout=log, stderr=subprocess.STDOUT, cwd=work)
    try:
        return mine_via_stratum(node, port, "btcx-e2e", t, k, proc, os.path.join(work, "stdout.log"))
    finally:
        proc.terminate()
        try:
            proc.wait(10)
        except Exception:
            proc.kill()
        log.close()
        if os.environ.get("KEEP_CKPOOL_LOGS"):
            print("ckpool logs in", work)
        else:
            shutil.rmtree(work, ignore_errors=True)


def check_public_pool(node, pool_dir):
    k = ref.pq_keygen("mldsa87", ref.pq_hd_seed(ROOT_SEED, "mldsa87", 0, 0, 8))
    t = ref.single_key_p2mr(k.pubkey)
    payout = t.address(ref.BTCX_REGTEST)
    work = tempfile.mkdtemp(prefix="btcx-public-pool-")
    port, api = free_port(), free_port()
    env = dict(os.environ, BITCOIN_RPC_URL="http://127.0.0.1", BITCOIN_RPC_PORT=str(node.rpc_port), BITCOIN_RPC_USER=RPC_USER,
               BITCOIN_RPC_PASSWORD=RPC_PASS, BITCOIN_RPC_TIMEOUT="10000", NETWORK="regtest", STRATUM_PORT=str(port),
               API_PORT=str(api), API_SECURE="false", POOL_IDENTIFIER="btcx-e2e", DEV_FEE_ADDRESS="")
    logpath = os.path.join(work, "stdout.log")
    log = open(logpath, "w")
    proc = subprocess.Popen(["node", os.path.join(pool_dir, "dist", "main.js")], cwd=work, env=env, stdout=log, stderr=subprocess.STDOUT)
    try:
        return mine_via_stratum(node, port, payout + ".e2e", t, k, proc, logpath)
    finally:
        proc.terminate()
        try:
            proc.wait(10)
        except Exception:
            proc.kill()
        log.close()
        shutil.rmtree(work, ignore_errors=True)


def check_datum(node, datum_bin):
    k = ref.pq_keygen("mldsa87", ref.pq_hd_seed(ROOT_SEED, "mldsa87", 0, 0, 9))
    t = ref.single_key_p2mr(k.pubkey)
    work = tempfile.mkdtemp(prefix="btcx-datum-")
    port, api = free_port(), free_port()
    conf = {"bitcoind": {"rpcuser": RPC_USER, "rpcpassword": RPC_PASS, "rpcurl": f"http://127.0.0.1:{node.rpc_port}",
                         "notify_fallback": True, "work_update_seconds": 5},
            "stratum": {"listen_addr": "127.0.0.1", "listen_port": port},
            "mining": {"pool_address": t.address(ref.BTCX_REGTEST), "coinbase_tag_primary": "BTCX e2e", "coinbase_tag_secondary": "DATUM"},
            "api": {"listen_addr": "127.0.0.1", "listen_port": api, "admin_password": "", "modify_conf": False},
            "logger": {"log_to_console": True, "log_to_file": False, "log_level_console": 2},
            "datum": {"pool_host": "", "pooled_mining_only": False}}
    with open(os.path.join(work, "datum.json"), "w") as f:
        json.dump(conf, f)
    logpath = os.path.join(work, "stdout.log")
    log = open(logpath, "w")
    proc = subprocess.Popen([datum_bin, "-c", os.path.join(work, "datum.json")], cwd=work, stdout=log, stderr=subprocess.STDOUT)
    try:
        return mine_via_stratum(node, port, "btcx-e2e", t, k, proc, logpath)
    finally:
        proc.terminate()
        try:
            proc.wait(10)
        except Exception:
            proc.kill()
        log.close()
        shutil.rmtree(work, ignore_errors=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bitcoind", required=True)
    ap.add_argument("--electrum")
    ap.add_argument("--bdk-example")
    ap.add_argument("--drongo-classpath")
    ap.add_argument("--ckpool")
    ap.add_argument("--bitcoinjs", help="bitcoinjs-lib checkout with the BTCX patches, built")
    ap.add_argument("--public-pool", help="public-pool checkout with the BTCX patch, built (npm run build)")
    ap.add_argument("--datum", help="datum_gateway binary built with the BTCX patch")
    ap.add_argument("--embit", help="embit src/ directory with the BTCX patches")
    ap.add_argument("--sv2-pool", help="SRI pool_sv2 binary with the BTCX patch (needs --bitcoind pointing at bitcoin-node with IPC)")
    ap.add_argument("--sv2-translator", help="SRI translator_sv2 binary")
    ap.add_argument("--nbitcoin", help="NBitcoinE2E binary (tools/e2e/nbitcoin) built against the patched NBitcoin")
    a = ap.parse_args()
    for k in ("bitcoind", "electrum", "bdk_example", "ckpool", "embit", "bitcoinjs", "public_pool", "datum", "nbitcoin", "sv2_pool", "sv2_translator"):
        if getattr(a, k):
            setattr(a, k, os.path.abspath(getattr(a, k)))
    node = Node(a.bitcoind)
    results, failed = {}, False
    checks = [("reference", lambda: check_reference(node)), ("reference-schemes", lambda: check_reference_schemes(node))]
    if a.electrum:
        checks.append(("electrum", lambda: check_electrum(node, a.electrum)))
    if a.bdk_example:
        checks.append(("bdk", lambda: check_bdk(node, a.bdk_example)))
    if a.drongo_classpath:
        checks.append(("drongo", lambda: check_drongo(node, a.drongo_classpath)))
        checks.append(("drongo-wallet", lambda: check_drongo_wallet(node, a.drongo_classpath)))
    if a.bitcoinjs:
        checks.append(("bitcoinjs", lambda: check_bitcoinjs(node, a.bitcoinjs)))
    if a.sv2_pool:
        checks.append(("stratum-v2", lambda: check_sv2(node, a.sv2_pool, a.sv2_translator)))
    if a.nbitcoin:
        checks.append(("nbitcoin", lambda: check_nbitcoin(node, a.nbitcoin)))
    if a.embit:
        checks.append(("embit", lambda: check_embit(node, a.embit)))
    if a.public_pool:
        checks.append(("public-pool", lambda: check_public_pool(node, a.public_pool)))
    if a.datum:
        checks.append(("datum", lambda: check_datum(node, a.datum)))
    if a.ckpool:
        checks.append(("ckpool", lambda: check_ckpool(node, a.ckpool)))
    try:
        for name, fn in checks:
            try:
                results[name] = {"ok": True, **fn()}
                print(f"PASS {name}: {json.dumps(results[name])}", flush=True)
            except Exception as e:
                failed = True
                results[name] = {"ok": False, "error": str(e)}
                print(f"FAIL {name}: {e}", flush=True)
                traceback.print_exc()
    finally:
        node.stop()
    print(json.dumps(results, indent=1))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
