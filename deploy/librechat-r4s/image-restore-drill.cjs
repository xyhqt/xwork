// Rebuild an archived file and its attachment slots in isolated scratch storage.
const { randomUUID, createHash } = require('node:crypto');
const fs = require('node:fs');
const { PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');

async function restoreRecords(scratch, id, file, refs) {
  await scratch.insertOne({ _id: id + '/file', run: id, file });
  const groups = new Map();
  for (const ref of refs) {
    const row = ref.collection + '/' + String(ref.id);
    const doc = groups.get(row) || { _id: id + '/' + row, run: id, messageId: ref.messageId, conversationId: ref.conversationId };
    doc[ref.field] ||= [];
    doc[ref.field][ref.index] = ref.field === 'content' ? { type: 'image_file', image_file: ref.ref } : ref.ref;
    groups.set(row, doc);
  }
  if (groups.size) await scratch.insertMany([...groups.values()]);
  for (const ref of refs) {
    const row = await scratch.findOne({ _id: id + '/' + ref.collection + '/' + String(ref.id) });
    const entry = row?.[ref.field]?.[ref.index];
    if ((entry?.image_file || entry)?.file_id !== file.file_id || row.messageId !== ref.messageId || row.conversationId !== ref.conversationId) throw Error('Reference restore mismatch');
  }
  const restored = await scratch.findOne({ _id: id + '/file' });
  if (!restored.file._id.equals(file._id) || restored.file.file_id !== file.file_id) throw Error('File record restore mismatch');
  return restored;
}

async function restoreDrill({ db, s3, bucket, manifest, localImage }) {
  if (!manifest.refs?.length) return false;
  const id = randomUUID();
  const key = 'xwork-backup-probe/restore/' + id;
  const scratch = db.collection('xwork_image_restore_checks');
  let etag;
  try {
    const put = await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key,
      Body: fs.createReadStream(localImage), ContentLength: (await fs.promises.stat(localImage)).size,
      ContentType: manifest.file.type, IfNoneMatch: '*' }));
    etag = put.ETag;
    // Confirm the configured R2 endpoint enforces conditional deletion before
    // allowing any policy to rely on it. Only the scratch key is touched.
    let conditionEnforced = false;
    try { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key, IfMatch: '"00000000000000000000000000000000"' })); }
    catch (error) { if (error.$metadata?.httpStatusCode !== 412) throw error; conditionEnforced = true; }
    if (!conditionEnforced) throw Error('R2 did not enforce the ETag condition');
    const file = { ...manifest.file, storageKey: key };
    const restored = await restoreRecords(scratch, id, file, manifest.refs);
    const read = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: restored.file.storageKey }));
    const hash = createHash('sha256');
    for await (const chunk of read.Body) hash.update(chunk);
    if (hash.digest('hex') !== manifest.sha256) throw Error('Restored image mismatch');
    return true;
  } finally {
    await scratch.deleteMany({ run: id });
    if (etag) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key, IfMatch: etag }));
  }
}
module.exports = { restoreDrill, restoreRecords };
