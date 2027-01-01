// Brings up the private Lightning network: mines coins, funds two wallets, and opens a channel
// from each to the gate's node. Safe to run again after a restart.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Lnd } from '../gate/lnd.js';

const CHANNEL_SATS = 5_000_000;

export function bitcoindClient(url) {
  const { origin, username, password } = new URL(url);
  const authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
  return async (method, ...params) => {
    const res = await fetch(`${origin}/`, { method: 'POST', headers: { authorization }, body: JSON.stringify({ method, params }) });
    const { result, error } = await res.json();
    if (error) throw new Error(`bitcoind ${method}: ${error.message}`);
    return result;
  };
}

async function until(what, check, seconds = 120) {
  const deadline = Date.now() + seconds * 1000;
  for (let lastError; ; await sleep(500)) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}${lastError ? `: ${lastError.message}` : ''}`);
  }
}

async function connect(dir, host, macaroonFile) {
  const base = join(dir, host);
  const lnd = await until(`${host} to create its keys`, async () => new Lnd({
    host,
    cert: await readFile(join(base, 'tls.cert')),
    macaroon: await readFile(join(base, 'data/chain/bitcoin/regtest', macaroonFile)),
  }));
  return lnd;
}

/** Returns { gate, user, swarm, bitcoin }. `gate` holds lnd's invoice-only credentials: it can't spend. */
export async function bootstrap({ bitcoindUrl, lndDir, onStep = () => {} }) {
  const bitcoin = bitcoindClient(bitcoindUrl);
  onStep('Starting a private Bitcoin network');
  await until('bitcoind', () => bitcoin('getblockchaininfo'));
  if (!(await bitcoin('listwallets')).includes('miner')) {
    await bitcoin('loadwallet', 'miner').catch(() => bitcoin('createwallet', 'miner'));
  }
  const minerAddress = await bitcoin('getnewaddress');
  const mine = (blocks) => bitcoin('generatetoaddress', blocks, minerAddress);
  if ((await bitcoin('getbalance')) < 1) await mine(101);
  await mine(1); // lnd only counts itself as synced when the newest block is recent

  onStep('Starting three Lightning nodes');
  const [gateAdmin, user, swarm] = await Promise.all(
    ['lnd-gate', 'lnd-user', 'lnd-swarm'].map((host) => connect(lndDir, host, 'admin.macaroon')),
  );
  const synced = (lnd) => until('a Lightning node to sync', async () => {
    const info = await lnd.call('GET', '/v1/getinfo');
    return info.synced_to_chain && info;
  });
  const [{ identity_pubkey: gateKey }] = await Promise.all([gateAdmin, user, swarm].map(synced));

  const channelTo = async (lnd) => ((await lnd.call('GET', '/v1/channels')).channels ?? []).find((c) => c.remote_pubkey === gateKey);
  const pendingTo = async (lnd) => (await lnd.call('GET', '/v1/channels/pending')).pending_open_channels?.length > 0;
  const connectToGate = (lnd) =>
    lnd.call('POST', '/v1/peers', { addr: { pubkey: gateKey, host: 'lnd-gate:9735' }, timeout: '10' }).catch((error) => {
      if (!/already connected/.test(error.message)) throw error;
    });
  for (const [name, lnd] of [['user', user], ['swarm', swarm]]) {
    if (!(await channelTo(lnd)) && !(await pendingTo(lnd))) {
      onStep(`Opening a payment channel for the ${name}'s wallet`);
      const { address } = await lnd.call('GET', '/v1/newaddress');
      await bitcoin('sendtoaddress', address, 0.1);
      await mine(6);
      await until('the wallet to see its coins', async () => Number((await lnd.call('GET', '/v1/balance/blockchain')).confirmed_balance) > CHANNEL_SATS);
      await synced(lnd);
      await synced(gateAdmin);
      await connectToGate(lnd);
      await lnd.call('POST', '/v1/channels', {
        node_pubkey: Buffer.from(gateKey, 'hex').toString('base64'), local_funding_amount: String(CHANNEL_SATS), sat_per_vbyte: '2',
      });
    }
    await mine(6);
    await until(`the ${name}'s channel to open`, async () => {
      if ((await channelTo(lnd))?.active) return true;
      // After a restart the gate's container can have a new address, which lnd won't look up by itself.
      await connectToGate(lnd);
      return false;
    });
  }

  // Keep blocks coming so the nodes stay synced while the demo is left running.
  setInterval(() => mine(1).catch(() => {}), 600_000).unref();
  return { gate: await connect(lndDir, 'lnd-gate', 'invoice.macaroon'), user, swarm, bitcoin };
}
