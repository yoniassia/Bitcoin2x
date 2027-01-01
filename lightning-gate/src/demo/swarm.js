// A bot swarm. The bots are simulated, but their requests are ordinary HTTP requests and their
// payments are ordinary Lightning payments. Each bot connects from its own loopback address
// (127.x.y.1), so the gate sees separate clients on separate networks, with no special treatment.
import { Agent, request } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { requestWithPayment } from '../../public/l402.js';

/** What each attack sends. `n` is different for every request. */
export const ATTACKS = {
  signup: (n) => ({ username: `bot-${n}-${Date.now().toString(36)}`, password: 'bot-password' }),
  login: (n) => ({ username: 'alice', password: `guess-${n}` }),
  post: () => ({ text: 'Free coins!!! Visit totally-legit.example right now' }),
};

const botAddress = (i) => `127.${1 + Math.floor(i / 250)}.${1 + (i % 250)}.1`;

function post(port, agent, path, body, headers) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path, method: 'POST', agent, timeout: 30_000, headers: { 'content-type': 'application/json', ...headers } },
      (res) => {
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('error', reject);
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(text) });
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

/**
 * Runs an attack and returns its tally, which is also updated live through `tally`.
 * @param {object} o
 * @param {number} o.maxSats most a bot will pay for one action: what that action is worth to the attacker
 * @param {number} o.budgetSats most the whole swarm will spend
 * @param {boolean} o.gated false sends the same requests to a copy of the endpoint with no gate
 */
export async function runSwarm({ port, wallet, action, bots, requestsPerBot, maxSats, budgetSats, gated, signal, tally = {} }) {
  Object.assign(tally, {
    action, gated, bots, attempts: 0, acceptedFree: 0, acceptedPaid: 0, tooExpensive: 0, outOfBudget: 0, refused: 0, errors: 0,
    spentSats: 0, lowestPaid: null, highestPaid: null, highestAsked: 0, lastPaymentHash: null, running: true, startedAt: Date.now(), seconds: 0,
  });
  let reserved = 0;
  const bot = async (i) => {
    const agent = new Agent({ localAddress: botAddress(i), keepAlive: true });
    await sleep(Math.random() * 3000);
    for (let r = 0; r < requestsPerBot && !signal?.aborted; r++) {
      tally.attempts++;
      const body = ATTACKS[action](i * requestsPerBot + r);
      let broke = false;
      try {
        const result = await requestWithPayment({
          send: (headers) => post(port, agent, `${gated ? '/api' : '/ungated'}/${action}`, body, headers),
          accept: (sats) => {
            tally.highestAsked = Math.max(tally.highestAsked, sats);
            if (sats > maxSats) return false;
            broke = reserved + sats > budgetSats;
            if (!broke) reserved += sats;
            return !broke;
          },
          pay: async (invoice) => {
            const paid = await wallet.pay(invoice);
            tally.spentSats += paid.sats + paid.feeSats;
            tally.lowestPaid = Math.min(tally.lowestPaid ?? Infinity, paid.sats);
            tally.highestPaid = Math.max(tally.highestPaid ?? 0, paid.sats);
            tally.lastPaymentHash = paid.paymentHash;
            return paid;
          },
        });
        // A wrong password still got its guess through, so 401 from the login page counts as accepted.
        const accepted = gated ? 'gate-admission' in result.response.headers : result.response.status !== 402;
        if (accepted) tally[result.paidSats ? 'acceptedPaid' : 'acceptedFree']++;
        else if (broke) tally.outOfBudget++;
        else if (result.declinedSats) tally.tooExpensive++;
        else if (result.response.status === 429) tally.refused++; // holds too many unpaid invoices from recent runs
        else tally.errors++;
      } catch {
        tally.errors++;
      }
      tally.seconds = (Date.now() - tally.startedAt) / 1000;
      await sleep(200 + Math.random() * 1500);
    }
    agent.destroy();
  };
  await Promise.all(Array.from({ length: bots }, (_, i) => bot(i)));
  tally.running = false;
  return tally;
}
