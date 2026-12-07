const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { maintain } = require('./maintain-pwa-releases.cjs');

test('keeps live and rollback assets intact, shares identical historical chunks, and retires unused releases reversibly', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pwa-release-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const [live, rollback, history, unused] = ['active', 'backup', 'oldone', 'unused'].map(s => '.pwa-client.' + s);
  const names = ['same.12345678.js', 'collision.12345678.js'];
  const file = (dir, name) => path.join(root, dir, 'assets', name);
  for (const dir of [live, rollback, history, unused]) {
    await fs.mkdir(path.join(root, dir, 'assets'), { recursive: true });
    await fs.writeFile(file(dir, names[0]), 'shared content');
    await fs.writeFile(file(dir, names[1]), dir === history ? 'different' : 'identical');
  }
  const old = path.join(root, '.mobile-backup.old');
  await fs.mkdir(old);
  await fs.writeFile(path.join(old, 'compose.mobile.yaml'), './' + history + ':/app/client/dist:ro');
  const inode = async (dir, name) => (await fs.stat(file(dir, name))).ino;
  const liveInode = await inode(live, names[0]), rollbackInode = await inode(rollback, names[0]);
  const result = await maintain(root, live, rollback);
  assert.equal(result.retired, 1);
  assert.equal(await inode(live, names[0]), liveInode);
  assert.equal(await inode(rollback, names[0]), rollbackInode);
  assert.ok([liveInode, rollbackInode].includes(await inode(history, names[0])));
  assert.equal(await fs.readFile(file(history, names[1]), 'utf8'), 'different');
  assert.equal(await fs.readFile(file('.pwa-retired/' + unused, names[0]), 'utf8'), 'shared content');
  assert.equal((await maintain(root, live, rollback)).linked, 0);
});
