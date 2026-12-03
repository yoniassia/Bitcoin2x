// Data layer: fetches from the BTCX node over RPC, builds page models, caches what is safe to cache.

import { badRequest, busy, notFound } from './errors.js';
import { blockHeader, blockStats, toSats, txModel } from './model.js';
import { P2MR_LABEL } from './script.js';
import { isRpcCode, RPC_INVALID_ADDRESS_OR_KEY, RPC_INVALID_PARAMETER } from './rpc.js';

export const HEX64 = /^[0-9a-fA-F]{64}$/;
export const HEIGHT = /^\d{1,9}$/;
export const ADDRESS_CHARS = /^[A-Za-z0-9]{8,100}$/;
export const TXS_PER_PAGE = 100;
const MAX_UTXOS_SHOWN = 500;

const notFoundOn = (message, ...codes) => (err) => {
  if (isRpcCode(err, ...codes)) throw notFound(message);
  throw err;
};

// Run fn over items with at most `limit` calls in flight (the node has a small RPC work queue).
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

class Lru {
  constructor(max) {
    this.max = max;
    this.map = new Map();
  }
  get(k) {
    if (!this.map.has(k)) return undefined;
    const v = this.map.get(k);
    this.map.delete(k);
    this.map.set(k, v);
    return v;
  }
  set(k, v) {
    this.map.delete(k);
    this.map.set(k, v);
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }
}

