# ElectrumX: btcxtest network

**Status: working patch** (one coin class). Lets Electrum, Sparrow and other
Electrum-protocol wallets use the BTCX testnet. ElectrumX indexes by script
hash, so P2MR (witness v2) outputs are indexed with no other change.

    integrations/tools/apply.sh integrations/electrum/electrumx /tmp/work
    COIN=Bitcoin NET=btcxtest DAEMON_URL=http://user:pass@127.0.0.1:19776/ ...

Draft PR text: [PR.md](PR.md).
