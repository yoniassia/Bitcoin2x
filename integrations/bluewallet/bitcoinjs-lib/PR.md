# Add networks.btcxtest (BIP 360 P2MR test network)

Adds a network object for btcxtest, a public test network that enforces BIP 360
(Pay-to-Merkle-Root, witness v2) and post-quantum signatures on top of testnet4
history: testnet version bytes with bech32 HRP `tbtcx`. Details:
https://github.com/yoniassia/Bitcoin2x

P2MR addresses (`tbtcx1z…`) already work through the future-segwit path; the
new test covers encoding and decoding on this network. A second commit adds
`payments.p2mr` (BIP 360 outputs and script-path witnesses from a script tree;
P2TR without the internal key) and exports `tapBranchHash`. Signing uses the
existing `hashForWitnessV1` with a leaf hash; the library gets no post-quantum
code. Built files in `src/` are regenerated with `npm run build`.

Tested with fixtures from shared vectors, and end to end: a BTCX regtest node
accepts and mines a spend built with `payments.p2mr` and signed with ML-DSA-87
(`@noble/post-quantum`).

I understand you may not want test networks beyond Bitcoin's own in the
library; users can always pass their own `Network` object, so feel free to
close if so.
