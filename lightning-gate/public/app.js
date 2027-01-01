import { requestWithPayment } from './l402.js';

const $ = (selector) => document.querySelector(selector);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const plural = (n, word) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;

const LABELS = {
  signup: 'Sign up', login: 'Log in', post: 'Post a message', data: 'Call the data API',
};
const ATTACK_LABELS = { signup: 'Mass sign-ups', login: 'Password guessing', post: 'Spam posts' };
const SIGNAL_LABELS = {
  clientRate: 'one client sending a lot', networkRate: 'one network sending a lot', surge: 'an unusual number of requests',
  failures: 'many failed attempts', duplicates: 'the same content repeated',
};
const ERRORS = {
  too_many_unpaid_invoices: 'Too many unpaid invoices. Pay one, or wait two minutes.',
  payments_unavailable: 'The Lightning node is not answering.',
};
const BODIES = {
  signup: () => ({ username: `person-${Math.random().toString(36).slice(2, 8)}`, password: 'my-password' }),
  login: () => ({ username: 'alice', password: 'demo-password' }),
  post: () => ({ text: `Hello from a real person at ${new Date().toLocaleTimeString()}` }),
  data: () => ({}),
};

let state;

async function call(path, body, headers = {}) {
  const res = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { status: res.status, headers: Object.fromEntries(res.headers), body: await res.json() };
}

// ---- Using it as a person ----

const isVerified = () => $('input[name=who]:checked').value === 'verified';
const short = (text, n = 42) => (text.length > n ? `${text.slice(0, n)}…` : text);

function log(title, detail, className = '') {
  $('#wire').append(el('li', { className }, el('b', { textContent: title }), detail ? el('br') : '', detail ?? ''));
}

async function act(path, body, limit) {
  $('#wire').replaceChildren();
  const identity = isVerified() ? { 'x-api-key': 'demo-verified-user' } : {};
  document.querySelectorAll('#actions button, #topup').forEach((b) => (b.disabled = true));
  try {
    const result = await requestWithPayment({
      send: async (headers) => {
        log(`POST ${path}`, headers.authorization ? `Authorization: ${short(headers.authorization, 30)}:${headers.authorization.slice(-64).slice(0, 12)}…` : isVerified() ? 'X-Api-Key: demo-verified-user' : 'no credentials');
        const response = await call(path, body, { ...identity, ...headers });
        const via = response.headers['gate-admission'];
        const how = { free: 'Free: within the daily allowance for new visitors', quota: 'Free: within the daily quota for verified users', balance: `${response.headers['gate-charged-sats']} sats taken from the prepaid balance`, payment: `Paid ${plural(Number(response.headers['gate-charged-sats']), 'sat')}` }[via];
        if (response.status === 402) log('402 Payment Required', `${plural(response.body.price_sats, 'sat')}. Invoice: ${short(response.body.invoice)}`);
        else log(`${response.status} ${response.status < 300 ? 'Accepted' : 'Not accepted'}`, how ?? (response.body.credited_sats && `${plural(response.body.credited_sats, 'sat')} added to your balance`) ?? ERRORS[response.body.error] ?? JSON.stringify(response.body));
        return response;
      },
      accept: (sats) => sats <= limit,
      pay: async (invoice) => {
        const started = performance.now();
        const paid = await call('/demo/wallet/pay', { invoice });
        if (paid.status !== 200) throw new Error(paid.body.error);
        log(`Lightning payment: ${plural(paid.body.sats, 'sat')}`, `settled in ${Math.round(performance.now() - started)} ms, fee ${paid.body.feeSats}. Preimage: ${paid.body.preimage.slice(0, 16)}…`, 'pay');
        return paid.body;
      },
    });
    if (result.declinedSats) log('Not paid', $('#autopay').checked ? `That's more than your limit of ${limit} sats.` : 'Automatic payment is off.');
  } catch (error) {
    log('Something went wrong', error.message);
  }
  document.querySelectorAll('#actions button, #topup').forEach((b) => (b.disabled = false));
  refreshWallet();
  refresh();
}

for (const action of Object.keys(LABELS)) {
  const button = el('button', { type: 'button' }, LABELS[action], el('span'));
  button.dataset.action = action;
  button.onclick = () => act(`/api/${action}`, BODIES[action](), $('#autopay').checked ? Number($('#autopay-max').value) : -1);
  $('#actions').append(button);
  $('#watch').append(el('option', { value: action, textContent: LABELS[action] }));
}
$('#topup').onclick = () => act('/api/topup', { sats: 100 }, 100);
document.querySelectorAll('input[name=who]').forEach((r) => (r.onchange = render));
$('#watch').onchange = render;
$('#calm').onclick = () => call('/demo/calm', {}).then(refresh);

async function refreshWallet() {
  const { status, body } = await call('/demo/wallet');
  if (status === 200) $('#wallet').textContent = `Your demo wallet holds ${body.sats.toLocaleString('en')} test sats.`;
}

// ---- The swarm ----

