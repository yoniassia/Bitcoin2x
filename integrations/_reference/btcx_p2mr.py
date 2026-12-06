# SPDX-License-Identifier: MIT
"""Reference implementation of the BTCX wallet integration profile.

Everything a wallet needs to receive to and spend from a single-key
post-quantum BIP 360 P2MR output on the BTCX testnet (btcxtest), in one
dependency-light file:

* btcxtest network constants (a BIP 325 signet with its own genesis block)
* bech32 / bech32m (BIP 173 / BIP 350)
* BIP 360 P2MR trees: TapLeaf / TapBranch hashes, Merkle root, control block
* the BTCX single-key template: <algo_id || pq_pubkey> OP_CHECKSIGPQ in a 0xc2 leaf,
  paired with a deterministic OP_RETURN padding leaf (integrations/SPEC.md)
* BTCX post-quantum key generation from a 32-byte seed (docs/btcx-pq-leaf.md)
* the BTCX post-quantum HD derivation (SPEC.md, draft)
* the BIP 341/342 signature message for a script-path (leaf) spend
* signing a P2MR input with ML-DSA-44 / ML-DSA-87

* the hybrid template (Schnorr and post-quantum signatures both required) and
  the BIP 32 / BIP 340 code its Schnorr key needs
* input size estimates per scheme, and the PSBT `btcx` proprietary records

ML-DSA comes from the `cryptography` package (>= 46, OpenSSL 3.5+ backend).
SLH-DSA-SHA2-128s is not in `cryptography`; slhdsa_sha2_128s.py next to this
file implements it in pure Python (slow, but byte-identical to the node).

The wallet patches in integrations/* port this file into each project's own
code base. integrations/tools/e2e checks it against a real BTCX node.
"""

from __future__ import annotations

import hashlib
import struct
from dataclasses import dataclass
from typing import List, Optional, Sequence, Tuple

# --------------------------------------------------------------------------
# Network
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class Network:
    name: str
    hrp: str
    p2pkh: int
    p2sh: int
    wif: int
    genesis: str          # block hash, RPC byte order
    magic: bytes
    p2p_port: int
    rpc_port: int
    dns_seeds: Tuple[str, ...]
    bip44_coin_type: int
    p2mr_height: int      # first block with P2MR + PQ rules
    signet_challenge: Optional[bytes] = None   # BIP 325 block-signing script, None if not a signet
    genesis_header: Optional[bytes] = None     # 80-byte genesis block header


# btcxtest is a BIP 325 signet with its own genesis block (relaunched 4 Dec 2026; the
# earlier btcxtest forked Bitcoin testnet4 and is gone, with its coins and addresses).
# Blocks are signed by the BTCX seed servers: OP_1 <key1> <key2> OP_2 OP_CHECKMULTISIG.
BTCXTEST = Network(
    name="btcxtest",
    hrp="tbtcx",
    p2pkh=111, p2sh=196, wif=0xEF,
    genesis="000003238ff124028657e0fe29fb5b1d5bcc151601b50b54ece72b8b774cade5",
    magic=bytes.fromhex("f3b758d2"),
    p2p_port=19777, rpc_port=19776,
    dns_seeds=("seed.testnet.bitcoin2x.org", "seed2.testnet.bitcoin2x.org"),
    bip44_coin_type=1,
    p2mr_height=1,
    signet_challenge=bytes.fromhex(
        "512102acef62092c53321461f6dc4a4153901446d2cfa25d9271131f10f4843740a284"
        "210375652f3213e537faf30f61c6b3b2026f6cafb9b5267f1e881b3c425078e7143152ae"),
    genesis_header=(struct.pack("<i", 1) + bytes(32)
                    + bytes.fromhex("81b8d67e3cedbf4f7824ac4c936ae1a1a4274e29458d95249b7279952ae47228")[::-1]
                    + struct.pack("<III", 1796342400, 0x1e0377ae, 9331662)),
)

# Regtest on a BTCX node: Bitcoin's regtest values, P2MR active from block 0.
BTCX_REGTEST = Network(
    name="regtest", hrp="bcrt", p2pkh=111, p2sh=196, wif=0xEF,
    genesis="0f9188f13cb7b2c71f2a335e3a4fc328bf5beb436012afca590b1a11466e2206",
    magic=bytes.fromhex("fabfb5da"), p2p_port=18444, rpc_port=18443,
    dns_seeds=(), bip44_coin_type=1, p2mr_height=0,
)

