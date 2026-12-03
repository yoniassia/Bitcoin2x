// P2MR (BIP 360) output construction: tapleaf/tapbranch tagged hashes,
// Merkle root, scriptPubKey and bech32m address. Works in browsers and Node 20+.
// Verified against the BIP 360 test vectors (see test/p2mr.test.mjs).

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();

export function hexToBytes(hex) {
  const h = hex.replace(/\s+/g, "").toLowerCase();
  if (h.length % 2 || /[^0-9a-f]/.test(h)) throw new Error("Invalid hex");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}

export function bytesToHex(b) {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function concat(...arrs) {
  const len = arrs.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}

async function sha256(data) {
  return new Uint8Array(await subtle.digest("SHA-256", data));
}

const tagCache = new Map();
async function taggedHash(tag, msg) {
  if (!tagCache.has(tag)) tagCache.set(tag, await sha256(enc.encode(tag)));
  const t = tagCache.get(tag);
  return sha256(concat(t, t, msg));
}

function compactSize(n) {
  if (n < 0xfd) return Uint8Array.of(n);
  if (n <= 0xffff) return Uint8Array.of(0xfd, n & 0xff, n >> 8);
  return Uint8Array.of(0xfe, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff);
}

export async function tapLeafHash(scriptHex, leafVersion = 0xc0) {
  const s = hexToBytes(scriptHex);
  return taggedHash("TapLeaf", concat(Uint8Array.of(leafVersion & 0xfe), compactSize(s.length), s));
}

function lessThan(a, b) {
  for (let i = 0; i < 32; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

export async function tapBranchHash(a, b) {
  return taggedHash("TapBranch", lessThan(a, b) ? concat(a, b) : concat(b, a));
}

// tree: {script, leafVersion} or [left, right] (nested arrays allowed)
export async function merkleRoot(tree) {
  if (tree == null) throw new Error("P2MR requires a script tree with at least one leaf");
  if (Array.isArray(tree)) {
    if (tree.length === 1) return merkleRoot(tree[0]);
    if (tree.length !== 2) throw new Error("Each branch must have exactly two children");
    return tapBranchHash(await merkleRoot(tree[0]), await merkleRoot(tree[1]));
  }
  return tapLeafHash(tree.script, tree.leafVersion ?? 0xc0);
}

// ---- bech32m (BIP 350) ----
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const BECH32M_CONST = 0x2bc830a3;

function polymod(values) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= G[i];
  }
  return chk >>> 0;
}

function hrpExpand(hrp) {
  const out = [];
  for (const c of hrp) out.push(c.charCodeAt(0) >> 5);
  out.push(0);
  for (const c of hrp) out.push(c.charCodeAt(0) & 31);
  return out;
}

function convertBits(data, from, to) {
  let acc = 0, bits = 0;
  const out = [], maxv = (1 << to) - 1;
  for (const v of data) {
    acc = (acc << from) | v;
    bits += from;
    while (bits >= to) { bits -= to; out.push((acc >> bits) & maxv); }
  }
  if (bits) out.push((acc << (to - bits)) & maxv);
  return out;
}

export function encodeSegwitAddress(hrp, version, program) {
  const data = [version, ...convertBits(program, 8, 5)];
  const pm = polymod([...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ BECH32M_CONST;
  const checksum = [];
  for (let i = 0; i < 6; i++) checksum.push((pm >> (5 * (5 - i))) & 31);
  return hrp + "1" + [...data, ...checksum].map((d) => CHARSET[d]).join("");
}

export async function p2mr(tree, hrp = "bc") {
  const root = await merkleRoot(tree);
  return {
    merkleRoot: bytesToHex(root),
    scriptPubKey: "5220" + bytesToHex(root), // OP_2 OP_PUSHBYTES_32 <root>
    address: encodeSegwitAddress(hrp, 2, root),
  };
}
