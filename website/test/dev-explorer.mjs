// Start the repo's explorer (../explorer) against its mock BTCX node, with the faucet on,
// for testing /explorer/ and the /testnet/ faucet locally.
// Prints the explorer URL. Usage: node test/dev-explorer.mjs [port]
import { startMockRpc } from "../../explorer/test/helpers/mock-rpc.js";
import { startExplorer } from "../../explorer/test/helpers/explorer.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const mock = await startMockRpc();
const ex = await startExplorer(mock, {
  PORT: process.argv[2] || "0",
  BTCX_FAUCET_WALLET: "faucet",
  BTCX_FAUCET_LOG: join(mkdtempSync(join(tmpdir(), "btcx-faucet-")), "claims.jsonl"),
});
console.log(ex.url);
