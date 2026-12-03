// BTCX block explorer view for bitcoin2x.org. Reads the JSON API of the BTCX explorer
// (explorer/ in the repo): /api, /api/block/<id>, /api/tx/<txid>, /api/address/<addr>, /api/search?q=.
// Routes live in the URL hash: #/block/<height|hash>, #/tx/<txid>, #/address/<addr>.
// All API values are inserted as text (esc), never as markup.
(function () {
  "use strict";
  var root = document.getElementById("explorer");
  if (!root) return;
  var statusEl = document.getElementById("x-status");
  var viewEl = document.getElementById("x-view");
  var form = document.getElementById("x-search");
  var input = document.getElementById("x-q");

  var candidates = (root.getAttribute("data-api") || "").split(/\s+/).filter(Boolean);
  // Local testing only: ?api=http://127.0.0.1:3000 on a localhost preview.
  var override = new URLSearchParams(location.search).get("api");
  if (override && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) candidates = [override];
  candidates = candidates.map(function (u) { return u.replace(/\/+$/, ""); });

  var api = null; // chosen base URL
  var refreshTimer = null;
  var RETRY_MS = 30000;
  var HEIGHT = /^\d{1,9}$/, HEX64 = /^[0-9a-fA-F]{64}$/, ADDR = /^[a-zA-Z0-9]{14,100}$/;

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function num(n) { return n == null ? "–" : Number(n).toLocaleString("en-US"); }
  function coins(sats) {
    if (sats == null) return "–";
    var s = (sats / 1e8).toFixed(8).replace(/\.?0+$/, "");
    return Number(s).toLocaleString("en-US", { maximumFractionDigits: 8 }) + " BTCX";
  }
  function ago(t) {
    if (!t) return "–";
    var s = Math.round(Date.now() / 1000 - t);
    if (s < 0) s = 0;
    if (s < 90) return s + " s ago";
    if (s < 5400) return Math.round(s / 60) + " min ago";
    if (s < 172800) return Math.round(s / 3600) + " h ago";
    return Math.round(s / 86400) + " days ago";
  }
  function when(t) { return t ? new Date(t * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC" : "–"; }
  function short(h) { h = String(h || ""); return h.length > 20 ? h.slice(0, 10) + "…" + h.slice(-8) : h; }
  function link(kind, id, text) {
    return '<a href="#/' + kind + "/" + encodeURIComponent(id) + '" class="mono">' + esc(text == null ? id : text) + "</a>";
  }
  function badge(text, cls) { return '<span class="x-badge' + (cls ? " " + cls : "") + '">' + esc(text) + "</span>"; }
  function plural(n, word) { return num(n) + " " + word + (n === 1 ? "" : "s"); }
  function table(cls, head, body) { return '<div class="x-scroll"><table class="' + cls + '">' + (head ? "<thead>" + head + "</thead>" : "") + "<tbody>" + body + "</tbody></table></div>"; }
  function row(k, v) { return "<tr><th>" + esc(k) + "</th><td>" + v + "</td></tr>"; }
  function fullLink(path) {
    return api ? '<p class="x-full"><a href="' + esc(api + path) + '">Open in the full explorer</a></p>' : "";
  }

  function get(path, timeoutMs) {
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs || 10000) : null;
    return fetch(api + "/api" + path, { signal: ctrl ? ctrl.signal : undefined, headers: { Accept: "application/json" } })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) { var e = new Error(j.error || "HTTP " + r.status); e.status = r.status; throw e; }
          return j;
        });
      })
      .finally(function () { if (timer) clearTimeout(timer); });
  }

  // Try each candidate until one answers /api.
  function connect() {
    var i = 0;
    function next() {
      if (i >= candidates.length) return Promise.reject(new Error("unreachable"));
      api = candidates[i++];
      return get("", 8000).then(function (home) { return home; }, function (err) {
        if (err.status && err.status < 500) throw err;
        return next();
      });
    }
    return next();
  }

  function showOffline() {
    api = null;
    statusEl.innerHTML =
      '<div class="placeholder x-offline"><strong>The explorer is coming online.</strong> ' +
      "The BTCX testnet nodes are being started and are copying testnet4 history up to the fork. " +
      "Live blocks will appear here on their own as soon as the explorer answers. This page checks again every 30 seconds.</div>";
    viewEl.innerHTML = "";
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(start, RETRY_MS);
  }

  function renderStatus(m) {
    var c = m.chain || {}, mp = m.mempool || {}, node = m.node || {};
    var syncing = c.initialBlockDownload || (c.headers && c.height < c.headers);
    var pct = c.verificationProgress != null ? Math.min(100, c.verificationProgress * 100) : null;
    statusEl.innerHTML =
      '<div class="stats testnet-stats x-stats">' +
      '<div class="stat"><b>' + num(c.height) + "</b><span>Block height</span></div>" +
      '<div class="stat"><b>' + num(mp.size) + "</b><span>Transactions in mempool</span></div>" +
      '<div class="stat"><b>' + num(m.recentP2MROutputs) + "</b><span>P2MR outputs, last 10 blocks</span></div>" +
      '<div class="stat"><b>' + num(m.recentPQSpends) + "</b><span>Post-quantum spends, last 10 blocks</span></div>" +
      "</div>" +
      (syncing
        ? '<div class="note"><strong>The node is still syncing.</strong> ' +
          (c.headers > c.height
            ? "It has " + num(c.height) + " of " + num(c.headers) + " blocks" + (pct != null ? " (" + pct.toFixed(1) + "% verified)" : "") + ". "
            : "It is connecting to peers and downloading block headers. ") +
          "Older blocks are Bitcoin testnet4 history; BTCX blocks start after the fork height. This page refreshes every 30 seconds.</div>"
        : "") +
      '<p class="x-meta">Chain <code>' + esc(c.name) + "</code> · node " + esc(node.subversion) + " · " +
      num(node.connections) + " peers · difficulty " + esc(c.difficulty != null ? Number(c.difficulty).toPrecision(4) : "–") +
      ' · <a href="' + esc(api) + '">' + esc(api.replace(/^https?:\/\//, "")) + "</a></p>";
  }

  function homeView(m) {
    var rows = (m.recentBlocks || []).map(function (b) {
      return "<tr><td>" + link("block", b.height, num(b.height)) + '</td><td class="mono">' + link("block", b.hash, short(b.hash)) +
        "</td><td>" + esc(ago(b.time)) + "</td><td>" + num(b.nTx) + "</td><td>" + num(b.size) + " B</td><td>" +
        (b.p2mrOutputs ? badge(b.p2mrOutputs + " P2MR", "pq") : "–") + " " + (b.pqSpends ? badge(b.pqSpends + " PQ spend" + (b.pqSpends > 1 ? "s" : ""), "pq") : "") +
        "</td></tr>";
    }).join("");
    var mp = (m.mempool && m.mempool.sample) || [];
    return "<h2>Latest blocks</h2>" +
      table("x-table", "<tr><th>Height</th><th>Hash</th><th>Mined</th><th>Txs</th><th>Size</th><th>Post-quantum</th></tr>",
      rows || '<tr><td colspan="6">No blocks yet.</td></tr>') +
      (mp.length ? "<h3>In the mempool</h3><ul class=\"x-list\">" + mp.map(function (t) { return "<li>" + link("tx", t, short(t)) + "</li>"; }).join("") + "</ul>" : "") +
      fullLink("/");
  }

  function blockView(b) {
    var txs = (b.txs || []).map(function (t, i) {
      var tags = (t.coinbase ? badge("coinbase") : "") + (t.p2mrOutputs ? badge(t.p2mrOutputs + " P2MR out", "pq") : "") +
        (t.pqSpends ? badge(t.pqSpends + " PQ spend" + (t.pqSpends > 1 ? "s" : ""), "pq") : "");
      return "<tr><td>" + num(b.firstIndex + i) + "</td><td>" + link("tx", t.txid, short(t.txid)) + "</td><td>" + num(t.inputs) + " → " + num(t.outputs) +
        "</td><td>" + coins(t.totalOutSats) + "</td><td>" + num(t.vsize) + " vB</td><td>" + (tags || "–") + "</td></tr>";
    }).join("");
    return "<h2>Block " + num(b.height) + "</h2>" +
      table("x-kv", "", 
      row("Hash", '<span class="mono x-wrap">' + esc(b.hash) + "</span>") +
      row("Mined", esc(when(b.time)) + " (" + esc(ago(b.time)) + ")") +
      row("Confirmations", num(b.confirmations)) +
      row("Transactions", num(b.nTx)) +
      row("Size / weight", num(b.size) + " B / " + num(b.weight) + " WU") +
      row("Post-quantum", plural(b.p2mrOutputs, "P2MR output") + ", " + plural(b.pqSpends, "post-quantum spend")) +
      row("Difficulty", esc(b.difficulty != null ? Number(b.difficulty).toPrecision(6) : "–") + " (bits " + esc(b.bits) + ")") +
      row("Merkle root", '<span class="mono x-wrap">' + esc(b.merkleroot) + "</span>") +
      row("Previous", b.previousblockhash ? link("block", b.previousblockhash, short(b.previousblockhash)) : "–") +
      row("Next", b.nextblockhash ? link("block", b.nextblockhash, short(b.nextblockhash)) : "–") +
      "") +
      "<h3>Transactions" + (b.pages > 1 ? " (" + num(b.perPage) + " of " + num(b.nTx) + ")" : "") + "</h3>" +
      table("x-table", "<tr><th>#</th><th>Txid</th><th>In → out</th><th>Output total</th><th>Size</th><th>Tags</th></tr>", txs) +
      fullLink("/block/" + encodeURIComponent(b.hash) + (b.pages > 1 ? "?page=2" : ""));
  }

  function pqDetail(pq) {
    if (!pq) return "";
    var parts = [badge(pq.label, pq.quantumSafe ? "pq" : "")];
    var d = [];
    if (pq.leafVersionHex) d.push("leaf " + esc(pq.leafVersionHex) + (pq.leafVersionName ? " (" + esc(pq.leafVersionName) + ")" : ""));
    if (pq.merkleDepth != null) d.push("Merkle depth " + num(pq.merkleDepth));
    if (pq.witnessSize != null) d.push("witness " + num(pq.witnessSize) + " B");
    (pq.keys || []).forEach(function (k) { d.push((k.algorithm ? esc(k.algorithm) + " key " : "key ") + num(k.pubkeySize) + " B"); });
    (pq.stackItems || []).forEach(function (s) { if (s.signatureOf) d.push(esc(s.signatureOf) + " signature " + num(s.size) + " B"); });
    if (pq.inferred) d.push("inferred from the witness");
    return '<div class="x-pq">' + parts.join("") + '<div class="x-small">' + d.join(" · ") + "</div>" +
      (pq.script && pq.script.asm ? '<code class="x-asm">' + esc(pq.script.asm) + "</code>" : "") + "</div>";
  }

  function txView(t) {
    var st = t.status || {};
    var ins = (t.vin || []).map(function (v, i) {
      if (v.coinbase) return "<tr><td>" + i + "</td><td>" + badge("coinbase") + "</td><td>–</td></tr>";
      var p = v.prevout;
      return "<tr><td>" + i + "</td><td>" + link("tx", v.txid, short(v.txid) + ":" + v.vout) +
        (p && p.address ? '<div class="x-small">' + link("address", p.address, p.address) + "</div>" : "") + pqDetail(v.pq) +
        "</td><td>" + (p ? coins(p.sats) : "–") + "</td></tr>";
    }).join("");
    var outs = (t.vout || []).map(function (o) {
      return "<tr><td>" + o.n + "</td><td>" + (o.address ? link("address", o.address, o.address) : '<span class="mono">' + esc(o.asm || o.type) + "</span>") +
        '<div class="x-small">' + esc(o.type) + "</div>" + (o.p2mr ? '<div class="x-pq">' + badge(o.label || "quantum-resistant output (BIP 360)", "pq") +
        '<div class="x-small">Merkle root <span class="mono x-wrap">' + esc(o.merkleRoot) + "</span></div></div>" : "") +
        "</td><td>" + coins(o.sats) + "</td></tr>";
    }).join("");
    return "<h2>Transaction</h2>" +
      table("x-kv", "", 
      row("Txid", '<span class="mono x-wrap">' + esc(t.txid) + "</span>") +
      row("Status", st.confirmed ? "Confirmed in block " + link("block", st.blockhash, num(st.height)) + " (" + plural(st.confirmations, "confirmation") + ", " + esc(ago(st.time)) + ")" : "Unconfirmed, in the mempool") +
      row("Size", num(t.size) + " B, " + num(t.vsize) + " vB, " + num(t.weight) + " WU") +
      row("Fee", t.feeSats != null ? coins(t.feeSats) + (t.vsize ? " (" + (t.feeSats / t.vsize).toFixed(1) + " sat/vB)" : "") : "–") +
      row("Post-quantum", plural(t.p2mrOutputs, "P2MR output") + ", " + plural(t.pqSpends, "post-quantum spend")) +
      "") +
      "<h3>Inputs</h3>" + table("x-table", "<tr><th>#</th><th>Spends</th><th>Amount</th></tr>", ins) +
      "<h3>Outputs</h3>" + table("x-table", "<tr><th>#</th><th>To</th><th>Amount</th></tr>", outs) +
      fullLink("/tx/" + encodeURIComponent(t.txid));
  }

  function addressView(a) {
    var utxos = (a.utxos || []).map(function (u) {
      return "<tr><td>" + link("tx", u.txid, short(u.txid) + ":" + u.vout) + "</td><td>" + (u.height != null ? link("block", u.height, num(u.height)) : "–") +
        "</td><td>" + coins(u.sats) + (u.coinbase ? " " + badge("coinbase") : "") + "</td></tr>";
    }).join("");
    return "<h2>Address</h2>" +
      table("x-kv", "", 
      row("Address", '<span class="mono x-wrap">' + esc(a.address) + "</span>" + (a.p2mr ? " " + badge(a.label || "quantum-resistant output (BIP 360)", "pq") : "")) +
      row("Type", a.witnessVersion != null ? "SegWit v" + esc(a.witnessVersion) + (a.p2mr ? " (P2MR, BIP 360)" : "") : a.isScript ? "Script" : "Legacy") +
      row("scriptPubKey", '<span class="mono x-wrap">' + esc(a.scriptPubKey) + "</span>") +
      row("Unspent balance", coins(a.totalSats) + " in " + plural(a.utxoCount, "output")) +
      row("Scanned at", a.scannedHeight != null ? "block " + link("block", a.scannedHeight, num(a.scannedHeight)) : "–") +
      "") +
      (a.note ? '<p class="x-small">' + esc(a.note) + "</p>" : "") +
      "<h3>Unspent outputs" + (a.truncated ? " (first " + num((a.utxos || []).length) + ")" : "") + "</h3>" +
      table("x-table", "<tr><th>Output</th><th>Block</th><th>Amount</th></tr>", utxos || '<tr><td colspan="3">No unspent outputs.</td></tr>') +
      fullLink("/address/" + encodeURIComponent(a.address));
  }

  function parseRoute() {
    var m = location.hash.match(/^#\/(block|tx|address)\/([^/?#]+)$/);
    if (!m) return null;
    var id;
    try { id = decodeURIComponent(m[2]); } catch (e) { return null; }
    var ok = m[1] === "block" ? HEIGHT.test(id) || HEX64.test(id) : m[1] === "tx" ? HEX64.test(id) : ADDR.test(id);
    return ok ? { kind: m[1], id: id } : { kind: "bad" };
  }

  function message(text) { viewEl.innerHTML = '<p class="placeholder">' + esc(text) + "</p>"; }

  function render(home) {
    clearTimeout(refreshTimer);
    var r = parseRoute();
    if (!r) {
      var p = home ? Promise.resolve(home) : get("");
      return p.then(function (m) {
        renderStatus(m);
        viewEl.innerHTML = homeView(m);
        refreshTimer = setTimeout(function () { render(); }, RETRY_MS);
      }, onError);
    }
    if (r.kind === "bad") return message("That is not a valid block, transaction or address.");
    var p2 = home ? Promise.resolve(home) : get("");
    p2.then(renderStatus, function () {});
    viewEl.innerHTML = '<p class="x-small">Loading…</p>';
    var path = "/" + r.kind + "/" + encodeURIComponent(r.id);
    return get(path).then(function (m) {
      viewEl.innerHTML = r.kind === "block" ? blockView(m) : r.kind === "tx" ? txView(m) : addressView(m);
      window.scrollTo({ top: root.offsetTop - 10, behavior: "smooth" });
    }, onError);
  }

  function onError(err) {
    if (err && err.status && err.status < 500) return message(err.message || "Not found.");
    showOffline();
  }

  function start() {
    if (!candidates.length) return showOffline();
    connect().then(render, showOffline);
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var q = input.value.trim();
    if (!q) return;
    if (!api) return;
    get("/search?q=" + encodeURIComponent(q)).then(function (r) {
      if (r.path) { location.hash = "#" + r.path; input.value = ""; }
      else message("No block, transaction or address matches that search.");
    }, function (err) {
      if (err.status === 404) message("No block, transaction or address matches “" + q.slice(0, 80) + "”.");
      else onError(err);
    });
  });
  window.addEventListener("hashchange", function () { if (api) render(); });
  start();
})();
