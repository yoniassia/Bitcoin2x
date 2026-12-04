import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  algorithmForKeyElement,
  analyzeP2MRSpend,
  disassemble,
  formatAsm,
  isP2MROutput,
  opcodeName,
  witnessSize,
} from '../src/script.js';
import { txModel } from '../src/model.js';
import {
  bytes,
  CONTROL_DEPTH2,
  encodeSegwit,
  FUND_TX,
  LEAF_SCRIPT_87,
  P2MR_A,
  pushData,
  SPEND_TX,
  SPEND_WITNESS,
  SPEND_WITNESS_SIZE,
} from './helpers/fixtures.js';

describe('opcode names', () => {
  test('classic opcodes', () => {
    assert.equal(opcodeName(0x00), 'OP_0');
    assert.equal(opcodeName(0x20), 'OP_PUSHBYTES_32');
    assert.equal(opcodeName(0x52), 'OP_2');
    assert.equal(opcodeName(0x76), 'OP_DUP');
    assert.equal(opcodeName(0xa9), 'OP_HASH160');
    assert.equal(opcodeName(0x88), 'OP_EQUALVERIFY');
    assert.equal(opcodeName(0xac), 'OP_CHECKSIG');
    assert.equal(opcodeName(0xb1), 'OP_CHECKLOCKTIMEVERIFY');
    assert.equal(opcodeName(0xb2), 'OP_CHECKSEQUENCEVERIFY');
    assert.equal(opcodeName(0xb9), 'OP_NOP10');
    assert.equal(opcodeName(0xba), 'OP_CHECKSIGADD');
    assert.equal(opcodeName(0xff), 'OP_INVALIDOPCODE');
  });

  test('0xbb / 0xbc depend on the leaf version', () => {
    assert.equal(opcodeName(0xbb, 0xc2), 'OP_CHECKSIGPQ');
    assert.equal(opcodeName(0xbc, 0xc2), 'OP_CHECKSIGPQVERIFY');
    assert.equal(opcodeName(0xbb, 0xc0), 'OP_SUCCESS187');
    assert.equal(opcodeName(0xbd, 0xc2), 'OP_SUCCESS189');
    assert.equal(opcodeName(0xbb), 'OP_UNKNOWN');
    assert.equal(opcodeName(0x7e), 'OP_CAT');
    assert.equal(opcodeName(0x7e, 0xc0), 'OP_SUCCESS126');
  });
});

describe('disassembler', () => {
  test('P2PKH style script', () => {
    const hex = '76a914' + '11'.repeat(20) + '88ac';
    const d = disassemble(hex);
    assert.equal(d.error, null);
    assert.deepEqual(
      d.ops.map((o) => o.name),
      ['OP_DUP', 'OP_HASH160', 'OP_PUSHBYTES_20', 'OP_EQUALVERIFY', 'OP_CHECKSIG'],
    );
    assert.equal(formatAsm(d), `OP_DUP OP_HASH160 ${'11'.repeat(20)} OP_EQUALVERIFY OP_CHECKSIG`);
  });

  test('PUSHDATA2 with an ML-DSA-87 key element (ID 2 + 2592 bytes) and OP_CHECKSIGPQ', () => {
    const d = disassemble(LEAF_SCRIPT_87, 0xc2);
    assert.equal(d.error, null);
    assert.equal(d.size, 2597);
    assert.equal(d.ops.length, 2);
    assert.equal(d.ops[0].name, 'OP_PUSHDATA2');
    assert.equal(d.ops[0].data.length, 2593);
    assert.equal(d.ops[0].data[0], 2);
    assert.equal(d.ops[1].name, 'OP_CHECKSIGPQ');
    assert.equal(d.ops[1].offset, 2596);
    assert.match(formatAsm(d), /^OP_PUSHDATA2 <2593 bytes [0-9a-f]{16}…[0-9a-f]{16}> OP_CHECKSIGPQ$/);
  });

  test('PUSHDATA1, PUSHDATA4, small ints and empty pushes', () => {
    const d = disassemble('4c03aabbcc' + '4e02000000ddee' + '00' + '51' + '4c00');
    assert.equal(d.error, null);
    assert.equal(formatAsm(d), 'OP_PUSHDATA1 aabbcc OP_PUSHDATA4 ddee OP_0 OP_1 OP_PUSHDATA1 <empty>');
  });

  test('truncated pushes and bad hex are reported, not thrown', () => {
    const d = disassemble('4d0a00aabb');
    assert.match(d.error, /runs past the end/);
    assert.equal(d.ops.at(-1).truncated, true);
    assert.match(disassemble('4d01').error, /truncated OP_PUSHDATA2 length/);
    assert.equal(disassemble('zz').error, 'invalid hex');
    assert.equal(disassemble('abc').error, 'invalid hex');
  });
});

