// Browser smoke test: every page loads, no console errors, no horizontal overflow
// at desktop and phone widths, and the P2MR tool renders its default vector.
// The explorer page is checked offline (unreachable API shows "coming online"), and against a
// live explorer API when EXPLORER_URL is set, e.g. the repo's explorer on a mock node:
//   node test/dev-explorer.mjs   (prints its URL)
// Usage: npm run build && npx serve dist -l 8765 &  BASE_URL=http://localhost:8765 [EXPLORER_URL=…] node test/smoke.cjs
const { chromium } = require("playwright");

const BASE = (process.env.BASE_URL || "http://localhost:8765").replace(/\/$/, "");
const PAGES = ["/", "/how-it-works/", "/bip-360/", "/getting-started/", "/download/", "/developers/", "/testnet/", "/community/", "/faq/", "/run-a-node/", "/plan/", "/migration/", "/lifeboat/", "/trigger/", "/decisions/", "/join/", "/ecosystem/", "/lightning-gate/", "/status/?api=http://127.0.0.1:9", "/explorer/?api=http://127.0.0.1:9", "/testnet/?api=http://127.0.0.1:9"];
const EXPLORER = process.env.EXPLORER_URL;
const VIEWPORTS = { desktop: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } };
const EXPECTED_ROOT = "ab179431c28d3b68fb798957faf5497d69c883c6fb1e1cd9f81483d87bac90cc";

