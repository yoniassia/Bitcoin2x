// Minimal Bitcoin Core JSON-RPC client (works with the BTCX node) using only node:http / node:https.
// Auth: rpcuser/rpcpassword, or the node's .cookie file (re-read on every call, so a
// node restart that rotates the cookie needs no explorer restart).

import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';

const MAX_RESPONSE_BYTES = 256 * 1024 * 1024;

export class RpcError extends Error {
  // kind: 'rpc' (the node answered with an error object), 'auth', 'transport'
  constructor(message, { code = null, kind = 'rpc', status = null } = {}) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    this.kind = kind;
    this.status = status;
  }
}

export function createRpcClient({ url, user = '', password = '', cookieFile = '', timeoutMs = 30000 }) {
  const base = new URL(url);
  const transport = base.protocol === 'https:' ? https : http;
  const agent = new transport.Agent({ keepAlive: true, maxSockets: 8 });
  const basePath = base.pathname.replace(/\/$/, '');
  let nextId = 1;

  async function authorization() {
    let credentials = null;
    if (user || password) credentials = `${user}:${password}`;
    else if (cookieFile) {
      try {
        credentials = (await fs.readFile(cookieFile, 'utf8')).trim();
      } catch (err) {
        throw new RpcError(`cannot read RPC cookie file: ${err.code || err.message}`, { kind: 'auth' });
      }
    }
    return credentials ? 'Basic ' + Buffer.from(credentials).toString('base64') : null;
  }

  async function call(method, params = [], { wallet = null, timeout = timeoutMs } = {}) {
    const id = nextId++;
    const body = JSON.stringify({ jsonrpc: '1.0', id, method, params });
    const path = basePath + (wallet ? `/wallet/${encodeURIComponent(wallet)}` : '/');
    const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) };
    const auth = await authorization();
    if (auth) headers.Authorization = auth;

    const { status, text } = await new Promise((resolve, reject) => {
      const req = transport.request(
        { protocol: base.protocol, hostname: base.hostname.replace(/^\[|\]$/g, ''), port: base.port, path, method: 'POST', headers, agent },
        (res) => {
          const chunks = [];
          let size = 0;
          res.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_RESPONSE_BYTES) {
              req.destroy(new RpcError('RPC response too large', { kind: 'transport' }));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
          res.on('error', reject);
        },
      );
      req.setTimeout(timeout, () => req.destroy(new RpcError(`RPC ${method} timed out`, { kind: 'transport' })));
      req.on('error', (err) =>
        reject(err instanceof RpcError ? err : new RpcError(`RPC connection failed: ${err.code || err.message}`, { kind: 'transport' })),
      );
      req.end(body);
    });

    if (status === 401 || status === 403) {
      throw new RpcError(`RPC authentication failed (HTTP ${status})`, { kind: 'auth', status });
    }
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new RpcError(`RPC returned HTTP ${status} without JSON`, { kind: 'transport', status });
    }
    if (json.error) {
      throw new RpcError(String(json.error.message || 'RPC error'), { code: json.error.code ?? null, status });
    }
    if (status !== 200) throw new RpcError(`RPC returned HTTP ${status}`, { kind: 'transport', status });
    return json.result;
  }

  return { call, close: () => agent.destroy() };
}

// Bitcoin Core error codes used below.
export const RPC_INVALID_ADDRESS_OR_KEY = -5; // block / tx not found
export const RPC_INVALID_PARAMETER = -8; // e.g. height out of range, scan already running
export const RPC_WALLET_INSUFFICIENT_FUNDS = -6;

export const isRpcCode = (err, ...codes) => err instanceof RpcError && err.kind === 'rpc' && codes.includes(err.code);
