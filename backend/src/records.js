import express, { Router } from 'express';
import { ObjectId } from 'mongodb';
import { requireRole } from './roles.js';
import { StorageUnavailable } from './ipfs.js';

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const recordTypes = ['lab_report', 'prescription', 'scan', 'discharge_summary', 'other'];
export class RecordError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const invalid = message => { throw new RecordError(400, message); };

export function validateRecord(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('Provide a file and record type.');
  const { fileName, recordType, description = '', contentBase64 } = body;
  if (typeof fileName !== 'string' || !fileName.trim() || fileName.length > 200 || /[\x00-\x1f\x7f/\\]/.test(fileName)) invalid('Use a filename of 1-200 characters without paths or control characters.');
  if (!recordTypes.includes(recordType)) invalid('Select a valid record type.');
  if (typeof description !== 'string' || description.length > 2000) invalid('Description must be at most 2,000 characters.');
  if (typeof contentBase64 !== 'string' || contentBase64.length === 0) invalid('Choose a non-empty PDF, JPG or PNG file.');
  if (contentBase64.length > 4 * Math.ceil(MAX_FILE_BYTES / 3)) throw new RecordError(413, 'Files must be 5 MiB or smaller.');
  const bytes = Buffer.from(contentBase64, 'base64');
  if (!bytes.length || bytes.toString('base64') !== contentBase64) invalid('Invalid file encoding.');
  if (bytes.length > MAX_FILE_BYTES) throw new RecordError(413, 'Files must be 5 MiB or smaller.');
  let mimeType;
  if (bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) mimeType = 'application/pdf';
  else if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) mimeType = 'image/png';
  else if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) mimeType = 'image/jpeg';
  const extension = fileName.trim().split('.').pop().toLowerCase();
  const formats = { 'application/pdf': ['pdf'], 'image/png': ['png'], 'image/jpeg': ['jpg', 'jpeg'] };
  if (!mimeType || !formats[mimeType].includes(extension)) invalid('The file must be a PDF, JPG or PNG with a matching extension.');
  return { fileName: fileName.trim(), recordType, description: description.trim(), mimeType, sizeBytes: bytes.length, bytes };
}

function publicRecord(record) {
  return { id: String(record._id), fileName: record.fileName, recordType: record.recordType,
    description: record.description, mimeType: record.mimeType, sizeBytes: record.sizeBytes,
    createdAt: record.createdAt, status: record.status, storage: record.storage };
}

export async function createMongoRecordStore(db) {
  const records = db.collection('records');
  await records.createIndex({ ownerId: 1, _id: -1 });
  return {
    insert: record => records.insertOne(record),
    findOwned: (id, ownerId) => records.findOne({ _id: new ObjectId(id), ownerId }),
    listOwned: (ownerId, before, limit) => records.find({ ownerId, ...(before ? { _id: { $lt: new ObjectId(before) } } : {}) })
      .sort({ _id: -1 }).limit(limit).toArray(),
  };
}

export function createRecordService({ store, storage }) {
  return {
    async upload(user, body) {
      const { bytes, ...metadata } = validateRecord(body);
      const record = { _id: new ObjectId(), ownerId: String(user._id), ownerWalletAtUpload: user.walletAddress ?? null,
        ...metadata, createdAt: new Date(), status: 'stored', storage: 'local-encrypted-v1' };
      const id = String(record._id);
      Object.assign(record, await storage.put(id, record.ownerId, bytes));
      // Never delete a blob after an ambiguous database failure: the insert may
      // have committed before a network timeout. Unreferenced blobs are encrypted.
      await store.insert(record);
      return publicRecord(record);
    },
    async list(user, before) {
      if (before !== undefined && (typeof before !== 'string' || !/^[a-f0-9]{24}$/.test(before))) invalid('Invalid record cursor.');
      const records = await store.listOwned(String(user._id), before, 21);
      return { records: records.slice(0, 20).map(publicRecord), nextCursor: records.length > 20 ? String(records[19]._id) : null };
    },
    async download(user, id) {
      if (!/^[a-f0-9]{24}$/.test(id)) throw new RecordError(404, 'Record not found.');
      const record = await store.findOwned(id, String(user._id));
      if (!record) throw new RecordError(404, 'Record not found.');
      return { record: publicRecord(record), bytes: await storage.get(id, String(user._id), record) };
    },
  };
}

export function createRecordsRouter({ authenticate, service }) {
  const router = Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // Authorisation precedes body parsing: unauthenticated/privileged-role users
  // cannot submit large bodies or access patients' records via this module.
  router.use(authenticate, requireRole('patient'));
  let activeUploads = 0;
  router.post('/', (req, res, next) => {
    if (activeUploads >= 2) return res.status(429).json({ error: 'Uploads are busy. Please try again shortly.' });
    if (!req.is('application/json')) return res.status(415).json({ error: 'Upload requests must use JSON.' });
    activeUploads++;
    res.once('close', () => { activeUploads--; });
    next();
  }, express.json({ limit: '7mb', inflate: false }), async (req, res) => {
    const record = await service.upload(req.auth.user, req.body);
    res.status(201).json({ record });
  });
  router.get('/', async (req, res) => res.json(await service.list(req.auth.user, req.query.before)));
  router.get('/:id/download', async (req, res) => {
    const { record, bytes } = await service.download(req.auth.user, req.params.id);
    res.attachment(record.fileName);
    res.set({ 'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'" });
    res.send(bytes);
  });
  router.use((error, _req, res, next) => {
    if (error instanceof StorageUnavailable) return res.status(503).json({ error: error.message });
    if (error instanceof RecordError) return res.status(error.status).json({ error: error.message });
    if (error.type === 'encoding.unsupported') return res.status(415).json({ error: 'Compressed uploads are not supported.' });
    next(error);
  });
  return router;
}
