# Nunchuk (libnunchuk): BTCX testnet and BIP 360 P2MR

**Status: proposal, no code yet.** There is no patch in this folder.

| | |
|---|---|
| Upstream | [nunchuk-io/libnunchuk](https://github.com/nunchuk-io/libnunchuk) (GPL-3.0) |
| Checked at | `8e648069` (3 Dec 2026) |
| Draft upstream text | [PR.md](PR.md) |

libnunchuk is the C++ core of the Nunchuk multisig wallet and embeds Bitcoin
Core's code as a submodule. The cleanest path is to rebase that submodule on
this repository's `core/` (which already has the btcxtest chain parameters,
P2MR, `OP_CHECKSIGPQ` and the signer in `script/sign.cpp`), then add:

* `Chain::BTCXTEST` next to `TESTNET`/`SIGNET`, with the Electrum server and
  explorer URLs;
* a P2MR single-key wallet type (from [../SPEC.md](../SPEC.md)); multisig P2MR
  needs a multi-key template that the profile does not define yet.

Nunchuk's main use is multisig and hardware signers, neither of which has a
post-quantum story yet, so a first PR would be single-key only and marked
experimental.
