import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { ClaimStore, clientIp, createChallenger, normalizeIp } from '../src/faucet.js';
import { solve, startExplorer } from './helpers/explorer.js';
import { FAUCET_ADDR_1, FAUCET_ADDR_2, FAUCET_ADDR_3, FAUCET_ADDR_4, UNKNOWN_ADDR } from './helpers/fixtures.js';
import { startMockRpc } from './helpers/mock-rpc.js';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'btcx-faucet-'));

describe('challenge', () => {
  test('a correct answer verifies once', () => {
    const c = createChallenger('secret');
    const { question, token } = c.issue();
    assert.match(question, /^What is \d+ [+\-×] \d+\?$/);
    const parts = token.split('.');
    assert.equal(parts.length, 4);
    assert.equal(parts[2].length, 22, 'issuer tag: 16 bytes, base64url');
    assert.equal(parts[3].length, 43, 'answer MAC: HMAC-SHA256, base64url');
    const answer = solve(question);
    assert.equal(c.verify(token, String(answer)), null);
    assert.equal(c.verify(token, String(answer)), 'reused');
  });

  test('one attempt per token: a wrong answer uses it up', () => {
    const c = createChallenger('secret');
    const { question, token } = c.issue();
    const answer = solve(question);
    assert.equal(c.verify(token, String(answer + 1)), 'wrong');
    assert.equal(c.verify(token, String(answer)), 'reused', 'no brute force with one token');
    const second = c.issue();
    assert.equal(c.verify(second.token, 'abc'), 'wrong');
    assert.equal(c.verify(second.token, String(solve(second.question))), 'reused');
  });

  test('tampered, foreign and malformed tokens fail', () => {
    const c = createChallenger('secret');
    const { question, token } = c.issue();
    const answer = String(solve(question));
    const [exp, nonce, tag, mac] = token.split('.');
    assert.equal(c.verify(`${Number(exp) + 1000}.${nonce}.${tag}.${mac}`, answer), 'malformed', 'expiry is signed');
    const flipped = mac.slice(0, -1) + (mac.endsWith('A') ? 'B' : 'A');
    assert.equal(createChallenger('secret').verify(`${exp}.${nonce}.${tag}.${flipped}`, answer), 'wrong');
    assert.equal(createChallenger('other-secret').verify(token, answer), 'malformed');
    assert.equal(c.verify('garbage', '1'), 'malformed');
    assert.equal(c.verify(undefined, '1'), 'malformed');
    assert.equal(c.verify(`${exp}.${nonce}.${mac}`, answer), 'malformed', 'old 3-part format');
    assert.equal(c.verify(token, answer), null, 'rejected forgeries do not use up the real token');
  });

  test('challenges expire', () => {
    let t = 1_800_000_000_000;
    const c = createChallenger('secret', { ttlMs: 60_000, now: () => t });
    const { question, token } = c.issue();
    t += 61_000;
    assert.equal(c.verify(token, String(solve(question))), 'expired');
  });
});

