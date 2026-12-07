const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const { restoreRecords } = require('./image-restore-drill.cjs');

const remote = '/Xwork-Chat-Backup/local-attachments';

function relativeFile(row) {
  const owner = String(row.user);
  const prefix = '/uploads/' + owner + '/';
  if (!/^[a-f0-9]{24}$/i.test(owner) || !row.filepath?.startsWith(prefix)) throw Error('Invalid upload owner');
  const name = decodeURIComponent(row.filepath.slice(prefix.length));
  if (!name.startsWith(row.file_id + '__') || /[\\/\x00-\x1f]/.test(name)) throw Error('Invalid upload name');
  return path.join(owner, name);
}

async function verifyDrill(db, copy, io) {
  const dir = await fs.mkdtemp('/tmp/attachment-restore-');
  const run = randomUUID();
  const scratch = db.collection('xwork_attachment_restore_checks');
  try {
    const stem = String(copy._id);
    if (!/^[a-f0-9]{24}$/.test(stem) || !/^[a-f0-9]{64}$/.test(copy.revision) || !/^[a-f0-9]{64}$/.test(copy.sha256)) throw Error('Invalid archive identity');
    const json = await io.download(dir, stem + '-' + copy.revision + '.json', remote);
    const manifest = mongoose.mongo.BSON.EJSON.parse(await fs.readFile(json, 'utf8'), { relaxed: false });
    const { file, refs, sha256 } = manifest;
    if (Number(manifest.version) !== 1 || sha256 !== copy.sha256 || String(file._id) !== stem ||
        file.file_id !== copy.fileId || io.fingerprint({ file, refs, sha256 }) !== copy.revision) throw Error('Invalid restore manifest');
    const blob = await io.download(dir, stem + '-' + sha256 + '.file', remote);
    const restored = await restoreRecords(scratch, run, file, refs);
    const restoredPath = path.join(dir, 'uploads', relativeFile(restored.file));
    await fs.mkdir(path.dirname(restoredPath), { recursive: true });
    await fs.copyFile(blob, restoredPath, fs.constants.COPYFILE_EXCL);
    if (await io.digest(restoredPath) !== sha256) throw Error('Restored file mismatch');
    return { verifiedAt: new Date(), fileId: file.file_id, revision: copy.revision, references: refs.length };
  } finally {
    try { await scratch.deleteMany({ run }); } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }
}

async function archiveOne(db, file, io, root) {
  if (file.expiredAt || file.expiresAt || file.xworkDeletionPending) return;
  const refs = await io.references(db, file, ref => {
    const { filepath, ...rest } = ref;
    return filepath === file.filepath ? ref : rest;
  });
  if (!refs) return;
  const conversationIds = [...new Set([file.conversationId, ...refs.map(ref => ref.conversationId)].filter(Boolean))];
  if (conversationIds.length && await db.collection('conversations').findOne({
    user: { $in: [file.user, String(file.user)] }, conversationId: { $in: conversationIds },
    $or: [{ isTemporary: true }, { expiredAt: { $type: 'date' } }],
  }, { projection: { _id: 1 } })) return;
  const source = path.join(root, relativeFile(file));
  if (await fs.realpath(source) !== source || !(await fs.lstat(source)).isFile()) throw Error('Invalid original');
  const sha256 = await io.digest(source);
  const { updatedAt, ...record } = file;
  const data = { file: record, refs, sha256 };
  const revision = io.fingerprint(data);
  const states = db.collection('xwork_attachment_backups');
  const previous = await states.findOne({ _id: file._id });
  if (previous?.revision === revision) return { copy: previous, changed: false };
  if (io.inspect) return { changed: true };
  const dir = await fs.mkdtemp('/tmp/attachment-archive-');
  try {
    const stem = String(file._id);
    const blob = stem + '-' + sha256 + '.file';
    if (previous?.sha256 !== sha256) {
      const staged = path.join(dir, blob);
      await fs.copyFile(source, staged, fs.constants.COPYFILE_EXCL);
      if (await io.digest(staged) !== sha256) throw Error('Original changed during backup');
      await io.copyAndCheck(dir, blob, remote);
    }
    const manifest = stem + '-' + revision + '.json';
    await fs.writeFile(path.join(dir, manifest), io.serialize({ version: 1, ...data }), { mode: 0o600 });
    await io.copyAndCheck(dir, manifest, remote);
    const state = { fileId: file.file_id, revision, sha256, verifiedAt: new Date() };
    await states.updateOne({ _id: file._id }, { $set: state }, { upsert: true });
    return { copy: { _id: file._id, ...state }, changed: true };
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

async function archiveLocalFiles(db, io, uploadRoot = '/xwork-uploads') {
  const status = { checked: 0, copied: 0, skipped: 0, errors: 0 };
  const filter = { source: 'local', filepath: /^\/uploads\// };
  if (io.videoDrill) filter.type = /^video\//;
  if (!io.inspect) await io.pan(['mkdir', remote]);
  const checks = db.collection('xwork_attachment_restore_status');
  let needDrill = !io.inspect && (io.videoDrill || !await checks.findOne({ _id: 'video' }));
  for await (const file of db.collection('files').find(filter).sort({ _id: 1 })) {
    status.checked++;
    try {
      const result = await archiveOne(db, file, io, uploadRoot);
      if (!result) { status.skipped++; continue; }
      if (result.changed && !io.inspect) status.copied++;
      if (needDrill && file.type?.startsWith('video/')) {
        const evidence = await verifyDrill(db, result.copy, io);
        await checks.updateOne({ _id: 'video' }, { $set: evidence }, { upsert: true });
        status.restoredReferences = evidence.references;
        needDrill = false;
        if (io.videoDrill) break;
      }
    } catch (error) { status.errors++; console.error('Local attachment backup failed', String(file._id), error.code || error.name); }
  }
  if (io.videoDrill && needDrill) status.errors++;
  return status;
}
module.exports = { archiveLocalFiles };
