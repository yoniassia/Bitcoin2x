# BTCX fork plan and design notes

Last updated 5 December 2026. This is the design record behind the code in this repository. The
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
| Replay protection | Not needed on btcxtest: its own genesis block means no transaction is valid on another chain | Required before any value-bearing split such as the lifeboat mainnet |

## Existing implementations reviewed

| Project | Base | Post-quantum signatures | Notes |
|---|---|---|---|
| [btq-ag/btq-core](https://github.com/btq-ag/btq-core) | Bitcoin Core 26.0 | Dilithium5 (`OP_CHECKSIGDILITHIUM`, 0xbb/0xbc) | v0.6.0-testnet (26 Nov 2026); separate coin with own genesis, 60 s blocks; "mainnet readiness not achieved" in its own audit |
| [duncan0k/bitcoin-p2mr-patches](https://github.com/duncan0k/bitcoin-p2mr-patches) | Bitcoin Core v31.1 | Optional ML-DSA-44 and SLH-DSA patches | Patch series pinned to BIP 360 v0.12.1, custom signet |
| [jeanpablojp/bitcoin-p2mr](https://github.com/jeanpablojp/bitcoin-p2mr) | Bitcoin Core | None | Regtest only, checked against BIP 360 vectors |
| [cryptoquick/libbitcoinpqc](https://github.com/cryptoquick/libbitcoinpqc) | C library | ML-DSA-44, SLH-DSA-SHA2-128s (and ML-DSA-87 via the vendored reference code) | MIT, by a BIP 360 author; source of `core/src/pqc/` |
| [BIP 360 reference implementation](https://github.com/bitcoin/bips/tree/master/bip-0360) | Python | None | Official construction test vectors, used by `core/` and `website/` tests |
| bitcoinjs-lib PR #2312 | JavaScript | None | P2MR for JavaScript wallets |

When this review was done (3 December 2026), no Electrum, btcd, BDK or mempool.space fork with P2MR
support existed. BTCX's own patches for Electrum, BDK and other wallets and pools are now in
[`integrations/`](../integrations/README.md).

## Components and hosting

| Component | Where it lives | Hosting |
|---|---|---|
| Website bitcoin2x.org | `website/` | Static hosting, live at https://bitcoin2x.org; details in [`website/DEPLOY.md`](../website/DEPLOY.md) |
| Node and wallet | `core/` | Binaries on GitHub releases (`btcx-v0.2.0`, Linux x86-64 and ARM64) |
| Seed nodes | `seed.testnet.bitcoin2x.org`, `seed2.testnet.bitcoin2x.org` | Two Hetzner Cloud servers (CX33) running `bitcoind -btcxtest`, named by DNS A records; deployed by `.github/workflows/btcx-testnet.yml` |
| Explorer and faucet | `explorer/` | On `btcx-seed2` next to a full node with `-txindex`, behind Caddy, at https://explorer.bitcoin2x.org; cannot run on static hosting |
| Block production | `btcx-seed1` signs a block about every 10 minutes (signet) | Outside miners test on regtest or a private signet |

Static hosting cannot run a full node, so the explorer, faucet and seeds need ordinary servers.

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
6. **PSBT (done).** Proprietary PSBT records and `p2mrupdatepsbt` / `p2mrsignpsbt` / `p2mrfinalizepsbt`.
7. **Wallet (next).** `mr()` descriptors with post-quantum keys, Qt support.
8. **Ecosystem (in progress).** Wallet and pool patches tested end to end in `integrations/`; no upstream
   pull requests opened yet. Electrum server and a second node
   implementation later.

## Open questions

- Replay protection design for the lifeboat mainnet (sighash fork ID versus a required marker output).
- Whether to keep three algorithms or drop one after integration feedback.
- Validation weight calibration on more hardware and with AVX2 code.
- Witness discount for post-quantum spends (a mainnet question, out of scope for the testnet).
