const { test, before, after } = require('node:test')
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
let browser
before(async () => {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || undefined,
  })
})
after(async () => browser.close())
async function fixture(t, initial = null) {
  const context = await browser.newContext()
  const p = await context.newPage()
  p.setDefaultTimeout(4500)
  const mock = {
    rows: new Map(),
    fail: false,
    wait: null,
    read: 0,
    posts: 0,
    chat: 0,
    errs: [],
  }
  t.after(async () => {
    await context.close()
    assert.deepEqual(mock.errs, [])
  })
  p.on('pageerror', (e) => mock.errs.push(e.message))
  p.on('dialog', (d) => d.accept())
  await context.route('**/*', async (r) => {
    const req = r.request(),
      u = new URL(req.url()),
      method = req.method()
    if (u.hostname === 'wkwnfzspbwvjieqojhhg.supabase.co') {
      const rpc=u.pathname==='/rest/v1/rpc/xwork_append_history'
      if(!rpc)assert.equal(u.pathname, '/rest/v1/xwork_chat_history')
      if (mock.fail) return r.abort()
      const headers = {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET,POST,PATCH',
        'access-control-allow-headers':
          'apikey,authorization,content-type,prefer',
      }
      if (method === 'OPTIONS') return r.fulfill({ status: 204, headers })
      const result = (json, status = 200) =>
        r.fulfill({ json, status, headers })
      const owner = req.headers().authorization.split(' ')[1]
      const eq = (k) => u.searchParams.get(k)?.slice(3)
      const id = eq('id'),
        key = owner + '/' + id
      if (method === 'GET') {
        mock.read++
        if (mock.wait) await mock.wait
        const group = u.searchParams.get('id')?.startsWith('in.(')
          ? u.searchParams.get('id').slice(4, -1).split(',')
          : null
        const rows = [...mock.rows.values()].filter(
          (x) =>
            x.owner_id === owner &&
            (group ? group.includes(x.id) : !id || x.id === id),
        )
        return result(
          id ? rows : rows.map((x) => ({ id: x.id, version: x.version })),
        )
      }
      const body = req.postDataJSON()
      if(rpc){
        if(mock.noRPC)return result({},404)
        mock.delta=body
        mock.posts++
        const k=owner+'/'+body.p_id,prior=mock.rows.get(k)
        if(!prior||prior.removed||prior.version!==body.p_base||prior.messages.length!==body.p_count)return result([])
        mock.rows.set(k,{...prior,edited_ms:body.p_edited,version:body.p_next,pinned:body.p_pinned,messages:prior.messages.concat(body.p_tail)})
        return result([{version:body.p_next}])
      }
      mock.posts++
      if (mock.reject && !body.removed)
        return result({ code: '23514' }, mock.reject)
      if (method === 'POST') {
        assert.equal(owner, body.owner_id)
        if (mock.rows.has(owner + '/' + body.id)) return result({}, 409)
        mock.rows.set(owner + '/' + body.id, body)
      } else {
        const row = mock.rows.get(key)
        if (!row || row.version !== eq('version') || row.removed)
          return result([])
        mock.rows.set(key, { ...row, ...body })
      }
      if (mock.holdWrite) await mock.holdWrite
      return result([{ version: body.version }])
    }
    if (u.hostname !== 'xwork.test') return r.abort()
    if (u.pathname === '/image-config.js')
      return r.fulfill({
        contentType: 'text/javascript',
        body: "window.XWORK_AUTH={url:'https://wkwnfzspbwvjieqojhhg.supabase.co',publishableKey:'fake'}",
      })
    if (u.pathname === '/image-auth.js')
      return r.fulfill({
        contentType: 'text/javascript',
        body: `let uid=${JSON.stringify(initial)};window.XworkAuth={getUser:()=>uid?{id:uid}:null,getToken:async()=>uid};window.switchUser=v=>{uid=v;window.dispatchEvent(new Event('xwork-auth-change'))}`,
      })
    if (u.pathname === '/v2/chat/stream') {
      mock.chat++
      if (mock.holdReply) await mock.holdReply
      return r.fulfill({
        contentType: 'application/x-ndjson',
        body: '{"type":"accepted","prep":5}\n' +
          JSON.stringify({ type: 'delta', text: mock.reply || 'OK', first: 1 }) +
          '\n{"type":"done"}\n',
      })
    }
    if (!['/', '/chat.css', '/chat.js', '/history.js'].includes(u.pathname))
      return r.abort()
    return r.fulfill({
      path: path.join(
        __dirname,
        '../../chat-lite',
        u.pathname === '/' ? 'index.html' : path.basename(u.pathname),
      ),
    })
  })
  const send = async (q) => {
    await p.fill('#input', q)
    await p.click('#send')
    await p.getByText(/首字显示约/).waitFor()
    await p.locator('#thread article').last().getByText(/OK/).waitFor()
  }
  const login = (id) => p.evaluate((id) => window.switchUser(id), id)
  const synced = () => p.getByText('云端已同步').waitFor()
  await p.goto('https://xwork.test/')
  return { p, mock, send, login, synced }
}
test('local persistence, temporary exclusion and login partitions', async (t) => {
  const { p, send, mock, login, synced } = await fixture(t)
  await send('本机测试')
  await p.locator('#books').getByText('本机测试').waitFor()
  await p.reload()
  await p.locator('#books').getByText('本机测试').click()
  assert.equal(await p.locator('article').count(), 2)
  await p.click('#temp')
  await send('临时测试')
  assert.equal(await p.locator('#books div').count(), 1)
  await login('A')
  await synced()
  assert.equal(mock.posts, 0)
  assert.equal(await p.locator('#books div').count(), 0)
  await send('账号甲')
  await synced()
  await login('B')
  await synced()
  assert.equal(await p.locator('#books div').count(), 0)
  assert.equal(await p.locator('article').count(), 0)
  await login('A')
  await synced()
  await p.locator('#books').getByText('账号甲').waitFor()
  assert.equal(mock.rows.size, 1)
})
test('stalled cloud read cannot block model or local save, reconnect and propagate deletion', async (t) => {
  const { p, mock, send, synced } = await fixture(t, 'A')
  let release
  mock.wait = new Promise((r) => (release = r))
  await p.getByText('正在同步…').waitFor()
  const start = Date.now()
  await send('慢网')
  await p.locator('#books').getByText('慢网').waitFor()
  t.diagnostic(
    'cloud still pending, first render and local save ' +
      (Date.now() - start) +
      ' ms',
  )
  assert.equal(mock.posts, 0)
  release()
  await synced()
  assert.equal(mock.rows.size, 1)
  mock.fail = true
  await p.click('#save')
  await p.getByText('同步暂停', { exact: false }).waitFor()
  await p.reload()
  await p.locator('#books').getByText('慢网').click()
  assert.equal(await p.locator('#save').getAttribute('aria-pressed'), 'true')
  mock.fail = false
  await p.evaluate(() => window.dispatchEvent(new Event('online')))
  await synced()
  assert.ok([...mock.rows.values()][0].pinned)
  await p.click('.del')
  await synced()
  const row = [...mock.rows.values()][0]
  assert.equal(row.removed, true)
  assert.deepEqual(row.messages, [])
  assert.equal(mock.chat, 1)
})
test('remote pull, divergent edits fork and stale copies cannot resurrect deletion', async (t) => {
  const { p, mock, send, synced } = await fixture(t, 'A')
  const id = crypto.randomUUID()
  const row = {
    owner_id: 'A',
    id,
    version: crypto.randomUUID(),
    messages: [
      ['我', '远程'],
      ['gpt-6.2-sol', 'OK'],
    ],
    removed: false,
    pinned: false,
    edited_ms: 100,
  }
  mock.rows.set('A/' + id, row)
  await synced()
  await p.locator('#books').getByText('远程').click()
  mock.rows.set('A/' + id, {
    ...row,
    version: crypto.randomUUID(),
    messages: [['我', '其他设备']],
  })
  await send('此处继续')
  await synced()
  assert.equal(mock.rows.size, 2)
  assert.equal(
    [...mock.rows.values()].filter((r) => r.messages.length === 4).length,
    1,
  )
  await p.locator('#books').getByText('其他设备').click()
  mock.rows.set('A/' + id, {
    ...row,
    version: crypto.randomUUID(),
    messages: [],
    removed: true,
  })
  await p.click('#save')
  await synced()
  assert.equal(await p.locator('#books div').count(), 1)
  assert.equal(await p.locator('article').count(), 0)
  assert.equal(mock.rows.size, 2)
})

