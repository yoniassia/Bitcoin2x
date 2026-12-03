// HTTP layer: routing, body limits, security headers, error handling.

import http from 'node:http';
import { createChain } from './chain.js';
import { HttpError } from './errors.js';
import { ClaimStore, clientIp, createChallenger, createFaucet } from './faucet.js';
import { SECURITY_HEADERS } from './html.js';
import { createRpcClient, RpcError } from './rpc.js';
import * as views from './views.js';

export const MAX_BODY_BYTES = 8 * 1024;

function send(req, res, status, type, body, headers = {}) {
  const buf = Buffer.from(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': type,
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(req.method === 'HEAD' ? undefined : buf);
}

const sendHtml = (req, res, status, body, headers) => send(req, res, status, 'text/html; charset=utf-8', body, headers);
const sendJson = (req, res, status, obj, headers) =>
  send(req, res, status, 'application/json; charset=utf-8', JSON.stringify(obj, null, 2) + '\n', {
    'Access-Control-Allow-Origin': '*',
    ...headers,
  });

function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      reject(new HttpError(413, 'Request body too large.'));
      return;
    }
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        reject(new HttpError(413, 'Request body too large.'));
        req.pause();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!done) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (!done) reject(err);
    });
  });
}

async function readForm(req) {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const text = await readBody(req);
  if (type === 'application/json') {
    try {
      const obj = JSON.parse(text || '{}');
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('not an object');
      return obj;
    } catch {
      throw new HttpError(400, 'Body is not a JSON object.');
    }
  }
  if (type === 'application/x-www-form-urlencoded' || type === '') {
    return Object.fromEntries(new URLSearchParams(text));
  }
  throw new HttpError(415, 'Send application/json or a form.');
}

const str = (v) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

