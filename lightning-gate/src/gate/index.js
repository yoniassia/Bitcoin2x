// The gate: middleware that decides, per request, whether an action goes through free, from a
// prepaid balance, against a Lightning payment, or not yet. Works with node:http and Express.
//
//   const gate = new Gate({ lightning, actions: { signup: { base: 10, anonymousFree: 1 } } });
//   app.post('/signup', gate.protect('signup'), handler);
//
// Payment uses the L402 protocol (bLIP-26): the gate answers 402 with a macaroon and a Lightning
// invoice, the client pays and repeats the request with the macaroon and the payment preimage.
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { isIPv6 } from 'node:net';
import { mint, parse, verifySignature } from './macaroon.js';
import { Pricing } from './pricing.js';
import { Store } from './store.js';

const TOPUP = 'topup';
const DAY_MS = 86_400_000;
const sha256 = (data) => createHash('sha256').update(data).digest();

/** First `groups` 16-bit groups of an IPv6 address, as a prefix string. */
function ipv6Prefix(ip, groups) {
  const [head, tail] = ip.split('%')[0].split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return full.slice(0, groups).map((g) => parseInt(g || '0', 16).toString(16)).join(':');
}

/** Groups addresses the way they are handed out: one IPv6 customer usually holds a whole /64. */
export function addressKeys(address = '') {
  const ip = address.replace(/^::ffff:(?=\d+\.)/i, '');
  if (isIPv6(ip)) return { client: `ip:${ipv6Prefix(ip, 4)}::/64`, network: `net:${ipv6Prefix(ip, 3)}::/48` };
  return { client: `ip:${ip}`, network: `net:${ip.split('.').slice(0, 3).join('.')}.0/24` };
}

