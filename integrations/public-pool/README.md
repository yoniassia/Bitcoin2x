# public-pool: NETWORK=btcxtest

**Status: working patch, unit-tested.** Not yet run against a live node.

| | |
|---|---|
| Upstream | [benjamin-wilson/public-pool](https://github.com/benjamin-wilson/public-pool) (GPL-3.0, TypeScript/NestJS) |
| Base commit | `96a9202c` (5 Jun 2026) |
| Patch | [`patches/`](patches/) |
| Draft upstream PR | [PR.md](PR.md) |

public-pool validates payout addresses with `bitcoin-address-validation`,
which only knows Bitcoin's prefixes, and builds coinbase outputs per address
type. The patch adds `NETWORK=btcxtest`: a bitcoinjs-lib network with HRP
`tbtcx`, payout validation and coinbase scripts through
`bitcoinjs.address.toOutputScript`, which covers P2MR (`tbtcx1z…`).

New tests (`src/models/btcx.spec.ts`): btcxtest address handling, the payout
validator, and a mining job whose coinbase pays 50 BTCX to a P2MR script. The
existing `MiningJob` tests still pass. Upstream's `StratumV1Client` and client
controller specs fail the same 23 tests with and without the patch.

    integrations/tools/apply.sh integrations/public-pool /tmp/work
    cd /tmp/work/public-pool && npm ci && npx jest src/models/btcx.spec.ts
    # .env: NETWORK=btcxtest  BITCOIN_RPC_URL=http://127.0.0.1  BITCOIN_RPC_PORT=19776 ...
