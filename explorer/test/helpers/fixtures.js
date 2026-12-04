// Fixture chain for the tests: 102 blocks (0..101) on a BTCX test network.
//  - block 100: a funding tx that creates a P2MR output (reported as "witness_unknown")
//  - block 101: a P2MR script-path spend of that output with a 0xc2 leaf whose script
//    pushes algorithm ID 2 and a 2592-byte ML-DSA-87 key followed by OP_CHECKSIGPQ, a 4627-byte signature and
//    a depth-2 control block. It also creates a new P2MR output (reported as
//    "witness_v2_p2mr", the type the BTCX node uses).
//  - one mempool tx.
// All bytes are deterministic pseudo-random data; nothing here is a real key or signature.

import crypto from 'node:crypto';

export const HRP = 'tbtcx';

const sha = (s) => crypto.createHash('sha256').update(s).digest();
export const hashHex = (s) => sha(s).toString('hex');

export function bytes(len, seed) {
  const out = Buffer.alloc(len);
  for (let off = 0, i = 0; off < len; i++) off += sha(`${seed}:${i}`).copy(out, off);
  return out;
}

export function pushData(buf) {
  const n = buf.length;
  if (n < 0x4c) return Buffer.concat([Buffer.from([n]), buf]);
  if (n <= 0xff) return Buffer.concat([Buffer.from([0x4c, n]), buf]);
  const h = Buffer.alloc(3);
  h[0] = 0x4d;
  h.writeUInt16LE(n, 1);
  return Buffer.concat([h, buf]);
}

// --- bech32 / bech32m (BIP 173 / BIP 350), only to produce realistic addresses
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function polymod(values) {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i];
  }
  return chk >>> 0;
}
function convertBits(data, from, to) {
  let acc = 0;
  let bits = 0;
  const out = [];
  for (const v of data) {
    acc = (acc << from) | v;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >>> bits) & ((1 << to) - 1));
    }
  }
  if (bits > 0) out.push((acc << (to - bits)) & ((1 << to) - 1));
  return out;
}
export function encodeSegwit(hrp, version, program) {
  const data = [version, ...convertBits(program, 8, 5)];
  const constant = version === 0 ? 1 : 0x2bc830a3;
  const expand = [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];
  const mod = (polymod([...expand, ...data, 0, 0, 0, 0, 0, 0]) ^ constant) >>> 0;
  const checksum = [0, 1, 2, 3, 4, 5].map((i) => (mod >>> (5 * (5 - i))) & 31);
  return hrp + '1' + [...data, ...checksum].map((d) => CHARSET[d]).join('');
}

// --- scripts
export function p2wpkh(seed) {
  const prog = bytes(20, seed);
  return {
    asm: `0 ${prog.toString('hex')}`,
    hex: '0014' + prog.toString('hex'),
    address: encodeSegwit(HRP, 0, prog),
    type: 'witness_v0_keyhash',
    program: prog.toString('hex'),
    version: 0,
  };
}
export function p2mr(seed, type) {
  const root = bytes(32, seed);
  return {
    asm: `2 ${root.toString('hex')}`,
    hex: '5220' + root.toString('hex'),
    address: encodeSegwit(HRP, 2, root),
    type,
    program: root.toString('hex'),
    version: 2,
  };
}
const spk = ({ program, version, ...rest }) => rest; // what RPC returns in scriptPubKey

export const PQ_PUBKEY_87 = bytes(2592, 'mldsa87-pk');
export const SIG_87 = bytes(4627, 'mldsa87-sig');
export const LEAF_SCRIPT_87 = Buffer.concat([pushData(Buffer.concat([Buffer.from([2]), PQ_PUBKEY_87])), Buffer.from([0xbb])]); // <0x02 || pk> OP_CHECKSIGPQ
export const CONTROL_DEPTH2 = Buffer.concat([Buffer.from([0xc2]), bytes(64, 'merkle-path')]);
export const SPEND_WITNESS = [SIG_87, LEAF_SCRIPT_87, CONTROL_DEPTH2].map((b) => b.toString('hex'));
export const SPEND_WITNESS_SIZE = 1 + (3 + 4627) + (3 + 2597) + (1 + 65); // 7297

export const MINER = p2wpkh('miner');
export const CHANGE = p2wpkh('change');
export const DEST = p2wpkh('dest');
export const P2MR_A = p2mr('p2mr-a', 'witness_unknown'); // created in block 100, spent in block 101
export const P2MR_B = p2mr('p2mr-b', 'witness_v2_p2mr'); // created in block 101, unspent
export const FAUCET_ADDR_1 = p2mr('faucet-user-1', 'witness_unknown');
export const FAUCET_ADDR_2 = p2wpkh('faucet-user-2');
export const FAUCET_ADDR_3 = p2wpkh('faucet-user-3');
export const FAUCET_ADDR_4 = p2wpkh('faucet-user-4');
// Right prefix, unknown to the node: validateaddress says invalid.
export const UNKNOWN_ADDR = encodeSegwit(HRP, 0, bytes(20, 'not-in-node'));

