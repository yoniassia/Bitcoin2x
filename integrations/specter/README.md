# Specter Desktop (embit): btcxtest and P2MR scripts

**Status: library patch working and unit-tested; no signing and no app patch.**

| | |
|---|---|
| Upstream | [diybitcoinhardware/embit](https://github.com/diybitcoinhardware/embit) (MIT), used by [cryptoadvance/specter-desktop](https://github.com/cryptoadvance/specter-desktop) (MIT) |
| Base commit | embit `2b375a33` (18 Sep 2026) |
| Patch | [`patches/`](patches/) |
| Draft upstream PR | [PR.md](PR.md) |

The embit patch adds `NETWORKS["btcxtest"]`, `script_type() == "p2mr"`,
`script.p2mr(merkle_root)` and witness v2 in `address_to_scriptpubkey()`, with
tests against the shared vectors. All 124 embit tests pass.

Not done: ML-DSA signing (embit also runs on MicroPython hardware wallets,
where no ML-DSA implementation exists yet; desktop code can use
[`../_reference/btcx_p2mr.py`](../_reference/btcx_p2mr.py) with `cryptography`),
and Specter Desktop's node/network selection and wallet UI.
