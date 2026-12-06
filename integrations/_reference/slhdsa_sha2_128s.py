# SPDX-License-Identifier: MIT
"""SLH-DSA-SHA2-128s (FIPS 205) in pure Python, for BTCX post-quantum P2MR leaves.

Only the parameter set BTCX uses (algorithm ID 0x03), only what a wallet needs:
key generation from the 48-byte seed (slh_keygen_internal), pure-mode signing
with an empty context, deterministic (opt_rand = PK.seed) like the BTCX node,
and verification. Standard library only (hashlib, hmac).

It is slow: key generation takes about a second and signing several seconds.
That is the price of SLH-DSA-128s ("s" = small signatures, slow signing) in
Python; the wallets that use this file say so in their UI.
"""

from __future__ import annotations

import hashlib
import hmac
from typing import List, Optional, Tuple

N = 16          # security parameter (bytes)
H = 63          # total tree height
D = 7           # hypertree layers
HP = 9          # height of one XMSS tree
A = 12          # FORS tree height
K = 14          # FORS trees
LG_W = 4
W = 16
M = 30          # message digest bytes
LEN1 = 32
LEN2 = 3
LEN = LEN1 + LEN2

PUBKEY_SIZE = 2 * N
SECKEY_SIZE = 4 * N
SIG_SIZE = N + K * (A + 1) * N + (H + D * LEN) * N   # 7856

WOTS_HASH, WOTS_PK, TREE, FORS_TREE, FORS_ROOTS, WOTS_PRF, FORS_PRF = range(7)


class _Adrs:
    """A FIPS 205 address; only the compressed 22-byte form (ADRSc) is ever hashed."""
    __slots__ = ("layer", "tree", "type", "w1", "w2", "w3")

    def __init__(self):
        self.layer = 0
        self.tree = 0
        self.type = 0
        self.w1 = self.w2 = self.w3 = 0

    def copy(self) -> "_Adrs":
        a = _Adrs()
        a.layer, a.tree, a.type, a.w1, a.w2, a.w3 = self.layer, self.tree, self.type, self.w1, self.w2, self.w3
        return a

    def set_type_and_clear(self, t: int) -> None:
        self.type = t
        self.w1 = self.w2 = self.w3 = 0

    def compressed(self) -> bytes:
        return (bytes([self.layer & 0xFF]) + (self.tree & 0xFFFFFFFFFFFFFFFF).to_bytes(8, "big") + bytes([self.type])
                + self.w1.to_bytes(4, "big") + self.w2.to_bytes(4, "big") + self.w3.to_bytes(4, "big"))


class _Ctx:
    """Hash functions keyed by PK.seed (FIPS 205 section 11.2.1, SHA2 for category 1)."""

    def __init__(self, pk_seed: bytes):
        self.pk_seed = pk_seed
        self._base = hashlib.sha256(pk_seed + bytes(64 - N))

    def _h(self, adrs: _Adrs, data: bytes) -> bytes:
        h = self._base.copy()
        h.update(adrs.compressed() + data)
        return h.digest()[:N]

    F = _h
    Hf = _h
    T = _h

    def prf(self, sk_seed: bytes, adrs: _Adrs) -> bytes:
        return self._h(adrs, sk_seed)


def _base_2b(x: bytes, b: int, out_len: int) -> List[int]:
    out, i, bits, total = [], 0, 0, 0
    for _ in range(out_len):
        while bits < b:
            total = (total << 8) | x[i]
            i += 1
            bits += 8
        bits -= b
        out.append((total >> bits) & ((1 << b) - 1))
    return out


def _mgf1_sha256(seed: bytes, length: int) -> bytes:
    out, c = b"", 0
    while len(out) < length:
        out += hashlib.sha256(seed + c.to_bytes(4, "big")).digest()
        c += 1
    return out[:length]


def _chain(ctx: _Ctx, x: bytes, i: int, s: int, adrs: _Adrs) -> bytes:
    for j in range(i, i + s):
        adrs.w3 = j
        x = ctx.F(adrs, x)
    return x


