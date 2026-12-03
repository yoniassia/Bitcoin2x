# ckpool: btcxtest and P2MR coinbase payouts

**Status: working patch, tested end to end.**

| | |
|---|---|
| Upstream | [ckolivas/ckpool](https://bitbucket.org/ckolivas/ckpool) on Bitbucket, mirrored to GitHub (GPL-3.0) |
| Base commit | `c6650dd3` (3 Dec 2026) |
| Patch | [`patches/`](patches/) |
| Draft upstream text | [PR.md](PR.md) (ckpool takes patches by email or Bitbucket PR) |

ckpool already builds coinbase outputs for any witness version, but its
`validate_address()` rejected P2MR addresses: bitcoind's `validateaddress`
returns no `isscript` field for witness v2, and ckpool treated that as an
unsupported address. Found by the end-to-end test. The patch:

* accepts addresses bitcoind reports as valid witness programs without
  `isscript` (src/bitcoin.c), so a P2MR `btcaddress` or miner username works;
* adds a btcxtest donation/fallback address (the public BTCX faucet), so solo
  mode (`-B`) without `btcaddress` starts on btcxtest as it does on testnet
  and regtest;
* shows payout scripts as `tbtcx…` addresses in logs;
* extends `test/validate_address.c` with P2MR address to script to address
  round trips on btcxtest and regtest.

## Tested

* `test/validate_address` with the new cases (CI and locally).
* End to end in CI: ckpool runs against a BTCX regtest node with a P2MR
  `btcaddress`; a stratum client takes ckpool's job, the coinbase from
  `coinb1 + extranonce + coinb2` must pay the P2MR script, the block is solved
  and accepted by the node, and after 100 blocks the P2MR coinbase output is
  spent with an ML-DSA-87 signature.

## Apply, build, run

    integrations/tools/apply.sh integrations/ckpool /tmp/work
    cd /tmp/work/ckpool && ./autogen.sh && ./configure && make
    # ckpool.conf: "btcd":[{"url":"127.0.0.1:19776","auth":"...","pass":"..."}],
    #              "btcaddress":"tbtcx1z..."
    src/ckpool -c ckpool.conf
