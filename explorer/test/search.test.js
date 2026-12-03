import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startExplorer } from './helpers/explorer.js';
import { blockHash, MEMPOOL_TX, P2MR_B, SPEND_TX, TIP, UNKNOWN_ADDR } from './helpers/fixtures.js';
import { startMockRpc } from './helpers/mock-rpc.js';

describe('search routing', () => {
  let mock;
  let ex;
  before(async () => {
    mock = await startMockRpc();
    ex = await startExplorer(mock);
  });
  after(async () => {
    await ex.close();
    await mock.close();
  });

  const go = async (q) => {
    const r = await ex.request(`/search?q=${encodeURIComponent(q)}`);
    return { status: r.status, location: r.headers.location, text: r.text };
  };

  test('block height', async () => {
    assert.deepEqual(await go('100'), { status: 303, location: '/block/100', text: '' });
    assert.equal((await go(' 0 ')).location, '/block/0');
    assert.equal((await go(String(TIP + 1))).status, 404);
  });

  test('block hash (any case)', async () => {
    assert.equal((await go(blockHash(42))).location, `/block/${blockHash(42)}`);
    assert.equal((await go(blockHash(42).toUpperCase())).location, `/block/${blockHash(42)}`);
  });

  test('txid, confirmed or in the mempool', async () => {
    assert.equal((await go(SPEND_TX.txid)).location, `/tx/${SPEND_TX.txid}`);
    assert.equal((await go(MEMPOOL_TX.txid)).location, `/tx/${MEMPOOL_TX.txid}`);
  });

  test('address (validated by the node)', async () => {
    assert.equal((await go(P2MR_B.address)).location, `/address/${P2MR_B.address}`);
    assert.equal((await go(UNKNOWN_ADDR)).status, 404);
  });

  test('64 hex chars that are neither block nor tx', async () => {
    const r = await go('ef'.repeat(32));
    assert.equal(r.status, 404);
    assert.ok(r.text.includes('Nothing found'));
  });

  test('empty, junk and hostile queries are handled and escaped', async () => {
    assert.equal((await go('')).status, 400);
    const r = await go('<img src=x onerror=alert(1)>');
    assert.equal(r.status, 404);
    assert.ok(!r.text.includes('<img src=x'));
    assert.ok(r.text.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(r.text.includes('value="&lt;img src=x onerror=alert(1)&gt;"'), 'query kept in the search box, escaped');
    const quote = await go('"><b>x');
    assert.ok(!quote.text.includes('"><b>x'));
  });

  test('/api/search returns the route as JSON', async () => {
    const ok = await ex.request(`/api/search?q=${SPEND_TX.txid}`);
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json(), { query: SPEND_TX.txid, type: 'tx', path: `/tx/${SPEND_TX.txid}` });
    const none = await ex.request('/api/search?q=nothing-here');
    assert.equal(none.status, 404);
    assert.equal(none.json().type, 'none');
  });
});
