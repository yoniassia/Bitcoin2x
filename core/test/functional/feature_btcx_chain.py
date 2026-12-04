#!/usr/bin/env python3
# Copyright (c) 2026 The Bitcoin2x developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""BTCX: the btcxtest chain parameters (a signet with its own genesis block).

- the genesis block, the 1-of-2 block-signing challenge and P2MR from height 1
- blocks without a signet solution are not accepted (generatetoaddress adds nothing)
- getblocktemplate needs the signet rule and returns the challenge
"""

from test_framework.authproxy import JSONRPCException
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, assert_raises_rpc_error

GENESIS = "000003238ff124028657e0fe29fb5b1d5bcc151601b50b54ece72b8b774cade5"


class BTCXChainTest(BitcoinTestFramework):
    def set_test_params(self):
        self.chain = "btcxtest"
        self.num_nodes = 1
        self.setup_clean_chain = True

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def run_test(self):
        node = self.nodes[0]
        info = node.getblockchaininfo()
        assert_equal(info["chain"], "btcxtest")
        assert_equal(info["blocks"], 0)
        assert_equal(info["bestblockhash"], GENESIS)
        challenge = info["signet_challenge"]
        # OP_1 <33-byte key> <33-byte key> OP_2 OP_CHECKMULTISIG
        assert_equal(len(challenge), 2 * (1 + 2 * 34 + 2))
        # The keys of btcx-seed1 and btcx-seed2, as printed by the testnet workflow task signet-keys.
        assert_equal(challenge[4:70], "02acef62092c53321461f6dc4a4153901446d2cfa25d9271131f10f4843740a284")
        assert_equal(challenge[72:138], "0375652f3213e537faf30f61c6b3b2026f6cafb9b5267f1e881b3c425078e71431")
        assert challenge.startswith("5121") and challenge[70:72] == "21" and challenge.endswith("52ae")
        p2mr = node.getdeploymentinfo()["deployments"]["p2mr"]
        assert_equal(p2mr["type"], "buried")
        assert_equal(p2mr["height"], 1)

        self.log.info("Blocks need a signature from the challenge keys")
        address = node.getnewaddress()
        assert address.startswith("tbtcx1")
        # An unsigned block is refused whether or not the miner finds a nonce that meets
        # the signet target (about one in five million hashes), so allow both outcomes.
        try:
            assert_equal(node.generatetoaddress(1, address, 1_000_000, called_by_framework=True), [])
        except JSONRPCException as e:
            assert "block not accepted" in e.error["message"], e.error
        assert_equal(node.getblockcount(), 0)

        self.log.info("getblocktemplate needs the signet rule")
        assert_raises_rpc_error(-8, "signet rule set", node.getblocktemplate, {"rules": ["segwit"]})
        tmpl = node.getblocktemplate({"rules": ["segwit", "signet"]})
        assert_equal(tmpl["signet_challenge"], challenge)
        assert_equal(tmpl["height"], 1)


if __name__ == "__main__":
    BTCXChainTest(__file__).main()
