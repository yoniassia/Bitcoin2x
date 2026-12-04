# Blockstream Green (gdk): BTCX testnet and BIP 360 P2MR

**Status: proposal, no code yet.** There is no patch in this folder.

**Blocker (checked 4 Dec 2026 at libwally-core `d37ad98f`):** libwally's
taproot signature hash always hashes the leaf with version `0xc0`
(`src/tx_io.c`, `TAPSCRIPT_LEAF_VERSION()`), and
`wally_tx_get_input_signature_hash()` has no parameter for another version, so
it cannot sign a BTCX `0xc2` leaf. That needs an API change agreed with the
libwally maintainers (a leaf-version argument or a new function) before gdk can
add a P2MR subaccount. Addresses are not the problem: libwally already encodes
and decodes witness v2.

| | |
|---|---|
| Upstream | [Blockstream/gdk](https://github.com/Blockstream/gdk) (see upstream LICENSE (BSD-MIT for gdk's own code; the apps are GPL-3.0)) |
| Checked at | `bb7830d4` (3 Dec 2026) |
| Draft upstream text | [PR.md](PR.md) |

Green's wallets (green_android, green_ios) are front ends to **gdk**, a C++/Rust
library that talks to Electrum servers and uses libwally-core for scripts and
signing. Support would go in, from the bottom up:

1. **libwally-core** (ElementsProject/libwally-core): witness v2 address
   helpers already exist through BIP 350; add the BIP 341/342 script-path
   sighash with a leaf version argument and a P2MR control block builder.
2. **gdk**: a `btcxtest` entry in its network list (HRP `tbtcx`, Electrum URL,
   explorer URL) and a singlesig P2MR subaccount type using the derivation in
   [../SPEC.md](../SPEC.md). ML-DSA would come from a vetted library (e.g.
   PQClean or the Rust `fips204` crate through gdk's Rust side).
3. **Apps**: show the network behind a developer switch.

Green's multisig (2of2 with Blockstream's server) is out of scope.
