#!/usr/bin/env python3
"""Connect to a BTCX node by host name and do the P2P version handshake, as a new node would.

Usage: p2p-handshake.py <host> [port]   Prints the remote node's user agent and best height.
"""
import hashlib, socket, struct, sys, time

MAGIC = bytes.fromhex("f3b758d2")  # btcxtest
AGENT = b"/btcx-check:1/"


def msg(cmd, payload):
    checksum = hashlib.sha256(hashlib.sha256(payload).digest()).digest()[:4]
    return MAGIC + cmd.ljust(12, b"\0") + struct.pack("<I", len(payload)) + checksum + payload


def recv_exact(s, n):
    data = b""
    while len(data) < n:
        chunk = s.recv(n - len(data))
        if not chunk:
            raise ConnectionError("connection closed")
        data += chunk
    return data


def main():
    host, port = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 19777
    s = socket.create_connection((host, port), timeout=15)
    addr = struct.pack("<Q", 0) + b"\0" * 10 + b"\xff\xff" + b"\0" * 4 + struct.pack(">H", 0)
    version = (struct.pack("<iQq", 70016, 0, int(time.time())) + addr + addr
               + struct.pack("<Q", 1) + bytes([len(AGENT)]) + AGENT + struct.pack("<i", 0) + b"\0")
    s.sendall(msg(b"version", version))
    for _ in range(10):
        header = recv_exact(s, 24)
        if header[:4] != MAGIC:
            sys.exit(f"{host}: wrong network magic {header[:4].hex()}")
        cmd = header[4:16].rstrip(b"\0").decode()
        payload = recv_exact(s, struct.unpack("<I", header[16:20])[0])
        if cmd == "version":
            ua_len = payload[80]
            agent = payload[81:81 + ua_len].decode(errors="replace")
            height = struct.unpack("<i", payload[81 + ua_len:85 + ua_len])[0]
            print(f"{host}:{port} handshake ok, BTCX magic, agent {agent}, height {height}")
            return
    sys.exit(f"{host}: no version message")


if __name__ == "__main__":
    main()
