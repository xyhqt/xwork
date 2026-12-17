// Run in a one-shot LibreChat container after the two-day probe.
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { createReadStream, createWriteStream } = require('node:fs');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const mongoose = require('mongoose');
const { S3Client, HeadObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const run = promisify(execFile);
const bucket = process.env.AWS_BUCKET_NAME;
const cloudDir = '/Xwork-Chat-Backup/archive';
const bin = '/pan/aliyunpan';
const { archiveLocalFiles } = require('./archive-local-files.cjs');
const { restoreDrill } = require('./image-restore-drill.cjs');
const { due, expireOne } = require('./image-retention.cjs');
const serialize = value => mongoose.mongo.BSON.EJSON.stringify(value, { relaxed: false });
const fingerprint = metadata => createHash('sha256').update(serialize(metadata)).digest('hex');
const s3 = new S3Client({ endpoint: process.env.AWS_ENDPOINT_URL, region: 'auto', forcePathStyle: true });
async function pan(args, cwd = '/pan') {
  // Keep storage and Mongo credentials out of the drive client environment.
  return run(bin, args, { cwd, env: { PATH: '/usr/bin:/bin', HOME: '/pan' }, timeout: 600000, maxBuffer: 1024 * 1024 });
}
async function digest(file) {
  const h = createHash('sha256');
  for await (const block of createReadStream(file)) h.update(block);
  return h.digest('hex');
}
async function download(dir, name, remote = cloudDir) {
  await pan(['download', '--np', '--retry', '1', '--saveto', dir, remote + '/' + name]);
  // The CLI mirrors the absolute drive directory under --saveto.
  return path.join(dir, remote, name);
}
async function copyAndCheck(dir, name, remote = cloudDir) {
  const file = path.join(dir, name);
  const back = await fs.mkdtemp(path.join(dir, 'download-'));
  await pan(['upload', '--np', '--retry', '1', '--skip', file, remote]);
  const restored = await download(back, name, remote);
  if (await digest(restored) !== await digest(file)) throw Error('Cloud verification failed');
}
function snapshot(row) {
  const { updatedAt, filepath, ...rest } = row;
  // File paths may be short-lived signed URLs. The R2 key is canonical.
  return rest;
}
async function references(db, f, snapshotRef = snapshot) {
  const rows = [];
  const match = { user: { $in: [f.user, String(f.user)] }, $or: [
    { 'files.file_id': f.file_id }, { 'attachments.file_id': f.file_id },
    { 'content.image_file.file_id': f.file_id },
  ] };
  for (const collection of ['messages', 'conversations']) {
    const projection = { messageId: 1, conversationId: 1, isTemporary: 1, expiredAt: 1, files: 1, attachments: 1, 'content.image_file': 1 };
    for await (const doc of db.collection(collection).find(match, { projection }).sort({ _id: 1 })) {
      if (doc.isTemporary || doc.expiredAt) return null;
      for (const field of ['files', 'attachments', 'content']) {
        for (const [index, entry] of (doc[field] || []).entries()) {
          const ref = field === 'content' ? entry?.image_file : entry;
          if (ref?.file_id === f.file_id) rows.push({ collection, id: doc._id, messageId: doc.messageId, conversationId: doc.conversationId, field, index, ref: snapshotRef(ref) });
        }
      }
    }
  }
  return rows;
}
async function archive(db, f, inspect) {
  if (!f.file_id || !f.storageKey?.startsWith('images/' + f.user + '/') || f.expiredAt || f.expiresAt || f.xworkDeletionPending) return false;
  if (f.conversationId && await db.collection('conversations').findOne({
    conversationId: f.conversationId, user: { $in: [f.user, String(f.user)] },
    $or: [{ isTemporary: true }, { expiredAt: { $type: 'date' } }],
  }, { projection: { _id: 1 } })) return false;
  const refs = await references(db, f);
  if (!refs) return false;
  const key = { Bucket: bucket, Key: f.storageKey };
  let head;
  try { head = await s3.send(new HeadObjectCommand(key)); }
  catch (error) {
    if (error.$metadata?.httpStatusCode === 404 && await db.collection('xwork_image_expirations').findOne({ _id: f._id, storageKey: f.storageKey, state: 'pending' })) return false;
    throw error;
  }
  if (!head.ETag) throw Error('Missing R2 object version');
  const states = db.collection('xwork_image_backups');
  const previous = await states.findOne({ _id: f._id });
  const metadata = { file: snapshot(f), refs, etag: head.ETag };
  const revision = fingerprint(metadata);
  if (previous?.revision === revision) return 'unchanged';
  if (inspect) return 'pending';
  const dir = await fs.mkdtemp('/tmp/image-');
  try {
    let sha256 = previous?.sha256;
    if (!sha256 || previous.etag !== head.ETag || previous.storageKey !== f.storageKey) {
      const response = await s3.send(new GetObjectCommand({ ...key, IfMatch: head.ETag }));
      const staging = path.join(dir, 'source');
      await pipeline(response.Body, createWriteStream(staging, { flags: 'wx', mode: 0o600 }));
      sha256 = await digest(staging);
      const imageName = String(f._id) + '-' + sha256 + '.image';
      await fs.rename(staging, path.join(dir, imageName));
      await copyAndCheck(dir, imageName);
    }
    const imageName = String(f._id) + '-' + sha256 + '.image';
    const manifestName = String(f._id) + '-' + revision + '.json';
    await fs.writeFile(path.join(dir, manifestName), serialize({ version: 1, ...metadata, sha256, imageName }), { mode: 0o600 });
    await copyAndCheck(dir, manifestName);
    await states.updateOne({ _id: f._id }, { $set: { fileId: f.file_id, filename: f.filename, storageKey: f.storageKey,
      etag: head.ETag, sha256, revision, imageName, manifestName, verifiedAt: new Date() } }, { upsert: true });
    return 'copied';
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
async function verifyCloud(copy, restore) {
  const quota = await pan(['quota']);
  const usage = /比率:\s*([0-9.]+)%/.exec(quota.stdout);
  if (!usage || !(Number(usage[1]) < 100)) return false;
  const dir = await fs.mkdtemp('/tmp/verify-');
  try {
    for (const name of [copy.imageName, copy.manifestName]) {
      if (!/^[a-f0-9]{24}-[a-f0-9]{64}\.(image|json)$/.test(name)) return false;
      await download(dir, name);
    }
    const manifest = mongoose.mongo.BSON.EJSON.parse(await fs.readFile(path.join(dir, cloudDir, copy.manifestName), 'utf8'), { relaxed: false });
    const verified = fingerprint({ file: manifest.file, refs: manifest.refs, etag: manifest.etag }) === copy.revision
      && manifest.sha256 === copy.sha256 && manifest.imageName === copy.imageName
      && await digest(path.join(dir, cloudDir, copy.imageName)) === copy.sha256;
    if (!verified || !restore) return verified;
    return restoreDrill({ db: mongoose.connection.db, s3, bucket, manifest, localImage: path.join(dir, cloudDir, copy.imageName) });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
async function verifyRestoreOnce(db) {
  const settings = db.collection('xwork_image_retention');
  if (await settings.findOne({ _id: 'verification', restoreVerified: true })) return true;
  for await (const copy of db.collection('xwork_image_backups').find()) {
    if (await verifyCloud(copy, true)) {
      await settings.updateOne({ _id: 'verification' }, { $set: { restoreVerified: true, verifiedAt: new Date(), testedFile: copy._id } }, { upsert: true });
      return true;
    }
  }
}
async function clean(db, filter) {
  const policy = await db.collection('xwork_image_retention').findOne({ _id: 'policy' });
  if (!policy?.days) return;
  const session = await mongoose.startSession();
  try {
    for await (const file of db.collection('files').find({ ...filter, createdAt: { $gte: policy.effectiveFrom } })) {
      if (!due(file, policy)) continue;
      await expireOne({ db, file, session, verifyCloud,
        fingerprint: async (row, etag) => {
          const refs = await references(db, row);
          return refs?.length ? fingerprint({ file: snapshot(row), refs, etag }) : null;
        },
        objectExists: async Key => {
          try { return (await s3.send(new HeadObjectCommand({ Bucket: bucket, Key }))).ETag; }
          catch (e) { if (e.$metadata?.httpStatusCode === 404) return null; throw e; }
        },
        deleteVersion: (Key, IfMatch) => s3.send(new DeleteObjectCommand({ Bucket: bucket, Key, IfMatch })),
      });
    }
  } finally { await session.endSession(); }
}
async function main() {
  const inspect = process.argv.includes('--inspect');
  await mongoose.connect(process.env.MONGO_URI, { maxPoolSize: 2, connectTimeoutMS: 20000, serverSelectionTimeoutMS: 45000 });
  let checked = 0, copied = 0, unchanged = 0, skipped = 0, errors = 0;
  try {
    const db = mongoose.connection.db;
    const videoDrill = process.argv.includes('--video-drill');
    const local = await archiveLocalFiles(db, { inspect, videoDrill, pan, digest, download, copyAndCheck, fingerprint, serialize, references });
    console.log(JSON.stringify({ localAttachments: local }));
    if (local.errors) process.exitCode = 1;
    if (videoDrill || process.argv.includes('--local-only')) return;
    if (!inspect) await pan(['mkdir', cloudDir]).catch(() => {});
    const filter = { source: 's3', type: /^image\//, context: { $in: ['image_generation', 'message_attachment'] } };
    for await (const f of db.collection('files').find(filter)) {
      checked++;
      try {
        const state = await archive(db, f, inspect);
        if (state === 'copied') copied++;
        else if (state === 'unchanged') unchanged++;
        else if (!state) skipped++;
      } catch (error) { errors++; console.error('Archive failed for', String(f._id), error.name); }
    }
    let restored = false;
    if (!inspect && !errors) {
      restored = !!await verifyRestoreOnce(db);
      if (restored) await clean(db, filter);
    }
    const verifiedRows = await db.collection('xwork_image_backups').countDocuments({ verifiedAt: { $exists: true } });
    console.log(JSON.stringify({ checked, copied, unchanged, skipped, errors, inspect, verifiedRows, restored }));
    if (errors || (!inspect && copied + unchanged > 0 && !restored)) process.exitCode = 1;
  } finally { await mongoose.disconnect(); }
}
main().catch(error => {
  const location = error.stack?.match(/\/(?:app|app\/node_modules)\/[^ ()]+:\d+:\d+/)?.[0];
  console.error('Archive failed:', error.name, error.code ?? '', error.cause?.code ?? '', location ?? '');
  process.exitCode = 1;
});
