# Sparrow Wallet + drongo: btcxtest and BIP 360 P2MR wallets

**Status: working GUI on regtest (tested end to end), testnet only.** Sparrow
can create a post-quantum P2MR wallet, show and receive to its addresses,
estimate fees from the real post-quantum witness size, sign (also PSBTs made by
the BTCX node, v0 or v2) and broadcast. The drongo library part is also tested
end to end in CI for all six schemes.

| | |
|---|---|
| Upstream | [sparrowwallet/sparrow](https://github.com/sparrowwallet/sparrow), [sparrowwallet/drongo](https://github.com/sparrowwallet/drongo) (both Apache-2.0) |
| Base commits | sparrow `c82fe34e`, drongo `aa75a9b8` (2 Dec / 23 Nov 2026) |
| Patches | [`drongo/patches/`](drongo/patches/) (0001 network and addresses, 0002 wallets), [`patches/`](patches/) (0001 network option, 0002 GUI, 0003 signing and send form fixes) |
| Draft upstream PRs | [drongo/PR.md](drongo/PR.md), [PR.md](PR.md) |
| Wallet rules | [../SPEC.md](../SPEC.md) (draft v3) |

Never use these patches with mainnet keys or real bitcoin. P2MR wallets can
only be created on `btcxtest` and `regtest`.

## What works in the GUI

| Feature | Where | Notes |
|---|---|---|
| BTCX networks | `--network btcxtest` (restart menu, flag file), `--network regtest` | regtest is for a local BTCX node |
| Create a P2MR wallet | Settings: Script Type *Pay-to-Merkle-Root (P2MR, BIP 360)*, then *PQ Scheme* | ML-DSA-87 (default), ML-DSA-44, SLH-DSA-SHA2-128s, and hybrid Schnorr + each of them |
| Seed keystores only | Keystore tab | hardware, airgapped and watch-only sources are disabled with an explanation |
| Receive | Receive tab | `bcrt1z…` / `tbtcx1z…` address and QR, plus the scheme, post-quantum key (algorithm ID first), Schnorr key for hybrids, leaf script, control block and spend size |
| Address pool | automatic, plus *Derive More Addresses…* on the Receive tab | post-quantum keys have no xpub: addresses are derived when the seed is decrypted (on creation, every time the wallet is opened, after signing, on request) and stored per address |
| Balance, history, addresses, UTXOs | usual tabs | through Cormorant (Bitcoin Core / BTCX node) or an Electrum server |
| Send | Send tab | fees use the exact witness size per scheme (for example 1,011 vB per hybrid ML-DSA-44 input); change goes to a P2MR change address |
| Sign and broadcast | transaction tab | ML-DSA and SLH-DSA signatures, plus BIP 340 for hybrids; witness `[pq sig, (schnorr sig), leaf, control block]` |
| PSBT | Save/Load Transaction, *Open Transaction → From Text* | loads v0 and v2 (the node's default); created as v2 and saved as v0, as upstream Sparrow does; P2MR inputs carry the BTCX `btcx` leaf and signature records the node's `p2mrupdatepsbt` / `p2mrsignpsbt` / `p2mrfinalizepsbt` use, kept even when xpubs are left out, so PSBTs go both ways between Sparrow and the node |
| Transaction view | input detail | "P2MR Schnorr + ML-DSA-44: 2/2 signatures, witness 3,877 bytes" |
| Safety checks | Cormorant | refuses to serve P2MR wallets from a node whose `getdeploymentinfo` does not show `p2mr` active |

Patch 0003 has two general fixes from the regtest click-through: signing an encrypted
wallet's transaction disables *Sign* while the wallet is unlocked and signed and keeps the
unlocked copy until the PSBT is finalized or the tab closes, so the password is asked once per
signing session; and typing a recipient address no longer moves focus to *Label* as soon as the
address is valid, so Tab goes Pay to → Label → Amount (`sendViewTabOrderReachesLabelThenAmount`).

Not available for P2MR wallets, with a message saying so: output descriptors
(none exist for P2MR yet; the settings show `p2mr(<scheme>,<keystore>)` as a
label only), wallet export, extra accounts, message signing, PayNyms, hardware
wallets, multisig and watch-only wallets.

## Library (drongo)

* 0001: `Network.BTCXTEST`, `P2MRAddress` / `ScriptType.P2MR`, the leaf version
  sighash, single-key ML-DSA outputs and signing.
* 0002: SLH-DSA-SHA2-128s keys (BouncyCastle, byte-identical to the node),
  the hybrid leaf, `P2MRScheme` (sizes for fee estimation), `P2MRPSBT` (the
  `btcx` PSBT records), `P2MRWallet` and small `Wallet` hooks (addresses,
  signing, finalizing, validation, address pool), P2MR witness UTXOs in PSBTs
  (still refused with silent payment outputs, per BIP 375), `SIGHASH_DEFAULT`
  for P2MR inputs, `Script.getToAddresses()` for P2MR outputs, BTCX records
  kept in PSBT exports without xpubs, and the `com.sparrowwallet.drongo.p2mr`
  module export.

## Build and test

Needs JDK 25 (Temurin 25 works) and, for the GUI test, a display (Xvfb is fine).

    integrations/tools/apply.sh integrations/sparrow/drongo /tmp/work
    integrations/tools/apply.sh integrations/sparrow /tmp/work

    cd /tmp/work/drongo && ./gradlew test               # 665 tests

    cd /tmp/work/sparrow
    git submodule update --init lark
    rm -rf drongo && cp -r /tmp/work/drongo drongo       # the patched library replaces the submodule
    ./gradlew :test                                      # 508 tests; the GUI smoke test skips without a display
    xvfb-run -a ./gradlew :test --tests '*P2MR*'         # P2MR tests including the headless GUI smoke test

New tests:

* drongo `P2MRWalletTest` (8): SLH-DSA against the node's pinned vector,
  scheme sizes against the shared vectors, wallet addresses for every scheme
  against the reference implementation, the address pool with an encrypted
  seed, PSBT v2/v0 create, sign, finalize and extract, signing an encrypted
  wallet's PSBT from a decrypted copy, leaf key parsing.
* Sparrow `P2MRPersistenceTest` (2): scheme and per-address keys survive the
  database, pool top-up from a decrypted copy, the transaction view text.
* Sparrow `P2MRGuiTest` (4, headless JavaFX): loads the real settings and
  receive views with their controllers; checks the P2MR script type is offered
  on regtest and not on mainnet, the scheme choice and warnings, and the
  receive view's address and post-quantum details, and the send view's tab order. It saves snapshots to
  `build/p2mr-screenshots/`.
* End to end (`integrations/tools/e2e/run_e2e.py --drongo-classpath …`, check
  `drongo-wallet`): for each of the six schemes, Sparrow's wallet layer gives
  the reference address; the node funds it; the wallet's PSBT v2 is signed and
  finalized by the node's `p2mrsignpsbt` / `p2mrfinalizepsbt`; the wallet signs
  a PSBT v2 made by the node's `createpsbt`; and the wallet's own spend is
  mined with a fee that matches its vsize.

## Run the patched GUI against a local BTCX regtest node (Linux desktop)

1. Build the BTCX node from this repository (the wallet is used to fund test
   coins; on Ubuntu 24.04: `sudo apt install build-essential cmake pkgconf
   libevent-dev libboost-dev libsqlite3-dev`):

       cd core
       cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_GUI=OFF -DWITH_ZMQ=OFF -DENABLE_IPC=OFF \
         -DBUILD_TESTS=OFF -DBUILD_BENCH=OFF -DBUILD_FUZZ_BINARY=OFF
       cmake --build build -j"$(nproc)" --target bitcoind bitcoin-cli

   (If `c++` is a clang without libstdc++, prefix the first command with `CC=gcc CXX=g++`.)

2. Start it on regtest and make some coins:

       mkdir -p ~/btcx-regtest
       printf 'regtest=1\nserver=1\ntxindex=1\nfallbackfee=0.0002\n[regtest]\nrpcuser=btcx\nrpcpassword=btcx\nrpcport=18443\n' > ~/btcx-regtest/bitcoin.conf
       core/build/bin/bitcoind -datadir=$HOME/btcx-regtest -daemon
       alias bcli="core/build/bin/bitcoin-cli -datadir=$HOME/btcx-regtest"
       bcli createwallet w
       bcli generatetoaddress 101 $(bcli -rpcwallet=w getnewaddress)
       bcli getdeploymentinfo | grep -A3 '"p2mr"'     # "active": true

3. Build and start the patched Sparrow on regtest, connected to the node
   (Sparrow keeps regtest settings in `~/.sparrow/regtest/`; this writes the
   server settings so the first-run dialog is skipped):

       mkdir -p ~/.sparrow/regtest
       echo '{"mode":"ONLINE","serverType":"BITCOIN_CORE","coreServer":"http://127.0.0.1:18443","coreAuthType":"USERPASS","coreAuth":"btcx:btcx","checkNewVersions":false}' > ~/.sparrow/regtest/config
       cd /tmp/work/sparrow && ./gradlew run --args="--network regtest"

   (Or set the server in *File → Settings → Server → Bitcoin Core*. Add
   `--dir /tmp/sparrow-test` to keep everything in a throwaway folder.)

4. Create the wallet: *File → New Wallet*, a name, then in Settings choose
   Script Type *Pay-to-Merkle-Root (P2MR, BIP 360)* and a *PQ Scheme*. Click
   *New or Imported Software Wallet*, create or enter a BIP39 seed (derivation
   `m/360'/1'/0'` is filled in), *Import Keystore*, *Apply*, and set a
   password.

5. Receive: open the Receive tab, copy the `bcrt1z…` address, and fund it:

       bcli -rpcwallet=w sendtoaddress <bcrt1z… address> 1.5
       bcli generatetoaddress 1 $(bcli -rpcwallet=w getnewaddress)

   The Transactions tab shows the deposit a few seconds later.

6. Send: on the Send tab pay to `$(bcli -rpcwallet=w getnewaddress)`, check the
   fee (about 1–2 kvB per post-quantum input), *Create Transaction*,
   *Finalize Transaction for Signing*, *Sign* (password), *Broadcast
   Transaction*, then mine a block. `bcli getrawtransaction <txid> true` shows
   the post-quantum witness.

7. PSBTs with the node, both ways:

       # node → Sparrow: a PSBT v2 spending one of the wallet's P2MR outputs
       bcli utxoupdatepsbt $(bcli createpsbt '[{"txid":"<txid>","vout":<n>}]' '[{"<address>":<amount>}]')
       # paste it in File → Open Transaction → From Text…, then sign and broadcast in Sparrow

       # Sparrow → node: Save Transaction (before signing) writes a PSBT whose P2MR inputs carry the btcx leaf record
       bcli decodepsbt "$(base64 -w0 <file>.psbt)"          # inputs[0].proprietary: identifier 62746378, subtype 0
       # a node holding the key can sign and finalize it (the e2e test does this with the address's PQ seed):
       bcli p2mrsignpsbt "$(base64 -w0 <file>.psbt)" '[{"algorithm":"mldsa87","seed":"<pq seed>"}]'
       bcli p2mrfinalizepsbt <signed psbt>

For `btcxtest` instead of regtest, run the node with `-btcxtest` (see
[docs/btcx-node.md](../../docs/btcx-node.md)), start Sparrow with
`--network btcxtest`, and use port 19776.

## Known gaps

* No output descriptor, so no wallet export or import, and a P2MR wallet must
  be restored from its seed by choosing the same scheme again.
* Single key only; no multisig or miniscript P2MR wallets, no hardware wallets.
* The address pool can only grow when the seed is decrypted. If every derived
  address is used and the wallet stays unlocked for a long time, *Get Next
  Address* keeps showing the last derived address (the Receive tab warns), until
  the wallet is reopened, signs, or *Derive More Addresses…* is used.
* SLH-DSA-SHA2-128s inputs are about 2 kvB and slow to sign.
* The Electrum server path (instead of Cormorant) works for any server that
  indexes witness v2 outputs by script hash; it was not tested against a
  P2MR-aware ElectrumX here.
