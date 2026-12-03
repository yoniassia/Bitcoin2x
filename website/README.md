# bitcoin2x.org website

Static website for Bitcoin2x (BTCX), an experimental post-quantum Bitcoin testnet built on
[BIP 360 Pay-to-Merkle-Root (P2MR)](https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki)
and NIST post-quantum signatures (ML-DSA, SLH-DSA).

## Pages

| Path | Content |
|---|---|
| `/` | Overview, why now (incl. the Dec 2, 2026 NSA advisory), research credits |
| `/how-it-works/` | Long vs short exposure attacks, what changes vs Bitcoin, signature sizes |
| `/bip-360/` | P2MR explainer: output, spend validation, cost, hybrid leaves |
| `/getting-started/` | Users, node operators, miners |
| `/download/` | Node and wallet downloads (placeholders until the first release) |
| `/developers/` | Construction, spending, PQ signatures, network params, RPC, **in-browser P2MR address tool** |
| `/testnet/` | Status, faucet and explorer (placeholders) |
| `/community/` | Contributing, channels, security disclosure |
| `/faq/` | FAQ |

## Develop

No dependencies, Node 20+.

```sh
npm run build    # src/pages/*.html + layout -> dist/
npm test         # P2MR tool vs. the official BIP 360 construction test vectors
npm run preview  # serve dist/ locally
```

- `src/pages/*.html`: page bodies. The first line is a JSON comment with `title` and `description`.
- `scripts/build.mjs`: shared layout, nav, footer, sitemap and robots.
- `public/assets/p2mr.js`: P2MR Merkle root / scriptPubKey / bech32m address builder (browser + Node).
- `test/p2mr_construction.json`: copied from `bitcoin/bips` `bip-0360/ref-impl/common/tests/data/`.

## Deploy

Build output is `dist/`. Both configs are included:

- **Cloudflare Workers (static assets), recommended for production:** `npm run build && npx wrangler deploy` (uses `wrangler.jsonc`).
- **Vercel:** import the repo with root directory `website` (uses `vercel.json`).

## Placeholders to fill in

Download links, testnet HRP / ports / magic, faucet, explorer, live stats, community links and the
security contact. Search for "Coming soon" and "To be announced".