# --------------------------------------------------------------------------
# bech32 / bech32m
# --------------------------------------------------------------------------

CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
BECH32_CONST = 1
BECH32M_CONST = 0x2BC830A3


def _polymod(values: Sequence[int]) -> int:
    gen = (0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3)
    chk = 1
    for v in values:
        top = chk >> 25
        chk = (chk & 0x1FFFFFF) << 5 ^ v
        for i in range(5):
            chk ^= gen[i] if (top >> i) & 1 else 0
    return chk


def _hrp_expand(hrp: str) -> List[int]:
    return [ord(x) >> 5 for x in hrp] + [0] + [ord(x) & 31 for x in hrp]


def _convertbits(data: Sequence[int], frombits: int, tobits: int, pad: bool) -> Optional[List[int]]:
    acc = bits = 0
    ret: List[int] = []
    maxv = (1 << tobits) - 1
    for value in data:
        if value < 0 or value >> frombits:
            return None
        acc = (acc << frombits) | value
        bits += frombits
        while bits >= tobits:
            bits -= tobits
            ret.append((acc >> bits) & maxv)
    if pad:
        if bits:
            ret.append((acc << (tobits - bits)) & maxv)
    elif bits >= frombits or ((acc << (tobits - bits)) & maxv):
        return None
    return ret


def encode_segwit_address(hrp: str, witver: int, witprog: bytes) -> str:
    const = BECH32_CONST if witver == 0 else BECH32M_CONST
    data = [witver] + _convertbits(witprog, 8, 5, True)
    values = _hrp_expand(hrp) + data
    pm = _polymod(values + [0] * 6) ^ const
    checksum = [(pm >> 5 * (5 - i)) & 31 for i in range(6)]
    addr = hrp + "1" + "".join(CHARSET[d] for d in data + checksum)
    if decode_segwit_address(hrp, addr) == (None, None):
        raise ValueError("cannot encode this witness program")
    return addr


def decode_segwit_address(hrp: str, addr: str) -> Tuple[Optional[int], Optional[bytes]]:
    """Return (witness version, program) or (None, None). Accepts any witness version (BIP 350)."""
    if any(ord(c) < 33 or ord(c) > 126 for c in addr) or (addr.lower() != addr and addr.upper() != addr):
        return None, None
    addr = addr.lower()
    pos = addr.rfind("1")
    if pos < 1 or pos + 7 > len(addr) or len(addr) > 90 or addr[:pos] != hrp:
        return None, None
    if any(c not in CHARSET for c in addr[pos + 1:]):
        return None, None
    data = [CHARSET.find(c) for c in addr[pos + 1:]]
    const = _polymod(_hrp_expand(hrp) + data)
    if const not in (BECH32_CONST, BECH32M_CONST):
        return None, None
    data = data[:-6]
    if not data:
        return None, None
    witver = data[0]
    prog = _convertbits(data[1:], 5, 8, False)
    if prog is None or not 2 <= len(prog) <= 40 or witver > 16:
        return None, None
    if witver == 0 and len(prog) not in (20, 32):
        return None, None
    if (witver == 0) != (const == BECH32_CONST):
        return None, None
    return witver, bytes(prog)


# --------------------------------------------------------------------------
# Hashes and script helpers
# --------------------------------------------------------------------------

def sha256(b: bytes) -> bytes:
    return hashlib.sha256(b).digest()


def tagged_hash(tag: str, msg: bytes) -> bytes:
    t = sha256(tag.encode())
    return sha256(t + t + msg)


def compact_size(n: int) -> bytes:
    if n < 0xFD:
        return bytes([n])
    if n <= 0xFFFF:
        return b"\xfd" + struct.pack("<H", n)
    if n <= 0xFFFFFFFF:
        return b"\xfe" + struct.pack("<I", n)
    return b"\xff" + struct.pack("<Q", n)


def push_data(data: bytes) -> bytes:
    n = len(data)
    if n < 0x4C:
        return bytes([n]) + data
    if n <= 0xFF:
        return b"\x4c" + bytes([n]) + data
    if n <= 0xFFFF:
        return b"\x4d" + struct.pack("<H", n) + data
    return b"\x4e" + struct.pack("<I", n) + data


