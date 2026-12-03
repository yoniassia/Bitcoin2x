# Support btcxtest, the BIP 360 (P2MR) test network

Hi Con,

This small patch lets ckpool run against btcxtest, a public test network that
shares Bitcoin testnet4's history up to height 163,295 and then enforces
BIP 360 (Pay-to-Merkle-Root, witness v2) plus a post-quantum signature check.
It exists so pools and miners can try quantum-resistant payout outputs before
any Bitcoin soft fork. Coins have no value. Node: https://github.com/yoniassia/Bitcoin2x

Paying out to P2MR addresses already worked through the generic witness
program path, which is nice to see. The patch only:

* adds a btcxtest fallback donation address so solo mode without btcaddress
  starts there (as for testnet and regtest);
* shows btcxtest payout scripts as tbtcx addresses in the logs;
* adds P2MR cases to test/validate_address.c.

Tested with `make check` (validate_address) and end to end against a btcxtest
regtest node: a block built from ckpool's stratum job pays a P2MR address, is
accepted, and that output is later spent with an ML-DSA-87 signature.

If you'd rather not carry another test network, no problem; the donation
fallback is the only part that is needed to start in solo mode.