describe('client IP', () => {
  test('normalisation (IPv4-mapped, IPv6 /64)', () => {
    assert.equal(normalizeIp('::ffff:203.0.113.7'), '203.0.113.7');
    assert.equal(normalizeIp('203.0.113.7'), '203.0.113.7');
    assert.equal(normalizeIp('2001:db8:1:2:3:4:5:6'), '2001:0db8:0001:0002::/64');
    assert.equal(normalizeIp('2001:db8:1:2::9'), normalizeIp('2001:db8:1:2:ffff::1'));
    assert.equal(normalizeIp('::1'), '0000:0000:0000:0000::/64');
    assert.equal(normalizeIp('fe80::1%eth0'), 'fe80:0000:0000:0000::/64');
    assert.equal(normalizeIp(''), 'unknown');
  });

  test('X-Forwarded-For is used only behind a trusted proxy (right-most entry)', () => {
    const req = { socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': '6.6.6.6, 198.51.100.4' } };
    assert.equal(clientIp(req, false), '127.0.0.1');
    assert.equal(clientIp(req, true), '198.51.100.4');
  });
});

describe('rate limiting', () => {
  const HOUR = 3600 * 1000;

  test('per address and per IP, until the cooldown passes', async () => {
    let t = 1_800_000_000_000;
    const s = new ClaimStore({ file: null, cooldownMs: 24 * HOUR, now: () => t });
    assert.equal(s.check('tbtcx1aaa', '1.1.1.1'), null);
    await s.commit(s.reserve('tbtcx1aaa', '1.1.1.1'), 'txid1');
    assert.equal(s.check('tbtcx1aaa', '2.2.2.2').reason, 'address');
    assert.equal(s.check('TBTCX1AAA', '2.2.2.2').reason, 'address', 'case-insensitive');
    assert.equal(s.check('tbtcx1bbb', '1.1.1.1').reason, 'ip');
    assert.equal(s.check('tbtcx1bbb', '2.2.2.2'), null);
    const left = s.check('tbtcx1aaa', '2.2.2.2').retryAfterMs;
    assert.ok(left > 23.9 * HOUR && left <= 24 * HOUR);
    t += 24 * HOUR;
    assert.equal(s.check('tbtcx1aaa', '1.1.1.1'), null);
  });

  test('in-flight claims block parallel requests; release frees the slot', () => {
    const s = new ClaimStore({ file: null, cooldownMs: HOUR });
    const r = s.reserve('tbtcx1ccc', '3.3.3.3');
    assert.equal(s.check('tbtcx1ccc', '4.4.4.4').reason, 'address');
    assert.equal(s.check('tbtcx1ddd', '3.3.3.3').reason, 'ip');
    s.release(r);
    s.release(r);
    assert.equal(s.check('tbtcx1ccc', '3.3.3.3'), null);
    assert.equal(s.inFlight, 0);
  });

  test('global hourly cap', async () => {
    const s = new ClaimStore({ file: null, cooldownMs: HOUR, maxPerHour: 2 });
    await s.commit(s.reserve('tbtcx1a1', '10.0.0.1'), 't1');
    await s.commit(s.reserve('tbtcx1a2', '10.0.0.2'), 't2');
    assert.equal(s.check('tbtcx1a3', '10.0.0.3').reason, 'global');
  });

  test('claims survive a restart via the JSON-lines file', async () => {
    const dir = tmpDir();
    const file = path.join(dir, 'sub', 'claims.jsonl');
    try {
      const s1 = await new ClaimStore({ file, cooldownMs: HOUR }).load();
      await s1.commit(s1.reserve('tbtcx1eee', '5.5.5.5'), 'txid-e');
      fs.appendFileSync(file, '{"t": 1, "a": "torn'); // a torn last line is ignored
      const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
      const rec = JSON.parse(lines[0]);
      assert.equal(rec.a, 'tbtcx1eee');
      assert.equal(rec.txid, 'txid-e');
      assert.match(rec.ip, /^[0-9a-f]{32}$/, 'IPs are stored hashed');
      assert.ok(!lines[0].includes('5.5.5.5'));

      const s2 = await new ClaimStore({ file, cooldownMs: HOUR }).load();
      assert.equal(s2.check('tbtcx1eee', '9.9.9.9').reason, 'address');
      assert.equal(s2.check('tbtcx1fff', '5.5.5.5').reason, 'ip');
      const s3 = await new ClaimStore({ file, cooldownMs: HOUR, now: () => Date.now() + 2 * HOUR }).load();
      assert.equal(s3.check('tbtcx1eee', '5.5.5.5'), null, 'old claims expire');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('faucet over HTTP', () => {
  let mock;
  let ex;
  let dir;
  before(async () => {
    dir = tmpDir();
    mock = await startMockRpc({ wallets: { faucet: { balance: 3.5 } } });
    ex = await startExplorer(mock, {
      BTCX_FAUCET_WALLET: 'faucet',
      BTCX_FAUCET_AMOUNT: '1.5',
      BTCX_FAUCET_COOLDOWN_HOURS: '12',
      BTCX_FAUCET_LOG: path.join(dir, 'claims.jsonl'),
    });
  });
  after(async () => {
    await ex.close();
    await mock.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const challenge = async () => (await ex.request('/api/faucet')).json().challenge;
  const claim = async (address, { wrong = false, headers } = {}) => {
    const c = await challenge();
    const answer = solve(c.question) + (wrong ? 1 : 0);
    return ex.request('/api/faucet', { method: 'POST', body: { address, token: c.token, answer: String(answer) }, headers });
  };

  test('GET /api/faucet shows status, balance and a challenge', async () => {
    const j = (await ex.request('/api/faucet')).json();
    assert.equal(j.enabled, true);
    assert.equal(j.amount, 1.5);
    assert.equal(j.cooldownHours, 12);
    assert.equal(j.balance, 3.5);
    assert.equal(j.addressPrefix, 'tbtcx1');
    assert.match(j.challenge.question, /^What is/);
  });

  test('a valid claim sends on the faucet wallet and links to the explorer', async () => {
    const r = await claim(FAUCET_ADDR_1.address);
    assert.equal(r.status, 200, r.text);
    const j = r.json();
    assert.equal(j.ok, true);
    assert.match(j.txid, /^[0-9a-f]{64}$/);
    assert.equal(j.explorerPath, `/tx/${j.txid}`);
    const send = mock.callsTo('sendtoaddress').at(-1);
    assert.equal(send.path, '/wallet/faucet');
    assert.equal(send.params.address, FAUCET_ADDR_1.address);
    assert.equal(send.params.amount, 1.5);
    const log = fs.readFileSync(path.join(dir, 'claims.jsonl'), 'utf8');
    assert.ok(log.includes(j.txid));
  });

  test('the same address or IP is rate limited (429 + Retry-After)', async () => {
    const again = await claim(FAUCET_ADDR_1.address, { headers: { 'X-Forwarded-For': '198.51.100.9' } });
    assert.equal(again.status, 429);
    assert.match(again.json().error, /already received coins/);
    assert.ok(Number(again.headers['retry-after']) > 11 * 3600);
    const sameIp = await claim(FAUCET_ADDR_2.address);
    assert.equal(sameIp.status, 429, 'same client IP (X-Forwarded-For is not trusted by default)');
    assert.match(sameIp.json().error, /IP address/);
  });

  test('address checks: HRP prefix before any RPC, then validateaddress', async () => {
    const before = mock.callsTo('validateaddress').length;
    const wrongHrp = await claim('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
    assert.equal(wrongHrp.status, 400);
    assert.match(wrongHrp.json().error, /starting with "tbtcx1"/);
    const junk = await claim('tbtcx1<script>');
    assert.equal(junk.status, 400);
    const mixed = await claim('tbtcx1QQqq' + 'q'.repeat(30));
    assert.equal(mixed.status, 400);
    assert.equal(mock.callsTo('validateaddress').length, before, 'no RPC for malformed addresses');
  });

  test('wrong challenge answers and replays are rejected', async () => {
    const wrong = await claim(FAUCET_ADDR_3.address, { wrong: true });
    assert.equal(wrong.status, 400);
    assert.match(wrong.json().error, /Wrong answer/);
    const c = await challenge();
    const post = (answer) =>
      ex.request('/api/faucet', { method: 'POST', body: { address: FAUCET_ADDR_3.address, token: c.token, answer } });
    assert.equal((await post(String(solve(c.question) + 1))).status, 400);
    const replay = await post(String(solve(c.question)));
    assert.equal(replay.status, 400);
    assert.match(replay.json().error, /already used/);
    const missing = await ex.request('/api/faucet', { method: 'POST', body: { address: FAUCET_ADDR_3.address } });
    assert.equal(missing.status, 400);
    assert.match(missing.json().error, /missing or invalid/);
    assert.equal(mock.callsTo('sendtoaddress').length, 1, 'only the one valid claim was paid');
  });

  test('HTML form flow on a fresh IP behind a trusted proxy', async () => {
    const proxied = await startExplorer(mock, {
      BTCX_FAUCET_WALLET: 'faucet',
      BTCX_FAUCET_AMOUNT: '1.5',
      BTCX_FAUCET_LOG: path.join(dir, 'claims-2.jsonl'),
      BTCX_TRUST_PROXY: '1',
    });
    try {
      const page = await proxied.request('/faucet');
      assert.equal(page.status, 200);
      assert.ok(page.text.includes('3.50000000 BTCX') || page.text.includes('2.00000000 BTCX'), 'balance shown');
      const token = /name="token" value="([^"]+)"/.exec(page.text)[1];
      const answer = solve(page.text);
      const form = new URLSearchParams({ address: FAUCET_ADDR_3.address, token, answer: String(answer) }).toString();
      const r = await proxied.request('/faucet', { method: 'POST', body: form, headers: { 'X-Forwarded-For': '203.0.113.50' } });
      assert.equal(r.status, 200, r.text);
      const txid = mock.state.sent.at(-1).txid;
      assert.ok(r.text.includes(`href="/tx/${txid}"`), 'links the txid to the explorer');
      assert.ok(r.text.includes('alert ok'));

      // Unknown to the node, from yet another IP: validateaddress rejects it.
      const page2 = await proxied.request('/faucet');
      const form2 = new URLSearchParams({
        address: UNKNOWN_ADDR,
        token: /name="token" value="([^"]+)"/.exec(page2.text)[1],
        answer: String(solve(page2.text)),
      }).toString();
      const r2 = await proxied.request('/faucet', { method: 'POST', body: form2, headers: { 'X-Forwarded-For': '203.0.113.51' } });
      assert.equal(r2.status, 400);
      assert.ok(r2.text.includes('not a valid address'));
      assert.ok(r2.text.includes(`value="${UNKNOWN_ADDR}"`), 'address kept in the form');

      // Faucet runs dry: 0.5 left, 1.5 needed. The slot is released so the user can retry later.
      const page3 = await proxied.request('/faucet');
      const form3 = new URLSearchParams({
        address: FAUCET_ADDR_4.address,
        token: /name="token" value="([^"]+)"/.exec(page3.text)[1],
        answer: String(solve(page3.text)),
      }).toString();
      const r3 = await proxied.request('/faucet', { method: 'POST', body: form3, headers: { 'X-Forwarded-For': '203.0.113.52' } });
      assert.equal(r3.status, 503);
      assert.ok(r3.text.includes('out of funds'));
      assert.equal(proxied.store.check(FAUCET_ADDR_4.address, '203.0.113.52'), null);
    } finally {
      await proxied.close();
    }
  });

  test('rejects non-JSON, non-form bodies', async () => {
    const r = await ex.request('/api/faucet', { method: 'POST', body: 'x', headers: { 'Content-Type': 'text/plain' } });
    assert.equal(r.status, 415);
  });
});

describe('faucet disabled', () => {
  test('page says so and claims get 503', async () => {
    const mock = await startMockRpc();
    const ex = await startExplorer(mock);
    try {
      const page = await ex.request('/faucet');
      assert.equal(page.status, 200);
      assert.ok(page.text.includes('not configured'));
      const r = await ex.request('/api/faucet', { method: 'POST', body: { address: FAUCET_ADDR_1.address } });
      assert.equal(r.status, 503);
      assert.equal(mock.callsTo('sendtoaddress').length, 0);
    } finally {
      await ex.close();
      await mock.close();
    }
  });
});
