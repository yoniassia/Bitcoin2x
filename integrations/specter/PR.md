# Add btcxtest network and BIP 360 P2MR scripts and addresses

* `NETWORKS["btcxtest"]`: testnet version bytes with bech32 prefix `tbtcx`, for
  btcxtest, the public BIP 360 test network (https://github.com/yoniassia/Bitcoin2x).
* `Script.script_type()` returns `"p2mr"` for `OP_2 <32 bytes>`, and `address()`
  encodes it (bech32m, witness v2).
* `script.p2mr(merkle_root)`.
* `address_to_scriptpubkey()` accepts witness v2 with a 32-byte program.

* `embit.p2mr` (second commit): the BTCX single-key P2MR template, hash-only HD
  derivation, ML-DSA key generation and `sign_input()`; `sighash_taproot()`
  takes an optional `leaf_hash`. ML-DSA needs `cryptography` >= 46 and is
  imported lazily, so MicroPython builds are unaffected.

Tests: `tests/tests/test_p2mr.py` against shared vectors; the full suite passes
(signing tests skip without `cryptography`). End to end, a BTCX regtest node
accepts and mines an embit-signed P2MR spend.
