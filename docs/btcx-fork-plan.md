# BTCX fork plan and design notes

Last updated 3 December 2026. This is the design record behind the code in this repository. The
working plan document with the original research is at
https://claude.ai/artifact/LQfKcPEcJ8Kg7HqFuP9WZr; where the two differ, this file and the code win.

## Goal

Bitcoin2x (BTCX) is stage one of a proposed Bitcoin soft fork: a public test network where BIP 360
P2MR outputs and post-quantum signatures are active, so that miners, wallets, exchanges and custodians
can integrate and test them before the Bitcoin community agrees on activation.

Since 2026-12-04 this testnet is track 1 of a two-track plan. Track 2 is a dormant lifeboat mainnet; see
[plan-and-migration.md](plan-and-migration.md) and [lifeboat-mainnet-spec.md](lifeboat-mainnet-spec.md).

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Name and ticker | Bitcoin2x, ticker **BTCX** | "BTX" is already used by Bitcore (live since 2017) |
| Framing | Stage one of a proposed soft fork, testnet only | Lets the ecosystem integrate before agreement; no new coin |
| Code base | Bitcoin Core **v32.1** (latest release), imported unmodified, BTCX changes in separate commits | Reviewable against upstream; BTQ Core is on Core 26.0 (Dec 2023) |
| Size of the change | Only what the soft fork, the btcxtest chain and the new RPCs need; docs and tools live outside `core/`; the full diff is in `patches/` and CI checks it stays current | Easy to review, rebase and propose upstream |
| Network | A **signet** of its own with a new genesis block, blocks signed by the seed servers (1-of-2 challenge). Launched 2026-12-03 as a fork of testnet4 at height 163,295; relaunched as a signet on 2026-12-04 | The testnet4 fork carried 35 GB of history, an import server, replay with testnet4 and exposure to hash-power attacks; a signet stays under 1 GB |
| Consensus | BIP 360 P2MR v0.12.1 as specified, buried deployment `p2mr` | Follows the draft exactly; never active on Bitcoin mainnet |
| Post-quantum signatures | New P2MR leaf version 0xc2 = tapscript + `OP_CHECKSIGPQ` / `OP_CHECKSIGPQVERIFY`; the key is a one-byte algorithm ID followed by the raw key, unknown IDs reserved for soft forks | BIP 360 leaves post-quantum signatures to a later soft fork; a new leaf version is the clean upgrade path |
| Algorithms | ML-DSA-87 (default), ML-DSA-44, SLH-DSA-SHA2-128s | ML-DSA-87 is the CNSA 2.0 algorithm (NSA advisory of 2 Dec 2026); ML-DSA-44 is the smallest lattice option; SLH-DSA is a hash-only hedge |
| Crypto code | Reference code vendored from libbitcoinpqc (MIT) into `core/src/pqc/`, checked against NIST ACVP vectors | Same library the BIP 360 authors use; no external dependency |
| Key derivation | `SHAKE256("BTCX/pqc/keygen/v1" || algo || seed)` from a 32-byte seed | Deterministic, portable between wallets |
| Depth-zero trees | Consensus follows BIP 360 (succeed without script); tools always add a second leaf | A depth-zero tree is anyone-can-spend once the leaf is known |
| Difficulty | Signet minimum (`0x1e0377ae`); blocks need a signature, not hash power | Seed servers produce a block about every 10 minutes |
| Network identity | Magic `f3b758d2`, ports 19777/19776, bech32 prefix `tbtcx`, data in `~/.bitcoin/btcxtest/` | Never mixes with Bitcoin signet, testnet4 or BTQ peers |
| Binaries and names | Bitcoin Core's names (`bitcoind`, `bitcoin-cli`, `bitcoin.conf`, `~/.bitcoin`), no rebranding | Smaller diff against Core; upstream test suite keeps working. Changed on 3 Dec 2026 from `btcxd` links and `~/.btcx` |
| Regtest | P2MR active from block 0, prefix stays `bcrt` | Upstream tests unchanged |
| Replay protection | Deferred | Acceptable for a testnet; required before any value-bearing split |

## Existing implementations reviewed