// Starting guesses at what one action is worth to an attacker. Change them on the page.
const WORTH = { signup: 50, login: 2, post: 10 };
$('#swarm [name=action]').onchange = (e) => ($('#swarm [name=maxSats]').value = WORTH[e.target.value]);

$('#swarm').onsubmit = async (event) => {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(event.target));
  body.gated = event.submitter.value === 'true';
  $('#watch').value = body.action;
  await call('/demo/swarm', body);
  refresh();
};
$('#stop').onclick = () => call('/demo/swarm/stop', {});

function renderRuns() {
  const live = state.swarm;
  const runs = state.runs.filter((r) => !(live?.running && r.action === live.action && r.gated === live.gated));
  if (live?.running) runs.unshift(live);
  $('#runs').hidden = !runs.length;
  $('#runs tbody').replaceChildren(...runs.map((r) => el('tr', {}, ...[
    `${ATTACK_LABELS[r.action]}${r.running ? ' (running)' : ''}`, r.gated ? 'On' : 'Off', r.attempts, r.acceptedFree, r.acceptedPaid,
    r.tooExpensive + r.outOfBudget + r.refused + r.errors,
    r.acceptedPaid ? (r.lowestPaid === r.highestPaid ? plural(r.lowestPaid, 'sat') : `${r.lowestPaid} to ${r.highestPaid} sats`) : 'none', plural(r.spentSats, 'sat'),
  ].map((value, i) => el('td', { textContent: value.toLocaleString('en'), className: i > 1 ? 'n' : '' })))));
  const busy = Boolean(live?.running);
  document.querySelectorAll('#swarm button[name=gated]').forEach((b) => (b.disabled = busy || !state.ready));
  $('#stop').hidden = !busy;
  const paid = state.runs.find((r) => r.gated && r.acceptedPaid);
  $('#cost').hidden = !paid;
  if (paid) {
    const average = paid.spentSats / paid.acceptedPaid;
    $('#cost').textContent = `On ${ATTACK_LABELS[paid.action].toLowerCase()}, bots paid ${average.toFixed(0)} sats on average for each request that got in by paying. If bitcoin were at $100,000, that would be about $${(average / 1000).toFixed(3)} each.`;
  }
}

let trailFor;

/** Loads the trail once, and again after each finished run. */
async function refreshTrail() {
  const key = state.swarm?.running ? trailFor : `ready ${state.runs.map((r) => r.startedAt)}`;
  if (!state.ready || key === trailFor) return;
  trailFor = key;
  const { status, body } = await call('/demo/trail');
  if (status !== 200) return;
  $('#chain').replaceChildren(...body.chain.map((t) => el('li', {},
    `${t.step}: ${plural(t.sats, 'sat')}, block ${t.block}`,
    el('code', { textContent: `address ${t.address}` }), el('code', { textContent: `transaction ${t.txid}` }))));
  const p = body.platform;
  $('#record').replaceChildren(...(p ? [
    ['Amount', plural(p.sats, 'sat')], ['For', p.memo.replace('gate: ', '')], ['Paid at', new Date(p.paidAt).toLocaleTimeString()],
    ['Payment hash', el('code', { textContent: p.paymentHash })], ['Came in through', `channel ${p.channel}, the bots' own in this demo. Usually it belongs to a node in between.`], ["Payer's address", 'not in the record'],
  ] : [['None yet', 'run an attack with the gate on']]).flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', {}, v)]));
  $('#trail').hidden = false;
}

// ---- Charts ----

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs, text) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
};
const SPAN = 180;
const BIN = 3;
const hover = new Map();

/** Draws axes and hover; `draw` adds the marks. `rows` are oldest first, one per bin. */
function chart(id, rows, max, draw, describe) {
  const box = $(id);
  const width = box.clientWidth;
  const height = box.clientHeight;
  const m = { left: 44, right: 8, top: 14, bottom: 22 };
  const step = (width - m.left - m.right) / rows.length;
  const x = (i) => m.left + i * step;
  const y = (v) => height - m.bottom - (v / max) * (height - m.top - m.bottom);
  const root = svg('svg', { role: 'img', 'aria-label': box.parentElement.querySelector('figcaption').textContent.replace(/\s+/g, ' ').trim() });
  for (const v of [0, max / 2, max]) {
    root.append(svg('line', { x1: m.left, x2: width - m.right, y1: y(v), y2: y(v), class: v ? 'grid' : 'base' }));
    root.append(svg('text', { x: m.left - 8, y: y(v) + 4, 'text-anchor': 'end' }, v.toLocaleString('en')));
  }
  for (const ago of [180, 120, 60, 0]) {
    root.append(svg('text', { x: x((SPAN - ago) / BIN), y: height - 4, 'text-anchor': ago === 180 ? 'start' : ago ? 'middle' : 'end' }, ago ? `${ago / 60} min ago` : 'now'));
  }
  draw(root, { x, y, step });
  box.replaceChildren(root);

  const i = hover.get(id);
  if (i !== undefined && rows[i]) {
    root.append(svg('line', { x1: x(i + 0.5), x2: x(i + 0.5), y1: m.top, y2: height - m.bottom, class: 'hair' }));
    const tip = el('div', { className: 'tip' }, ...describe(rows[i]), el('small', { textContent: `${(rows.length - i) * BIN} s ago` }));
    box.append(tip);
    tip.style.left = `${Math.min(x(i) + 12, width - tip.offsetWidth)}px`;
  }
  box.onpointermove = (e) => {
    const at = Math.floor((e.clientX - box.getBoundingClientRect().left - m.left) / step);
    hover.set(id, Math.min(rows.length - 1, Math.max(0, at)));
    renderCharts();
  };
  box.onpointerleave = () => {
    hover.delete(id);
    renderCharts();
  };
}

