// Script helpers for BTCX: opcode names, a small disassembler for P2MR leaf scripts, and
// detection of BIP 360 Pay-to-Merkle-Root outputs and spends.
//
//  - A P2MR output is SegWit v2 with a 32-byte program: scriptPubKey = OP_2 <32 bytes>
//    (hex 5220 + 64 hex chars). The BTCX node reports its type as "witness_v2_p2mr"; upstream
//    Bitcoin Core reports "witness_unknown". The script bytes are checked either way.
//  - A P2MR spend has no key path. Its witness is [args..., leaf script, control block]
//    (plus an optional BIP 341 annex starting with 0x50). The control block is the leaf
//    version byte followed by the Merkle path, 32 bytes per level, so there is no internal
//    key as in Taproot: depth = (control length - 1) / 32.
//  - Leaf version 0xc0 is BIP 342 tapscript. Leaf version 0xc2 is the BTCX post-quantum
//    tapscript, where 0xbb is OP_CHECKSIGPQ and 0xbc is OP_CHECKSIGPQVERIFY. The pushed key
//    element is a one-byte algorithm ID (1 ML-DSA-44, 2 ML-DSA-87, 3 SLH-DSA-SHA2-128s)
//    followed by the raw public key.

export const LEAF_TAPSCRIPT = 0xc0;
export const LEAF_PQ = 0xc2;
export const OP_CHECKSIGPQ = 0xbb;
export const OP_CHECKSIGPQVERIFY = 0xbc;
export const P2MR_LABEL = 'quantum-resistant output (BIP 360)';

export const PQ_ALGORITHMS = [
  { id: 1, name: 'ML-DSA-44', standard: 'FIPS 204', pubkeySize: 1312, sigSize: 2420 },
  { id: 2, name: 'ML-DSA-87', standard: 'FIPS 204', pubkeySize: 2592, sigSize: 4627 },
  { id: 3, name: 'SLH-DSA-SHA2-128s', standard: 'FIPS 205', pubkeySize: 32, sigSize: 7856 },
];
const ALGO_BY_PUBKEY = new Map(PQ_ALGORITHMS.map((a) => [a.pubkeySize, a]));
const ALGO_BY_ID = new Map(PQ_ALGORITHMS.map((a) => [a.id, a]));
const ALGO_BY_SIG = new Map(PQ_ALGORITHMS.map((a) => [a.sigSize, a]));

export const algorithmForPubkeySize = (size) => ALGO_BY_PUBKEY.get(size)?.name ?? null;

/** Algorithm of a 0xc2 key element (algorithm ID byte + raw key), or null if the ID is unknown or
 *  the key has the wrong size for it. */
export const algorithmForKeyElement = (bytes) => {
  if (!bytes || bytes.length < 1) return null;
  const a = ALGO_BY_ID.get(bytes[0]);
  return a && bytes.length === 1 + a.pubkeySize ? a.name : null;
};

