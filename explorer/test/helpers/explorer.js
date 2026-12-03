// Start the real explorer server against a mock RPC server, plus a small HTTP client.

import http from 'node:http';
import { startServer } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';

export async function startExplorer(mock, env = {}) {
  const config = loadConfig({
    BTCX_RPC_URL: mock ? mock.url : 'http://127.0.0.1:9',
    BTCX_RPC_USER: 'rpcuser',
    BTCX_RPC_PASSWORD: 'rpcpass',
    PORT: '0',
    HOST: '127.0.0.1',
    ...env,
  });
  const logs = [];
  const app = await startServer(config, { logger: { error: (m) => logs.push(m), log() {} } });
  return {
    ...app,
    config,
    logs,
    request: (path, opts) => request(app.url + path, opts),
  };
}

export function request(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const h = { ...headers };
    if (data && !h['Content-Type']) h['Content-Type'] = typeof body === 'string' ? 'application/x-www-form-urlencoded' : 'application/json';
    if (data) h['Content-Length'] = data.length;
    const req = http.request(url, { method, headers: h, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({
          status: res.statusCode,
          headers: res.headers,
          text,
          json() {
            return JSON.parse(text);
          },
        });
      });
    });
    req.on('error', reject);
    req.end(data ?? undefined);
  });
}

// Solve the faucet's arithmetic challenge from its question text.
export function solve(question) {
  const m = /What is (\d+) ([+\-×]) (\d+)\?/.exec(question);
  if (!m) throw new Error(`no challenge in: ${question.slice(0, 80)}`);
  const a = Number(m[1]);
  const b = Number(m[3]);
  return m[2] === '+' ? a + b : m[2] === '-' ? a - b : a * b;
}
