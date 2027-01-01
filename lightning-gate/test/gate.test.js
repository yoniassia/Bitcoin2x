import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gate, addressKeys } from '../src/gate/index.js';
import { mint, parse, verifySignature } from '../src/gate/macaroon.js';
import { Store } from '../src/gate/store.js';
import { parseChallenge } from '../public/l402.js';

const KEY = 'test-user-key';

/** A stand-in Lightning node. The real one is covered by test/e2e.js. */
class FakeLightning {
  preimages = new Map();
  async createInvoice({ sats }) {
    if (this.down) throw new Error('down');
    const preimage = randomBytes(32);
    const invoice = `lnfake${sats}x${this.preimages.size}`;
    this.preimages.set(invoice, preimage.toString('hex'));
    return { invoice, paymentHash: createHash('sha256').update(preimage).digest('hex') };
  }
  pay(invoice) {
    return this.preimages.get(invoice);
  }
}

async function setup(t, options = {}) {
  const clock = { ms: Date.UTC(2027, 0, 1, 12) };
  const lightning = new FakeLightning();
  const store = options.store ?? new Store();
  store.addAccount('u1', KEY);
  const gate = new Gate({
    lightning, store, now: () => clock.ms, clientAddress: (req) => req.headers['test-ip'] ?? '198.51.100.1',
    actions: { signup: { base: 10, anonymousFree: 1, verifiedFree: 2 }, post: { base: 5 }, login: { base: 1, anonymousFree: 100 } },
    ...options,
  });
  const reply = { status: 200 };
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const c of req) text += c;
    req.body = text ? JSON.parse(text) : {};
    if (req.url === '/topup') return gate.topUp(req, res, req.body.sats);
    gate.protect(req.url.slice(1), { content: (r) => r.body.text })(req, res, (error) => {
      res.statusCode = error ? 500 : reply.status;
      res.end(JSON.stringify({ ok: !error }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.close();
    gate.close();
  });
  const send = async (path, headers = {}, body = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: res.status, headers: res.headers, body: await res.json(), via: res.headers.get('gate-admission') };
  };
  const payFor = (res) => {
    const { macaroon, invoice } = parseChallenge(res.headers.get('www-authenticate'));
    return { authorization: `L402 ${macaroon}:${lightning.pay(invoice)}` };
  };
  return { gate, store, lightning, clock, reply, send, payFor };
}

test('macaroons match the reference implementation', () => {
  // Made by pymacaroons 0.13 from the same key, identifier and caveats. It also writes an empty
  // location field, which is optional, so the contents are compared rather than the bytes.
  const reference = parse('AgEAAgRpZC0xAAINYWN0aW9uPXNpZ251cAACB3NhdHM9MTAAAAYgFLcVGMQJ1Ct5bNBtdle5gwZIEB7wEwYOz3We+CexJT0');
  const made = parse(mint({ rootKey: Buffer.from('root'), identifier: Buffer.from('id-1'), caveats: ['action=signup', 'sats=10'] }));
  assert.deepEqual(made, reference);
  assert.ok(verifySignature(Buffer.from('root'), reference));
  assert.ok(!verifySignature(Buffer.from('other'), made));
});

test('malformed macaroons are refused without crashing', () => {
  const good = Buffer.from(mint({ rootKey: Buffer.from('k'), identifier: Buffer.from('id'), caveats: ['a=b'] }), 'base64');
  for (let i = 0; i < good.length; i++) assert.throws(() => parse(good.subarray(0, i).toString('base64')));
  assert.throws(() => parse(Buffer.concat([good, Buffer.from([0])]).toString('base64')));
});

test('a new visitor gets a free request, then pays for the next', async (t) => {
  const { send, payFor } = await setup(t);
  assert.equal((await send('signup')).via, 'free');
  const asked = await send('signup');
  assert.equal(asked.status, 402);
  assert.equal(asked.body.price_sats, 10);
  const paid = await send('signup', payFor(asked));
  assert.equal(paid.status, 200);
  assert.equal(paid.via, 'payment');
  assert.equal(paid.headers.get('gate-charged-sats'), '10');
});