const BASE_NAMES = (() => {
  const n = new Array(256).fill(null);
  n[0x00] = 'OP_0';
  n[0x4c] = 'OP_PUSHDATA1';
  n[0x4d] = 'OP_PUSHDATA2';
  n[0x4e] = 'OP_PUSHDATA4';
  n[0x4f] = 'OP_1NEGATE';
  n[0x50] = 'OP_RESERVED';
  for (let i = 1; i <= 16; i++) n[0x50 + i] = `OP_${i}`;
  const list = [
    'OP_NOP', 'OP_VER', 'OP_IF', 'OP_NOTIF', 'OP_VERIF', 'OP_VERNOTIF', 'OP_ELSE', 'OP_ENDIF', 'OP_VERIFY',
    'OP_RETURN', 'OP_TOALTSTACK', 'OP_FROMALTSTACK', 'OP_2DROP', 'OP_2DUP', 'OP_3DUP', 'OP_2OVER', 'OP_2ROT',
    'OP_2SWAP', 'OP_IFDUP', 'OP_DEPTH', 'OP_DROP', 'OP_DUP', 'OP_NIP', 'OP_OVER', 'OP_PICK', 'OP_ROLL', 'OP_ROT',
    'OP_SWAP', 'OP_TUCK', 'OP_CAT', 'OP_SUBSTR', 'OP_LEFT', 'OP_RIGHT', 'OP_SIZE', 'OP_INVERT', 'OP_AND', 'OP_OR',
    'OP_XOR', 'OP_EQUAL', 'OP_EQUALVERIFY', 'OP_RESERVED1', 'OP_RESERVED2', 'OP_1ADD', 'OP_1SUB', 'OP_2MUL',
    'OP_2DIV', 'OP_NEGATE', 'OP_ABS', 'OP_NOT', 'OP_0NOTEQUAL', 'OP_ADD', 'OP_SUB', 'OP_MUL', 'OP_DIV', 'OP_MOD',
    'OP_LSHIFT', 'OP_RSHIFT', 'OP_BOOLAND', 'OP_BOOLOR', 'OP_NUMEQUAL', 'OP_NUMEQUALVERIFY', 'OP_NUMNOTEQUAL',
    'OP_LESSTHAN', 'OP_GREATERTHAN', 'OP_LESSTHANOREQUAL', 'OP_GREATERTHANOREQUAL', 'OP_MIN', 'OP_MAX',
    'OP_WITHIN', 'OP_RIPEMD160', 'OP_SHA1', 'OP_SHA256', 'OP_HASH160', 'OP_HASH256', 'OP_CODESEPARATOR',
    'OP_CHECKSIG', 'OP_CHECKSIGVERIFY', 'OP_CHECKMULTISIG', 'OP_CHECKMULTISIGVERIFY', 'OP_NOP1',
    'OP_CHECKLOCKTIMEVERIFY', 'OP_CHECKSEQUENCEVERIFY', 'OP_NOP4', 'OP_NOP5', 'OP_NOP6', 'OP_NOP7', 'OP_NOP8',
    'OP_NOP9', 'OP_NOP10', 'OP_CHECKSIGADD',
  ];
  list.forEach((name, i) => (n[0x61 + i] = name));
  n[0xff] = 'OP_INVALIDOPCODE';
  return n;
})();

// BIP 342 OP_SUCCESSx opcodes (apply inside tapscript-style leaves).
function isSuccessOpcode(op) {
  return (
    op === 80 || op === 98 || (op >= 126 && op <= 129) || (op >= 131 && op <= 134) || (op >= 137 && op <= 138) ||
    (op >= 141 && op <= 142) || (op >= 149 && op <= 153) || (op >= 187 && op <= 254)
  );
}

export function leafVersionName(v) {
  if (v === LEAF_TAPSCRIPT) return 'BIP 342 tapscript';
  if (v === LEAF_PQ) return 'BTCX post-quantum tapscript';
  return 'unknown leaf version';
}

export function opcodeName(op, leafVersion = null) {
  if (op >= 0x01 && op <= 0x4b) return `OP_PUSHBYTES_${op}`;
  const leaf = leafVersion === LEAF_TAPSCRIPT || leafVersion === LEAF_PQ;
  if (leafVersion === LEAF_PQ && op === OP_CHECKSIGPQ) return 'OP_CHECKSIGPQ';
  if (leafVersion === LEAF_PQ && op === OP_CHECKSIGPQVERIFY) return 'OP_CHECKSIGPQVERIFY';
  if (leaf && isSuccessOpcode(op)) return `OP_SUCCESS${op}`;
  return BASE_NAMES[op] ?? 'OP_UNKNOWN';
}

const HEX_RE = /^(?:[0-9a-fA-F]{2})*$/;
export const isHex = (s) => typeof s === 'string' && HEX_RE.test(s);

function toBuffer(input) {
  if (Buffer.isBuffer(input)) return input;
  if (!isHex(input)) return null;
  return Buffer.from(input, 'hex');
}

