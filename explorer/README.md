# BTCX explorer and testnet faucet

A small block explorer and testnet faucet for **BTCX**, a post-quantum fork of Bitcoin Core
v32.1. BTCX adds BIP 360 Pay-to-Merkle-Root (P2MR) outputs on SegWit v2, with post-quantum
signatures inside P2MR leaves.

BTCX is stage one of a proposed Bitcoin soft fork: a testnet where wallets, miners and
exchanges can integrate BIP 360 before the Bitcoin community agrees.

- One Node.js process serves the explorer and the faucet.
- **Zero npm dependencies.** Only Node built-ins (`http`, `https`, `crypto`, `fs`, `url`, `node:test`).
- It talks to a BTCX node over the standard Bitcoin Core JSON-RPC interface.
- Pages are rendered on the server. They send no JavaScript, work on a phone, and follow the
  system light or dark setting.
- Every page has a JSON mirror under `/api`.

## What it shows

| Page | Path | JSON |
|---|---|---|
| Home: chain tip, difficulty, mempool, last 10 blocks, P2MR outputs and quantum-safe spends in them | `/` | `/api` |
| Block, by height or hash (100 transactions per page, `?page=N`) | `/block/<height or hash>` | `/api/block/<id>` |
| Transaction | `/tx/<txid>` | `/api/tx/<txid>` |
| Address: unspent outputs found with `scantxoutset` | `/address/<address>` | `/api/address/<address>` |
| Search (height, block hash, txid, address) | `/search?q=…` (redirects with 303) | `/api/search?q=…` |
| Faucet | `/faucet` (GET form, POST claim) | `/api/faucet` (GET status and challenge, POST claim) |
| Health check for monitoring | `/healthz` | |

The address page says this on the page too: the node has **no address index**, so the explorer
scans the current UTXO set. You see unspent outputs only, not spent outputs or past
transactions. Scans run one at a time, and each result is cached for 30 seconds.

### Post-quantum highlighting

- **P2MR outputs.** An output whose scriptPubKey is `OP_2 <32 bytes>` (hex `5220…`, 34 bytes)
  is tagged **quantum-resistant output (BIP 360)**. The BTCX node reports this type as
  `witness_v2_p2mr`. Upstream Bitcoin Core reports it as `witness_unknown`. The explorer
  accepts both (and `p2mr`), and it also checks the script bytes itself.
- **P2MR spends.** The last witness element is the control block (after removing a BIP 341
  annex, if there is one). The element before it is the leaf script.
  - leaf version = `control[0] & 0xfe`. `0xc0` is BIP 342 tapscript. `0xc2` is BTCX
    post-quantum tapscript.
  - Merkle depth = `(control length - 1) / 32`. P2MR has no internal key, unlike Taproot.
  - In a `0xc2` leaf, `0xbb` is `OP_CHECKSIGPQ` and `0xbc` is `OP_CHECKSIGPQVERIFY`. The size of
    the key pushed before them gives the algorithm:

    | Public key | Algorithm | Signature |
    |---|---|---|
    | 1312 B | ML-DSA-44 (FIPS 204) | 2420 B |
    | 2592 B | ML-DSA-87 (FIPS 204) | 4627 B |
    | 32 B | SLH-DSA-SHA2-128s (FIPS 205) | 7856 B |

  For each input, the transaction page shows a label such as *Quantum-safe spend (ML-DSA-87)*,
  the leaf version, the Merkle depth, the witness size in bytes, the key and signature sizes,
  and the disassembled leaf script. The explorer has its own disassembler (`src/script.js`) and
  does not use the `decodescript` RPC.
- To know an input spends P2MR, the explorer needs the output it spends. The transaction page
  gets that from `getrawtransaction` verbosity 2, or else from the parent transaction (this
  needs `-txindex`). Block lists use `getblock` verbosity 2, which has no prevouts, so there
  a spend is only *inferred*, from a well-formed `0xc2` leaf. A `0xc0` leaf inside P2MR
  cannot be told apart from a Taproot script-path spend without the prevout.

## Requirements

- Node.js 20 or newer (`node --version`).
- A BTCX full node (`bitcoind -btcxtest` built from `core/`) with `-server` and `-txindex`. The
  binaries keep Bitcoin Core's names, `bitcoind` and `bitcoin-cli`.

## Run it next to a BTCX node

```sh
# 1. Start the node. -txindex lets the explorer look up any transaction.
bitcoind -btcxtest -txindex -server -rpcuser=explorer -rpcpassword='<long random password>' -daemon

# 2. Start the explorer. From the repository root:
BTCX_RPC_USER=explorer BTCX_RPC_PASSWORD='<same password>' node explorer/server.js
# or, without a password, using the node's cookie file:
BTCX_RPC_COOKIE=~/.bitcoin/btcxtest/.cookie node explorer/server.js

# 3. Open http://127.0.0.1:3000
```

By default the explorer listens on `127.0.0.1` only, because it is meant to run behind a
reverse proxy. To listen on all interfaces, set `HOST=0.0.0.0`. The default RPC URL
`http://127.0.0.1:19776` is the BTCX testnet RPC port (P2P uses 19777). Change `BTCX_RPC_URL`
if your node uses another port. The cookie path above is an example; check your node's data
directory.

