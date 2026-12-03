// Testnet faucet: a built-in arithmetic challenge, per-address / per-IP / global rate
// limits that survive restarts, and payouts with sendtoaddress on a dedicated wallet.

import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from './errors.js';
import { isRpcCode, RPC_WALLET_INSUFFICIENT_FUNDS } from './rpc.js';

// ---------------------------------------------------------------------------
// Challenge. The token is "<expiry>.<nonce>.<tag>.<mac>" where
//   tag = HMAC-SHA256(secret, "btcx-faucet-tag|<expiry>|<nonce>")           (first 16 bytes)
//   mac = HMAC-SHA256(secret, "btcx-faucet-answer|<expiry>|<nonce>|<answer>")
// The answer is never in the token, and the server keeps no state per challenge except the
// nonces already tried. The tag proves the server issued the token, so forged tokens are
// rejected before they are remembered. Each token allows one attempt: a wrong answer uses
// it up, so the small answer space cannot be brute-forced with one token.
// It is a speed bump for casual scripts, not a CAPTCHA; the rate limits do the real work.

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function createChallenger(secret, { ttlMs = 10 * 60 * 1000, now = Date.now } = {}) {
  const used = new Map(); // nonce -> expiry
  const hmac = (msg) => crypto.createHmac('sha256', secret).update(msg).digest();
  const tag = (exp, nonce) => b64url(hmac(`btcx-faucet-tag|${exp}|${nonce}`).subarray(0, 16));
  const mac = (exp, nonce, answer) => b64url(hmac(`btcx-faucet-answer|${exp}|${nonce}|${answer}`));

  function issue() {
    const ops = ['+', '-', '×'];
    const op = ops[crypto.randomInt(ops.length)];
    let a = crypto.randomInt(2, 20);
    let b = crypto.randomInt(2, op === '×' ? 10 : 20);
    if (op === '-' && b > a) [a, b] = [b, a];
    const answer = op === '+' ? a + b : op === '-' ? a - b : a * b;
    const exp = now() + ttlMs;
    const nonce = b64url(crypto.randomBytes(12));
    return {
      question: `What is ${a} ${op} ${b}?`,
      token: `${exp}.${nonce}.${tag(exp, nonce)}.${mac(exp, nonce, answer)}`,
      expiresAt: exp,
    };
  }

  // Returns null when valid, otherwise a reason: 'malformed' | 'expired' | 'reused' | 'wrong'.
  function verify(token, answer) {
    const parts = typeof token === 'string' ? token.split('.') : [];
    if (parts.length !== 4 || !/^\d{13,16}$/.test(parts[0]) || !/^[A-Za-z0-9_-]{16}$/.test(parts[1])) return 'malformed';
    const [expStr, nonce, givenTag, givenMac] = parts;
    const exp = Number(expStr);
    if (!safeEqual(tag(exp, nonce), givenTag)) return 'malformed';
    const t = now();
    if (exp <= t) return 'expired';
    for (const [n, e] of used) if (e <= t) used.delete(n);
    if (used.has(nonce)) return 'reused';
    used.set(nonce, exp); // one attempt per token, right or wrong
    const ans = String(answer ?? '').trim();
    if (!/^-?\d{1,4}$/.test(ans)) return 'wrong';
    return safeEqual(mac(exp, nonce, Number(ans)), givenMac) ? null : 'wrong';
  }

  return { issue, verify };
}

// ---------------------------------------------------------------------------
// Client IP. Behind a reverse proxy set BTCX_TRUST_PROXY=1 and the right-most
// X-Forwarded-For entry (the one the proxy added) is used. IPv6 is limited per /64.

function expandIpv6(ip) {
  if (ip.split('::').length > 2) return null;
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  const missing = 8 - h.length - t.length;
  if (tail === undefined ? h.length !== 8 : missing < 1) return null;
  const groups = [...h, ...Array(tail === undefined ? 0 : missing).fill('0'), ...t];
  if (!groups.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g))) return null;
  return groups.map((g) => g.toLowerCase().padStart(4, '0'));
}

