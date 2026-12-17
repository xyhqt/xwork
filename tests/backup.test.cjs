const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

test('configuration backup restores exact files in isolation, restricts permissions, and refuses symlinks', async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xwork-backup-test-'));
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    await fs.copyFile(require.resolve('../deploy/librechat-r4s/backup-config.sh'), path.join(directory, 'backup-config.sh'));
    for (const [file, value] of Object.entries({ '.env': 'JWT_SECRET=sample-only\n', 'compose.yaml': 'services: {}\n', '.r2.env': 'AWS_SECRET_ACCESS_KEY=sample-only\n' })) {
        await fs.writeFile(path.join(directory, file), value);
    }
    const mobile = ['compose.mobile.yaml', '.librechat-mobile-index.html', 'mobile-viewport.js', 'mobile-viewport.css', 'mobile-composer.js'];
    for (const file of mobile) await fs.writeFile(path.join(directory, file), file);
    await fs.copyFile(require.resolve('../deploy/librechat-r4s/compose.mobile.yaml'), path.join(directory, mobile[0]));
    await fs.writeFile(path.join(directory, 'unrelated-private-file'), 'exclude');
    const run = spawnSync('sh', ['backup-config.sh'], { cwd: directory, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.doesNotMatch(run.stdout, /JWT_SECRET|AWS_SECRET/);
    const backups = path.join(directory, '.backups'), [name] = await fs.readdir(backups);
    const archive = path.join(backups, name, 'config.tar.gz');
    assert.equal((await fs.stat(backups)).mode & 0o777, 0o700);
    assert.equal((await fs.stat(archive)).mode & 0o777, 0o600);
    const restore = path.join(directory, 'restore'); await fs.mkdir(restore);
    assert.equal(spawnSync('tar', ['-xzf', archive, '-C', restore]).status, 0);
    assert.deepEqual((await fs.readdir(restore)).sort(), ['.env', '.r2.env', 'compose.yaml', ...mobile].sort());
    assert.equal(await fs.readFile(path.join(restore, '.r2.env'), 'utf8'), 'AWS_SECRET_ACCESS_KEY=sample-only\n');
    await fs.unlink(path.join(directory, 'mobile-composer.js'));
    const incomplete = spawnSync('sh', ['backup-config.sh'], { cwd: directory, encoding: 'utf8' });
    assert.notEqual(incomplete.status, 0);
    assert.match(incomplete.stderr, /mobile-composer\.js/);
    assert.deepEqual(await fs.readdir(backups), [name]);
    await fs.writeFile(path.join(directory, 'mobile-composer.js'), 'restored');
    await fs.symlink('unrelated-private-file', path.join(directory, 'compose.entry.yaml'));
    assert.equal(spawnSync('sh', ['backup-config.sh'], { cwd: directory }).status, 1);
});
