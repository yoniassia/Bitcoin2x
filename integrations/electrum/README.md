# Electrum + ElectrumX: BTCX testnet and BIP 360 P2MR

**Status: working patch.** Unit-tested against the shared vectors and, in CI,
end to end against a BTCX node: Electrum derives a P2MR address, the node
funds it, Electrum signs the ML-DSA-87 spend and the node accepts and mines it.

| | |
|---|---|
| Upstream | [spesmilo/electrum](https://github.com/spesmilo/electrum) (MIT), [spesmilo/electrumx](https://github.com/spesmilo/electrumx) (MIT) |
| Base commit | electrum `32fef249`, electrumx `b267f3c5` (both 3 Dec 2026) |
| Patches | [`patches/`](patches/), [`electrumx/patches/`](electrumx/patches/) |
| Draft upstream PRs | [PR.md](PR.md), [electrumx/PR.md](electrumx/PR.md) |

## What the patch adds

* **Network** `--btcxtest` (`constants.BitcoinBTCXTest`): HRP `tbtcx`, the
  btcxtest signet genesis, testnet base58/xpub prefixes, its own data directory. No default
  servers yet; point it at your own ElectrumX (below).
* **Addresses**: `bitcoin.is_p2mr_address()` and `OnchainOutputType.WITVER2_P2MR`.
  Sending to `tbtcx1z…` already worked through BIP 350; the patch makes the
  type explicit so the GUI and invoices can label it.
* **`electrum/p2mr.py`**: the BTCX single-key template, ML-DSA-44/87 keys from a
  32-byte seed, hash-only HD derivation from the wallet seed, the BIP 341/342
  script-path signature message and input signing. See [../SPEC.md](../SPEC.md).
* **Commands** (CLI and JSON-RPC):
  `p2mr_listaddresses`, `p2mr_getaddress`, `p2mr_getbalance`, `p2mr_sweep`.

Not in this patch (follow-ups, listed in PR.md): showing P2MR coins in the
wallet's own balance and history, coin selection over mixed P2MR and classic
inputs, GUI receive tab, PSBT fields for P2MR (no BIP yet), hardware wallets.

## Apply and test

    integrations/tools/apply.sh integrations/electrum /tmp/work
    cd /tmp/work/electrum
    python3 -m pip install --user -e ".[crypto]" "cryptography>=46"
    python3 -m pytest tests/test_p2mr.py tests/test_commands.py

`cryptography` 46+ (OpenSSL 3.5+) provides ML-DSA; Electrum already depends on
`cryptography` for AES, so there is no new dependency.

## Use it on btcxtest

1. Run a BTCX node (`bitcoind -btcxtest -txindex`, see
   [docs/btcx-node.md](../../docs/btcx-node.md)) and ElectrumX next to it:

       integrations/tools/apply.sh integrations/electrum/electrumx /tmp/work
       COIN=Bitcoin NET=btcxtest DAEMON_URL=http://user:pass@127.0.0.1:19776/ \
         DB_DIRECTORY=$HOME/.electrumx-btcx SERVICES=tcp://:51001 \
         python3 /tmp/work/electrumx/electrumx_server

2. Start Electrum on the BTCX testnet against it:

       ./run_electrum --btcxtest --oneserver --server 127.0.0.1:51001:t create
       ./run_electrum --btcxtest --oneserver --server 127.0.0.1:51001:t daemon -d
       ./run_electrum --btcxtest load_wallet
       ./run_electrum --btcxtest p2mr_getaddress           # tbtcx1z…
       # get coins from https://bitcoin2x.org/testnet/ , then
       ./run_electrum --btcxtest p2mr_getbalance
       ./run_electrum --btcxtest p2mr_sweep <address> --broadcast true

P2MR keys come from the wallet seed, so only wallets created from an Electrum
seed can use them (Electrum does not keep BIP 39 seeds after restore).
