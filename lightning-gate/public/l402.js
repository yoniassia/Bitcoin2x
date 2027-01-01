// The client side of the gate, shared by the page, the bot swarm and the tests.

/** Reads `L402 macaroon="...", invoice="..."`. Returns undefined when the header isn't an L402 challenge. */
export function parseChallenge(header) {
  const [, macaroon, invoice] = /^L402 macaroon="([^"]+)", invoice="([^"]+)"$/.exec(header ?? '') ?? [];
  return macaroon && { macaroon, invoice };
}

/**
 * Sends a request and, when the gate asks for money, pays and sends it again.
 * @param {(headers: object) => Promise<{status: number, headers: object, body: any}>} send
 * @param {(invoice: string) => Promise<{preimage: string}>} pay
 * @param {(sats: number) => boolean} accept whether this price is worth paying
 */
export async function requestWithPayment({ send, pay, accept }) {
  const first = await send({});
  const challenge = first.status === 402 && parseChallenge(first.headers['www-authenticate']);
  if (!challenge) return { response: first, paidSats: 0 };
  const sats = first.body.price_sats;
  if (!accept(sats)) return { response: first, paidSats: 0, declinedSats: sats };
  const { preimage } = await pay(challenge.invoice);
  const authorization = `L402 ${challenge.macaroon}:${preimage}`;
  return { response: await send({ authorization }), paidSats: sats, challenge: first, authorization };
}