export const TIP = 101;
export const blockHash = (h) => hashHex(`btcx-block-${h}`);

function coinbase(h) {
  return {
    txid: hashHex(`coinbase-${h}`),
    hash: hashHex(`coinbase-w-${h}`),
    version: 2,
    size: 168,
    vsize: 141,
    weight: 564,
    locktime: 0,
    vin: [{ coinbase: '01' + h.toString(16).padStart(2, '0') + '00', txinwitness: ['00'.repeat(32)], sequence: 4294967295 }],
    vout: [{ value: 50, n: 0, scriptPubKey: spk(MINER) }],
  };
}

export const FUND_TX = {
  txid: hashHex('fund-tx'),
  hash: hashHex('fund-tx-w'),
  version: 2,
  size: 235,
  vsize: 154,
  weight: 616,
  locktime: 99,
  vin: [
    {
      txid: coinbase(1).txid,
      vout: 0,
      scriptSig: { asm: '', hex: '' },
      txinwitness: [bytes(71, 'ecdsa-sig').toString('hex'), '02' + bytes(32, 'ecdsa-pk').toString('hex')],
      sequence: 4294967293,
    },
  ],
  vout: [
    { value: 5, n: 0, scriptPubKey: spk(P2MR_A) },
    { value: 44.9999, n: 1, scriptPubKey: spk(CHANGE) },
  ],
};

export const SPEND_TX = {
  txid: hashHex('p2mr-spend-tx'),
  hash: hashHex('p2mr-spend-tx-w'),
  version: 2,
  size: 7392,
  vsize: 1922,
  weight: 7688,
  locktime: 100,
  vin: [{ txid: FUND_TX.txid, vout: 0, scriptSig: { asm: '', hex: '' }, txinwitness: SPEND_WITNESS, sequence: 4294967293 }],
  vout: [
    { value: 3, n: 0, scriptPubKey: spk(P2MR_B) },
    { value: 1.9998, n: 1, scriptPubKey: spk(DEST) },
  ],
};

export const MEMPOOL_TX = {
  txid: hashHex('mempool-tx'),
  hash: hashHex('mempool-tx-w'),
  version: 2,
  size: 191,
  vsize: 110,
  weight: 437,
  locktime: 101,
  vin: [
    {
      txid: SPEND_TX.txid,
      vout: 1,
      scriptSig: { asm: '', hex: '' },
      txinwitness: [bytes(71, 'ecdsa-sig-2').toString('hex'), '03' + bytes(32, 'ecdsa-pk-2').toString('hex')],
      sequence: 4294967293,
    },
  ],
  vout: [{ value: 1.9997, n: 0, scriptPubKey: spk(CHANGE) }],
};

export function buildChain() {
  const blocks = [];
  const txs = new Map(); // txid -> { tx, height, blockhash }
  for (let h = 0; h <= TIP; h++) {
    const list = [coinbase(h)];
    if (h === 100) list.push(FUND_TX);
    if (h === 101) list.push(SPEND_TX);
    const hash = blockHash(h);
    const size = list.reduce((s, t) => s + t.size, 80);
    blocks.push({
      hash,
      confirmations: TIP - h + 1,
      height: h,
      version: 536870912,
      versionHex: '20000000',
      merkleroot: hashHex(`merkle-${h}`),
      time: 1764770000 + h * 600,
      mediantime: 1764770000 + h * 600 - 3000,
      nonce: 1000 + h,
      bits: '207fffff',
      difficulty: 4.656542373906925e-10,
      chainwork: (h + 1).toString(16).padStart(64, '0'),
      nTx: list.length,
      previousblockhash: h > 0 ? blockHash(h - 1) : undefined,
      nextblockhash: h < TIP ? blockHash(h + 1) : undefined,
      strippedsize: size,
      size,
      weight: size * 4,
      tx: list,
    });
    for (const tx of list) txs.set(tx.txid, { tx, height: h, blockhash: hash });
  }
  txs.set(MEMPOOL_TX.txid, { tx: MEMPOOL_TX, height: null, blockhash: null });

  const knownAddresses = new Map();
  for (const s of [MINER, CHANGE, DEST, P2MR_A, P2MR_B, FAUCET_ADDR_1, FAUCET_ADDR_2, FAUCET_ADDR_3, FAUCET_ADDR_4]) {
    knownAddresses.set(s.address, s);
  }
  return { blocks, txs, knownAddresses, mempool: [MEMPOOL_TX.txid] };
}
