## Abstract

A small Bitcoin Lightning payment in front of a protected action gives automated abuse a cost that grows with every attempt. Software agents can create accounts, posts, logins and API calls for almost nothing. A gate that asks for a few sats per action, and more when traffic looks hostile, removes that advantage while free quotas keep ordinary users from paying.

At $49,105 per bitcoin, one million actions priced at 10 sats cost an attacker about $4,900. That is far above the published break-even for bulk spam and above what CAPTCHA-solving services charge. It is not enough to stop a targeted account takeover, and this paper sets out where the line falls.

Bitcoin’s proof-of-work matters to the design in a specific way. An attacker pays the market price of a sat, not its energy. What the energy secures is the unit itself: nobody, including the attacker, the platform or an issuer, can create sats to get past the gate, and stolen computers cannot mine them in useful amounts. Buying sats at scale can also leave a trail on the public blockchain or in an exchange’s records, which adds to an attacker’s risk.

The paper contributes a gate design, a break-even model with current prices, a rule for sizing free quotas, and a threat model that includes attacks on the gate.

## The problem: abuse at near-zero marginal cost

Automated traffic is now the majority of the web, and the software behind it is getting better at passing for people. Thales’ [2026 Bad Bot Report](https://cpl.thalesgroup.com/about-us/newsroom/ai-driven-bot-attacks-surged-according-to-bad-bot-report) puts bots at more than 53% of web traffic in 2025. It counts a 12.5-fold rise in AI-driven bot attacks over the year before, and finds that 27% of bot attacks target APIs. Financial services took 46% of account takeover incidents.

The usual defenses are rules that an agent can study. Each one also has a market price for getting around it:

- **CAPTCHAs** are solved by paid services. 2Captcha’s listed price for reCAPTCHA v2 is [about $2.99 per 1,000](https://aimultiple.com/captcha-solving-services), or 0.3 cents each.
- **Phone verification** is rented by the number. The Cambridge Online Trust and Safety Index found an [average of $0.26 per SMS verification in the US and $0.10 in the UK](https://www.cam.ac.uk/stories/price-bot-army-global-index) between July 2024 and July 2025.
- **Rate limits** apply per address or per account, so a botnet spreads its requests across many of both.

These defenses already work as prices. They are poor ones: the money goes to the people selling the bypass, the defender cannot raise the price during an attack, and real users pay in time and frustration. The proposal here is to charge the price openly, in a form the defender controls.

## Why Bitcoin, and why Lightning

### What energy anchoring does

Proof-of-work makes the sat a unit that software cannot create. Every new bitcoin has to be mined, and mining consumes electricity outside the digital system. At today’s difficulty, one of the most efficient machines on sale needs [about 430,000 kWh per bitcoin](https://www.coinwarz.com/how-much-does-it-cost-to-mine-bitcoin), or 4.3 watt-hours per sat. At $0.05 to $0.10 per kWh, that is $21,500 to $43,000 of electricity for a coin that trades near [$49,105](https://www.cryptotimes.io/2027/01/01/bitcoin-enters-2027-near-49k-cryptoquant-projects-99k-price-with-post-quantum-caveat/).

Three properties follow, and the gate relies on all of them:

1. **No one can issue their way through.** An attacker cannot mint sats, and no issuer can expand the supply or grant an exemption.
2. **Stolen computers do not convert into sats.** Suppose a botnet of one million machines mines at 50 million hashes per second each, an assumed figure for ordinary processors. At current difficulty it would earn about 2,500 sats a day, enough for 250 actions at 10 sats.
3. **The work is done once, by efficient hardware.** Earlier proof-of-work gates made every visitor’s device burn energy on every request. A Lightning gate accepts a unit whose work is already done, so a phone pays as easily as a server.

### What energy anchoring does not do

The deterrent is the market price of the sats, not the energy behind them. An attacker can buy, borrow or steal sats like anyone else. Older coins were mined with far less energy than new ones and spend the same. Sats paid into the gate are not destroyed; the platform can spend them again.

A gate charging one cent in a stablecoin would therefore cost an attacker the same one cent. A botnet can also mine a coin suited to ordinary processors and swap it for bitcoin. It then pays market price with money it could have kept, which is the effect the gate wants.

The accurate claim is that Bitcoin gives the gate a neutral, scarce unit anchored outside software. It does not charge an attacker the energy cost of each sat.

### What Lightning adds

- **Final settlement.** A Lightning payment has no chargeback. Fraud with a stolen card falls on whoever sold the sats, not on the platform running the gate.
- **Payment by software.** An agent can pay [without signing up or holding an API key](https://lightning.engineering/posts/2026-03-11-L402-for-agents/), and the server can verify the payment locally with one hash check.
- **Small amounts.** Payments of a few sats are possible, which on-chain Bitcoin fees and card fees rule out.

| Property | Lightning | Stablecoin over x402 | Card | Client-side proof-of-work |
| --- | --- | --- | --- | --- |
| Attacker’s cost per action | Market price | Market price | Market price, less fraud | Computing time, often stolen |
| Who can create the unit | No one outside mining | The issuer | Not applicable | Anyone with hardware |
| Who can freeze a payer | No central party, though a custodial wallet can | The issuer | Bank or network | No one |
| Reversible | No | No | Yes | No |
| Stable in dollars | No | Yes | Yes | No |

Stablecoins have a real advantage in price stability. The gate handles this by setting prices in dollars and converting to sats when it issues each invoice.

### How paying raises an attacker’s exposure

Paying at scale gives an attacker a second cost: a money trail. A free attack leaves no financial record. An attack that has to buy and spend bitcoin can leave one in two places:

- **The public blockchain.** Opening and closing a Lightning channel normally records a permanent bitcoin transaction that anyone can inspect. One [study of data from 2018 to 2020](https://ar5iv.labs.arxiv.org/html/2007.00764) linked about 46% of Lightning nodes to bitcoin addresses. In the Colonial Pipeline case, US investigators [followed a ransom across the public ledger](https://www.justice.gov/archives/opa/pr/department-justice-seizes-23-million-cryptocurrency-paid-ransomware-extortionists-darkside) and seized about 63.7 bitcoin using the private key for the address where it ended up.
- **The seller’s records.** Exchanges and custodial wallets often have to identify their customers. By July 2026, [91 of 109 jurisdictions surveyed](https://fiaumalta.org/app/uploads/2026/07/7th-targeted-update-on-implementation-fatf-standards-vas-vasps-2026.pdf.coredownload.pdf) had passed laws requiring providers to hold and share sender and recipient details.

The blockchain record is permanent, so an address linked to an attacker years later can still expose earlier activity. A larger attack needs more funding, which creates more chances for a mistake.

The gate payments themselves are not public. Lightning payments are [not recorded on the blockchain](https://arxiv.org/pdf/2003.12470), and each node on a route sees only the nodes directly before and after it. The platform therefore does not normally learn the payer’s bitcoin address. Tracing an attacker takes an investigation, and often a legal request to an exchange or wallet provider.

Careful attackers can reduce the risk with stolen wallets, mixing services, sellers that skip identity checks, or coins bought from individuals. Exposure is an added deterrent, and the price per action remains the main one.

The same trail affects honest users, whose wallet funding can also be traced. A platform should not try to identify payers by default, and should investigate only when there is evidence of abuse.

## System design

The gate is middleware that sits in front of chosen actions and leaves existing login, fraud and compliance controls in place.

{{figure:gate-flow}}

### Payment challenge

The gate builds on [L402](https://docs.lightning.engineering/the-lightning-network/l402/protocol-specification), an existing protocol for paid HTTP requests:

1. The client sends a request without valid payment.
2. The server answers `402 Payment Required` with a signed token, called a macaroon, and a Lightning invoice.
3. The client pays. Payment reveals a secret, the preimage, that matches the invoice’s payment hash.
4. The client retries with the macaroon and preimage, and the server checks that they match.

A standard L402 credential can be reused until it expires or is revoked. That suits paid access but not abuse control, where each action must cost something. This design adds four rules:

- **Bind the challenge to the action.** The macaroon names the action, the account or session, a hash of the request body, and a short expiry.
- **Spend each payment once.** The server records the payment hash as used in the same transaction that accepts the action.
- **Require both halves.** Nodes that route a payment also learn its preimage, so a preimage without its macaroon must never be accepted.
- **Return the value if the action fails.** When the platform rejects a paid action because of its own error, it credits the payer’s balance.

### Three ways for a real user to pass

- **Free quota.** Ordinary use by an account in good standing costs nothing.
- **Prepaid balance.** The user or agent tops up once and the gate deducts from the balance. This also avoids routing fees on tiny payments. A 10-sat payment that crosses two nodes charging the common 1-sat base fee loses 20% to fees.
- **Automatic payment.** A wallet or agent pays each challenge up to a limit its owner sets. Lightning Labs’ agent client already supports a [maximum cost per request](https://raw.githubusercontent.com/lightninglabs/lightning-agent-tools/main/docs/l402-and-lnget.md).

### Dynamic pricing

The price is a base amount for the action, multiplied by a risk factor and held under a cap:

```latex
p(a, r) = \min\left( b_a \cdot m(r),\; c_a \right)
```

Here b is the base price of action a in dollars, m is the multiplier for risk score r, and c is the cap. Signals for the score include request rate, account age, network reputation, failed attempts and similarity to known abuse.

These starting values are illustrative and need tuning against real traffic:

| Action | Base price | Normal | Elevated (×3) | Attack (×10) |
| --- | --- | --- | --- | --- |
| API call or post beyond quota | $0.005 | 10 sats | 31 sats | 102 sats |
| Login attempt after three failures | $0.02 | 41 sats | 122 sats | 407 sats |
| New account | $0.25 | 509 sats | 1,527 sats | 5,091 sats |

The multiplier applies to the narrowest group that explains the anomaly, such as one network or one endpoint. Verified users in good standing stay at the normal price whatever happens around them.

## Attack economics

A gate deters an attack when the price per attempt exceeds what an attempt is worth. If an attempt succeeds with probability s and a success is worth V, the attacker stops making money once the total cost per attempt passes the break-even price:

```latex
p^{*} = s \cdot V - c_{\text{other}}
```

The last term covers what the attacker already spends on proxies, accounts and computing.

### What volume costs

At $49,105 per bitcoin, one cent buys about 20 sats. The cost rises in direct proportion to volume:

| Price per action | Dollars per action | 1,000 actions | 1 million actions |
| --- | --- | --- | --- |
| 1 sat | $0.0005 | $0.49 | $491 |
| 10 sats | $0.0049 | $4.91 | $4,911 |
| 50 sats | $0.0246 | $24.55 | $24,553 |
| 100 sats | $0.0491 | $49.11 | $49,105 |
| 1,000 sats | $0.4911 | $491 | $491,050 |

A real user who goes ten actions past the free quota every day, at 10 sats each, pays about $1.47 a month.

### Where a few dozen sats is enough

Published figures show what attempts are worth, or what attackers already pay to make them:

| Attack | Value or current cost per attempt | In sats | Does a 10 to 50 sat gate deter it? |
| --- | --- | --- | --- |
| Bulk spam | [$0.00005 break-even per email](https://www.cl.cam.ac.uk/~rnc1/proofwork2.pdf) (2004) | 0.1 | Yes, by a wide margin |
| Actions behind a CAPTCHA | [$0.003 per solve](https://aimultiple.com/captcha-solving-services) | 6 | Likely for low-value actions; must be priced above 6 sats |
| Credential stuffing | [1% success, $1 to $2 per account](https://www.recordedfuture.com/research/credential-stuffing-attacks) (2019) | 20 to 41 | Borderline; needs the elevated price |
| Fake account, US number | [$0.26 per verification](https://www.cam.ac.uk/stories/price-bot-army-global-index) | 529 | No; needs hundreds of sats |
| Targeted takeover | 1% success, $100 per account (hypothetical) | 2,036 | No; needs strong authentication |

The CAPTCHA and phone figures are what attackers pay today, so the value to them is at least that much. A gate priced at 2 or 3 sats costs less than the CAPTCHA solving that attackers already buy.

### Free quotas are the weak point

An attacker who can farm accounts will use free quotas instead of paying. If an account costs A to create and gives Q free actions over its life, each farmed action costs A divided by Q. The quota holds only when that is at least the gate price:

```latex
Q \le \frac{A}{p}
```

A US-verified account costs about $0.26. At 10 sats per action, its lifetime free quota should be at most 52 actions. An allowance of 20 free actions a day for 30 days would give away 600. That cuts the attacker’s cost to 0.9 sats per action and defeats the gate.

Quotas should therefore start small and grow with things that are expensive to fake, such as verified identity, account age and paid history. A price on account creation raises A directly.

## Threat model and limits

The gate raises the cost of volume. It does not identify attackers, and it does not stop an attack that is worth more than the price.

### Attacks the gate does not stop

- **High-value targets.** An account takeover, a trading exploit or a fraudulent withdrawal can be worth thousands of dollars. These flows need passkeys, step-up checks and human review. Payment must never replace them.
- **Well-funded campaigns.** A state or a large company can afford $49,105 for a million actions at 100 sats. The gate makes the campaign visible and expensive, not impossible.
- **Spending other people’s money.** Malware can drain a victim’s wallet or prepaid balance. Per-session limits, spending alerts and wallet confirmation above a threshold contain the loss.

### Attacks on the gate itself

| Attack | How it works | Countermeasure |
| --- | --- | --- |
| Price inflation | An attacker creates anomalies so that real users are charged more | Narrow pricing groups, a cap, and a fixed price for verified users |
| Invoice flooding | Requesting invoices is free, so bots exhaust the node | Rate-limit challenges and avoid storing state until payment |
| Replay | One payment is presented many times | Single-use payment hashes, recorded atomically |
| Channel jamming | Stalled payments [lock up channel capacity at almost no cost](https://bitcoinops.org/en/topics/channel-jamming-attacks/) | Several nodes and providers, with prepaid balances as a fallback |
| Quota farming | Many cheap accounts share the load | The quota rule above, plus a price on account creation |
| Hot wallet theft | The receiving node holds funds online | Low balances and frequent sweeps to cold storage |

Channel jamming is an open problem in Lightning. The gate must have a defined behavior when payments fail: keep verified users moving, and queue or refuse unknown traffic.

### Costs to real users

- **Access.** Many people have no Lightning wallet. A gate without an alternative would exclude them, so an unpaid route such as identity verification or a slower queue should always exist.
- **False positives.** A wrongly scored user pays more. The cap limits the harm, and refunds should be automatic when a score is corrected.
- **Incentives.** A platform that earns from the gate has a reason to keep prices high. Publishing the price schedule, or giving the revenue away, addresses this.
- **Privacy.** Payments can link sessions. The gate should store payment hashes only for as long as replay protection needs them.
- **Regulation.** Holding prepaid customer balances may bring licensing duties in some countries. That needs legal review before launch.

## Prior art and what is new

Every component of this design has been proposed or built before. The contribution is the combination and the sizing rules.

- **Pricing access with computation.** [Dwork and Naor](https://link.springer.com/doi/10.1007/3-540-48071-4_10) proposed it against junk mail in 1992. Adam Back’s [Hashcash](https://cs.miami.edu/home/burt/learning/csc595.192/docs/hashcash.pdf) dates from 1997, and his 2002 paper already lets a server raise the work required under load.
- **The main objection.** [Laurie and Clayton](https://www.cl.cam.ac.uk/~rnc1/proofwork2.pdf) showed in 2004 that no single work level stops spammers without hurting some legitimate senders, because spammers use stolen machines.
- **The answer to it.** [Liu and Camp](https://archive.nyu.edu/bitstream/2451/28461/2/Camp_06-18.pdf) argued in 2006, using simulations, that proof-of-work can succeed when the cost depends on the sender’s reputation. Later work sets puzzle difficulty from an [AI-derived risk score](https://arxiv.org/pdf/2203.10698).
- **Lightning payments for web requests.** L402 defines the protocol. Lightning Labs’ [Aperture](https://github.com/lightninglabs/aperture) proxy already supports free requests, rate limits and prices from an external pricing service.
- **Paid entry against spam.** A study of the Nostr social network found that [87 of 712 relays charged for posting](https://arxiv.org/html/2402.05709v2), usually once at admission, mainly to keep spammers out.
- **Stablecoin gates.** Cloudflare announced a [Monetization Gateway](https://blog.cloudflare.com/monetization-gateway/) in July 2026 that charges for web resources over the x402 protocol. Its announcement does not describe prices based on abuse risk.

This paper adds three things: settled Lightning payments whose price follows abuse risk instead of demand, payments bound to one action and spent once, and a rule that ties free quotas to the cost of a fake account. We did not find a published system that combines them, though our search was not exhaustive.

## Quantum resistance

The gate’s own credentials rely on hashes, which hold up well against quantum computers. The Lightning network under it does not yet have that protection.

A [layer-by-layer review](https://delvingbitcoin.org/t/post-quantum-lightning-layer-by-layer/2479) from May 2026 finds that payment hashes based on SHA-256 are adequate. Channel funding, invoices, network announcements and message routing all use elliptic-curve cryptography that a large quantum computer could break. Core Lightning 26.06 added an [experimental quantum-resistant handshake](https://www.spark.money/research/lightning-quantum-resistant-channel-core-lightning), which protects recorded traffic but not channel funds.

For a gate, the exposure is the money in the platform’s channels and the risk of forged invoices, more than any single payment of a few sats. Full protection needs a post-quantum signature check in Bitcoin itself, followed by a new Lightning channel type that uses it.

Bitcoin2x is a natural place to test that second step. Its test network, btcxtest, already runs Pay-to-Merkle-Root outputs from BIP 360 with ML-DSA signatures. It has no Lightning implementation today. A first experiment would fund and close a payment channel using post-quantum signatures and measure the added size and cost.

The Bitcoin proposals are still moving. The [Waystone draft](https://en.cryptonomist.ch/2026/12/31/bitcoin-quantum-upgrade-2/) published on December 30, 2026 says it supersedes BIP 360, and no activation has been decided.

## Demonstration

In a small test, the gate cut successful automated sign-ups from 300 to 32. The [demo](https://github.com/yoniassia/Bitcoin2x/tree/master/lightning-gate) used real Lightning payments on a private test network, with coins that have no value. Sixty simulated bots each tried five sign-ups at a base price of 10 sats.

| Gate | Attempts | Admitted free | Admitted by paying | Kept out | Attacker spent |
| --- | --- | --- | --- | --- | --- |
| Off | 300 | 300 | 0 | 0 | 0 sats |
| On | 300 | 16 | 16 | 268 | 582 sats |

The result depends on one assumption: no bot would pay more than 50 sats for an account. Half of the admitted sign-ups used free allowances, which shows the quota problem described above.

The demo raises prices on a smooth curve, up to 50 times the base, instead of the three steps shown earlier. Only admitted requests feed its shared risk signals, so unpaid traffic cannot raise the price for others. New visitors still pay more during an attack, and slow attackers stay near the base price.

The demo also shows the trail described earlier. Funding the bots’ wallet and opening its payment channel leave two public transactions on the test blockchain, while the platform’s record of a payment contains no payer address. Its wallets connect directly to the platform’s node, which can therefore tell which channel a payment used. On the real network, other nodes usually sit in between. The demo has no exchange, so it cannot show seller records.

This was one run with simulated bots and direct payment channels. It shows that the mechanism works, not how it would perform against real attackers or real payment routes.

## Deployment and evaluation

A platform should start with one low-risk, high-abuse endpoint and prove the effect before charging anyone.

1. **Shadow mode.** Score traffic and log the price each request would have paid. Charge nothing.
2. **Unknown traffic only.** Charge unauthenticated API calls beyond a small quota. Verified users see no change.
3. **Dynamic pricing.** Turn on the multiplier with a low cap, and review every pricing incident.
4. **Wider use.** Extend to account creation and failed logins once the results hold up.

The pilot should be judged on measures agreed in advance:

| Question | Measure |
| --- | --- |
| Does abuse fall? | Abusive actions per day against an ungated control group |
| Does it move elsewhere? | Abuse on neighboring endpoints without a gate |
| Are real users harmed? | Share of verified users ever charged, and drop-off at the challenge |
| Does payment work? | Payment success rate and 95th-percentile time to settle |
| Is the price right? | Attacker spend per successful action against the break-even price |

Payment reliability needs its own measurement. One industry article reports [98.7% to 99.7% success](https://www.spark.money/research/lightning-network-routing-deep-dive) for well-configured Lightning software but gives no dataset. At those rates, 3 to 13 of every 1,000 payments would fail.

## Conclusion

AI removes the labor cost that used to limit abuse. A Lightning gate puts a cost back, sets it in a unit that no software can create, and lets the defender raise it while an attack is under way.

It works best on high-volume, low-value abuse such as spam, scraping and bulk signups. It works only if free quotas are tied to the cost of a fake account. Beside strong authentication, it raises the floor for every automated attack; used in place of authentication, it would only put a price on breaking in.

## Assumptions and sources

Prices were read on January 1, 2027. Sat figures change with the bitcoin price, so a live gate should recalculate them for each invoice.

- **Bitcoin price:** [Crypto Times, January 1, 2027](https://www.cryptotimes.io/2027/01/01/bitcoin-enters-2027-near-49k-cryptoquant-projects-99k-price-with-post-quantum-caveat/)
- **Mining energy:** [CoinWarz](https://www.coinwarz.com/how-much-does-it-cost-to-mine-bitcoin), difficulty 126.67 trillion, 8.9 joules per terahash, block reward 3.125 BTC. Typical machines use more energy than this.
- **Botnet mining estimate:** our calculation at the same difficulty, assuming 50 million SHA-256 hashes per second per machine and ignoring transaction fees. Graphics cards would earn more.
- **Lightning fees:** [median base fee of 0.444 sats and an LND default of 1 sat](https://www.spark.money/research/lightning-network-routing-deep-dive), May 2026
- **Spam economics:** [Laurie and Clayton, 2004](https://www.cl.cam.ac.uk/~rnc1/proofwork2.pdf). The figure is old and covers email only.
- **Credential stuffing:** [Recorded Future, 2019](https://www.recordedfuture.com/research/credential-stuffing-attacks). Success rates come from underground forum claims.
- **CAPTCHA prices:** [AIMultiple, updated late 2026](https://aimultiple.com/captcha-solving-services)
- **Phone verification prices:** [University of Cambridge, 2025](https://www.cam.ac.uk/stories/price-bot-army-global-index)
