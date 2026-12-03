# Add BTCX testnet (BIP 360 P2MR, post-quantum) support

**Not ready to open.** This is a proposal to discuss with maintainers first,
most likely as a GitHub discussion, because the network and signer belong in
NBitcoin.

Proposed scope: a btcxtest `Network` in NBitcoin, a P2MR single-key signer
tested against the shared vectors, and a hidden "BTCX testnet" network option
in Wasabi with receive and send. Coinjoin is out of scope.

Specification: https://github.com/yoniassia/Bitcoin2x/blob/master/integrations/SPEC.md
