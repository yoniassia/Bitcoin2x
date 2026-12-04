import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { startExplorer } from './helpers/explorer.js';
import { blockHash, DEST, FUND_TX, MEMPOOL_TX, P2MR_A, P2MR_B, SPEND_TX, SPEND_WITNESS_SIZE, TIP } from './helpers/fixtures.js';
import { startMockRpc } from './helpers/mock-rpc.js';

describe('explorer pages', () => {
  let mock;
  let ex;
  before(async () => {
    mock = await startMockRpc({ subversion: '/BTCX:32.1.0/<script>alert(1)</script>/' });
    ex = await startExplorer(mock);
  });
  after(async () => {
    await ex.close();
    await mock.close();
  });

  test('home page: tip, difficulty, mempool, last 10 blocks, P2MR count', async () => {
    const r = await ex.request('/');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /^text\/html/);
    assert.match(r.text, /<h1>BTCX testnet<\/h1>/);
    assert.ok(r.text.includes('Stage one of a proposed Bitcoin soft fork'));
    assert.match(r.text, new RegExp(`href="/block/${TIP}">${TIP}</a>`));
    assert.match(r.text, /4\.6565e-10/);
    assert.match(r.text, /P2MR outputs, last 10 blocks<\/span><b>2<\/b>/);
    assert.match(r.text, /Quantum-safe spends, last 10 blocks<\/span><b>1<\/b>/);
    assert.ok(r.text.includes(MEMPOOL_TX.txid), 'mempool sample listed');
    const rows = r.text.match(/<tr><td><a href="\/block\//g) || [];
    assert.equal(rows.length, 10);
  });

  test('all node-provided text is HTML-escaped', async () => {
    const r = await ex.request('/');
    assert.ok(!r.text.includes('<script>'), 'no raw script tag');
    assert.ok(r.text.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  });

  test('/api mirrors the home page', async () => {
    const r = await ex.request('/api');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /^application\/json/);
    const j = r.json();
    assert.equal(j.chain.height, TIP);
    assert.equal(j.recentBlocks.length, 10);
    assert.equal(j.recentBlocks[0].height, TIP);
    assert.equal(j.recentP2MROutputs, 2);
    assert.equal(j.recentPQSpends, 1);
    assert.equal(j.mempool.size, 1);
  });

  test('block by height and by hash', async () => {
    const byHeight = await ex.request(`/block/${TIP}`);
    assert.equal(byHeight.status, 200);
    assert.match(byHeight.text, /<h1>Block 101<\/h1>/);
    assert.match(byHeight.text, /1 P2MR output</);
    assert.match(byHeight.text, /1 quantum-safe spend</);
    assert.ok(byHeight.text.includes(`href="/block/${blockHash(TIP - 1)}"`), 'link to previous block');
    assert.ok(byHeight.text.includes(`href="/tx/${SPEND_TX.txid}"`));

    const byHash = await ex.request(`/block/${blockHash(100)}`);
    assert.equal(byHash.status, 200);
    assert.match(byHash.text, /<h1>Block 100<\/h1>/);
    assert.match(byHash.text, /1 P2MR output</);

    const upper = await ex.request(`/block/${blockHash(100).toUpperCase()}`);
    assert.equal(upper.status, 200);
  });

  test('/api/block mirror', async () => {
    const j = (await ex.request(`/api/block/${TIP}`)).json();
    assert.equal(j.hash, blockHash(TIP));
    assert.equal(j.height, TIP);
    assert.equal(j.p2mrOutputs, 1);
    assert.equal(j.pqSpends, 1);
    assert.equal(j.txs.length, 2);
    assert.equal(j.txs[0].coinbase, true);
    assert.equal(j.txs[1].txid, SPEND_TX.txid);
    assert.equal(j.txs[1].pqSpends, 1);
  });

  test('missing and malformed blocks', async () => {
    assert.equal((await ex.request('/block/999')).status, 404);
    assert.equal((await ex.request(`/block/${'ab'.repeat(32)}`)).status, 404);
    assert.equal((await ex.request('/block/not-a-block')).status, 400);
    const api = await ex.request('/api/block/999');
    assert.equal(api.status, 404);
    assert.deepEqual(api.json(), { error: 'No block at that height.' });
  });

  test('transaction page highlights the quantum-safe P2MR spend', async () => {
    const r = await ex.request(`/tx/${SPEND_TX.txid}`);
    assert.equal(r.status, 200);
    const t = r.text;
    assert.ok(t.includes('Quantum-safe spend (ML-DSA-87)'));
    assert.ok(t.includes('0xc2</span> (BTCX post-quantum tapscript)'));
    assert.match(t, /<dt>Merkle depth<\/dt><dd>2/);
    assert.ok(t.includes(`${SPEND_WITNESS_SIZE.toLocaleString('en-US')} B in 3 items`));
    assert.ok(t.includes('ML-DSA-87 · 2,592 B · OP_CHECKSIGPQ'));
    assert.ok(t.includes('4,627 B (ML-DSA-87 signature size)'));
    assert.match(t, /OP_PUSHDATA2 &lt;2593 bytes [0-9a-f]{16}…[0-9a-f]{16}&gt; OP_CHECKSIGPQ/);
    assert.ok(t.includes('quantum-resistant output (BIP 360)'));
    assert.ok(t.includes(`href="/address/${P2MR_B.address}"`));
    assert.ok(t.includes('0.00020000 BTCX'), 'fee');
    assert.ok(t.includes(`href="/block/${blockHash(TIP)}">101</a>`), 'block link');
  });

  test('/api/tx mirror carries the analysis', async () => {
    const j = (await ex.request(`/api/tx/${SPEND_TX.txid}`)).json();
    const pq = j.vin[0].pq;
    assert.equal(pq.label, 'Quantum-safe spend (ML-DSA-87)');
    assert.equal(pq.leafVersion, 0xc2);
    assert.equal(pq.merkleDepth, 2);
    assert.equal(pq.witnessSize, SPEND_WITNESS_SIZE);
    assert.equal(pq.inferred, false);
    assert.deepEqual(pq.algorithms, ['ML-DSA-87']);
    assert.equal(j.vin[0].prevout.p2mr, true);
    assert.equal(j.vout[0].p2mr, true);
    assert.equal(j.vout[0].label, 'quantum-resistant output (BIP 360)');
    assert.equal(j.status.height, TIP);
    assert.equal(j.feeSats, 20000);
  });

  test('prevouts are looked up with -txindex when verbosity 2 has none', async () => {
    mock.state.prevoutInVerbose2 = false;
    try {
      const before = mock.callsTo('getrawtransaction').length;
      const j = (await ex.request(`/api/tx/${SPEND_TX.txid}`)).json();
      const calls = mock.callsTo('getrawtransaction').slice(before);
      assert.deepEqual(calls.map((c) => c.params), [[SPEND_TX.txid, 2], [FUND_TX.txid, 1]]);
      assert.equal(j.vin[0].pq.inferred, false);
      assert.equal(j.vin[0].prevout.sats, 5e8);
    } finally {
      mock.state.prevoutInVerbose2 = true;
    }
  });

  test('funding tx: P2MR output reported as witness_unknown is tagged', async () => {
    const j = (await ex.request(`/api/tx/${FUND_TX.txid}`)).json();
    assert.equal(j.vout[0].type, 'witness_unknown');
    assert.equal(j.vout[0].p2mr, true);
    assert.equal(j.vout[0].merkleRoot, P2MR_A.hex.slice(4));
    assert.equal(j.vin[0].pq, null);
    const page = await ex.request(`/tx/${FUND_TX.txid}`);
    assert.ok(page.text.includes('P2MR (SegWit v2)'));
  });

  test('mempool transaction', async () => {
    const r = await ex.request(`/tx/${MEMPOOL_TX.txid}`);
    assert.equal(r.status, 200);
    assert.ok(r.text.includes('unconfirmed'));
    assert.ok(r.text.includes('In the mempool'));
  });

  test('unknown and malformed transactions', async () => {
    assert.equal((await ex.request(`/tx/${'cd'.repeat(32)}`)).status, 404);
    assert.equal((await ex.request('/tx/xyz')).status, 400);
  });

  test('address page uses scantxoutset and says there is no address index', async () => {
    const r = await ex.request(`/address/${P2MR_B.address}`);
    assert.equal(r.status, 200);
    assert.ok(r.text.includes('no address index'));
    assert.ok(r.text.includes('scantxoutset'));
    assert.ok(r.text.includes('quantum-resistant output (BIP 360)'));
    assert.ok(r.text.includes('3.00000000 BTCX'));
    assert.ok(r.text.includes(`href="/tx/${SPEND_TX.txid}"`));
    const scans = mock.callsTo('scantxoutset');
    assert.deepEqual(scans.at(-1).params, ['start', [`addr(${P2MR_B.address})`]]);

    const j = (await ex.request(`/api/address/${DEST.address}`)).json();
    assert.equal(j.p2mr, false);
    assert.equal(j.witnessVersion, 0);
    assert.equal(j.utxoCount, 1, 'the mempool spend does not remove the confirmed UTXO');
    assert.equal(j.totalSats, 199980000);
  });

  test('spent-out P2MR address shows no UTXOs; invalid address is rejected', async () => {
    const j = (await ex.request(`/api/address/${P2MR_A.address}`)).json();
    assert.equal(j.p2mr, true);
    assert.equal(j.utxoCount, 0);
    assert.equal((await ex.request('/address/tbtcx1qqqqqqqqqqqqqqqq')).status, 400);
    assert.equal((await ex.request('/address/bad%29addr')).status, 400);
  });

  test('security headers and CSP hash of the inline stylesheet', async () => {
    const r = await ex.request('/');
    const csp = r.headers['content-security-policy'];
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['x-frame-options'], 'DENY');
    assert.equal(r.headers['referrer-policy'], 'no-referrer');
    const css = /<style>([\s\S]*?)<\/style>/.exec(r.text)[1];
    const hash = crypto.createHash('sha256').update(css).digest('base64');
    assert.ok(csp.includes(`'sha256-${hash}'`), 'CSP allows exactly the inline stylesheet');
    assert.ok(!/<script/i.test(r.text), 'pages ship no JavaScript');
    assert.ok(r.text.includes('name="viewport"'));
    assert.ok(r.text.includes('prefers-color-scheme:dark'));
  });

  test('routing: 404, 405, HEAD, healthz', async () => {
    assert.equal((await ex.request('/nope')).status, 404);
    assert.equal((await ex.request('/block/1/extra')).status, 404);
    const post = await ex.request('/', { method: 'POST', body: 'x=1' });
    assert.equal(post.status, 405);
    assert.match(post.headers.allow, /GET/);
    const head = await ex.request('/', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.text, '');
    const h = await ex.request('/healthz');
    assert.equal(h.status, 200);
    assert.equal(h.text, `ok ${TIP}\n`);
  });

  test('request bodies are capped', async () => {
    const big = await ex.request('/api/faucet', { method: 'POST', body: { address: 'x'.repeat(20000) } });
    assert.equal(big.status, 413);
    assert.deepEqual(big.json(), { error: 'Request body too large.' });
  });
});

