# Specter Desktop (embit): btcxtest and P2MR scripts

**Status: library patch tested end to end (embit); no Specter Desktop app patch.**

| | |
|---|---|
| Upstream | [diybitcoinhardware/embit](https://github.com/diybitcoinhardware/embit) (MIT), used by [cryptoadvance/specter-desktop](https://github.com/cryptoadvance/specter-desktop) (MIT) |
| Base commit | embit `2b375a33` (18 Sep 2026) |
| Patch | [`patches/`](patches/) |
| Draft upstream PR | [PR.md](PR.md) |

The embit patch adds `NETWORKS["btcxtest"]`, `script_type() == "p2mr"`,
`script.p2mr(merkle_root)` and witness v2 in `address_to_scriptpubkey()`, with
tests against the shared vectors. A second commit adds `embit.p2mr`: the BTCX
single-key template, the BTCX/PQHD/v1 derivation, ML-DSA key generation and
`sign_input()` for the script-path spend (`sighash_taproot` gains a `leaf_hash`
argument). ML-DSA comes from `cryptography` (46 or later) and is optional:
embit also runs on MicroPython hardware wallets, where there is none yet, and
the signing tests skip without it. All 129 embit tests pass.

End to end (CI, [`../tools/e2e/run_e2e.py`](../tools/e2e/run_e2e.py)): a BTCX
regtest node funds an embit-derived ML-DSA-87 address, embit parses the spend
and signs it, and the node accepts and mines it.

Not done: Specter Desktop's node/network selection and wallet UI.
