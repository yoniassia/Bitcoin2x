# Lifeboat mainnet spec (draft, dormant)

Status: **draft proposal, not implemented, not running.** Published early so it can be reviewed before it
could ever matter. Background: [plan-and-migration.md](plan-and-migration.md) and https://bitcoin2x.org/lifeboat/.

The lifeboat mainnet is track 2 of the Bitcoin2x plan (migration option C). It follows Bitcoin with Bitcoin's
rules unchanged and forks only if the trigger in [§5](#5-trigger) fires. If Bitcoin migrates to post-quantum
signatures in time, it is never launched.

## 1. Code base and modes

| Mode | Behaviour |
|---|---|
| Shadow (default) | Bitcoin Core with Bitcoin's consensus unchanged. Follows the real Bitcoin chain, keeps a full archive, publishes signed UTXO-set hashes (`gettxoutsetinfo hash_serialized_3`) at regular heights. |
| Forked | Activated only when `-forkheight=<H>` is set (from a signed trigger release, or by the operator). Consensus identical to Bitcoin for heights `<= H`; lifeboat rules from `H+1`. |

`-forkheight` is unset by default. No remote signal can set it.

## 2. Consensus from height H+1

| Area | Rule |
|---|---|
| Fork-block marker | Block `H+1` must break a Bitcoin rule so the chains cannot re-merge. Proposal: a coinbase output with a fixed marker script that Bitcoin treats as invalid (exact construction TBD; must be invalid under Bitcoin consensus, not just policy). |
| Replay protection | A fork ID is committed in every signature hash (new sighash domain tag for P2MR leaves). |
| Outputs | New outputs must be P2MR (SegWit v2, BIP 360). Other output types are invalid. |
| Signatures | ML-DSA-87 default leaf (the project-wide default, as on the testnet); ML-DSA-44 allowed; SLH-DSA-SHA2-128s fallback leaf. Keys carry a one-byte algorithm ID, as on the testnet. ECDSA and Schnorr are invalid for spending. |
| Legacy coins | Every output created at or before `H` is frozen. Unlock paths in §3. |
| Difficulty | One-time reset at `H+1`, then per-block ASERT (parameters TBD from fork drills). |
| Block weight | Re-sized for post-quantum signatures (about 2.4 KB ML-DSA-44 to 7.9 KB SLH-DSA-128s per signature, vs 64 B Schnorr). Value TBD from testnet data. |

## 3. Legacy-coin unlock paths

| Output | Unlock |
|---|---|
| HD wallet coins | Zero-knowledge proof of knowledge of the BIP 39 seed or a hardened parent key that derives the output's key. |
| Hash-only outputs whose key was never revealed (unspent P2PKH, P2WPKH) | Commit-delay-reveal: commit to (outpoint, new P2MR destination) under a post-quantum key; after D blocks, reveal the legacy key and signature. D is an open question. |
| Outputs with an on-chain public key (P2PK, reused addresses, P2TR) and no seed proof | Remain frozen. An estimate of the BTC amount will be published. |

Open: whether frozen coins ever expire.

## 4. Network

New magic bytes, default port, DNS seeds and bech32 HRP (all TBD and distinct from Bitcoin and BTCX testnet).
After `H`, nodes disconnect peers that follow the Bitcoin chain.

## 5. Trigger

Conditions (any one, confirmed publicly): verifiable recovery of a secp256k1 private key from its public
key; long-dormant exposed-key coins moving in a pattern only key recovery explains; or (open question)
Bitcoin missing a published post-quantum deadline while credible estimates put a CRQC within reach.

Fork height: the block before the first block containing a transaction attributed to key recovery, by a
published, re-runnable method. An m-of-n independent signer group signs `(H, UTXO-set hash at H)`. Public
notice precedes activation. Operators can always override with their own `-forkheight` (or refuse).

## 6. Fork drills (testnet)

1. Stage an "attack" on the BTCX testnet. 2. Apply the fork-block method; all drill nodes must agree on `H` and
the UTXO-set hash. 3. Roll back past the stolen blocks and activate. 4. Check marker block, replay protection,
peer separation, legacy freeze. 5. Mine through the difficulty reset and exercise both unlock paths. Results
are published at https://bitcoin2x.org/status/.

## 7. Test vectors

To be added under `docs/vectors/lifeboat/` as the implementation lands: marker block, sighash with fork ID,
commit-delay-reveal transactions, seed-proof verification.