test('over-limit UTF-8 history stays local without blocking other uploads or downloads', async (t) => {
  const { p, mock, send, synced } = await fixture(t, 'A')
  mock.reply = '中'.repeat(350000) + 'OK'
  mock.reject=413
  await send('长对话')
  await p.getByText('仅本机 · 长对话').waitFor()
  assert.equal(mock.posts, 1)
  mock.reject=0
  mock.posts=0
  mock.reply = 'OK'
  const id = crypto.randomUUID()
  mock.rows.set('A/' + id, {
    id, owner_id: 'A', version: crypto.randomUUID(), edited_ms: 123,
    messages: [['我', '远程对话']], removed: false, pinned: false,
  })
  await p.click('#new')
  await send('普通对话')
  await p.locator('#books').getByText('远程对话').waitFor()
  assert.equal(mock.posts, 1)
  assert.ok([...mock.rows.values()].some(row => row.messages[0][1] === '普通对话'))
  mock.reject=413
  await p.reload()
  await p.getByText('仅本机 · 长对话').waitFor()
  mock.reject=0
  mock.posts=1
  await p.getByLabel('删除对话 仅本机 · 长对话').click()
  await synced()
  assert.equal(mock.posts, 2)
  assert.ok([...mock.rows.values()].some(row => row.removed && !row.messages.length))
})

