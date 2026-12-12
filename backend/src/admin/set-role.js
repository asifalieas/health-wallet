import { MongoClient, ObjectId } from 'mongodb';
import { roles } from '../roles.js';

// Operator-only CLI. Never expose this operation as a public registration API.
const [id, role] = process.argv.slice(2);
if (!/^[a-f0-9]{24}$/i.test(id ?? '') || !roles.includes(role) || !process.env.MONGODB_URI) {
  console.error('Usage: node src/admin/set-role.js <user-id> <patient|doctor|emergency_provider> (requires MONGODB_URI)');
  process.exit(1);
}
const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 3000 });
try {
  await client.connect();
  const result = await client.db().collection('users').updateOne({ _id: new ObjectId(id) }, { $set: { role } });
  if (!result.matchedCount) { console.error('User not found.'); process.exitCode = 1; }
  else console.log(`Role set to ${role}.`);
} catch {
  console.error('Role update failed. Check MongoDB connectivity.');
  process.exitCode = 1;
} finally { await client.close(); }
