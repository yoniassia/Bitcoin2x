#!/usr/bin/env python3
"""Derive the deploy SSH key for the BTCX testnet servers from the Hetzner API token.

The key is an Ed25519 key whose seed is HMAC-SHA256(token, "btcx-testnet-ssh-v1"). Anyone who
holds the token can already rebuild or rescue the servers, so deriving the key from it adds no
access, and it means the deploy workflow needs only one secret (HCLOUD_TOKEN).
After the token is rotated, run the workflow with task "rekey" to install the new key.

Usage: HCLOUD_TOKEN=... derive-ssh-key.py <private key path>
Writes the OpenSSH private key (mode 600) and <path>.pub. Needs the `cryptography` package.
"""

import hashlib
import hmac
import os
import sys

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    token = os.environ.get("HCLOUD_TOKEN", "")
    if not token:
        sys.exit("HCLOUD_TOKEN is not set")
    seed = hmac.new(token.encode(), b"btcx-testnet-ssh-v1", hashlib.sha256).digest()
    key = Ed25519PrivateKey.from_private_bytes(seed)

    private = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.OpenSSH,
                                serialization.NoEncryption())
    public = key.public_key().public_bytes(serialization.Encoding.OpenSSH, serialization.PublicFormat.OpenSSH)

    path = sys.argv[1]
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(private)
    with open(path + ".pub", "wb") as f:
        f.write(public + b" btcx-testnet-deploy\n")


if __name__ == "__main__":
    main()
