# Allow running on btcxtest, the BIP 360 (P2MR) test network

Depends on the drongo PR that adds `Network.BTCXTEST`.

* `--network btcxtest`, the `network-btcxtest` flag file and a restart menu item.
* Cormorant finds a local BTCX node's cookie in `~/.bitcoin/btcxtest`.

This only lets Sparrow run against btcxtest with ordinary wallets. Receiving
to and spending from P2MR post-quantum outputs needs a new keystore type and UI
work, which I'd like to discuss before writing (see the drongo PR for the
library side). Background: https://github.com/yoniassia/Bitcoin2x

Testing: not built in my environment yet (JavaFX); the change is limited to
network selection paths that mirror the existing testnet4/signet ones.
