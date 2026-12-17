// Runs after a healthy deployment with the project mounted at /project.
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');

const namePattern = /^\.pwa-client\.[a-zA-Z0-9]+$/;
async function maintain(root, mounted, rollback) {
  if (!namePattern.test(mounted) || (rollback && !namePattern.test(rollback))) throw Error('Unknown active or rollback directory');
  const protectedDirs = new Set([mounted, rollback].filter(Boolean));
  const referenced = new Set(protectedDirs);
  async function inspectConfigs(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory() && dir === root && /backup|^\.retention-admin\./.test(entry.name)) {
        await inspectConfigs(file);
      } else if (/^compose(?:\.|$)/.test(entry.name)) {
        if (!entry.isFile()) throw Error('Unexpected compose entry');
        const data = await fs.readFile(file, 'utf8');
        for (const name of data.match(/\.pwa-client\.[a-zA-Z0-9]+/g) ?? []) referenced.add(name);
      }
    }
  }
  await inspectConfigs(root);
  const cold = path.join(root, '.pwa-retired');
  await fs.mkdir(cold, { recursive: true, mode: 0o700 });
  if (!(await fs.lstat(cold)).isDirectory()) throw Error('Invalid retired directory');
  const versions = (await fs.readdir(root, { withFileTypes: true })).filter(e => e.isDirectory() && namePattern.test(e.name));
  if (!versions.some(v => v.name === mounted)) throw Error('Live release missing');
  versions.sort((a, b) => Number(protectedDirs.has(b.name)) - Number(protectedDirs.has(a.name)));
  const assets = new Map();
  let linked = 0, retired = 0, logicalBytes = 0;
  for (const entry of versions) {
    const version = path.join(root, entry.name);
    const dir = path.join(version, 'assets');
    if (!(await fs.lstat(dir)).isDirectory()) throw Error('Invalid asset directory');
    for (const item of await fs.readdir(dir, { withFileTypes: true })) {
      if (!item.isFile() || !/\.[a-zA-Z0-9_-]{8}\.(js|css)(\.(gz|br))?$/.test(item.name)) continue;
      const file = path.join(dir, item.name);
      const st = await fs.lstat(file);
      const key = [item.name, st.size, st.mode, st.uid, st.gid].join(':');
      const original = assets.get(key);
      // Only point links at versions staying at their original paths throughout this run.
      if (!original) {
        if (referenced.has(entry.name)) assets.set(key, { file, ino: st.ino, dev: st.dev });
        continue;
      }
      if (protectedDirs.has(entry.name) || original.dev !== st.dev || original.ino === st.ino) continue;
      const hash = buf => createHash('sha256').update(buf).digest('hex');
      original.sha ??= hash(await fs.readFile(original.file));
      if (hash(await fs.readFile(file)) !== original.sha) continue;
      const tmp = file + '.link-' + randomUUID();
      await fs.link(original.file, tmp);
      try { await fs.rename(tmp, file); } finally { await fs.rm(tmp, { force: true }); }
      linked++;
      logicalBytes += st.size;
    }
    if (!referenced.has(entry.name)) {
      // Reversible retirement. No historical release or backup configuration is deleted.
      await fs.rename(version, path.join(cold, entry.name));
      retired++;
    }
  }
  return { versions: versions.length, linked, logicalBytes, retired };
}
module.exports = { maintain };
if (require.main === module) maintain('/project', process.argv[2], process.argv[3]).then(
  result => console.log('PWA storage:', JSON.stringify(result)),
  error => { console.error(error.message); process.exitCode = 1; },
);
