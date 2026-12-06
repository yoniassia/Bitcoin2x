# BIP 360 P2MR (post-quantum) wallets on BTCX test networks

**Draft for [sparrowwallet/sparrow](https://github.com/sparrowwallet/sparrow), test networks
only.** Three commits on `master` at `c82fe34e`. This is for review and discussion; I don't
expect it to be merged while BIP 360 is a proposal and the post-quantum leaf
(`OP_CHECKSIGPQ`, leaf version 0xc2) exists only on the BTCX test network.
Depends on the drongo PR (BIP 360 P2MR library support).

## Motivation

BIP 360 (Pay-to-Merkle-Root) removes Taproot's key path, so coins expose no public key until
they are spent, which protects coins at rest from a future quantum computer. Spending still needs
a signature a quantum computer cannot forge. The BTCX test network adds `OP_CHECKSIGPQ` in
tapscript leaf version `0xc2` with NIST post-quantum signatures, ML-DSA-44/87 (FIPS 204) and
SLH-DSA-SHA2-128s (FIPS 205), so a wallet can lock coins to a post-quantum key (optionally with a
Schnorr key as well) and spend them today, on coins without value. This PR lets people try that in
a real desktop wallet, which is where the design questions (fees for 1-2 kvB inputs, wallets
without xpubs, PSBTs carrying script leaves) show up.

## Scope

Lets Sparrow hold single key **BIP 360 Pay-to-Merkle-Root** wallets whose
addresses lock to post-quantum keys, on `btcxtest` (a BIP 325 signet that
enforces BIP 360 from block 1) and on `regtest` against a local BTCX node:

* **Create**: Settings offers *Pay-to-Merkle-Root (P2MR, BIP 360)* as a script
  type on those networks only, with a *PQ Scheme*: ML-DSA-87 (default),
  ML-DSA-44, SLH-DSA-SHA2-128s, or a hybrid leaf that also requires a Schnorr
  signature. Seed keystores only (BIP39 or Electrum); the other keystore
  sources are disabled with an explanation.
* **Receive**: `tbtcx1z…` / `bcrt1z…` addresses and QR codes, plus the scheme,
  the post-quantum key (algorithm ID byte first), the Schnorr key of hybrid
  leaves, the leaf script, the control block and the size of a spend.
* **Send**: fee estimation uses the exact witness size of the scheme (an
  ML-DSA-87 input is about 1,858 vB, a hybrid ML-DSA-44 input 1,011 vB), and
  change goes to a P2MR change address.
* **Sign**: post-quantum (and Schnorr) signatures in the transaction tab;
  PSBTs carry the BTCX proprietary `btcx` input records, the same ones the
  BTCX node's `p2mrupdatepsbt` / `p2mrsignpsbt` / `p2mrfinalizepsbt` use, so a
  PSBT made by the node (v2, Bitcoin Core's default) signs in Sparrow, and a
  PSBT saved by Sparrow (v0, as today) signs on the node.
* **Watch**: Cormorant imports each derived address as `addr()` (Bitcoin Core
  accepts witness v2 there) and refuses to serve P2MR wallets from a node
  whose `getdeploymentinfo` does not report BIP 360 as active.
* The transaction view describes P2MR inputs ("P2MR Schnorr + ML-DSA-44: 2/2
  signatures, witness 3,877 bytes").

## Disabled for post-quantum wallets

Message signing, wallet export, extra accounts, output descriptor editing and QR, PayNyms,
hardware wallets (connected and airgapped), multisig and watch-only P2MR wallets are not
available, and the UI says why instead of failing. P2MR wallets cannot be created on mainnet,
testnet, testnet4 or signet.

## Usability fixes

A separate small commit (0003) fixes two things found while testing, useful for any wallet: the
password is asked once per signing session (Sign is disabled while the wallet is unlocked and
signed, and the unlocked copy is kept until the PSBT is finalized), and typing a recipient
address no longer moves focus to the label, which made Tab skip into the amount field.

## Design notes

* **No xpubs.** Post-quantum keys come from the seed with a hash-only
  derivation (BTCX/PQHD/v1), so a P2MR wallet cannot derive addresses while
  its seed is encrypted. Sparrow derives an address pool (three gap limits past
  the last used index) whenever the seed is available: before the wallet is
  first encrypted, each time it is opened with its password, after signing,
  and from *Derive More Addresses…* on the Receive tab. Each address's
  post-quantum public key is stored (`V12__P2MR.sql` adds
  `walletNode.p2mrPublicKey` and `wallet.p2mrScheme`), so leaves and PSBT
  records are available without the seed. Secrets are never stored.
* **No descriptor yet.** There is no `p2mr()` descriptor standard, so the
  settings show `p2mr(<scheme>,<keystore>)` as a label and descriptor actions
  explain why they are unavailable.
* **Small footprint.** The P2MR logic lives in drongo (`P2MRWallet`,
  `P2MRPSBT`, `P2MRScheme`); the app adds `P2MRSupport` (texts and pool
  top-ups) and hooks in the settings, receive, transaction and Cormorant code.

## Testing

* `P2MRPersistenceTest`: the scheme and per-address keys survive the
  database; the pool tops up from a decrypted copy; transaction view text.
* `P2MRGuiTest` (headless JavaFX, `xvfb-run -a ./gradlew :test --tests '*P2MRGuiTest'`):
  loads the real settings and receive views with their controllers and checks
  the script type is offered on regtest but not mainnet, the scheme choice and
  warnings, the receive view's address and post-quantum details, and the send
  view's tab order. It skips without a display.
* Result: all 508 tests pass (Xvfb), and drongo's 665.
* Manually on a Linux desktop against a BTCX regtest node: created a hybrid
  ML-DSA-44 wallet, received 1.5 BTC, sent 0.5 BTC (node accepted and mined the
  1,095 vB transaction, witness `[2420, 64, 1351, 33]` bytes), and signed and
  broadcast a PSBT v2 created by the node; later a two-input spend, with one
  password prompt per signing. Steps:
  https://github.com/yoniassia/Bitcoin2x/blob/master/integrations/sparrow/README.md

## Known gaps

* No output descriptor for P2MR (none is specified): no wallet export or
  import, and a wallet is restored from its seed by choosing the same scheme.
* Single key only (one post-quantum key, or a hybrid Schnorr + post-quantum
  leaf); no multisig or miniscript P2MR wallets, no hardware wallets.
* The address pool grows only while the seed is decrypted; if every derived
  address is used and the wallet stays locked, *Get Next Address* repeats the
  last one until the wallet is reopened, signs, or *Derive More Addresses…* is used.
* SLH-DSA-SHA2-128s inputs are about 2 kvB and slow to sign.
* The Electrum server path was not tested against a P2MR-aware ElectrumX (Cormorant was).

## Screenshots

Captured from the GUI test (`build/p2mr-screenshots/`) and from the manual
regtest run. To recapture: run the GUI test under `xvfb-run`, or follow the
README on a desktop and use the system screenshot tool.

![Settings: P2MR script type and post-quantum scheme](screenshots/sparrow-settings-p2mr.png)
![Receive: P2MR address and post-quantum key details](screenshots/sparrow-receive-p2mr.png)
![Send: fee from the real post-quantum witness size](screenshots/sparrow-send-fee.png)
![Signed hybrid P2MR transaction](screenshots/sparrow-signed.png)
![PSBT v2 from the BTCX node, ready to sign](screenshots/sparrow-node-psbt-v2.png)
![Transaction view: P2MR input witness](screenshots/sparrow-input-p2mr-witness.png)

Background: https://github.com/yoniassia/Bitcoin2x (docs/btcx-pq-leaf.md, integrations/SPEC.md).