// Decode a script into ops: { offset, opcode, name, data? (Buffer) }.
export function disassemble(input, leafVersion = null) {
  const b = toBuffer(input);
  if (!b) return { ops: [], size: 0, error: 'invalid hex' };
  const ops = [];
  let i = 0;
  let error = null;
  while (i < b.length) {
    const offset = i;
    const opcode = b[i++];
    let len = -1;
    if (opcode >= 0x01 && opcode <= 0x4b) len = opcode;
    else if (opcode >= 0x4c && opcode <= 0x4e) {
      const width = opcode === 0x4c ? 1 : opcode === 0x4d ? 2 : 4;
      if (i + width > b.length) {
        error = `truncated ${BASE_NAMES[opcode]} length at offset ${offset}`;
        ops.push({ offset, opcode, name: BASE_NAMES[opcode], truncated: true });
        break;
      }
      len = width === 1 ? b[i] : width === 2 ? b.readUInt16LE(i) : b.readUInt32LE(i);
      i += width;
    }
    const op = { offset, opcode, name: opcodeName(opcode, leafVersion) };
    if (len >= 0) {
      if (i + len > b.length) {
        error = `push of ${len} bytes at offset ${offset} runs past the end of the script`;
        ops.push({ ...op, truncated: true });
        break;
      }
      op.data = b.subarray(i, i + len);
      i += len;
    }
    ops.push(op);
  }
  return { ops, size: b.length, error };
}

function shortHex(buf, max) {
  const hex = buf.toString('hex');
  if (buf.length <= max) return hex;
  return `<${buf.length} bytes ${hex.slice(0, 16)}…${hex.slice(-16)}>`;
}

// Human-readable asm. Short pushes show as hex (Bitcoin Core style); long pushes are abbreviated.
export function formatAsm(dis, { maxPushBytes = 40 } = {}) {
  const parts = dis.ops.map((op) => {
    if (op.truncated) return `${op.name} [truncated]`;
    if (op.data === undefined) return op.name;
    if (op.data.length === 0) return op.opcode === 0 ? 'OP_0' : `${op.name} <empty>`;
    const shown = shortHex(op.data, maxPushBytes);
    return op.opcode >= 0x4c ? `${op.name} ${shown}` : shown;
  });
  if (dis.error) parts.push(`[error: ${dis.error}]`);
  return parts.join(' ');
}

// JSON-friendly ops for the API.
export const opsToJson = (dis) =>
  dis.ops.map((op) => ({
    offset: op.offset,
    opcode: '0x' + op.opcode.toString(16).padStart(2, '0'),
    name: op.name,
    ...(op.data !== undefined ? { size: op.data.length, data: op.data.toString('hex') } : {}),
    ...(op.truncated ? { truncated: true } : {}),
  }));

export const isP2MRScriptHex = (hex) => typeof hex === 'string' && /^5220[0-9a-fA-F]{64}$/.test(hex);

export const P2MR_TYPES = new Set(['witness_v2_p2mr', 'p2mr']);

export function isP2MROutput(scriptPubKey) {
  if (!scriptPubKey) return false;
  return P2MR_TYPES.has(scriptPubKey.type) || isP2MRScriptHex(scriptPubKey.hex);
}

const compactSizeLen = (n) => (n < 0xfd ? 1 : n <= 0xffff ? 3 : n <= 0xffffffff ? 5 : 9);

// Serialized size of a witness stack: count + (length prefix + bytes) for each item.
export function witnessSize(witness) {
  if (!Array.isArray(witness) || witness.length === 0) return 0;
  let size = compactSizeLen(witness.length);
  for (const item of witness) {
    const len = Buffer.isBuffer(item) ? item.length : typeof item === 'string' ? item.length >> 1 : 0;
    size += compactSizeLen(len) + len;
  }
  return size;
}

