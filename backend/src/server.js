import { MongoClient } from 'mongodb';
import { createApp } from './app.js';
import { createAuthRouter } from './auth.js';
import { createMongoAuthStore } from './auth-store.js';
import { loadAuthConfig, loadRecordConfig } from './config.js';
import { createAuthenticate } from './authenticate.js';
import { createRecordRepository } from './record-repository.js';
import { createMongoRecordStore, createRecordService, createRecordsRouter } from './records.js';

const port = Number(process.env.PORT ?? 3000);
const uri = process.env.MONGODB_URI;
if (!uri || !Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Set MONGODB_URI and a valid PORT (1-65535).');
  process.exit(1);
}

const client = new MongoClient(uri, {
  serverSelectionTimeoutMS: 3000,
  connectTimeoutMS: 3000,
  socketTimeoutMS: 3000,
});
const pingDatabase = () => client.db().command({ ping: 1 }, { timeoutMS: 3000 });
let server;
let stopping = false;

async function shutdown(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  const deadline = setTimeout(() => process.exit(1), 10000);
  deadline.unref();
  try {
    if (server) await new Promise((resolve) => server.close(resolve));
    await client.close();
    process.exitCode = exitCode;
  } catch {
    process.exitCode = 1;
  } finally {
    clearTimeout(deadline);
  }
}

process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());

try {
  const authConfig = await loadAuthConfig();
  await client.connect();
  await pingDatabase();
  const store = await createMongoAuthStore(client.db());
  const authRouter = await createAuthRouter({ store, ...authConfig });
  const storage = await createRecordRepository(await loadRecordConfig());
  const recordStore = await createMongoRecordStore(client.db());
  const recordsRouter = createRecordsRouter({ authenticate: createAuthenticate({ store, ...authConfig }), service: createRecordService({ store: recordStore, storage }) });
  if (stopping) {
    await client.close();
  } else {
    console.log('MongoDB connected.');
    server = createApp({ pingDatabase, authRouter, recordsRouter }).listen(port, '0.0.0.0', () => {
      console.log(`Health Wallet backend listening on port ${port}.`);
    });
    server.on('error', () => {
      console.error('HTTP server failed to start.');
      void shutdown(1);
    });
  }
} catch {
  // Do not log connection strings: they may contain credentials.
  console.error('Backend initialization failed. Check signing/record keys (npm run setup), record storage permissions, APP_ORIGIN, WALLET_CHAIN_ID, and MongoDB connectivity/indexes.');
  await shutdown(1);
}