export class Gate extends EventEmitter {
  /**
   * @param {object} options
   * @param {{createInvoice: Function}} options.lightning creates invoices: ({sats, memo, expirySeconds}) => {invoice, paymentHash}
   * @param {Record<string, {base: number, anonymousFree?: number, verifiedFree?: number}>} options.actions
   *   base price in sats, and free requests per day for anonymous and for verified clients
   * @param {(req) => string} [options.clientAddress] set this behind a proxy; by default the socket address is
   *   used, because X-Forwarded-For can be forged by anyone who can reach the server directly
   */
  constructor({
    lightning, actions, store = new Store(), pricing, clientAddress = (req) => req.socket.remoteAddress,
    invoiceSeconds = 120, graceSeconds = 180, maxOpenChallenges = 20, freeTierMaxRisk = 0.25,
    defaultMaxDebit = 25, now = Date.now,
  }) {
    super();
    if (actions[TOPUP]) throw new Error(`"${TOPUP}" is a reserved action name`);
    Object.assign(this, {
      lightning, actions, store, clientAddress, invoiceSeconds, graceSeconds, maxOpenChallenges,
      freeTierMaxRisk, defaultMaxDebit, now,
    });
    this.pricing = pricing ?? new Pricing({ now });
    this.rootKey = store.rootKey();
    this.opening = new Map(); // client -> invoices being created right now
    this.pruneTimer = setInterval(() => store.prune(now(), this.#day()), 60_000).unref();
  }

  close() {
    clearInterval(this.pruneTimer);
    this.store.close();
  }

  #day() {
    return Math.floor(this.now() / DAY_MS);
  }

  /** Who is asking. A valid API key makes a client "verified"; everyone else is known by address. */
  identify(req) {
    const keys = addressKeys(this.clientAddress(req));
    const apiKey = req.headers['x-api-key'];
    const account = typeof apiKey === 'string' ? this.store.accountByKey(apiKey) : undefined;
    return account ? { ...keys, client: `account:${account.id}`, account: account.id, verified: true } : { ...keys, verified: false };
  }

  quote(action, who, fingerprint) {
    return this.pricing.quote({ action, base: this.actions[action].base, fingerprint, ...who });
  }

  /**
   * Middleware for one action. `content(req)` may return the submitted text, so that the same
   * text sent over and over costs more. Parse the body before the gate if you use it.
   */
  protect(action, { content } = {}) {
    const config = this.actions[action];
    if (!config) throw new Error(`unknown action "${action}"`);
    return async (req, res, next) => {
      try {
        const who = this.identify(req);
        const fingerprint = contentFingerprint(content?.(req));
        this.pricing.recordAttempt(who);
        const quote = this.quote(action, who, fingerprint);

        const admit = (via, sats, undo) => {
          this.pricing.recordAdmitted({ action, fingerprint, ...who });
          res.setHeader('Gate-Admission', via);
          res.setHeader('Gate-Charged-Sats', String(sats));
          res.once('finish', () => {
            if (res.statusCode === 401) this.pricing.recordFailure({ action, ...who });
            if (res.statusCode >= 500) undo(); // our fault, so the client keeps what it paid with
          });
          this.emit('admitted', { action, via, sats, verified: who.verified });
          return next();
        };

        if (/^(L402|LSAT) /i.test(req.headers.authorization ?? '')) {
          const token = this.#readToken(req.headers.authorization, action);
          if (token.error) return this.#reject(res, 401, action, token.error);
          if (!this.store.spend(token.paymentHash)) return this.#reject(res, 401, action, 'token_already_used');
          return admit('payment', token.sats, () => this.store.unspend(token.paymentHash));
        }

        const day = this.#day();
        const free = who.verified ? config.verifiedFree ?? 0 : config.anonymousFree ?? 0;
        const calm = who.verified || quote.risk <= this.freeTierMaxRisk;
        if (calm && this.store.useQuota(who.client, action, day, free)) {
          return admit(who.verified ? 'quota' : 'free', 0, () => this.store.returnQuota(who.client, action, day));
        }

        if (who.verified && quote.sats <= this.#maxDebit(req) && this.store.debit(who.account, quote.sats)) {
          return admit('balance', quote.sats, () => this.store.credit(who.account, quote.sats));
        }

        return await this.#challenge(res, { action, who, sats: quote.sats, risk: quote.risk, signals: quote.signals });
      } catch (error) {
        return next(error);
      }
    };
  }

  /**
   * Adds `sats` to a verified client's prepaid balance, paid over Lightning with the same
   * 402 exchange. Ends the response itself.
   */
  async topUp(req, res, sats) {
    const who = this.identify(req);
    if (!who.verified) return this.#reject(res, 401, TOPUP, 'api_key_required');
    if (/^(L402|LSAT) /i.test(req.headers.authorization ?? '')) {
      const token = this.#readToken(req.headers.authorization, TOPUP, who.account);
      if (token.error) return this.#reject(res, 401, TOPUP, token.error);
      if (!this.store.spendAndCredit(token.paymentHash, who.account, token.sats)) {
        return this.#reject(res, 401, TOPUP, 'token_already_used');
      }
      this.emit('toppedUp', { sats: token.sats });
      return send(res, 200, { credited_sats: token.sats, balance_sats: this.store.balance(who.account) });
    }
    if (!Number.isInteger(sats) || sats < 1 || sats > 100_000) {
      return this.#reject(res, 400, TOPUP, 'sats_must_be_1_to_100000');
    }
    return this.#challenge(res, { action: TOPUP, who, sats, risk: 0, signals: {} });
  }

  /** A client can cap what one request may take from its balance, so a price rise never surprises it. */
  #maxDebit(req) {
    const raw = req.headers['gate-max-sats'];
    return typeof raw === 'string' && /^\d{1,9}$/.test(raw) ? Number(raw) : this.defaultMaxDebit;
  }

