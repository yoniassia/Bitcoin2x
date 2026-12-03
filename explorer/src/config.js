// Configuration from environment variables. See README.md for the full list.

import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPLORER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function positiveNumber(name, value, fallback) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number`);
  return n;
}

function nonNegativeInt(name, value, fallback) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number >= 0`);
  return n;
}

export function loadConfig(env = process.env) {
  const url = new URL(env.BTCX_RPC_URL || 'http://127.0.0.1:19776');
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('BTCX_RPC_URL must start with http:// or https://');
  }
  // Credentials may also be given in the URL; they are moved out so the URL can be logged.
  const urlUser = decodeURIComponent(url.username);
  const urlPassword = decodeURIComponent(url.password);
  url.username = '';
  url.password = '';

  const hrp = (env.BTCX_ADDRESS_HRP || 'tbtcx').toLowerCase();
  if (!/^[a-z0-9]{1,20}$/.test(hrp)) throw new Error('BTCX_ADDRESS_HRP must be 1-20 letters or digits');

  const amount = positiveNumber('BTCX_FAUCET_AMOUNT', env.BTCX_FAUCET_AMOUNT, 1.0);
  const feeRate = env.BTCX_FAUCET_FEE_RATE ? positiveNumber('BTCX_FAUCET_FEE_RATE', env.BTCX_FAUCET_FEE_RATE) : null;

  return {
    rpc: {
      url: url.toString().replace(/\/$/, ''),
      user: env.BTCX_RPC_USER || urlUser || '',
      password: env.BTCX_RPC_PASSWORD || urlPassword || '',
      cookieFile: env.BTCX_RPC_COOKIE || '',
    },
    port: nonNegativeInt('PORT', env.PORT, 3000),
    host: env.HOST || '127.0.0.1',
    trustProxy: env.BTCX_TRUST_PROXY === '1' || env.BTCX_TRUST_PROXY === 'true',
    networkName: env.BTCX_NETWORK_NAME || 'BTCX testnet',
    addressHrp: hrp,
    unit: env.BTCX_UNIT || 'BTCX',
    faucet: {
      wallet: env.BTCX_FAUCET_WALLET || '',
      amount: Number(amount.toFixed(8)),
      cooldownHours: positiveNumber('BTCX_FAUCET_COOLDOWN_HOURS', env.BTCX_FAUCET_COOLDOWN_HOURS, 24),
      maxPerHour: nonNegativeInt('BTCX_FAUCET_MAX_PER_HOUR', env.BTCX_FAUCET_MAX_PER_HOUR, 60),
      feeRate,
      // Signs the arithmetic challenges. A random per-process secret is fine: a restart
      // only invalidates challenges that are open at that moment.
      secret: env.BTCX_FAUCET_SECRET || crypto.randomBytes(32).toString('hex'),
      logFile: env.BTCX_FAUCET_LOG || path.join(EXPLORER_DIR, 'data', 'faucet-claims.jsonl'),
    },
  };
}