OP_RETURN = 0x6A
OP_CHECKSIG = 0xAC
OP_CHECKSIGPQ = 0xBB
OP_CHECKSIGPQVERIFY = 0xBC
LEAF_TAPSCRIPT = 0xC0      # BIP 342
LEAF_PQ_TAPSCRIPT = 0xC2   # BTCX post-quantum tapscript
WITNESS_V2_P2MR = 2

# --------------------------------------------------------------------------
# P2MR trees
# --------------------------------------------------------------------------


def tapleaf_hash(script: bytes, leaf_version: int) -> bytes:
    return tagged_hash("TapLeaf", bytes([leaf_version & 0xFE]) + compact_size(len(script)) + script)


def tapbranch_hash(a: bytes, b: bytes) -> bytes:
    return tagged_hash("TapBranch", a + b if a < b else b + a)


def p2mr_script_pubkey(merkle_root: bytes) -> bytes:
    assert len(merkle_root) == 32
    return bytes([0x50 + WITNESS_V2_P2MR, 32]) + merkle_root


def p2mr_address(merkle_root: bytes, net: Network = BTCXTEST) -> str:
    return encode_segwit_address(net.hrp, WITNESS_V2_P2MR, merkle_root)


def is_p2mr_script(spk: bytes) -> bool:
    return len(spk) == 34 and spk[0] == 0x52 and spk[1] == 32


def control_block(leaf_version: int, path: Sequence[bytes]) -> bytes:
    """BIP 360 control block: leaf version with the low bit set, then the Merkle path."""
    return bytes([(leaf_version & 0xFE) | 1]) + b"".join(path)


def merkle_root_from_control_block(cb: bytes, leaf_hash: bytes) -> bytes:
    if len(cb) < 1 or (len(cb) - 1) % 32 or len(cb) > 1 + 32 * 128:
        raise ValueError("bad control block size")
    if not cb[0] & 1:
        raise ValueError("control block parity bit must be 1 (BIP 360)")
    k = leaf_hash
    for i in range(1, len(cb), 32):
        k = tapbranch_hash(k, cb[i:i + 32])
    return k


# --------------------------------------------------------------------------
# Post-quantum keys
# --------------------------------------------------------------------------

ALGOS = {
    # name: (algo id, pubkey size, signature size)
    "mldsa44": (0x01, 1312, 2420),
    "mldsa87": (0x02, 2592, 4627),
    "slhdsa128s": (0x03, 32, 7856),
}
DEFAULT_ALGO = "mldsa87"   # CNSA 2.0


def algo_from_pubkey(pubkey: bytes) -> str:
    """Guess the algorithm of a raw public key from its size (the three sizes differ).

    Only for keys a wallet made itself. A key read from a leaf script carries its
    algorithm ID: use parse_pq_key_element() for those.
    """
    for name, (_, pk_size, _) in ALGOS.items():
        if len(pubkey) == pk_size:
            return name
    raise ValueError(f"unknown post-quantum public key size {len(pubkey)}")


def algo_from_id(algo_id: int) -> str:
    for name, (i, _, _) in ALGOS.items():
        if i == algo_id:
            return name
    raise ValueError(f"unknown post-quantum algorithm ID {algo_id:#04x}")


def pq_key_element(algo: str, pubkey: bytes) -> bytes:
    """The key as OP_CHECKSIGPQ pops it: a one-byte algorithm ID, then the raw public key."""
    algo_id, pk_size, _ = ALGOS[algo]
    if len(pubkey) != pk_size:
        raise ValueError(f"{algo} public key must be {pk_size} bytes, not {len(pubkey)}")
    return bytes([algo_id]) + pubkey


def parse_pq_key_element(elem: bytes) -> Tuple[str, bytes]:
    """Split a leaf's key element into (algorithm, raw public key). The ID decides the
    algorithm; a known ID with the wrong key size is invalid (the script fails)."""
    if not elem:
        raise ValueError("empty post-quantum key element")
    algo = algo_from_id(elem[0])
    pubkey = elem[1:]
    if len(pubkey) != ALGOS[algo][1]:
        raise ValueError(f"{algo} key element has a {len(pubkey)}-byte key")
    return algo, pubkey


