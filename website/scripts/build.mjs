// Zero-dependency static site build: src/pages/*.html + layout -> dist/
import { readFileSync, writeFileSync, mkdirSync, readdirSync, cpSync, rmSync } from "node:fs";
import { join, basename } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const SRC = join(root, "src/pages");
const DIST = join(root, "dist");
const SITE = "https://bitcoin2x.org";
// BTCX explorer API base URLs, tried in order by /explorer/. Override with BTCX_EXPLORER_API (space-separated).
const EXPLORER_API = process.env.BTCX_EXPLORER_API || "https://explorer.bitcoin2x.org https://5-222-62-161.sslip.io";

const NAV = [
  ["how-it-works", "How it works"],
  ["bip-360", "BIP 360"],
  ["getting-started", "Get started"],
  ["download", "Download"],
  ["developers", "Developers"],
  ["testnet", "Testnet"],
  ["explorer", "Explorer"],
  ["community", "Community"],
  ["faq", "FAQ"],
];

const LOGO = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 1.5 29 9v14l-13 7.5L3 23V9z" fill="#f7931a"/><g stroke="#13161f" stroke-width="1.7" fill="none" stroke-linejoin="round" stroke-linecap="round"><path d="M9.5 11 16 7.5l6.5 3.5v10L16 24.5 9.5 21z"/><path d="M9.5 11 16 14.5l6.5-3.5M16 14.5v10"/></g></svg>`;

function layout({ slug, title, description, body }) {
  const pageTitle = slug === "index" ? "Bitcoin2x (BTCX) · Post-quantum Bitcoin testnet" : `${title} · Bitcoin2x`;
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
<meta property="og:type" content="website">
<meta name="theme-color" content="#13161f">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Titillium+Web:wght@400;600;700&family=Source+Code+Pro:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/assets/site.css">
</head>
<body>
<div class="testnet-banner"><strong>Bitcoin2x (BTCX) is an independent post-quantum testnet.</strong> It is not Bitcoin and not bitcoin.org. Test coins have no value. <a href="/faq/#independent">Learn more</a></div>
<header class="site"><div class="wrap">
  <a class="brand" href="/">${LOGO}<span>Bitcoin<b>2x</b></span><small>BTCX</small></a>
  <button class="menu-btn" aria-expanded="false" aria-controls="nav">Menu</button>
  <nav class="main" id="nav">${nav}</nav>
</div></header>
<main>
${body}
</main>
<footer class="site"><div class="wrap">
  <div class="cols">
    <div><h4>Bitcoin2x</h4><a href="/how-it-works/">How it works</a><a href="/bip-360/">BIP 360 explained</a><a href="/faq/">FAQ</a></div>
    <div><h4>Use it</h4><a href="/getting-started/">Get started</a><a href="/download/">Download</a><a href="/testnet/">Testnet and faucet</a><a href="/explorer/">Block explorer</a></div>
    <div><h4>Build</h4><a href="/developers/">Developer docs</a><a href="/developers/#p2mr-tool">P2MR address tool</a><a href="https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki">BIP 360 spec</a></div>
    <div><h4>Community</h4><a href="/community/">Get involved</a><a href="/community/#security">Report a vulnerability</a></div>
  </div>
  <p class="fine">Bitcoin2x (BTCX) is an independent, experimental open-source project. It is not Bitcoin, and it is not affiliated with bitcoin.org, Bitcoin Core, BTQ Technologies or the BIP 360 authors. Testnet only; nothing on this site is financial advice. Visual design adapted from <a href="https://github.com/bitcoin-dot-org/Bitcoin.org">bitcoin.org</a> under the MIT License. Content CC BY 4.0, code MIT. <a href="https://github.com/yoniassia/Bitcoin2x">Source on GitHub</a>.</p>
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
  const body = raw.slice(m[0].length).replaceAll("{{EXPLORER_API}}", EXPLORER_API).replace(/<section class="page-head[^"]*">[\s\S]*?<\/section>/, (h) => `<div class="page-head-band">${h}</div>`);
  const html = layout({ slug, ...meta, body });
  if (slug === "404") { writeFileSync(join(DIST, "404.html"), html); continue; }
  const outDir = slug === "index" ? DIST : join(DIST, slug);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "index.html"), html);
  urls.push(slug === "index" ? `${SITE}/` : `${SITE}/${slug}/`);
}
writeFileSync(join(DIST, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${u}</loc></url>`).join("\n")}\n</urlset>\n`);
writeFileSync(join(DIST, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(`Built ${urls.length} pages into dist/`);
