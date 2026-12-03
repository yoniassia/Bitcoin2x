# Stratum V2 reference (SRI): BTCX testnet and BIP 360 P2MR

**Status: works by configuration (untested).** There is no patch in this folder.

| | |
|---|---|
| Upstream | [stratum-mining/stratum](https://github.com/stratum-mining/stratum) (MIT OR Apache-2.0) |
| Checked at | `d027e53a` (3 Dec 2026) |
| Draft upstream text | [PR.md](PR.md) |

The Stratum V2 protocol crates in this repository never parse payout
addresses: a pool or job declarator hands them the coinbase outputs as
serialized `TxOut`s (`coinbase_tx_outputs`). The pool and JDC applications
(now in the separate `stratum-mining/sv2-apps` repository) build those outputs
from a script set in their config. A BTCX P2MR payout should therefore be a
config value, a raw script such as

    52209efca2870345d90df16cb8446f10064707fda42a5aaed62bdf9063b801feeb3b

(the vector address `tbtcx1znm729…` from
[`vectors/btcx-wallet-vectors.json`](../vectors/btcx-wallet-vectors.json)),
provided the app's config accepts raw scripts and not only addresses or
descriptors it decodes itself. That has not been checked.

What does need changing is the Template Provider: SRI talks to a Bitcoin Core
fork with the Stratum V2 template interface (Sjors Provoost's `sv2` branch, now
the IPC interface in Core 30+). BTCX's `core/` is based on Core with IPC, so the
expected work is building BTCX with `-DENABLE_IPC=ON` and checking that
templates carry the BTCX witness commitment. This has not been tested yet.
