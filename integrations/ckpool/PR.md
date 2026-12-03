# Support btcxtest, the BIP 360 (P2MR) test network

Hi Con,

This small patch lets ckpool run against btcxtest, a public test network that
shares Bitcoin testnet4's history up to height 163,295 and then enforces
BIP 360 (Pay-to-Merkle-Root, witness v2) plus a post-quantum signature check.
It exists so pools and miners can try quantum-resistant payout outputs before
any Bitcoin soft fork. Coins have no value. Node: https://github.com/yoniassia/Bitcoin2x

ckpool already builds witness v2 payout scripts through the generic witness
program path. The one thing that stopped it is `validate_address()`:
bitcoind's `validateaddress` has no `isscript` field for witness versions it
has no address type for (v2 here), and ckpool then rejects every non-base58
address. The patch:

* accepts an address that bitcoind reports as `isvalid` and `iswitness` but
  without `isscript`, as a segwit address (the bech32m address fully gives the
  output script, which `segaddress_to_txn()` already decodes);
* adds a btcxtest fallback donation address so solo mode without btcaddress
  starts there (as for testnet and regtest);
* shows btcxtest payout scripts as tbtcx addresses in the logs;
* adds P2MR cases to test/validate_address.c.

Tested with `make check` (validate_address) and end to end against a btcxtest
regtest node: a block built from ckpool's stratum job pays a P2MR address, is
accepted, and that output is later spent with an ML-DSA-87 signature.

If you'd rather not carry another test network, no problem: the `validate_address()`
change on its own is network-independent and is the part that matters.