def expand_seed(algo: str, seed: bytes) -> bytes:
    """SHAKE256("BTCX/pqc/keygen/v1" || algo_id || seed), see core/src/pqc/README.md."""
    if len(seed) != 32:
        raise ValueError("seed must be 32 bytes")
    algo_id = ALGOS[algo][0]
    return hashlib.shake_256(b"BTCX/pqc/keygen/v1" + bytes([algo_id]) + seed).digest(48 if algo == "slhdsa128s" else 32)


def _mldsa_class(algo: str):
    from cryptography.hazmat.primitives.asymmetric import mldsa
    return {"mldsa44": mldsa.MLDSA44PrivateKey, "mldsa87": mldsa.MLDSA87PrivateKey}[algo]


@dataclass
class PQKey:
    algo: str
    seed: bytes
    pubkey: bytes
    _priv: object = None

    def sign(self, msg32: bytes) -> bytes:
        """Pure-mode signature with an empty context over the 32-byte signature hash.

        `cryptography` signs hedged (random rnd); Bitcoin Core's pqkeygen/signp2mrtransaction
        sign deterministically. Both verify identically; only the signature bytes differ.
        """
        return self._priv.sign(msg32)


class _SLHDSAPrivateKey:
    """SLH-DSA-SHA2-128s secret key, signing deterministically like the node (opt_rand = PK.seed)."""

    def __init__(self, sk: bytes):
        self.sk = sk

    def sign(self, msg: bytes) -> bytes:
        import slhdsa_sha2_128s
        return slhdsa_sha2_128s.sign(msg, self.sk)


def pq_keygen(algo: str, seed: bytes) -> PQKey:
    if algo == "slhdsa128s":
        import slhdsa_sha2_128s
        sk, pk = slhdsa_sha2_128s.keygen_from_expanded(expand_seed(algo, seed))
        return PQKey(algo, seed, pk, _SLHDSAPrivateKey(sk))
    if algo not in ("mldsa44", "mldsa87"):
        raise ValueError(f"unknown post-quantum algorithm {algo}")
    from cryptography.hazmat.primitives import serialization
    priv = _mldsa_class(algo).from_seed_bytes(expand_seed(algo, seed))
    pub = priv.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    return PQKey(algo, seed, pub, priv)


def pq_verify(pubkey: bytes, sig: bytes, msg32: bytes, algo: Optional[str] = None) -> bool:
    algo = algo or algo_from_pubkey(pubkey)
    if algo == "slhdsa128s":
        import slhdsa_sha2_128s
        return slhdsa_sha2_128s.verify(msg32, sig, pubkey)
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric import mldsa
    cls = {"mldsa44": mldsa.MLDSA44PublicKey, "mldsa87": mldsa.MLDSA87PublicKey}.get(algo)
    if cls is None:
        raise NotImplementedError(algo)
    try:
        cls.from_public_bytes(pubkey).verify(sig, msg32)
        return True
    except InvalidSignature:
        return False


def pq_hd_seed(root_seed: bytes, algo: str, account: int, change: int, index: int) -> bytes:
    """BTCX post-quantum HD derivation v1 (draft, SPEC.md).

    Hash-only, so a quantum attacker who breaks every secp256k1 key the wallet
    ever published still learns nothing about its post-quantum keys.
    root_seed is the wallet's BIP 32 root seed (BIP 39 / Electrum seed output, 16-64 bytes).
    """
    if not 16 <= len(root_seed) <= 64:
        raise ValueError("root seed must be 16 to 64 bytes")
    msg = compact_size(len(root_seed)) + root_seed + bytes([ALGOS[algo][0]]) + struct.pack("<III", account, change, index)
    return tagged_hash("BTCX/PQHD/v1", msg)


# --------------------------------------------------------------------------
# The BTCX single-key P2MR template (SPEC.md)
# --------------------------------------------------------------------------


def pq_leaf_script(pubkey: bytes, algo: Optional[str] = None) -> bytes:
    """<algo_id || pubkey> OP_CHECKSIGPQ. algo defaults to the one the key size implies."""
    return push_data(pq_key_element(algo or algo_from_pubkey(pubkey), pubkey)) + bytes([OP_CHECKSIGPQ])


