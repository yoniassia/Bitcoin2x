// Talks to an lnd node over its REST API. The gate itself only needs createInvoice, and works
// with lnd's invoice.macaroon, which can't send money. pay() is for the demo's wallets.
import { Agent, request } from 'node:https';

const toHex = (base64) => Buffer.from(base64, 'base64').toString('hex');

export class Lnd {
  constructor({ host, port = 8080, cert, macaroon }) {
    this.options = {
      host, port, ca: cert, agent: new Agent({ keepAlive: true, maxSockets: 32 }),
      headers: { 'Grpc-Metadata-macaroon': macaroon.toString('hex') },
    };
  }

  /** Streaming calls return one JSON object per line; the last one is the final state. */
  call(method, path, body, { timeout = 30_000 } = {}) {
    return new Promise((resolve, reject) => {
      const req = request({ ...this.options, method, path, timeout }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('error', reject);
        res.on('end', () => {
          let data;
          try {
            data = JSON.parse(text.trim().split('\n').at(-1));
          } catch {
            return reject(new Error(`lnd ${path}: ${res.statusCode} ${text.slice(0, 200)}`));
          }
          const error = data.error?.message ?? data.error ?? (res.statusCode >= 400 ? data.message : undefined);
          if (error) return reject(new Error(`lnd ${path}: ${error}`));
          resolve(data.result ?? data);
        });
      });
      req.on('timeout', () => req.destroy(new Error(`lnd ${path}: timed out`)));
      req.on('error', reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  }

  async createInvoice({ sats, memo, expirySeconds }) {
    const r = await this.call('POST', '/v1/invoices', { value: String(sats), memo, expiry: String(expirySeconds) });
    return { invoice: r.payment_request, paymentHash: toHex(r.r_hash) };
  }

  /** Pays an invoice and returns the preimage, which proves the payment. */
  async pay(invoice, { feeLimitSats = 10 } = {}) {
    const r = await this.call(
      'POST', '/v2/router/send',
      { payment_request: invoice, timeout_seconds: 20, fee_limit_sat: String(feeLimitSats), no_inflight_updates: true },
    );
    if (r.status !== 'SUCCEEDED') throw new Error(`payment failed: ${r.failure_reason ?? r.status}`);
    return { preimage: r.payment_preimage, paymentHash: r.payment_hash, sats: Number(r.value_sat), feeSats: Number(r.fee_sat) };
  }

  /** Sats this node holds across its channels. */
  async channelBalance() {
    const { channels = [] } = await this.call('GET', '/v1/channels');
    return channels.reduce((sum, c) => sum + Number(c.local_balance ?? 0), 0);
  }
}
