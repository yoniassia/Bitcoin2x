#!/usr/bin/env node
// BTCX block explorer + testnet faucet. Configuration comes from environment variables
// (see README.md). Run next to a BTCX node (bitcoind -btcxtest) started with -server -txindex.

import { startServer } from './src/app.js';
import { loadConfig } from './src/config.js';

let config;
try {
  config = loadConfig(process.env);
} catch (err) {
  console.error(`[btcx-explorer] configuration error: ${err.message}`);
  process.exit(1);
}

const app = await startServer(config);
const auth = config.rpc.user ? 'user/password' : config.rpc.cookieFile ? 'cookie file' : 'no credentials';
console.log(`[btcx-explorer] ${config.networkName} explorer on ${app.url}`);
console.log(`[btcx-explorer] RPC ${config.rpc.url} (${auth}); faucet ${config.faucet.wallet ? `on wallet "${config.faucet.wallet}"` : 'disabled'}`);

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    console.log(`[btcx-explorer] ${signal}, shutting down`);
    await app.close();
    process.exit(0);
  });
}
