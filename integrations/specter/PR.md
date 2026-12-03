# Add btcxtest network and BIP 360 P2MR scripts and addresses

* `NETWORKS["btcxtest"]`: testnet version bytes with bech32 prefix `tbtcx`, for
  btcxtest, the public BIP 360 test network (https://github.com/yoniassia/Bitcoin2x).
* `Script.script_type()` returns `"p2mr"` for `OP_2 <32 bytes>`, and `address()`
  encodes it (bech32m, witness v2).
* `script.p2mr(merkle_root)`.
* `address_to_scriptpubkey()` accepts witness v2 with a 32-byte program.

Tests: `tests/tests/test_p2mr.py` against shared vectors; the full suite passes.
No signing changes: post-quantum signing is out of scope for embit for now.
