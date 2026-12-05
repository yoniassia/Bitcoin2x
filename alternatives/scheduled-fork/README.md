# Alternative: scheduled fork at block 1,000,000

An alternative to the current Track 2 (the dormant lifeboat): Bitcoin2x would fork from Bitcoin at block
1,000,000 unless Bitcoin locks in a post-quantum soft fork before block 995,000, carrying over every
balance at block 999,999 with no premine. **It is a proposal, not the project's plan**, and nothing here
changes the btcxtest network, the node in [`core/`](../../core/) or the website.

| File | What |
|---|---|
| [plan.md](plan.md) | The plan: dates, decisions to make by 10 January 2027, engineering tasks with their status, site changes, outreach, governance, risks |
| [spec.md](spec.md) | Consensus specification: activation and stand-down, fork block, difficulty, outputs, legacy-coin claims, replay protection |
| [btcx-scheduled-fork.patch](btcx-scheduled-fork.patch) | The implementation, as a patch to `core/` |
| [apply.sh](apply.sh) | Applies the patch to `core/` (or checks that it applies) |

## What the code does

With the patch, a node runs exactly as before unless it is started with `-btcxfork=scheduled` (mainnet)
or `-btcxforkheight=<n>` (regtest, for tests). With the fork on:

- before the fork height it follows the chain with that chain's rules unchanged (shadow mode);
- the fork block resets the difficulty and carries a marker output; ASERT adjusts the difficulty after it;
- every new output must be P2MR or `OP_RETURN`, with btcxtest's post-quantum leaf rules (ML-DSA-87 default);
- coins from before the fork are frozen, and P2PKH, P2WPKH and P2SH-P2WPKH coins can be claimed by
  commit-delay-reveal;
- P2MR signatures use a fork-specific signature hash, so transactions cannot be replayed in either direction;
- if blocks before the deadline lock in the stand-down signal, the fork is cancelled and the node stays
  on Bitcoin's rules.

New RPCs: `getbtcxforkinfo`, `createclaimcommitment`, `signclaimtransaction`. `getblocktemplate` adds
`btcx_fork_marker` for the fork block. The same rule engine can serve the lifeboat track, which needs a
fork height chosen later instead of a fixed one.

Not done yet (see [plan.md](plan.md#engineering-work)): mainnet magic bytes, ports and address prefix;
an exposed-key list for reused addresses; seed-proof claims; recalibrated validation weights; wallet
support beyond the RPCs.

## Build and test

```sh
alternatives/scheduled-fork/apply.sh          # from the repository root; patches core/ in place
cd core
cmake -B build -DBUILD_GUI=OFF && cmake --build build -j"$(nproc)"
build/bin/test_bitcoin --run_test=btcx_fork_tests
build/test/functional/feature_btcx_scheduled_fork.py
```

`apply.sh --check` only checks that the patch applies. To undo, run `git checkout core/` and delete
the new files the patch added (`git status` lists them).

The [`btcx-alt-scheduled-fork.yml`](../../.github/workflows/btcx-alt-scheduled-fork.yml) workflow
applies the patch, builds the node, and runs the unit tests, the BTCX functional tests and the upstream
tests closest to the change.

Try it on regtest:

```sh
bitcoind -regtest -daemon -btcxforkheight=200 -btcxforkclaimdelay=5
bitcoin-cli -regtest getbtcxforkinfo
```

## Updating the patch

After changing `core/` with the patch applied:

```sh
git add -N core/                              # include new files
git diff --binary -- core/ > alternatives/scheduled-fork/btcx-scheduled-fork.patch
```

The patch is against `core/` on master, so it must be refreshed when `core/` changes there; CI fails if
it no longer applies.