def padding_leaf_script(pq_leaf_hash: bytes) -> bytes:
    """OP_RETURN <TaggedHash("BTCX/P2MRPad", pq leaf hash)>: unspendable, and recomputable from the key."""
    return bytes([OP_RETURN]) + push_data(tagged_hash("BTCX/P2MRPad", pq_leaf_hash))


@dataclass
class SingleKeyP2MR:
    algo: str
    pubkey: bytes
    leaf_script: bytes
    leaf_hash: bytes
    padding_script: bytes
    merkle_root: bytes
    script_pubkey: bytes
    control_block: bytes

    def address(self, net: Network = BTCXTEST) -> str:
        return p2mr_address(self.merkle_root, net)


def single_key_p2mr(pubkey: bytes, algo: Optional[str] = None) -> SingleKeyP2MR:
    algo = algo or algo_from_pubkey(pubkey)
    script = pq_leaf_script(pubkey, algo)
    lh = tapleaf_hash(script, LEAF_PQ_TAPSCRIPT)
    pad = padding_leaf_script(lh)
    ph = tapleaf_hash(pad, LEAF_TAPSCRIPT)
    root = tapbranch_hash(lh, ph)
    return SingleKeyP2MR(algo, pubkey, script, lh, pad, root, p2mr_script_pubkey(root),
                         control_block(LEAF_PQ_TAPSCRIPT, [ph]))


# --------------------------------------------------------------------------
# The hybrid template (SPEC.md, draft v3): Schnorr AND post-quantum signatures
# --------------------------------------------------------------------------

OP_CHECKSIGVERIFY = 0xAD


def hybrid_leaf_script(xonly: bytes, pq_pubkey: bytes, algo: str) -> bytes:
    """<xonly_pubkey> OP_CHECKSIGVERIFY <algo_id || pq_pubkey> OP_CHECKSIGPQ, in a 0xc2 leaf.

    The output stays safe if either secp256k1 or the post-quantum scheme is broken.
    """
    if len(xonly) != 32:
        raise ValueError("x-only public key must be 32 bytes")
    return push_data(xonly) + bytes([OP_CHECKSIGVERIFY]) + push_data(pq_key_element(algo, pq_pubkey)) + bytes([OP_CHECKSIGPQ])


@dataclass
class HybridP2MR:
    algo: str
    xonly: bytes
    pq_pubkey: bytes
    leaf_script: bytes
    leaf_hash: bytes
    padding_script: bytes
    merkle_root: bytes
    script_pubkey: bytes
    control_block: bytes

    def address(self, net: Network = BTCXTEST) -> str:
        return p2mr_address(self.merkle_root, net)


def hybrid_p2mr(xonly: bytes, pq_pubkey: bytes, algo: str) -> HybridP2MR:
    """The hybrid leaf plus the same deterministic padding leaf as the single-key template."""
    script = hybrid_leaf_script(xonly, pq_pubkey, algo)
    lh = tapleaf_hash(script, LEAF_PQ_TAPSCRIPT)
    pad = padding_leaf_script(lh)
    ph = tapleaf_hash(pad, LEAF_TAPSCRIPT)
    root = tapbranch_hash(lh, ph)
    return HybridP2MR(algo, xonly, pq_pubkey, script, lh, pad, root, p2mr_script_pubkey(root),
                      control_block(LEAF_PQ_TAPSCRIPT, [ph]))


# Minimal secp256k1, BIP 32 and BIP 340, only for the hybrid template's Schnorr key.
# Not constant time: fine for test vectors, wallets use their own secp256k1 library.
_P = 2 ** 256 - 2 ** 32 - 977
_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
_G = (0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798,
      0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8)


def _point_add(p1, p2):
    if p1 is None:
        return p2
    if p2 is None:
        return p1
    if p1[0] == p2[0] and (p1[1] + p2[1]) % _P == 0:
        return None
    if p1 == p2:
        lam = 3 * p1[0] * p1[0] * pow(2 * p1[1], _P - 2, _P) % _P
    else:
        lam = (p2[1] - p1[1]) * pow(p2[0] - p1[0], _P - 2, _P) % _P
    x = (lam * lam - p1[0] - p2[0]) % _P
    return x, (lam * (p1[0] - x) - p1[1]) % _P


def _point_mul(k: int, p=_G):
    r = None
    while k:
        if k & 1:
            r = _point_add(r, p)
        p = _point_add(p, p)
        k >>= 1
    return r


