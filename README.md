# Bitcoin2x (BTX)

Bitcoin2x is an experimental, open-source fork of Bitcoin for testing quantum-resistant outputs on a
public testnet:

- **BIP 360 Pay-to-Merkle-Root (P2MR)**: SegWit v2 outputs (`bc1z…`) that commit only to a script-tree
  Merkle root, with Taproot's quantum-exposed key-path spend removed.
- **Post-quantum signatures** (NIST ML-DSA, with SLH-DSA under evaluation) inside P2MR leaf scripts,
  so the moment of spending is protected too.

Testnet only. Test coins have no value.

## Repository layout

| Folder | What |
|---|---|
| [`website/`](website/) | The bitcoin2x.org site (static, zero-dependency build). See its README. |
| node / wallet | Bitcoin Core–derived BTX node and wallet (being set up separately). |

The files at the root from the earlier Node/Express "hello world" (`web.js`, `Procfile`, `static/`)
are left as they were.

## Background

- [BIP 360 specification](https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki) (Draft, v0.12.1)
- [BTQ deploys first working BIP 360 implementation on Bitcoin Quantum Testnet](https://crypto.news/btq-deploys-first-working-bip-360-implementation-on-bitcoin-quantum-testnet/) (March 19, 2026)
- [NSA advises immediate transition to post-quantum cryptography](https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4662430/nsa-advises-immediate-transition-to-post-quantum-cryptography-to-protect-nation/) (December 2, 2026)

## Licence

Code MIT, site content CC BY 4.0.
