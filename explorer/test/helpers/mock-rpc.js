// A tiny JSON-RPC 1.0 server that behaves like a BTCX node for the RPCs the explorer uses,
// serving the fixture chain. Errors use Bitcoin Core's codes and HTTP statuses.

import http from 'node:http';
import { buildChain, hashHex, TIP } from './fixtures.js';

class RpcFail extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export async function startMockRpc({
  user = 'rpcuser',
  password = 'rpcpass',
  credentials = null, // full "user:pass" string, e.g. from a cookie
  subversion = '/BTCX:32.1.0/',
  wallets = { faucet: { balance: 100 } },
} = {}) {
  const chain = buildChain();
  const byHash = new Map(chain.blocks.map((b) => [b.hash, b]));
  const expectedAuth = 'Basic ' + Buffer.from(credentials ?? `${user}:${password}`).toString('base64');
  const state = { calls: [], sent: [], prevoutInVerbose2: true, sendCounter: 0 };

  const header = (b) => {
    const { tx, ...h } = b;
    return h;
  };
  const verbose = (rec) => ({
    ...rec.tx,
    hex: '02000000' + rec.tx.txid,
    ...(rec.blockhash
      ? { blockhash: rec.blockhash, confirmations: TIP - rec.height + 1, time: byHash.get(rec.blockhash).time, blocktime: byHash.get(rec.blockhash).time }
      : {}),
  });
  const prevoutOf = (vin) => {
    const parent = chain.txs.get(vin.txid);
    const out = parent?.tx.vout.find((o) => o.n === vin.vout);
    return out ? { generated: !!parent.tx.vin[0].coinbase, height: parent.height, value: out.value, scriptPubKey: out.scriptPubKey } : null;
  };

  function utxos() {
    const spent = new Set();
    const confirmed = [...chain.txs.values()].filter((r) => r.blockhash);
    for (const r of confirmed) for (const v of r.tx.vin) if (v.txid) spent.add(`${v.txid}:${v.vout}`);
    const out = [];
    for (const r of confirmed) {
      for (const o of r.tx.vout) {
        if (!spent.has(`${r.tx.txid}:${o.n}`)) out.push({ r, o });
      }
    }
    return out;
  }

  const walletMethods = new Set(['getbalances', 'sendtoaddress', 'getbalance']);

  function dispatch(method, params, walletName) {
    if (walletMethods.has(method)) {
      if (!walletName) throw new RpcFail(-19, 'Wallet file not specified (must request wallet RPC through /wallet/<filename> uri-path).');
      const w = wallets[walletName];
      if (!w) throw new RpcFail(-18, 'Requested wallet does not exist or is not loaded');
      if (method === 'getbalances') return { mine: { trusted: w.balance, untrusted_pending: 0, immature: 0 } };
      if (method === 'getbalance') return w.balance;
      const p = Array.isArray(params) ? { address: params[0], amount: params[1] } : params;
      if (!chain.knownAddresses.has(p.address)) throw new RpcFail(-5, 'Invalid address');
      if (w.balance < p.amount) throw new RpcFail(-6, 'Insufficient funds');
      w.balance -= p.amount;
      const txid = hashHex(`faucet-send-${state.sendCounter++}`);
      state.sent.push({ wallet: walletName, ...p, txid });
      return txid;
    }
    switch (method) {
      case 'getblockchaininfo':
        return {
          chain: 'btcxtest',
          blocks: TIP,
          headers: TIP,
          bestblockhash: chain.blocks[TIP].hash,
          difficulty: 4.656542373906925e-10,
          time: chain.blocks[TIP].time,
          mediantime: chain.blocks[TIP].mediantime,
          verificationprogress: 1,
          initialblockdownload: false,
          chainwork: chain.blocks[TIP].chainwork,
          size_on_disk: 123456,
          pruned: false,
          warnings: [],
        };
      case 'getblockcount':
        return TIP;
      case 'getblockhash': {
        const h = params[0];
        if (!Number.isInteger(h) || h < 0 || h > TIP) throw new RpcFail(-8, 'Block height out of range');
        return chain.blocks[h].hash;
      }
      case 'getblockheader': {
        const b = byHash.get(params[0]);
        if (!b) throw new RpcFail(-5, 'Block not found');
        return header(b);
      }
      case 'getblock': {
        if (!/^[0-9a-f]{64}$/.test(params[0])) throw new RpcFail(-8, 'hash must be of length 64');
        const b = byHash.get(params[0]);
        if (!b) throw new RpcFail(-5, 'Block not found');
        const verbosity = params[1] ?? 1;
        if (verbosity === 0) return '00'.repeat(80);
        if (verbosity === 1) return { ...header(b), tx: b.tx.map((t) => t.txid) };
        // verbosity 2: full transactions with fee, no prevouts
        return {
          ...header(b),
          tx: b.tx.map((t) => {
            if (t.vin[0].coinbase) return { ...t, hex: '02' };
            const inSum = t.vin.reduce((s, v) => s + prevoutOf(v).value, 0);
            const outSum = t.vout.reduce((s, o) => s + o.value, 0);
            return { ...t, hex: '02', fee: Number((inSum - outSum).toFixed(8)) };
          }),
        };
      }
      case 'getrawtransaction': {
        const rec = chain.txs.get(params[0]);
        if (!rec) throw new RpcFail(-5, 'No such mempool or blockchain transaction. Use gettransaction for wallet transactions.');
        const v = params[1];
        if (!v) return '02000000' + rec.tx.txid;
        const res = verbose(rec);
        if (v === 2 && state.prevoutInVerbose2) {
          res.vin = res.vin.map((vin) => (vin.coinbase ? vin : { ...vin, prevout: prevoutOf(vin) }));
        }
        return res;
      }
      case 'getmempoolinfo':
        return { loaded: true, size: chain.mempool.length, bytes: 110, usage: 1024, total_fee: 0.0001, maxmempool: 300000000, mempoolminfee: 0.00001, minrelaytxfee: 0.00001 };
      case 'getrawmempool':
        return chain.mempool.slice();
      case 'getnetworkinfo':
        return { version: 320100, subversion, protocolversion: 70016, connections: 8, connections_in: 2, connections_out: 6, relayfee: 0.00001, warnings: [] };
      case 'validateaddress': {
        const s = chain.knownAddresses.get(params[0]);
        if (!s) return { isvalid: false, error: 'Invalid or unsupported Segwit (Bech32) or Base58 encoding.' };
        return { isvalid: true, address: s.address, scriptPubKey: s.hex, isscript: false, iswitness: true, witness_version: s.version, witness_program: s.program };
      }
      case 'scantxoutset': {
        if (params[0] !== 'start') throw new RpcFail(-8, 'Invalid action');
        const d = params[1]?.[0];
        const desc = typeof d === 'string' ? d : d?.desc;
        const m = /^addr\(([A-Za-z0-9]+)\)$/.exec(desc || '');
        if (!m) throw new RpcFail(-5, 'Invalid descriptor');
        const all = utxos();
        const mine = all.filter(({ o }) => o.scriptPubKey.address === m[1]);
        const unspents = mine.map(({ r, o }) => ({
          txid: r.tx.txid,
          vout: o.n,
          scriptPubKey: o.scriptPubKey.hex,
          desc: `addr(${m[1]})#fixture0`,
          amount: o.value,
          coinbase: !!r.tx.vin[0].coinbase,
          height: r.height,
          blockhash: r.blockhash,
          confirmations: TIP - r.height + 1,
        }));
        return {
          success: true,
          txouts: all.length,
          height: TIP,
          bestblock: chain.blocks[TIP].hash,
          unspents,
          total_amount: Number(unspents.reduce((s, u) => s + u.amount, 0).toFixed(8)),
        };
      }
      default:
        throw new RpcFail(-32601, 'Method not found');
    }
  }

  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== expectedAuth) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="jsonrpc"' });
      return res.end();
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ result: null, error: { code: -32700, message: 'Parse error' }, id: null }));
      }
      const walletMatch = /^\/wallet\/(.+)$/.exec(req.url);
      const walletName = walletMatch ? decodeURIComponent(walletMatch[1]) : null;
      state.calls.push({ method: body.method, params: body.params, path: req.url });
      let status = 200;
      let reply;
      try {
        reply = { result: dispatch(body.method, body.params ?? [], walletName), error: null, id: body.id };
      } catch (err) {
        if (!(err instanceof RpcFail)) throw err;
        status = err.code === -32601 ? 404 : 500;
        reply = { result: null, error: { code: err.code, message: err.message }, id: body.id };
      }
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    state,
    chain,
    wallets,
    callsTo: (method) => state.calls.filter((c) => c.method === method),
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections?.();
      }),
  };
}