def _wots_msg(m: bytes) -> List[int]:
    msg = _base_2b(m, LG_W, LEN1)
    csum = sum(W - 1 - v for v in msg)
    csum <<= (8 - ((LEN2 * LG_W) % 8)) % 8
    return msg + _base_2b(csum.to_bytes((LEN2 * LG_W + 7) // 8, "big"), LG_W, LEN2)


def _wots_sk_adrs(adrs: _Adrs) -> _Adrs:
    sk = adrs.copy()
    sk.set_type_and_clear(WOTS_PRF)
    sk.w1 = adrs.w1
    return sk


def _wots_pk_from_chains(ctx: _Ctx, adrs: _Adrs, tops: List[bytes]) -> bytes:
    pk_adrs = adrs.copy()
    pk_adrs.set_type_and_clear(WOTS_PK)
    pk_adrs.w1 = adrs.w1
    return ctx.T(pk_adrs, b"".join(tops))


def _wots_pkgen(ctx: _Ctx, sk_seed: bytes, adrs: _Adrs) -> bytes:
    sk_adrs = _wots_sk_adrs(adrs)
    tops = []
    for i in range(LEN):
        sk_adrs.w2 = i
        sk = ctx.prf(sk_seed, sk_adrs)
        adrs.w2 = i
        tops.append(_chain(ctx, sk, 0, W - 1, adrs))
    return _wots_pk_from_chains(ctx, adrs, tops)


def _wots_sign(ctx: _Ctx, m: bytes, sk_seed: bytes, adrs: _Adrs) -> bytes:
    msg = _wots_msg(m)
    sk_adrs = _wots_sk_adrs(adrs)
    sig = []
    for i in range(LEN):
        sk_adrs.w2 = i
        sk = ctx.prf(sk_seed, sk_adrs)
        adrs.w2 = i
        sig.append(_chain(ctx, sk, 0, msg[i], adrs))
    return b"".join(sig)


def _wots_pk_from_sig(ctx: _Ctx, sig: bytes, m: bytes, adrs: _Adrs) -> bytes:
    msg = _wots_msg(m)
    tops = []
    for i in range(LEN):
        adrs.w2 = i
        tops.append(_chain(ctx, sig[i * N:(i + 1) * N], msg[i], W - 1 - msg[i], adrs))
    return _wots_pk_from_chains(ctx, adrs, tops)


def _xmss_node(ctx: _Ctx, sk_seed: bytes, i: int, z: int, adrs: _Adrs) -> bytes:
    if z == 0:
        adrs.set_type_and_clear(WOTS_HASH)
        adrs.w1 = i
        return _wots_pkgen(ctx, sk_seed, adrs)
    left = _xmss_node(ctx, sk_seed, 2 * i, z - 1, adrs)
    right = _xmss_node(ctx, sk_seed, 2 * i + 1, z - 1, adrs)
    adrs.set_type_and_clear(TREE)
    adrs.w2 = z
    adrs.w3 = i
    return ctx.Hf(adrs, left + right)


def _xmss_sign(ctx: _Ctx, m: bytes, sk_seed: bytes, idx: int, adrs: _Adrs) -> bytes:
    auth = [_xmss_node(ctx, sk_seed, (idx >> j) ^ 1, j, adrs) for j in range(HP)]
    adrs.set_type_and_clear(WOTS_HASH)
    adrs.w1 = idx
    return _wots_sign(ctx, m, sk_seed, adrs) + b"".join(auth)


def _xmss_pk_from_sig(ctx: _Ctx, idx: int, sig: bytes, m: bytes, adrs: _Adrs) -> bytes:
    adrs.set_type_and_clear(WOTS_HASH)
    adrs.w1 = idx
    node = _wots_pk_from_sig(ctx, sig[:LEN * N], m, adrs)
    auth = sig[LEN * N:]
    adrs.set_type_and_clear(TREE)
    adrs.w3 = idx
    for k in range(HP):
        adrs.w2 = k + 1
        a = auth[k * N:(k + 1) * N]
        if (idx >> k) & 1 == 0:
            adrs.w3 = adrs.w3 // 2
            node = ctx.Hf(adrs, node + a)
        else:
            adrs.w3 = (adrs.w3 - 1) // 2
            node = ctx.Hf(adrs, a + node)
    return node


def _ht_sign(ctx: _Ctx, m: bytes, sk_seed: bytes, idx_tree: int, idx_leaf: int) -> bytes:
    adrs = _Adrs()
    adrs.tree = idx_tree
    sig = _xmss_sign(ctx, m, sk_seed, idx_leaf, adrs)
    out = sig
    root = _xmss_pk_from_sig(ctx, idx_leaf, sig, m, adrs)
    for j in range(1, D):
        idx_leaf = idx_tree & ((1 << HP) - 1)
        idx_tree >>= HP
        adrs.layer = j
        adrs.tree = idx_tree
        sig = _xmss_sign(ctx, root, sk_seed, idx_leaf, adrs)
        out += sig
        if j < D - 1:
            root = _xmss_pk_from_sig(ctx, idx_leaf, sig, root, adrs)
    return out


def _ht_verify(ctx: _Ctx, m: bytes, sig: bytes, idx_tree: int, idx_leaf: int, pk_root: bytes) -> bool:
    adrs = _Adrs()
    adrs.tree = idx_tree
    step = (HP + LEN) * N
    node = _xmss_pk_from_sig(ctx, idx_leaf, sig[:step], m, adrs)
    for j in range(1, D):
        idx_leaf = idx_tree & ((1 << HP) - 1)
        idx_tree >>= HP
        adrs.layer = j
        adrs.tree = idx_tree
        node = _xmss_pk_from_sig(ctx, idx_leaf, sig[j * step:(j + 1) * step], node, adrs)
    return node == pk_root


def _fors_sk(ctx: _Ctx, sk_seed: bytes, adrs: _Adrs, idx: int) -> bytes:
    sk_adrs = adrs.copy()
    sk_adrs.set_type_and_clear(FORS_PRF)
    sk_adrs.w1 = adrs.w1
    sk_adrs.w3 = idx
    return ctx.prf(sk_seed, sk_adrs)


def _fors_node(ctx: _Ctx, sk_seed: bytes, i: int, z: int, adrs: _Adrs) -> bytes:
    if z == 0:
        sk = _fors_sk(ctx, sk_seed, adrs, i)
        adrs.w2 = 0
        adrs.w3 = i
        return ctx.F(adrs, sk)
    left = _fors_node(ctx, sk_seed, 2 * i, z - 1, adrs)
    right = _fors_node(ctx, sk_seed, 2 * i + 1, z - 1, adrs)
    adrs.w2 = z
    adrs.w3 = i
    return ctx.Hf(adrs, left + right)


def _fors_sign(ctx: _Ctx, md: bytes, sk_seed: bytes, adrs: _Adrs) -> bytes:
    out = b""
    for i, idx in enumerate(_base_2b(md, A, K)):
        out += _fors_sk(ctx, sk_seed, adrs, (i << A) + idx)
        for j in range(A):
            out += _fors_node(ctx, sk_seed, (i << (A - j)) + ((idx >> j) ^ 1), j, adrs)
    return out


def _fors_pk_from_sig(ctx: _Ctx, sig: bytes, md: bytes, adrs: _Adrs) -> bytes:
    roots = []
    for i, idx in enumerate(_base_2b(md, A, K)):
        part = sig[i * (A + 1) * N:(i + 1) * (A + 1) * N]
        adrs.w2 = 0
        adrs.w3 = (i << A) + idx
        node = ctx.F(adrs, part[:N])
        for j in range(A):
            a = part[(j + 1) * N:(j + 2) * N]
            adrs.w2 = j + 1
            if (idx >> j) & 1 == 0:
                adrs.w3 = adrs.w3 // 2
                node = ctx.Hf(adrs, node + a)
            else:
                adrs.w3 = (adrs.w3 - 1) // 2
                node = ctx.Hf(adrs, a + node)
        roots.append(node)
    pk_adrs = adrs.copy()
    pk_adrs.set_type_and_clear(FORS_ROOTS)
    pk_adrs.w1 = adrs.w1
    return ctx.T(pk_adrs, b"".join(roots))


def _digest_indices(digest: bytes) -> Tuple[bytes, int, int]:
    ka = (K * A + 7) // 8                    # 21
    tb = (H - H // D + 7) // 8               # 7
    lb = (H // D + 7) // 8                   # 2
    md = digest[:ka]
    idx_tree = int.from_bytes(digest[ka:ka + tb], "big") & ((1 << (H - H // D)) - 1)
    idx_leaf = int.from_bytes(digest[ka + tb:ka + tb + lb], "big") & ((1 << (H // D)) - 1)
    return md, idx_tree, idx_leaf


def _h_msg(r: bytes, pk_seed: bytes, pk_root: bytes, m: bytes) -> bytes:
    return _mgf1_sha256(r + pk_seed + hashlib.sha256(r + pk_seed + pk_root + m).digest(), M)


def keygen_internal(sk_seed: bytes, sk_prf: bytes, pk_seed: bytes) -> Tuple[bytes, bytes]:
    """FIPS 205 slh_keygen_internal. Returns (secret key, public key)."""
    if not len(sk_seed) == len(sk_prf) == len(pk_seed) == N:
        raise ValueError("SLH-DSA-SHA2-128s seeds are 16 bytes each")
    ctx = _Ctx(pk_seed)
    adrs = _Adrs()
    adrs.layer = D - 1
    pk_root = _xmss_node(ctx, sk_seed, 0, HP, adrs)
    return sk_seed + sk_prf + pk_seed + pk_root, pk_seed + pk_root


def keygen_from_expanded(xi: bytes) -> Tuple[bytes, bytes]:
    """Key pair from the 48-byte BTCX seed expansion SK.seed || SK.prf || PK.seed."""
    if len(xi) != 3 * N:
        raise ValueError("expanded seed must be 48 bytes")
    return keygen_internal(xi[:N], xi[N:2 * N], xi[2 * N:])


def sign_internal(m: bytes, sk: bytes, addrnd: Optional[bytes] = None) -> bytes:
    """FIPS 205 slh_sign_internal; addrnd None is the deterministic variant (opt_rand = PK.seed)."""
    if len(sk) != SECKEY_SIZE:
        raise ValueError("bad secret key size")
    sk_seed, sk_prf, pk_seed, pk_root = sk[:N], sk[N:2 * N], sk[2 * N:3 * N], sk[3 * N:]
    ctx = _Ctx(pk_seed)
    opt_rand = pk_seed if addrnd is None else addrnd
    r = hmac.new(sk_prf, opt_rand + m, hashlib.sha256).digest()[:N]
    md, idx_tree, idx_leaf = _digest_indices(_h_msg(r, pk_seed, pk_root, m))
    adrs = _Adrs()
    adrs.tree = idx_tree
    adrs.set_type_and_clear(FORS_TREE)
    adrs.w1 = idx_leaf
    sig_fors = _fors_sign(ctx, md, sk_seed, adrs)
    pk_fors = _fors_pk_from_sig(ctx, sig_fors, md, adrs)
    return r + sig_fors + _ht_sign(ctx, pk_fors, sk_seed, idx_tree, idx_leaf)


def verify_internal(m: bytes, sig: bytes, pk: bytes) -> bool:
    if len(sig) != SIG_SIZE or len(pk) != PUBKEY_SIZE:
        return False
    pk_seed, pk_root = pk[:N], pk[N:]
    ctx = _Ctx(pk_seed)
    r = sig[:N]
    fors_len = K * (A + 1) * N
    sig_fors, sig_ht = sig[N:N + fors_len], sig[N + fors_len:]
    md, idx_tree, idx_leaf = _digest_indices(_h_msg(r, pk_seed, pk_root, m))
    adrs = _Adrs()
    adrs.tree = idx_tree
    adrs.set_type_and_clear(FORS_TREE)
    adrs.w1 = idx_leaf
    pk_fors = _fors_pk_from_sig(ctx, sig_fors, md, adrs)
    return _ht_verify(ctx, pk_fors, sig_ht, idx_tree, idx_leaf, pk_root)


def sign(msg: bytes, sk: bytes, ctx: bytes = b"", addrnd: Optional[bytes] = None) -> bytes:
    """Pure-mode slh_sign. BTCX signs a 32-byte sighash with an empty context."""
    if len(ctx) > 255:
        raise ValueError("context too long")
    return sign_internal(bytes([0, len(ctx)]) + ctx + msg, sk, addrnd)


def verify(msg: bytes, sig: bytes, pk: bytes, ctx: bytes = b"") -> bool:
    if len(ctx) > 255:
        return False
    return verify_internal(bytes([0, len(ctx)]) + ctx + msg, sig, pk)
