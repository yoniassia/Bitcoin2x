// Turns raw RPC objects into the models the pages and the JSON API show.
// Pure functions, no RPC access.

import { analyzeP2MRSpend, isP2MROutput, P2MR_LABEL, witnessSize } from './script.js';

export const toSats = (btc) => Math.round(Number(btc) * 1e8);

export function outputModel(out) {
  const spk = out.scriptPubKey || {};
  const p2mr = isP2MROutput(spk);
  return {
    n: out.n,
    value: out.value,
    sats: toSats(out.value),
    type: spk.type ?? null,
    address: spk.address ?? (Array.isArray(spk.addresses) ? spk.addresses[0] : null) ?? null,
    scriptHex: spk.hex ?? '',
    asm: spk.asm ?? '',
    p2mr,
    label: p2mr ? P2MR_LABEL : null,
    merkleRoot: p2mr && typeof spk.hex === 'string' ? spk.hex.slice(4) : null,
  };
}

// prevout: { value, scriptPubKey } of the spent output, or null if unknown.
export function inputModel(vin, prevout) {
  const witness = Array.isArray(vin.txinwitness) ? vin.txinwitness : [];
  if (vin.coinbase !== undefined) {
    return { coinbase: true, sequence: vin.sequence, witnessItems: witness.length, witnessSize: witnessSize(witness), pq: null };
  }
  const prev = prevout ? outputModel({ n: vin.vout, value: prevout.value, scriptPubKey: prevout.scriptPubKey }) : null;
  return {
    coinbase: false,
    txid: vin.txid,
    vout: vin.vout,
    sequence: vin.sequence,
    prevout: prev && { value: prev.value, sats: prev.sats, type: prev.type, address: prev.address, p2mr: prev.p2mr },
    witnessItems: witness.length,
    witnessSize: witnessSize(witness),
    pq: analyzeP2MRSpend(witness, { prevoutIsP2MR: prev ? prev.p2mr : null }),
  };
}

// prevouts: array aligned with tx.vin (entries may be null). Falls back to vin.prevout,
// which getrawtransaction verbosity 2 provides.
export function txModel(tx, prevouts = []) {
  const vin = (tx.vin || []).map((v, i) => {
    const p = prevouts[i] ?? (v.prevout ? { value: v.prevout.value, scriptPubKey: v.prevout.scriptPubKey } : null);
    return inputModel(v, p);
  });
  const vout = (tx.vout || []).map(outputModel);
  const coinbase = vin.length > 0 && vin[0].coinbase;
  const totalOutSats = vout.reduce((s, o) => s + o.sats, 0);
  let feeSats = typeof tx.fee === 'number' ? toSats(tx.fee) : null;
  if (feeSats === null && !coinbase && vin.length > 0 && vin.every((i) => i.prevout)) {
    feeSats = vin.reduce((s, i) => s + i.prevout.sats, 0) - totalOutSats;
  }
  return {
    txid: tx.txid,
    wtxid: tx.hash ?? tx.txid,
    version: tx.version,
    locktime: tx.locktime,
    size: tx.size,
    vsize: tx.vsize,
    weight: tx.weight,
    coinbase,
    vin,
    vout,
    totalOutSats,
    feeSats,
    p2mrOutputs: vout.filter((o) => o.p2mr).length,
    p2mrSpends: vin.filter((i) => i.pq).length,
    pqSpends: vin.filter((i) => i.pq && i.pq.quantumSafe).length,
  };
}

export function txSummary(m) {
  return {
    txid: m.txid,
    coinbase: m.coinbase,
    inputs: m.vin.length,
    outputs: m.vout.length,
    totalOutSats: m.totalOutSats,
    vsize: m.vsize,
    p2mrOutputs: m.p2mrOutputs,
    p2mrSpends: m.p2mrSpends,
    pqSpends: m.pqSpends,
  };
}

export function blockHeader(b) {
  return {
    hash: b.hash,
    height: b.height,
    confirmations: b.confirmations,
    time: b.time,
    mediantime: b.mediantime,
    version: b.version,
    versionHex: b.versionHex,
    merkleroot: b.merkleroot,
    bits: b.bits,
    nonce: b.nonce,
    difficulty: b.difficulty,
    chainwork: b.chainwork,
    size: b.size,
    strippedsize: b.strippedsize,
    weight: b.weight,
    nTx: b.nTx ?? (Array.isArray(b.tx) ? b.tx.length : null),
    previousblockhash: b.previousblockhash ?? null,
    nextblockhash: b.nextblockhash ?? null,
  };
}

// Counts for a getblock verbosity 2 result. Spends are inferred from the witness here,
// because verbosity 2 carries no prevouts.
export function blockStats(b) {
  const txs = (b.tx || []).map((t) => txSummary(txModel(t)));
  return {
    txs,
    p2mrOutputs: txs.reduce((s, t) => s + t.p2mrOutputs, 0),
    p2mrSpends: txs.reduce((s, t) => s + t.p2mrSpends, 0),
    pqSpends: txs.reduce((s, t) => s + t.pqSpends, 0),
  };
}
