# bitcoinjs-lib: networks.btcxtest

**Status: working patch, unit-tested** (`test/btcxtest.spec.ts`, plus the
existing address tests). See [../README.md](../README.md).

    integrations/tools/apply.sh integrations/bluewallet/bitcoinjs-lib /tmp/work
    cd /tmp/work/bitcoinjs-lib && npm ci && npm run build && npm run mocha:ts -- test/btcxtest.spec.ts