Using `rpcauth=` in `btcx.conf` is better than putting `-rpcpassword` on the command line.
You can also limit the explorer's RPC user to the calls it needs:

```ini
# btcx.conf
txindex=1
server=1
rpcauth=explorer:<salt>$<hash>        # generate with core/share/rpcauth/rpcauth.py
rpcwhitelist=explorer:getblockchaininfo,getblockcount,getblockhash,getblock,getblockheader,getrawtransaction,getmempoolinfo,getrawmempool,getnetworkinfo,scantxoutset,validateaddress,getbalances,sendtoaddress
rpcwhitelistdefault=0
```

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `BTCX_RPC_URL` | `http://127.0.0.1:19776` | Node RPC endpoint (http or https). Credentials in the URL also work. |
| `BTCX_RPC_USER` / `BTCX_RPC_PASSWORD` | | RPC basic auth. |
| `BTCX_RPC_COOKIE` | | Path to the node's `.cookie` file. It is used when no user or password is set, and read on every call, so a node restart does not break the explorer. |
| `BTCX_FAUCET_WALLET` | (empty: faucet off) | Name of the wallet the faucet pays from. Calls go to `/wallet/<name>`. |
| `BTCX_FAUCET_AMOUNT` | `1.0` | Coins per claim. |
| `BTCX_FAUCET_COOLDOWN_HOURS` | `24` | How long before the same address or IP can claim again. |
| `BTCX_FAUCET_MAX_PER_HOUR` | `60` | Cap on all claims per hour (`0` = no cap). |
| `BTCX_FAUCET_FEE_RATE` | | Fee rate in sat/vB passed to `sendtoaddress`. Use it on a young testnet where fee estimation has no data, or start the node with `-fallbackfee=0.0001`. |
| `BTCX_FAUCET_LOG` | `explorer/data/faucet-claims.jsonl` | Append-only claim log, so rate limits survive restarts. |
| `BTCX_FAUCET_SECRET` | random per process | HMAC key for the challenge. A restart only invalidates the challenges that are open at that moment. |
| `BTCX_TRUST_PROXY` | off | Set to `1` behind a reverse proxy. The right-most `X-Forwarded-For` entry is then the client IP. |
| `PORT` | `3000` | HTTP port. |
| `HOST` | `127.0.0.1` | Interface to bind. |
| `BTCX_NETWORK_NAME` | `BTCX testnet` | Shown in page titles and headings. |
| `BTCX_ADDRESS_HRP` | `tbtcx` | Bech32 prefix. The faucet only accepts addresses starting with `<hrp>1`. |
| `BTCX_UNIT` | `BTCX` | Coin unit shown next to amounts. |

## Running the faucet safely

1. **Use a separate wallet with a small balance.** Do not use the miner's wallet or one that
   holds real funds.
   ```sh
   bitcoin-cli -btcxtest createwallet faucet
   bitcoin-cli -btcxtest -rpcwallet=faucet getnewaddress      # fund this with a small amount
   ```
   Top it up from time to time. If it runs dry, users see "The faucet is out of funds right
   now" and nothing breaks.
2. Start the explorer with `BTCX_FAUCET_WALLET=faucet`. The page shows the faucet wallet balance.
3. Rate limits apply per address, per IP (IPv6 per /64) and to all claims together each hour.
   They are kept in memory and in the `BTCX_FAUCET_LOG` file, so a restart does not reset them.
   The log stores a hash of each IP, not the IP itself. A claim reserves its slot before the
   payment is sent, so parallel requests cannot claim twice. If the payment fails, the slot is
   released.
4. The challenge is a small arithmetic question in a stateless HMAC-signed token. The answer is
   not in the token, each token works once, and it expires after 10 minutes. It slows down
   casual scripts, but it is not a CAPTCHA. The rate limits are what protect the funds.
5. Behind a proxy, set `BTCX_TRUST_PROXY=1`. If you don't, every visitor shares the proxy's
   IP. Never set it without a proxy in front, because clients could then fake their IP.

The address is checked in this order: allowed characters, no mixed case, the HRP prefix
(no RPC needed), the challenge, the rate limits, then `validateaddress` on the node. Only
then does the faucet call `sendtoaddress` on the faucet wallet.

## Security

- Every value in the HTML is escaped through one template function (`src/html.js`).
- Pages ship no scripts. The Content-Security-Policy is `default-src 'none'`, plus a SHA-256
  hash for the one inline stylesheet, plus `frame-ancestors 'none'` and `form-action 'self'`.
  The explorer also sends `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`
  and `Permissions-Policy`. Set HSTS at the TLS proxy.
- Request bodies are capped at 8 KiB, and there are header and request timeouts.
- RPC credentials and errors never reach the client. Visitors see a generic "node unavailable"
  message, and the details go to the server log (stderr).
