# BlueWallet (bitcoinjs-lib): btcxtest

**Status: library patch tested end to end (bitcoinjs-lib); BlueWallet app is a scaffold.**

| | |
|---|---|
| Upstream | [BlueWallet/BlueWallet](https://github.com/BlueWallet/BlueWallet) (MIT, React Native), on [bitcoinjs/bitcoinjs-lib](https://github.com/bitcoinjs/bitcoinjs-lib) (MIT) |
| Base commits | BlueWallet `7e088c2c` (2 Dec 2026), bitcoinjs-lib `213563ff` (26 Oct 2026) |
| Patch | [`bitcoinjs-lib/patches/`](bitcoinjs-lib/patches/) |
| Draft upstream PR | [bitcoinjs-lib/PR.md](bitcoinjs-lib/PR.md) |

bitcoinjs-lib already encodes and decodes witness v2 addresses (it warns about
"future segwit versions"). The first commit adds `networks.btcxtest` and a test
that round-trips a P2MR address. The second adds `payments.p2mr` (outputs,
addresses and script-path witnesses from a script tree, like `payments.p2tr`
without the internal key) and exports `tapBranchHash`; signing uses the
existing `hashForWitnessV1(..., leafHash)`. Fixtures pin the BTCX vectors. All
2,722 unit tests pass.

End to end (CI, [`../tools/e2e/bitcoinjs_e2e.mjs`](../tools/e2e/bitcoinjs_e2e.mjs)):
a BTCX regtest node funds an address from `payments.p2mr`, the spend is signed
with ML-DSA-87 from `@noble/post-quantum`, and the node accepts and mines it.

BlueWallet itself (scaffold, not started): it is mainnet-first and selects the
network in many places, so BTCX support would be a new wallet type
"BTCX testnet P2MR" that derives keys with BTCX/PQHD/v1, uses an ML-DSA
implementation for React Native (for example `@noble/post-quantum`, pure JS),
and talks to an ElectrumX server running `NET=btcxtest`
([../electrum/electrumx](../electrum/electrumx)). The website's
[`p2mr.js`](../../website/public/assets/p2mr.js) already builds P2MR addresses
in JS and passes the BIP 360 vectors.
