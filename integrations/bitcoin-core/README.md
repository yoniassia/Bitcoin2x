# Bitcoin Core: BTCX testnet and BIP 360 P2MR

**Status: native.** There is no patch in this folder.

| | |
|---|---|
| Upstream | [bitcoin/bitcoin](https://github.com/bitcoin/bitcoin) (MIT) |
| Checked at | `n/a` (3 Dec 2026) |
| Draft upstream text | [PR.md](PR.md) |

BTCX's node *is* a Bitcoin Core fork: support lives in this repository's
[`core/`](../../core/) and needs no patch. Wallet-related RPCs added there:

| RPC | What it does |
|---|---|
| `pqkeygen` | ML-DSA-44/87 or SLH-DSA keypair from a 32-byte seed (the same derivation as [../SPEC.md](../SPEC.md) section 3) |
| `createp2mraddress` | P2MR address from a list of leaves; the e2e test checks it against every wallet port |
| `signp2mrtransaction` | signs P2MR script-path inputs with PQ keys |

Run `bitcoind -btcxtest` for the testnet or `-regtest` for P2MR from block 0.
Upstreaming BIP 360 to Bitcoin Core is a consensus change and goes through the
BIP process, not a PR from this folder.