export function normalizeIp(ip) {
  let s = String(ip || '').trim().replace(/^\[|\]$/g, '');
  s = s.replace(/%.*$/, ''); // zone id
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(s);
  if (mapped) return mapped[1];
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) return s;
  if (s.includes(':')) {
    const g = expandIpv6(s);
    if (g) return `${g.slice(0, 4).join(':')}::/64`;
  }
  return s || 'unknown';
}

export function clientIp(req, trustProxy) {
  let ip = req.socket?.remoteAddress || '';
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string') {
      const parts = xff.split(',').map((p) => p.trim()).filter(Boolean);
      if (parts.length) ip = parts[parts.length - 1];
    }
  }
  return normalizeIp(ip);
}

const ipKey = (ip) => crypto.createHash('sha256').update(`btcx-faucet-ip|${ip}`).digest('hex').slice(0, 32);

// ---------------------------------------------------------------------------
// Claim store: in-memory maps backed by an append-only JSON-lines file.
// Each line: {"t": <ms>, "a": "<address lowercased>", "ip": "<sha256 of ip>", "txid": "..."}

export class ClaimStore {
  constructor({ file, cooldownMs, maxPerHour = 0, now = Date.now }) {
    this.file = file;
    this.cooldownMs = cooldownMs;
    this.maxPerHour = maxPerHour;
    this.now = now;
    this.byAddress = new Map();
    this.byIp = new Map();
    this.recent = []; // timestamps for the global hourly cap
    this.pending = new Set();
    this.inFlight = 0;
    this.writes = Promise.resolve();
  }

  async load() {
    if (!this.file) return this;
    await fsp.mkdir(path.dirname(this.file), { recursive: true });
    let text = '';
    try {
      text = await fsp.readFile(this.file, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const rec = JSON.parse(line);
        if (typeof rec.t === 'number') this.remember(rec.a, rec.ip, rec.t);
      } catch {
        // skip a torn last line
      }
    }
    return this;
  }

  remember(addrKey, ipHash, t) {
    if (addrKey && (this.byAddress.get(addrKey) ?? 0) < t) this.byAddress.set(addrKey, t);
    if (ipHash && (this.byIp.get(ipHash) ?? 0) < t) this.byIp.set(ipHash, t);
    this.recent.push(t);
  }

  prune() {
    const t = this.now();
    for (const m of [this.byAddress, this.byIp]) for (const [k, v] of m) if (t - v >= this.cooldownMs) m.delete(k);
    this.recent = this.recent.filter((x) => t - x < 3600 * 1000);
  }

  // Returns null when the claim may go ahead, else { reason, retryAfterMs }.
  check(address, ip) {
    this.prune();
    const t = this.now();
    const a = address.toLowerCase();
    const i = ipKey(ip);
    if (this.pending.has(`a:${a}`)) return { reason: 'address', retryAfterMs: 60 * 1000 };
    if (this.pending.has(`i:${i}`)) return { reason: 'ip', retryAfterMs: 60 * 1000 };
    if (this.byAddress.has(a)) return { reason: 'address', retryAfterMs: this.cooldownMs - (t - this.byAddress.get(a)) };
    if (this.byIp.has(i)) return { reason: 'ip', retryAfterMs: this.cooldownMs - (t - this.byIp.get(i)) };
    if (this.maxPerHour > 0 && this.recent.length + this.inFlight >= this.maxPerHour) {
      return { reason: 'global', retryAfterMs: 3600 * 1000 - (t - Math.min(...this.recent, t)) };
    }
    return null;
  }

  // Hold the slot while the payment is in flight, so parallel requests cannot double claim.
  reserve(address, ip) {
    const r = { a: address.toLowerCase(), i: ipKey(ip) };
    this.pending.add(`a:${r.a}`);
    this.pending.add(`i:${r.i}`);
    this.inFlight++;
    return r;
  }

  release(r) {
    if (!this.pending.delete(`a:${r.a}`)) return;
    this.pending.delete(`i:${r.i}`);
    this.inFlight--;
  }

  async commit(r, txid) {
    const t = this.now();
    this.release(r);
    this.remember(r.a, r.i, t);
    if (!this.file) return;
    const line = JSON.stringify({ t, a: r.a, ip: r.i, txid }) + '\n';
    this.writes = this.writes.then(() => fsp.appendFile(this.file, line, { mode: 0o600 }));
    await this.writes;
  }
}