describe('P2MR detection', () => {
  const root = '7f'.repeat(32);
  test('outputs: OP_2 <32 bytes>, as witness_v2_p2mr, witness_unknown or p2mr', () => {
    assert.equal(isP2MROutput({ type: 'witness_v2_p2mr', hex: '5220' + root }), true);
    assert.equal(isP2MROutput({ type: 'witness_v2_p2mr' }), true);
    assert.equal(isP2MROutput({ type: 'witness_unknown', hex: '5220' + root }), true);
    assert.equal(isP2MROutput({ type: 'p2mr', hex: '5220' + root }), true);
    assert.equal(isP2MROutput({ type: 'witness_v1_taproot', hex: '5120' + root }), false);
    assert.equal(isP2MROutput({ type: 'witness_unknown', hex: '521f' + '7f'.repeat(31) }), false);
    assert.equal(isP2MROutput({ type: 'witness_unknown', hex: '5220' + root + '00' }), false);
    assert.equal(isP2MROutput(null), false);
  });

  test('bech32m test vectors (fixture address encoder)', () => {
    const prog = Buffer.from('751e76e8199196d454941c45d1b3a323f1433bd6', 'hex');
    assert.equal(encodeSegwit('bc', 0, prog), 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
    assert.equal(
      encodeSegwit('bc', 1, Buffer.concat([prog, prog])),
      'bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7kt5nd6y',
    );
    assert.ok(P2MR_A.address.startsWith('tbtcx1z'), 'witness v2 addresses start with "z" after the separator');
  });

  test('witness size counts length prefixes', () => {
    assert.equal(witnessSize(SPEND_WITNESS), SPEND_WITNESS_SIZE);
    assert.equal(witnessSize([]), 0);
    assert.equal(witnessSize(['00']), 3);
  });
});

describe('P2MR spend analysis', () => {
  test('0xc2 leaf with a 2592-byte key: ML-DSA-87, depth 2', () => {
    const pq = analyzeP2MRSpend(SPEND_WITNESS, { prevoutIsP2MR: true });
    assert.equal(pq.label, 'Quantum-safe spend (ML-DSA-87)');
    assert.equal(pq.quantumSafe, true);
    assert.equal(pq.inferred, false);
    assert.equal(pq.leafVersion, 0xc2);
    assert.equal(pq.leafVersionHex, '0xc2');
    assert.equal(pq.leafVersionName, 'BTCX post-quantum tapscript');
    assert.equal(pq.merkleDepth, 2);
    assert.equal(pq.controlBlockSize, 65);
    assert.equal(pq.witnessSize, SPEND_WITNESS_SIZE);
    assert.deepEqual(pq.keys, [{ opcode: 'OP_CHECKSIGPQ', pubkeySize: 2592, algorithm: 'ML-DSA-87' }]);
    assert.deepEqual(pq.stackItems, [{ size: 4627, signatureOf: 'ML-DSA-87' }]);
    assert.equal(pq.script.size, 2597);
    assert.equal(pq.script.ops[1].name, 'OP_CHECKSIGPQ');
  });

  test('inferred from the witness when the prevout is unknown', () => {
    const pq = analyzeP2MRSpend(SPEND_WITNESS);
    assert.equal(pq.inferred, true);
    assert.equal(pq.quantumSafe, true);
    assert.equal(analyzeP2MRSpend(SPEND_WITNESS, { prevoutIsP2MR: false }), null);
  });

  test('a key element needs a known algorithm ID and the matching key size', () => {
    assert.equal(algorithmForKeyElement(Buffer.concat([Buffer.from([2]), bytes(2592, 'k')])), 'ML-DSA-87');
    assert.equal(algorithmForKeyElement(bytes(2592, 'k')), null); // bare key, no ID
    assert.equal(algorithmForKeyElement(Buffer.concat([Buffer.from([1]), bytes(2592, 'k')])), null); // ID 1 is ML-DSA-44
    assert.equal(algorithmForKeyElement(Buffer.concat([Buffer.from([9]), bytes(32, 'k')])), null); // unknown ID
    assert.equal(algorithmForKeyElement(Buffer.alloc(0)), null);
  });

  test('ML-DSA-44 and SLH-DSA-SHA2-128s keys in one leaf', () => {
    const script = Buffer.concat([
      pushData(Buffer.concat([Buffer.from([1]), bytes(1312, 'k44')])), // ID 1: ML-DSA-44
      Buffer.from([0xbc]), // OP_CHECKSIGPQVERIFY
      pushData(Buffer.concat([Buffer.from([3]), bytes(32, 'slh')])), // ID 3: SLH-DSA-SHA2-128s
      Buffer.from([0xbb]), // OP_CHECKSIGPQ
    ]);
    const control = Buffer.concat([Buffer.from([0xc3]), bytes(32, 'p')]); // parity bit set, depth 1
    const w = [bytes(7856, 's2'), bytes(2420, 's1'), script, control].map((b) => b.toString('hex'));
    const pq = analyzeP2MRSpend(w, { prevoutIsP2MR: true });
    assert.equal(pq.label, 'Quantum-safe spend (ML-DSA-44 + SLH-DSA-SHA2-128s)');
    assert.equal(pq.leafVersion, 0xc2);
    assert.equal(pq.merkleDepth, 1);
    assert.deepEqual(
      pq.keys.map((k) => [k.opcode, k.algorithm]),
      [
        ['OP_CHECKSIGPQVERIFY', 'ML-DSA-44'],
        ['OP_CHECKSIGPQ', 'SLH-DSA-SHA2-128s'],
      ],
    );
    assert.deepEqual(
      pq.stackItems.map((s) => s.signatureOf),
      ['SLH-DSA-SHA2-128s', 'ML-DSA-44'],
    );
  });

  test('0xc0 tapscript leaf inside P2MR is not quantum-safe', () => {
    const script = Buffer.concat([pushData(bytes(32, 'xonly')), Buffer.from([0xac])]);
    const control = Buffer.from([0xc0]); // depth 0: single leaf
    const w = [bytes(64, 'schnorr'), script, control].map((b) => b.toString('hex'));
    const pq = analyzeP2MRSpend(w, { prevoutIsP2MR: true });
    assert.equal(pq.quantumSafe, false);
    assert.equal(pq.label, 'P2MR spend (BIP 342 tapscript leaf, classical Schnorr)');
    assert.equal(pq.merkleDepth, 0);
    assert.match(pq.script.asm, /OP_CHECKSIG$/);
    // Without the prevout a 0xc0 spend cannot be told apart from Taproot.
    assert.equal(analyzeP2MRSpend(w), null);
  });

  test('annex is skipped; bad control blocks are flagged', () => {
    const withAnnex = [...SPEND_WITNESS, '50aa'];
    const pq = analyzeP2MRSpend(withAnnex, { prevoutIsP2MR: true });
    assert.equal(pq.annex, true);
    assert.equal(pq.merkleDepth, 2);
    assert.equal(pq.witnessSize, SPEND_WITNESS_SIZE + 3);

    const badControl = [SPEND_WITNESS[0], SPEND_WITNESS[1], 'c2' + '00'.repeat(31)];
    const bad = analyzeP2MRSpend(badControl, { prevoutIsP2MR: true });
    assert.equal(bad.merkleDepth, null);
    assert.equal(bad.controlBlockValid, false);
    assert.equal(analyzeP2MRSpend(badControl), null);
  });

  test('non-P2MR witnesses are ignored, malformed P2MR witnesses do not throw', () => {
    assert.equal(analyzeP2MRSpend(FUND_TX.vin[0].txinwitness), null);
    assert.equal(analyzeP2MRSpend([]), null);
    assert.equal(analyzeP2MRSpend(undefined), null);
    assert.equal(analyzeP2MRSpend(['zz'], { prevoutIsP2MR: true }).label, 'P2MR spend (malformed witness)');
    assert.equal(analyzeP2MRSpend(['aa'], { prevoutIsP2MR: true }).quantumSafe, false);
  });

  test('tx model tags outputs and spends', () => {
    const m = txModel(SPEND_TX, [{ value: 5, scriptPubKey: FUND_TX.vout[0].scriptPubKey }]);
    assert.equal(m.p2mrOutputs, 1);
    assert.equal(m.pqSpends, 1);
    assert.equal(m.vout[0].label, 'quantum-resistant output (BIP 360)');
    assert.equal(m.vout[0].type, 'witness_v2_p2mr');
    assert.equal(m.vout[1].p2mr, false);
    assert.equal(m.feeSats, 20000);
    assert.equal(m.vin[0].pq.inferred, false);
    assert.equal(CONTROL_DEPTH2.length, 65);
  });
});