def _ser_point(p) -> bytes:
    return bytes([2 + (p[1] & 1)]) + p[0].to_bytes(32, "big")


HARDENED = 0x80000000


def bip32_derive_privkey(root_seed: bytes, path: Sequence[int]) -> int:
    """BIP 32 private key at path (indices >= HARDENED are hardened) from the root seed."""
    import hmac
    i = hmac.new(b"Bitcoin seed", root_seed, hashlib.sha512).digest()
    k, c = int.from_bytes(i[:32], "big"), i[32:]
    for index in path:
        if index >= HARDENED:
            data = b"\x00" + k.to_bytes(32, "big") + struct.pack(">I", index)
        else:
            data = _ser_point(_point_mul(k)) + struct.pack(">I", index)
        i = hmac.new(c, data, hashlib.sha512).digest()
        k, c = (int.from_bytes(i[:32], "big") + k) % _N, i[32:]
    return k


def hybrid_schnorr_path(account: int, change: int, index: int, coin_type: int = 1) -> List[int]:
    """m/360'/coin'/account'/change/index: the hybrid template's Schnorr key (SPEC.md)."""
    return [360 | HARDENED, coin_type | HARDENED, account | HARDENED, change, index]


def xonly_pubkey(privkey: int) -> bytes:
    return _point_mul(privkey)[0].to_bytes(32, "big")


def schnorr_sign(msg32: bytes, privkey: int, aux32: bytes = bytes(32)) -> bytes:
    """BIP 340 signature."""
    p = _point_mul(privkey)
    d = privkey if p[1] % 2 == 0 else _N - privkey
    t = (d ^ int.from_bytes(tagged_hash("BIP0340/aux", aux32), "big")).to_bytes(32, "big")
    k0 = int.from_bytes(tagged_hash("BIP0340/nonce", t + p[0].to_bytes(32, "big") + msg32), "big") % _N
    r = _point_mul(k0)
    k = k0 if r[1] % 2 == 0 else _N - k0
    e = int.from_bytes(tagged_hash("BIP0340/challenge", r[0].to_bytes(32, "big") + p[0].to_bytes(32, "big") + msg32), "big") % _N
    return r[0].to_bytes(32, "big") + ((k + e * d) % _N).to_bytes(32, "big")