export function createHandler({ config, chain, faucet, logger = console }) {
  const cachePublic = { 'Cache-Control': 'public, max-age=10' };

  async function route(req, res, url) {
    let parts;
    try {
      parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    } catch {
      throw new HttpError(400, 'Malformed URL.');
    }
    const api = parts[0] === 'api';
    if (api) parts.shift();
    const [section, id, extra] = parts;
    const isGet = req.method === 'GET' || req.method === 'HEAD';
    const isFaucet = section === 'faucet' && parts.length === 1;

    if (!isGet && !(isFaucet && req.method === 'POST')) {
      throw new HttpError(405, 'Method not allowed.');
    }
    if (extra !== undefined) throw new HttpError(404, 'Page not found.');

    if (!api && section === 'healthz' && !id) {
      const h = await chain.health().catch(() => null);
      return send(req, res, h ? 200 : 503, 'text/plain; charset=utf-8', h ? `ok ${h.height}\n` : 'node unavailable\n');
    }

    if (section === undefined) {
      const m = await chain.home();
      return api ? sendJson(req, res, 200, m, cachePublic) : sendHtml(req, res, 200, views.homePage(config, m), cachePublic);
    }

    if (section === 'block' && id) {
      const page = Number(url.searchParams.get('page') || 1);
      const m = await chain.block(id, Number.isInteger(page) ? page : 1);
      return api ? sendJson(req, res, 200, m, cachePublic) : sendHtml(req, res, 200, views.blockPage(config, m), cachePublic);
    }

    if (section === 'tx' && id) {
      const m = await chain.tx(id);
      return api ? sendJson(req, res, 200, m, cachePublic) : sendHtml(req, res, 200, views.txPage(config, m), cachePublic);
    }

    if (section === 'address' && id) {
      const m = await chain.address(id);
      return api ? sendJson(req, res, 200, m, cachePublic) : sendHtml(req, res, 200, views.addressPage(config, m), cachePublic);
    }

    if (section === 'search' && !id) {
      const q = (url.searchParams.get('q') || '').slice(0, 256);
      const r = await chain.search(q);
      if (api) return sendJson(req, res, r.path ? 200 : 404, r);
      if (r.path) {
        res.writeHead(303, { ...SECURITY_HEADERS, Location: r.path, 'Cache-Control': 'no-store', 'Content-Length': 0 });
        return res.end();
      }
      const message = q.trim()
        ? `No block, transaction or address matches “${q.trim().slice(0, 128)}”.`
        : 'Enter a block height, block hash, transaction id or address.';
      return sendHtml(req, res, q.trim() ? 404 : 400, views.messagePage(config, { title: 'Nothing found', message, q: q.trim() }));
    }

    if (isFaucet) return faucetRoute(req, res, api);

    throw new HttpError(404, 'Page not found.');
  }

  async function faucetRoute(req, res, api) {
    if (req.method !== 'POST') {
      const status = await faucet.status();
      const challenge = faucet.enabled ? faucet.challenge() : null;
      if (api) return sendJson(req, res, 200, { ...status, challenge });
      return sendHtml(req, res, 200, views.faucetPage(config, { status, challenge }));
    }

    const form = await readForm(req); // enforces the body limit before any RPC call
    const input = {
      address: str(form.address).trim(),
      token: str(form.token),
      answer: str(form.answer),
      ip: clientIp(req, config.trustProxy),
    };
    let result = null;
    let error = null;
    try {
      result = await faucet.claim(input);
    } catch (err) {
      error = toPublicError(err);
    }
    const headers = error?.retryAfterSeconds ? { 'Retry-After': String(error.retryAfterSeconds) } : {};
    if (api) {
      return result
        ? sendJson(req, res, 200, { ...result, explorerPath: `/tx/${result.txid}` })
        : sendJson(req, res, error.status, { ok: false, error: error.message }, headers);
    }
    const page = views.faucetPage(config, {
      status: await faucet.status(),
      challenge: faucet.challenge(),
      result,
      error: error?.message,
      address: result ? '' : input.address,
    });
    return sendHtml(req, res, result ? 200 : error.status, page, headers);
  }

  function toPublicError(err) {
    if (err instanceof HttpError) return { status: err.status, message: err.publicMessage, retryAfterSeconds: err.retryAfterSeconds };
    // RPC failures and bugs: log the detail, show a generic message.
    logger.error(`[btcx-explorer] ${err instanceof RpcError ? `rpc (${err.kind}${err.code !== null ? ` ${err.code}` : ''})` : 'error'}: ${err.message}`);
    if (err instanceof RpcError) return { status: 502, message: 'The node is unavailable or returned an error. Please try again later.' };
    return { status: 500, message: 'Something went wrong. Please try again later.' };
  }

  return async function handler(req, res) {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      url = new URL('http://localhost/');
    }
    try {
      await route(req, res, url);
    } catch (err) {
      const e = toPublicError(err);
      const headers = e.status === 405 ? { Allow: 'GET, HEAD, POST' } : {};
      if (e.status === 413) headers.Connection = 'close';
      if (res.headersSent) return res.destroy();
      if (url.pathname.startsWith('/api')) return sendJson(req, res, e.status, { error: e.message }, headers);
      const title = e.status === 404 ? 'Not found' : e.status < 500 ? 'Bad request' : 'Unavailable';
      return sendHtml(req, res, e.status, views.messagePage(config, { title, message: e.message }), headers);
    }
  };
}

// Build everything from a config object (see config.js) and listen.
export async function startServer(config, { logger = console, rpc = null } = {}) {
  rpc = rpc ?? createRpcClient(config.rpc);
  const chain = createChain(rpc);
  const store = await new ClaimStore({
    file: config.faucet.wallet ? config.faucet.logFile : null,
    cooldownMs: config.faucet.cooldownHours * 3600 * 1000,
    maxPerHour: config.faucet.maxPerHour,
  }).load();
  const faucet = createFaucet({ config, rpc, store, challenger: createChallenger(config.faucet.secret) });
  const server = http.createServer(createHandler({ config, chain, faucet, logger }));
  server.headersTimeout = 15000;
  server.requestTimeout = 30000;
  server.keepAliveTimeout = 5000;
  server.maxHeadersCount = 50;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, resolve);
  });
  const { port } = server.address();
  return {
    server,
    port,
    url: `http://${config.host.includes(':') ? `[${config.host}]` : config.host}:${port}`,
    store,
    async close() {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections?.();
      await closed;
      rpc.close?.();
    },
  };
}
