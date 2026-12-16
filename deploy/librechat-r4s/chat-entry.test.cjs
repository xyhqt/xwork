const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createEntryHandlers, createSessionMatcher, PROOF_TTL } = require('./chat-entry.cjs');
const fs = require('node:fs'), vm = require('node:vm');
const config = { origin: 'https://xwork.example', chatOrigin: 'https://chat.example' };
const subjectA = '11111111-1111-4111-8111-111111111111', subjectB = '22222222-2222-4222-8222-222222222222';
function response() {
  return { headers: {}, cookies: {}, cleared: [], statusCode: 200,
    set(key, value) { Object.assign(this.headers, typeof key === 'object' ? key : { [key]: value }); return this; },
    status(code) { this.statusCode = code; return this; }, send(body) { this.body = body; return this; },
    json(body) { this.body = body; return this; },
    type(value) { this.headers['Content-Type']=value;return this; },
    redirect(code, url) { this.statusCode = code; this.location = url; return this; } };
}
function setup(overrides = {}) {
  let now = 100000, verified = 0;
  const handlers = createEntryHandlers(config, {
    now: () => now,
    async verifyIdentity(token) { verified++; return token === 'supabase-A' ? { id: subjectA } : token === 'supabase-B' ? { id: subjectB } : null; },
    async matchesSession(sub, cookies) { return cookies.refreshToken === 'chat-' + sub; },
    clearAuthCookies(res) { res.authCleared = true; }, ...overrides,
  });
  const request = (token, origin) => ({ get: key => key === 'origin' ? origin : key === 'authorization' ? 'Bearer '+token : undefined });
  const prepare = async (token = 'supabase-A', origin = config.origin) => {
    const res = response(); await handlers.prepare(request(token, origin), res); return res;
  };
  const resume = async (prepared, token = 'chat-' + subjectA, overrideState) => {
    const res = response(), state = overrideState || new URL(prepared.body.entryURL).searchParams.get('state');
    await handlers.continue({ query: { state }, cookies: { refreshToken: token,token_provider:'librechat' } }, res); return res;
  };
  return { handlers, prepare, resume, request, advance(ms) { now += ms; }, verified: () => verified };
}
test('verified same-account session resumes without issuing authentication credentials', async () => {
  const s = setup(), prepared = await s.prepare(), result = await s.resume(prepared);
  assert.equal(prepared.statusCode, 200); assert.equal(result.location, '/c/new');
  assert.equal(s.verified(), 1); assert.equal(result.authCleared, undefined);
  assert.deepEqual(Object.keys(result.cookies), []);
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.ok(!JSON.stringify(prepared).includes('supabase-A'));
  assert.ok(!prepared.body.entryURL.includes(subjectA));
  assert.equal(prepared.headers['Access-Control-Allow-Origin'], config.origin);
  assert.equal(prepared.headers['Access-Control-Allow-Credentials'], undefined);
});
test('switching to B with A chat cookies always uses full OIDC and clears browser auth', async () => {
  const s = setup(), result = await s.resume(await s.prepare('supabase-B'));
  assert.equal(result.location, '/oauth/openid'); assert.equal(result.authCleared, true);
});
test('a cross-site arrival without Strict cookies gets a nonce-protected same-origin relay before consuming the handoff',async()=>{
 const s=setup(),p=await s.prepare(),state=new URL(p.body.entryURL).searchParams.get('state'),relay=response();
 await s.handlers.continue({query:{state},cookies:{}},relay);
 assert.equal(relay.statusCode,200);assert.equal(relay.headers['Content-Type'],'html');
 assert.ok(relay.body.includes('location.replace('));assert.ok(relay.headers['Content-Security-Policy'].includes("script-src 'nonce-"));
 const verified=response();await s.handlers.verify({query:{state},cookies:{refreshToken:'chat-'+subjectA,token_provider:'librechat'}},verified);
 assert.equal(verified.location,'/c/new');
 const replay=response();await s.handlers.verify({query:{state},cookies:{refreshToken:'chat-'+subjectA}},replay);
 assert.equal(replay.location,'/oauth/openid');
});
test('simultaneous tabs have separate handoffs and each handoff can be consumed only once', async () => {
  const s = setup(), a = await s.prepare('supabase-A'), b = await s.prepare('supabase-B');
  assert.notEqual(a.body.entryURL, b.body.entryURL);
  assert.equal((await s.resume(a, 'chat-'+subjectB)).location, '/oauth/openid');
  assert.equal((await s.resume(b, 'chat-'+subjectB)).location, '/c/new');
  const replay = await s.resume(b, 'chat-'+subjectB);
  assert.equal(replay.location, '/oauth/openid');assert.equal(replay.authCleared, undefined);
});
test('foreign origins and missing or oversized bearer credentials cannot mint handoffs', async () => {
  const s = setup();
  for(const [token,origin] of [['supabase-A','https://evil.example'],['',config.origin],['x'.repeat(12001),config.origin]]) {
    const res=await s.prepare(token,origin);assert.ok(res.statusCode>=400);assert.equal(res.body?.entryURL,undefined);
  }
  assert.equal(s.verified(),0);
});
test('unknown and expired handoffs cannot reuse or clear an existing chat session', async () => {
  const s=setup(),p=await s.prepare();s.advance(PROOF_TTL+1);
  const expired=await s.resume(p);assert.equal(expired.location,'/oauth/openid');assert.equal(expired.authCleared,undefined);
  const forged=await s.resume(p,undefined,'f'.repeat(32));assert.equal(forged.location,'/oauth/openid');
});
test('invalid Supabase login and unavailable upstream/session lookup fail to normal login', async () => {
  assert.equal((await setup().prepare('forged')).statusCode,401);
  assert.equal((await setup({verifyIdentity:async()=>{throw Error('offline');}}).prepare()).statusCode,503);
  const s=setup({matchesSession:async()=>{throw Error('database offline');}});
  assert.equal((await s.resume(await s.prepare())).location,'/oauth/openid');
});
test('cross-origin preflight permits only the configured Xwork origin and bearer header', () => {
  const s=setup(),res=response();s.handlers.options(s.request('',config.origin),res);
  assert.equal(res.statusCode,204);assert.equal(res.headers['Access-Control-Allow-Origin'],config.origin);
  assert.equal(res.headers['Access-Control-Allow-Headers'],'Authorization, ngrok-skip-browser-warning');
  const bad=response();s.handlers.options(s.request('','https://evil.example'),bad);assert.equal(bad.statusCode,403);
});
test('unconsumed handoffs are bounded and expire without persistent records', async () => {
  const s=setup();for(let i=0;i<512;i++)assert.equal((await s.prepare()).statusCode,200);
  assert.equal((await s.prepare()).statusCode,503);s.advance(PROOF_TTL+1);assert.equal((await s.prepare()).statusCode,200);
});
function matcher(overrides = {}) {
  return createSessionMatcher({ issuer: 'https://auth.example/auth/v1', now: () => 1000,
    verifyRefreshToken: () => ({ id: 'a'.repeat(24), iat: 1 }),
    getUser: async () => ({ provider: 'openid', openidId: subjectA }),
    findSession: async () => ({ expiration: new Date(2000) }),
    isTokenRetired: () => false, requiresEnrollment: () => false, ...overrides });
}
const cookies = { token_provider: 'librechat', refreshToken: 'signed-native-refresh' };
test('native session matcher requires a live session belonging to the verified Supabase account', async () => {
  assert.equal(await matcher()(subjectA, cookies), true);assert.equal(await matcher()(subjectB, cookies), false);
  assert.equal(await matcher({ findSession: async () => null })(subjectA, cookies), false);
  assert.equal(await matcher({ findSession: async () => ({ expiration: new Date(999) }) })(subjectA, cookies), false);
  assert.equal(await matcher()(subjectA, { ...cookies, token_provider: 'openid' }), false);
});
test('retired credentials, required MFA, deletion fences, missing users and other tenants require OIDC', async () => {
  for (const change of [{ isTokenRetired: () => true }, { requiresEnrollment: () => true },
    { getUser: async () => null }, { getUser: async () => ({ provider: 'openid', openidId: subjectA, tenantId: 'another' }) },
    { getUser: async () => ({ provider: 'openid', openidId: subjectA, agentTriggerDeletionStartedAt: new Date() }) },
    { getUser: async () => ({ provider: 'openid', openidId: subjectA, openidIssuer: 'https://other.example' }) }]) {
    assert.equal(await matcher(change)(subjectA, cookies), false);
  }
  await assert.rejects(matcher({ verifyRefreshToken() { throw Error('bad signature'); } })(subjectA, cookies));
});

