// Run with Playwright and Chromium available: node --test tests/browser/chat-recovery.test.cjs
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const origin = 'https://xwork.test';
let browser;
before(async () => { browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined }); });
after(async () => { await browser?.close(); });

test('a failed Key replacement requires re-entry or explicit cancellation', async t => {
    const page = await browser.newPage();
    t.after(() => page.close());
    await page.route(origin + '/', route => route.fulfill({ contentType: 'text/html', body: '<div id="ai-root"></div>' }));
    await page.goto(origin);
    await page.addScriptTag({ content: read('deploy/librechat-r4s/legacy-admin.js') });
    await page.evaluate(async () => {
        const models = ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-5.4', 'gpt-5.4-mini'];
        const state = { users: [], version: 1, appliedVersion: 1, settings: { features: {},
            models: { order: models, default: models[0], enabled: models, providers: ['openAI'] } },
            keyStatus: Object.fromEntries(['openAI','anthropic','google','image','tavily'].map(key => [key, {}])) };
        window.saves = [];
        const ui = window.XworkAdminAI({ context: () => ({ ready: true, generation: 1 }),
            confirmChange: async () => true, notify() {}, accessFailure() {},
            api: async (route, input) => {
                if (route === 'ai') return state;
                window.saves.push(input.keys);
                if (window.saves.length % 2) throw new Error('Offline');
            },
        });
        await ui.open();
    });
    const save = page.getByRole('button', { name: '保存全站 AI 设置' });
    const key = page.getByLabel(/^OpenAI Key/);
    await page.getByRole('button', { name: '模型与 Key' }).click();
    await key.fill('fixture-first');
    await save.click();
    const cancel = page.getByRole('button', { name: '结束此次更换（OpenAI）' });
    await cancel.waitFor();
    assert.equal(await key.inputValue(), '');
    await save.click();
    assert.equal(await page.evaluate(() => saves.length), 1);
    await key.fill('fixture-second');
    await save.click();
    assert.deepEqual(await page.evaluate(() => saves[1]), { openAI: 'fixture-second' });
    await cancel.waitFor({ state: 'hidden' });
    await key.fill('fixture-third');
    await save.click();
    await cancel.click();
    await save.click();
    assert.deepEqual(await page.evaluate(() => saves[3]), {});
});

test('retry uses authenticated conversation history and updates only the failed image', async t => {
    const page = await browser.newPage();
    t.after(() => page.close());
    const img = 'https://storage.test/images/example.png?X-Amz-Signature=';
    const asset = '/assets/http-client.fixture.js';
    const template = '<html><head><meta charset="utf-8"><base href="/"><link rel="modulepreload" href=".' + asset + '"></head><body><div id="root">' +
        '<div style="height:700px"></div><textarea></textarea><p id="reply">正在回复</p><img id="history" width="32" height="32" src="' +
        img + 'expired"><div style="height:1600px"></div></div></body></html>';
    const overlay = read('deploy/librechat-r4s/sidebar-layout.js');
    let html;
    vm.runInNewContext(read('deploy/librechat-r4s/prepare-sidebar.cjs'), {
        process: { argv: ['node', 'a'.repeat(64)], stdout: { write: value => { html = value; } } },
        require: name => name === 'node:fs' ? { readFileSync: file => file === 0 ? overlay : template } : { version: 'v0.8.9' },
    });
    let reads = 0, documents = 0;
    await page.route(origin + '/c/example', route => {
        documents++;
        return route.fulfill({ contentType: 'text/html', body: html });
    });
    await page.route(origin + asset, route => route.fulfill({
        contentType: 'text/javascript', body: fs.readFileSync(path.join(path.dirname(require.resolve('axios/package.json')), 'dist/esm/axios.min.js')),
    }));
    await page.route(origin + '/api/messages/example?toolPreviews=1', route => {
        assert.equal(route.request().headers().authorization, 'Bearer fixture');
        reads++;
        return route.fulfill({ json: [{ attachments: [
            { filepath: 'https://other.test/images/example.png?X-Amz-Signature=wrong' },
            { filepath: img + 'renewed' },
        ] }] });
    });
    await page.route(img + '*', route => route.request().url().endsWith('renewed')
        ? route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>' })
        : route.abort());
    await page.goto(origin + '/c/example');
    await page.evaluate(async asset => {
        const client = Object.values(await import(asset)).find(value => value?.interceptors);
        client.defaults.headers.common.Authorization = 'Bearer fixture';
        window.progress = setInterval(() => { document.querySelector('#reply').textContent += '.'; }, 20);
    }, asset);
    await page.locator('textarea').fill('未发送的草稿');
    await page.evaluate(() => scrollTo(0, 500));
    const scroll = await page.evaluate(() => scrollY);
    await page.getByRole('button', { name: '重新加载图片' }).click();
    await page.waitForFunction(() => document.querySelector('#history').naturalWidth > 0);
    const progress = await page.locator('#reply').textContent();
    await page.waitForFunction(prev => document.querySelector('#reply').textContent.length > prev.length, progress);
    assert.equal(await page.locator('textarea').inputValue(), '未发送的草稿');
    assert.equal(await page.evaluate(() => scrollY), scroll);
    assert.equal(reads, 1);
    assert.equal(documents, 1);
});
