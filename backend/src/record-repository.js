import { createEncryptedStorage, createRecordCipher } from './record-storage.js';
import { createIpfsClient, StorageUnavailable, MAX_ENCRYPTED_BYTES } from './ipfs.js';

export async function createRecordRepository({ directory, key, ipfsUrl, ipfsClient }) {
  const local = await createEncryptedStorage({ directory, key });
  const cipher = createRecordCipher(key);
  const ipfs = ipfsClient ?? (ipfsUrl ? createIpfsClient({ url: ipfsUrl }) : null);
  async function pinVerified(bytes) {
    const cid = await ipfs.add(bytes);
    const readback = await ipfs.get(cid);
    if (!readback.equals(bytes)) throw new StorageUnavailable();
    return { storage: 'ipfs-encrypted-v1', cid };
  }
  return {
    async put(id, ownerId, bytes) {
      if (!ipfs) return local.put(id, ownerId, bytes);
      return pinVerified(cipher.encrypt(id, ownerId, bytes));
    },
    async get(id, ownerId, record) {
      if (record.storage === 'local-encrypted-v1') return local.get(id, ownerId);
      if (record.storage !== 'ipfs-encrypted-v1' || !ipfs) throw new StorageUnavailable();
      const encrypted = await ipfs.get(record.cid);
      return cipher.decrypt(id, ownerId, encrypted);
    },
    async migrate(record) {
      if (!ipfs || record.storage !== 'local-encrypted-v1') throw new Error('Migration requires a local record and IPFS.');
      const id = String(record._id);
      const bytes = await local.readEncrypted(id);
      if (bytes.length > MAX_ENCRYPTED_BYTES) throw new Error('Record exceeds the storage limit.');
      // Verify that the old file is readable with this key before changing metadata.
      cipher.decrypt(id, record.ownerId, bytes);
      // Copy unchanged ciphertext so retries produce the same CID. Keep local backup.
      return pinVerified(bytes);
    },
  };
}

export async function migrateLocalRecords({ records, storage, update }) {
  const result = { migrated: 0, skipped: 0 };
  for await (const record of records) {
    if (record.storage !== 'local-encrypted-v1') { result.skipped++; continue; }
    const location = await storage.migrate(record);
    if (await update(record, location)) result.migrated++;
    else result.skipped++;
  }
  return result;
}
