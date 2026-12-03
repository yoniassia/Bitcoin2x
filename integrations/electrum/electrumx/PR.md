# Add btcxtest, a BIP 360 (P2MR) test network

This adds `NET=btcxtest` for `COIN=Bitcoin`: a public test network that shares
Bitcoin testnet4's genesis block and history up to height 163,295 and then
enforces BIP 360 (Pay-to-Merkle-Root, witness v2) plus post-quantum signature
checks in a new tapscript leaf version. It exists so wallets, explorers and
miners can integrate BIP 360 before any Bitcoin soft fork is agreed. Coins have
no value.

The change is a single coin class (genesis, RPC port 19776, no peers yet).
Script-hash indexing already covers witness v2 outputs, so nothing else is
needed. Node software and parameters: https://github.com/yoniassia/Bitcoin2x
(docs/btcxtest.md).

Testing so far: the coin class loads and resolves (`Coin.lookup_coin_class("Bitcoin", "btcxtest")`).
A full sync against a btcxtest node has not been run yet.

I understand this is a test network outside Bitcoin itself; if you would rather
not carry it, I'm happy to keep it in a fork.
