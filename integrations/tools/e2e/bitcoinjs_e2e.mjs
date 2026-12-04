// End-to-end helper for the bitcoinjs-lib patch: derives a BTCX single-key
// P2MR address with payments.p2mr and signs a spend of it.
//
//   node bitcoinjs_e2e.mjs <bitcoinjs-lib dir> address <root seed hex>
//   node bitcoinjs_e2e.mjs <bitcoinjs-lib dir> sign <root seed hex> <unsigned tx hex> <sats>
//
// bitcoinjs-lib has no post-quantum signer, so ML-DSA comes from
// @noble/post-quantum (resolved from NOBLE_DIR or this folder).
import { createRequire } from 'node:module';
import path from 'node:path';

const [libDir, cmd, rootHex, txHex, sats] = process.argv.slice(2);
const req = createRequire(path.join(process.env.NOBLE_DIR || path.dirname(new URL(import.meta.url).pathname), 'x.js'));
const { ml_dsa87 } = req('@noble/post-quantum/ml-dsa.js');
const { shake256 } = req('@noble/hashes/sha3.js');
const { sha256 } = req('@noble/hashes/sha2.js');
const bitcoin = createRequire(path.join(path.resolve(libDir), 'x.js'))(path.resolve(libDir));
const { payments, networks, Transaction } = bitcoin;

const enc = (s) => new TextEncoder().encode(s);
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const hex = (u) => Buffer.from(u).toString('hex');
const unhex = (s) => Uint8Array.from(Buffer.from(s, 'hex'));
const le32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
const tagged = (tag, msg) => { const t = sha256(enc(tag)); return sha256(cat(t, t, msg)); };
const push = (d) => d.length < 0x4c ? cat([d.length], d) : d.length <= 0xff ? cat([0x4c, d.length], d) : cat([0x4d, d.length & 0xff, d.length >> 8], d);
const compact = (n) => n < 0xfd ? Uint8Array.from([n]) : Uint8Array.from([0xfd, n & 0xff, n >> 8]);
const ALGO_MLDSA87 = 0x02;
const INDEX = 5;

function key(root) {
  // BTCX/PQHD/v1 (account 0, change 0, index 5), then the node's pqkeygen expansion
  const seed = tagged('BTCX/PQHD/v1', cat([root.length], root, [ALGO_MLDSA87], le32(0), le32(0), le32(INDEX)));
  const xi = shake256(cat(enc('BTCX/pqc/keygen/v1'), [ALGO_MLDSA87], seed), { dkLen: 32 });
  return ml_dsa87.keygen(xi);
}

function tree(pk) {
  const leaf = cat(push(cat([ALGO_MLDSA87], pk)), [0xbb]); // <algorithm id || pubkey> OP_CHECKSIGPQ
  const leafHash = tagged('TapLeaf', cat([0xc2], compact(leaf.length), leaf));
  const pad = cat([0x6a], push(tagged('BTCX/P2MRPad', leafHash)));
  return { leaf, leafHash, scriptTree: [{ output: leaf, version: 0xc2 }, { output: pad, version: 0xc0 }] };
}

const root = unhex(rootHex);
const k = key(root);
const t = tree(k.publicKey);
const p = payments.p2mr({ scriptTree: t.scriptTree, network: networks.regtest });
if (cmd === 'address') {
  console.log(JSON.stringify({ address: p.address, output: hex(p.output) }));
} else if (cmd === 'sign') {
  const tx = Transaction.fromHex(txHex);
  const msg = tx.hashForWitnessV1(0, [p.output], [BigInt(sats)], Transaction.SIGHASH_DEFAULT, t.leafHash);
  const sig = ml_dsa87.sign(msg, k.secretKey, { extraEntropy: false });
  const spend = payments.p2mr({ scriptTree: t.scriptTree, redeem: { output: t.leaf, redeemVersion: 0xc2, witness: [sig] }, network: networks.regtest });
  tx.setWitness(0, spend.witness);
  console.log(tx.toHex());
} else {
  console.error('usage: bitcoinjs_e2e.mjs <bitcoinjs-lib dir> address|sign ...');
  process.exit(2);
}
