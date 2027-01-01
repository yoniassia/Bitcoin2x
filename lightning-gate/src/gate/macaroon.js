// Minimal macaroon (v2 binary format) with first-party caveats only: what L402 needs.
// A macaroon is an identifier plus caveats, chained with HMAC-SHA256. Anyone can add a
// caveat (which only narrows it); nobody without the root key can remove or change one.
import { createHmac, timingSafeEqual } from 'node:crypto';

const FIELD = { EOS: 0, LOCATION: 1, IDENTIFIER: 2, VID: 4, SIGNATURE: 6 };

const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const deriveKey = (rootKey) => hmac('macaroons-key-generator', rootKey);

const sign = (rootKey, identifier, caveats) =>
  caveats.reduce((sig, caveat) => hmac(sig, caveat), hmac(deriveKey(rootKey), identifier));

function uvarint(n) {
  const out = [];
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return Buffer.from(out);
}

const field = (type, data) => Buffer.concat([uvarint(type), uvarint(data.length), data]);
const EOS = Buffer.from([FIELD.EOS]);

/** Creates a macaroon. `identifier` is a Buffer, `caveats` an array of strings. Returns base64. */
export function mint({ rootKey, identifier, caveats = [], location = '' }) {
  const raw = caveats.map((c) => Buffer.from(c, 'utf8'));
  const parts = [Buffer.from([2])];
  if (location) parts.push(field(FIELD.LOCATION, Buffer.from(location, 'utf8')));
  parts.push(field(FIELD.IDENTIFIER, identifier), EOS);
  for (const c of raw) parts.push(field(FIELD.IDENTIFIER, c), EOS);
  parts.push(EOS, field(FIELD.SIGNATURE, sign(rootKey, identifier, raw)));
  return Buffer.concat(parts).toString('base64');
}

/** Parses base64 (standard or URL-safe). Throws on anything malformed. Does not check the signature. */
export function parse(base64) {
  const buf = Buffer.from(base64, 'base64');
  let pos = 0;
  const varint = () => {
    let value = 0;
    for (let shift = 0; shift < 28; shift += 7) {
      if (pos >= buf.length) throw new Error('macaroon is truncated');
      const byte = buf[pos++];
      value |= (byte & 0x7f) << shift;
      if (!(byte & 0x80)) return value;
    }
    throw new Error('macaroon has an oversized number');
  };
  const next = () => {
    const type = varint();
    if (type === FIELD.EOS) return { type };
    const length = varint();
    if (pos + length > buf.length) throw new Error('macaroon is truncated');
    const data = buf.subarray(pos, pos + length);
    pos += length;
    return { type, data };
  };
  const section = () => {
    const fields = [];
    for (let f = next(); f.type !== FIELD.EOS; f = next()) fields.push(f);
    return fields;
  };

  if (buf[pos++] !== 2) throw new Error('macaroon is not version 2');
  const identifier = section().find((f) => f.type === FIELD.IDENTIFIER)?.data;
  if (!identifier) throw new Error('macaroon has no identifier');
  const caveats = [];
  for (let fields = section(); fields.length; fields = section()) {
    if (fields.some((f) => f.type === FIELD.VID)) throw new Error('third-party caveats are not supported');
    const id = fields.find((f) => f.type === FIELD.IDENTIFIER)?.data;
    if (!id) throw new Error('macaroon has an empty caveat');
    caveats.push(id);
  }
  const signature = next();
  if (signature.type !== FIELD.SIGNATURE || signature.data.length !== 32 || pos !== buf.length) {
    throw new Error('macaroon has a bad signature field');
  }
  return { identifier, caveats, signature: signature.data };
}

/** True when the macaroon was minted with `rootKey` and no caveat was changed or removed. */
export function verifySignature(rootKey, { identifier, caveats, signature }) {
  return timingSafeEqual(sign(rootKey, identifier, caveats), signature);
}