  async #challenge(res, { action, who, sats, risk, signals }) {
    // Invoices cost the node a little work and are free to request, so each client gets a few at a time.
    const opening = this.opening.get(who.client) ?? 0;
    if (this.store.openChallenges(who.client, this.now()) + opening >= this.maxOpenChallenges) {
      res.setHeader('Retry-After', String(this.invoiceSeconds));
      return this.#reject(res, 429, action, 'too_many_unpaid_invoices');
    }
    this.opening.set(who.client, opening + 1);
    let invoice, paymentHash;
    try {
      ({ invoice, paymentHash } = await this.lightning.createInvoice({
        sats, memo: `gate: ${action}`, expirySeconds: this.invoiceSeconds,
      }));
    } catch (error) {
      this.emit('lightningError', error);
      return this.#reject(res, 503, action, 'payments_unavailable'); // closed, not open, when the node is down
    } finally {
      const left = this.opening.get(who.client) - 1;
      if (left) this.opening.set(who.client, left);
      else this.opening.delete(who.client);
    }
    const payableUntil = this.now() + this.invoiceSeconds * 1000;
    const validUntil = payableUntil + this.graceSeconds * 1000;
    const caveats = [`action=${action}`, `sats=${sats}`, `expires=${validUntil}`];
    if (action === TOPUP) caveats.push(`account=${who.account}`);
    // bLIP-26 identifier: 2-byte version 0, payment hash, random token id.
    const identifier = Buffer.concat([Buffer.alloc(2), Buffer.from(paymentHash, 'hex'), randomBytes(32)]);
    const macaroon = mint({ rootKey: this.rootKey, identifier, caveats });
    this.store.addChallenge({ paymentHash, client: who.client, payableUntil, validUntil });
    this.emit('challenged', { action, sats, risk, signals, verified: who.verified });
    res.setHeader('WWW-Authenticate', `L402 macaroon="${macaroon}", invoice="${invoice}"`);
    res.setHeader('Gate-Price-Sats', String(sats));
    return send(res, 402, {
      error: 'payment_required', action, price_sats: sats, risk: round(risk),
      signals: Object.fromEntries(Object.entries(signals).filter(([, v]) => v > 0).map(([k, v]) => [k, round(v)])),
      invoice, macaroon, pay_within_seconds: this.invoiceSeconds,
    });
  }

  /**
   * Checks an L402 header without spending it. The preimage is only revealed when the invoice
   * is paid, so a preimage that matches the payment hash is the proof of payment.
   */
  #readToken(header, action, account) {
    const match = /^(?:L402|LSAT) ([A-Za-z0-9+/_=-]{1,2048}):([0-9a-f]{64})$/i.exec(header);
    if (!match) return { error: 'malformed_token' };
    let token;
    try {
      token = parse(match[1]);
    } catch {
      return { error: 'malformed_token' };
    }
    if (!verifySignature(this.rootKey, token)) return { error: 'bad_signature' };
    if (token.identifier.length !== 66 || token.identifier.readUInt16BE(0) !== 0) return { error: 'malformed_token' };
    const paymentHash = token.identifier.subarray(2, 34);
    if (!sha256(Buffer.from(match[2], 'hex')).equals(paymentHash)) return { error: 'wrong_preimage' };

    // Holders may append caveats, so every one of them has to hold, and an unknown one fails.
    let sats;
    let expires;
    let boundAccount;
    for (const caveat of token.caveats.map(String)) {
      const [, key, value] = /^([a-z]+)=(.*)$/s.exec(caveat) ?? [];
      if (key === 'action') {
        if (value !== action) return { error: 'token_is_for_another_action' };
      } else if (key === 'expires') {
        expires = Number(value);
        if (!(expires > this.now())) return { error: 'token_expired' };
      } else if (key === 'sats') {
        if (sats !== undefined && Number(value) !== sats) return { error: 'conflicting_caveats' };
        sats = Number(value);
      } else if (key === 'account') {
        boundAccount = value;
        if (value !== account) return { error: 'token_is_for_another_account' };
      } else {
        return { error: 'unknown_caveat' };
      }
    }
    if (action === TOPUP && boundAccount === undefined) return { error: 'malformed_token' };
    return { paymentHash: paymentHash.toString('hex'), sats };
  }

  #reject(res, status, action, error) {
    this.emit('rejected', { action, status, error });
    return send(res, status, { error });
  }
}

/** Same text, ignoring case, spacing and punctuation. Short texts ("thanks!") repeat innocently, so they don't count. */
function contentFingerprint(text) {
  const plain = String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return plain.length >= 12 ? sha256(plain).toString('hex') : undefined;
}

const round = (n) => Math.round(n * 100) / 100;

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}