test('server-side size rejection is isolated to that version', async (t) => {
  const { p, mock, send } = await fixture(t, 'A')
  mock.reject = 400
  await send('超出云端限制')
  await p.getByText('仅本机 · 超出云端限制').waitFor()
  mock.reject = 0
  await p.click('#new')
  await send('下一条')
  await p.getByText('1 段对话超限，仅存本机').waitFor()
  assert.equal(mock.posts, 2)
  assert.equal([...mock.rows.values()][0].messages[0][1], '下一条')
})

async function openTwoTabs(t) {
  const ctx = await fixture(t, 'A')
  await ctx.synced()
  await ctx.send('共同起点')
  await ctx.synced()
  const second = await ctx.p.context().newPage()
  second.setDefaultTimeout(5000)
  second.on('pageerror', e => ctx.mock.errs.push(e.message))
  await second.goto(ctx.p.url())
  await second.getByText('云端已同步').waitFor()
  await second.locator('#books span').first().click()
  return { ...ctx, second }
}

test('a second tab reads the displayed revision and never overwrites a synced turn', async t => {
  const { second, mock, send, synced } = await openTwoTabs(t)
  await second.fill('#input', '乙草稿')
  await send('甲消息')
  await synced()
  await second.click('#sync')
  await second.locator('#thread').getByText('甲消息').waitFor()
  assert.equal(await second.inputValue('#input'), '乙草稿')
  await second.click('#send')
  await second.locator('#send:enabled').waitFor()
  await second.getByText('云端已同步').waitFor()
  assert.equal(mock.rows.size, 1)
  assert.deepEqual([...mock.rows.values()][0].messages.filter(m => m[0] === '我').map(m => m[1]),
    ['共同起点', '甲消息', '乙草稿'])
})

test('a deletion in another tab detaches the editor and preserves its new draft', async t => {
  const { p, second, mock, synced } = await openTwoTabs(t)
  await second.fill('#input', '乙草稿')
  await p.click('.del')
  await synced()
  await second.locator('#thread').waitFor({ state: 'hidden' })
  assert.equal(await second.inputValue('#input'), '乙草稿')
  await second.click('#send')
  await second.locator('#send:enabled').waitFor()
  await second.getByText('云端已同步').waitFor()
  const rows = [...mock.rows.values()]
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.find(r => r.removed).messages, [])
  assert.deepEqual(rows.find(r => !r.removed).messages.map(m => m[1]), ['乙草稿', 'OK'])
})

test('delete while the other tab is receiving a reply saves only the new messages', async t => {
  const { p, second, mock, synced } = await openTwoTabs(t)
  let release
  mock.holdReply = new Promise(r => { release = r })
  await second.fill('#input', '保留我')
  await second.click('#send')
  await second.locator('#stop').waitFor()
  await p.click('.del')
  await synced()
  release()
  await second.locator('#send:enabled').waitFor()
  await second.locator('#books span').filter({ hasText: '保留我' }).waitFor()
  await second.getByText('云端已同步').waitFor()
  const active = [...mock.rows.values()].filter(r => !r.removed)
  assert.deepEqual(active.map(r => r.messages.map(m => m[1])), [['保留我', 'OK']])
})

