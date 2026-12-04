# Changes to Bitcoin Core

`core/` is Bitcoin Core **v32.1** (upstream commit
[`f0de87f0`](https://github.com/bitcoin/bitcoin/tree/f0de87f040621468b956f01f526a43a010310501))
plus the five patches in this folder, one per area, so the consensus change can be read on its own. Nothing else differs: CI applies the patches to upstream
v32.1 as fetched from GitHub and checks that the result is identical to `core/`, byte for byte.

| Patch | What | Size |
|---|---|---|
| [`0001-btcx-post-quantum-library.patch`](0001-btcx-post-quantum-library.patch) | Adds `src/pqc/`: the post-quantum signature library. New files only. | 63 new files (7,704 lines) |
| [`0002-btcx-consensus.patch`](0002-btcx-consensus.patch) | Consensus: BIP 360 P2MR, the post-quantum leaf `0xc2`, policy and the `p2mr` deployment. | 11 upstream files changed (+329, -14) |
| [`0003-btcx-chain.patch`](0003-btcx-chain.patch) | The btcxtest signet: chain parameters, chain name, GUI strings, the signet miner. | 13 upstream files changed (+94, -4) |
| [`0004-btcx-rpc-wallet.patch`](0004-btcx-rpc-wallet.patch) | Output type `witness_v2_p2mr`, the `btcx` RPCs (raw and PSBT signing), wallet `switch` cases. | 11 upstream files changed (+25, -1), 1 new file (879 lines) |
| [`0005-btcx-build-tests.patch`](0005-btcx-build-tests.patch) | Build files, benches, unit and functional tests. | 15 upstream files changed (+45, -7), 6 new files (1,593 lines) |

Most of the change is new code and tests. Edits to upstream files are mostly one-line additions to
`switch` statements and lists that must name the new chain, output type or deployment.

## Apply them yourself

```sh
git clone --depth 1 --branch v32.1 https://github.com/bitcoin/bitcoin
cd bitcoin
git apply /path/to/Bitcoin2x/patches/0*.patch    # in order; or patch -p1 < each file
```

## Keep them current

After changing anything in `core/`, stage it and regenerate the patches:

```sh
git add core/
contrib/make-core-patch.sh            # rewrites patches/*.patch
contrib/make-core-patch.sh --check    # what CI runs
```

`--check` fails if a patch is out of date, if upstream v32.1 plus the patches is not exactly
`core/`, or if a changed file is missing from the tables below.

## What is not changed

The changes are kept to what the soft fork, the test network and its RPCs need:

- **Names.** Binaries (`bitcoind`, `bitcoin-cli`, ...), `bitcoin.conf`, the data directory
  (`~/.bitcoin`, with btcxtest data in `~/.bitcoin/btcxtest/`) and the client name stay
  Bitcoin Core's.
- **Documentation and tools** live outside `core/`, in [`docs/`](../docs/) and
  [`contrib/`](../contrib/).
- **Behaviour on Bitcoin's own networks.** On mainnet, testnet3, testnet4 and signet the
  `p2mr` deployment is never active, so validation and relay are those of Bitcoin Core v32.1.
- **Upstream tests.** They all run, and only the few listed below are adjusted, because a
  32-byte witness version 2 output now means P2MR or because they list every deployment, error
  message or RPC category.

## 0001: post-quantum library (`src/pqc/`)

| Files | Origin |
|---|---|
| `src/pqc/pqc.h`, `src/pqc/pqc.cpp`, `src/pqc/pqc_internal.h` | Written for BTCX: key generation from a seed, signing and verification for ML-DSA-44, ML-DSA-87 and SLH-DSA-SHA2-128s, and their one-byte algorithm IDs |
| `src/pqc/mldsa/`, `src/pqc/slhdsa/` | Reference implementations (pq-crystals Dilithium and SPHINCS+), taken as [libbitcoinpqc](https://github.com/cryptoquick/libbitcoinpqc) vendors them. The few changes (FIPS 205 bit order, symbol prefixes so nothing clashes with other code) and the licences are listed in `src/pqc/README.md` |
| `src/pqc/test/acvp_vectors.h` | NIST ACVP test vectors, used by `pqc_tests` |
| `src/pqc/CMakeLists.txt`, `src/pqc/README.md`, `src/pqc/LICENSE.libbitcoinpqc` | Build, provenance and licence |

## 0002: consensus, P2MR and the post-quantum leaf

| File | Change |
|---|---|
| `src/script/interpreter.cpp` | P2MR spend rules (witness v2, 32-byte Merkle root, control block `1 + 32m`, no key path, annex), the `0xc2` leaf with `OP_CHECKSIGPQ` / `OP_CHECKSIGPQVERIFY`, validation weight for post-quantum checks. Tapscript rules apply to `0xc2` leaves through `IsTapscriptSigVersion`. |
| `src/script/interpreter.h` | `SCRIPT_VERIFY_P2MR` flag, `SigVersion::P2MR_PQ`, P2MR constants, `CheckPQSignature` in the signature checkers, `ComputeP2MRMerkleRoot` |
| `src/script/script.h`, `src/script/script.cpp` | Opcodes `OP_CHECKSIGPQ` (0xbb) and `OP_CHECKSIGPQVERIFY` (0xbc), defined only in `0xc2` leaves, and their validation weights |
| `src/script/script_error.h`, `src/script/script_error.cpp` | Seven new script errors for P2MR and post-quantum signatures |
| `src/consensus/params.h` | Buried deployment `DEPLOYMENT_P2MR` and its height |
| `src/deploymentinfo.cpp` | The deployment's name, `p2mr` |
| `src/validation.cpp` | Enforce `SCRIPT_VERIFY_P2MR` in blocks once `p2mr` is active; before that, P2MR spends stay non-standard in the mempool |
| `src/policy/policy.h` | `SCRIPT_VERIFY_P2MR` added to the mandatory flags, so a failing P2MR spend is a consensus failure |
| `src/policy/policy.cpp` | Standardness for P2MR witnesses: no annex, stack item limits per leaf version |

## 0003: the btcxtest signet

| File | Change |
|---|---|
| `src/kernel/chainparams.cpp` | `CBTCXTestParams`, a signet (BIP 325) with its own genesis block and a 1-of-2 block-signing challenge, P2MR active from height 1, magic `f3b758d2`, port 19777, prefix `tbtcx`, DNS seeds. Regtest activates `p2mr` at height 0. |
| `src/kernel/chainparams.h`, `src/chainparams.cpp` | `CChainParams::BTCXTest()` and its construction from options |
| `src/chainparamsbase.cpp` | The `-btcxtest` option, the `btcxtest` data subdirectory and the default RPC port |
| `src/util/chaintype.h`, `src/util/chaintype.cpp` | `ChainType::BTCXTEST` and its name `btcxtest` |
| `src/common/args.cpp` | Accept `-btcxtest` and a `[btcxtest]` config section |
| `src/bitcoin-cli.cpp` | Chain name in `-netinfo` output |
| `contrib/signet/miner` | Do not add `-signet` when the `--cli` command already names a chain, so it mines btcxtest |
| `src/qt/guiconstants.h`, `src/qt/guiutil.cpp`, `src/qt/networkstyle.cpp` | GUI application name, example address and colour for btcxtest |
| `src/rpc/mining.cpp` | `getblocktemplate` requires the `signet` rule on btcxtest too |

## 0004: output type, RPC and wallet

| File | Change |
|---|---|
| `src/script/solver.h`, `src/script/solver.cpp` | Output type `WITNESS_V2_P2MR` (`witness_v2_p2mr`) for 32-byte witness v2 programs |
| `src/addresstype.cpp` | P2MR outputs decode to a witness v2 address, as before |
| `src/script/sign.cpp` | The generic signer does not sign P2MR inputs (use `signp2mrtransaction` or the `p2mr*psbt` RPCs) |
| `src/rpc/btcx.cpp` | New RPCs `pqkeygen`, `createp2mraddress`, `signp2mrtransaction`, and the PSBT roles `p2mrupdatepsbt`, `p2mrsignpsbt`, `p2mrfinalizepsbt` (category `btcx`) |
| `src/rpc/register.h`, `src/rpc/client.cpp` | Register the RPCs and their JSON arguments |
| `src/rpc/blockchain.cpp` | `getdeploymentinfo` lists `p2mr`; `getblockchaininfo` shows `signet_challenge` for btcxtest too |
| `src/rpc/rawtransaction.cpp` | `decodescript` does not offer P2SH or P2WSH wrapping of a P2MR script |
| `src/wallet/spend.cpp`, `src/wallet/scriptpubkeyman.cpp`, `src/wallet/feebumper.h` | `switch` cases for the new output type and sigversion |

## 0005: build and tests

### Build

| File | Change |
|---|---|
| `src/bench/pqc_verify.cpp`, `src/bench/CMakeLists.txt` | New: post-quantum verify and sign benches next to a BIP 340 verify, the basis of the validation weights |
| `src/CMakeLists.txt` | Build `src/pqc/`, link it into consensus code, compile `rpc/btcx.cpp` |
| `src/kernel/CMakeLists.txt` | Link the post-quantum objects into `libbitcoinkernel` |

### Tests

| File | Change |
|---|---|
| `src/test/p2mr_tests.cpp`, `src/test/data/p2mr_construction.json` | New: all 7 official BIP 360 construction vectors (the JSON is copied from the BIPs repository), every P2MR spend rule, depth-zero trees, post-quantum spends and their errors |
| `src/test/pqc_tests.cpp` | New: NIST ACVP vectors and key derivation for the three algorithms |
| `test/functional/feature_btcx_p2mr.py` | New: end to end post-quantum spends with every algorithm, mixed trees, every failure path, and the soft-fork behaviour (an old node accepts a block an upgraded node rejects) |
| `test/functional/feature_btcx_chain.py` | New: btcxtest genesis, signet challenge, P2MR from height 1, and that unsigned blocks are not mined |
| `src/test/CMakeLists.txt`, `test/functional/test_runner.py` | Register the new tests |
| `test/functional/test_framework/script.py` | The two new opcodes for the Python test framework |
| `src/test/script_tests.cpp` | Names of the new script errors |
| `src/test/transaction_tests.cpp` | A 32-byte witness v2 program is now `WITNESS_V2_P2MR` |
| `src/test/argsman_tests.cpp` | Expected hash of the chain-merge results, which include the new `-btcxtest` error text |
| `test/functional/p2p_segwit.py`, `test/functional/feature_taproot.py` | A 32-byte witness v2 program is now P2MR, not an unknown witness version: `p2p_segwit.py` uses a 33-byte one instead, and `feature_taproot.py` skips that case (P2MR is covered by `feature_btcx_p2mr.py`) |
| `test/functional/rpc_blockchain.py` | `getdeploymentinfo` now lists `p2mr` and the `P2MR` script flag |
| `test/functional/rpc_help.py` | The new RPC category `Btcx` |
| `test/lint/lint_ignore_dirs.py`, `test/lint/test_runner/src/util.rs` | Skip the vendored reference code in `src/pqc/mldsa/` and `src/pqc/slhdsa/`, as for other vendored code |
