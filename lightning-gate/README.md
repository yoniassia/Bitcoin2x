# Lightning gate

A demo of an API gate that charges bots and lets people through. Most requests are free. When traffic
starts to look like an attack, the gate asks for a small Bitcoin Lightning payment before it accepts a
request, and the price climbs until the attack stops being worth it.

It runs on your machine with one command. **Test coins only:** the Lightning payments are real, made by
real Lightning nodes, but on a private network whose coins are worth nothing. It does not use BTCX coins,
and it is separate from the BTCX node in [`core/`](../core/).

![The demo page after a swarm of 60 bots tried 300 sign-ups](docs/demo.png)

## Run it

You need [Docker](https://docs.docker.com/get-docker/) with Compose.

```sh
cd lightning-gate
docker compose up
```

The first start takes about half a minute after the images have downloaded. When the log says `Ready`,
open <http://localhost:8402>.

1. **Press "Sign up" twice.** The first one is free. The second costs 10 sats, and the page shows each
   step: the 402 answer, the invoice, the payment and the retry.
2. **Press "Attack with the gate off", then "on".** The same 60 bots send the same 300 sign-ups.
3. **Look at the price.** It rises during the attack and falls back about a minute later.
4. **Switch to "Verified user".** Sign-ups stay free, even in the middle of an attack.

`docker compose down -v` stops everything and deletes the private network.

## What happened in our run

60 bots, 5 sign-ups each, and no bot willing to pay more than 50 sats for an account:

| Gate | Attempts | Got in free | Got in by paying | Kept out | Attacker spent |
|---|---|---|---|---|---|
| Off | 300 | 300 | 0 | 0 | 0 sats |
| On | 300 | 16 | 16 | 268 | 582 sats |

Numbers vary a little between runs. The 50-sat limit is our assumption about what an account is worth to
an attacker. It decides the result, so change it on the page and see what happens.

The price is not the attacker's only cost. See [the trail an attacker leaves](#the-trail-an-attacker-leaves).

## The trail an attacker leaves

A free attack leaves no money trail. An attacker who has to pay must first get bitcoin into a wallet, and
that usually leaves one, in public on-chain transactions or in an exchange's customer records. The
page shows both sides with live data from the demo's nodes:

![The swarm's on-chain funding next to the platform's record of a payment](docs/trail.png)

- **Public:** the transaction that funded the swarm's wallet, and the one that opened its Lightning channel
  from the same address. On the real network anyone can read these, permanently.
- **Not public:** the payments to the gate. Lightning payments are not on the blockchain, and the platform's
  record of a paid invoice has no payer address in it.

So attacking at scale adds a risk of being traced. It doesn't expose every attacker: tracing takes an
investigation, often with a legal request to an exchange, and careful attackers can use stolen wallets,
mixing services or sellers that skip identity checks. Honest users leave the same trail, so the gate does
not try to identify payers.

In this demo the wallets connect straight to the platform's node, so its node could tell which channel a
payment came through. On the real network payments usually pass through other nodes, and each one only
sees its direct neighbours.

## What is real and what is simulated

| Part | |
|---|---|
| Lightning nodes, channels, invoices and payments | Real: three [lnd](https://github.com/lightningnetwork/lnd) nodes (the platform, a user, the attacker) |
| Bitcoin chain | A private regtest chain run by Bitcoin Core. The demo mines its own blocks |
| The gate, its pricing and its checks | Real: the code in `src/gate/` |
| Payment route | Simplified: both wallets have a direct channel to the platform, so there are no routing fees or failed routes |
| The bots | Simulated by `src/demo/swarm.js`. They send real HTTP requests, each from its own loopback address |
| The swarm's on-chain trail | Real transactions on the private chain. The coins were mined for the demo, so there is no exchange and no identity behind them |
| The protected platform (accounts, posts, data) | A stub |

## How it decides

For each request, in this order:

1. **Payment.** A valid token from a paid invoice gets one request through.
2. **Free allowance.** Verified users (an API key here) have a daily quota. New visitors have a smaller
   one, which is paused while the risk score for that action is above 0.25.
3. **Prepaid balance.** Verified users can top up over Lightning. Each request takes at most 25 sats,
   or the limit sent in a `Gate-Max-Sats` header.
4. **Otherwise**, `402 Payment Required` with an invoice.

### The price

Five signals each run from 0 (calm) to 1 (hot):

| Signal | What it measures | Calm | Hot |
|---|---|---|---|
| `clientRate` | Attempts by one client in the last minute | 10 | 60 |
| `networkRate` | Attempts from one network (/24 or IPv6 /48) in the last minute | 30 | 200 |
| `surge` | Unverified requests let through to this action in the last minute | 5 | 60 |
| `failures` | Share of those that failed, such as wrong passwords | 40% | 100% |
| `duplicates` | Times the same text was sent in ten minutes | 2 | 10 |

```
risk  = 1 - (1 - signal 1) x (1 - signal 2) x ...
price = base price x 50 ^ risk
```

So a 10-sat sign-up costs 10 sats when calm, 71 at risk 0.5 and 500 at most. Verified users are only
priced on their own rate and content, never on what strangers do. The thresholds suit a demo. A real
platform would set them from its own traffic.

Shared signals only count requests that were let through. Otherwise an attacker could send unpaid
requests to push the price up for everyone else at no cost.

### The payment

It follows [L402](https://docs.lightning.engineering/the-lightning-network/l402/protocol-specification)
([bLIP-26](https://github.com/lightning/blips/pull/26)):

```
-> POST /api/signup
<- 402 Payment Required
   WWW-Authenticate: L402 macaroon="AgJCAAD9...", invoice="lnbcrt100n1..."
   (the client pays the invoice and receives the preimage)
-> POST /api/signup
   Authorization: L402 AgJCAAD9...:5374e8b3...
<- 201 Created
   Gate-Admission: payment
```

The macaroon is signed and fixes the action, the price and an expiry. The preimage proves the payment.
Each token works for one request, which is stricter than usual L402 services that sell longer access.

## Use the gate in your own server

`src/gate/` has no dependencies and works with Express or plain `node:http` (Node 22.13 or later). It is demo code and has not had an outside security review.

```js
import { readFileSync } from 'node:fs';
import { Gate } from './src/gate/index.js';
import { Lnd } from './src/gate/lnd.js';
import { Store } from './src/gate/store.js';

const gate = new Gate({
  store: new Store('gate.db'), // spent tokens and balances survive a restart
  lightning: new Lnd({
    host: 'localhost',
    cert: readFileSync('tls.cert'),
    macaroon: readFileSync('invoice.macaroon'), // can create invoices, can't send money
  }),
  actions: { signup: { base: 10, anonymousFree: 1, verifiedFree: 5 } },
});

app.post('/signup', gate.protect('signup'), createAccount);
```

Behind a proxy, pass `clientAddress: (req) => ...` to read the visitor's address from a header your proxy
sets. The gate ignores `X-Forwarded-For` by default because anyone can forge it.

## Limits

- **It sets a price on abuse. It doesn't block it.** An attacker who values an action above the price gets
  it. At $100,000 per bitcoin, 10 sats is one cent: enough to hurt mass sign-ups and scraping, not
  a targeted account takeover.
- **Patient attackers pay less.** Prices fall after a minute of calm, so a slow attack stays near the base
  price. Longer windows would catch more of it and also charge more honest visitors.
- **Honest new visitors pay more during an attack**, and their free allowance pauses. Only verified users
  are shielded.
- **Free allowances leak to botnets.** Each new address gets its own until the surge signal reacts.
- **Hijacked devices may spend their owners' coins**, not the attacker's.
- **Creating invoices is free for the client.** Each client can hold 20 unpaid invoices, but a large botnet
  could still load the Lightning node. Keep ordinary rate limiting in front.
- **Traffic signals live in the memory of one process.** Several servers would need to share them.
- **Lightning signatures are not quantum-safe today.** This gate doesn't change that.

## Tests

```sh
npm test            # the gate's rules, with a stand-in Lightning node
npm run test:e2e    # real payments and three swarms, against a running demo
```

CI runs both (`.github/workflows/lightning-gate.yml`).