test('late write acknowledgement during the next reply does not fork the conversation', async t => {
  const { p, mock, synced, send } = await fixture(t, 'A')
  await synced()
  let ack, reply
  mock.holdWrite = new Promise(r => { ack = r })
  const write = p.waitForRequest(req => req.method() === 'POST' && req.url().includes('rest/v1'))
  await send('第一条')
  await write
  mock.holdReply = new Promise(r => { reply = r })
  await p.fill('#input', '第二条')
  await p.click('#send')
  await p.locator('#stop').waitFor()
  ack()
  await p.getByText(/待同步|同步暂停/).waitFor()
  reply()
  await p.locator('#send:enabled').waitFor()
  await synced()
  assert.equal(mock.rows.size, 1)
  assert.equal([...mock.rows.values()][0].messages.length, 4)
  assert.equal(await p.locator('#books span').count(), 1)
})

test('remote deletion keeps only offline additions across reload and pinning', async t => {
  const { p, send, mock, synced } = await fixture(t, 'A')
  await synced()
  await send('同步过的文字')
  await synced()
  const [key, old] = [...mock.rows][0]
  mock.fail = true
  await send('新消息')
  await send('新消息')
  await p.click('#save')
  await p.getByText(/同步暂停/).waitFor()
  await p.reload()
  await p.locator('#books span').click()
  mock.rows.set(key, { ...old, messages: [], removed: true, version: crypto.randomUUID() })
  mock.fail = false
  await p.click('#sync')
  await synced()
  const expected = ['新消息', 'OK', '新消息', 'OK']
  assert.deepEqual(mock.rows.get(key).messages, [])
  const active = [...mock.rows.values()].filter(r => !r.removed)
  assert.deepEqual(active.map(r => r.messages.map(m => m[1])), [expected])
  assert.equal(await p.locator('article').count(), 4)
  assert.doesNotMatch(await p.innerText('#thread'), /同步过/)
  await p.reload()
  await synced()
  assert.deepEqual(await p.locator('#books span').allTextContents(), ['新消息'])
})

test('failed local writes stay visible and retry in order before showing synced', async t => {
  const { p, send, mock, synced } = await fixture(t, 'A')
  await synced()
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name !== 'threads') return put.apply(this, args)
      this.transaction.abort()
    }
    window.restorePut = () => { IDBObjectStore.prototype.put = put }
  })
  await send('没有写入')
  await p.getByText(/本机写入失败/).waitFor()
  await p.click('#sync')
  await p.waitForTimeout(550)
  assert.match(await p.innerText('#sync'), /本机写入失败/)
  assert.equal(mock.posts, 0)
  await send('第二条')
  await p.getByText(/本机写入失败/).waitFor()
  await p.evaluate(() => window.restorePut())
  await p.click('#sync')
  await synced()
  assert.deepEqual([...mock.rows.values()].map(r => r.messages.map(m => m[1])),
    [['没有写入', 'OK', '第二条', 'OK']])
  await p.reload()
  await p.locator('#books span').click()
  assert.equal(await p.locator('article').count(), 4)
})

test('20 changed conversations load in two batches and unchanged ones need no detail requests', async (t) => {
  const { p, mock, login, synced } = await fixture(t)
  for (let i = 0; i < 20; i++) {
    const id = crypto.randomUUID()
    mock.rows.set('A/' + id, {
      owner_id: 'A',
      id,
      version: crypto.randomUUID(),
      edited_ms: Date.now() - i,
      removed: false,
      pinned: false,
      messages: [
        ['我', '对话' + i],
        ['gpt-test', '结果'],
      ],
    })
  }
  await login('A')
  await synced()
  assert.equal(mock.read, 3)
  assert.equal(await p.locator('#books .del').count(), 20)
  await p.click('#sync')
  await p.waitForRequest(
    (req) => req.method() === 'GET' && req.url().includes('/rest/v1/'),
  )
  await synced()
  assert.equal(mock.read, 4)
})

test('over one MiB syncs and subsequent turns upload only the suffix, with fallback for old schema',async t=>{
 const {p,mock,send,synced}=await fixture(t,'A')
 mock.reply='中'.repeat(350000)+'OK'
 await send('长会话');await synced()
 assert.equal(mock.rows.size,1)
 mock.reply='OK'
 await send('继续');await synced()
 assert.equal(mock.delta.p_count,2)
 assert.equal(mock.delta.p_tail.length,2)
 assert.equal(mock.delta.p_tail[0][1],'继续')
 assert.ok(JSON.stringify(mock.delta).length<500)
 mock.noRPC=true
 await send('回退');await synced()
 assert.equal([...mock.rows.values()][0].messages.length,6)
 await p.reload()
 await p.locator('#books').getByText('长会话').click()
 assert.equal(await p.locator('article').count(),6)
})
