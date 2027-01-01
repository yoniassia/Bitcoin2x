// What an attacker's money leaves behind, read from the demo's own nodes: the public on-chain
// transactions that funded the swarm's wallet, next to all the platform holds about one payment.

const SATS = 100_000_000;

/** Follows the swarm's channel back to where its coins came from, using only public chain data. */
export async function onChainTrail({ bitcoin, swarm }) {
  const [channel] = (await swarm.call('GET', '/v1/channels')).channels;
  const transaction = async (txid) => {
    const tx = await bitcoin('getrawtransaction', txid, 2); // 2 includes the outputs being spent
    return { ...tx, height: (await bitcoin('getblockheader', tx.blockhash)).height };
  };
  const [channelTxid, output] = channel.channel_point.split(':');
  const opening = await transaction(channelTxid);
  const spent = opening.vin[0];
  const funding = await transaction(spent.txid);
  return [
    {
      step: 'Coins reach the wallet', sats: Math.round(spent.prevout.value * SATS),
      address: spent.prevout.scriptPubKey.address, txid: funding.txid, block: funding.height,
    },
    {
      step: 'The same address opens a Lightning channel', sats: Math.round(opening.vout[output].value * SATS),
      address: spent.prevout.scriptPubKey.address, txid: opening.txid, block: opening.height,
    },
  ];
}

/**
 * The platform's own record of one paid invoice. It names no payer, only the channel the payment
 * came in on. Here that is the swarm's own channel; on the real network it is usually a routing node's.
 */
export async function platformRecord(gate, paymentHash) {
  const invoice = await gate.call('GET', `/v1/invoice/${paymentHash}`);
  return { sats: Number(invoice.amt_paid_sat), memo: invoice.memo, paidAt: Number(invoice.settle_date) * 1000, channel: invoice.htlcs[0].chan_id, paymentHash };
}