export function createChain(rpc, { now = Date.now, homeTtlMs = 5000, addressTtlMs = 30000, maxParentLookups = 25 } = {}) {
  const summaries = new Lru(1000); // block hash -> summary (blocks are immutable by hash)
  const ttl = new Map(); // key -> { expires, promise }
  let scanChain = Promise.resolve();
  let scansWaiting = 0;

  // Short-lived cache that also coalesces concurrent requests for the same key.
  function cached(key, ms, fn) {
    const hit = ttl.get(key);
    if (hit && hit.expires > now()) return hit.promise;
    const promise = fn();
    ttl.set(key, { expires: now() + ms, promise });
    promise.catch(() => {
      if (ttl.get(key)?.promise === promise) ttl.delete(key);
    });
    if (ttl.size > 500) for (const [k, v] of ttl) if (v.expires <= now()) ttl.delete(k);
    return promise;
  }

  function summarize(b, stats) {
    return {
      height: b.height,
      hash: b.hash,
      time: b.time,
      nTx: b.nTx ?? b.tx.length,
      size: b.size,
      weight: b.weight,
      p2mrOutputs: stats.p2mrOutputs,
      pqSpends: stats.pqSpends,
    };
  }

  async function blockSummary(hash) {
    const hit = summaries.get(hash);
    if (hit) return hit;
    const b = await rpc.call('getblock', [hash, 2]);
    const s = summarize(b, blockStats(b));
    summaries.set(hash, s);
    return s;
  }

  function home() {
    return cached('home', homeTtlMs, async () => {
      const [chain, mempool, net, mempoolTxids] = await Promise.all([
        rpc.call('getblockchaininfo'),
        rpc.call('getmempoolinfo'),
        rpc.call('getnetworkinfo'),
        rpc.call('getrawmempool', [false]),
      ]);
      const tip = chain.blocks;
      const heights = [];
      for (let h = tip; h >= 0 && h > tip - 10; h--) heights.push(h);
      const hashes = await mapLimit(heights, 4, (h) => rpc.call('getblockhash', [h]));
      const blocks = await mapLimit(hashes, 4, blockSummary);
      const warnings = Array.isArray(chain.warnings) ? chain.warnings : chain.warnings ? [chain.warnings] : [];
      return {
        chain: {
          name: chain.chain,
          height: tip,
          headers: chain.headers,
          bestBlockHash: chain.bestblockhash,
          difficulty: chain.difficulty,
          medianTime: chain.mediantime,
          verificationProgress: chain.verificationprogress,
          initialBlockDownload: !!chain.initialblockdownload,
          pruned: !!chain.pruned,
          warnings,
        },
        mempool: {
          size: mempool.size,
          bytes: mempool.bytes,
          usage: mempool.usage,
          totalFee: mempool.total_fee ?? null,
          minFee: mempool.mempoolminfee ?? null,
          sample: Array.isArray(mempoolTxids) ? mempoolTxids.slice(0, 10) : [],
        },
        node: {
          version: net.version,
          subversion: net.subversion,
          protocolVersion: net.protocolversion,
          connections: net.connections,
        },
        recentBlocks: blocks,
        recentP2MROutputs: blocks.reduce((s, b) => s + b.p2mrOutputs, 0),
        recentPQSpends: blocks.reduce((s, b) => s + b.pqSpends, 0),
      };
    });
  }

  async function block(id, page = 1) {
    let hash;
    if (HEIGHT.test(id)) {
      hash = await rpc.call('getblockhash', [Number(id)]).catch(notFoundOn('No block at that height.', RPC_INVALID_PARAMETER));
    } else if (HEX64.test(id)) {
      hash = id.toLowerCase();
    } else {
      throw badRequest('Not a block height or block hash.');
    }
    const b = await rpc
      .call('getblock', [hash, 2])
      .catch(notFoundOn('Block not found.', RPC_INVALID_ADDRESS_OR_KEY, RPC_INVALID_PARAMETER));
    const stats = blockStats(b);
    summaries.set(b.hash, summarize(b, stats));
    const pages = Math.max(1, Math.ceil(stats.txs.length / TXS_PER_PAGE));
    const p = Math.min(Math.max(1, Number.isInteger(page) ? page : 1), pages);
    return {
      ...blockHeader(b),
      p2mrOutputs: stats.p2mrOutputs,
      p2mrSpends: stats.p2mrSpends,
      pqSpends: stats.pqSpends,
      page: p,
      pages,
      perPage: TXS_PER_PAGE,
      firstIndex: (p - 1) * TXS_PER_PAGE,
      txs: stats.txs.slice((p - 1) * TXS_PER_PAGE, p * TXS_PER_PAGE),
    };
  }

  async function tx(txid) {
    if (!HEX64.test(txid)) throw badRequest('Not a transaction id.');
    // Verbosity 2 adds prevouts on current nodes; older nodes treat it as verbose=true.
    const raw = await rpc
      .call('getrawtransaction', [txid.toLowerCase(), 2])
      .catch(notFoundOn('Transaction not found.', RPC_INVALID_ADDRESS_OR_KEY, RPC_INVALID_PARAMETER));

    const prevouts = raw.vin.map((v) => (v.prevout ? { value: v.prevout.value, scriptPubKey: v.prevout.scriptPubKey } : null));
    const missing = [
      ...new Set(raw.vin.filter((v, i) => v.coinbase === undefined && !prevouts[i]).map((v) => v.txid)),
    ].slice(0, maxParentLookups);
    if (missing.length) {
      const parents = new Map(
        await mapLimit(missing, 4, async (id) => [id, await rpc.call('getrawtransaction', [id, 1]).catch(() => null)]),
      );
      raw.vin.forEach((v, i) => {
        const parent = parents.get(v.txid);
        const out = parent?.vout?.find((o) => o.n === v.vout);
        if (!prevouts[i] && out) prevouts[i] = { value: out.value, scriptPubKey: out.scriptPubKey };
      });
    }
    const model = txModel(raw, prevouts);
    let height = null;
    if (raw.blockhash) {
      const header = await rpc.call('getblockheader', [raw.blockhash]).catch(() => null);
      height = header?.height ?? null;
    }
    model.status = raw.blockhash
      ? { confirmed: true, blockhash: raw.blockhash, height, confirmations: raw.confirmations ?? null, time: raw.blocktime ?? null }
      : { confirmed: false };
    model.prevoutsKnown = model.vin.every((i) => i.coinbase || i.prevout);
    return model;
  }

  async function scan(addr) {
    if (scansWaiting >= 3) throw busy('Too many address scans are running. Please try again shortly.');
    scansWaiting++;
    // The node runs one scantxoutset at a time, so queue them here.
    const run = scanChain.then(() => rpc.call('scantxoutset', ['start', [`addr(${addr})`]], { timeout: 180000 }));
    scanChain = run.catch(() => {});
    try {
      return await run;
    } catch (err) {
      if (isRpcCode(err, RPC_INVALID_PARAMETER)) throw busy('The node is busy with another UTXO scan. Please try again shortly.');
      throw err;
    } finally {
      scansWaiting--;
    }
  }

  async function address(addr) {
    if (!ADDRESS_CHARS.test(addr)) throw badRequest('Not a valid address.');
    const info = await rpc.call('validateaddress', [addr]);
    if (!info.isvalid) throw badRequest('Not a valid address on this network.');
    const result = await cached(`addr:${addr}`, addressTtlMs, () => scan(addr));
    const unspents = (result.unspents || []).slice().sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
    const p2mr = info.witness_version === 2 && typeof info.witness_program === 'string' && info.witness_program.length === 64;
    return {
      address: info.address ?? addr,
      scriptPubKey: info.scriptPubKey ?? null,
      isWitness: !!info.iswitness,
      witnessVersion: info.witness_version ?? null,
      witnessProgram: info.witness_program ?? null,
      isScript: !!info.isscript,
      p2mr,
      label: p2mr ? P2MR_LABEL : null,
      scannedHeight: result.height ?? null,
      bestBlock: result.bestblock ?? null,
      totalSats: toSats(result.total_amount ?? 0),
      utxoCount: unspents.length,
      truncated: unspents.length > MAX_UTXOS_SHOWN,
      utxos: unspents.slice(0, MAX_UTXOS_SHOWN).map((u) => ({
        txid: u.txid,
        vout: u.vout,
        sats: toSats(u.amount),
        height: u.height ?? null,
        coinbase: !!u.coinbase,
      })),
      note:
        'This node has no address index. The explorer scans the current UTXO set with scantxoutset, ' +
        'so it shows unspent outputs only. Spent outputs and past transactions are not listed.',
    };
  }

  // Resolve a search query to a page path. Returns { type, path } or { type: 'none' }.
  async function search(raw) {
    const q = String(raw ?? '').trim();
    if (!q || q.length > 128) return { query: q, type: 'none', path: null };
    if (HEIGHT.test(q)) {
      const count = await rpc.call('getblockcount');
      return Number(q) <= count ? { query: q, type: 'block', path: `/block/${Number(q)}` } : { query: q, type: 'none', path: null };
    }
    if (HEX64.test(q)) {
      const id = q.toLowerCase();
      const header = await rpc.call('getblockheader', [id]).catch((err) => {
        if (isRpcCode(err, RPC_INVALID_ADDRESS_OR_KEY, RPC_INVALID_PARAMETER)) return null;
        throw err;
      });
      if (header) return { query: q, type: 'block', path: `/block/${id}` };
      const found = await rpc.call('getrawtransaction', [id, 0]).catch((err) => {
        if (isRpcCode(err, RPC_INVALID_ADDRESS_OR_KEY, RPC_INVALID_PARAMETER)) return null;
        throw err;
      });
      if (found) return { query: q, type: 'tx', path: `/tx/${id}` };
      return { query: q, type: 'none', path: null };
    }
    if (ADDRESS_CHARS.test(q)) {
      const info = await rpc.call('validateaddress', [q]);
      if (info.isvalid) return { query: q, type: 'address', path: `/address/${encodeURIComponent(q)}` };
    }
    return { query: q, type: 'none', path: null };
  }

  async function health() {
    const height = await rpc.call('getblockcount');
    return { ok: true, height };
  }

  return { home, block, tx, address, search, health, blockSummary };
}
