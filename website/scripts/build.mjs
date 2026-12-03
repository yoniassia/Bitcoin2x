// Zero-dependency static site build: src/pages/*.html + layout -> dist/
import { readFileSync, writeFileSync, mkdirSync, readdirSync, cpSync, rmSync } from "node:fs";
import { join, basename } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const SRC = join(root, "src/pages");
const DIST = join(root, "dist");
const SITE = "https://bitcoin2x.org";

const NAV = [
  ["how-it-works", "How it works"],
  ["bip-360", "BIP 360"],
  ["getting-started", "Get started"],
  ["download", "Download"],
  ["developers", "Developers"],
  ["testnet", "Testnet"],
  ["community", "Community"],
  ["faq", "FAQ"],
];

const LOGO = `<svg viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2ed3bd"/><stop offset="1" stop-color="#8f85ff"/></linearGradient></defs><rect x="1" y="1" width="30" height="30" rx="8" fill="url(#g)"/><g stroke="#071021" stroke-width="1.6" fill="none" stroke-linecap="round"><path d="M9 9 L16 6 L23 9 L23 23 L16 26 L9 23 Z"/><path d="M9 9 L16 12 L23 9 M16 12 L16 26 M9 16 L16 19 L23 16"/></g></svg>`;

function layout({ slug, title, description, body }) {
  const pageTitle = slug === "index" ? "Bitcoin2x · Post-quantum Bitcoin testnet" : `${title} · Bitcoin2x`;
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
<meta name="theme-color" content="#0a0e1a">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/assets/site.css">
<script>try{var t=localStorage.getItem("theme");if(t)document.documentElement.dataset.theme=t}catch(e){}</script>
</head>
<body>
<div class="testnet-banner">Bitcoin2x is in <strong>testnet</strong>. Test coins have no value. <a href="/testnet/">Learn more</a></div>
<header class="site"><div class="wrap">
  <a class="brand" href="/">${LOGO}<span>Bitcoin2x</span><small>BTX</small></a>
  <button class="menu-btn" aria-expanded="false" aria-controls="nav">Menu</button>
  <nav class="main" id="nav">${nav}</nav>
  <button class="theme-btn" title="Toggle theme" aria-label="Toggle dark mode"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"/></svg></button>
</div></header>
<main>
${body}
</main>
<footer class="site"><div class="wrap">
  <div class="cols">
    <div><h4>Bitcoin2x</h4><a href="/how-it-works/">How it works</a><a href="/bip-360/">BIP 360 explained</a><a href="/faq/">FAQ</a></div>
    <div><h4>Use it</h4><a href="/getting-started/">Get started</a><a href="/download/">Download</a><a href="/testnet/">Testnet, faucet, explorer</a></div>
    <div><h4>Build</h4><a href="/developers/">Developer docs</a><a href="/developers/#p2mr-tool">P2MR address tool</a><a href="https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki">BIP 360 spec</a></div>
    <div><h4>Community</h4><a href="/community/">Get involved</a><a href="/community/#security">Report a vulnerability</a></div>
  </div>
  <p class="fine">Bitcoin2x is an independent, experimental open-source project. It is not affiliated with Bitcoin Core, BTQ Technologies, or the BIP 360 authors. Testnet only; nothing on this site is financial advice. Content is released under CC BY 4.0, code under the MIT licence.</p>
</div></footer>
<script>
(function(){
  var b=document.querySelector(".menu-btn"),n=document.getElementById("nav");
  b.addEventListener("click",function(){var o=n.classList.toggle("open");b.setAttribute("aria-expanded",o)});
  document.querySelector(".theme-btn").addEventListener("click",function(){
    var d=document.documentElement,cur=d.dataset.theme||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"),nx=cur==="dark"?"light":"dark";
    d.dataset.theme=nx;try{localStorage.setItem("theme",nx)}catch(e){}
  });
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
  const html = layout({ slug, ...meta, body: raw.slice(m[0].length) });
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
