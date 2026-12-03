// /status/ page: live BTCX testnet numbers from the explorer's /api (CORS enabled).
// API values are inserted as text only.
(function () {
  "use strict";
  var root = document.getElementById("status-live");
  if (!root) return;
  var candidates = (root.getAttribute("data-api") || "").split(/\s+/).filter(Boolean);
  var override = new URLSearchParams(location.search).get("api");
  if (override && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) candidates = [override];
  candidates = candidates.map(function (u) { return u.replace(/\/+$/, ""); });
  var api = null;
  function set(id, text) { var el = document.getElementById(id); if (el) el.textContent = text; }
  function ago(t) {
    var s = Math.max(0, Math.round(Date.now() / 1000 - t));
    if (s < 90) return s + " seconds ago";
    if (s < 5400) return Math.round(s / 60) + " minutes ago";
    if (s < 129600) return Math.round(s / 3600) + " hours ago";
    return Math.round(s / 86400) + " days ago";
  }
  function get(base) {
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var t = ctrl ? setTimeout(function () { ctrl.abort(); }, 12000) : null;
    return fetch(base + "/api", { signal: ctrl ? ctrl.signal : undefined, headers: { Accept: "application/json" } })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .finally(function () { if (t) clearTimeout(t); });
  }
  function tryAll(i) {
    var list = api ? [api] : candidates;
    if (i >= list.length) return Promise.reject(new Error("offline"));
    return get(list[i]).then(function (d) { api = list[i]; return d; }, function () { if (api) { api = null; return tryAll(0); } return tryAll(i + 1); });
  }
  function load() {
    tryAll(0).then(function (d) {
      var c = d.chain || {}, n = d.node || {}, b = (d.recentBlocks || [])[0];
      set("s-height", Number(c.height).toLocaleString("en-US"));
      set("s-peers", String(n.connections != null ? n.connections : "—"));
      set("s-last", b && b.time ? ago(b.time) : "—");
      set("s-chain", c.name || "btcxtest");
      set("s-note", "Live from the BTCX explorer. Updated " + new Date().toLocaleTimeString() + "; refreshes every 30 seconds.");
      setTimeout(load, 30000);
    }, function () {
      set("s-note", "The testnet explorer is not reachable from your browser right now. This page retries every minute.");
      setTimeout(load, 60000);
    });
  }
  load();
})();
