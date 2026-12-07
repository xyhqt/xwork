// Called after a successful backup pass; destructive operations require an explicit policy.
const DAY = 86400000;
const MARKER = '/api/xwork-expired-image.svg';

function due(file, policy, now = Date.now()) {
  return Number.isSafeInteger(policy?.days) && policy.days > 0 && policy.effectiveFrom instanceof Date
    && file.createdAt instanceof Date && file.createdAt >= policy.effectiveFrom
    && now - file.createdAt.getTime() >= policy.days * DAY
    && !file.expiredAt && !file.expiresAt && !file.xworkDeletionPending;
}

async function clearReferences(db, file, session) {
  const owner = { $in: [file.user, String(file.user)] };
  for (const name of ['messages', 'conversations']) {
    const collection = db.collection(name);
    const placeholder = { file_id: file.file_id, filename: '图片已过期', type: 'image/svg+xml',
      filepath: MARKER, width: 160, height: 48, user: file.user };
    // Update only matching slots. Preserve unrelated text, files, and tool call linkage.
    for (const field of ['files', 'attachments']) {
      await collection.updateMany({ user: owner, [field + '.file_id']: file.file_id }, [
        { $set: { [field]: { $map: { input: '$' + field, as: 'ref', in: {
          $cond: [{ $eq: ['$$ref.file_id', { $literal: file.file_id }] },
            { $mergeObjects: [{ $literal: placeholder }, { toolCallId: '$$ref.toolCallId', messageId: '$$ref.messageId' }] }, '$$ref'],
        } } } } },
      ], { session });
    }
    await collection.updateMany({ user: owner, 'content.image_file.file_id': file.file_id }, [
      { $set: { content: { $map: { input: '$content', as: 'part', in: {
        $cond: [{ $eq: ['$$part.image_file.file_id', { $literal: file.file_id }] },
          { type: 'text', text: '图片已过期', xworkExpiredFileId: { $literal: file.file_id } }, '$$part'],
      } } } } },
    ], { session });
  }
}

async function expireOne({ db, file, session, verifyCloud, fingerprint, deleteVersion, objectExists }) {
  const policies = db.collection('xwork_image_retention'), files = db.collection('files');
  const jobs = db.collection('xwork_image_expirations');
  const ready = await policies.findOne({ _id: 'verification', restoreVerified: true });
  const policy = await policies.findOne({ _id: 'policy' });
  if (!ready || !due(file, policy)) return;
  const copy = await db.collection('xwork_image_backups').findOne({ _id: file._id, storageKey: file.storageKey });
  if (!copy?.verifiedAt || !copy.etag || !copy.sha256) return;
  const others = await files.findOne({ _id: { $ne: file._id }, storageKey: file.storageKey });
  if (others || !await verifyCloud(copy)) return;
  const rev = await fingerprint(file, copy.etag);
  if (rev !== copy.revision) return;
  const pending = { _id: file._id, revision: rev, storageKey: file.storageKey };
  const previous = await jobs.findOne(pending);
  const present = await objectExists(file.storageKey);
  if (!present && !previous) return;
  if (present && present !== copy.etag) return;
  await jobs.updateOne({ _id: file._id }, { $set: { revision: rev, storageKey: file.storageKey, state: 'pending' } }, { upsert: true });
  // An object-store write cannot participate in Mongo's transaction. The intent
  // above allows only this verified version to finish after a crash.
  if (present) {
    const current = await policies.findOne({ _id: 'policy' });
    if (!due(file, current)) return;
    await deleteVersion(file.storageKey, copy.etag);
  }
  await session.withTransaction(async () => {
    const current = await files.findOne({ _id: file._id, user: file.user, storageKey: file.storageKey }, { session });
    if (!current) return;
    await clearReferences(db, file, session);
    await files.deleteOne({ _id: file._id }, { session });
    await jobs.updateOne(pending, { $set: { state: 'complete', completedAt: new Date() } }, { session });
  });
}
module.exports = { due, expireOne };