/** A round axis top that is easy to halve. */
const niceMax = (v) => [10, 20, 40, 60, 100, 200, 400, 600, 1000, 2000, 4000, 6000, 10000].find((n) => n >= v) ?? v;

function binned(action) {
  const end = state.series.at(-1)?.t ?? 0;
  const rows = Array.from({ length: SPAN / BIN }, () => ({ price: null, admitted: 0, challenged: 0 }));
  for (const s of state.series) {
    const r = rows[rows.length - 1 - Math.floor((end - s.t) / BIN)];
    const a = s.actions[action];
    if (!r) continue;
    r.price = Math.max(r.price ?? 0, a.price);
    r.admitted += a.admitted;
    r.challenged += a.challenged;
  }
  return rows;
}

function renderCharts() {
  const rows = binned($('#watch').value);
  chart('#price-chart', rows, niceMax(Math.max(...rows.map((r) => r.price ?? 0))), (root, { x, y, step }) => {
    let d = '';
    rows.forEach((r, i) => {
      if (r.price === null) return;
      d += `${d ? 'L' : 'M'}${x(i)},${y(r.price)}L${x(i) + step},${y(r.price)}`;
    });
    root.append(svg('path', { d, class: 'price' }));
  }, (r) => [r.price === null ? 'no data yet' : plural(r.price, 'sat')]);

  chart('#traffic-chart', rows, niceMax(Math.max(...rows.map((r) => r.admitted + r.challenged))), (root, { x, y, step }) => {
    const width = Math.max(1, step - 2);
    rows.forEach((r, i) => {
      const split = y(r.admitted);
      const top = y(r.admitted + r.challenged);
      if (r.admitted) root.append(svg('rect', { x: x(i) + 1, y: split, width, height: y(0) - split, fill: 'var(--s-in)' }));
      if (r.challenged) root.append(svg('rect', { x: x(i) + 1, y: top, width, height: Math.max(1, split - top - (r.admitted ? 2 : 0)), fill: 'var(--s-ask)' }));
    });
  }, (r) => [`${r.admitted} let through, ${r.challenged} asked to pay`]);

  if ($('details').open) {
    $('#series tbody').replaceChildren(...rows.map((r, i) => [r, (rows.length - i) * BIN]).filter(([r]) => r.price !== null).reverse().map(([r, ago]) =>
      el('tr', {}, ...[ago, r.price, r.admitted, r.challenged].map((v, i) => el('td', { textContent: v, className: i ? 'n' : '' })))));
  }
}

// ---- Keeping up to date ----

function render() {
  if (!state) return;
  $('#starting').hidden = state.ready;
  $('#starting').textContent = `${state.step}. The first start takes about half a minute.`;
  const verified = isVerified();
  for (const button of document.querySelectorAll('#actions button')) {
    const a = state.actions[button.dataset.action];
    const who = verified ? 'verified' : 'visitor';
    const left = (verified ? a.verifiedFree : a.anonymousFree) - state[who].quotaUsed[button.dataset.action];
    button.querySelector('span').textContent = verified
      ? (left > 0 ? `${left} free left today` : `from ${plural(a.base, 'sat')}`)
      : a.now.risk > state.freeTierMaxRisk ? `${plural(a.now.sats, 'sat')}, free allowance paused` : left > 0 ? `${left} free left today, then ${plural(a.now.sats, 'sat')}` : plural(a.now.sats, 'sat');
  }
  $('#balance-line').hidden = !verified;
  $('#balance').textContent = `Prepaid balance: ${plural(state.verified.balance, 'sat')}.`;

  const { base, now } = state.actions[$('#watch').value];
  const reasons = Object.entries(now.signals).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k]) => SIGNAL_LABELS[k]);
  $('#why').textContent = now.sats > base
    ? `${plural(now.sats, 'sat')}, up from ${base}, because of ${reasons.join(' and ')}.`
    : `${plural(now.sats, 'sat')}, the base price. Traffic is calm.`;
  renderRuns();
  renderCharts();
}

async function refresh() {
  try {
    const wasReady = state?.ready;
    state = (await call('/demo/state')).body;
    if (state.ready && !wasReady) refreshWallet();
    render();
    refreshTrail();
  } catch {
    $('#starting').hidden = false;
    $('#starting').textContent = 'The demo server is not answering. Trying again.';
  }
}

window.addEventListener('resize', render);
await refresh();
setInterval(refresh, 1000);
