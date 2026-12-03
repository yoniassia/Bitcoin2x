# Outreach messages

*Drafts. Not yet sent. Replace `[name]` and `[project]` before sending, and only contact people or
projects in places where this is on topic.*

## Node operators

> Hi [name], we're running a public testnet for post-quantum Bitcoin: BIP 360 P2MR outputs with ML-DSA and
> SLH-DSA signatures, forked from testnet4. More nodes make the network and our measurements more real. A
> node takes one command on Ubuntu (about 15 GB pruned), or you can paste a ready-made prompt into an AI agent
> that has access to your cloud account, including Oracle's free tier: https://bitcoin2x.org/run-a-node/
> It's testnet only, with no token. If you set one up, sign up at https://bitcoin2x.org/join/ so we can
> include you in fork drills.

## Wallet developers

> Hi [name], would [project] try BIP 360 Pay-to-Merkle-Root on a live network? The BTCX testnet has P2MR
> (`OP_2 <merkle root>`, bech32m `tbtcx1z…`) with ML-DSA-87, ML-DSA-44 and SLH-DSA-SHA2-128s leaves,
> a faucet, and an explorer that labels P2MR outputs and post-quantum spends. Reference vectors and an
> in-browser address builder are at https://bitcoin2x.org/developers/. We'd love to hear what breaks in
> address handling, fee estimation with 2 to 8 KB signatures, and PSBT flows. Sign up:
> https://bitcoin2x.org/join/

## Miners and pools

> Hi [name], we're testing post-quantum transactions on a public SHA-256 testnet (BTCX, forked from
> testnet4). Pools can see how block templates, propagation and fees behave when witnesses carry 2 to 8 KB
> signatures. Difficulty is low enough for a CPU, and there's nothing to sell. Details:
> https://bitcoin2x.org/getting-started/#miners. Sign up: https://bitcoin2x.org/join/

## Exchanges and custodians

> Hi [name], if Bitcoin adopts BIP 360, exchanges will need to accept and send P2MR outputs with much larger
> post-quantum witnesses. The BTCX testnet lets your team test deposit detection, withdrawals, address
> validation and fee estimation now, against real nodes. It's testnet only; there is no BTCX token, and we
> will never ask for keys. Start here: https://bitcoin2x.org/getting-started/#exchanges, and sign up at
> https://bitcoin2x.org/join/

## Researchers and reviewers

> Hi [name], we've published a two-track plan for Bitcoin's quantum migration: a BIP 360 testnet to help
> Bitcoin upgrade, and a dormant "lifeboat" mainnet that forks only on public evidence of key recovery.
> The migration options, legacy-coin freeze-and-unlock policy, trigger rules and draft mainnet spec are open
> for review, and several questions are still open (commit-delay length, signer threshold, rename):
> https://bitcoin2x.org/plan/. Comments welcome as GitHub issues:
> https://github.com/yoniassia/Bitcoin2x/issues

## Short posts

1. Post-quantum Bitcoin, live on a testnet: BIP 360 P2MR outputs with ML-DSA and SLH-DSA signatures. Run a
   node in one command, or have your AI agent do it. No token, testnet only. https://bitcoin2x.org/run-a-node/
2. Bitcoin2x has two tracks: help Bitcoin upgrade to post-quantum signatures, and keep a dormant lifeboat
   that carries every honest balance forward only if quantum attacks come first. We hope it's never needed.
   https://bitcoin2x.org/plan/
3. Wallet devs: try sending from a `tbtcx1z…` P2MR address with an ML-DSA-87 signature. Faucet, explorer and
   test vectors are ready. https://bitcoin2x.org/join/
