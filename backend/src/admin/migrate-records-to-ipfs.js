import { MongoClient } from 'mongodb';
import { loadRecordConfig } from '../config.js';
import { createRecordRepository, migrateLocalRecords } from '../record-repository.js';

if (!process.env.MONGODB_URI || !process.env.IPFS_API_URL) {
  console.error('Requires MONGODB_URI and IPFS_API_URL. Run inside the backend container.');
  process.exit(1);
}
const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 3000 });
try {
  const storage = await createRecordRepository(await loadRecordConfig());
  await client.connect();
  const collection = client.db().collection('records');
  const result = await migrateLocalRecords({
    records: collection.find({ storage: 'local-encrypted-v1' }).batchSize(20), storage,
    update: async (record, location) => {
      const result = await collection.updateOne({ _id: record._id, ownerId: record.ownerId, storage: 'local-encrypted-v1' }, { $set: { ...location, migratedAt: new Date() } });
      return result.modifiedCount === 1;
    },
  });
  console.log(`Migrated ${result.migrated} records; skipped ${result.skipped}. Local encrypted originals were retained.`);
} catch {
  console.error('Migration stopped. Completed records remain migrated; local originals are retained. Check MongoDB, IPFS and record key/storage, then rerun to resume.');
  process.exitCode = 1;
} finally { await client.close(); }
