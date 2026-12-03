// Browser smoke test: every page loads, no console errors, no horizontal overflow
// at desktop and phone widths, and the P2MR tool renders its default vector.
// Usage: npm run build && npx serve dist -l 8765 &  BASE_URL=http://localhost:8765 node test/smoke.cjs
const { chromium } = require("playwright");

const BASE = (process.env.BASE_URL || "http://localhost:8765").replace(/\/$/, "");
const PAGES = ["/", "/how-it-works/", "/bip-360/", "/getting-started/", "/download/", "/developers/", "/testnet/", "/community/", "/faq/"];
const VIEWPORTS = { desktop: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } };
const EXPECTED_ROOT = "ab179431c28d3b68fb798957faf5497d69c883c6fb1e1cd9f81483d87bac90cc";

(async () => {
  const browser = await chromium.launch();
  let failures = 0;
  for (const [name, viewport] of Object.entries(VIEWPORTS)) {
    const ctx = await browser.newContext({ viewport });
    for (const path of PAGES) {
      const page = await ctx.newPage();
      const errors = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(e.message));
      const res = await page.goto(BASE + path, { waitUntil: "networkidle" });
      await page.waitForTimeout(200);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const problems = [];
      if (!res || res.status() !== 200) problems.push(`HTTP ${res && res.status()}`);
      if (overflow > 0) problems.push(`horizontal overflow ${overflow}px`);
      if (errors.length) problems.push(`console: ${errors.join("; ")}`);
      if (path === "/developers/") {
        const out = await page.evaluate(() => document.getElementById("p2mr-out")?.innerText || "");
        if (!out.includes(EXPECTED_ROOT)) problems.push("P2MR tool did not render the expected Merkle root");
      }
      console.log(`${problems.length ? "FAIL" : "ok  "} ${name} ${path}${problems.length ? "  " + problems.join(", ") : ""}`);
      failures += problems.length ? 1 : 0;
      await page.close();
    }
    await ctx.close();
  }
  await browser.close();
  process.exit(failures ? 1 : 0);
})();
