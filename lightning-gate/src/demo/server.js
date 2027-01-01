// The demo: a tiny platform (sign-up, login, posts, a data API) behind the gate, a page to try
// it from, and controls for the two wallets and the bot swarm. Runs inside docker compose.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Gate, addressKeys } from '../gate/index.js';
import { Store } from '../gate/store.js';
import { bootstrap } from './bootstrap.js';
import { ATTACKS, runSwarm } from './swarm.js';
import { onChainTrail, platformRecord } from './trail.js';

const PORT = Number(process.env.PORT ?? 8402);
const VERIFIED_KEY = 'demo-verified-user';
const SERIES_SECONDS = 180;

// Base price in sats, and free requests per day.
const ACTIONS = {
  signup: { base: 10, anonymousFree: 1, verifiedFree: 5 },
  login: { base: 1, anonymousFree: 3, verifiedFree: 50 },
  post: { base: 5, anonymousFree: 1, verifiedFree: 20 },
  data: { base: 1, anonymousFree: 5, verifiedFree: 100 },
};

// ---- The platform being protected. It knows nothing about payments. ----

const users = new Map([['alice', 'demo-password']]);
const posts = [];

const platform = {
  signup(req, res) {
    const { username, password } = req.body;
    if (!/^[\w-]{3,40}$/.test(username ?? '') || !password) return json(res, 400, { error: 'username_and_password_required' });
    if (users.has(username)) return json(res, 409, { error: 'username_taken' });
    users.set(username, password);
    if (users.size > 10_000) users.delete([...users.keys()][1]); // keeps alice
    return json(res, 201, { created: username });
  },
  login(req, res) {
    const { username, password } = req.body;
    const ok = users.has(username) && users.get(username) === password;
    return ok ? json(res, 200, { welcome: username }) : json(res, 401, { error: 'wrong_username_or_password' });
  },
  post(req, res) {
    const text = String(req.body.text ?? '').slice(0, 280);
    if (!text) return json(res, 400, { error: 'text_required' });
    posts.unshift({ text, at: Date.now() });
    posts.length = Math.min(posts.length, 50);
    return json(res, 201, { posted: text });
  },
  data(req, res) {
    return json(res, 200, { example: 'sample data, not a live feed', value: Math.round(Math.random() * 1000) });
  },
};

// ---- Wiring ----

const status = { ready: false, step: 'Starting' };
let wallets;
const store = new Store(process.env.GATE_DB);
store.addAccount('demo-user', VERIFIED_KEY);
const gate = new Gate({
  store,
  actions: ACTIONS,
  lightning: { createInvoice: (invoice) => wallets.gate.createInvoice(invoice) },
});
gate.on('lightningError', (error) => console.error(error.message));

const guards = Object.fromEntries(
  Object.keys(ACTIONS).map((a) => [a, gate.protect(a, a === 'post' ? { content: (req) => req.body.text } : {})]),
);

// One row per second and action, for the charts.
const series = [];
const totals = { admitted: 0, challenged: 0, earnedSats: 0 };
function row() {
  const t = Math.floor(Date.now() / 1000);
  let last = series.at(-1);
  if (last?.t !== t) {
    series.push((last = { t, actions: Object.fromEntries(Object.keys(ACTIONS).map((a) => [a, { price: newVisitorQuote(a).sats, admitted: 0, challenged: 0 }])) }));
    while (series[0].t <= t - SERIES_SECONDS) series.shift();
  }
  return last;
}
// 192.0.2.1 is a documentation address: a stand-in for somebody the gate has never seen.
const newVisitorQuote = (action) => gate.quote(action, { ...addressKeys('192.0.2.1'), verified: false });
gate.on('admitted', ({ action, via, sats }) => {
  row().actions[action].admitted++;
  totals.admitted++;
  if (via === 'payment') totals.earnedSats += sats;
});
gate.on('toppedUp', ({ sats }) => (totals.earnedSats += sats));
gate.on('challenged', ({ action }) => {
  if (ACTIONS[action]) row().actions[action].challenged++;
  totals.challenged++;
});
setInterval(row, 1000).unref();

let lastSwarmPayment; // payment hash, kept when a later run pays nothing
let swarm; // { tally, controller }
const lastRuns = {}; // `${action}:${gated}` -> tally

const quotaUsed = (client) => {
  const today = Math.floor(Date.now() / 86_400_000);
  return Object.fromEntries(Object.keys(ACTIONS).map((a) => [a, store.quotaUsed(client, a, today)]));
};

const int = (value, min, max, fallback) => Math.min(max, Math.max(min, Number.isFinite(Number(value ?? NaN)) ? Math.round(Number(value)) : fallback));

