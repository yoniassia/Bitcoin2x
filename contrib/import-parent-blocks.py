#!/usr/bin/env python3
# Copyright (c) 2026 The BTCX developers
# Distributed under the MIT software license, see the accompanying
# file core/COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Copy Bitcoin testnet4 blocks into a btcxtest node.

btcxtest shares testnet4's history up to the fork height, but it uses its own
network magic and P2P port, so a fresh btcxtest node cannot download those blocks from
testnet4 peers. This script reads each block from a synced testnet4
node over JSON-RPC (getblock <hash> 0) and hands it to the btcxtest node with
submitblock. Blocks are fully validated by the btcxtest node as usual.

Example:
    bitcoind -testnet4 -server -rpcuser=t4 -rpcpassword=...
    bitcoind -btcxtest -server -rpcuser=btcx -rpcpassword=...
    contrib/import-parent-blocks.py \
        --source http://t4:PASS@127.0.0.1:48332 \
        --dest http://btcx:PASS@127.0.0.1:19776

Only the Python standard library is used.
"""

import argparse
import base64
import json
import sys
import time
import urllib.parse
import urllib.request

# Must match consensus.BTCXForkHeight in src/kernel/chainparams.cpp.
DEFAULT_FORK_HEIGHT = 163295


class RPC:
    def __init__(self, url):
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in ("http", "https"):
            raise ValueError(f"unsupported RPC URL scheme: {url}")
        self.endpoint = f"{parsed.scheme}://{parsed.hostname}:{parsed.port or 80}{parsed.path or '/'}"
        self.headers = {"Content-Type": "application/json"}
        if parsed.username is not None:
            token = f"{urllib.parse.unquote(parsed.username)}:{urllib.parse.unquote(parsed.password or '')}"
            self.headers["Authorization"] = "Basic " + base64.b64encode(token.encode()).decode()
        self.next_id = 0

    def call(self, method, *params):
        self.next_id += 1
        body = json.dumps({"jsonrpc": "1.0", "id": self.next_id, "method": method, "params": list(params)}).encode()
        req = urllib.request.Request(self.endpoint, data=body, headers=self.headers)
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                reply = json.load(resp)
        except urllib.error.HTTPError as e:
            reply = json.load(e)
        if reply.get("error"):
            raise RuntimeError(f"{method}: {reply['error']}")
        return reply["result"]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", required=True, help="testnet4 bitcoind RPC URL, http://user:pass@host:port")
    parser.add_argument("--dest", required=True, help="btcxtest node RPC URL, http://user:pass@host:port")
    parser.add_argument("--fork-height", type=int, default=DEFAULT_FORK_HEIGHT,
                        help=f"last shared block height (default {DEFAULT_FORK_HEIGHT})")
    parser.add_argument("--start", type=int, default=None,
                        help="first height to copy (default: the btcxtest node's height + 1)")
    args = parser.parse_args()

    src = RPC(args.source)
    dst = RPC(args.dest)

    src_info = src.call("getblockchaininfo")
    if src_info["chain"] != "testnet4":
        sys.exit(f"source node is on chain '{src_info['chain']}', expected testnet4")
    dst_info = dst.call("getblockchaininfo")
    if dst_info["chain"] != "btcxtest":
        sys.exit(f"destination node is on chain '{dst_info['chain']}', expected btcxtest")
    if src.call("getblockhash", 0) != dst.call("getblockhash", 0):
        sys.exit("genesis blocks differ; refusing to copy")

    end = min(args.fork_height, src_info["blocks"])
    start = args.start if args.start is not None else dst_info["blocks"] + 1
    if start > end:
        print(f"nothing to do: the btcxtest node is at height {dst_info['blocks']}, last shared block is {end}")
        return

    print(f"copying blocks {start}..{end} from testnet4 to btcxtest")
    t0 = time.time()
    for height in range(start, end + 1):
        block_hash = src.call("getblockhash", height)
        raw = src.call("getblock", block_hash, 0)
        result = dst.call("submitblock", raw)
        if result not in (None, "duplicate"):
            sys.exit(f"btcxtest node rejected block {height} ({block_hash}): {result}")
        if height % 1000 == 0 or height == end:
            rate = (height - start + 1) / max(time.time() - t0, 1e-6)
            print(f"  height {height}  ({rate:.0f} blocks/s)")

    tip = dst.call("getbestblockhash")
    expected = src.call("getblockhash", end)
    if end == args.fork_height and tip != expected:
        print(f"warning: btcxtest tip {tip} is not the testnet4 fork block {expected}")
    print("done")


if __name__ == "__main__":
    main()
