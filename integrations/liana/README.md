# Liana: BTCX testnet and BIP 360 P2MR

**Status: proposal, no code yet.** There is no patch in this folder.

| | |
|---|---|
| Upstream | [wizardsardine/liana](https://github.com/wizardsardine/liana) (BSD-3-Clause) |
| Checked at | `5646a665` (3 Dec 2026) |
| Draft upstream text | [PR.md](PR.md) |

Liana is a Rust wallet built on BDK and rust-miniscript, with timelocked recovery
paths. Its whole design is miniscript descriptors, so it can't hold P2MR coins
until there is a `p2mr(...)` descriptor in rust-miniscript.

What already exists: the [`btcx-p2mr`](../bdk/btcx-p2mr/) crate in this folder
does the derivation, scripts and signing and is tested byte for byte against
the node. The path for Liana is:

1. propose a `p2mr()` descriptor and a PQ key expression to rust-miniscript
   (this is the open item in [../SPEC.md](../SPEC.md) section 6);
2. map Liana's primary and recovery paths to P2MR leaves (P2MR has no key path,
   so every spending path is a leaf, which fits Liana's model well);
3. add the btcxtest network to Liana's daemon and GUI.

Until step 1 is agreed this stays a proposal.