test('a token works once, even when sent many times at the same moment', async (t) => {
  const { send, payFor } = await setup(t);
  const token = payFor(await send('post'));
  const results = await Promise.all(Array.from({ length: 10 }, () => send('post', token)));
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.equal(results.filter((r) => r.body.error === 'token_already_used').length, 9);
});

test('an unpaid, altered, expired or misdirected token is refused', async (t) => {
  const { send, payFor, clock, gate } = await setup(t);
  const asked = await send('post');
  const { macaroon } = parseChallenge(asked.headers.get('www-authenticate'));
  const token = payFor(asked);
  const preimage = token.authorization.split(':')[1];
  const withCaveats = (caveats, rootKey = gate.rootKey) =>
    ({ authorization: `L402 ${mint({ rootKey, identifier: parse(macaroon).identifier, caveats })}:${preimage}` });
  const original = parse(macaroon).caveats.map(String);

  const error = async (path, headers) => (await send(path, headers)).body.error;
  assert.equal(await error('post', { authorization: `L402 ${macaroon}:${'00'.repeat(32)}` }), 'wrong_preimage');
  assert.equal(await error('signup', token), 'token_is_for_another_action');
  assert.equal(await error('post', withCaveats(original, randomBytes(32))), 'bad_signature');
  assert.equal(await error('post', withCaveats([...original, 'color=red'])), 'unknown_caveat');
  assert.equal(await error('post', withCaveats([...original, 'sats=1'])), 'conflicting_caveats');
  assert.equal(await error('post', { authorization: 'L402 nonsense' }), 'malformed_token');
  clock.ms += 301_000;
  assert.equal(await error('post', token), 'token_expired');
});

test('spent tokens stay spent across a restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const first = await setup(t, { store: new Store(join(dir, 'gate.db')) });
  const token = first.payFor(await first.send('post'));
  assert.equal((await first.send('post', token)).status, 200);
  const second = await setup(t, { store: new Store(join(dir, 'gate.db')) });
  assert.equal((await second.send('post', token)).body.error, 'token_already_used');
});

test('a server error gives the payment, balance or free request back', async (t) => {
  const { send, payFor, reply, store } = await setup(t);
  const token = payFor(await send('post'));
  store.credit('u1', 100);
  reply.status = 500;
  assert.equal((await send('post', token)).status, 500);
  assert.equal((await send('post', { 'x-api-key': KEY })).via, 'balance');
  assert.equal((await send('signup')).via, 'free');
  assert.equal(store.balance('u1'), 100);
  reply.status = 200;
  assert.equal((await send('post', token)).status, 200);
  assert.equal((await send('signup')).via, 'free');
});

test('verified users use their quota, then their balance, within the limit they set', async (t) => {
  const { send, store } = await setup(t);
  const me = { 'x-api-key': KEY };
  assert.equal((await send('signup', me)).via, 'quota');
  assert.equal((await send('signup', me)).via, 'quota');
  assert.equal((await send('signup', me)).status, 402);
  store.credit('u1', 15);
  assert.equal((await send('signup', { ...me, 'gate-max-sats': '9' })).status, 402);
  assert.equal((await send('signup', me)).via, 'balance');
  assert.equal(store.balance('u1'), 5);
  assert.equal((await send('signup', me)).status, 402);
});

test('a top-up is credited once, and only to the account that asked for it', async (t) => {
  const { send, payFor, store } = await setup(t);
  store.addAccount('u2', 'other-key');
  const me = { 'x-api-key': KEY };
  assert.equal((await send('topup', {}, { sats: 100 })).status, 401);
  for (const sats of [0, -5, 1.5, '100', 100_001]) assert.equal((await send('topup', me, { sats })).status, 400);
  const token = payFor(await send('topup', me, { sats: 100 }));
  assert.equal((await send('post', token)).body.error, 'token_is_for_another_action');
  assert.equal((await send('topup', { 'x-api-key': 'other-key', ...token })).body.error, 'token_is_for_another_account');
  const results = await Promise.all([1, 2, 3].map(() => send('topup', { ...me, ...token })));
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.equal(store.balance('u1'), 100);
  const forPost = payFor(await send('post'));
  assert.equal((await send('topup', { ...me, ...forPost })).body.error, 'token_is_for_another_action');
});

