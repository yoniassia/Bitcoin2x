# Electrum + ElectrumX: BTCX testnet and BIP 360 P2MR

**Status: working, test networks only.** Electrum can create a post-quantum
BIP 360 (P2MR) wallet in its Qt desktop GUI, receive to it, and spend from it,
on `--btcxtest` and on `--regtest` against a BTCX node. Tested end to end against
a real BTCX node (library level, in CI: all six wallet schemes, PSBTs both ways,
PSBT version 2), and by hand through ElectrumX in the real Qt GUI on regtest (below).
The Qt GUI also has a headless smoke test. Not tested: the public btcxtest
network (no servers yet), the QML (Android) GUI, hardware wallets (not supported).

| | |
|---|---|
| Upstream | [spesmilo/electrum](https://github.com/spesmilo/electrum) (MIT), [spesmilo/electrumx](https://github.com/spesmilo/electrumx) (MIT) |
| Base commit | electrum `32fef249`, electrumx `b267f3c5` (both 3 Dec 2026) |
| Patches | [`patches/`](patches/) (five commits), [`electrumx/patches/`](electrumx/patches/) |
| Draft upstream PRs | [PR.md](PR.md), [electrumx/PR.md](electrumx/PR.md) |
| Screenshots | [`screenshots/`](screenshots/) |

## What the patches add

**0001, library** (unchanged): the `--btcxtest` network (HRP `tbtcx`, the
btcxtest signet genesis), `bitcoin.is_p2mr_address()`, `OnchainOutputType.WITVER2_P2MR`,
`electrum/p2mr.py` (the single-key template, ML-DSA keys from the wallet seed, the
BIP 341/342 script-path signature message) and the commands `p2mr_listaddresses`,
`p2mr_getaddress`, `p2mr_getbalance`, `p2mr_sweep`.

**0002, wallet type**: a real Electrum wallet type `p2mr`, so the coins show up in the
normal balance, history, addresses and coins tabs.

* Six schemes, one per wallet ([SPEC.md](../SPEC.md) section 5): `mldsa87` (default,
  CNSA 2.0), `mldsa44`, `slhdsa128s`, and `hybrid-mldsa87`, `hybrid-mldsa44`,
  `hybrid-slhdsa128s` (a BIP 340 Schnorr signature *and* the post-quantum one).
  SLH-DSA-SHA2-128s is vendored as `electrum/slhdsa.py` (pure Python, MIT).
* `keystore.P2MR_KeyStore`: the seed (Electrum or BIP 39) and passphrase, encrypted like
  any software keystore, plus the scheme. `wallet.P2MR_Wallet` (wallet type `p2mr`).
* **Address pool** ([SPEC.md](../SPEC.md) 3.1). PQ keys have no xpub, so addresses can only
  be derived while the seed is decrypted. The wallet derives `2 x gap limit` addresses past
  the last used one (40 receiving, 20 change at the defaults) at creation and whenever the
  password is available (signing, unlocking, the *Extend address pool* action), stores the
  addresses and their public keys (never a secret), and when it runs out it stops: it
  never hands out an address it did not derive. Wallets without a password derive on demand.
* PSBT: for each own P2MR input the wallet writes `witness_utxo` and the BTCX leaf record
  (proprietary `0xFC` / `btcx` / subtype `0x00`: control block -> leaf script || leaf
  version); signing adds subtype `0x01` signature records and finalizes to
  `final_script_witness`, dropping the `btcx` records. It imports PSBT **version 0 and 2**
  (BIP 370, converted to version 0 on import, unknown, proprietary and `btcx` records kept),
  and finalizes PSBTs signed by the node's `p2mrsignpsbt`. It exports version 0 (the node
  reads both). A leaf record that does not commit to the input's output is rejected.
* Fees use the real witness size per scheme (1,858 vB per ML-DSA-87 input, 986 for
  ML-DSA-44, 2,024 for SLH-DSA, plus 24 to 25 for hybrid), checked against mined transactions.
* CLI: `create --p2mr_scheme <scheme>` and `restore <seed> --p2mr_scheme <scheme>`.

**0003, Qt GUI**:

* New-wallet wizard: *Post-quantum P2MR wallet (BIP 360, test networks only)* (shown only on
  btcxtest and regtest), create or restore (Electrum seed or BIP 39, with seed extension), a
  scheme page with sizes and warnings, then the password. No master key or hardware choices.
* Addresses and Receive tabs list `bcrt1z...` / `tbtcx1z...` addresses. The address dialog shows
  the scheme, algorithm ID, PQ public key (and x-only key), derivation, leaf script, padding
  leaf, Merkle root, control block and expected witness size / input vsize.
* Send: any destination; the confirmation dialog shows a size of about 1 to 2 kvB per input and a
  note with the scheme and witness size; the transaction dialog shows the PQ witness size per
  input, weight, the scheme, and works on unsigned PSBTs (estimated sizes) and signed ones.