function prepareServer(source) {
  let output='';
  vm.runInNewContext(fs.readFileSync(__dirname+'/prepare-chat-entry.cjs','utf8'), {
    require: name=>{assert.equal(name,'node:fs');return{readFileSync:()=>source};},
    process:{stdout:{write:value=>{output+=value;}}},
  });
  return output;
}
test('server preparation retains the private image-admin hook and is idempotent',()=>{
  const source="const app = express();\nrequire('./routes/xwork-admin-images.cjs').mount(app);\n// native routes";
  const result=prepareServer(source);assert.ok(result.includes("xwork-admin-images.cjs"));
  assert.equal(result.split("xwork-entry.cjs").length,2);assert.equal(prepareServer(result),result);
});
test('an unsupported server layout is rejected before deployment files can change',()=>{
  assert.throws(()=>prepareServer('const app = anotherFramework();'),/Unsupported/);
});

test('a rate-limited identity provider is reported separately from rejected credentials', async () => {
  const events = [];
  const s = setup({
    verifyIdentity: async () => { throw Object.assign(new Error('Busy'), { status: 429 }); },
    onResult: mode => events.push(mode),
  });
  assert.equal((await s.prepare()).statusCode, 429);
  assert.deepEqual(events, ['identity_rate_limited']);
});

