import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const magic = Buffer.from('HWR1');
const validId = /^[a-f0-9]{24}$/;

// Node's authenticated encryption. Files contain version, IV, tag and ciphertext.
// The record ID and owner bind a blob to the metadata used to authorise access.
export async function createEncryptedStorage({ directory, key }) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Invalid record encryption key.');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  function path(id) {
    if (!validId.test(id)) throw new Error('Invalid storage identifier.');
    return join(directory, `${id}.enc`);
  }
  const context = (id, ownerId) => Buffer.from(JSON.stringify(['health-wallet-record-v1', id, String(ownerId)]));
  return {
    async put(id, ownerId, bytes) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(context(id, ownerId));
      const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
      await writeFile(path(id), Buffer.concat([magic, iv, cipher.getAuthTag(), encrypted]), { flag: 'wx', mode: 0o600 });
    },
    async get(id, ownerId) {
      const data = await readFile(path(id));
      if (data.length < 32 || !data.subarray(0, 4).equals(magic)) throw new Error('Invalid encrypted record.');
      const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(4, 16));
      decipher.setAAD(context(id, ownerId));
      decipher.setAuthTag(data.subarray(16, 32));
      // Only return plaintext after final() has verified the authentication tag.
      return Buffer.concat([decipher.update(data.subarray(32)), decipher.final()]);
    },
    async remove(id) { await unlink(path(id)).catch(error => { if (error.code !== 'ENOENT') throw error; }); },
  };
}