def schnorr_verify(msg32: bytes, xonly: bytes, sig: bytes) -> bool:
    x = int.from_bytes(xonly, "big")
    y_sq = (pow(x, 3, _P) + 7) % _P
    y = pow(y_sq, (_P + 1) // 4, _P)
    if pow(y, 2, _P) != y_sq:
        return False
    p = (x, y if y % 2 == 0 else _P - y)
    r, s = int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big")
    if r >= _P or s >= _N:
        return False
    e = int.from_bytes(tagged_hash("BIP0340/challenge", sig[:32] + xonly + msg32), "big") % _N
    big_r = _point_add(_point_mul(s), _point_mul(_N - e, p))
    return big_r is not None and big_r[1] % 2 == 0 and big_r[0] == r


# --------------------------------------------------------------------------
# Wallet schemes: what a wallet offers when creating a P2MR wallet
# --------------------------------------------------------------------------

SCHEMES = ("mldsa87", "mldsa44", "slhdsa128s", "hybrid-mldsa87", "hybrid-mldsa44", "hybrid-slhdsa128s")


def scheme_algo(scheme: str) -> str:
    return scheme[len("hybrid-"):] if scheme.startswith("hybrid-") else scheme


def scheme_is_hybrid(scheme: str) -> bool:
    return scheme.startswith("hybrid-")


def estimate_witness_size(scheme: str = DEFAULT_ALGO, hash_type: int = 0) -> int:
    """Serialized witness of one spend of the scheme's leaf (stack count included)."""
    algo = scheme_algo(scheme)
    _, pk, sig = ALGOS[algo]
    sig += 1 if hash_type else 0
    if scheme_is_hybrid(scheme):
        script = len(hybrid_leaf_script(b"\x01" * 32, b"\x00" * pk, algo))
        items = [sig, 64 + (1 if hash_type else 0), script, 33]
    else:
        script = len(pq_leaf_script(b"\x00" * pk, algo))
        items = [sig, script, 33]
    return len(compact_size(len(items))) + sum(len(compact_size(n)) + n for n in items)


def estimate_input_vsize(scheme: str = DEFAULT_ALGO) -> int:
    """Virtual size of one P2MR input of this scheme, for fee estimation (rounded up)."""
    non_witness = 32 + 4 + 1 + 4
    return (non_witness * 4 + estimate_witness_size(scheme) + 3) // 4


# --------------------------------------------------------------------------
# PSBT: BTCX proprietary input records (docs/btcx-pq-leaf.md#psbt)
# --------------------------------------------------------------------------

PSBT_IN_PROPRIETARY = 0xFC
BTCX_PSBT_ID = b"btcx"
BTCX_PSBT_IN_LEAF = 0x00   # key data: control block; value: leaf script || leaf version
BTCX_PSBT_IN_SIG = 0x01    # key data: leaf hash || SHA256(key element); value: signature (+ hash type byte)


def btcx_psbt_key(subtype: int, keydata: bytes) -> bytes:
    """The full PSBT key (without its length prefix) of a BTCX proprietary input record."""
    return (bytes([PSBT_IN_PROPRIETARY]) + compact_size(len(BTCX_PSBT_ID)) + BTCX_PSBT_ID
            + compact_size(subtype) + keydata)


def btcx_leaf_record(leaf_script: bytes, control: bytes, leaf_version: int = LEAF_PQ_TAPSCRIPT) -> Tuple[bytes, bytes]:
    return btcx_psbt_key(BTCX_PSBT_IN_LEAF, control), leaf_script + bytes([leaf_version])


def btcx_sig_record(leaf_hash: bytes, key_element: bytes, signature: bytes) -> Tuple[bytes, bytes]:
    return btcx_psbt_key(BTCX_PSBT_IN_SIG, leaf_hash + sha256(key_element)), signature


def parse_btcx_psbt_key(key: bytes) -> Optional[Tuple[int, bytes]]:
    """(subtype, key data) of a BTCX proprietary input record key, or None for any other key."""
    prefix = bytes([PSBT_IN_PROPRIETARY]) + compact_size(len(BTCX_PSBT_ID)) + BTCX_PSBT_ID
    if not key.startswith(prefix) or len(key) <= len(prefix):
        return None
    subtype = key[len(prefix)]
    if subtype >= 0xFD:
        return None
    return subtype, key[len(prefix) + 1:]


# --------------------------------------------------------------------------
# Transactions and the BIP 341/342 script-path signature message
# --------------------------------------------------------------------------


@dataclass
class TxIn:
    txid: bytes          # RPC (display) byte order
    vout: int
    sequence: int = 0xFFFFFFFD
    script_sig: bytes = b""
    witness: List[bytes] = None


@dataclass
class TxOut:
    value: int
    script_pubkey: bytes


@dataclass
class Tx:
    version: int
    vin: List[TxIn]
    vout: List[TxOut]
    locktime: int = 0

    def _ser_outpoint(self, i: TxIn) -> bytes:
        return i.txid[::-1] + struct.pack("<I", i.vout)

    def serialize(self, with_witness: bool = True) -> bytes:
        has_wit = with_witness and any(i.witness for i in self.vin)
        out = struct.pack("<i", self.version)
        if has_wit:
            out += b"\x00\x01"
        out += compact_size(len(self.vin))
        for i in self.vin:
            out += self._ser_outpoint(i) + compact_size(len(i.script_sig)) + i.script_sig + struct.pack("<I", i.sequence)
        out += compact_size(len(self.vout))
        for o in self.vout:
            out += struct.pack("<q", o.value) + compact_size(len(o.script_pubkey)) + o.script_pubkey
        if has_wit:
            for i in self.vin:
                w = i.witness or []
                out += compact_size(len(w)) + b"".join(compact_size(len(x)) + x for x in w)
        return out + struct.pack("<I", self.locktime)

    def txid(self) -> str:
        return hashlib.sha256(hashlib.sha256(self.serialize(False)).digest()).digest()[::-1].hex()


SIGHASH_DEFAULT, SIGHASH_ALL, SIGHASH_NONE, SIGHASH_SINGLE, SIGHASH_ANYONECANPAY = 0, 1, 2, 3, 0x80


def tapscript_sighash(tx: Tx, index: int, spent: Sequence[TxOut], leaf_hash: bytes,
                      hash_type: int = SIGHASH_DEFAULT, codesep_pos: int = 0xFFFFFFFF) -> bytes:
    """BIP 341 SigMsg with the BIP 342 extension (ext_flag = 1, key_version = 0).

    BIP 360 P2MR leaves (0xc0 and BTCX 0xc2) use exactly this message.
    """
    if hash_type not in (0, 1, 2, 3, 0x81, 0x82, 0x83):
        raise ValueError("invalid hash type")
    out_type = SIGHASH_ALL if hash_type == SIGHASH_DEFAULT else hash_type & 3
    anyone = hash_type & SIGHASH_ANYONECANPAY
    m = bytes([0x00, hash_type]) + struct.pack("<iI", tx.version, tx.locktime)
    if not anyone:
        m += sha256(b"".join(tx._ser_outpoint(i) for i in tx.vin))
        m += sha256(b"".join(struct.pack("<q", o.value) for o in spent))
        m += sha256(b"".join(compact_size(len(o.script_pubkey)) + o.script_pubkey for o in spent))
        m += sha256(b"".join(struct.pack("<I", i.sequence) for i in tx.vin))
    if out_type not in (SIGHASH_NONE, SIGHASH_SINGLE):
        m += sha256(b"".join(struct.pack("<q", o.value) + compact_size(len(o.script_pubkey)) + o.script_pubkey for o in tx.vout))
    spend_type = 2  # ext_flag 1, no annex
    m += bytes([spend_type])
    if anyone:
        i, o = tx.vin[index], spent[index]
        m += tx._ser_outpoint(i) + struct.pack("<q", o.value) + compact_size(len(o.script_pubkey)) + o.script_pubkey + struct.pack("<I", i.sequence)
    else:
        m += struct.pack("<I", index)
    if out_type == SIGHASH_SINGLE:
        if index >= len(tx.vout):
            raise ValueError("SIGHASH_SINGLE without a matching output")
        o = tx.vout[index]
        m += sha256(struct.pack("<q", o.value) + compact_size(len(o.script_pubkey)) + o.script_pubkey)
    m += leaf_hash + b"\x00" + struct.pack("<I", codesep_pos)
    return tagged_hash("TapSighash", m)


def sign_single_key_input(tx: Tx, index: int, spent: Sequence[TxOut], key: PQKey,
                          hash_type: int = SIGHASH_DEFAULT) -> List[bytes]:
    """Sign input `index` (a single-key BTCX P2MR output) and set its witness."""
    t = single_key_p2mr(key.pubkey, key.algo)
    if spent[index].script_pubkey != t.script_pubkey:
        raise ValueError("input does not pay to this key's P2MR output")
    msg = tapscript_sighash(tx, index, spent, t.leaf_hash, hash_type)
    sig = key.sign(msg) + (bytes([hash_type]) if hash_type != SIGHASH_DEFAULT else b"")
    tx.vin[index].witness = [sig, t.leaf_script, t.control_block]
    return tx.vin[index].witness


def sign_hybrid_input(tx: Tx, index: int, spent: Sequence[TxOut], schnorr_privkey: int, key: PQKey,
                      hash_type: int = SIGHASH_DEFAULT, aux32: bytes = bytes(32)) -> List[bytes]:
    """Sign input `index` (a hybrid BTCX P2MR output): both keys sign the same leaf sighash.

    Witness [pq_sig, schnorr_sig, leaf, control block]: OP_CHECKSIGVERIFY pops the Schnorr
    signature first, so it sits above the post-quantum one (the node's p2mrfinalizepsbt order).
    """
    t = hybrid_p2mr(xonly_pubkey(schnorr_privkey), key.pubkey, key.algo)
    if spent[index].script_pubkey != t.script_pubkey:
        raise ValueError("input does not pay to this hybrid P2MR output")
    msg = tapscript_sighash(tx, index, spent, t.leaf_hash, hash_type)
    suffix = bytes([hash_type]) if hash_type != SIGHASH_DEFAULT else b""
    tx.vin[index].witness = [key.sign(msg) + suffix, schnorr_sign(msg, schnorr_privkey, aux32) + suffix,
                             t.leaf_script, t.control_block]
    return tx.vin[index].witness
