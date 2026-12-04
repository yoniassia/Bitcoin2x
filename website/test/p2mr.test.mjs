// Checks public/assets/p2mr.js against the official BIP 360 construction vectors.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { p2mr, tapLeafHash, bytesToHex } from "../public/assets/p2mr.js";

const vectors = JSON.parse(readFileSync(new URL("../../core/src/test/data/p2mr_construction.json", import.meta.url))).test_vectors;

function collectLeaves(tree, out = []) {
  if (Array.isArray(tree)) tree.forEach((t) => collectLeaves(t, out));
  else out.push(tree);
  return out;
}

for (const v of vectors) {
  const tree = v.given.scriptTree;
  if (v.expected.error) {
    if (v.given.internalPubkey) continue; // P2MR never takes an internal key; nothing to construct
    test(`${v.id} (error)`, async () => {
      await assert.rejects(() => p2mr(tree));
    });
    continue;
  }
  test(v.id, async () => {
    const leaves = collectLeaves(tree);
    if (v.intermediary.leafHashes) {
      const got = await Promise.all(leaves.map((l) => tapLeafHash(l.script, l.leafVersion)));
      assert.deepEqual(got.map(bytesToHex), v.intermediary.leafHashes);
    }
    const r = await p2mr(tree, "bc");
    assert.equal(r.merkleRoot, v.intermediary.merkleRoot);
    assert.equal(r.scriptPubKey, v.expected.scriptPubKey);
    if (v.expected.bip350Address) assert.equal(r.address, v.expected.bip350Address);
  });
}
