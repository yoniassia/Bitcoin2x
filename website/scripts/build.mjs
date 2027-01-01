// Zero-dependency static site build: src/pages/*.html + layout -> dist/
import { readFileSync, writeFileSync, mkdirSync, readdirSync, cpSync, rmSync } from "node:fs";
import { join, basename } from "node:path";
import { CLOUDS, INSTALL_CMD, SEEDS, promptText } from "../src/data/run-a-node.mjs";
import { FORMULAS } from "../src/data/formulas.mjs";
import { renderMarkdown } from "./markdown.mjs";

const root = new URL("..", import.meta.url).pathname;
const SRC = join(root, "src/pages");
const DIST = join(root, "dist");
const SITE = "https://bitcoin2x.org";
// BTCX explorer API base URLs, tried in order by /explorer/. Override with BTCX_EXPLORER_API (space-separated).
const EXPLORER_API = process.env.BTCX_EXPLORER_API || "https://explorer.bitcoin2x.org https://5-222-62-161.sslip.io";

const NAV = [
  ["plan", "Plan"],
  ["migration", "Migration"],
  ["testnet", "Testnet"],
  ["lifeboat", "Lifeboat"],
  ["trigger", "Trigger"],
  ["developers", "Developers"],
  ["status", "Status"],
  ["faq", "FAQ"],
];

const GITHUB = "https://github.com/yoniassia/Bitcoin2x";
const GH_ICON = `<svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>`;

const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const promptsHtml = () => CLOUDS.map((c, i) => `<details class="prompt"${i === 0 ? " open" : ""} id="agent-${c.id}">
  <summary>${esc(c.name)} <span class="x-small">· ${esc(c.cli)}</span></summary>
  <p>${esc(c.note)}</p>
  <div class="prompt-box"><button class="btn primary copy-btn" type="button" data-target="prompt-${c.id}">Copy prompt</button><pre><code id="prompt-${c.id}">${esc(promptText(c))}</code></pre></div>
</details>`).join("\n");

const LOGO = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 1.5 29 9v14l-13 7.5L3 23V9z" fill="#f7931a"/><g stroke="#111418" stroke-width="1.7" fill="none" stroke-linejoin="round" stroke-linecap="round"><path d="M9.5 11 16 7.5l6.5 3.5v10L16 24.5 9.5 21z"/><path d="M9.5 11 16 14.5l6.5-3.5M16 14.5v10"/></g></svg>`;

// Papers: src/papers/<slug>.md fills {{PAPER}} and {{PAPER_TOC}} in src/pages/<slug>.html.
// The pull request link is public before and after the merge; switch to /tree/master/lightning-gate once it is merged.
const DEMO_URL = `${GITHUB}/pull/25`;
const figures = Object.fromEntries(readdirSync(join(root, "src/figures")).map((f) => [basename(f, ".html"), readFileSync(join(root, "src/figures", f), "utf8")]));
const papers = Object.fromEntries(readdirSync(join(root, "src/papers")).map((f) => [basename(f, ".md"), renderMarkdown(readFileSync(join(root, "src/papers", f), "utf8"), { formulas: FORMULAS, figures })]));
const tocHtml = (toc) => `<ol>${toc.map(([id, label]) => `<li><a href="#${id}">${label}</a></li>`).join("")}</ol>`;