test('a surge raises the price and pauses free requests, but not for verified users', async (t) => {
  const { send, payFor, clock } = await setup(t);
  for (let i = 0; i < 40; i++) {
    const ip = { 'test-ip': `10.0.${i}.1` };
    const r = await send('signup', ip);
    if (r.status === 402) await send('signup', { ...ip, ...payFor(r) });
  }
  const stranger = await send('signup', { 'test-ip': '203.0.113.9' });
  assert.equal(stranger.status, 402, 'the first request is no longer free');
  assert.ok(stranger.body.price_sats > 50, `price was ${stranger.body.price_sats}`);
  assert.ok(stranger.body.signals.surge > 0.5);
  assert.equal((await send('signup', { 'x-api-key': KEY })).via, 'quota');
  clock.ms += 61_000;
  assert.equal((await send('signup', { 'test-ip': '203.0.113.9' })).via, 'free');
});

test("requests that don't pay can't raise the price for anyone else", async (t) => {
  const { send } = await setup(t);
  for (let i = 0; i < 100; i++) assert.equal((await send('post', { 'test-ip': `10.0.${i}.1` })).status, 402);
  assert.equal((await send('post', { 'test-ip': '203.0.113.9' })).body.price_sats, 5);
});

test('failed logins and repeated content raise the price', async (t) => {
  const { send, payFor, reply } = await setup(t);
  reply.status = 401;
  for (let i = 0; i < 12; i++) await send('login', { 'test-ip': `10.0.${i}.1` });
  reply.status = 200;
  const asked = await send('login', { 'test-ip': '203.0.113.9' });
  assert.equal(asked.body.signals.failures, 1);
  assert.equal(asked.body.price_sats, 50);

  const spam = { text: 'Buy my coins today!' };
  for (let i = 0; i < 6; i++) {
    const ip = { 'test-ip': `10.1.${i}.1` };
    await send('post', { ...ip, ...payFor(await send('post', ip)) }, { text: `BUY my coins, today${'!'.repeat(i)}` });
  }
  const again = await send('post', { 'test-ip': '203.0.113.9' }, spam);
  const original = await send('post', { 'test-ip': '203.0.113.9' }, { text: 'Something else entirely' });
  assert.equal(again.body.signals.duplicates, 0.5);
  assert.ok(again.body.price_sats > original.body.price_sats);
});

test('unpaid invoices are limited per client, also when requested all at once', async (t) => {
  const { send, lightning } = await setup(t, { maxOpenChallenges: 5 });
  const results = await Promise.all(Array.from({ length: 30 }, () => send('post')));
  assert.equal(results.filter((r) => r.status === 402).length, 5);
  assert.equal(results.filter((r) => r.status === 429).length, 25);
  assert.equal(lightning.preimages.size, 5);
  assert.equal((await send('post', { 'test-ip': '10.0.0.1' })).status, 402);
});

test('when the Lightning node is down, paid access closes and free access keeps working', async (t) => {
  const { send, lightning } = await setup(t);
  lightning.down = true;
  assert.equal((await send('post')).status, 503);
  assert.equal((await send('signup', { 'x-api-key': KEY })).via, 'quota');
});

test('addresses are grouped by who controls them', () => {
  assert.deepEqual(addressKeys('::ffff:203.0.113.9'), { client: 'ip:203.0.113.9', network: 'net:203.0.113.0/24' });
  assert.equal(addressKeys('2001:db8:1:2:aaaa::1').client, addressKeys('2001:0db8:1:2::ffff').client);
  assert.notEqual(addressKeys('2001:db8:1:2::1').client, addressKeys('2001:db8:1:3::1').client);
});
