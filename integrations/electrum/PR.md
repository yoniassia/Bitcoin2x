# BIP 360 P2MR support: post-quantum wallets on test networks (Qt GUI, PSBT, CLI)

**Draft for [spesmilo/electrum](https://github.com/spesmilo/electrum).** Five commits; they apply
unchanged to `master` at `51cc74eeb` (5 Dec 2026) and were tested on `32fef249`. Read the scope first:
this is **test networks only**.

## Scope and honesty

* BIP 360 (Pay-to-Merkle-Root, witness v2) is a draft. This PR makes Electrum understand and spend
  P2MR outputs on `--regtest` (against a node that enforces BIP 360) and on `--btcxtest`, a new public
  test network (a BIP 325 signet with its own genesis block). **Nothing is enabled on mainnet, testnet,
  testnet4 or signet**: the wallet type, the wizard entry and the commands refuse to run there.
* BIP 360 only defines Schnorr signatures in P2MR leaves. The post-quantum signature opcode
  (`OP_CHECKSIGPQ`, ML-DSA-44/87 and SLH-DSA-SHA2-128s, tapscript leaf version `0xc2`) is an
  **extension of the BTCX test network**, not part of BIP 360. It is spelled out in
  [docs/btcx-pq-leaf.md](https://github.com/yoniassia/Bitcoin2x/blob/master/docs/btcx-pq-leaf.md); the wallet
  rules the PR follows (templates, key derivation, address pool, PSBT records) are a draft in
  [integrations/SPEC.md](https://github.com/yoniassia/Bitcoin2x/blob/master/integrations/SPEC.md) and may change.
* On a plain Bitcoin Core regtest node these outputs are anyone-can-spend. The wizard and the start-up
  warning say so.
* If upstream prefers, the wallet type can live in a plugin instead; the commits are split so that the library
  part (0001), the wallet and PSBT part (0002) and the GUI (0003) can be taken or dropped separately.

## What

* **0001** the `--btcxtest` network, `bitcoin.is_p2mr_address()`, `OnchainOutputType.WITVER2_P2MR`,
  `electrum/p2mr.py` (single-key post-quantum template, BIP 341/342 script-path signature message) and four
  CLI commands. (Already in the series before this PR.)
* **0002** wallet type `p2mr` (`keystore.P2MR_KeyStore`, `wallet.P2MR_Wallet`): six schemes
  (`mldsa87` default, `mldsa44`, `slhdsa128s`, and the hybrid `hybrid-*` that needs a Schnorr and a post-quantum
  signature), BIP 32 / BIP 39 seed derivation, an address pool, real witness sizes in fee estimation, BTCX PSBT
  records and PSBT version 2 import, `create --p2mr_scheme` / `restore --p2mr_scheme`.
* **0003** Qt GUI: wizard, address dialog, send/transaction dialogs with the post-quantum sizes, warnings and
  disabled menus for what cannot work.
* **0004** (general fix) without server fee estimates, regtest and btcxtest fall back to 2 sat/vB instead of
  the mainnet fallback of 150 sat/vB; a P2MR input is 1 to 2 kvB, so the old default was costly even on test coins.
* **0005** (general fix) the Send tab's *Pay to* field kept a height computed before its font and style were
  applied, and shrank on first use, moving the form below it; it is now sized when shown.

## Motivation

BIP 360 (Pay-to-Merkle-Root) removes Taproot's key path, so a coin exposes no public key until it is spent:
that protects coins at rest from a future quantum computer, but a spend still needs signatures that a quantum
computer cannot forge. The BTCX test network adds `OP_CHECKSIGPQ` in tapscript leaf version `0xc2` with NIST
post-quantum signatures, ML-DSA-44 and ML-DSA-87 (FIPS 204) and SLH-DSA-SHA2-128s (FIPS 205), so a wallet can
lock coins to a post-quantum key (optionally together with a Schnorr key) and spend them today, on coins without value.

A post-quantum wallet that is only a command line tool is not testable by the people who would have to review
the design. With this, the whole flow works in a normal wallet: create, back up, receive, see balance and history,
send, export and import PSBTs, bump fees. It also exercises what a P2MR output needs from a software wallet:
spends of 1 to 2 kvB per input, wallets without xpubs, and PSBTs that carry script leaves.

## Design notes

* **Template** ([SPEC.md](https://github.com/yoniassia/Bitcoin2x/blob/master/integrations/SPEC.md) 2 and 2.1): one leaf
  `<algo_id || pq_pubkey> OP_CHECKSIGPQ` (hybrid: `<xonly> OP_CHECKSIGVERIFY <algo_id || pq_pubkey> OP_CHECKSIGPQ`)
  with leaf version `0xc2`, plus a deterministic unspendable `OP_RETURN` padding leaf, because a depth-zero P2MR tree is
  anyone-can-spend. The address is a pure function of the key, so it can be recomputed from the seed.
* **Keys**: `pq_seed = TaggedHash("BTCX/PQHD/v1", ...)` of the BIP 32 root seed (Electrum seed or BIP 39), hash only, so
  breaking secp256k1 learns nothing about PQ keys. The hybrid Schnorr key is `m/360'/1'/0'/change/index` of the same seed.
* **No xpubs, so an address pool.** An address can only be derived while the seed is decrypted. The wallet derives
  `2 x gap limit` addresses past the last used one at creation and whenever the password is available (signing,
  unlocking, an explicit *Extend address pool* action), stores addresses and public keys, and **stops** when it runs out:
  it never hands out an address it did not derive, and the GUI says to unlock. A wallet with no password derives on demand.
  This means no watch-only P2MR wallet, no master public key and no hardware wallet support (a watch-only wallet would need a
  list of addresses and keys, not an xpub); the wizard, menus and docs say so.
* **PSBT**: for each own P2MR input the wallet writes `witness_utxo` and the node's proprietary leaf record
  (`0xFC` / `btcx` / `0x00`: control block -> leaf script || leaf version), signing adds `0x01` signature records and
  finalizes (dropping the `btcx` records), exactly like the node's `p2mrupdatepsbt` / `p2mrsignpsbt` /
  `p2mrfinalizepsbt`. A wallet-exported PSBT can be signed and finalized by the node, and the other way round. A
  leaf record that does not commit to the spent output is rejected on import. Electrum only knew PSBT version 0; the node
  creates version 2 (BIP 370) by default, so import converts v2 to v0 (locktime rules as in Bitcoin Core, unknown and
  proprietary records kept). Export stays version 0, which the node reads.
* **Fees**: the witness is about 3.8 kB (ML-DSA-44) to 8 kB (SLH-DSA) per input. `PartialTxInput.witness_sizehint` carries
  the real size per scheme, so coin selection, the fee slider and the dialogs show about 1 to 2 kvB per input.
  Signature sizes are fixed per scheme (hedged or deterministic), so the estimate equals the signed size.
* **Dependencies**: none new at runtime. `cryptography` (already required) provides ML-DSA from version 46 (OpenSSL 3.5); SLH-DSA is
  vendored pure Python (`electrum/slhdsa.py`, about 0.25 s per key and 2 s per signature, and the GUI says so);
  Schnorr uses `electrum_ecc`.
* **Touching core code**: `PartialTxInput` gains `btcx_leaves`, `btcx_sigs` (parse, serialize, combine, finalize, JSON) and a
  non-serialized `p2mr_path`; `Transaction.serialize_witness` uses them; `Abstract_Wallet.supports_messages()` gives the GUI a
  capability check; `load_keystore` knows `p2mr`. Everything else is new code.

## Disabled for post-quantum wallets

Post-quantum keys have no BIP 32 public derivation and no message-signing standard, so for `p2mr` wallets these are
off, with a tooltip or note rather than an error: Lightning, *Sign/verify message*, *Encrypt/decrypt message*,
*Private keys* (export, import), master public key and watch-only wallets, hardware wallets,
multisig. The wallet type, wizard entry and commands are refused on mainnet, testnet, testnet4 and signet.

## Testing

* `tests/test_p2mr.py` (unchanged tests still pass) and `tests/test_p2mr_wallet.py`: the shared wallet vectors (single
  key, SLH-DSA, hybrid, input sizes); wallets for all six schemes (addresses against independent derivation, BIP 39 and
  passphrases, save and reload); the address pool encrypted and not; spends per scheme with the witnesses verified
  independently (post-quantum and Schnorr signatures against the BIP 341/342 message); fee and size estimates; sweeping, change,
  RBF bump and cancel; PSBT export with `btcx` records, partial signing, import of node-style signature records, PSBT v2
  import (locktime rules, unknown and proprietary records, malformed input); wizard flows; the CLI.
* `tests/qt/test_p2mr_gui.py` (pytest-qt, offscreen): drives the wizard to create a wallet on regtest, opens the main window,
  checks the address list and address dialog, the send confirmation (fee and size), the transaction dialog on an unsigned v2
  PSBT then signs it, the disabled menus, the locked-pool notice, and saves screenshots.
* `tests/test_p2mr_regtest.py` (needs `BITCOIND=...`, skipped otherwise): starts a BTCX regtest node, funds and spends every scheme,
  checks `createp2mraddress` against the wallet's addresses, and round-trips PSBTs through the node in both directions
  including version 2.
* By hand, in the real Qt GUI against ElectrumX on a local BTCX regtest node: created a wallet in the wizard, received,
  saw the SPV-verified balance, sent back with a password, the node mined the 1,070 vB transaction.

Results (on `32fef249` with the five patches): the full suite without `tests/qml`, `tests/regtest` and `tests/qt`
1267 passed, 11 skipped; `tests/qt/test_p2mr_gui.py` 6 passed (offscreen; the layout test also on xcb);
`tests/test_p2mr_regtest.py` 6 passed against a BTCX node.

## Screenshots

![Wizard: wallet type](screenshots/electrum-wizard-wallet-type.png)
![Wizard: choose scheme](screenshots/electrum-wizard-scheme-details.png)
![Receive tab](screenshots/electrum-receive.png)
![Address details](screenshots/electrum-address-details.png)
![Send: confirm dialog with the post-quantum fee](screenshots/electrum-send-confirm.png)
![Transaction dialog](screenshots/electrum-transaction.png)
![Unsigned PSBT with estimated witness sizes](screenshots/electrum-transaction-unsigned-psbt.png)
![Address pool running out while locked](screenshots/electrum-pool-locked.png)
![Wallet information](screenshots/electrum-wallet-info.png)

How to capture them:

* **From the smoke test** (reproducible, offscreen):
  `QT_QPA_PLATFORM=offscreen P2MR_SCREENSHOT_DIR=/tmp/shots python -m pytest tests/qt/test_p2mr_gui.py`
  writes `electrum-p2mr-<name>.png`; copy them to `screenshots/electrum-<name>.png` (drop the `p2mr-`).
* **By hand** on a Linux desktop, or on a headless X server (`Xvfb :98 -screen 0 1280x900x24 &`,
  `DISPLAY=:98 ./run_electrum --regtest ...`, then `import -window root shot.png` from ImageMagick):
  follow [README.md](README.md), "Run the patched GUI against a local BTCX regtest node". The files
  `screenshots/electrum-real-*.png` were taken this way.

## Known gaps

* No output descriptor: none is specified for P2MR yet, so a wallet is restored from its seed plus the scheme,
  which the seed does not encode (the wizard and seed dialog say so).
* Single key only (one post-quantum key, or one Schnorr and one post-quantum key in a hybrid leaf).
* The address pool only grows while the seed is decrypted; a restored wallet starts with 40 receiving and 20 change
  addresses and extends when unlocked.
* SLH-DSA is pure Python: about 15 s to create a wallet with the default pool and about 2 s per signature.
* PSBT export is version 0 only; an ML-DSA-87 PSBT is too large for a QR code.

Also not in this PR: QML (Android) GUI, hardware wallets, multisig, watch-only P2MR wallets, Lightning, descriptors, accounts other than 0, the
public btcxtest network (no servers yet; the ElectrumX coin class is in its own PR), signature checks of imported
`btcx` signature records (the node checks them on broadcast). Happy to keep this as a plugin, or to wait for a BIP.
