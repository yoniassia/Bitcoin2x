// Testnet faucet form on /testnet/. Talks to the BTCX explorer's /api/faucet:
// GET returns status and a one-time challenge, POST (form-encoded, so no CORS preflight)
// claims coins. All API values are inserted as text.
(function () {
  "use strict";
  var box = document.getElementById("faucet-box");
  if (!box) return;
  var info = document.getElementById("faucet-info");
  var form = document.getElementById("faucet-form");
  var q = document.getElementById("faucet-q");
  var addr = document.getElementById("faucet-addr");
  var answer = document.getElementById("faucet-answer");
  var msg = document.getElementById("faucet-msg");
  var button = form.querySelector("button");
  var candidates = (box.getAttribute("data-api") || "").split(/\s+/).filter(Boolean);
  var override = new URLSearchParams(location.search).get("api");
  if (override && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) candidates = [override];
  candidates = candidates.map(function (u) { return u.replace(/\/+$/, ""); });
  var api = null, token = null, prefix = "tbtcx1";

  function fetchJson(url, opts) {
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var t = ctrl ? setTimeout(function () { ctrl.abort(); }, 15000) : null;
    opts = opts || {};
    if (ctrl) opts.signal = ctrl.signal;
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { j._status = r.status; return j; });
    }).finally(function () { if (t) clearTimeout(t); });
  }
  function offline() {
    form.hidden = true;
    info.textContent = "The faucet is coming online together with the explorer. Check back soon; this page retries every minute.";
    setTimeout(load, 60000);
  }
  function show(s) {
    if (!s.enabled) { form.hidden = true; info.textContent = "The faucet is switched off right now. Ask in the community channels for test coins."; return; }
    prefix = (s.addressPrefix || "tbtcx1");
    info.textContent = "Get " + s.amount + " " + (s.unit || "BTCX") + " test coins, once every " + s.cooldownHours + " hours per address. " +
      (s.balance != null ? "Faucet balance: " + Number(s.balance).toLocaleString("en-US", { maximumFractionDigits: 8 }) + " " + (s.unit || "BTCX") + "." : "");
    setChallenge(s.challenge);
    form.hidden = false;
  }
  function setChallenge(c) {
    token = c ? c.token : null;
    q.textContent = c ? "Anti-spam check: " + c.question : "Anti-spam check";
    answer.value = "";
  }
  function load() {
    var i = 0;
    (function next() {
      if (i >= candidates.length) return offline();
      api = candidates[i++];
      fetchJson(api + "/api/faucet").then(function (s) { if (s._status === 200) show(s); else next(); }, next);
    })();
  }
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var a = addr.value.trim();
    if (a.toLowerCase().indexOf(prefix.toLowerCase()) !== 0) { msg.textContent = "That is not a BTCX testnet address. It should start with " + prefix + "."; return; }
    button.disabled = true;
    msg.textContent = "Sending…";
    var body = new URLSearchParams({ address: a, token: token || "", answer: answer.value.trim() });
    fetchJson(api + "/api/faucet", { method: "POST", body: body }).then(function (r) {
      button.disabled = false;
      if (r.ok && r.txid) {
        msg.innerHTML = "";
        msg.appendChild(document.createTextNode("Sent " + r.amount + " " + (r.unit || "BTCX") + ". Transaction: "));
        var l = document.createElement("a");
        l.href = "/explorer/#/tx/" + encodeURIComponent(r.txid);
        l.className = "mono";
        l.textContent = r.txid.slice(0, 12) + "…" + r.txid.slice(-8);
        msg.appendChild(l);
        addr.value = "";
      } else {
        msg.textContent = r.error || "The faucet could not send coins. Please try again later.";
      }
      return fetchJson(api + "/api/faucet").then(function (s) { if (s._status === 200 && s.challenge) setChallenge(s.challenge); });
    }, function () { button.disabled = false; msg.textContent = "The faucet did not answer. Please try again later."; });
  });
  if (!candidates.length) offline(); else load();
})();
