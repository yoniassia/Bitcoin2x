# Bitcoin2x (BTCX)

**A lifeboat for Bitcoin's ledger.** Bitcoin2x helps Bitcoin move to post-quantum signatures. If
quantum attacks arrive first, it carries every honest balance forward on a quantum-safe chain. It runs
two tracks ([the plan](https://bitcoin2x.org/plan/), [docs/plan-and-migration.md](docs/plan-and-migration.md)):

1. **Track 1: upgrade Bitcoin (running).** The BTCX testnet, a signet of its own, turns on
   [BIP 360 Pay-to-Merkle-Root (P2MR)](https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki)
   together with NIST post-quantum signatures (ML-DSA and SLH-DSA). Miners, wallets, exchanges and
   custodians can integrate and test quantum-safe outputs today, before the Bitcoin community has agreed
   on any soft fork.
2. **Track 2: lifeboat mainnet (draft proposal, not implemented).** A proposed mainnet that would follow
   Bitcoin with its rules unchanged and fork, as a hard fork inheriting Bitcoin's ledger up to the last good block, only if a public trigger
   shows secp256k1 keys being broken before Bitcoin migrates. See the
   [draft spec](docs/lifeboat-mainnet-spec.md), [trigger rules](https://bitcoin2x.org/trigger/) and
   [legacy-coin policy](https://bitcoin2x.org/migration/#legacy). We hope Bitcoin never needs it.

An **alternative to Track 2** is also on the table, not adopted: a scheduled fork at Bitcoin block
1,000,000 that stands down if Bitcoin locks in a post-quantum soft fork first. Its plan, specification
and code live in [`alternatives/scheduled-fork/`](alternatives/scheduled-fork/)
([details](#alternative-scheduled-fork-at-block-1000000)).

**Help test:** [run a node](https://bitcoin2x.org/run-a-node/) (one command, or a copy-paste prompt for
your AI agent), connect a wallet, mine, or integrate, and
[sign up as a tester](https://bitcoin2x.org/join/).

Everything here is open source: the node and wallet (`core/`, based on Bitcoin Core v32.1), a block
explorer and faucet (`explorer/`), and the bitcoin2x.org website (`website/`).

> Test network only. BTCX coins have no value. There is no pre-sale, no premine and no token, and no one
> from the project will ever ask for your seed or keys. BTCX is not Bitcoin and is not affiliated with
> bitcoin.org or the Bitcoin Core project. It is also unrelated to the 2017 SegWit2x "B2X" coin.

## Contents

- [Why now](#why-now)
- [Status](#status)
- [Repository layout](#repository-layout)
- [How BTCX works](#how-btcx-works)
- [BIP 360 P2MR in detail](#bip-360-p2mr-in-detail)
- [Post-quantum signatures](#post-quantum-signatures)
- [The btcxtest network](#the-btcxtest-network)
- [Quick start](#quick-start)
- [Node and wallet (core/)](#node-and-wallet-core)
- [Changes to Bitcoin Core](#changes-to-bitcoin-core)
- [Explorer and faucet (explorer/)](#explorer-and-faucet-explorer)
- [Website (website/)](#website-website)
- [Testing](#testing)
- [Integration guide for miners, exchanges and wallets](#integration-guide-for-miners-exchanges-and-wallets)
- [Relationship to other work](#relationship-to-other-work)
- [Roadmap](#roadmap)
- [Alternative: scheduled fork at block 1,000,000](#alternative-scheduled-fork-at-block-1000000)
- [Risks and open questions](#risks-and-open-questions)
- [Sources](#sources)
- [Licence](#licence)

## Why now

A large enough quantum computer running Shor's algorithm can derive a private key from a secp256k1
public key. Bitcoin exposes public keys in two ways:

- **Long exposure.** Public keys that already sit on chain: P2PK outputs, reused addresses, and every
  Taproot output, whose key path puts a tweaked public key directly in the scriptPubKey. An attacker
  has years to work on them.
- **Short exposure.** Any spend reveals the public key in the mempool. An attacker who can break a key
  in minutes could replace the transaction before it confirms.

BIP 360 fixes long exposure: P2MR outputs commit only to a hash of a script tree, so no key is visible
until spending. BTCX adds post-quantum signature checks inside P2MR leaves, which fixes short exposure
too.

On 2 December 2026 the NSA published "Immediate Actions to Push Toward Post-Quantum", urging an
immediate move to CNSA 2.0 algorithms (ML-KEM-1024 for key exchange, **ML-DSA-87** for signatures, LMS
or XMSS for firmware), with new National Security System acquisitions required to support them from
1 January 2027. BTCX uses ML-DSA-87 as its default signature algorithm for that reason.

Changing Bitcoin's consensus takes years of review and agreement. A soft fork that nobody has tested
end to end will not get that agreement. BTCX provides the test bed: real software, a real network and
real integration data.

## Status

| Part | State |
|---|---|
| BIP 360 P2MR consensus (v0.12.1) | Implemented in `core/`, tested against the BIP 360 test vectors |
| Post-quantum leaf (0xc2, `OP_CHECKSIGPQ`) | Implemented; ML-DSA-44, ML-DSA-87, SLH-DSA-SHA2-128s pass the NIST ACVP vectors |
| btcxtest chain parameters | Implemented; a signet with its own genesis block, relaunched 2026-12-04 (it was a fork of testnet4) |
| RPCs `pqkeygen`, `createp2mraddress`, `signp2mrtransaction`, PSBT `p2mrupdatepsbt` / `p2mrsignpsbt` / `p2mrfinalizepsbt` | Implemented |
| Wallet holding post-quantum keys | Not yet; keys are passed to `signp2mrtransaction` or `p2mrsignpsbt` |
| Block explorer and faucet | Live at https://explorer.bitcoin2x.org; tests run against a mock node and the live network |
| Website | Live at https://bitcoin2x.org |
| Public btcxtest seed nodes | Running: `seed.testnet.bitcoin2x.org` and `seed2.testnet.bitcoin2x.org`, with the explorer and faucet at https://explorer.bitcoin2x.org ([status](https://bitcoin2x.org/status/)) |
| Continuous integration | GitHub Actions builds `core/` and runs the unit tests, the BTCX functional tests and the closest upstream functional tests on every pull request, and the whole upstream functional suite nightly ([`btcx-ci.yml`](.github/workflows/btcx-ci.yml)); wallet and pool patches are tested end to end against a BTCX regtest node ([`btcx-integrations.yml`](.github/workflows/btcx-integrations.yml)); Gitleaks scans for secrets |
| Wallet and pool integrations | Patches tested end to end for Electrum, Sparrow (drongo), BDK, Specter (embit), BlueWallet (bitcoinjs-lib), Wasabi (NBitcoin), ckpool, public-pool, DATUM and Stratum V2; proposals with stated blockers for Liana, Nunchuk and Green. No upstream pull requests opened yet ([`integrations/README.md`](integrations/README.md)) |
| Releases | Linux x86-64 and ARM64 binaries with `SHA256SUMS` on [GitHub releases](https://github.com/yoniassia/Bitcoin2x/releases) (current: `btcx-v0.2.0`, the signet), built by [`btcx-release.yml`](.github/workflows/btcx-release.yml); `contrib/install-node.sh` installs them |

## Repository layout

| Folder | What | Read more |
|---|---|---|
| [`core/`](core/) | BTCX node, wallet and command-line tools: Bitcoin Core v32.1 plus P2MR, the post-quantum leaf and the btcxtest chain. | [`docs/btcx-node.md`](docs/btcx-node.md) |
| [`patches/`](patches/) | The whole difference between `core/` and Bitcoin Core v32.1, as patch files, with a summary of every changed file | [`patches/README.md`](patches/README.md) |
| [`core/src/pqc/`](core/src/pqc/) | Vendored post-quantum signature code (MIT) and its provenance | [`core/src/pqc/README.md`](core/src/pqc/README.md) |
| [`integrations/`](integrations/) | BTCX patches and proposals for open-source wallets and mining pools (Electrum, Sparrow, BDK, ckpool and ten more), the shared wallet profile and test vectors | [`integrations/README.md`](integrations/README.md) |
| [`explorer/`](explorer/) | Block explorer and testnet faucet (Node.js, zero dependencies) | [`explorer/README.md`](explorer/README.md) |
| [`lightning-gate/`](lightning-gate/) | Demo of an API gate that charges bots small Lightning payments, with a price that rises during an attack. Separate from the BTCX node, and uses regular Bitcoin test coins | [`lightning-gate/README.md`](lightning-gate/README.md) |
| [`website/`](website/) | The bitcoin2x.org site (static, zero-dependency build) | [`website/README.md`](website/README.md) |
| [`docs/`](docs/) | Fork plan, node guide and specifications: [post-quantum leaf](docs/btcx-pq-leaf.md), [btcxtest network](docs/btcxtest.md) | [`docs/btcx-fork-plan.md`](docs/btcx-fork-plan.md) |
| [`alternatives/scheduled-fork/`](alternatives/scheduled-fork/) | An alternative mainnet plan (a scheduled fork at block 1,000,000, not adopted): plan, consensus spec and a patch to `core/` with its tests | [`alternatives/scheduled-fork/README.md`](alternatives/scheduled-fork/README.md) |
| [`contrib/`](contrib/) | `install-node.sh` (one-command node install) and `make-core-patch.sh` (writes `patches/`) | [`docs/run-a-node.md`](docs/run-a-node.md) |
| [`infra/hetzner/`](infra/hetzner/) | Scripts that create and run the live testnet servers on Hetzner Cloud | [`infra/hetzner/README.md`](infra/hetzner/README.md) |
| [`.github/workflows/`](.github/workflows/) | CI: `btcx-ci.yml` (build and tests), `btcx-alt-scheduled-fork.yml` (the scheduled-fork alternative, patched in), `btcx-integrations.yml` (wallet and pool end-to-end tests), `btcx-release.yml` (release binaries), `btcx-testnet.yml` (deploys the testnet servers), `secret-scan.yml` (Gitleaks, allowlist in [`.gitleaks.toml`](.gitleaks.toml)) | |

## How BTCX works

```
  BTCX (btcxtest), a signet:
  genesis ── block 1 ── block 2 ── ...     P2MR + post-quantum leaf active from block 1
  (own, 2026-12-04)   each block signed by   magic f3b758d2, port 19777
                      a seed server's key    addresses tbtcx1z...
```

The BTCX node is Bitcoin Core with one new consensus deployment, `p2mr`. While it is inactive, the node
behaves exactly like Bitcoin Core v32.1. When it is active, two rule sets apply to SegWit version 2
outputs with a 32-byte program:

1. **BIP 360 P2MR.** The program is the Merkle root of a script tree. Spending reveals one leaf script
   and a control block with the Merkle path. There is no key path.
2. **BTCX post-quantum leaf (version 0xc2).** Leaves with version 0xc0 run Taproot's tapscript as
   BIP 360 specifies. Leaves with version 0xc2 run tapscript plus two new opcodes,
   `OP_CHECKSIGPQ` and `OP_CHECKSIGPQVERIFY`, which verify ML-DSA or SLH-DSA signatures.

Both are soft-fork changes: they only make previously valid transactions invalid. Witness version 2
spends are "anyone can spend" for old nodes and non-standard in their mempools, which is the standard
upgrade path that SegWit and Taproot used. The functional test `feature_btcx_p2mr.py` demonstrates
this: a node without the rules accepts a block that steals from a P2MR output, and a node with the
rules rejects the same block.

```
  scriptPubKey:   OP_2 <32-byte Merkle root>                         (address tbtcx1z...)

  script tree:              root
                          /      \
               leaf A (0xc2)      leaf B (0xc0)
        <ML-DSA-87 pk> OP_CHECKSIGPQ     <x-only pk> OP_CHECKSIG      (Schnorr, cheap, not PQ-safe)

  witness (spend via A):  <ML-DSA-87 signature> <leaf A script> <control block: 0xc3 || hash(B)>
```

## BIP 360 P2MR in detail

BTCX implements BIP 360 v0.12.1 (Draft, co-authored by Hunter Beast, Ethan Heilman and Isabel Foxen
Duke).

| | Taproot (BIP 341) | P2MR (BIP 360) |
|---|---|---|
| SegWit version | 1 | 2 |
| Program | 32-byte tweaked public key | 32-byte script tree Merkle root |
| Mainnet address | `bc1p...` | `bc1z...` |
| Key path spend | Yes (exposes a public key on chain) | No |
| Control block | 33 + 32m bytes (includes internal key) | 1 + 32m bytes, m ≤ 128 |
| Control byte | leaf version, low bit = output key parity | leaf version, low bit must be 1 |
| Leaf hashing | `TapLeaf` / `TapBranch` tagged hashes | same |
| Tapscript (leaf 0xc0) | BIP 342 | BIP 342, unchanged |

Spend validation for a witness v2 32-byte program, as implemented in
`core/src/script/interpreter.cpp`:

1. Fail if the witness has fewer than two elements, or exactly two with the last starting with `0x50`
   (it would be an annex with no script). With three or more, a last element starting with `0x50` is
   the annex and is removed.
2. The last remaining element is the control block, the one before it the leaf script.
3. Fail unless the control block is 1 + 32m bytes with m ≤ 128, and its low bit is 1.
4. Compute the leaf hash from the leaf version (`c[0] & 0xfe`) and script, fold in the m path nodes
   with `TapBranch` hashes, and fail unless the result equals the program.
5. If m = 0, succeed without running the script (BIP 360's depth-zero rule). BTCX tools never create
   such trees, because anyone who learns the leaf can spend them.
6. Leaf 0xc0: run BIP 342 tapscript. Leaf 0xc2: run the BTCX post-quantum tapscript. Any other leaf
   version succeeds (reserved for future soft forks).

Signature hashes use BIP 341/342 with `ext_flag = 1`, so leaf hashes and code separator positions are
committed exactly as in tapscript.

## Post-quantum signatures

Full specification: [`docs/btcx-pq-leaf.md`](docs/btcx-pq-leaf.md).

| Algorithm | Standard | Security | Public key | Signature | Verify time* | Validation weight |
|---|---|---|---|---|---|---|
| ML-DSA-87 (default) | FIPS 204 | NIST level 5, CNSA 2.0 | 2,592 B | 4,627 B | 270 µs | 400 |
| ML-DSA-44 | FIPS 204 | NIST level 2 | 1,312 B | 2,420 B | 97 µs | 150 |
| SLH-DSA-SHA2-128s | FIPS 205 | NIST level 1, hash-based | 32 B | 7,856 B | 636 µs | 1,200 |
| Schnorr (BIP 340), for comparison | | broken by Shor | 32 B | 64 B | 33 µs | 50 |

\* Median, one core, reference C code without AVX2.

- **Which algorithm.** The key in a 0xc2 leaf is a one-byte algorithm ID followed by the raw key
  (1 ML-DSA-44, 2 ML-DSA-87, 3 SLH-DSA-SHA2-128s). An unknown ID is reserved for a future soft fork, so
  a new scheme can be added even if its key size matches an existing one. ML-DSA-87 is the default
  everywhere (node, wallets, docs) because it is the CNSA 2.0 choice. SLH-DSA relies only on hash functions, so it is a hedge
  if lattice cryptography is weakened; its small key and large signature suit cold storage.
- **Hybrid leaves.** `<x-only pk> OP_CHECKSIGVERIFY <ID || ML-DSA pk> OP_CHECKSIGPQ` requires both a Schnorr
  and a post-quantum signature, so coins stay safe if either scheme is broken.
- **Sizes.** A single ML-DSA-87 input has a witness of about 7.3 kB, about 1.9 kvB after the witness
  discount, against 58 vB for a Taproot key path input. Block weight limits are unchanged.
- **Weights.** Each check charges the tapscript validation budget in proportion to its verify time, so
  the worst-case block validation time matches that of Schnorr-only blocks.
- **Keys.** Keys are derived deterministically from a 32-byte seed:
  `SHAKE256("BTCX/pqc/keygen/v1" || algo_id || seed)`. Signing is deterministic.
- **Code.** The ML-DSA (pq-crystals) and SLH-DSA (SPHINCS+, FIPS 205 bit order) reference code is
  vendored from [libbitcoinpqc](https://github.com/cryptoquick/libbitcoinpqc) (MIT) and passes every
  NIST ACVP key generation, signing and verification vector for these parameter sets, plus a
  cross-check against OpenSSL 4. Provenance: [`core/src/pqc/README.md`](core/src/pqc/README.md).

## The btcxtest network

Full description: [`docs/btcxtest.md`](docs/btcxtest.md).

| | btcxtest |
|---|---|
| Flag | `-btcxtest` (or `-chain=btcxtest`) |
| Kind | Signet: each block is signed by one of the two seed servers' keys (1-of-2 challenge) |
| Genesis | Own block of 4 December 2026, `000003238ff1…4cade5` |
| Network magic | `f3 b7 58 d2` |
| Ports | P2P 19777, RPC 19776 |
| Address prefix | `tbtcx` (P2MR: `tbtcx1z...`); Base58 prefixes as testnet |
| Data directory | `~/.bitcoin/btcxtest/` (Bitcoin Core's data directory, own subdirectory) |
| DNS seeds | `seed.testnet.bitcoin2x.org`, `seed2.testnet.bitcoin2x.org` |
| P2MR and post-quantum leaf | Active from block 1 |
| Size | Well under 1 GB |

Regtest (`-regtest`) has P2MR active from block 0 and keeps the `bcrt` address prefix, so the upstream
test suite runs unchanged. Mainnet, testnet3, testnet4 and signet never activate P2MR.

## Quick start

Build (Linux; macOS and Windows as for Bitcoin Core v32.1):

```sh
git clone https://github.com/yoniassia/Bitcoin2x
cd Bitcoin2x/core
cmake -B build -DENABLE_IPC=OFF -DWITH_ZMQ=OFF -DBUILD_GUI=OFF
cmake --build build -j$(nproc)
```

Make and spend a post-quantum output on regtest:

```sh
alias cli="build/bin/bitcoin-cli -regtest"
build/bin/bitcoind -regtest -daemon -fallbackfee=0.0001
cli createwallet demo
cli generatetoaddress 101 $(cli getnewaddress)

cli pqkeygen mldsa87                       # -> seed, pubkey (2,592 bytes)
cli createp2mraddress '[{"pubkey":"<pubkey>","algorithm":"mldsa87"}]'
                                           # -> bcrt1z... address, leaf script, control block
cli sendtoaddress <bcrt1z address> 1
cli generatetoaddress 1 $(cli getnewaddress)

# spend it: build a raw transaction, then sign the P2MR input with the post-quantum key
cli createrawtransaction '[{"txid":"<txid>","vout":<n>}]' '[{"<destination>":0.999}]'
cli signp2mrtransaction <raw hex> 0 <leaf script> <control block> \
    '[{"algorithm":"mldsa87","seed":"<seed>"}]' \
    '[{"txid":"<txid>","vout":<n>,"scriptPubKey":"<P2MR scriptPubKey>","amount":1}]'
cli sendrawtransaction <signed hex>
```

On the test network, use `-btcxtest` instead of `-regtest`. A new node downloads the whole history
from the seed nodes; [`docs/btcxtest.md`](docs/btcxtest.md) describes the network.

## Run a testnet node

The live `btcxtest` network has two seed nodes, a miner, a [block explorer](https://explorer.bitcoin2x.org)
and a faucet. To add a node on any Ubuntu server (Oracle Cloud Always Free, Hetzner, DigitalOcean,
Vultr, Linode), run:

    curl -fsSL https://raw.githubusercontent.com/yoniassia/Bitcoin2x/master/contrib/install-node.sh | sudo bash

Step-by-step guide, including Oracle Cloud's firewall settings: [`docs/run-a-node.md`](docs/run-a-node.md).
How the seed servers themselves are run: [`infra/hetzner/README.md`](infra/hetzner/README.md).

## Node and wallet (core/)

`core/` is Bitcoin Core v32.1 (upstream commit `f0de87f0`, imported unmodified in its own commit) plus
the BTCX changes in separate commits, so every change can be reviewed against upstream. The changes
are kept to what the soft fork, the test network and its RPCs need; see
[Changes to Bitcoin Core](#changes-to-bitcoin-core).

- **Names.** The binaries, configuration file and data directory keep Bitcoin Core's names
  (`bitcoind`, `bitcoin-cli`, `bitcoin.conf`, `~/.bitcoin`). btcxtest data goes in
  `~/.bitcoin/btcxtest/`, like `signet/`. Run the binaries from the build directory or install them
  under their own prefix so they never replace a mainnet Bitcoin Core.
- **New RPCs** (category `btcx`): `pqkeygen`, `createp2mraddress` (builds a P2MR tree from
  post-quantum keys or leaf scripts, and pads a single leaf with an unspendable padding leaf derived from it, as in `integrations/SPEC.md`),
  `signp2mrtransaction` (signs one P2MR input with post-quantum or Schnorr keys), and the PSBT roles
  `p2mrupdatepsbt`, `p2mrsignpsbt` (works offline) and `p2mrfinalizepsbt` ([format](docs/btcx-pq-leaf.md#psbt)).
- **Output type.** `decodescript`, `getrawtransaction` and `getblock` report P2MR outputs as
  `witness_v2_p2mr`. The wallet can send to P2MR addresses.

Build options and test commands: [`docs/btcx-node.md`](docs/btcx-node.md).

## Changes to Bitcoin Core

The whole difference between `core/` and Bitcoin Core v32.1 is in [`patches/`](patches/), as five
patch files, one per area, that apply in order to an upstream v32.1 checkout with `git apply`:

| Patch | What |
|---|---|
| [`0001-btcx-post-quantum-library.patch`](patches/0001-btcx-post-quantum-library.patch) | Adds `src/pqc/`, the post-quantum signature library (63 new files) |
| [`0002-btcx-consensus.patch`](patches/0002-btcx-consensus.patch) | Consensus: P2MR, the `0xc2` leaf, policy, the `p2mr` deployment (11 files) |
| [`0003-btcx-chain.patch`](patches/0003-btcx-chain.patch) | The btcxtest signet (13 files) |
| [`0004-btcx-rpc-wallet.patch`](patches/0004-btcx-rpc-wallet.patch) | Output type, the `btcx` RPCs including PSBT signing, wallet (12 files) |
| [`0005-btcx-build-tests.patch`](patches/0005-btcx-build-tests.patch) | Build files, benches and tests (21 files) |

[`patches/README.md`](patches/README.md) says what changes in every file and why. The changes are
kept to what the soft fork, the test network and its RPCs need: binary names, `bitcoin.conf`, the
data directory and the client name stay Bitcoin Core's, and BTCX's documentation and tools live
outside `core/`. CI runs `contrib/make-core-patch.sh --check`, which fails if the patches are out of
date or if upstream v32.1 plus the patches is not byte-for-byte identical to `core/`.

## Explorer and faucet (explorer/)

A small block explorer and testnet faucet in one Node.js process (Node 20+, no npm dependencies) that
talks to a BTCX node over JSON-RPC. It highlights P2MR outputs and quantum-safe spends (0xc2 leaves),
shows which post-quantum algorithm signed each input, and has a JSON API mirror of every page. The
faucet has a signed challenge question, per-address, per-IP and hourly limits, and uses a separate
small wallet.

```sh
bitcoind -btcxtest -txindex -server -rpcuser=explorer -rpcpassword=... -daemon
BTCX_RPC_USER=explorer BTCX_RPC_PASSWORD=... BTCX_FAUCET_WALLET=faucet node explorer/server.js
```

It needs a server next to a full node (a small VPS), not static hosting. Configuration, a hardened
systemd unit and TLS proxy examples: [`explorer/README.md`](explorer/README.md).

## Website (website/)

The public site at https://bitcoin2x.org: a zero-dependency Node build (`npm run build` → `website/dist`; `npm test` runs the BIP 360 P2MR vectors). It includes the live block explorer, the faucet form, and the [Run a node](https://bitcoin2x.org/run-a-node/) page with copy-paste prompts for AI agents. Production deploys from `master`. Details: [`website/README.md`](website/README.md); hosting and DNS: [`website/DEPLOY.md`](website/DEPLOY.md).

## Testing

Every pull request that touches `core/` or `explorer/` runs the same suites on GitHub Actions
([`btcx-ci.yml`](.github/workflows/btcx-ci.yml)): build, `ctest`, `feature_btcx_p2mr.py`, the upstream
functional tests closest to the BTCX changes and the explorer tests. The full upstream functional suite
runs nightly on `master` (last nightly run, 5 December 2026: passed). Wallet and pool patches run their
end-to-end tests in [`btcx-integrations.yml`](.github/workflows/btcx-integrations.yml). Results are on the
pull request's Checks tab.

The numbers below are from a local run on 3 December 2026 (Linux x86_64, GCC 13).

| Suite | Command | Result |
|---|---|---|
| Node unit tests (includes `p2mr_tests`, `pqc_tests`, `script_tests`) | `ctest --test-dir core/build` | 376 of 376 pass |
| BIP 360 construction vectors | `test_bitcoin --run_test=p2mr_tests` | All 7 vectors match (leaf hashes, control blocks, roots, scriptPubKeys, addresses) |
| Post-quantum code against NIST ACVP | see [`core/src/pqc/README.md`](core/src/pqc/README.md) | Every keyGen, sigGen and sigVer case for ML-DSA-44, ML-DSA-87 and SLH-DSA-SHA2-128s passes; OpenSSL 4 cross-check passes |
| BTCX end-to-end | `core/build/test/functional/feature_btcx_p2mr.py` | Passes |
| Patches against upstream | `contrib/make-core-patch.sh --check` | Bitcoin Core v32.1 plus `patches/` is identical to `core/` |
| Upstream functional suite | `core/build/test/functional/test_runner.py` | 277 pass, 22 skipped (optional parts not built: GUI, ZMQ, IPC, tracing, old releases). 3 fail only because the test container has no IPv6 (`rpc_bind.py --ipv4`, `rpc_bind.py --nonloopback`, `feature_bind_extra.py` read `/proc/net/tcp6`) |
| Explorer and faucet | `node --test explorer/test/` | 61 of 61 pass (against a mock node) |
| Website | `cd website && npm test` | 8 of 8 pass (BIP 360 vectors in the browser tool) |

Measured sizes from `feature_btcx_p2mr.py` (one P2MR input, one output):

| Leaf | Witness | Transaction |
|---|---|---|
| ML-DSA-87 | 7,264 B | 1,899 vB |
| ML-DSA-44 | 3,777 B | 1,027 vB |
| SLH-DSA-SHA2-128s | 7,929 B | 2,065 vB |
| Taproot key path, for comparison | 66 B | about 111 vB |

Tested on the live btcxtest network: the explorer and faucet against a real node, and a faucet payment to an
ML-DSA-87 P2MR address spent with a post-quantum signature (the `verify` task in
[`btcx-testnet.yml`](.github/workflows/btcx-testnet.yml)). Not yet tested: the Qt GUI.

## Integration guide for miners, exchanges and wallets

- **Miners and pools.** btcxtest is a signet, so its blocks are signed by the seed servers and outside
  miners cannot add blocks to it. Test pool and mining software against `getblocktemplate` on
  `bitcoind -regtest`, or on a private signet anyone can mine (`-signet -signetchallenge=51`).
  Nothing else changes: templates include P2MR transactions like any other. Watch block weight, since
  post-quantum spends are large. Tested pool patches (ckpool, public-pool, DATUM, Stratum V2) are in
  [`integrations/`](integrations/).
- **Exchanges and custodians.** Accept deposits to `tbtcx1z...` addresses (bech32m, witness v2). Check
  that your address parser accepts witness version 2 and your fee logic handles 2 to 8 kB witnesses.
  For withdrawals, build P2MR outputs from your own keys with `createp2mraddress`, or reproduce the
  construction from BIP 360 (the website's in-browser tool and `core/src/test/data/p2mr_construction.json`
  are a reference).
- **Wallets.** Generate post-quantum keys from a 32-byte seed with the derivation in
  [`pq-leaf.md`](docs/btcx-pq-leaf.md) so that the same seed restores the same key in any wallet.
  Keep a Schnorr leaf for cheap spends while that is still safe, and a post-quantum or hybrid leaf as
  the fallback. Store every leaf script and control block, as without them coins cannot be spent.
- **Explorers and analytics.** Classify `OP_2 <32 bytes>` outputs as P2MR. In spends, the last witness
  element (after any annex) is the control block, the one before it the leaf script; leaf version
  `0xc2` means a post-quantum leaf.

**Wallet and pool support.** [`integrations/README.md`](integrations/README.md) lists every
supported wallet and pool with its status and upstream pull request, and the same list is on the
website at [bitcoin2x.org/ecosystem](https://bitcoin2x.org/ecosystem/).

Please report what breaks: that data is the point of stage one.

## Relationship to other work

| Project | What it is | How BTCX relates |
|---|---|---|
| [BIP 360](https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki) | P2MR proposal (Draft, v0.12.1) | Implemented as specified; test vectors from `bip-0360/ref-impl` |
| [BTQ](https://crypto.news/btq-deploys-first-working-bip-360-implementation-on-bitcoin-quantum-testnet/) ([btq-core](https://github.com/btq-ag/btq-core)) | Bitcoin Quantum: a separate coin with its own chain, Bitcoin Core 26 based, Dilithium signatures, first working BIP 360 testnet (March 2026) | Inspiration and prior art. BTCX instead tracks current Bitcoin Core (v32.1), uses the final FIPS 204/205 algorithms, runs a small signet, and is framed as a soft fork for Bitcoin rather than a new coin |
| [libbitcoinpqc](https://github.com/cryptoquick/libbitcoinpqc) | MIT library of NIST post-quantum signature code for Bitcoin | Reference code vendored from it |
| [bitcoinjs-lib PR #2312](https://github.com/bitcoinjs/bitcoinjs-lib/pull/2312) | P2MR support for bitcoinjs | Useful for JavaScript wallets targeting BTCX |
| BIP 360 patches for Bitcoin Core (duncan0k/bitcoin-p2mr-patches, jeanpablojp/bitcoin-p2mr) | Experimental P2MR patches | Reviewed; BTCX's implementation is independent |

## Roadmap

Both tracks run in parallel; the full plan is in [docs/plan-and-migration.md](docs/plan-and-migration.md)
and decisions are dated at https://bitcoin2x.org/decisions/.

Track 1 (upgrade Bitcoin):

1. **Stage one: test network (now).** btcxtest with P2MR and post-quantum leaves. Seed nodes,
   explorer, faucet, binary releases and PSBT signing (done). Wallet support for post-quantum keys
   (descriptors) is next.
2. **Stage two: integration data.** Miners, exchanges and wallets integrate on btcxtest. Publish
   measurements: transaction sizes, fees, validation time, propagation, and what had to change in
   real software.
3. **Stage three: soft-fork proposal.** Use that data to propose activation parameters for Bitcoin,
   working with the BIP 360 authors and the wider community. BTCX itself never activates anything on
   Bitcoin mainnet.
4. **BIP 361-style sunset simulation** on btcxtest, so wallets can rehearse migration deadlines.

Track 2 (lifeboat, a draft proposal; none of this is implemented yet):

1. **Shadow mode.** Mainnet nodes with Bitcoin's rules unchanged follow Bitcoin and publish signed
   UTXO-set hashes.
2. **Dormant rules** (proposed, not implemented yet): the post-quantum rule set in the same binary,
   gated by a `-forkheight` option that would be unset by default.
3. **Fork drills** on btcxtest, with results published at https://bitcoin2x.org/status/.
4. **Activation only on trigger**, at a fork height signed by an m-of-n group; operators can override.

Near-term engineering work:

- Descriptor wallet support for P2MR and post-quantum keys (`mr()` descriptors; the PSBT fields exist).
- Calibrate validation weights on more hardware, and use optimised (AVX2) ML-DSA code.
- Reproducible release builds (Guix) for Linux, macOS and Windows.

## Alternative: scheduled fork at block 1,000,000

A proposal to replace Track 2's trigger with a date, kept apart from the current plan so it can be
reviewed on its own ([plan](alternatives/scheduled-fork/plan.md),
[spec](alternatives/scheduled-fork/spec.md), [code](alternatives/scheduled-fork/README.md)).

- **The rule.** Bitcoin2x forks at Bitcoin block 1,000,000 (about early May 2027) unless Bitcoin locks in a
  post-quantum soft fork before block 995,000. Every BTC balance at block 999,999 carries over; there is
  no premine.
- **After the fork.** New outputs are P2MR with the btcxtest post-quantum rules; legacy coins are frozen
  and can be claimed by commit-delay-reveal (seed proofs later); signatures commit to the fork, so nothing
  replays in either direction; the difficulty resets, then follows ASERT.
- **Code.** A patch to `core/`, off unless a node starts with `-btcxfork=scheduled`, with unit tests and a
  regtest end-to-end test, built and tested in CI. It does not change btcxtest or the node built from
  `core/`.
- **Not decided.** Whether to adopt it at all, plus network IDs, reset difficulty, commit delay, name and
  dev fund (proposed: none). The decisions are due by 10 January 2027; nothing on the website changes
  unless it is adopted.

## Risks and open questions

- **BIP 360 is a draft.** If v0.12.1 changes (for example the depth-zero rule), BTCX follows it, which
  may invalidate existing btcxtest outputs.
- **The post-quantum opcode is BTCX's own design.** BIP 360 deliberately leaves post-quantum signatures
  to a later proposal. Competing designs (other opcodes, signature aggregation, different algorithms)
  may win.
- **Size.** A post-quantum input is about 17 (ML-DSA-44) to 35 (SLH-DSA) times larger than a Taproot
  key path input. Without a change to the witness discount, fees for them will be high on Bitcoin.
- **Vendored reference code** is not constant-time hardened for every platform, and ML-DSA-87 uses
  about 120 KB of stack for signing. Fine for a testnet, to be reviewed before any production use.
- **Name confusion.** The site and software say clearly that BTCX is not Bitcoin.

## Sources

- [BIP 360: Pay to Merkle Root](https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki) (Draft, v0.12.1)
- [BIP 341: Taproot](https://github.com/bitcoin/bips/blob/master/bip-0341.mediawiki) and [BIP 342: Tapscript](https://github.com/bitcoin/bips/blob/master/bip-0342.mediawiki)
- [BIP 94: testnet4](https://github.com/bitcoin/bips/blob/master/bip-0094.mediawiki)
- [FIPS 204: ML-DSA](https://csrc.nist.gov/pubs/fips/204/final) and [FIPS 205: SLH-DSA](https://csrc.nist.gov/pubs/fips/205/final)
- [NSA advises immediate transition to post-quantum cryptography](https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4662430/nsa-advises-immediate-transition-to-post-quantum-cryptography-to-protect-nation/) (2 December 2026)
- [BTQ deploys first working BIP 360 implementation on Bitcoin Quantum Testnet](https://crypto.news/btq-deploys-first-working-bip-360-implementation-on-bitcoin-quantum-testnet/) (crypto.news, 19 March 2026)
- [Bitcoin Core v32.1](https://github.com/bitcoin/bitcoin)

## Licence

Code MIT (Bitcoin Core and the BTCX changes). The vendored post-quantum reference code keeps its own
permissive terms (public domain / CC0 / MIT-0 / Apache 2.0, see the licence files in `core/src/pqc/`).
Site content CC BY 4.0.