* Menus and warnings: *Sign/verify message*, *Encrypt/decrypt message*, *Private keys / Export*
  are disabled with a tooltip, Lightning is off with a note in the Receive tab, a start-up warning
  lists what is unsupported, says that only a BTCX node enforces BIP 360 on regtest (on a plain
  Bitcoin Core regtest node the outputs are anyone-can-spend) and that SLH-DSA signs slowly.
* *Wallet > Extend address pool*, a notice in the Receive and Addresses tabs when the pool
  runs low while the wallet is locked, and a *Wallet information* page for the scheme and the pool.

**0004 and 0005, fixes from the regtest click-through** (general Electrum fixes, separate so they
can be taken on their own):

* 0004: without fee estimates from the server, regtest and btcxtest fall back to 2 sat/vB instead
  of 150 sat/vB (an estimate from the server still wins). `tests/test_fee_policy.py`.
* 0005: the Send tab's *Pay to* field no longer shrinks on first use, which moved the whole form
  up a few pixels so clicks could land in the wrong field. `test_send_tab_layout_is_stable` in
  `tests/qt/test_p2mr_gui.py`.

## Install, apply and test

    integrations/tools/apply.sh integrations/electrum /tmp/work    # clones upstream, applies the five patches
    cd /tmp/work/electrum
    python3 -m venv ~/venv && . ~/venv/bin/activate
    sudo apt-get install -y libsecp256k1-dev                        # Debian/Ubuntu; electrum_ecc also ships wheels
    pip install -r contrib/requirements/requirements.txt -r contrib/requirements/requirements-binaries.txt \
        "cryptography>=46" pytest pytest-qt

`cryptography` 46 or newer (OpenSSL 3.5+) provides ML-DSA; Electrum already depends on
`cryptography`, so there is no new runtime dependency. SLH-DSA is in the patch, Schnorr signing
uses `electrum_ecc` (libsecp256k1 with the schnorrsig module, which its wheels have). If you reinstall
`electrum_ecc` from source against the system library, set `ELECTRUM_ECC_DONT_COMPILE=1`.
PyQt6 is only needed for the GUI and its test.

Tests (all from the repository root):

    # library and wallet: vectors, six schemes, pool, signing with independent verification, PSBT v0/v2, wizard logic
    python -m pytest -q tests/test_p2mr.py tests/test_p2mr_wallet.py tests/test_commands.py tests/test_bitcoin.py \
        tests/test_transaction.py tests/test_psbt.py tests/test_wallet_vertical.py tests/test_wizard.py \
        -k "not pyaes and not pycryptodomex"

    # Qt GUI smoke test: wizard, main window, dialogs, screenshots (headless; xvfb-run works as well)
    QT_QPA_PLATFORM=offscreen python -m pytest -q tests/qt/test_p2mr_gui.py
    #   P2MR_SCREENSHOT_DIR=... changes where electrum-p2mr-<name>.png go (default /opt/cursor/artifacts)

    # end to end against a BTCX regtest node it starts itself (skipped when BITCOIND is not set)
    BITCOIND=/path/to/core/build/bin/bitcoind python -m pytest -q tests/test_p2mr_regtest.py

The regtest test funds wallets of all six schemes from the node, spends them (the node's
`testmempoolaccept` and a mined block must accept the witnesses), checks addresses against
`createp2mraddress`, and round-trips PSBTs: wallet exports, node signs (`p2mrsignpsbt`), wallet
finalizes; wallet signs, node finalizes (`p2mrfinalizepsbt`); node creates PSBT v2 and v0
(`createpsbt`, `p2mrupdatepsbt`), wallet imports, signs and broadcasts; a P2MR input next to a
node-wallet input in one transaction.

## Run the patched GUI against a local BTCX regtest node

Everything below was run for real (Linux, headless X server driven with xdotool); the
screenshots in [`screenshots/`](screenshots/) named `electrum-real-*` are from that run.

1. **Build the BTCX node** (from the repository root; needs the usual Bitcoin Core build tools, see
   [docs/btcx-node.md](../../docs/btcx-node.md)):

       cmake -B core/build -S core -DBUILD_GUI=OFF -DENABLE_IPC=OFF -DWITH_ZMQ=OFF -DBUILD_TESTS=OFF
       cmake --build core/build -j"$(nproc)" --target bitcoind bitcoin-cli

2. **Configure and start it.** ElectrumX needs `txindex` and `txospenderindex`:

       mkdir -p ~/btcx-regtest && cat > ~/btcx-regtest/bitcoin.conf <<'EOF'
       regtest=1
       server=1
       txindex=1
       txospenderindex=1
       fallbackfee=0.0001
       rpcuser=btcx
       rpcpassword=btcx
       [regtest]
       rpcport=18443
       port=18444
       EOF
       core/build/bin/bitcoind -datadir=$HOME/btcx-regtest -daemon
       alias cli='core/build/bin/bitcoin-cli -datadir=$HOME/btcx-regtest'
       cli createwallet w
       MINER=$(cli -rpcwallet=w getnewaddress)
       cli generatetoaddress 101 "$MINER"      # P2MR is enforced from block 0 on a BTCX regtest node

