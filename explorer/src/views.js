// Server-rendered pages. No JavaScript is sent to the browser.

import { CSS, FAVICON, html, raw } from './html.js';
import { PQ_ALGORITHMS } from './script.js';

// ---------------------------------------------------------------- formatting

export const fmtInt = (n) => (typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en-US') : '–');
export const fmtCoins = (sats, unit) => (typeof sats === 'number' ? `${(sats / 1e8).toFixed(8)} ${unit}` : '–');
export const fmtBytes = (n) => (typeof n === 'number' ? `${fmtInt(n)} B` : '–');
export function fmtTime(t) {
  if (typeof t !== 'number') return '–';
  return new Date(t * 1000).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
}
export function fmtDifficulty(d) {
  if (typeof d !== 'number') return '–';
  return d >= 1e6 || (d > 0 && d < 1e-3) ? d.toExponential(4) : String(Number(d.toPrecision(6)));
}
export const NETWORK_TAGLINE =
  'Stage one of a proposed Bitcoin soft fork: a testnet where wallets, miners and exchanges can integrate BIP 360 before the Bitcoin community agrees.';

const short = (h) => (typeof h === 'string' && h.length > 20 ? `${h.slice(0, 10)}…${h.slice(-6)}` : h);

// Links with abbreviated text stay on one line; full hashes may wrap.
const blockLink = (hash, text) => html`<a class="mono${text ? ' nw' : ''}" href="/block/${hash}">${text ?? hash}</a>`;
const txLink = (txid, text) => html`<a class="mono${text ? ' nw' : ''}" href="/tx/${txid}">${text ?? txid}</a>`;
const addrLink = (a, text) => html`<a class="mono" href="/address/${encodeURIComponent(a)}">${text ?? a}</a>`;
const badge = (cls, text) => html`<span class="badge ${cls}">${text}</span>`;

// ---------------------------------------------------------------- layout

export function layout(config, { title, body, q = '', apiPath = null }) {
  return (
    '<!doctype html>\n' +
    html`<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${title} · ${config.networkName} explorer</title>
<link rel="icon" href="${FAVICON}">
<style>${raw(CSS)}</style>
</head><body>
<header><div class="wrap top">
<a class="brand" href="/">BTCX explorer<small>${config.networkName}</small></a>
<nav><a href="/">Blocks</a><a href="/faucet">Faucet</a><a href="/api">API</a></nav>
<form class="search" action="/search" method="get" role="search">
<input name="q" value="${q}" maxlength="128" placeholder="Height, block hash, txid or address" aria-label="Search">
<button type="submit">Search</button>
</form>
</div></header>
<main class="wrap">${body}</main>
<footer><div class="wrap">Data comes straight from a btcxd node over JSON-RPC.
P2MR is Pay-to-Merkle-Root (BIP 360). Post-quantum keys: ML-DSA (FIPS 204) and SLH-DSA (FIPS 205).${
      apiPath ? html` <a href="${apiPath}">View this page as JSON</a>.` : ''
    }</div></footer>
</body></html>`.value
  );
}

// ---------------------------------------------------------------- home

export function homePage(config, m) {
  const c = m.chain;
  const body = html`
<h1>${config.networkName}</h1>
<p class="note">${NETWORK_TAGLINE}</p>
${c.initialBlockDownload ? html`<p class="alert info">The node is still syncing (initial block download).</p>` : ''}
${c.warnings.map((w) => html`<p class="alert err">Node warning: ${w}</p>`)}
<div class="grid">
  <div class="stat"><span>Block height</span><b><a href="/block/${c.height}">${fmtInt(c.height)}</a></b></div>
  <div class="stat"><span>Difficulty</span><b>${fmtDifficulty(c.difficulty)}</b></div>
  <div class="stat"><span>Mempool</span><b>${fmtInt(m.mempool.size)} tx</b><span>${fmtBytes(m.mempool.bytes)}</span></div>
  <div class="stat"><span>P2MR outputs, last ${m.recentBlocks.length} blocks</span><b>${fmtInt(m.recentP2MROutputs)}</b></div>
  <div class="stat"><span>Quantum-safe spends, last ${m.recentBlocks.length} blocks</span><b>${fmtInt(m.recentPQSpends)}</b></div>
  <div class="stat"><span>Peers</span><b>${fmtInt(m.node.connections)}</b><span>${m.node.subversion}</span></div>
</div>
<div class="card"><dl class="kv">
  <dt>Chain tip</dt><dd>${blockLink(c.bestBlockHash)}</dd>
  <dt>Chain</dt><dd>${c.name}</dd>
  <dt>Median time</dt><dd>${fmtTime(c.medianTime)}</dd>
  <dt>Verification</dt><dd>${typeof c.verificationProgress === 'number' ? `${(c.verificationProgress * 100).toFixed(2)}%` : '–'}</dd>
</dl></div>

<h2>Latest blocks</h2>
<div class="scroll"><table>
<thead><tr><th>Height</th><th>Hash</th><th class="hide-sm">Time</th><th class="num">Txs</th><th class="num hide-sm">Size</th><th class="num">P2MR outputs</th><th class="num">PQ spends</th></tr></thead>
<tbody>${m.recentBlocks.map(
    (b) => html`<tr><td><a href="/block/${b.hash}">${fmtInt(b.height)}</a></td><td>${blockLink(b.hash, short(b.hash))}</td>
<td class="hide-sm">${fmtTime(b.time)}</td><td class="num">${fmtInt(b.nTx)}</td><td class="num hide-sm">${fmtBytes(b.size)}</td>
<td class="num">${b.p2mrOutputs ? badge('b-mr', fmtInt(b.p2mrOutputs)) : '0'}</td>
<td class="num">${b.pqSpends ? badge('b-pq', fmtInt(b.pqSpends)) : '0'}</td></tr>`,
  )}</tbody></table></div>

${
  m.mempool.size
    ? html`<h2>Unconfirmed transactions</h2>
<div class="card">${m.mempool.sample.map((t) => html`<div>${txLink(t)}</div>`)}
${m.mempool.size > m.mempool.sample.length ? html`<p class="note">Showing ${m.mempool.sample.length} of ${fmtInt(m.mempool.size)}.</p>` : ''}</div>`
    : ''
}`;
  return layout(config, { title: 'Home', body, apiPath: '/api' });
}

// ---------------------------------------------------------------- block

export function blockPage(config, b) {
  const unit = config.unit;
  const pager =
    b.pages > 1
      ? html`<div class="pager">
${b.page > 1 ? html`<a href="/block/${b.hash}?page=${b.page - 1}">← Previous</a>` : ''}
<span class="note">Page ${b.page} of ${b.pages}</span>
${b.page < b.pages ? html`<a href="/block/${b.hash}?page=${b.page + 1}">Next →</a>` : ''}</div>`
      : '';
  const body = html`
<h1>Block ${fmtInt(b.height)}</h1>
<div class="badges">
  ${b.p2mrOutputs ? badge('b-mr', `${b.p2mrOutputs} P2MR output${b.p2mrOutputs === 1 ? '' : 's'}`) : badge('b-mut', 'no P2MR outputs')}
  ${b.pqSpends ? badge('b-pq', `${b.pqSpends} quantum-safe spend${b.pqSpends === 1 ? '' : 's'}`) : ''}
</div>
<div class="card"><dl class="kv">
  <dt>Hash</dt><dd class="mono">${b.hash}</dd>
  <dt>Previous block</dt><dd>${b.previousblockhash ? blockLink(b.previousblockhash) : 'none (genesis)'}</dd>
  <dt>Next block</dt><dd>${b.nextblockhash ? blockLink(b.nextblockhash) : 'none yet'}</dd>
  <dt>Time</dt><dd>${fmtTime(b.time)}</dd>
  <dt>Median time</dt><dd>${fmtTime(b.mediantime)}</dd>
  <dt>Confirmations</dt><dd>${fmtInt(b.confirmations)}</dd>
  <dt>Transactions</dt><dd>${fmtInt(b.nTx)}</dd>
  <dt>Size</dt><dd>${fmtBytes(b.size)} (stripped ${fmtBytes(b.strippedsize)}, weight ${fmtInt(b.weight)})</dd>
  <dt>Difficulty</dt><dd>${fmtDifficulty(b.difficulty)} (bits ${b.bits})</dd>
  <dt>Nonce</dt><dd>${b.nonce}</dd>
  <dt>Version</dt><dd class="mono">${b.versionHex ?? b.version}</dd>
  <dt>Merkle root</dt><dd class="mono">${b.merkleroot}</dd>
</dl></div>

<h2>Transactions</h2>
${pager}
<div class="scroll"><table>
<thead><tr><th class="num">#</th><th>Txid</th><th class="num">In</th><th class="num">Out</th><th class="num">Output total</th><th>Post-quantum</th></tr></thead>
<tbody>${b.txs.map(
    (t, i) => html`<tr><td class="num">${b.firstIndex + i}</td><td>${txLink(t.txid, short(t.txid))}${t.coinbase ? html` ${badge('b-mut', 'coinbase')}` : ''}</td>
<td class="num">${t.coinbase ? '–' : t.inputs}</td><td class="num">${t.outputs}</td><td class="num">${fmtCoins(t.totalOutSats, unit)}</td>
<td>${t.p2mrOutputs ? badge('b-mr', `${t.p2mrOutputs} P2MR out`) : ''} ${t.pqSpends ? badge('b-pq', `${t.pqSpends} PQ spend${t.pqSpends === 1 ? '' : 's'}`) : ''}</td></tr>`,
  )}</tbody></table></div>
${pager}
<p class="note">In this list, post-quantum spends are recognised from the witness (a 0xc2 leaf with a valid control block).
Open a transaction for the full analysis, which looks up the outputs it spends.</p>`;
  return layout(config, { title: `Block ${b.height}`, body, apiPath: `/api/block/${b.hash}${b.page > 1 ? `?page=${b.page}` : ''}` });
}

// ---------------------------------------------------------------- transaction

function pqDetails(pq) {
  if (pq.error) return html`<p class="note">Malformed P2MR witness: ${pq.error}.</p>`;
  return html`<dl class="kv">
  <dt>Leaf version</dt><dd><span class="mono">${pq.leafVersionHex}</span> (${pq.leafVersionName})</dd>
  <dt>Merkle depth</dt><dd>${pq.merkleDepth ?? html`invalid control block (${pq.controlBlockSize} bytes)`}${pq.merkleDepth !== null ? html` <span class="note">(control block ${fmtBytes(pq.controlBlockSize)})</span>` : ''}</dd>
  <dt>Witness size</dt><dd>${fmtBytes(pq.witnessSize)} in ${pq.witnessItems} item${pq.witnessItems === 1 ? '' : 's'}${pq.annex ? ' (with annex)' : ''}</dd>
  ${pq.keys.length ? html`<dt>Public keys</dt><dd>${pq.keys.map((k) => html`<div>${k.algorithm ?? 'unrecognised'} · ${k.pubkeySize === null ? 'not a push' : fmtBytes(k.pubkeySize)} · ${k.opcode}</div>`)}</dd>` : ''}
  ${pq.stackItems.length ? html`<dt>Stack items</dt><dd>${pq.stackItems.map((s) => html`<div>${fmtBytes(s.size)}${s.signatureOf ? ` (${s.signatureOf} signature size)` : ''}</div>`)}</dd>` : ''}
  <dt>Leaf script</dt><dd>${fmtBytes(pq.script.size)}<pre class="asm">${pq.script.asm || '(empty)'}</pre></dd>
</dl>
${pq.inferred ? html`<p class="note">The spent output could not be looked up, so this is inferred from the witness.</p>` : ''}`;
}

function inputCard(config, vin, i) {
  if (vin.coinbase) {
    return html`<div class="card"><h3>Input ${i} ${badge('b-mut', 'coinbase')}</h3>
<p class="note">New coins created by the miner.${vin.witnessItems ? ` Witness: ${vin.witnessSize} bytes.` : ''}</p></div>`;
  }
  const p = vin.prevout;
  return html`<div class="card">
<h3>Input ${i} ${vin.pq ? badge(vin.pq.quantumSafe ? 'b-pq' : 'b-mr', vin.pq.label) : ''}</h3>
<dl class="kv">
  <dt>Spends</dt><dd>${txLink(vin.txid, `${short(vin.txid)}:${vin.vout}`)}</dd>
  ${p ? html`<dt>Value</dt><dd>${fmtCoins(p.sats, config.unit)}</dd>` : ''}
  ${p && p.address ? html`<dt>From</dt><dd>${addrLink(p.address)}</dd>` : ''}
  ${p ? html`<dt>Type</dt><dd>${p.p2mr ? 'P2MR (SegWit v2)' : p.type ?? 'unknown'}</dd>` : ''}
  ${!vin.pq ? html`<dt>Witness</dt><dd>${vin.witnessItems ? `${fmtBytes(vin.witnessSize)} in ${vin.witnessItems} items` : 'none'}</dd>` : ''}
</dl>
${vin.pq ? pqDetails(vin.pq) : ''}
</div>`;
}

export function txPage(config, t) {
  const unit = config.unit;
  const s = t.status;
  const feeRate = t.feeSats !== null && t.vsize ? (t.feeSats / t.vsize).toFixed(2) : null;
  const body = html`
<h1>Transaction</h1>
<p class="mono">${t.txid}</p>
<div class="badges">
  ${t.coinbase ? badge('b-mut', 'coinbase') : ''}
  ${s.confirmed ? badge('b-mut', `${fmtInt(s.confirmations)} confirmation${s.confirmations === 1 ? '' : 's'}`) : badge('b-warn', 'unconfirmed')}
  ${t.p2mrOutputs ? badge('b-mr', `${t.p2mrOutputs} P2MR output${t.p2mrOutputs === 1 ? '' : 's'}`) : ''}
  ${t.pqSpends ? badge('b-pq', `${t.pqSpends} quantum-safe spend${t.pqSpends === 1 ? '' : 's'}`) : ''}
</div>
<div class="card"><dl class="kv">
  <dt>Status</dt><dd>${s.confirmed ? html`In block ${s.height !== null ? html`<a href="/block/${s.blockhash}">${fmtInt(s.height)}</a>` : blockLink(s.blockhash)}` : 'In the mempool'}</dd>
  ${s.confirmed ? html`<dt>Block time</dt><dd>${fmtTime(s.time)}</dd>` : ''}
  <dt>Witness txid</dt><dd class="mono">${t.wtxid}</dd>
  <dt>Size</dt><dd>${fmtBytes(t.size)} · ${fmtInt(t.vsize)} vB · weight ${fmtInt(t.weight)}</dd>
  <dt>Fee</dt><dd>${t.coinbase ? 'none (coinbase)' : t.feeSats !== null ? `${fmtCoins(t.feeSats, unit)} (${feeRate} sat/vB)` : 'unknown'}</dd>
  <dt>Output total</dt><dd>${fmtCoins(t.totalOutSats, unit)}</dd>
  <dt>Version · locktime</dt><dd>${t.version} · ${t.locktime}</dd>
</dl></div>

<h2>Inputs (${t.vin.length})</h2>
${t.vin.map((v, i) => inputCard(config, v, i))}

<h2>Outputs (${t.vout.length})</h2>
<div class="scroll"><table>
<thead><tr><th class="num">#</th><th>Address / script</th><th>Type</th><th class="num">Value</th></tr></thead>
<tbody>${t.vout.map(
    (o) => html`<tr><td class="num">${o.n}</td>
<td>${o.address ? addrLink(o.address) : html`<span class="mono">${o.asm || o.scriptHex}</span>`}
${o.p2mr ? html`<div>${badge('b-mr', o.label)}</div><div class="note">Merkle root <span class="mono">${o.merkleRoot}</span></div>` : ''}</td>
<td>${o.p2mr ? 'P2MR (SegWit v2)' : o.type}</td><td class="num">${fmtCoins(o.sats, unit)}</td></tr>`,
  )}</tbody></table></div>`;
  return layout(config, { title: `Tx ${short(t.txid)}`, body, apiPath: `/api/tx/${t.txid}` });
}

// ---------------------------------------------------------------- address

export function addressPage(config, a) {
  const unit = config.unit;
  const body = html`
<h1>Address</h1>
<p class="mono">${a.address}</p>
<div class="badges">
  ${a.p2mr ? badge('b-mr', a.label) : a.witnessVersion !== null ? badge('b-mut', `SegWit v${a.witnessVersion}`) : badge('b-mut', a.isScript ? 'script hash' : 'legacy')}
</div>
<p class="alert info">${a.note}</p>
<div class="grid">
  <div class="stat"><span>Unspent balance</span><b>${fmtCoins(a.totalSats, unit)}</b></div>
  <div class="stat"><span>Unspent outputs</span><b>${fmtInt(a.utxoCount)}</b></div>
  <div class="stat"><span>Scanned at height</span><b>${fmtInt(a.scannedHeight)}</b></div>
</div>
<div class="card"><dl class="kv">
  <dt>scriptPubKey</dt><dd class="mono">${a.scriptPubKey ?? '–'}</dd>
  ${a.witnessProgram ? html`<dt>Witness program</dt><dd class="mono">${a.witnessProgram}</dd>` : ''}
  ${a.p2mr ? html`<dt>What this means</dt><dd>Coins sent here sit in a Pay-to-Merkle-Root output. There is no public key on chain and no key-path spend, so a quantum computer has no key to attack until the coins move.</dd>` : ''}
</dl></div>
<h2>Unspent outputs</h2>
${
  a.utxos.length
    ? html`<div class="scroll"><table>
<thead><tr><th>Output</th><th class="num">Height</th><th class="num">Amount</th></tr></thead>
<tbody>${a.utxos.map(
        (u) => html`<tr><td>${txLink(u.txid, `${short(u.txid)}:${u.vout}`)}${u.coinbase ? html` ${badge('b-mut', 'coinbase')}` : ''}</td>
<td class="num">${fmtInt(u.height)}</td><td class="num">${fmtCoins(u.sats, unit)}</td></tr>`,
      )}</tbody></table></div>
${a.truncated ? html`<p class="note">Showing the newest ${a.utxos.length} of ${fmtInt(a.utxoCount)} outputs.</p>` : ''}`
    : html`<p class="note">No unspent outputs.</p>`
}`;
  return layout(config, { title: `Address ${short(a.address)}`, body, apiPath: `/api/address/${encodeURIComponent(a.address)}` });
}

// ---------------------------------------------------------------- faucet

export function faucetPage(config, { status, challenge, result = null, error = null, address = '' }) {
  const unit = config.unit;
  const body = html`
<h1>Testnet faucet</h1>
<p>Free ${config.networkName} coins for testing. Each address and each IP address can claim
${status.amount} ${unit} once every ${status.cooldownHours} hours. Testnet coins have no value.</p>
<div class="grid">
  <div class="stat"><span>Faucet balance</span><b>${status.balance === null ? '–' : `${Number(status.balance).toFixed(8)} ${unit}`}</b></div>
  <div class="stat"><span>Per claim</span><b>${status.amount} ${unit}</b></div>
  <div class="stat"><span>Cooldown</span><b>${status.cooldownHours} h</b></div>
</div>
${result ? html`<p class="alert ok">Sent ${result.amount} ${unit} to <span class="mono">${result.address}</span>. Transaction: ${txLink(result.txid)}</p>` : ''}
${error ? html`<p class="alert err">${error}</p>` : ''}
${
  status.enabled
    ? html`<form class="faucet card" method="post" action="/faucet">
<label>Your ${config.networkName} address
<input name="address" value="${address}" required maxlength="100" autocomplete="off" spellcheck="false" placeholder="${status.addressPrefix}…"></label>
<label>${challenge.question}
<input name="answer" required maxlength="5" inputmode="numeric" autocomplete="off"></label>
<input type="hidden" name="token" value="${challenge.token}">
<button type="submit">Send me ${status.amount} ${unit}</button>
</form>
<p class="note">Tip: a P2MR address (it starts with <span class="mono">${status.addressPrefix}z</span>) receives into a quantum-resistant output (BIP 360).</p>`
    : html`<p class="alert info">The faucet is not configured on this server.</p>`
}
<h2>Signature sizes on this network</h2>
<div class="scroll"><table><thead><tr><th>Algorithm</th><th>Standard</th><th class="num">Public key</th><th class="num">Signature</th></tr></thead>
<tbody>${PQ_ALGORITHMS.map((a) => html`<tr><td>${a.name}</td><td>${a.standard}</td><td class="num">${fmtBytes(a.pubkeySize)}</td><td class="num">${fmtBytes(a.sigSize)}</td></tr>`)}
<tr><td>Schnorr (BIP 340, not quantum-safe)</td><td>secp256k1</td><td class="num">32 B</td><td class="num">64 B</td></tr></tbody></table></div>`;
  return layout(config, { title: 'Faucet', body, apiPath: '/api/faucet' });
}

// ---------------------------------------------------------------- misc

export function messagePage(config, { title, message, q = '' }) {
  const body = html`<h1>${title}</h1><p>${message}</p><p><a href="/">Back to the latest blocks</a></p>`;
  return layout(config, { title, body, q });
}
