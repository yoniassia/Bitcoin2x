#!/usr/bin/env python3
# Create this server's btcxtest block-signing key once and print its public key.
#
# The btcxtest network is a signet: every block must be signed by one of the keys in the network's
# signet challenge (a 1-of-2 multisig over the two seed servers' keys, compiled into the node). This
# script creates the key in /etc/btcx/signet-key.wif (root only, never printed) if it does not exist
# yet, and prints the compressed public key that goes into the challenge.
import hashlib
import os
import sys

KEY_FILE = "/etc/btcx/signet-key.wif"

P = 2**256 - 2**32 - 977
N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
G = (0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798,
     0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8)


def point_add(a, b):
    if a is None:
        return b
    if b is None:
        return a
    if a[0] == b[0] and (a[1] + b[1]) % P == 0:
        return None
    if a == b:
        lam = 3 * a[0] * a[0] * pow(2 * a[1], P - 2, P) % P
    else:
        lam = (b[1] - a[1]) * pow(b[0] - a[0], P - 2, P) % P
    x = (lam * lam - a[0] - b[0]) % P
    return (x, (lam * (a[0] - x) - a[1]) % P)


def point_mul(k, pt=G):
    result = None
    while k:
        if k & 1:
            result = point_add(result, pt)
        pt = point_add(pt, pt)
        k >>= 1
    return result


B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def b58check(payload):
    data = payload + hashlib.sha256(hashlib.sha256(payload).digest()).digest()[:4]
    n = int.from_bytes(data, "big")
    out = ""
    while n:
        n, r = divmod(n, 58)
        out = B58[r] + out
    return "1" * (len(data) - len(data.lstrip(b"\0"))) + out


def b58decode_check(s):
    n = 0
    for c in s:
        n = n * 58 + B58.index(c)
    data = n.to_bytes((n.bit_length() + 7) // 8, "big")
    data = b"\0" * (len(s) - len(s.lstrip("1"))) + data
    payload, check = data[:-4], data[-4:]
    if hashlib.sha256(hashlib.sha256(payload).digest()).digest()[:4] != check:
        raise ValueError("bad checksum in " + KEY_FILE)
    return payload


def main():
    if not os.path.exists(KEY_FILE):
        while True:
            k = int.from_bytes(os.urandom(32), "big")
            if 0 < k < N:
                break
        # Testnet WIF (0xef prefix), compressed public key.
        wif = b58check(b"\xef" + k.to_bytes(32, "big") + b"\x01")
        fd = os.open(KEY_FILE, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(wif + "\n")
        print("created " + KEY_FILE, file=sys.stderr)
    with open(KEY_FILE) as f:
        payload = b58decode_check(f.read().strip())
    k = int.from_bytes(payload[1:33], "big")
    x, y = point_mul(k)
    print(("03" if y & 1 else "02") + x.to_bytes(32, "big").hex())


if __name__ == "__main__":
    main()
