// Start the repo's explorer (../explorer) against its mock BTCX node, for testing /explorer/ locally.
// Prints the explorer URL. Usage: node test/dev-explorer.mjs [port]
import { startMockRpc } from "../../explorer/test/helpers/mock-rpc.js";
import { startExplorer } from "../../explorer/test/helpers/explorer.js";
const mock = await startMockRpc();
const ex = await startExplorer(mock, { PORT: process.argv[2] || "0" });
console.log(ex.url);