// ---------------------------------------------------------------------------

export function createFaucet({ config, rpc, store, challenger, now = Date.now }) {
  const cfg = config.faucet;
  const enabled = !!cfg.wallet;
  const hrpPrefix = config.addressHrp + '1';
  let balanceCache = { at: 0, value: null };

  async function balance() {
    if (!enabled) return null;
    if (now() - balanceCache.at < 15000) return balanceCache.value;
    try {
      const b = await rpc.call('getbalances', [], { wallet: cfg.wallet });
      balanceCache = { at: now(), value: b?.mine?.trusted ?? null };
    } catch {
      balanceCache = { at: now(), value: null };
    }
    return balanceCache.value;
  }

  async function status() {
    return {
      enabled,
      network: config.networkName,
      unit: config.unit,
      amount: cfg.amount,
      cooldownHours: cfg.cooldownHours,
      balance: await balance(),
      addressPrefix: hrpPrefix,
    };
  }

  // Cheap checks that need no RPC. Returns an error message or null.
  function checkAddressFormat(address) {
    if (typeof address !== 'string' || !address) return 'Enter an address.';
    if (address.length > 100 || !/^[A-Za-z0-9]+$/.test(address)) return 'That does not look like an address.';
    const lower = address.toLowerCase();
    if (address !== lower && address !== address.toUpperCase()) return 'Bech32 addresses must not mix upper and lower case.';
    if (!lower.startsWith(hrpPrefix)) return `Only ${config.networkName} addresses starting with "${hrpPrefix}" are accepted.`;
    return null;
  }

  const fail = (status, msg, extra) => new HttpError(status, msg, extra);

  async function claim({ address, token, answer, ip }) {
    if (!enabled) throw fail(503, 'The faucet is not configured on this server.');
    address = String(address ?? '').trim();
    const formatError = checkAddressFormat(address);
    if (formatError) throw fail(400, formatError);

    const reason = challenger.verify(token, answer);
    if (reason === 'expired') throw fail(400, 'The challenge expired. Please answer the new one.');
    if (reason === 'reused') throw fail(400, 'That challenge was already used. Please answer the new one.');
    if (reason === 'malformed') throw fail(400, 'The challenge is missing or invalid. Please answer the new one.');
    if (reason) throw fail(400, 'Wrong answer to the challenge. Please answer the new one.');

    const limited = store.check(address, ip);
    if (limited) {
      const secs = Math.max(1, Math.ceil(limited.retryAfterMs / 1000));
      const when = secs > 5400 ? `${Math.ceil(secs / 3600)} hours` : `${Math.ceil(secs / 60)} minutes`;
      const msg =
        limited.reason === 'global'
          ? `The faucet has reached its hourly limit. Try again in about ${when}.`
          : `This ${limited.reason === 'ip' ? 'IP address' : 'address'} already received coins. Try again in about ${when}.`;
      throw fail(429, msg, { retryAfterSeconds: secs });
    }

    const info = await rpc.call('validateaddress', [address]);
    if (!info || !info.isvalid) throw fail(400, 'The node says this is not a valid address on this network.');

    const r = store.reserve(address, ip);
    let txid;
    try {
      const params = { address, amount: cfg.amount, comment: 'btcx-faucet' };
      if (cfg.feeRate) params.fee_rate = cfg.feeRate;
      txid = await rpc.call('sendtoaddress', params, { wallet: cfg.wallet });
    } catch (err) {
      store.release(r);
      // Core reports every transaction-building failure (also fee estimation) with this code.
      if (isRpcCode(err, RPC_WALLET_INSUFFICIENT_FUNDS) && /insufficient funds/i.test(err.message)) throw fail(503, 'The faucet is out of funds right now.');
      throw err; // logged by the HTTP layer, shown as a generic error
    }
    balanceCache.at = 0;
    await store.commit(r, txid);
    return { ok: true, txid, address, amount: cfg.amount, unit: config.unit };
  }

  return { enabled, status, claim, challenge: () => challenger.issue(), checkAddressFormat };
}
