# Add btcxtest network and BIP 360 P2MR post-quantum addresses

## What

* `--btcxtest`: a new network, the BTCX public test network for BIP 360.
* Recognise BIP 360 Pay-to-Merkle-Root (witness v2, 32-byte program) as its own
  output type, `OnchainOutputType.WITVER2_P2MR`, plus `bitcoin.is_p2mr_address()`.
* `electrum/p2mr.py`: build single-key P2MR outputs with a post-quantum key
  (ML-DSA-87 by default, ML-DSA-44 optional), derive those keys from the
  wallet seed, compute the BIP 341/342 script-path signature message, and sign.
* Four commands: `p2mr_listaddresses`, `p2mr_getaddress`, `p2mr_getbalance`,
  `p2mr_sweep`.

## Why

BIP 360 proposes P2MR, a Taproot-like output with no key path, so a long-exposure
quantum attacker has no public key to work on. btcxtest is a public test network
(a BIP 325 signet with its own genesis block) that enforces BIP 360 from block
1, plus a post-quantum signature opcode in tapscript leaf version 0xc2
(`OP_CHECKSIGPQ`, ML-DSA / SLH-DSA). It lets wallets try quantum-resistant
outputs end to end today. Coins have no value. Spec and node:
https://github.com/yoniassia/Bitcoin2x (docs/btcx-pq-leaf.md, integrations/SPEC.md).

Nothing changes on mainnet, testnet, testnet4 or signet: the P2MR commands refuse
to run on networks that do not enforce BIP 360.

## Design notes

* **Single-key template.** One 0xc2 leaf `<algorithm id || pq_pubkey> OP_CHECKSIGPQ` plus an
  unspendable `OP_RETURN <TaggedHash("BTCX/P2MRPad", leaf_hash)>` leaf, because a
  depth-zero BIP 360 tree is anyone-can-spend. The padding is derived from the
  key, so the address can always be recomputed from the seed.
* **Keys.** `pq_seed = TaggedHash("BTCX/PQHD/v1", len || root_seed || algo || account || change || index)`,
  then the FIPS 204 key generation seed is `SHAKE256("BTCX/pqc/keygen/v1" || algo || pq_seed)`.
  Hash-only, so breaking secp256k1 keys the wallet published reveals nothing.
* **Crypto.** ML-DSA from `cryptography` (already a dependency), pure mode,
  empty context, over the 32-byte sighash. `cryptography` signs hedged rather
  than deterministically; both verify the same.
* **Signature message** is exactly BIP 342's (ext_flag 1, key_version 0), as
  BIP 360 specifies. Tests compare it with Bitcoin Core's functional test
  framework for every hash type.

## Testing

* `tests/test_p2mr.py`: network constants, address round trips, derivation and
  sighash against shared vectors, a sign/verify round trip parsed back with
  `Transaction`, and the commands on a restored wallet.
* End to end (in the BTCX repository CI): a BTCX regtest node funds an address
  from `p2mr_getaddress`, Electrum's code signs the ML-DSA-87 spend, and the node
  accepts and mines it.

## Not in this PR

Showing P2MR coins in the normal balance/history and coin chooser, the Qt/QML
receive tab, PSBT fields (no BIP yet), hardware wallet support, Lightning. Happy
to follow up if the direction is welcome, or to keep this as a plugin instead.