3. **Run ElectrumX** (the patch only adds the btcxtest coin class; regtest is built in, but this was run with
   the patch applied):

       sudo apt-get install -y libleveldb-dev
       integrations/tools/apply.sh integrations/electrum/electrumx /tmp/work
       python3 -m venv ~/exenv && ~/exenv/bin/pip install /tmp/work/electrumx plyvel
       mkdir -p $HOME/electrumx-regtest
       COIN=Bitcoin NET=regtest DB_ENGINE=leveldb DAEMON_URL=http://btcx:btcx@127.0.0.1:18443/ \
         DB_DIRECTORY=$HOME/electrumx-regtest SERVICES=tcp://127.0.0.1:51001 \
         ~/exenv/bin/electrumx_server

   (it prints `TCP server listening on 127.0.0.1:51001`; without `txospenderindex=1` it stops
   with *bitcoind missing required index*.) For the BTCX testnet use `NET=btcxtest`, the node
   started with `-btcxtest -txindex -txospenderindex`, and `DAEMON_URL` on port 19776.

4. **Start the patched Qt GUI** from `/tmp/work/electrum` (the venv above active):

       ./run_electrum --regtest --oneserver --server 127.0.0.1:51001:t -D ~/electrum-regtest

   Use `--btcxtest` instead of `--regtest` on the BTCX testnet. `-D` keeps this off your normal
   Electrum data directory.

5. **Create the wallet.** In the wizard choose *Post-quantum P2MR wallet (BIP 360, test networks
   only)*, then *Create a new seed* (write the 12 words down; the scheme is **not** in the seed, note it
   too) or *I already have a seed*. Pick a scheme (ML-DSA-87 is the default; ML-DSA-44 is half the
   fee; SLH-DSA takes about 15 s to set up and 2 s per signature) and set a password. A window
   explains what the wallet cannot do and, on regtest, that only a BTCX node enforces BIP 360.

6. **Fund it.** *Receive* tab, *Request*: the address starts `bcrt1z`. From the node:

       cli -rpcwallet=w sendtoaddress bcrt1z... 1.0
       cli -rpcwallet=w generatetoaddress 1 "$MINER"

   The balance appears after the block (ElectrumX notifies the wallet, which verifies the
   transaction's merkle proof). *Addresses* tab (View menu), right-click, *Details*, shows the
   leaf, tree and sizes.

7. **Send back.** *Send* tab: pay to `$(cli -rpcwallet=w getnewaddress)`, amount, *Pay...*. The
   dialog shows the real size (about 1,070 vB for a 1-input ML-DSA-44 spend, 1,899 for ML-DSA-87).
   Regtest nodes give no fee estimates through ElectrumX; pick a fee policy there if the suggested
   one is not what you want. *OK*, enter the password: Electrum signs and broadcasts.

       cli -rpcwallet=w generatetoaddress 1 "$MINER"
       cli getrawtransaction <txid> 1       # witness: [pq signature, leaf script, control block]

   With the GUI closed or on the command line the same wallet works as a daemon:

       ./run_electrum --regtest -D ~/electrum-regtest --offline create --p2mr_scheme hybrid-mldsa44 --password pw
       ./run_electrum --regtest -D ~/electrum-regtest daemon -d -1 -s 127.0.0.1:51001:t
       ./run_electrum --regtest -D ~/electrum-regtest load_wallet --password pw
       ./run_electrum --regtest -D ~/electrum-regtest getbalance
       ./run_electrum --regtest -D ~/electrum-regtest payto <address> 0.3 --feerate 5 --password pw   # prints the signed tx
       ./run_electrum --regtest -D ~/electrum-regtest broadcast <hex>

### Restoring, and the address pool

The seed does not say which scheme the wallet used: restore with the same scheme, otherwise you find
other (empty) addresses. A restored wallet starts with the first 40 receiving and 20 change addresses.
If you had used more than that, use *Wallet > Unlock* once (or *Extend address pool*): while unlocked the
wallet keeps rolling the pool forward on its own as the history of the new addresses arrives.

## Known gaps

* QML (Android) GUI: P2MR wallets are not wired up there. Text GUI and CLI work.
* Hardware wallets, multisig, watch-only P2MR wallets and xpub or master-key export do not exist
  (PQ keys have no xpubs; a watch-only wallet needs a list of addresses and keys, [SPEC.md](../SPEC.md) 7).
  Lightning is off. Private key export and message signing/encryption are refused.
* One account (0); the hybrid Schnorr key uses coin type 1 on every test network. No descriptors.
* PSBT export is version 0. A PSBT with an ML-DSA-87 leaf is too large for a QR code (about 4 kB; the QR dialog
  reports an error, use *Share* as text or file instead); ML-DSA-44 and SLH-DSA PSBTs fit.
  Signature verification of imported `btcx` signature records is left to the node when broadcasting.
* SLH-DSA is pure Python: about 0.25 s per address (15 s to create a wallet with the default pool)
  and 2 s per signature.
* btcxtest itself is untested (no public servers; Electrum's header checks for a signet-based chain with
  its own genesis were not exercised). Regtest against a BTCX node is the tested setup.
* A hardened Schnorr key for the hybrid scheme needs the root seed, so signing hybrid inputs needs the
  password like every other signature.
