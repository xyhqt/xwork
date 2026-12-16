const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../../chat.js'),'utf8');
const target='https://chat.example/xwork/entry/continue?state='+'a'.repeat(32);
function client({fastEntry=true,getToken=async()=>'private-supabase-token',replyURL=target,request,origin='https://chat.example'}={}) {
 let user={id:'account-A'};const requests=[],navigations=[],events={},launchEvents={};
 const config={fastEntry,origin,entryURL:origin+'/xwork/entry',loginURL:origin+'/oauth/openid'};
 const launch={classList:{add(){},remove(){}},removeAttribute(name){delete this[name];},addEventListener(name,fn){launchEvents[name]=fn;}};
 const status={classList:{add(){},remove(){}}};
 const document={getElementById:id=>id==='chat-launch'?launch:status};
 const window={XworkAuth:{isSignedIn:()=>!!user,getUser:()=>user,getToken},XworkChatConnection:{configuration:()=>config},location:{assign:v=>navigations.push(v)},addEventListener:(name,fn)=>events[name]=fn};
 const fetch=async(url,options)=>{requests.push({url,options});return request?request():{ok:true,json:async()=>({entryURL:replyURL})};};
 vm.runInNewContext(source,{window,document,fetch,URL,AbortSignal});
 return{window,requests,navigations,events,launchEvents,setUser(v){user=v;}};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('entry verifies with an omitted-cookie POST and navigates without exposing the credential in a URL',async()=>{
 const c=client();assert.equal(c.window.XworkChat.open(),true);await tick();assert.equal(c.requests.length,1);
 const r=c.requests[0];assert.equal(r.options.method,'POST');assert.equal(r.options.credentials,'omit');
 assert.equal(r.options.headers.Authorization,'Bearer private-supabase-token');assert.ok(!r.url.includes('private-'));
 assert.equal(c.navigations[0],target);
});
test('the ngrok API request skips its browser interstitial without adding credentials to the navigation URL',async()=>{
 const origin='https://entry-test.ngrok-free.dev',replyURL=origin+'/xwork/entry/continue?state='+'a'.repeat(32);
 const c=client({origin,replyURL});c.window.XworkChat.open();await tick();
 assert.equal(c.requests[0].options.headers['ngrok-skip-browser-warning'],'1');assert.equal(c.navigations[0],replyURL);
});
test('rapid repeated clicks submit once; returning to Xwork permits another entry',async()=>{
 const c=client();c.window.XworkChat.open();c.window.XworkChat.open();await tick();c.window.XworkChat.open();await tick();
 assert.equal(c.requests.length,1);c.events.pageshow();c.window.XworkChat.open();await tick();assert.equal(c.requests.length,2);
});
test('logout or account switch during token retrieval cancels navigation',async()=>{
 for(const user of [null,{id:'account-B'}]){let resolve;const c=client({getToken:()=>new Promise(r=>resolve=r)});
 c.window.XworkChat.open();c.setUser(user);resolve('private-old-token');await tick();assert.equal(c.requests.length,0);assert.equal(c.navigations.length,0);}
});
test('switching accounts while server verification is pending cancels the old account handoff',async()=>{
 let resolve;const c=client({request:()=>new Promise(r=>resolve=r)});c.window.XworkChat.open();await tick();
 c.setUser({id:'account-B'});resolve({ok:true,json:async()=>({entryURL:target})});await tick();assert.equal(c.navigations.length,0);
});
test('disabled entry, request failures and foreign redirect targets retain normal authorization',async()=>{
 const c=client({fastEntry:false});c.window.XworkChat.open();assert.equal(c.navigations[0],'https://chat.example/oauth/openid');
 for(const options of [{getToken:async()=>{throw Error('offline');}},{replyURL:'https://evil.example/xwork/entry/continue?state='+'a'.repeat(32)},{request:async()=>({ok:false})}]){
 const f=client(options);f.window.XworkChat.open();await tick();assert.equal(f.navigations[0],'https://chat.example/oauth/openid');}
});

test('choosing another tool cancels delayed entry navigation', async () => {
  let finish;
  const page = client({ request: () => new Promise(resolve => { finish = resolve; }) });
  page.window.XworkChat.open();
  await tick();
  page.window.XworkChat.cancel();
  finish({ ok: true, json: async () => ({ entryURL: target }) });
  await tick();
  assert.deepEqual(page.navigations, []);
});

test('only the matching production pair can use credentialed resume and the destination is fixed', async () => {
  for (const source of ['https://tools.xyh.com.de', 'https://xyhqt.github.io']) {
    const c = client({origin: 'https://chat.xyh.com.de', request: () => ({
      ok: true, json: async () => ({ resumed: true, entryURL: 'https://evil.example/' })
    })});
    c.window.location.origin = source;
    c.window.XworkChat.open();
    await tick();
    const direct = source === 'https://tools.xyh.com.de';
    assert.equal(c.requests[0].options.credentials, direct ? 'include' : 'omit');
    assert.equal(c.requests[0].url.endsWith('?resume=1'), direct);
    assert.deepEqual(c.navigations, ['https://chat.xyh.com.de' + (direct ? '/c/new' : '/oauth/openid')]);
  }
});