test('the second Xwork origin is exact, and does not skip identity validation', async () => {
  const tools = 'https://tools.xyh.com.de';
  const handlers = createEntryHandlers({ ...config, additionalOrigins: [tools] }, {
    verifyIdentity: async () => null
  });
  const request = origin => ({ get: key => key === 'origin' ? origin : 'Bearer invalid' });
  for (const origin of [tools, config.origin]) {
    const res = response();
    handlers.options(request(origin), res);
    assert.equal(res.statusCode, 204);
    assert.equal(res.headers['Access-Control-Allow-Origin'], origin);
    assert.equal(res.headers.Vary, 'Origin');
    await handlers.prepare(request(origin), res);
    assert.equal(res.statusCode, 401);
  }
  for (const origin of [undefined, 'null', tools + '.example.org', 'http://tools.xyh.com.de']) {
    const res = response();
    handlers.options(request(origin), res);
    assert.equal(res.statusCode, 403);
    assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
  }
});

test('direct entry requires both a verified identity and its matching session on the exact first-party origin', async () => {
  const origin = 'https://tools.xyh.com.de';
  const handlers = createEntryHandlers({ origin: config.origin, additionalOrigins: [origin], chatOrigin: 'https://chat.xyh.com.de' }, {
    verifyIdentity: async token => token === 'verified' ? { id: subjectA } : null,
    matchesSession: async (id, session) => session.refreshToken === id
  });
  const request = (from, token, refreshToken) => ({
    query: { resume: '1' }, cookies: { token_provider: 'librechat', refreshToken },
    get: key => key === 'origin' ? from : 'Bearer ' + token
  });
  for (const from of [origin, config.origin, 'https://tools.xyh.com.de.example.org']) {
    const req = request(from, 'verified', subjectA);
    const preflight = response(), res = response();
    handlers.options(req, preflight);
    await handlers.prepare(req, res);
    assert.equal(preflight.headers['Access-Control-Allow-Credentials'], from === origin ? 'true' : undefined);
    if (from === origin) assert.deepEqual(res.body, { resumed: true });
    else if (from === config.origin) assert.ok(res.body.entryURL);
    else assert.equal(res.statusCode, 403);
  }
  for (const refresh of [undefined, subjectB]) {
    const res = response();
    await handlers.prepare(request(origin, 'verified', refresh), res);
    assert.ok(res.body.entryURL && !res.body.resumed);
  }
  const bad = response();
  await handlers.prepare(request(origin, 'bad', subjectA), bad);
  assert.equal(bad.statusCode, 401);
});
