// Turns what the gate has seen recently into a price.
//
// Each signal is a number from 0 (calm) to 1 (hot). They combine into one risk score, also
// 0 to 1, and the price climbs geometrically from the base price to base * maxMultiplier:
//
//     risk  = 1 - product of (1 - signal)
//     price = ceil(base * maxMultiplier ^ risk)
//
// Shared signals (surge, failures) only count requests that were ADMITTED. An attacker who
// sends requests without paying therefore can't push the price up for everyone else.

const BUCKET_MS = 1000;

/** Counts events per key over a sliding window, with bounded memory. */
export class SlidingCounter {
  constructor({ windowMs, maxKeys = 100_000, now = Date.now }) {
    Object.assign(this, { windowMs, maxKeys, now });
    this.keys = new Map();
  }

  add(key, n = 1) {
    const bucket = Math.floor(this.now() / BUCKET_MS);
    const buckets = this.#live(key) ?? [];
    const last = buckets.at(-1);
    if (last && last[0] === bucket) last[1] += n;
    else buckets.push([bucket, n]);
    // Re-inserting keeps the map ordered by last activity, so the first key is the stalest.
    this.keys.delete(key);
    this.keys.set(key, buckets);
    if (this.keys.size > this.maxKeys) this.keys.delete(this.keys.keys().next().value);
  }

  count(key) {
    return this.#live(key)?.reduce((sum, [, n]) => sum + n, 0) ?? 0;
  }

  clear() {
    this.keys.clear();
  }

  #live(key) {
    const buckets = this.keys.get(key);
    if (!buckets) return undefined;
    const oldest = Math.floor((this.now() - this.windowMs) / BUCKET_MS);
    while (buckets.length && buckets[0][0] <= oldest) buckets.shift();
    if (!buckets.length) {
      this.keys.delete(key);
      return undefined;
    }
    return buckets;
  }
}

/** 0 at or below `calm`, 1 at or above `hot`, straight line in between. */
const ramp = (value, { calm, hot }) => Math.min(1, Math.max(0, (value - calm) / (hot - calm)));

export const DEFAULT_SIGNALS = {
  // Attempts by one client in the last minute, paid or not.
  clientRate: { calm: 10, hot: 60 },
  // Attempts from one network (/24 for IPv4, /48 for IPv6) in the last minute.
  networkRate: { calm: 30, hot: 200 },
  // Unverified requests admitted to this action in the last minute, from everyone.
  surge: { calm: 5, hot: 60 },
  // Share of admitted requests to this action that failed (such as wrong passwords).
  failures: { calm: 0.4, hot: 1, minSamples: 10 },
  // Times the same content was submitted in the last ten minutes.
  duplicates: { calm: 2, hot: 10 },
};

export class Pricing {
  constructor({ signals = {}, maxMultiplier = 50, now = Date.now } = {}) {
    this.signals = { ...DEFAULT_SIGNALS, ...signals };
    this.maxMultiplier = maxMultiplier;
    const minute = { windowMs: 60_000, now };
    this.attempts = new SlidingCounter(minute);
    this.networks = new SlidingCounter(minute);
    this.admitted = new SlidingCounter(minute);
    this.failed = new SlidingCounter(minute);
    this.content = new SlidingCounter({ windowMs: 600_000, now });
  }

  recordAttempt({ client, network, verified }) {
    this.attempts.add(client);
    if (!verified) this.networks.add(network);
  }

  recordAdmitted({ action, verified, fingerprint }) {
    if (!verified) this.admitted.add(action);
    if (fingerprint) this.content.add(`${action}:${fingerprint}`);
  }

  recordFailure({ action, client, verified }) {
    this.failed.add(client);
    if (!verified) this.failed.add(`action:${action}`);
  }

  /** Price in sats for one request, with the signals that led to it. */
  quote({ action, base, client, network, verified = false, fingerprint }) {
    const limits = this.signals;
    const signals = {
      clientRate: ramp(this.attempts.count(client), limits.clientRate),
      duplicates: fingerprint ? ramp(this.content.count(`${action}:${fingerprint}`), limits.duplicates) : 0,
    };
    if (!verified) {
      // Verified users never pay for what strangers are doing.
      const admitted = this.admitted.count(action);
      signals.networkRate = ramp(this.networks.count(network), limits.networkRate);
      signals.surge = ramp(admitted, limits.surge);
      signals.failures =
        admitted >= limits.failures.minSamples
          ? ramp(this.failed.count(`action:${action}`) / admitted, limits.failures)
          : 0;
    }
    const risk = 1 - Object.values(signals).reduce((calm, s) => calm * (1 - s), 1);
    return { sats: Math.ceil(base * this.maxMultiplier ** risk - 1e-9), risk, signals };
  }

  reset() {
    for (const c of [this.attempts, this.networks, this.admitted, this.failed, this.content]) c.clear();
  }
}
