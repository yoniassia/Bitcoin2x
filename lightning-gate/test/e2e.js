// Runs against the live demo (docker compose up) and pays real Lightning invoices with test coins.
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { requestWithPayment } from '../public/l402.js';

const BASE = process.env.DEMO_URL ?? 'http://127.0.0.1:8402';
const VERIFIED = { 'x-api-key': 'demo-verified-user' };

async function call(path, body, headers = {}) {
  const res = await fetch(BASE + path, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { status: res.status, headers: Object.fromEntries(res.headers), body: await res.json() };
}
const state = async () => (await call('/demo/state')).body;
const pay = async (invoice) => {
  const r = await call('/demo/wallet/pay', { invoice });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};
const buy = (path, body, headers = {}) =>
  requestWithPayment({ send: (extra) => call(path, body, { ...headers, ...extra }), pay, accept: () => true });
const check = (text) => console.log(`ok  ${text}`);

async function attack(options) {
  await call('/demo/calm', {});
  assert.equal((await call('/demo/swarm', options)).status, 202);
  for (;;) {
    await sleep(500);
    const { swarm } = await state();
    if (!swarm.running) {
      console.log(`    ${JSON.stringify(swarm)}`);
      assert.equal(swarm.errors, 0);
      return swarm;
    }
  }
}

for (let i = 0; !(await state().catch(() => ({}))).ready; i++) {
  assert.ok(i < 90, 'the demo did not become ready in 3 minutes');
  await sleep(2000);
}
check('the private Lightning network is up');
await call('/demo/calm', {});

const before = (await call('/demo/wallet')).body.sats;
let paid;
do paid = await buy('/api/data', {}); while (!paid.paidSats); // uses up today's free requests first
assert.equal(paid.response.status, 200);
assert.equal(paid.response.headers['gate-admission'], 'payment');
assert.equal((await call('/demo/wallet')).body.sats, before - paid.paidSats);
check(`a request went through after a real payment of ${paid.paidSats} sat, and the sats left the wallet`);

const replay = await call('/api/data', {}, { authorization: paid.authorization });
assert.deepEqual([replay.status, replay.body.error], [401, 'token_already_used']);
check('the same payment does not work twice');

const again = await call('/demo/wallet/pay', { invoice: paid.challenge.body.invoice });
assert.equal(again.status, 502);
check('the same invoice cannot be paid twice');

const balance = (await state()).verified.balance;
const topUp = await buy('/api/topup', { sats: 100 }, VERIFIED);
assert.equal(topUp.response.body.balance_sats, balance + 100);
check('a verified user topped up 100 sats');

const open = await attack({ action: 'signup', gated: false, bots: 30, requestsPerBot: 5 });
assert.equal(open.acceptedFree, 150);
const gated = await attack({ action: 'signup', gated: true, bots: 30, requestsPerBot: 5, maxSats: 50 });
assert.ok(gated.acceptedPaid > 0 && gated.spentSats > 0);
assert.ok(gated.acceptedFree + gated.acceptedPaid < open.acceptedFree / 2);
assert.ok(gated.highestAsked > 50);
check('the gate stopped most of a sign-up swarm, and made the rest pay');

const { chain, platform } = (await call('/demo/trail')).body;
assert.equal(chain.length, 2);
assert.equal(chain[0].address, chain[1].address);
assert.ok(chain[0].block < chain[1].block && chain[1].sats === 5_000_000);
assert.ok(platform.sats > 0 && /signup/.test(platform.memo));
assert.ok(!JSON.stringify(platform).includes(chain[0].address));
check("the swarm's funding shows on the chain, and the platform's payment record has no payer address");

const verified = await call('/api/data', {}, VERIFIED);
assert.equal(verified.headers['gate-admission'], 'quota');
const signups = (await state()).actions.signup.now.sats;
assert.ok(signups > 10);
check(`right after the attack a sign-up costs ${signups} sats, while a verified user still gets in free`);

for (const [action, maxSats] of [['login', 2], ['post', 10]]) {
  const run = await attack({ action, gated: true, bots: 30, requestsPerBot: 5, maxSats });
  assert.ok(run.acceptedFree + run.acceptedPaid < 75);
  check(`the gate stopped most of a ${action} swarm`);
}
console.log('All end-to-end checks passed.');