| Project | Base | Post-quantum signatures | Notes |
|---|---|---|---|
| [btq-ag/btq-core](https://github.com/btq-ag/btq-core) | Bitcoin Core 26.0 | Dilithium5 (`OP_CHECKSIGDILITHIUM`, 0xbb/0xbc) | v0.6.0-testnet (26 Nov 2026); separate coin with own genesis, 60 s blocks; "mainnet readiness not achieved" in its own audit |
| [duncan0k/bitcoin-p2mr-patches](https://github.com/duncan0k/bitcoin-p2mr-patches) | Bitcoin Core v31.1 | Optional ML-DSA-44 and SLH-DSA patches | Patch series pinned to BIP 360 v0.12.1, custom signet |
| [jeanpablojp/bitcoin-p2mr](https://github.com/jeanpablojp/bitcoin-p2mr) | Bitcoin Core | None | Regtest only, checked against BIP 360 vectors |
| [cryptoquick/libbitcoinpqc](https://github.com/cryptoquick/libbitcoinpqc) | C library | ML-DSA-44, SLH-DSA-SHA2-128s (and ML-DSA-87 via the vendored reference code) | MIT, by a BIP 360 author; source of `core/src/pqc/` |
| [BIP 360 reference implementation](https://github.com/bitcoin/bips/tree/master/bip-0360) | Python | None | Official construction test vectors, used by `core/` and `website/` tests |
| bitcoinjs-lib PR #2312 | JavaScript | None | P2MR for JavaScript wallets |

No Electrum, btcd, BDK or mempool.space fork with P2MR support exists yet.

## Components and hosting

| Component | Where it lives | Hosting |
|---|---|---|
| Website bitcoin2x.org | `website/` | Vercel project `bitcoin2x-website` (live at https://bitcoin2x.org); Cloudflare Workers config included for the long term |
| Node and wallet | `core/` | Binaries via GitHub releases (none yet) |
| Seed nodes | `seed.testnet.bitcoin2x.org`, `seed2.testnet.bitcoin2x.org` | Two small VPSs (2 vCPU, 4 GB RAM, 50 GB disk) running `bitcoind -btcxtest` plus a DNS seeder |
| Explorer and faucet | `explorer/` | Same VPS as a full node with `-txindex`, behind Caddy or nginx; cannot run on Vercel or Cloudflare static hosting |
| Mining | Any `getblocktemplate` miner | CPU mining is enough at launch |

Vercel serves the static site well and was already connected. Cloudflare is the better long-term
choice for a public site (no bandwidth limits on the free plan, commercial use allowed, DDoS
protection). Neither can run a full node, so the explorer, faucet and seeds need ordinary servers.

## Build and test gates

1. **Consensus (done).** P2MR and the 0xc2 leaf in `core/src/script/`, unit tests in
   `script_tests.cpp`, BIP 360 vectors.
2. **Crypto (done).** `core/src/pqc/`, NIST ACVP vectors, OpenSSL cross-check, `pqc_tests.cpp`.
3. **Chain and RPC (done).** btcxtest parameters, `p2mr` deployment, `pqkeygen`,
   `createp2mraddress`, `signp2mrtransaction`, `feature_btcx_p2mr.py` end to end.
4. **Upstream regressions (done).** All 376 unit test suites pass; 277 functional tests pass and 3
   need IPv6, which the test container lacks.
4b. **Continuous integration (done).** GitHub Actions builds `core/` and runs the unit, BTCX and
   functional tests on every pull request (`.github/workflows/btcx-ci.yml`). Long runs go there
   rather than to local machines.
5. **Launch (done).** Seed nodes, explorer and faucet live since 2026-12-03; relaunched as a signet
   on 2026-12-04. Release binaries with `SHA256SUMS` on GitHub releases.
6. **Wallet (next).** `mr()` descriptors with post-quantum keys, PSBT fields, Qt support.
7. **Ecosystem (later).** Electrum server, bitcoinjs and BDK support, second node implementation.

## Open questions

- Final fork height and launch date.
- Replay protection design (sighash fork ID versus a required marker output).
- Whether to keep three algorithms or drop one after integration feedback.
- Validation weight calibration on more hardware and with AVX2 code.
- Witness discount for post-quantum spends (a mainnet question, out of scope for the testnet).