function layout({ slug, title, description, body, image, ogType = "website" }) {
  const pageTitle = slug === "index" ? "Bitcoin2x (BTCX) · A lifeboat for Bitcoin's ledger" : `${title} · Bitcoin2x`;
  const url = slug === "index" ? `${SITE}/` : `${SITE}/${slug}/`;
  const nav = NAV.map(([s, label]) => `<a href="/${s}/"${s === slug ? ' aria-current="page"' : ""}>${label}</a>`).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${pageTitle}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<meta property="og:title" content="${pageTitle}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${url}">
<meta property="og:type" content="${ogType}">${image ? `
<meta property="og:image" content="${SITE}${image}">
<meta name="twitter:card" content="summary_large_image">` : ""}
<meta name="theme-color" content="#111418">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&family=Space+Grotesk:wght@500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/assets/site.css">
</head>
<body>
<div class="testnet-banner"><strong>Bitcoin2x is independent and runs a testnet only.</strong> There are no BTCX tokens for sale, and no one from the project will ever ask for your seed or keys. <a href="/faq/#independent">Learn more</a></div>
<header class="site"><div class="wrap">
  <a class="brand" href="/">${LOGO}<span>Bitcoin<b>2x</b></span><small>BTCX</small></a>
  <button class="menu-btn" aria-expanded="false" aria-controls="nav">Menu</button>
  <nav class="main" id="nav">${nav}<a class="btn cta" href="/join/"${slug === "join" ? ' aria-current="page"' : ""}>Help test</a><a class="gh" href="${GITHUB}" aria-label="Source code on GitHub">${GH_ICON}<span class="gh-label">GitHub</span></a></nav>
</div></header>
<main>
${body}
</main>
<footer class="site"><div class="wrap">
  <div class="cols">
    <div><h4>The plan</h4><a href="/plan/">Two tracks</a><a href="/migration/">Migration options</a><a href="/lifeboat/">Lifeboat mainnet</a><a href="/trigger/">Trigger rules</a><a href="/decisions/">Decision log</a><a href="/status/">Status</a></div>
    <div><h4>Testnet</h4><a href="/testnet/">Testnet and faucet</a><a href="/run-a-node/">Run a node</a><a href="/getting-started/">Get started</a><a href="/download/">Download</a><a href="/explorer/">Block explorer</a><a href="/ecosystem/">Wallets and pools</a><a href="/join/">Help test</a></div>
    <div><h4>Learn</h4><a href="/how-it-works/">How it works</a><a href="/bip-360/">BIP 360 explained</a><a href="/lightning-gate/">Lightning gate paper</a><a href="/faq/">FAQ</a><a href="/developers/">Developer docs</a><a href="/developers/#p2mr-tool">P2MR address tool</a></div>
    <div><h4>Community</h4><a href="/community/">Get involved</a><a href="${GITHUB}">GitHub repository</a><a href="/community/#security">Report a vulnerability</a><a href="https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki">BIP 360 spec</a></div>
  </div>
  <p class="fine">Bitcoin2x (BTCX) is an independent, experimental open-source project. It is not Bitcoin, and it is not affiliated with bitcoin.org, Bitcoin Core, BTQ Technologies or the BIP 360 authors. Only a testnet runs today. There is no pre-sale, no premine and no BTCX token, and none will exist unless the lifeboat mainnet is ever triggered. No one from the project will ever ask for your seed, keys or coins. Nothing on this site is financial or legal advice. Content CC BY 4.0, code MIT. <a href="${GITHUB}">Source on GitHub</a>.</p>
</div></footer>
<script>
(function(){
  var b=document.querySelector(".menu-btn"),n=document.getElementById("nav");
  b.addEventListener("click",function(){var o=n.classList.toggle("open");b.setAttribute("aria-expanded",o)});
})();
</script>
</body>
</html>
`;
}

function runANodeMd() {
  return `# Run a BTCX testnet node

BTCX (Bitcoin2x) is an experimental post-quantum fork of Bitcoin Core: BIP 360 Pay-to-Merkle-Root (P2MR)
outputs with ML-DSA and SLH-DSA signatures, on a public testnet called \`btcxtest\`. It is not Bitcoin and
its coins have no value. Website: ${SITE}/ · Source: ${GITHUB}

This file is written for AI agents and people. To set up a node on a cloud account, follow the prompt
for that cloud below. Ask the user before creating anything that costs money.

## Facts

- OS: Ubuntu 22.04 or 24.04, x86-64 or ARM64.
- Size: 1 vCPU / 1 GB / 20 GB disk minimum with \`BTCX_PRUNE=2000\`; 2+ vCPU / 4 GB / 20 GB for the full chain (under 1 GB today).
- Firewall: allow inbound TCP 19777 (P2P) from anywhere. Never expose RPC (19776).
- Install (downloads the release binaries from GitHub releases and checks their SHA256SUMS; run again to update):

      ${INSTALL_CMD}

  Options before \`bash\`: \`BTCX_PRUNE=<MB>\` (550 or more), \`BTCX_TXINDEX=1\`, \`BTCX_OPEN_PORT=0\`, \`BTCX_RELEASE=<tag>\`, \`BTCX_BUILD=1\` (build from source, with \`BTCX_REF=<branch or tag>\`).
- Service: \`bitcoind@btcxtest\` (systemd). Config: /etc/bitcoin/bitcoin.conf (own settings below the \`# --- local settings ---\` line). Data: /var/lib/bitcoin. CLI wrapper: \`btcx-cli\`.
- Seed nodes: ${SEEDS.map(([h, ip]) => `${h} (${ip})`).join(", ")}, port 19777.
- Verify: \`btcx-cli getblockchaininfo\` shows \`"chain": "btcxtest"\` and \`blocks\` reaching the tip from https://explorer.bitcoin2x.org/api (field \`chain.height\`; fallback https://5-222-62-161.sslip.io/api); \`btcx-cli getconnectioncount\` is 2 or more; \`nc -vz <public IP> 19777\` connects from outside.
- Oracle Cloud: its Ubuntu images block ports with iptables; the install script inserts an ACCEPT rule for 19777 before the REJECT rule. Also add an ingress rule in the subnet's security list.
- Serverless platforms (Vercel, Cloudflare Workers/Containers) cannot run a node: it needs an always-on process, a persistent disk and inbound TCP.

## Prompts by cloud

${CLOUDS.map((c) => `### ${c.name}\n\nTool: ${c.cli}. ${c.note}\n\n\`\`\`text\n${promptText(c)}\n\`\`\``).join("\n\n")}

## Remove

    sudo systemctl disable --now bitcoind@btcxtest
    sudo rm -rf /var/lib/bitcoin /opt/btcx /etc/bitcoin /etc/systemd/system/bitcoind@.service /usr/local/bin/btcx-cli
    sudo userdel bitcoin
`;
}

function llmsTxt() {
  return `# Bitcoin2x (BTCX)

> Bitcoin2x is an independent project with two tracks. Track 1: a public post-quantum testnet (BTCX,
> forked from Bitcoin Core) running BIP 360 Pay-to-Merkle-Root (P2MR) outputs with NIST post-quantum
> signatures (ML-DSA-87, ML-DSA-44, SLH-DSA-SHA2-128s), so wallets, miners and exchanges can test before
> Bitcoin decides on a soft fork. Track 2: a proposed, dormant "lifeboat" mainnet (a draft, not implemented) that would follow Bitcoin
> unchanged and fork (a hard fork inheriting Bitcoin's ledger) only if a public trigger shows secp256k1 keys being
> broken before Bitcoin migrates. It is not Bitcoin and not bitcoin.org. There is no token for sale;
> testnet coins have no value.

## Run a node
- [Run a node (agent-readable)](${SITE}/run-a-node.md): one-command install, cloud-by-cloud prompts for AI agents (Oracle, Hetzner, DigitalOcean, Vultr, AWS, Google Cloud, Azure, Linode), verification
- [Run a node (web page)](${SITE}/run-a-node/)

## Network
- Chain \`btcxtest\`, P2P port 19777, RPC 19776 (local only), address prefix \`tbtcx\` (P2MR addresses \`tbtcx1z…\`)
- [Network parameters](${SITE}/developers/#network)
- [Block explorer](${SITE}/explorer/), JSON API at https://explorer.bitcoin2x.org/api (CORS enabled; fallback https://5-222-62-161.sslip.io/api)
- [Faucet](${SITE}/testnet/#faucet)

## Docs
- [Wallet and pool integrations](${SITE}/ecosystem/): patches for open-source wallets and pools, wallet profile at https://github.com/yoniassia/Bitcoin2x/blob/master/integrations/SPEC.md
- [The plan: two tracks](${SITE}/plan/)
- [Migration options and legacy-coin policy](${SITE}/migration/)
- [Lifeboat mainnet (dormant) and spec](${SITE}/lifeboat/)
- [Trigger rules](${SITE}/trigger/)
- [Status](${SITE}/status/)
- [Decision log](${SITE}/decisions/)
- [Help test (tester sign-up)](${SITE}/join/)
- [How it works](${SITE}/how-it-works/)
- [BIP 360 explained](${SITE}/bip-360/)
- [White paper: Bitcoin Lightning as a security layer against AI attacks](${SITE}/lightning-gate/): a payment gate against automated abuse, on regular Bitcoin Lightning (not BTCX), with a video
- [Developers](${SITE}/developers/)
- [Source code on GitHub](${GITHUB})
- [BIP 360 specification](https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki)
`;
}

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
cpSync(join(root, "public"), DIST, { recursive: true });

const urls = [];
for (const f of readdirSync(SRC).filter((f) => f.endsWith(".html"))) {
  const raw = readFileSync(join(SRC, f), "utf8");
  const m = raw.match(/^<!--\s*(\{[\s\S]*?\})\s*-->\s*/);
  if (!m) throw new Error(`${f}: missing front-matter comment`);
  const meta = JSON.parse(m[1]);
  const slug = basename(f, ".html");
  const body = raw.slice(m[0].length).replaceAll("{{EXPLORER_API}}", EXPLORER_API)
    .replaceAll("{{DEMO_URL}}", DEMO_URL)
    .replaceAll("{{PAPER_TOC}}", () => tocHtml(papers[slug].toc))
    .replaceAll("{{PAPER}}", () => papers[slug].html)
    .replaceAll("{{RUN_A_NODE_PROMPTS}}", promptsHtml())
    .replaceAll("{{INSTALL_CMD}}", esc(INSTALL_CMD))
    .replaceAll("{{SEEDS}}", SEEDS.map(([h, ip]) => `<code>${h}</code> (${ip})`).join(" and ")).replace(/<section class="page-head[^"]*">[\s\S]*?<\/section>/, (h) => `<div class="page-head-band">${h}</div>`);
  const html = layout({ slug, ...meta, body });
  if (slug === "404") { writeFileSync(join(DIST, "404.html"), html); continue; }
  const outDir = slug === "index" ? DIST : join(DIST, slug);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "index.html"), html);
  urls.push(slug === "index" ? `${SITE}/` : `${SITE}/${slug}/`);
}
writeFileSync(join(DIST, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${u}</loc></url>`).join("\n")}\n</urlset>\n`);
writeFileSync(join(DIST, "run-a-node.md"), runANodeMd());
writeFileSync(join(DIST, "llms.txt"), llmsTxt());
writeFileSync(join(DIST, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(`Built ${urls.length} pages into dist/`);
