# Deploying bitcoin2x.org

Hosting, domain and DNS details for the website in this folder. The site itself is described in
[README.md](README.md).


## Vercel (current)

- Project `bitcoin2x-website` in the "yoniassia-gmailcom's projects" team, connected to this repo with
  **Root Directory `website`**, build `npm run build`, output `dist`, Node 22.
- **Production branch: `master`.** Every merge to `master` that touches `website/` deploys to production
  automatically. Other branches and PRs get preview URLs (previews require Vercel login; production is public).
- "Skip deployments when there are no changes to the root directory" is on, so pushes that only touch
  `core/` or `docs/` don't redeploy the site.
- Domains on the project: `bitcoin2x.org` (production) and `www.bitcoin2x.org` (308 redirect to the apex).

## DNS at GoDaddy (bitcoin2x.org)

The domain stays registered at GoDaddy, which also serves its DNS (nameservers
`ns19.domaincontrol.com` and `ns20.domaincontrol.com`). Vercel only hosts the website. Nothing moves
away from GoDaddy, and email or other records on the domain are not affected.

**Status (2026-12-03): done.** Vercel shows both names as correctly configured, with certificates
issued for `bitcoin2x.org` and `www.bitcoin2x.org`.

### Records for the website

| Type | Name | Value | TTL | What it does |
|---|---|---|---|---|
| A | `@` | `216.150.1.1` | 1 hour | the apex `bitcoin2x.org` → Vercel |
| A | `@` | `216.150.16.1` | 1 hour | second Vercel address, for redundancy |
| CNAME | `www` | `98e2b25cc21e2f7a.vercel-dns-016.com` | 1 hour | `www` → Vercel, which redirects it (308) to the apex |

There must be no other `A` record on `@` (the old host was `52.233.180.247`), no `AAAA` record on `@`,
and no other record on `www`. A leftover record makes some visitors reach the old host.

### Step by step in GoDaddy

1. Sign in at godaddy.com and open **My Products**. Next to **bitcoin2x.org**, choose **DNS** (or
   **Manage DNS**).
2. On the **DNS Records** tab, find the `A` record named `@`. Open its edit (pencil) icon, set **Value** to
   `216.150.1.1`, and save. If GoDaddy shows a "Parked" `A` record, edit that one.
3. Choose **Add New Record**, type `A`, name `@`, value `216.150.16.1`, TTL 1 hour, and save.
4. Find the `CNAME` named `www` (it usually points to `@`). Edit its value to
   `98e2b25cc21e2f7a.vercel-dns-016.com` and save. If there is none, add it.
5. Delete any `AAAA` record on `@` and any other `A` record on `@`.
6. Under **Forwarding** (on the same DNS page or under Domain Settings), remove any domain or
   subdomain forwarding. Forwarding overrides the records above.
7. Wait. Changes usually show within minutes, and in rare cases up to the old TTL (often 1 hour).
   Vercel issues the HTTPS certificates on its own once the records resolve.

### Checking it

- Vercel → project `bitcoin2x-website` → **Settings → Domains**: both domains show "Valid
  Configuration".
- From a terminal: `dig +short bitcoin2x.org A` returns the two `216.150.…` addresses, and
  `dig +short www.bitcoin2x.org CNAME` returns the `vercel-dns-016.com` name.
- https://bitcoin2x.org opens with a valid certificate, and https://www.bitcoin2x.org redirects to it.

### Common problems

| Symptom | Cause | Fix |
|---|---|---|
| Old site still shows | old `A` record still there, or browser/DNS cache | delete the old record; wait for the TTL; try a private window |
| "Invalid Configuration" in Vercel | forwarding is on, or an `AAAA` record exists | turn forwarding off; delete the `AAAA` record |
| Certificate error | records changed minutes ago | wait; Vercel retries issuing the certificate automatically |
| GoDaddy won't save the `www` CNAME | another record already uses the name `www` | delete or edit that record first |

### Testnet records (explorer and seed nodes)

The testnet adds three `A` records in the same GoDaddy zone: `explorer`, `seed.testnet` and
`seed2.testnet`, pointing at the Hetzner servers. They are documented with the servers in
[`infra/hetzner/README.md`](../infra/hetzner/README.md). Until `explorer` resolves, the
[explorer page](README.md#block-explorer) falls back to the server's `sslip.io` address on its own.

## Can a BTCX node run on Vercel or Cloudflare?

No, not in a useful way. Both are good for this website and the explorer page, not for the node itself.
A full node is a long-running process. It needs a persistent disk for the chain (about 35 GB today, and
growing), and it accepts inbound TCP connections from peers on port 19777.

- **Vercel** runs static files and short serverless functions. There is no always-on process, no
  persistent disk and no inbound TCP, so `bitcoind` cannot run there.
- **Cloudflare Workers** have the same limits. **Cloudflare Containers** can run a process, but their
  disk is wiped when an instance sleeps or restarts (unless snapshotted). The maximum is 4 vCPU,
  12 GiB and 20 GB disk per instance, and raw inbound TCP only arrives through a Spectrum app and
  a Worker, which is in beta. A node there would keep losing its chain and would be hard for peers to reach.

Nodes belong on a VPS or your own machine. The live testnet runs on two Hetzner servers (about €9 a
month each), and any Ubuntu server with 2 vCPU, 4 GB RAM and 60 GB disk works. See
[bitcoin2x.org/run-a-node](https://bitcoin2x.org/run-a-node/) and `docs/run-a-node.md`.

## Cloudflare (recommended for long-term production)

Unlimited free bandwidth, commercial use on the free plan and built-in DDoS protection. To switch:
`npm run build && npx wrangler deploy` (uses `wrangler.jsonc`, Workers static assets), then point DNS at
Cloudflare instead of the Vercel records above.
