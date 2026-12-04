# Wasabi Wallet + NBitcoin: btcxtest and BIP 360 P2MR

**Status: NBitcoin patch tested end to end; the Wasabi app patch is a proposal.**

| | |
|---|---|
| Upstream | [MetacoSA/NBitcoin](https://github.com/MetacoSA/NBitcoin) (MIT), used by [WalletWasabi/WalletWasabi](https://github.com/WalletWasabi/WalletWasabi) (MIT) |
| Base commits | NBitcoin `d081293d` (4 Dec 2026), Wasabi `a75e7470` (3 Dec 2026) |
| Patch | [`nbitcoin/patches/`](nbitcoin/patches/) |
| Draft upstream PRs | [nbitcoin/PR.md](nbitcoin/PR.md), [PR.md](PR.md) (Wasabi, proposal) |

Wasabi is a C# desktop wallet built on NBitcoin, so the P2MR code goes in
NBitcoin first.

## NBitcoin (working)

* `P2MRAddress` and `Bech32Type.P2MR_ADDRESS`: witness v2 with a 32-byte
  program, parsed only on networks that register an encoder for it, so no
  built-in network changes.
* `P2MR`: tree helpers, the script-path sighash (through the existing
  `GetSignatureHashTaproot` with an explicit leaf hash), and the BTCX/PQHD/v1
  and key-generation seeds from [../SPEC.md](../SPEC.md).
* `P2MRSingleKey`: the single-key template, address, control block, input
  size and `SignInput`, which takes the ML-DSA signer as a callback. NBitcoin
  gets no post-quantum code; callers use BouncyCastle (as the end-to-end tool
  does) or .NET 10's `MLDsa`.
* `ShakeDigest` (SHAKE256) next to NBitcoin's Keccak digests.
* `NBitcoin.Altcoins.BTCX`: btcxtest and its regtest. BTCX has no mainnet, so
  it is not in `AltNetworkSets.GetAll()`.

`P2MRTests` checks everything against the shared vectors. 748 offline unit
tests pass; the tests that download a Bitcoin Core binary were not run here
(the sandbox blocks the download) and are unchanged by the patch.

End to end (CI, [`../tools/e2e/nbitcoin/`](../tools/e2e/nbitcoin/)): a BTCX
regtest node funds an NBitcoin-derived ML-DSA-87 address, `SignInput` signs the
spend with BouncyCastle as the signer, and the node accepts and mines it.

    integrations/tools/apply.sh integrations/wasabi/nbitcoin /tmp/work
    cd /tmp/work/NBitcoin/NBitcoin.Tests && dotnet test -f net10.0 --filter P2MRTests

## Wasabi (proposal)

Still to do in Wasabi itself: network selection (`Network` in the config file
and the backend/indexer URL), a P2MR receive-address type with a post-quantum
keystore, and fee estimation with the real witness size (about 1,858 vB per
ML-DSA-87 input). Wasabi needs its own backend (indexer and coordinator), so
this has to wait for a BTCX deployment of it.

WabiSabi coinjoin with P2MR inputs is a separate design question:
post-quantum inputs are about 32 times larger than Taproot ones, which changes
coordinator fee and round-size limits. It is out of scope for a first PR.
