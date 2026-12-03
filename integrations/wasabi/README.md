# Wasabi Wallet: BTCX testnet and BIP 360 P2MR

**Status: proposal, no code yet.** There is no patch in this folder.

| | |
|---|---|
| Upstream | [WalletWasabi/WalletWasabi](https://github.com/WalletWasabi/WalletWasabi) (MIT) |
| Checked at | `a75e7470` (3 Dec 2026) |
| Draft upstream text | [PR.md](PR.md) |

Wasabi is a C# desktop wallet built on NBitcoin. Adding BTCX touches two
layers, and the first one is upstream of Wasabi:

1. **NBitcoin** (MetacoSA/NBitcoin, MIT): a `Network` definition for btcxtest
   (port the table in [../SPEC.md](../SPEC.md) section 1), witness v2 address
   parsing (already BIP 350), and a P2MR script-path signer. ML-DSA is in .NET
   10's `System.Security.Cryptography.MLDsa` and in BouncyCastle for .NET; the
   key derivation and sighash are short ports of
   [`_reference/btcx_p2mr.py`](../_reference/btcx_p2mr.py) and must reproduce
   [`vectors/btcx-wallet-vectors.json`](../vectors/btcx-wallet-vectors.json).
2. **Wasabi**: network selection (`Network` in the config file and the
   backend/indexer URL), the receive-address type, and fee estimation with the
   real witness size (about 1,857 vB per ML-DSA-87 input).

WabiSabi coinjoin with P2MR inputs is a separate design question: post-quantum
inputs are about 32 times larger than Taproot ones, which changes coordinator
fee and round-size limits. It is out of scope for a first PR.