// Analyse an input's witness as a P2MR script-path spend.
//  prevoutIsP2MR: true  -> the spent output is known to be P2MR
//                 false -> known not to be P2MR (returns null)
//                 null  -> unknown (e.g. getblock verbosity 2): only a well-formed
//                          0xc2 leaf is reported, flagged as inferred.
// Returns null when the input is not (recognisably) a P2MR spend.
export function analyzeP2MRSpend(witness, { prevoutIsP2MR = null } = {}) {
  if (prevoutIsP2MR === false) return null;
  const known = prevoutIsP2MR === true;
  const items = Array.isArray(witness) ? witness.map(toBuffer) : [];
  if (items.some((x) => x === null) || items.length === 0) {
    return known ? malformed('witness is empty or not valid hex', items) : null;
  }
  const stack = items.slice();
  let annex = null;
  if (stack.length >= 2 && stack[stack.length - 1].length > 0 && stack[stack.length - 1][0] === 0x50) {
    annex = stack.pop();
  }
  if (stack.length < 2) return known ? malformed('witness has no leaf script and control block', items) : null;

  const control = stack[stack.length - 1];
  const script = stack[stack.length - 2];
  const args = stack.slice(0, -2);
  if (control.length === 0) return known ? malformed('empty control block', items) : null;

  const leafVersion = control[0] & 0xfe;
  const pathBytes = control.length - 1;
  const depthValid = pathBytes % 32 === 0 && pathBytes / 32 <= 128;
  if (!known && !(leafVersion === LEAF_PQ && depthValid)) return null;

  const dis = disassemble(script, leafVersion);
  const keys = [];
  if (leafVersion === LEAF_PQ) {
    dis.ops.forEach((op, i) => {
      if (op.opcode !== OP_CHECKSIGPQ && op.opcode !== OP_CHECKSIGPQVERIFY) return;
      const prev = dis.ops[i - 1];
      const data = prev && prev.data !== undefined ? prev.data : null;
      const algorithm = data === null ? null : algorithmForKeyElement(data);
      // pubkeySize is the raw key size, without the algorithm ID byte.
      keys.push({ opcode: op.name, pubkeySize: data === null ? null : Math.max(0, data.length - 1), algorithm });
    });
  }
  const algorithms = [...new Set(keys.map((k) => k.algorithm).filter(Boolean))];
  const quantumSafe = leafVersion === LEAF_PQ && algorithms.length > 0;

  let label;
  if (quantumSafe) label = `Quantum-safe spend (${algorithms.join(' + ')})`;
  else if (leafVersion === LEAF_PQ) label = 'P2MR spend (post-quantum leaf, no recognised PQ key)';
  else if (leafVersion === LEAF_TAPSCRIPT) label = 'P2MR spend (BIP 342 tapscript leaf, classical Schnorr)';
  else label = `P2MR spend (unknown leaf version 0x${leafVersion.toString(16)})`;

  return {
    label,
    quantumSafe,
    inferred: !known,
    leafVersion,
    leafVersionHex: '0x' + leafVersion.toString(16).padStart(2, '0'),
    leafVersionName: leafVersionName(leafVersion),
    merkleDepth: depthValid ? pathBytes / 32 : null,
    controlBlockSize: control.length,
    controlBlockValid: depthValid,
    witnessSize: witnessSize(items),
    witnessItems: items.length,
    annex: annex !== null,
    script: {
      hex: script.toString('hex'),
      size: script.length,
      asm: formatAsm(dis),
      ops: opsToJson(dis),
      error: dis.error,
    },
    keys,
    algorithms,
    stackItems: args.map((a) => ({ size: a.length, signatureOf: ALGO_BY_SIG.get(a.length)?.name ?? null })),
  };
}

function malformed(error, items) {
  return {
    label: 'P2MR spend (malformed witness)',
    quantumSafe: false,
    inferred: false,
    error,
    witnessSize: witnessSize(items.filter(Boolean)),
    witnessItems: items.length,
    keys: [],
    algorithms: [],
    stackItems: [],
  };
}
