# Sparrow Wallet + drongo: btcxtest and BIP 360 P2MR

**Status: library patch working and tested end to end (drongo); app patch is
network wiring only.**

| | |
|---|---|
| Upstream | [sparrowwallet/sparrow](https://github.com/sparrowwallet/sparrow), [sparrowwallet/drongo](https://github.com/sparrowwallet/drongo) (both Apache-2.0) |
| Base commits | sparrow `c82fe34e`, drongo `aa75a9b8` (2 Dec / 23 Nov 2026) |
| Patches | [`drongo/patches/`](drongo/patches/), [`patches/`](patches/) |
| Draft upstream PRs | [drongo/PR.md](drongo/PR.md), [PR.md](PR.md) |

## drongo (working)

* `Network.BTCXTEST`: HRP `tbtcx`, the btcxtest signet's genesis header (no
  checkpoints yet: like regtest it anchors at genesis until the chain completes
  a difficulty period), signet's proof-of-work limit `0x1e0377ae`,
  `isP2MREnforced()`.
* `P2MRAddress` and `ScriptType.P2MR` (address-only type, like P2A), parsed
  from witness v2 bech32m addresses; P2MR input size for fee estimation.
* `Transaction.hashForTaprootSignature(..., leafVersion, ...)`: the script path
  sighash with an explicit leaf version (BIP 360 leaves use 0xc2).
* `com.sparrowwallet.drongo.p2mr`: `P2MR` (single-key template, control
  block, `signInput`) and `PQKey` (ML-DSA-44/87 from a seed with BouncyCastle,
  BTCX/PQHD/v1 derivation). Signatures are byte-identical to the BTCX node's.

All 657 drongo tests pass with the patch, plus 5 new ones. In CI a BTCX
regtest node funds a drongo-derived address and accepts drongo's ML-DSA-87
spend. That run caught one bug (the witness was dropped when signing a
transaction parsed without one), which is fixed in the patch.

## Sparrow (scaffold plus wiring)

The app patch adds `--network btcxtest` to the restart menu and flag files and
finds a BTCX node's cookie in `~/.bitcoin/btcxtest`. It has **not** been built
here (JavaFX). What is still needed for real use, and is not done:

* a wallet type whose keystore holds a post-quantum seed instead of an xpub;
* receive tab and address list for P2MR, signing in the send flow, PSBT fields;
* Cormorant: import `addr(tbtcx1z…)` descriptors into the BTCX node to watch
  P2MR addresses (Bitcoin Core's `addr()` descriptor accepts witness v2).

## Apply and test

    integrations/tools/apply.sh integrations/sparrow/drongo /tmp/work
    cd /tmp/work/drongo && ./gradlew test        # needs JDK 25

    integrations/tools/apply.sh integrations/sparrow /tmp/work
    cd /tmp/work/sparrow && rm -rf drongo && cp -r /tmp/work/drongo drongo && ./gradlew jpackage