describe('node failures never leak internals', () => {
  test('node down: generic 502, details only in the server log', async () => {
    const ex = await startExplorer(null, { BTCX_RPC_URL: 'http://127.0.0.1:9', BTCX_RPC_PASSWORD: 'hunter2-secret' });
    try {
      const r = await ex.request('/');
      assert.equal(r.status, 502);
      assert.ok(r.text.includes('The node is unavailable'));
      assert.ok(!r.text.includes('ECONNREFUSED'));
      assert.ok(!r.text.includes('hunter2'));
      assert.equal((await ex.request('/healthz')).status, 503);
      assert.equal((await ex.request('/api/tx/' + 'ab'.repeat(32))).status, 502);
      assert.ok(ex.logs.some((l) => l.includes('ECONNREFUSED')));
    } finally {
      await ex.close();
    }
  });

  test('wrong RPC password: generic 502', async () => {
    const mock = await startMockRpc();
    const ex = await startExplorer(mock, { BTCX_RPC_PASSWORD: 'wrong-password' });
    try {
      const r = await ex.request('/api');
      assert.equal(r.status, 502);
      assert.deepEqual(r.json(), { error: 'The node is unavailable or returned an error. Please try again later.' });
      assert.ok(!r.text.includes('wrong-password'));
      assert.ok(ex.logs.some((l) => l.includes('authentication failed')));
    } finally {
      await ex.close();
      await mock.close();
    }
  });

  test('cookie-file authentication', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'btcx-cookie-'));
    const cookie = path.join(dir, '.cookie');
    fs.writeFileSync(cookie, '__cookie__:' + 'ab'.repeat(32));
    const mock = await startMockRpc({ credentials: '__cookie__:' + 'ab'.repeat(32) });
    const ex = await startExplorer(mock, { BTCX_RPC_USER: '', BTCX_RPC_PASSWORD: '', BTCX_RPC_COOKIE: cookie });
    try {
      const r = await ex.request('/api');
      assert.equal(r.status, 200);
      assert.equal(r.json().chain.height, TIP);
    } finally {
      await ex.close();
      await mock.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