const demo = {
  'GET /demo/state': async (req, res) => json(res, 200, {
    ...status,
    actions: Object.fromEntries(Object.entries(ACTIONS).map(([a, config]) => [a, { ...config, now: newVisitorQuote(a) }])),
    freeTierMaxRisk: gate.freeTierMaxRisk,
    visitor: { quotaUsed: quotaUsed(gate.identify(req).client) },
    verified: { balance: store.balance('demo-user'), quotaUsed: quotaUsed('account:demo-user') },
    totals, series, swarm: swarm?.tally, runs: Object.values(lastRuns), posts: posts.slice(0, 5),
  }),
  'POST /demo/wallet/pay': async (req, res) => {
    try {
      return json(res, 200, await wallets.user.pay(String(req.body.invoice)));
    } catch (error) {
      return json(res, 502, { error: error.message });
    }
  },
  'GET /demo/wallet': async (req, res) => json(res, 200, { sats: await wallets.user.channelBalance() }),
  'GET /demo/trail': async (req, res) => json(res, 200, {
    chain: await onChainTrail(wallets),
    platform: lastSwarmPayment ? await platformRecord(wallets.gate, lastSwarmPayment) : null,
  }),
  'POST /demo/swarm': async (req, res) => {
    if (swarm?.tally.running) return json(res, 409, { error: 'a_swarm_is_already_running' });
    const b = req.body;
    if (!Object.hasOwn(ATTACKS, b.action)) return json(res, 400, { error: 'unknown_attack' });
    const controller = new AbortController();
    const tally = {};
    swarm = { tally, controller };
    runSwarm({
      port: PORT, wallet: wallets.swarm, action: b.action, gated: b.gated !== false, signal: controller.signal, tally,
      bots: int(b.bots, 1, 200, 60), requestsPerBot: int(b.requestsPerBot, 1, 20, 5),
      maxSats: int(b.maxSats, 0, 5000, 50), budgetSats: int(b.budgetSats, 0, 200_000, 5000),
    }).then((t) => {
      lastRuns[`${t.action}:${t.gated}`] = t;
      lastSwarmPayment = t.lastPaymentHash ?? lastSwarmPayment;
    });
    return json(res, 202, tally);
  },
  'POST /demo/swarm/stop': async (req, res) => {
    swarm?.controller.abort();
    return json(res, 200, {});
  },
  'POST /demo/calm': async (req, res) => {
    gate.pricing.reset(); // skips the one-minute wait for prices to come back down
    return json(res, 200, {});
  },
};

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript'],
  '/l402.js': ['l402.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 16_384) throw Object.assign(new Error('body_too_large'), { status: 413 });
  }
  if (!text) return {};
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object') return body;
  } catch { /* reported below */ }
  throw Object.assign(new Error('invalid_json'), { status: 400 });
}

async function handle(req, res) {
  const path = req.url.split('?')[0];
  if (req.method === 'GET' && Object.hasOwn(FILES, path)) {
    const [file, type] = FILES[path];
    const body = await readFile(new URL(`../../public/${file}`, import.meta.url));
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'" });
    return res.end(body);
  }
  const route = demo[`${req.method} ${path}`];
  const [, area, action] = /^\/(api|ungated)\/(\w+)$/.exec(path) ?? [];
  const known = req.method === 'POST' && (path === '/api/topup' || (area && Object.hasOwn(platform, action)));
  if (!route && !known) return json(res, 404, { error: 'not_found' });
  if (!status.ready && path !== '/demo/state') return json(res, 503, { error: 'still_starting', step: status.step });

  req.body = await readBody(req);
  if (route) return route(req, res);
  if (path === '/api/topup') return gate.topUp(req, res, req.body.sats);
  if (area === 'ungated') return platform[action](req, res); // the same handler, for comparison
  return guards[action](req, res, (error) => {
    if (error) throw error;
    return platform[action](req, res);
  });
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    if (!error.status) console.error(error);
    if (!res.headersSent) json(res, error.status ?? 500, { error: error.status ? error.message : 'internal_error' });
  });
});
server.listen(PORT, () => console.log(`Open http://localhost:${PORT}`));

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));

wallets = await bootstrap({
  bitcoindUrl: process.env.BITCOIND_URL ?? 'http://demo:demo@127.0.0.1:18443',
  lndDir: process.env.LND_DIR ?? '/lnd',
  onStep: (step) => {
    status.step = step;
    console.log(step);
  },
});
Object.assign(status, { ready: true, step: 'Ready' });
console.log('Ready');
