# DATUM Gateway (OCEAN): btcxtest and P2MR pool addresses

**Status: tested end to end.** CI builds the gateway, runs it in solo mode
against a regtest BTCX node with a P2MR pool address, mines a block from its
stratum job and spends the matured coinbase
([`../tools/e2e/run_e2e.py`](../tools/e2e/run_e2e.py)), and runs a standalone
test of the changed function.

| | |
|---|---|
| Upstream | [OCEAN-xyz/datum_gateway](https://github.com/OCEAN-xyz/datum_gateway) (MIT, C) |
| Base commit | `64add012` (18 Nov 2026) |
| Patch | [`patches/`](patches/) |
| Test | [`test/run.sh`](test/run.sh) (extracts `addr_2_output_script()` and checks it) |
| Draft upstream PR | [PR.md](PR.md) |

`addr_2_output_script()` picked the `tb` HRP for anything starting with `tb`,
so `tbtcx1…` failed to decode, and it rejected witness v2. The patch selects the
`tbtcx` HRP and accepts witness v2 with a 32-byte program (P2MR). The test
fails on the unpatched code and passes with the patch. A second commit decodes
regtest `bcrt1…` addresses with the `bcrt` HRP (they matched the mainnet `bc`
prefix before), which the end-to-end run needs.

    integrations/tools/apply.sh integrations/datum /tmp/work
    integrations/datum/test/run.sh /tmp/work/datum_gateway
