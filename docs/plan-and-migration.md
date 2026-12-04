# Bitcoin2x plan and migration proposal

Adopted 2026-12-04 (author: Yoni Assia). The website presents this plan at https://bitcoin2x.org/plan/,
/migration/, /lifeboat/, /trigger/, /status/ and /decisions/. Changes to the plan go through a pull request
to this file and an entry in the decision log (website/src/pages/decisions.html).

Status (2026-12-04): track 1 (the testnet) is running. Track 2 (the lifeboat mainnet) is a plan and a
[draft spec](lifeboat-mainnet-spec.md) only: it is not implemented and not running.

## Summary
Bitcoin2x should present itself as two tracks: a testnet that helps Bitcoin upgrade itself, and a dormant "lifeboat" mainnet that carries Bitcoin's full ledger forward only if Bitcoin fails to migrate before quantum attacks start.

Top changes:
1. Rewrite the mission on the homepage to name both tracks and say plainly that the mainnet is a hard fork that inherits Bitcoin's ledger.
2. Add a Migration page comparing the five options and marking the chosen one, with reasons.
3. Publish a legacy-coin policy: what happens to coins with exposed keys, unexposed keys and HD wallets.
4. Publish the trigger rules: what counts as "Bitcoin is broken", who calls it, how the fork block is chosen.
5. Publish the mainnet spec now, even while dormant: network IDs, replay protection, difficulty, signatures.
6. Fix the naming and look: address the 2017 "Bitcoin2X" history and stop reusing the bitcoin.org design.

## The positioning gap
| Topic | Site now | Plan needs |
|---|---|---|
| Mission | First stage of a proposed quantum-resistant Bitcoin soft fork | Help Bitcoin upgrade, and keep a ready replacement if it can't |
| Roadmap | Testnet, then data, then soft-fork proposal | Add a mainnet-ready track that stays dormant until a trigger |
| How BTCX splits | Not explained | Hard fork at a chosen block, inheriting every balance up to it |
| Replay protection, ledger snapshot | Not mentioned | Specified and published |
| Mainnet | "No mainnet launch is planned" | Mainnet built and tested now, launched only on trigger |

Naming: "Bitcoin2X"/B2X was SegWit2x, cancelled Nov 2017; copycat B2X coins followed. FAQ should address it head-on, or consider a rename before mainnet.
Look: design adapted from bitcoin.org + Bitcoin name risks looking official. A distinct visual identity makes independence believable.

## Migration options (Migration page shows this table; A and C chosen)
| Option | How it works | Ledger kept? | Strength | Weakness | Bitcoin2x role |
|---|---|---|---|---|---|
| A. Soft fork on Bitcoin (chosen, track 1) | Bitcoin activates PQ output type (BIP 360) and later sunsets legacy sigs (BIP 361) | Yes, it is Bitcoin | No split; best outcome | Needs Bitcoin-wide agreement, may come too late | Testnet, integration data, test vectors |
| B. Pre-emptive hard fork now | Copy balances today, launch PQ chain at once | Up to fork block | Safe before any attack | Competes with BTC; reads as airdrop; splits value early | Rejected |
| C. Triggered lifeboat fork (chosen, track 2) | Node follows Bitcoin as-is; dormant PQ rules switch on at a fork block chosen once an attack is evident | Up to last good block | Full history and every honest balance, no early split | Needs credible, decentralised trigger | Build, test, keep ready |
| D. New chain with balance claims | Fresh genesis; holders claim with ownership proof | Snapshot only | Clean design | No running continuity; claims complex | Fallback if C can't sync |
| E. New chain, no history | Plain new PQ coin | No | Simplest | Loses the point | Rejected |

## Chosen path: two tracks
Run A and C together. If Bitcoin upgrades in time, the lifeboat is never launched, and that counts as success. Site line: "We hope Bitcoin never needs Bitcoin2x mainnet."

Track 1 (A): keep testnet work (BIP 360 P2MR, ML-DSA, SLH-DSA, published measurements). Add a BIP 361-style sunset simulation on testnet so wallets can rehearse migration deadlines.

Track 2 (C), the lifeboat:
1. Shadow mode: mainnet nodes run Bitcoin's rules unchanged, follow real Bitcoin, keep full archive, publish signed UTXO-set hashes at regular heights.
2. Dormant rules: PQ rule set ships in same binary, off; gated by a fork height set only when the trigger fires.
3. Fork drills: testnet regularly runs the switch end to end (pick height, roll back past "stolen" blocks, activate, mine). Publish results.
4. Activation: on trigger, nodes switch at published fork height; balances up to that block carry over under the legacy-coin policy.
Why C not B: a fork now competes with BTC and splits value before need; a dormant fork costs nothing until needed and keeps more honest history.

