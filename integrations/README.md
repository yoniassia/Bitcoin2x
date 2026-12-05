# BTCX integrations for open-source wallets and mining pools

Patches and upgrade notes that add the BTCX testnet and BIP 360 P2MR
(post-quantum) outputs to existing open-source Bitcoin projects, ready to offer
upstream as pull requests. The wallet-side rules they all follow are in
[SPEC.md](SPEC.md); every port is tested against the same
[vectors](vectors/btcx-wallet-vectors.json), and CI
([btcx-integrations.yml](../.github/workflows/btcx-integrations.yml)) applies
each patch to its pinned upstream commit and runs its tests.

**Nothing here has been submitted to any upstream project yet.** The *Upstream PR* column gets the link once a PR is open. Each folder's
`PR.md` is the draft text; submitting is the maintainer-facing step and is done
by hand (below).

## Status

* **Tested end to end**: in CI, the integration derives a P2MR address, a real
  BTCX node funds it, the integration signs the post-quantum spend and the node
  accepts and mines it (for pools: the pool builds a block template paying a
  P2MR address, a stratum miner solves it, and the matured coinbase is spent).
* **Patch with unit tests**: applies upstream and passes its own tests plus new
  BTCX tests, but has not been run against a node.
* **Proposal**: no code; README explains what would change and PR.md is the
  text for an issue or discussion.

### Wallets

| Project | Upstream | Folder | Status | Upstream PR |
|---|---|---|---|---|
| Bitcoin Core | [bitcoin/bitcoin](https://github.com/bitcoin/bitcoin) | [bitcoin-core](bitcoin-core/) | Native: BTCX's node is a Core fork ([core/](../core/)) | n/a |
| Electrum (+ ElectrumX) | [spesmilo/electrum](https://github.com/spesmilo/electrum), [spesmilo/electrumx](https://github.com/spesmilo/electrumx) | [electrum](electrum/) | Library tested end to end against the node (six schemes, PSBTs both ways incl. v2). Qt GUI: P2MR wallet created, funded, signed and broadcast by hand on regtest via ElectrumX, plus a headless GUI smoke test. btcxtest, QML, hardware/multisig/watch-only not covered. ElectrumX: patch, unit-checked | not submitted yet ([draft](electrum/PR.md), [ElectrumX](electrum/electrumx/PR.md)) |
| Sparrow (drongo) | [sparrowwallet/drongo](https://github.com/sparrowwallet/drongo), [sparrowwallet/sparrow](https://github.com/sparrowwallet/sparrow) | [sparrow](sparrow/) | GUI tested on regtest: P2MR wallet created, funded, signed and broadcast by hand, headless GUI smoke test in CI. Wallet layer (drongo) tested end to end for all six schemes, PSBTs both ways with the node | not submitted yet ([draft](sparrow/drongo/PR.md), [app](sparrow/PR.md)) |
| BDK | [bitcoindevkit/bdk_wallet](https://github.com/bitcoindevkit/bdk_wallet) | [bdk](bdk/) | Crate and example wallet tested end to end; upstream is a proposal | not submitted yet ([draft](bdk/PR.md)) |
| BlueWallet (bitcoinjs-lib) | [BlueWallet/BlueWallet](https://github.com/BlueWallet/BlueWallet), [bitcoinjs/bitcoinjs-lib](https://github.com/bitcoinjs/bitcoinjs-lib) | [bluewallet](bluewallet/) | bitcoinjs-lib tested end to end; app is a proposal | not submitted yet ([draft](bluewallet/bitcoinjs-lib/PR.md)) |
| Specter (embit) | [cryptoadvance/specter-desktop](https://github.com/cryptoadvance/specter-desktop), [diybitcoinhardware/embit](https://github.com/diybitcoinhardware/embit) | [specter](specter/) | embit tested end to end | not submitted yet ([draft](specter/PR.md)) |
| Wasabi | [WalletWasabi/WalletWasabi](https://github.com/WalletWasabi/WalletWasabi), [MetacoSA/NBitcoin](https://github.com/MetacoSA/NBitcoin) | [wasabi](wasabi/) | NBitcoin tested end to end; Wasabi app is a proposal | not submitted yet ([NBitcoin draft](wasabi/nbitcoin/PR.md), [app](wasabi/PR.md)) |
| Nunchuk | [nunchuk-io/libnunchuk](https://github.com/nunchuk-io/libnunchuk) | [nunchuk](nunchuk/) | Proposal (needs its embedded Bitcoin Core rebased on BTCX's) | not submitted yet ([draft](nunchuk/PR.md)) |
| Blockstream Green | [Blockstream/gdk](https://github.com/Blockstream/gdk) | [blockstream-green](blockstream-green/) | Proposal (blocked: libwally's sighash only hashes 0xc0 leaves) | not submitted yet ([draft](blockstream-green/PR.md)) |
| Liana | [wizardsardine/liana](https://github.com/wizardsardine/liana) | [liana](liana/) | Proposal (needs a P2MR miniscript descriptor) | not submitted yet ([draft](liana/PR.md)) |

### Mining pools

| Project | Upstream | Folder | Status | Upstream PR |
|---|---|---|---|---|
| ckpool | [bitbucket.org/ckolivas/ckpool](https://bitbucket.org/ckolivas/ckpool) | [ckpool](ckpool/) | Tested end to end | not submitted yet ([draft](ckpool/PR.md)) |
| public-pool | [benjamin-wilson/public-pool](https://github.com/benjamin-wilson/public-pool) | [public-pool](public-pool/) | Tested end to end | not submitted yet ([draft](public-pool/PR.md)) |
| DATUM Gateway | [OCEAN-xyz/datum_gateway](https://github.com/OCEAN-xyz/datum_gateway) | [datum](datum/) | Tested end to end | not submitted yet ([draft](datum/PR.md)) |
| Stratum V2 (SRI) | [stratum-mining/sv2-apps](https://github.com/stratum-mining/sv2-apps) | [stratum-v2](stratum-v2/) | Tested end to end (pool + translator, templates over the node's IPC) | not submitted yet ([draft](stratum-v2/PR.md)) |

## Using a patch

```sh
integrations/tools/apply.sh integrations/electrum ./work   # clone upstream at the pinned commit, apply patches
cd work/electrum && python -m pytest tests/test_p2mr.py
```

Each folder's README has its build and test commands. The end-to-end harness
is [tools/e2e/run_e2e.py](tools/e2e/run_e2e.py); it needs a BTCX `bitcoind`
built from [core/](../core/), or `bitcoin-node` (built with `-DENABLE_IPC=ON`)
for the Stratum V2 check.

## Submitting upstream

[tools/open-fork-pr.sh](tools/open-fork-pr.sh) runs as you with the GitHub
CLI. By default it forks the project into your account, pushes the
`btcx-p2mr` branch and opens a PR **inside your fork** for review. With
`--upstream` it opens a draft PR on the real project, which is public and
reaches its maintainers, so read the folder's PR.md first. Proposal folders
print the issue text instead, and ckpool (Bitbucket) prints manual steps.

Most maintainers will not merge testnet-only support for a proposed soft fork,
so the PRs are written as drafts that ask for review and say so plainly.
