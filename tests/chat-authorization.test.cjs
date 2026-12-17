const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const script = fs.readFileSync(require.resolve('../chat-authorize.js'), 'utf8');

function authorization(search = '?authorization_id=test-request', failure) {
    const nodes = new Map(), navigations = [];
    const node = id => {
        if (!nodes.has(id)) nodes.set(id, { classList: { toggle() {} }, addEventListener() {} });
        return nodes.get(id);
    };
    let change, finish, submissions = 0, id = 'A';
    const getUser = () => ({ id });
    let reads = 0, expired = 0;
    const result = (stage, success) => failure?.stage === stage ? { error: { status: failure.status } } : success;
    const sdk = { auth: { getUser: async () => result(++reads === 1 ? 'initial' : 'current', { data: { user: getUser() } }), oauth: {
        getAuthorizationDetails: async () => result('details', { data: { authorization_id: 'test-request' } }),
        approveAuthorization() { submissions++; if (failure?.stage === 'approve') return result('approve'); return new Promise(resolve => { finish = resolve; }); },
    } } };
    const window = {
        XworkAuth: { getClient: async () => sdk, getUser, isSignedIn: () => true, expire: async () => { expired++; } },
        XworkChatConnection: { configuration: () => ({}), authorization() {}, callbackURL: value => value },
        addEventListener(name, fn) { change = fn; },
    };
    vm.runInNewContext(script, {
        window, document: { getElementById: node }, location: { search, replace: url => navigations.push(url) },
        URLSearchParams, setTimeout,
    });
    return { node, navigations, get expired() { return expired; }, get submissions() { return submissions; },
        change(value) { id = value; change(); }, finish() { finish({ data: { redirect_url: '/callback' } }); } };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('routine auth refresh preserves an approval already in flight', async () => {
    const page = authorization();
    await tick();
    page.change('A');
    page.finish();
    await tick();
    assert.equal(page.submissions, 1);
    assert.deepEqual(page.navigations, ['/callback']);
});

test('account switch invalidates pending approval before its response can navigate', async () => {
    const page = authorization();
    await tick();
    page.change('B');
    page.finish();
    await tick();
    assert.equal(page.submissions, 1);
    assert.deepEqual(page.navigations, []);
    assert.equal(page.node('chat-authorization-back').hidden, false);
});

test('a malformed authorization link offers a return to Xwork', () => {
    const page = authorization('?authorization_id=x');
    assert.equal(page.node('chat-authorization-back').hidden, false);
    assert.equal(page.node('chat-authorization-retry').hidden, true);
    assert.equal(page.submissions, 0);
});

test('expired sessions at every authorization step offer login; transient errors offer retry', async () => {
    for (const stage of ['initial', 'details', 'current', 'approve']) {
        for (const status of [401, 503]) {
            const page = authorization(undefined, { stage, status });
            await tick();
            assert.equal(page.node(status === 401 ? 'chat-authorization-login' : 'chat-authorization-retry').hidden, false);
            assert.equal(page.expired, status === 401 ? 1 : 0);
            assert.deepEqual(page.navigations, []);
        }
    }
    const invalid = authorization(undefined, { stage: 'details', status: 410 });
    await tick();
    assert.equal(invalid.node('chat-authorization-back').hidden, false);
});