## Legacy-coin policy
On the lifeboat chain, no coin may move with ECDSA/Schnorr after the fork block. Inherited coins unlock only through a quantum-safe proof.
| Policy | What happens | Verdict |
|---|---|---|
| Keep legacy sigs valid | Coins move as on Bitcoin | Rejected: attacker steals again |
| Freeze everything forever | No legacy coin moves | Rejected: punishes honest holders |
| Freeze, then unlock by proof | Locked until owner proves ownership quantum-safely | **Chosen** |
| Reassign or burn frozen | Unclaimed to fund or destroyed | Rejected: changes ownership by fiat |
Unlock paths:
- HD wallets: zero-knowledge proof of BIP-39 seed or hardened parent key (rescue route BIP 361 leaves open).
- Hash-only outputs with key never revealed (unspent P2PKH, P2WPKH): commit-delay-reveal.
- Outputs with pubkey already on-chain (early P2PK, reused addresses, Taproot) with no seed proof: stay frozen; say so openly and estimate how much BTC.
Open question: commit delay length; whether frozen coins ever expire.

## Trigger and governance
Trigger conditions (any one, confirmed publicly):
- Public, verifiable recovery of a secp256k1 private key from its public key.
- Long-dormant exposed-key coins (e.g. early P2PK) moved in a pattern only key recovery explains.
- Bitcoin hasn't activated PQ migration by a published deadline, and credible estimates put a CRQC within reach.
Choosing the fork block: 1) find first block with a tx attributed to key recovery; 2) fork height = block before it, by a published re-runnable method; 3) several independent maintainers sign fork height + UTXO-set hash; 4) public notice before activation.
Who decides: pre-announced independent m-of-n signer group. Node operators can always override with their own flag. Software never activates from a remote signal alone.

## Mainnet spec to publish (spec page with test vectors)
| Area | Proposal |
|---|---|
| Code base | Bitcoin Core fork; identical consensus before fork height |
| Activation | `-forkheight` set from signed trigger release; off by default |
| Fork-block marker | First block must break a Bitcoin rule (e.g. coinbase marker) so chains can't re-merge |
| Replay protection | Fork ID in sighash (matters if Bitcoin later adopts same P2MR rules) |
| Network | New magic bytes, port, DNS seeds, address prefix; disconnect Bitcoin-chain peers after fork |
| Difficulty | One-time reset at fork, then per-block ASERT |
| Outputs/sigs | P2MR only; ML-DSA-87 default leaf (one default project-wide, decided 2026-12-04; was ML-DSA-44), SLH-DSA fallback leaf |
| Block size | Re-sized for PQ sigs (~2.4 KB ML-DSA-44 to ~7.9 KB SLH-DSA-128s vs 64 B Schnorr) |
| Legacy coins | Frozen; unlock by seed proof or commit-delay-reveal |

## Site changes
Navigation: Plan · Migration · Testnet · Lifeboat mainnet · Developers · Status · FAQ.
| Page | Status | Holds |
|---|---|---|
| /plan/ | New | Two tracks, roadmap diagram, "we hope mainnet is never needed" |
| /migration/ | New | Options A–E with choice marked; legacy-coin policy; what holders should do now |
| /lifeboat/ | New | Shadow mode, dormant rules, mainnet spec, fork drills |
| /trigger/ | New | Trigger conditions, fork-block method, signer group, override flag |
| /status/ | New | Testnet height, last fork drill, BIP 360/361 status on Bitcoin, latest signed UTXO hash |
| /decisions/ | New | Dated log of each design choice and why |
| /how-it-works/ | Update | How BTCX splits from Bitcoin, replay protection |
| /faq/ | Update | Is this an airdrop? Is this the 2017 B2X? What happens to my BTC? Who can trigger mainnet? |
Homepage copy: "**A lifeboat for Bitcoin's ledger.** Bitcoin2x helps Bitcoin move to post-quantum signatures. If quantum attacks arrive first, it carries every honest balance forward on a quantum-safe chain. [Read the plan] [Try the testnet]"
Then three cards: Track 1: Upgrade Bitcoin (testnet, BIP 360) · Track 2: Lifeboat (dormant mainnet, trigger rules) · Your coins (what to do now, what happens at a fork).
Keep warnings, add: there are no BTCX tokens for sale, and no one from the project will ever ask for your seed.

## Roadmap
Both tracks run in parallel; a trigger gate separates lifeboat activation. If Bitcoin's own soft fork lands first, the lifeboat stays dormant for good.

## Risks
| Risk | Mitigation |
|---|---|
| Seen as airdrop/scam | No pre-sale, no premine, no token before trigger; say so on every page |
| Name confused with 2017 B2X | FAQ now; consider rename before mainnet |
| Trigger looks centralised | m-of-n independent signers, published method, operator override |
| Freezing contested | Show options openly; freeze only what can't be proven safely |
| No miners/exchanges at launch | Line up pledges; per-block difficulty |
| PQ sigs shrink throughput | Publish measured sizes; set block weight from data |
| Legal treatment of inherited coin | Legal advice before any mainnet launch |
Open questions: commit delay length; signer group size/threshold; whether a Bitcoin PQ deadline alone can trigger; rename before mainnet or keep Bitcoin2x.

## Sources
bitcoin2x.org; BIP 360 https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki; BIP 361 https://bips.dev/361/ (draft); Jameson Lopp, A Post Quantum Migration Proposal https://groups.google.com/g/bitcoindev/c/uEaf4bj07rE (July 2025); github.com/yoniassia/Bitcoin2x; PQ sizes from FIPS 204/205 (approximate).
