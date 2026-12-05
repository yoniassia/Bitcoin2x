# Alternative plan: scheduled fork at block 1,000,000

Status: **alternative to the current plan, not adopted.** Drafted 5 December 2026. The current plan
(Track 1 testnet, Track 2 dormant lifeboat) is in [`docs/plan-and-migration.md`](../../docs/plan-and-migration.md)
and stays in force unless the decision below is taken. Consensus details: [spec.md](spec.md). Code:
[README.md](README.md).

## Summary

**Bitcoin2x forks at Bitcoin block 1,000,000, expected around early May 2027, unless Bitcoin locks in a
post-quantum soft fork before block 995,000.** Every BTC balance carries over, with no premine. Pools,
wallets and exchanges are lined up to support the coin from day one.

Key dates: decisions locked 10 January 2027 · announcement 12 January · code freeze 1 March · final
release 15 March · deadline check at block 995,000 (about end of March) · fork at block 1,000,000 (about
early May). Block dates are estimates at about 142 blocks a day.

| Topic | Current plan (repo and site) | Alternative |
|---|---|---|
| Mainnet | Dormant lifeboat; activates only on a public trigger | Scheduled fork at block 1,000,000 |
| What triggers the fork | Evidence of key recovery, fork height signed m-of-n | A date: fork unless Bitcoin locks in a PQ soft fork before block 995,000 |
| Missed Bitcoin deadline | Undecided whether it alone can trigger | It is the trigger |
| Ledger carried over | Up to the last block before the first theft | Every balance at block 999,999 |
| Positioning | "Not a rival coin"; hope it is never needed | A post-quantum Bitcoin fork with a stand-down clause |
| Legacy coins | Freeze, unlock by proof | Same policy; commit-delay-reveal at the fork, seed proof later |
| Ecosystem support | Fork drills, signer group | Pledges from pools, wallets and exchanges; listing on day one |
| How backers earn | Not stated | Holding BTC at the fork, the first pool, services; no premine |

## What stays the same

Most of the current work carries over. Only the mainnet launch rule changes.

- **Track 1 continues:** btcxtest, BIP 360 P2MR outputs, ML-DSA and SLH-DSA signatures, and data shared
  with the BIP 360 authors.