async function liveExplorer(ctx, name) {
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const problems = [];
  const text = () => page.evaluate(() => document.getElementById("explorer").innerText);
  const until = (re, what) => page.waitForFunction((src) => new RegExp(src).test(document.getElementById("explorer").innerText), re.source, { timeout: 10000 }).catch(() => problems.push(what));
  await page.goto(`${BASE}/explorer/?api=${encodeURIComponent(EXPLORER)}`, { waitUntil: "networkidle" });
  await until(/Latest blocks[\s\S]*Post-quantum/, "latest blocks not shown");
  const firstBlock = await page.$$eval(".x-table tbody tr", (r) => r.length);
  if (firstBlock < 1) problems.push("no block rows");
  await page.click(".x-table tbody tr:first-child td:first-child a");
  await until(/Block \d+[\s\S]*Transactions/, "block view not shown");
  const pqTx = await page.$$eval(".x-table tbody tr", (rows) => { const r = rows.find((x) => /PQ spend/.test(x.innerText)); return r && r.querySelector("a").getAttribute("href"); });
  if (!pqTx) problems.push("no PQ tx in tip block");
  else {
    await page.click(`a[href="${pqTx}"]`);
    await until(/Quantum-safe spend \(ML-DSA-87\)[\s\S]*quantum-resistant output/, "tx view without PQ details");
    const addr = await page.$eval('#x-view a[href^="#/address/tbtcx1z"]', (a) => a.getAttribute("href")).catch(() => null);
    if (!addr) problems.push("no P2MR address link");
    else { await page.click(`a[href="${addr}"]`); await until(/Unspent balance/, "address view not shown"); }
  }
  await page.fill("#x-q", "100");
  await page.click("#x-search button");
  await until(/Block 100\b/, "search did not open block 100");
  await page.fill("#x-q", "nothing-here");
  await page.click("#x-search button");
  await until(/No block, transaction or address matches/, "search miss not reported");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 0) problems.push(`horizontal overflow ${overflow}px`);
  if (errors.length) problems.push(`console: ${errors.join("; ")}`);
  if (name === "phone") await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/explorer-${name}.png` : "/dev/null", fullPage: true }).catch(() => {});
  // Faucet on /testnet/: solve the challenge, claim, and follow the tx link into the explorer.
  await page.goto(`${BASE}/testnet/?api=${encodeURIComponent(EXPLORER)}`, { waitUntil: "networkidle" });
  const question = await page.waitForFunction(() => { const f = document.getElementById("faucet-form"); return !f.hidden && document.getElementById("faucet-q").innerText; }, null, { timeout: 10000 }).then((h) => h.jsonValue()).catch(() => null);
  const m = question && /What is (\d+) ([+\-×]) (\d+)\?/.exec(question);
  if (!m) problems.push("faucet form not shown");
  else {
    const a = +m[1], b = +m[3];
    const sum = m[2] === "+" ? a + b : m[2] === "-" ? a - b : a * b;
    await page.fill("#faucet-addr", name === "phone" ? "tbtcx1zxkyrkhau4e4jsa9xg53em0yxauvgj5dgtywp0haa5vjldfuuh7cs6l2vug" : "tbtcx1zyndqlyvkusyqgwrjpf0ry3e25cat2cjkk40ayjdp6ghh9sdaz8psrxcg5u");
    await page.fill("#faucet-answer", String(sum));
    await page.click("#faucet-form button");
    // The second viewport reuses the same IP, so it must hit the faucet's per-IP limit.
    const want = name === "desktop" ? "Sent .* Transaction:" : "already received coins";
    await page.waitForFunction((re) => new RegExp(re).test(document.getElementById("faucet-msg").innerText), want, { timeout: 10000 }).catch(async () => problems.push("faucet claim failed: " + (await page.innerText("#faucet-msg"))));
    await page.fill("#faucet-addr", "bc1qnotbtcx");
    await page.fill("#faucet-answer", "1");
    await page.click("#faucet-form button");
    if (!/should start with tbtcx1/.test(await page.innerText("#faucet-msg"))) problems.push("faucet accepted a non-BTCX address");
  }
  await page.goto(BASE + "/status/?api=" + encodeURIComponent(EXPLORER), { waitUntil: "networkidle" });
  await page.waitForFunction(() => /^[0-9,]+$/.test(document.getElementById("s-height").innerText), null, { timeout: 15000 }).catch(() => problems.push("status page did not show a live height"));
  console.log(`${problems.length ? "FAIL" : "ok  "} ${name} /explorer/ + faucet + /status/ (live API)${problems.length ? "  " + problems.join(", ") : ""}`);
  await page.close();
  return problems.length ? 1 : 0;
}

(async () => {
  const browser = await chromium.launch();
  let failures = 0;
  for (const [name, viewport] of Object.entries(VIEWPORTS)) {
    const ctx = await browser.newContext({ viewport });
    for (const path of PAGES) {
      const page = await ctx.newPage();
      const errors = [];
      page.on("console", (m) => m.type() === "error" && !/127\.0\.0\.1:9\/|ERR_CONNECTION_REFUSED|ERR_TUNNEL_CONNECTION_FAILED|ERR_NAME_NOT_RESOLVED/.test(m.text() + (m.location().url || "")) && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(e.message));
      const res = await page.goto(BASE + path, { waitUntil: "networkidle" });
      await page.waitForTimeout(200);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const problems = [];
      if (!res || res.status() !== 200) problems.push(`HTTP ${res && res.status()}`);
      if (overflow > 0) problems.push(`horizontal overflow ${overflow}px`);
      if (errors.length) problems.push(`console: ${errors.join("; ")}`);
      if (path.startsWith("/explorer/")) {
        await page.waitForFunction(() => /coming online/.test(document.getElementById("x-status").innerText), null, { timeout: 15000 }).catch(() => problems.push("explorer offline state not shown"));
      }
      if (path.startsWith("/testnet/")) {
        await page.waitForFunction(() => /coming online/.test(document.getElementById("faucet-info").innerText), null, { timeout: 15000 }).catch(() => problems.push("faucet offline state not shown"));
      }
      if (path.startsWith("/status/")) {
        await page.waitForFunction(() => /not reachable/.test(document.getElementById("s-note").innerText), null, { timeout: 15000 }).catch(() => problems.push("status offline state not shown"));
      }
      if (path === "/lightning-gate/") {
        const r = await page.evaluate(async () => {
          const v = document.querySelector("video");
          const src = await fetch(v.querySelector("source").src, { headers: { Range: "bytes=0-99" } });
          const poster = await fetch(v.poster);
          const broken = [...document.querySelectorAll(".toc a")].filter((a) => !document.getElementById(a.hash.slice(1))).length;
          return { video: src.ok && src.headers.get("content-type"), poster: poster.ok, broken, h2: document.querySelectorAll(".paper h2").length };
        });
        if (r.video !== "video/mp4") problems.push("video not served as video/mp4");
        if (!r.poster) problems.push("video poster missing");
        if (r.broken || r.h2 < 5) problems.push("paper contents broken: " + JSON.stringify(r));
      }
      if (path === "/join/") {
        await page.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; });
        await page.fill("#t-name", "Test Tester");
        await page.fill("#t-contact", "@tester");
        await page.selectOption("#t-role", "Node operator");
        await page.fill("#t-what", "A pruned node on Oracle Cloud");
        await page.check("#t-public");
        await page.click("#tester-form button");
        const u = await page.evaluate(() => window.__opened[0] || "");
        if (!u.startsWith("https://github.com/yoniassia/Bitcoin2x/issues/new?") || !u.includes("template=tester-signup.yml") || !u.includes("role=Node+operator")) problems.push("tester form did not open the GitHub issue form: " + u);
      }
      if (path === "/developers/") {
        const out = await page.evaluate(() => document.getElementById("p2mr-out")?.innerText || "");
        if (!out.includes(EXPECTED_ROOT)) problems.push("P2MR tool did not render the expected Merkle root");
      }
      console.log(`${problems.length ? "FAIL" : "ok  "} ${name} ${path}${problems.length ? "  " + problems.join(", ") : ""}`);
      failures += problems.length ? 1 : 0;
      await page.close();
    }
    if (EXPLORER) failures += await liveExplorer(ctx, name);
    await ctx.close();
  }
  await browser.close();
  process.exit(failures ? 1 : 0);
})();
