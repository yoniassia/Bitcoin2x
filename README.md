# Bitcoin2x (BTCX)

Bitcoin2x is an experimental, open-source fork of Bitcoin for testing quantum-resistant outputs on a
public testnet:

- **BIP 360 Pay-to-Merkle-Root (P2MR)**: SegWit v2 outputs (`bc1z…`) that commit only to a script-tree
  Merkle root, with Taproot's quantum-exposed key-path spend removed.
- **Post-quantum signatures** (NIST ML-DSA, with SLH-DSA under evaluation) inside P2MR leaf scripts,
  so the moment of spending is protected too.

Testnet only (a fork of Bitcoin testnet4; mainnet is not launched). Test coins have no value.

| | BTCX testnet |
|---|---|
| Address prefix | `tbtcx` (P2MR: `tbtcx1z…`), regtest `bcrt` (unchanged from Bitcoin) |
| Chain | `-btcxtest`, magic `f3 b7 58 d2`, provisional fork at testnet4 height 171,359 |
| Ports | P2P 19777, RPC 19778 |
| Binaries | `btcxd`, `btcx-cli`, `btcx-wallet`, `btcx-tx`, `btcx-util`, `btcx-qt` |
| PQ signatures | ML-DSA-87 (default), ML-DSA-44, SLH-DSA-SHA2-128s |
| Releases | [GitHub releases](https://github.com/yoniassia/Bitcoin2x/releases) (none yet) |

## Repository layout

| Folder | What |
|---|---|
| [`website/`](website/) | The bitcoin2x.org site (static, zero-dependency build). See its README. |
| [`core/`](core/) | BTCX node and wallet: Bitcoin Core v32.1 plus BIP 360 P2MR and post-quantum signature changes. Build guide: `core/README-BTCX.md`. |
| [`docs/`](docs/) | Fork plan and design notes. |

The files at the root from the earlier Node/Express "hello world" (`web.js`, `Procfile`, `static/`)
are left as they were.

## Background

- [BIP 360 specification](https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki) (Draft, v0.12.1)
- [BTQ deploys first working BIP 360 implementation on Bitcoin Quantum Testnet](https://crypto.news/btq-deploys-first-working-bip-360-implementation-on-bitcoin-quantum-testnet/) (March 19, 2026)
- [NSA advises immediate transition to post-quantum cryptography](https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4662430/nsa-advises-immediate-transition-to-post-quantum-cryptography-to-protect-nation/) (December 2, 2026)

## Licence

Code MIT, site content CC BY 4.0.