- **Post-quantum rules:** the mainnet uses the same P2MR and signature rules as btcxtest.
- **Legacy-coin policy:** "freeze, then unlock by proof", as on the
  [Migration page](https://bitcoin2x.org/migration/).
- **Shadow mode before the fork:** nodes follow Bitcoin unchanged and publish signed UTXO-set hashes up
  to block 999,999.
- **Operator control:** nothing activates from a remote signal; operators install a signed release.
- **Stand-down:** if Bitcoin locks in its own PQ upgrade in time, Bitcoin2x reverts to the current
  dormant-lifeboat plan.

## Decisions to make by 10 January 2027

Nothing else can start in earnest until these are fixed. Each is proposed here; the team confirms or
changes it. Where the code needs a value, it uses the proposal and marks it *TBD* ([spec.md §2](spec.md#2-parameters)).

- [ ] **Adopt the alternative plan**, or keep the dormant lifeboat as the only mainnet path
- [ ] **Fork height:** proposed block 1,000,000 (in code)
- [ ] **Deadline rule:** proposed "Bitcoin mainnet reaches BIP 9 lock-in for a PQ soft fork before block
      995,000" (in code; the version bit is filled in once Bitcoin has a PQ deployment)
- [ ] **Replay protection design:** proposed fork ID in the signature hash, mandatory and two-way (in code)
- [ ] **Clean-break rule:** proposed difficulty reset plus a marker output in the fork block (in code)
- [ ] **Difficulty:** reset level (set from pledged hashrate; placeholder about 10 EH/s) and ASERT
      half-life (proposed 2 days)
- [ ] **Default signature leaf:** ML-DSA-44 default with an SLH-DSA fallback, or ML-DSA-87 (the project
      default since 4 December 2026, and what the code uses)
- [ ] **Claim paths at the fork:** proposed commit-delay-reveal at the fork, seed proof later; commit
      delay length (proposed 144 blocks); no expiry
- [ ] **Mainnet network IDs:** magic bytes, ports, address prefix
- [ ] **Dev fund:** none, or a fixed share ending at a set height (the code has none)
- [ ] **Name:** keep Bitcoin2x or rename before the announcement
- [ ] **First pool:** run it in-house, or pick a partner pool

## Engineering work

24 tasks. Everything consensus-critical has to land by 1 February 2027, so that weekly fork drills test
real code before the 1 March freeze. Status as of 5 December 2026, after the patch in this folder.

| Area | Task | Status | Due |
|---|---|---|---|
| Consensus | Mainnet parameters: fork at block 1,000,000, magic bytes, ports, address prefix | Height, deadline and stand-down done; network IDs not started | 1 Feb 2027 |
| Consensus | Clean-break rule at the fork block | Done (difficulty reset + marker), pending decision | 1 Feb 2027 |
| Consensus | Mandatory two-way replay protection | Done (fork signature hash; claim signatures are BTCX-only) | 1 Feb 2027 |
| Consensus | Difficulty reset at the fork, then ASERT | Done; reset level TBD | 1 Feb 2027 |
| Consensus | P2MR and PQ signatures active on mainnet from the fork block | Done | 1 Feb 2027 |
| Consensus | Validation weights calibrated for 2–8 kB PQ witnesses | Not started | 1 Feb 2027 |
| Consensus | Legacy-coin freeze after the fork | Done | 1 Mar 2027 |
| Consensus | Commit-delay-reveal claim path | Done (P2PKH, P2WPKH, P2SH-P2WPKH) | 1 Mar 2027 |
| Consensus | Exposed-key list, so precommitted claims of reused-address coins fail | Not started (found while implementing) | 1 Mar 2027 |
| Consensus | Zero-knowledge seed-proof claim | Not started | After the fork, target Q3 2027 |
| Consensus | Stand-down release that cancels the fork if the deadline rule is met | Done as an automatic rule; release process not started | 1 Mar 2027 |
| Wallet | PQ keys held by the wallet, not passed into the signing RPC | Not started | 1 Feb 2027 |
| Wallet | PQ key derivation from a BIP-39 seed | Not started | Spec 10 Jan · code 1 Feb 2027 |
| Wallet | `mr()` descriptors and PSBT fields for P2MR | PSBT fields done on btcxtest; descriptors not started | 15 Feb 2027 |
| Wallet | Coin-split and claim tool | RPCs done (`createclaimcommitment`, `signclaimtransaction`); tool not started | 1 Mar 2027 |
| Wallet | Qt GUI tested with P2MR | Not started | 1 Mar 2027 |
| Integration | Exchange guide v1: deposits, withdrawals, confirmations, fees for large witnesses | In progress | 12 Jan 2027 |
| Integration | getblocktemplate and Stratum tested with a reference pool | `btcx_fork_marker` in getblocktemplate done; pool test not started | 15 Feb 2027 |
| Infra | btcxtest seed nodes and DNS seeds running | Done (two seed servers) | 20 Dec 2026 |
| Infra | Explorer and faucet tested against a live node | Done ([explorer.bitcoin2x.org](https://explorer.bitcoin2x.org)) | 20 Dec 2026 |
| Infra | Reproducible (Guix) builds and signed release binaries | Not started | 15 Mar 2027 |
| Infra | Mainnet seed nodes and DNS seeds | Not started | 15 Mar 2027 |
| Testing | Weekly fork drills on btcxtest | Not started; regtest end-to-end test done | From 15 Jan 2027 |
| Security | External audit of the consensus changes | Not started | Engage by 10 Jan · report by 1 Mar 2027 |
| Security | Public bug bounty | Not started | 12 Jan 2027 |

## Website, docs and README changes

None of these are made yet. The homepage still calls BTCX a soft-fork testnet, "not a rival coin", with
"no mainnet launch planned". All site changes go live with the 12 January announcement, not before, and
only if the plan is adopted.

| Page | Change |
|---|---|
| Homepage | New hero: a post-quantum Bitcoin fork at block 1,000,000, with a stand-down clause. Countdown, two-track roadmap, "what happens to my BTC" card. Remove "not a rival coin" and "no mainnet planned" |
| Navigation | Add Plan, Fork, Migration, Status |
| /plan/ | Present the scheduled fork as the chosen path, keeping the lifeboat as the fallback if the plan is withdrawn |
| /trigger/ becomes /fork/ | Deadline rule, fork height, stand-down rule, what operators do and when |
| /migration/ | Claim timing: commit-delay-reveal at the fork, seed proof later, coins never expire; option B renamed and marked chosen |
| /lifeboat/ becomes /spec/ | Mainnet spec v1.0 with replay protection, network IDs, difficulty and test vectors |
| /status/ | Countdown to block 1,000,000, pledge tracker, fork-drill results, deadline-check result |
| /decisions/ | Log the switch to this plan, dated, with reasons |
| /faq/ | Is this an airdrop? Is this the 2017 B2X? What if Bitcoin upgrades first? Do I need to do anything? When can I claim? |
| New /disclosures/ | Team holdings, funding, no premine, any dev fund |
| New /integrate/ | One page each for pools, wallets and exchanges: what to run, what to test, deadlines |
| README | Rewrite the Track 2 section; add a mainnet section and the task tracker; flag replay risk until it lands |

## Outreach

The outreach plan (a separate document) holds the timeline, the pitch for each audience and the kit.
What the project needs to do:

- [ ] **From 15 Dec 2026, embargoed briefings:** pools that mined BCH's first blocks, the largest software
      wallets, exchanges that listed BCH in 2017
- [ ] **By 12 Jan 2027, kit:** one-pagers, spec v1.0, integration guide, pledge form, FAQ, press kit
- [ ] **12 Jan 2027, announcement:** blog post, site update, pledge tracker live
- [ ] **Jan – Apr 2027:** weekly integration calls; partners test on btcxtest only until the 15 March release
- [ ] **15 Apr 2027:** pool pledges and exchange fork policies due
- [ ] **Hardware wallets:** briefed now, support targeted after the fork (Q3 2027)

Until replay protection, PSBT support and release binaries ship in a mainnet release, invite partners to
test, not to integrate for production.

## Governance, legal, funding and communications

A scheduled fork that the team may profit from needs more transparency than a dormant lifeboat did.

- [ ] **Legal review** before 12 January 2027, covering the fork itself, any dev fund, and the
      jurisdictions of the team and partners
- [ ] **Maintainers named** on the site, with at least two release-signing keys held by different people
- [ ] **Disclosures:** team BTC holdings at the fork, funding sources, any pool the team runs
- [ ] **No premine, no founder coins**, stated in the spec and enforced in code (the patch creates no
      coins beyond the normal subsidy)
- [ ] **Dev fund decision** published with its share, end height and receiving addresses, or "none"
- [ ] **Funding for the five months:** audit, bug bounty, infrastructure, outreach; grants or sponsors,
      stated publicly
- [ ] **Security contact and incident process** live before the announcement
- [ ] **Communications plan:** embargo terms for briefings, announcement post, a single source of truth
      for dates (https://bitcoin2x.org/status/), and a rule that no one speaks for the project on price

## Risks

The two biggest are credibility and code readiness. A deadline five weeks before the fork gives Bitcoin
no realistic chance to upgrade, so the project must call this a scheduled fork. And five months is tight
for consensus code that holds real money.

| Risk | Mitigation |
|---|---|
| Seen as a cash grab or an altcoin airdrop | No premine, disclosures page, any dev fund small and time-limited |
| Undercuts Track 1's credibility with Bitcoin developers | Keep publishing BIP 360 data openly; the stand-down rule stays binding |
| Consensus bug at or after the fork | External audit, weekly drills, code freeze 1 March, bug bounty |
| Replay losses | Release nothing to mainnet operators without mandatory replay protection |
| Too little hashrate, 51% attack | Difficulty reset sized to pledges, ASERT, more confirmations at exchanges, consider merged mining |
| Exchanges refuse or come late | Brief BCH-era exchanges first; publish who has committed |
| Users claim with unsafe tools | Coins never expire; tell holders to wait for audited tools |
| Reused-address coins claimed by a quantum attacker | Exposed-key list before the fork ([spec.md §10](spec.md#10-open-items-and-known-limits)) |
| Name tied to 2017 B2X | Decide before 12 January |
| Dates slip | Fork height is fixed, so slipping means a later height: decide by 1 March whether to hold or move it |

## Sources

- [Bitcoin2x README](../../README.md): btcxtest status
- [bitcoin2x.org](https://bitcoin2x.org/), [Plan](https://bitcoin2x.org/plan/),
  [Migration](https://bitcoin2x.org/migration/), [Trigger rules](https://bitcoin2x.org/trigger/): current plan
- [CoinWarz: Bitcoin halving countdown](https://www.coinwarz.com/mining/bitcoin/halving): block height and block time used to project dates
- [BIP 360](https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki) and [BIP 361](https://bips.dev/361/)
- [aserti3-2d](https://upgradespecs.bitcoincashnode.org/2020-11-15-asert/): the difficulty algorithm used after the fork
