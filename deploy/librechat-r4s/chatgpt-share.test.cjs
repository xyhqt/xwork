const test = require('node:test');
const assert = require('node:assert/strict');
const { readConversation, mountPreview } = require('./chatgpt-share.cjs');

const id = '11111111-1111-4111-8111-111111111111';
function documentFor(messages) {
    const conversation = { title: 'Example', sharedContent: { canonicalPath: '/share/' + id }, messages };
    return '<script type="application/json" id="__WEB_MOBILE_DATA__">' +
        JSON.stringify({conversation}) + '</script>';
}
test('only explicit shared user and assistant turns are copied in order', () => {
    const source = documentFor([{ role: 'system', content: 'metadata' },
        { role: 'user', content: 'Question' }, { role: 'assistant', content: 'Answer', renderedHtml: '<b>ignore</b>' },
        { role: 'user', content: '', maskedUploads: ['unavailable'] }]);
    const { messages } = readConversation(source, id);
    assert.deepEqual(messages.map(m => m.text), ['Question', 'Answer', '〔附件未导入〕']);
    assert.equal(messages[1].parentMessageId, messages[0].messageId);
    assert.equal(messages[2].parentMessageId, messages[1].messageId);
    assert.deepEqual(messages.map(m => m.isCreatedByUser), [true, false, true]);
    assert.throws(() => readConversation(source, 'other-id'));
});
test('rejects inaccessible, empty and unreadable transcripts', () => {
    for (const page of ['<title>Check out this chat</title>', documentFor([]),
        documentFor([{role:'assistant',content:{}}])]) assert.throws(() => readConversation(page, id));
});
test('the preview route installs once after native authentication and reuses import limits', () => {
    const original = 'router.use(requireJwtAuth);\nconst { importIpLimiter, importUserLimiter } = createImportLimiters();';
    const mounted = mountPreview(original);
    assert.equal(mountPreview(mounted), mounted);
    assert.ok(mounted.includes("router.post('/chatgpt/preview', importIpLimiter, importUserLimiter,"));
    assert.throws(() => mountPreview('const router = express.Router();'));
});
