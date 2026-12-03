# Bitcoin2x: a testnet to help Bitcoin go post-quantum, and a lifeboat we hope is never used

*Draft announcement. Not yet published.*

Bitcoin's signatures rely on elliptic-curve cryptography. A large enough quantum computer could recover a
private key from a public key, and millions of coins sit in outputs whose public keys are already on-chain.
Nobody knows when such a machine will exist. Upgrading a decentralised network takes years, so the tooling
needs to be built and tested long before it is urgent.

Bitcoin2x is an independent, open-source project with two tracks.

**Track 1: help Bitcoin upgrade.** The BTCX testnet runs BIP 360 Pay-to-Merkle-Root (P2MR) outputs with
NIST post-quantum signatures (ML-DSA-87, ML-DSA-44 and SLH-DSA-SHA2-128s) in script leaves. It forked from
Bitcoin testnet4 and is live today, with public seed nodes, a block explorer and a faucet. Wallets, pools,
exchanges and custodians can integrate against real nodes and real blocks, and we publish what we measure:
transaction sizes, fees and validation cost. Next, we will simulate a BIP 361-style legacy-signature sunset
so wallets can rehearse migration deadlines.

**Track 2: keep a lifeboat ready.** If quantum attacks begin before Bitcoin has migrated, a dormant
"lifeboat" mainnet would fork from Bitcoin at the last good block and carry every honest balance forward on a
quantum-safe chain. Until then it runs Bitcoin's rules unchanged. Its post-quantum rules ship switched off,
and a public trigger, with independent m-of-n signers and an override for every node operator, is the only
way to turn them on. Coins whose keys could be stolen are frozen on the lifeboat and unlock with a
quantum-safe proof of ownership. We hope Bitcoin never needs it; if Bitcoin upgrades in time, it is never
launched.

What Bitcoin2x is not:

- It is not a token. There is no pre-sale, no premine, and nothing to buy.
- It is not the 2017 SegWit2x "B2X" coin, and has nothing to do with block size.
- It is not Bitcoin, bitcoin.org or Bitcoin Core, and none of them endorse it.
- No one from the project will ever ask for your seed phrase, keys or coins.

## Help test

- **Run a node.** One command on any Ubuntu server, or copy a prompt and let your AI agent set one up on
  Oracle Cloud's free tier, Hetzner, AWS, Google Cloud, Azure and others:
  https://bitcoin2x.org/run-a-node/
- **Connect a wallet.** Make a `tbtcx1z…` P2MR address, get coins from the faucet
  (https://bitcoin2x.org/testnet/#faucet), send a post-quantum spend and look it up in the explorer
  (https://bitcoin2x.org/explorer/).
- **Mine.** SHA-256 at testnet difficulty.
- **Integrate.** Test deposits and withdrawals to P2MR with large witnesses.
- **Review the plan.** The migration options, legacy-coin policy, trigger rules and draft mainnet spec are
  open for comment: https://bitcoin2x.org/plan/

Sign up as a tester at https://bitcoin2x.org/join/. Code and issues: https://github.com/yoniassia/Bitcoin2x
