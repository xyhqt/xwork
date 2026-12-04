// Run inside the configured LibreChat container. Dry-run is the default.
// Uploads and verifies images before atomically changing database references.
// Original local files are retained for rollback.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const mongoose = require('mongoose');
const { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const apply = process.argv.includes('--apply');
const required = ['MONGO_URI', 'AWS_ENDPOINT_URL', 'AWS_REGION', 'AWS_BUCKET_NAME', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'];
for (const name of required) {
  if (!process.env[name]) throw new Error(`Missing ${name}; no migration was started.`);
}
const endpoint = new URL(process.env.AWS_ENDPOINT_URL);
if (endpoint.protocol !== 'https:' || !/^[a-f0-9]{32}(\.(eu|fedramp))?\.r2\.cloudflarestorage\.com$/.test(endpoint.hostname)) {
  throw new Error('Expected an HTTPS R2 S3 endpoint.');
}
const sha256 = data => createHash('sha256').update(data).digest('hex');
const ejson = mongoose.mongo.BSON.EJSON;
const basePath = '/app/client/public/images';
const backupDir = process.env.XWORK_R2_MIGRATION_DIR;
const bucket = process.env.AWS_BUCKET_NAME;
const s3 = new S3Client({
  region: process.env.AWS_REGION,
  endpoint: endpoint.href,
  forcePathStyle: true,
  requestChecksumCalculation: 'WHEN_REQUIRED',
  credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY },
});

async function localImage(file) {
  const owner = file.user?.toString();
  if (!owner || typeof file.filepath !== 'string' || !file.filepath.startsWith(`/images/${owner}/`)) {
    throw new Error('A source image is outside its owner directory.');
  }
  const relative = decodeURIComponent(new URL(file.filepath, 'https://localhost').pathname.slice('/images/'.length));
  const resolved = await fs.realpath(path.join(basePath, relative));
  const ownerDir = await fs.realpath(path.join(basePath, owner));
  if (!resolved.startsWith(ownerDir + path.sep)) throw new Error('Source image path escapes its owner directory.');
  const stat = await fs.stat(resolved);
  if (!stat.isFile()) throw new Error('Source image is not a regular file.');
  return { resolved, bytes: stat.size, key: `images/${owner}/${path.basename(resolved)}`, owner };
}

async function main() {
  if (apply && (!backupDir || !path.isAbsolute(backupDir))) {
    throw new Error('--apply requires an absolute XWORK_R2_MIGRATION_DIR for backups.');
  }
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 30000, maxPoolSize: 2 });
  const db = mongoose.connection.db;
  try {
    const filter = { source: 'local', type: { $regex: '^image/' }, context: 'message_attachment' };
    const files = await db.collection('files').find(filter).toArray();
    const ids = files.map(file => file.file_id);
    const referenceFilter = { 'files.file_id': { $in: ids } };
    const projection = { _id: 1, user: 1, conversationId: 1, messageId: 1, files: 1 };
    const messages = await db.collection('messages').find(referenceFilter, { projection }).toArray();
    const conversations = await db.collection('conversations').find(referenceFilter, { projection }).toArray();
    const plans = [];
    for (const file of files) plans.push({ file, ...await localImage(file) });
    const report = {
      mode: apply ? 'apply' : 'dry-run', images: plans.length,
      bytes: plans.reduce((sum, plan) => sum + plan.bytes, 0),
      messageReferences: messages.length, conversationReferences: conversations.length,
    };
    if (!apply || plans.length === 0) { console.log(JSON.stringify(report)); return; }
    await fs.mkdir(backupDir, { recursive: true, mode: 0o700 });
    const backupPath = path.join(backupDir, 'before.json');
    // Refuse to overwrite an existing backup or repeat a partially completed run.
    await fs.writeFile(backupPath, ejson.stringify({ createdAt: new Date(), files, messages, conversations }), { flag: 'wx', mode: 0o600 });

    const replacements = [];
    for (const plan of plans) {
      const body = await fs.readFile(plan.resolved);
      const hash = sha256(body);
      let exists = false;
      try { await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: plan.key })); exists = true; }
      catch (error) {
        if (error.$metadata?.httpStatusCode !== 404 && error.name !== 'NotFound') throw error;
      }
      if (!exists) {
        await s3.send(new PutObjectCommand({
          Bucket: bucket, Key: plan.key, Body: body, ContentType: plan.file.type,
          CacheControl: 'private, max-age=300', Metadata: { 'xwork-sha256': hash },
        }));
      }
      const stored = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: plan.key }));
      if (sha256(await stored.Body.transformToByteArray()) !== hash) {
        throw new Error('R2 object content differs from the source; database references were not changed.');
      }
      const filepath = await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: plan.key }), { expiresIn: 300 });
      replacements.push({
        ...plan, hash,
        update: { source: 's3', filepath, storageKey: plan.key, storageRegion: process.env.AWS_REGION },
      });
    }
    await fs.writeFile(path.join(backupDir, 'manifest.json'), ejson.stringify(replacements.map(({ file, key, hash, update }) => ({
      file_id: file.file_id, previousPath: file.filepath, key, hash, update,
    }))), { flag: 'wx', mode: 0o600 });

    const session = await mongoose.startSession();
    let changedMessages = 0, changedConversations = 0;
    try {
      await session.withTransaction(async () => {
        changedMessages = 0; changedConversations = 0;
        for (const plan of replacements) {
          const result = await db.collection('files').updateOne({
            _id: plan.file._id, source: 'local', filepath: plan.file.filepath,
          }, { $set: plan.update }, { session });
          if (result.modifiedCount !== 1) throw new Error('Source file metadata changed concurrently; transaction aborted.');
          for (const collection of ['messages', 'conversations']) {
            const owner = { $in: [plan.file.user, plan.owner] };
            const query = { user: owner, 'files.file_id': plan.file.file_id };
            const expected = await db.collection(collection).countDocuments(query, { session });
            const update = Object.fromEntries(Object.entries(plan.update).map(([key, value]) => [`files.$[image].${key}`, value]));
            const changed = await db.collection(collection).updateMany(query, { $set: update }, {
              session, arrayFilters: [{ 'image.file_id': plan.file.file_id }],
            });
            if (changed.modifiedCount !== expected) throw new Error('Image references changed concurrently; transaction aborted.');
            if (collection === 'messages') changedMessages += changed.modifiedCount;
            else changedConversations += changed.modifiedCount;
          }
        }
      });
    } finally { await session.endSession(); }
    console.log(JSON.stringify({ ...report, verifiedObjects: replacements.length, changedMessages, changedConversations, localOriginalsRetained: true }));
  } finally {
    await mongoose.disconnect();
    s3.destroy();
  }
}

main().catch(error => {
  // Do not log signed URLs, credentials or full SDK error payloads.
  console.error(`${error.name}: ${error.message?.replace(/https?:\/\/\S+/g, '[URL omitted]')}`);
  process.exitCode = 1;
});
