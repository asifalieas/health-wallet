import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export async function loadRecordConfig() {
  const secret = (await readFile(process.env.RECORD_KEY_FILE ?? new URL('../.secrets/record-key', import.meta.url), 'utf8')).trim();
  if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error('Invalid record key. Run npm run setup.');
  return { key: Buffer.from(secret, 'hex'), directory: process.env.RECORD_STORAGE_DIR ?? fileURLToPath(new URL('../data/records/', import.meta.url)), ipfsUrl: process.env.IPFS_API_URL || undefined };
}

export async function loadAuthConfig() {
  const secret = (process.env.JWT_SECRET ?? await readFile(
    process.env.JWT_SECRET_FILE ?? new URL('../.secrets/jwt-secret', import.meta.url), 'utf8',
  )).trim();
  if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error('JWT signing key must be 32 random bytes encoded as hex. Run npm run setup.');
  const origin = new URL(process.env.APP_ORIGIN ?? 'http://localhost:3000');
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('APP_ORIGIN must be an HTTP(S) origin without a path.');
  }
  const chainId = Number(process.env.WALLET_CHAIN_ID ?? 31337);
  if (!Number.isSafeInteger(chainId) || chainId < 1) throw new Error('WALLET_CHAIN_ID must be a positive integer.');
  return { jwtKey: Buffer.from(secret, 'hex'), origin: origin.origin, chainId };
}
