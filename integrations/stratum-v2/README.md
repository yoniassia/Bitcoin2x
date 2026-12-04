# Stratum V2 (SRI sv2-apps): P2MR coinbase payouts on BTCX

**Status: tested end to end.** P2MR payouts already worked through `raw()` and
regtest `addr()`; the patch adds btcxtest `tbtcx1…` addresses.

| | |
|---|---|
| Upstream | [stratum-mining/sv2-apps](https://github.com/stratum-mining/sv2-apps) (MIT OR Apache-2.0) |
| Base commit | `d83a8673` (3 Dec 2026) |
| Patch | [`patches/`](patches/) |
| Draft upstream PR | [PR.md](PR.md) |

The SRI pool takes its payout as a descriptor in `coinbase_reward_script`.
rust-bitcoin only knows Bitcoin's HRPs, so `addr(tbtcx1…)` failed. The patch
decodes `tbtcx` segwit addresses (any witness version, including P2MR v2) and
marks them not for mainnet. A new test checks the same P2MR output given as a
`tbtcx1z…` address, a `bcrt1z…` address and `raw(5220…)` against the BTCX
wallet profile vector. The protocol crates in stratum-mining/stratum never
parse addresses, so they need no change.

Templates come from the node over Bitcoin Core's IPC interface (Core 32 in
BTCX's `core/`). Build BTCX with `-DENABLE_IPC=ON` and run `bitcoin-node
-ipcbind=unix`; the pool's `[template_provider_type.BitcoinCoreIpc]` points at
the node's data directory.

End to end (CI, [`../tools/e2e/run_e2e.py`](../tools/e2e/run_e2e.py)): the SRI
pool gets templates from a regtest BTCX `bitcoin-node` over IPC, the SRI
translator connects to it, a stratum v1 client mines through the translator a
block whose coinbase pays a P2MR address, the node accepts it, and the matured
coinbase is spent with an ML-DSA-87 signature.

    integrations/tools/apply.sh integrations/stratum-v2 /tmp/work
    cd /tmp/work/sv2-apps/stratum-apps && cargo test --lib coinbase_output

Example pool config line for btcxtest:

    coinbase_reward_script = "addr(tbtcx1z…)"
