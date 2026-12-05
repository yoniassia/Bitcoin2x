# Scheduled fork: consensus specification (alternative plan, draft)

Status: **alternative proposal, not adopted.** Implemented for testing as a patch to `core/`
([`btcx-scheduled-fork.patch`](btcx-scheduled-fork.patch)), off unless a node is started with
`-btcxfork=scheduled` (mainnet) or `-btcxforkheight=<n>` (regtest). Values marked *TBD* wait for the
decisions in [plan.md](plan.md#decisions-to-make-by-10-january-2027). The current plan's
[lifeboat spec](../../docs/lifeboat-mainnet-spec.md) is unchanged.

## 1. Summary

A node with the fork turned on follows Bitcoin mainnet with Bitcoin's rules unchanged ("shadow mode")
up to block `F - 1` = 999,999. From block `F` = 1,000,000 it applies the rules below, so every BTC
balance at block 999,999 carries over with no premine. If Bitcoin locks in a post-quantum soft fork
before the deadline (§3), the fork never happens and the node keeps following Bitcoin.

## 2. Parameters

| Parameter | Mainnet (`-btcxfork=scheduled`) | Regtest (`-btcxforkheight=<n>`) |
|---|---|---|
| Fork height `F` (first block with the new rules) | 1,000,000 | `n` |
| Ledger carried over | every unspent output at height `F - 1` | same |
| Stand-down deadline | 995,000 | `n - 10` (`-btcxforkdeadline`) |
| Stand-down bit | *TBD*: the version bit of a Bitcoin post-quantum soft fork, once one is proposed | `-btcxforkstanddownbit` |
| Stand-down window / threshold | 2016 / 1815 (BIP 9) | 144 / 108 |
| Stand-down counting starts at | 983,808 (first window after the 12 January 2027 announcement, estimate) | 0 |
| Difficulty of block `F` (`reset_bits`) | `0x1800c97c` (about 10 EH/s), *TBD* from pool pledges | `0x207fffff` |
| ASERT half-life | 172,800 s (2 days) | regtest does not retarget |
| Claim commit delay `D` | 144 blocks, *TBD* | 10 (`-btcxforkclaimdelay`) |
| Magic bytes, ports, address prefix | *TBD* (Bitcoin's until the decision; see §9) | regtest's |

The regtest options are test-only (`-help-debug`). There is no remote switch: an operator turns the
fork on by starting a signed release with the option.

## 3. Activation and stand-down

The fork rules apply to a block at height `h` if and only if `h >= F` and the chain has not stood down.

The chain has stood down if any signalling window `[k·W, (k+1)·W - 1]` that starts at or after the
counting start and ends before `min(deadline, F)` has at least `threshold` blocks whose `nVersion` has
top bits `001` and the stand-down bit set (BIP 9 lock-in). This only reads block headers, so every node
reaches the same answer. A stood-down node keeps Bitcoin's rules at every height.

Until the stand-down bit is fixed, the rule cannot fire; cancelling then needs a stand-down release
(one that ships without `-btcxfork=scheduled`), as the plan says.

## 4. The fork block

Block `F` must:

1. have `nBits = reset_bits`. Bitcoin requires its own retargeted value, so Bitcoin nodes reject the
   block (`bad-diffbits`) and BTCX nodes reject Bitcoin's block `F`. This is the clean break; it holds
   on mainnet because the reset difficulty is far from Bitcoin's (see §10 for regtest);
2. contain in its coinbase an output with `scriptPubKey` = `OP_RETURN <"BTCX scheduled fork">`
   (hex `6a1342544358207363686564756c656420666f726b`), so the fork block identifies itself
   (`bad-btcx-fork-marker`).

`getblocktemplate` returns the marker as `btcx_fork_marker` when the next block is `F`; the node's own
miner adds it.

## 5. Difficulty

- Block `F`: `reset_bits`.
- Blocks after `F`: ASERT (aserti3-2d, as used by Bitcoin Cash since 2020), anchored on block `F`:
  `target = anchor_target · 2^((t - t_anchor_parent - 600·(Δh + 1)) / half_life)`, with `Δh` the height
  above the anchor, the same fixed-point cubic approximation and clamping to the proof-of-work limit.
- Header pre-sync accepts any difficulty transition from height `F` on.

## 6. Outputs

From block `F`, every output of every transaction, coinbase included, must be P2MR (witness v2,
32-byte program, BIP 360) or start with `OP_RETURN` (`bad-txns-btcx-output-type`). P2MR spend rules and
the post-quantum leaf `0xc2` (with the 1-byte algorithm ID, ML-DSA-87 by default) are exactly those of
btcxtest ([`docs/btcx-pq-leaf.md`](../../docs/btcx-pq-leaf.md)).

## 7. Legacy coins: freeze and commit-delay-reveal claims

Every output created before block `F` is frozen (`bad-txns-btcx-legacy-frozen`). A legacy output
locked to a single hashed key can be claimed in two steps:

| Legacy output | Claimable |
|---|---|
| P2PKH (compressed or uncompressed key), P2WPKH, P2SH-P2WPKH | Yes |
| P2PK, bare multisig, P2SH and P2WSH scripts, P2TR | No: stays frozen (the seed-proof path, planned for later, is the route for HD wallets) |

**Commit.** Any transaction after the fork creates a commitment output `OP_2 <C>` (a P2MR-shaped
output; any amount at or above dust, which the reveal spends back), where

```
outputs_hash = TaggedHash("BTCX/ClaimOutputs", ser(vector<CTxOut> of the reveal))
C            = TaggedHash("BTCX/ClaimCommit", ser(legacy outpoint) || pubkey bytes || outputs_hash)
```

`TaggedHash` is BIP 340's single-SHA256 tagged hash. The commitment reveals neither the key nor the
coin, and many commitments can share one funding transaction, so a service can pay for them.

**Reveal.** After the commitment output has at least `D` confirmations
(`spend_height - commitment_height >= D`), a transaction spends the legacy coin and the commitment output
together. Its outputs must be exactly those committed to. The legacy input has an empty `scriptSig` and
the witness `[sig, pubkey, commitment_index]`:

- `commitment_index`: 4 bytes, little-endian, the index of the commitment input in the same transaction;
- `pubkey`: must match the legacy output's key hash (§ table); compressed for the segwit types;
- `sig`: DER ECDSA (no sighash byte) by that key over

```
TaggedHash("BTCX/ClaimSighash", version || nLockTime || SHA256(all prevouts) || SHA256(all nSequence)
                                 || outputs_hash || legacy_index || commitment_index)
```

Each commitment input serves one claim; it must have been created at or after `F`. The claim rules
validate both inputs, so neither runs a script. Errors: `bad-txns-btcx-claim-index`,
`-claim-commitment`, `-claim-premature`, `-claim-key`, `-claim-sig`.

Why it is safe against a quantum attacker who sees the reveal: the commitment binds the public key, so
only someone who knew the key before the reveal could have made a buried commitment for it. The
signature is over a BTCX-only message, so it cannot be replayed on Bitcoin.

## 8. Replay protection

- From block `F`, P2MR signature hashes are BIP 341/342's with the tag `"BTCX/ForkSighash"` in place of
  `"TapSighash"`. A P2MR spend signed for Bitcoin (or btcxtest) is invalid on the fork, and a fork spend is
  invalid elsewhere.
- Legacy coins can only move by claim, whose signature and witness shape Bitcoin rejects, and whose
  commitment input does not exist on Bitcoin.

This makes replay protection mandatory and two-way. The node keys its script-execution cache apart for
results under the fork's signature hash, so results cached before the fork are not reused after it.

## 9. Node behaviour

- **Mempool.** When the next block is `F`, the mempool is emptied: transactions accepted under
  Bitcoin's rules cannot go into the fork block. After that, the mempool applies §6–8.
- **Mining.** The miner adds the marker to block `F`; block templates use an `OP_RETURN` placeholder
  for the coinbase output after the fork (template clients build their own).
- **RPCs.** `getbtcxforkinfo` (state, heights, stand-down status), `createclaimcommitment`,
  `signclaimtransaction`. `signp2mrtransaction` and the `p2mr*psbt` RPCs use the fork's signature hash
  automatically when the next block is past the fork.
- **Peers.** Bitcoin's blocks at `F` and later fail validation, so peers on Bitcoin's chain are
  disconnected as for any invalid chain. Separate magic bytes, ports, DNS seeds and an address prefix
  (instead of `bc1z...`) are a decision still to make; until then, operators connect fork peers with
  `-addnode`.

## 10. Open items and known limits

- **Exposed keys.** A coin whose public key appeared on chain before the fork (address reuse) can be
  precommitted by anyone who knows that key, so a quantum attacker could claim it first. The plan's
  policy is to keep such coins frozen; the node needs a consensus list of exposed keys built in shadow
  mode up to block `F - 1` (for example a committed hash set). Not implemented.
- **Seed-proof claims** (zero-knowledge proof of a BIP 32 seed) for HD wallets: not implemented, target
  Q3 2027.
- **Funding the first commitments.** Only coinbase outputs exist right after the fork and they mature
  after 100 blocks, so the first claims need a miner or service to fund commitment outputs (they can sit
  in a coinbase).
- **Validation weights and block weight** for 2 to 8 kB post-quantum witnesses: unchanged from btcxtest,
  to be calibrated.
- **Regtest clean break.** Regtest's reset difficulty equals its normal one, so only the marker
  separates the chains there; the end-to-end test checks that a block without the marker is rejected.
- **Network IDs, dev fund, name**: decisions, see [plan.md](plan.md).

## 11. Tests

- Unit: `src/test/btcx_fork_tests.cpp` (ASERT, mainnet defaults, stand-down windows, fork difficulty,
  output rule, every claim failure path).
- End to end: `test/functional/feature_btcx_scheduled_fork.py` (mempool flush, fork block marker and
  outputs, freeze, replay protection, claims for all three key types, stand-down).
