export const MAX_ENCRYPTED_BYTES = 5 * 1024 * 1024 + 32;
// Kubo add is configured to return base32 CIDv1 with a SHA-256 multihash.
export const validCid = value => typeof value === 'string' && /^b[a-z2-7]{58}$/.test(value);
export class StorageUnavailable extends Error {
  constructor() { super('Record storage is temporarily unavailable. Please try again shortly.'); }
}

async function boundedBody(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel(); throw new Error('Response too large.');
  }
  if (!response.body) throw new Error('Missing storage response.');
  const reader = response.body.getReader();
  const chunks = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error('Response too large.');
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, size);
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export function createIpfsClient({ url, fetcher = fetch, timeoutMs = 10000 }) {
  const base = new URL(url);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw new Error('IPFS_API_URL must be an HTTP(S) origin.');
  async function rpc(command, params, body, limit = 8192) {
    try {
      const endpoint = new URL(`/api/v0/${command}`, base);
      endpoint.search = new URLSearchParams(params).toString();
      const response = await fetcher(endpoint, { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) { await response.body?.cancel(); throw new Error('IPFS request failed.'); }
      return await boundedBody(response, limit);
    } catch { throw new StorageUnavailable(); }
  }
  return {
    async ping() {
      const bytes = await rpc('version', {}, undefined);
      try { if (typeof JSON.parse(bytes.toString()).Version !== 'string') throw new Error(); }
      catch { throw new StorageUnavailable(); }
    },
    async add(bytes) {
      if (!Buffer.isBuffer(bytes) || bytes.length < 32 || bytes.length > MAX_ENCRYPTED_BYTES) throw new Error('Invalid encrypted record size.');
      const body = new FormData();
      // Do not send patient names, original filenames or metadata to IPFS.
      body.append('file', new Blob([bytes], { type: 'application/octet-stream' }), 'record.enc');
      const result = await rpc('add', { pin: 'true', 'cid-version': '1', 'raw-leaves': 'true', hash: 'sha2-256', 'wrap-with-directory': 'false', progress: 'false' }, body);
      try {
        const data = JSON.parse(result.toString().trim());
        if (!validCid(data.Hash)) throw new Error();
        return data.Hash;
      } catch { throw new StorageUnavailable(); }
    },
    async get(cid) {
      if (!validCid(cid)) throw new StorageUnavailable();
      return rpc('cat', { arg: cid }, undefined, MAX_ENCRYPTED_BYTES);
    },
  };
}