- Route parameters are checked before any RPC call. A height must be digits, a hash or txid
  must be 64 hex characters, and an address must be alphanumeric. So nothing can be injected
  into the `addr(...)` descriptor.
- At most 4 RPC calls run in parallel for one page, because the node's RPC work queue is small.

## Deploy on a VPS (systemd and a TLS proxy)

**Hosting note:** the explorer needs a long-running process next to a full node, with a
private RPC connection to it. Static or serverless hosting such as Vercel or Cloudflare
Pages cannot run it. Put it on a VPS (or any machine) that also runs the BTCX node. The marketing
website can stay on static hosting and link to the explorer on its own subdomain. The
examples below use `explorer.example.org`; use your own hostname.

`/etc/btcx-explorer.env` (mode `0600`, owner root):

```sh
BTCX_RPC_URL=http://127.0.0.1:19776
BTCX_RPC_USER=explorer
BTCX_RPC_PASSWORD=<long random password>
BTCX_FAUCET_WALLET=faucet
BTCX_FAUCET_AMOUNT=1.0
BTCX_FAUCET_COOLDOWN_HOURS=24
BTCX_FAUCET_LOG=/var/lib/btcx-explorer/faucet-claims.jsonl
BTCX_TRUST_PROXY=1
PORT=3000
HOST=127.0.0.1
```

`/etc/systemd/system/btcx-explorer.service`:

```ini
[Unit]
Description=BTCX block explorer and testnet faucet
After=network-online.target bitcoind-btcxtest.service
Wants=network-online.target

[Service]
Type=simple
User=btcx-explorer
Group=btcx-explorer
EnvironmentFile=/etc/btcx-explorer.env
WorkingDirectory=/opt/btcx/explorer
ExecStart=/usr/bin/node /opt/btcx/explorer/server.js
Restart=on-failure
RestartSec=3
StateDirectory=btcx-explorer
# Hardening
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
RestrictNamespaces=true
LockPersonality=true
CapabilityBoundingSet=
# MemoryDenyWriteExecute is left off: it breaks the V8 JIT.

[Install]
WantedBy=multi-user.target
```

```sh
sudo useradd --system --no-create-home --shell /usr/sbin/nologin btcx-explorer
sudo systemctl daemon-reload && sudo systemctl enable --now btcx-explorer
journalctl -u btcx-explorer -f
```

(If you use the cookie file instead of a password, add the `btcx-explorer` user to the node's
group, make the cookie group-readable, and set `BTCX_RPC_COOKIE`.)

### Caddy (automatic HTTPS)

```caddy
explorer.example.org {
    encode gzip
    header Strict-Transport-Security "max-age=31536000; includeSubDomains"
    reverse_proxy 127.0.0.1:3000
}
```

Caddy sets `X-Forwarded-For` for you, so keep `BTCX_TRUST_PROXY=1`.

### nginx (TLS with certbot)

```nginx
server {
    listen 80;
    server_name explorer.example.org;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name explorer.example.org;

    ssl_certificate     /etc/letsencrypt/live/explorer.example.org/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/explorer.example.org/privkey.pem;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    client_max_body_size 16k;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;   # one hop: the real client IP
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 200s;                         # address scans can take a while
    }
}
```

Get the certificate with `sudo certbot --nginx -d explorer.example.org`.

## Tests

```sh
node --test explorer/test/        # from the repository root
cd explorer && npm test           # same thing
```

The tests start a mock JSON-RPC server that behaves like a BTCX node and serves a fixture chain.
In that chain, block 100 creates a P2MR output, and block 101 spends it through a `0xc2`
leaf: a 2592-byte ML-DSA-87 key, `OP_CHECKSIGPQ`, a 4627-byte signature and a depth-2
control block. The tests then run the real HTTP server against it. They cover:

- page rendering and the JSON mirrors
- P2MR detection (`witness_v2_p2mr`, `witness_unknown` and `p2mr`)
- spend analysis for ML-DSA-44/87, SLH-DSA, `0xc0` leaves, the annex and bad control blocks
- the script disassembler
- search routing
- HTML escaping and security headers (including the CSP style hash)
- the body cap, node-down and wrong-password handling, and cookie auth
- faucet validation, challenge verification and replay, and rate limiting with restart
  persistence

Node 22 and newer treat `node --test <dir>` as a module path, so `test/index.js` loads every
`*.test.js` file. Node 20 scans the directory itself, and then `index.js` does nothing.

## Files

```
explorer/
  server.js          entry point (reads env, starts the server, handles SIGTERM)
  src/config.js      environment variables
  src/rpc.js         JSON-RPC client (basic auth or cookie, /wallet/<name> paths, timeouts)
  src/script.js      opcode table, leaf-script disassembler, P2MR output and spend analysis
  src/model.js       RPC objects -> page models
  src/chain.js       data layer: RPC calls, caching, scan queue, search
  src/faucet.js      challenge, rate limiter with JSON-lines persistence, payouts
  src/html.js        escaping template tag, stylesheet, security headers
  src/views.js       HTML pages
  src/app.js         routing, body limits, error handling
  test/              node:test suites, mock BTCX node RPC server and fixtures
```
