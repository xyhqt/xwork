const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

test('local server serves all entry routes and denies private files and writes', async t => {
    const { startServer } = await import('../scripts/dev.js');
    const site = await startServer({ port: 0 });
    t.after(() => site.close());
    for (const route of ['/', '/admin/', '/chat-lite/']) {
        const response = await fetch(site.url + route);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.match(await response.text(), /<script src="\/__xwork_dev\/client.js"><\/script>/);
    }
    const script = await fetch(site.url + '/admin/lite.js?v=old');
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-type'), /javascript/);
    assert.equal((await fetch(site.url + '/admin', { redirect: 'manual' })).headers.get('location'), '/admin/');
    const head = await fetch(site.url + '/', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    for (const route of ['/admin/ai.js', '/chat-authorize', '/chat-authorize?authorization_id=expired123', '/chat-authorize.html', '/chat-authorize.js', '/.git', '/.git/config', '/.env', '/package.json', '/scripts/dev.js', '/deploy/librechat-r4s/.env.example', '/%2e%2e/package.json']) {
        assert.equal((await fetch(site.url + route)).status, 404, route);
    }
    assert.equal((await fetch(site.url + '/%ZZ')).status, 400);
    assert.equal((await fetch(site.url + '/', { method: 'POST' })).status, 405);
});

test('saving HTML, classic JavaScript and CSS broadcasts reload, including atomic saves', async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xwork-dev-test-'));
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    await fs.writeFile(path.join(directory, 'index.html'), '<body>before</body>');
    await fs.writeFile(path.join(directory, 'tools.js'), '// before');
    await fs.writeFile(path.join(directory, 'navigation.css'), 'body {}');
    const { startServer } = await import('../scripts/dev.js');
    const site = await startServer({ directory, port: 0 });
    t.after(() => site.close());
    const response = await fetch(site.url + '/__xwork_dev/events', { signal: AbortSignal.timeout(10000) });
    const reader = response.body.getReader();
    t.after(() => reader.cancel());
    const initial = new TextDecoder().decode((await reader.read()).value);
    assert.match(initial, /data: \d+/);
    for (const file of ['index.html', 'tools.js', 'navigation.css']) {
        const temporary = path.join(directory, file + '.tmp');
        await fs.writeFile(temporary, file.endsWith('.html') ? '<body>after</body>' : '/* after */');
        await fs.rename(temporary, path.join(directory, file));
        const update = new TextDecoder().decode((await reader.read()).value);
        assert.match(update, /data: \d+/);
        assert.notEqual(update.match(/data: (\d+)/)[1], initial.match(/data: (\d+)/)[1]);
    }
});

test('production build preserves every local entry asset and excludes development tools', async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xwork-build-test-'));
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    const { buildSite } = await import('../scripts/build.js');
    await buildSite(directory);
    const manifest = JSON.parse(await fs.readFile(path.join(directory, 'asset-manifest.json'), 'utf8'));
    const { createHash } = require('node:crypto');
    for (const file of ['index.html', 'admin/index.html', 'chat-lite/index.html','404.html']) {
        const html = await fs.readFile(path.join(directory, file), 'utf8');
        assert.doesNotMatch(html, /__xwork_dev/);
        for (const match of html.matchAll(/\b(?:src|href)=(['"])([^'"]+)\1/g)) {
            const url = match[2];
            if (/^(?:[a-z]+:|\/\/|#)/i.test(url) || !/\.(js|css)(?:\?|$)/.test(url)) continue;
            const [asset, query] = url.split('?');
            const relative = path.posix.normalize(asset.startsWith('/') ? asset.slice(1) : path.posix.join(path.posix.dirname(file), asset));
            const digest = createHash('sha256').update(await fs.readFile(path.join(directory, relative))).digest('hex').slice(0, 16);
            assert.equal(query, `v=${digest}`, `${file}: ${asset}`);
            assert.equal(manifest[relative], digest);
        }
    }
    for (const file of ['admin/ops.js','admin/lite.js','chat-lite/documents.js','vendor/chat/pdf.worker.min.mjs','vendor/chat/cmaps/UniGB-UTF16-H.bcmap','vendor/fontawesome-4.7.0.woff2']) await fs.access(path.join(directory,file));
    for (const file of ['admin/ai.js', 'chat-authorize.html', 'chat-authorize.js', '.git', '.env', 'deploy', 'scripts', 'tests', 'node_modules', 'package.json', 'AGENTS.md']) {
        await assert.rejects(fs.access(path.join(directory, file)));
    }
    const { startServer } = await import('../scripts/dev.js');
    const site = await startServer({ directory, liveReload: false, port: 0 });
    t.after(() => site.close());
    assert.doesNotMatch(await (await fetch(site.url)).text(), /__xwork_dev/);
    assert.equal((await fetch(site.url + '/__xwork_dev/client.js')).status, 404);
    assert.equal((await fetch(site.url + '/asset-manifest.json')).status, 200);
});

test('Cloudflare rejects cached legacy authorization routes without forwarding parameters', async () => {
    for (const route of ['chat-authorize', 'chat-authorize.html', 'chat-authorize.js']) {
        const { onRequest } = await import('../functions/' + route + '.js');
        const response = await onRequest({ request: new Request('https://example.org/' + route + '?authorization_id=expired123') });
        assert.equal(response.status, 410);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.equal(response.headers.get('location'), null);
        assert.doesNotMatch(await response.text(), /expired123|<script|<form/i);
    }
});
