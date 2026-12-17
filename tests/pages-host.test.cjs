const { test } = require('node:test');
const assert = require('node:assert/strict');

for (const host of ['XYH-XWORK-TOOLS.pages.dev', '92bb3ff7.xyh-xwork-tools.pages.dev',
    'feature-one.xyh-xwork-tools.pages.dev', 'preview.xyh-xwork-tools.pages.dev.']) {
    test(`deny pages and assets on ${host} even with forwarded headers`, async () => {
        const { onRequest } = await import('../functions/_middleware.js');
        for (const path of ['/', '/admin/', '/chat-lite/', '/chat-authorize?authorization_id=sample', '/image-config.js']) {
            for (const method of ['GET', 'HEAD', 'POST']) {
                const request = new Request('https://' + host + path, {
                    method, headers: { 'X-Forwarded-Host': 'tools.xyh.com.de' },
                });
                const response = await onRequest({ request, next: () => assert.fail('unexpected fallthrough') });
                assert.equal(response.status, 403);
                assert.equal(response.headers.get('Cache-Control'), 'no-store');
                assert.equal(response.headers.get('Location'), null);
                assert.equal(await response.text(), 'Forbidden');
            }
        }
    });
}

test('main site, unrelated hosts and local development keep their original responses', async () => {
    const { onRequest } = await import('../functions/_middleware.js');
    for (const host of ['tools.xyh.com.de', 'not-xyh-xwork-tools.pages.dev', 'xyh-xwork-tools.pages.dev.example.org', 'localhost:8788']) {
        for (const path of ['/', '/admin/', '/chat-lite/', '/image-config.js', '/chat-authorize']) {
            const request = new Request('https://' + host + path, {
                headers: { 'X-Forwarded-Host': 'xyh-xwork-tools.pages.dev' },
            });
            const original = new Response(null, { status: path === '/chat-authorize' ? 410 : 200 });
            assert.equal(await onRequest({ request, next: () => original }), original);
        }
    }
});
