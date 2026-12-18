const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const path = require('node:path')
const fs = require('node:fs')
const origin = 'https://tools.xyh.com.de'
const user = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'fixture@example.org',
}
let browser
before(
  async () =>
    (browser = await chromium.launch({
      channel: process.env.CHROME_CHANNEL || undefined,
    })),
)
after(async () => browser.close())
async function fixture(t, signed = true, options = {}) {
  const context = await browser.newContext(options)
  const page = await context.newPage()
  const state = { requests: [], errors: [], history: 0 }
  page.on('pageerror', (e) => state.errors.push(e.message))
  page.setDefaultTimeout(7000)
  t.after(async () => {
    await context.close()
    assert.deepEqual(state.errors, [])
  })
  if (signed)
    await context.addInitScript((user) => {
      localStorage.setItem(
        'xwork-auth-wkwnfzspbwvjieqojhhg.supabase.co',
        JSON.stringify({
          user,
          access_token: 'fixture',
          refresh_token: 'test',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          token_type: 'bearer',
        }),
      )
    }, user)
  const models = ['gpt-6.2-sol', 'gpt-5.4-mini']
  let settings = {
    billing:{daily:null,monthly:10,search:0,rates:{'gpt-6.2-sol':[2,0.1,10]},people:{}},
    daily:[{day:'2026-12-16',calls:2,micros:700,missing:0}],
    recent:[{day:'2026-12-16',uid:user.id,model:'gpt-6.2-sol',micros:700,source:'usage'}],
    costs:[{uid:user.id,model:'gpt-6.2-sol',today:1,calls:2,input:100,output:50,micros:700,images:0,searches:0,missing:0,estimated:0,pending:0}],
    enabled: true,
    users: [{ ...user, limit: null, enabled: true, used: 1 }],
    limit: null,
    version: 1,
    day: '2026-12-16',
    models,
    available: models,
    defaultModel: models[1],
    changes: [],
    used: 1,
  }
  await context.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      p = url.pathname
    if (url.protocol === 'blob:') return route.continue()
    if (url.origin === origin) {
      const file = path.join(
        __dirname,
        '../..',
        p,
        p.endsWith('/') ? 'index.html' : '',
      )
      return fs.existsSync(file) ? route.fulfill({ path: file }) : route.abort()
    }
    const headers = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers':
        'Content-Type,Authorization,apikey,prefer,X-Xwork-File,X-Xwork-Art,X-Xwork-Size',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    }
    const reply = (json) => route.fulfill({ json, headers })
    if (req.method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers })
    if (p.startsWith('/rest/v1/')) {
      state.history++
      return
    }
    if (p === '/api/admin/directory') return reply({users:state.directory || [{...user, registered:'2026-12-01T00:00:00Z',group:'VIP',confirmed:true}]})
    if (p === '/api/admin/account') {
      state.account=req.postDataJSON()
      return reply({ok:true})
    }
    if (p === '/api/admin/alerts' || p === '/api/admin/alerts/test') {
      if(req.method()==='POST')state.testMail=req.postDataJSON()
      return reply({ready:true,checked:Date.now(),recipient:'u***@example.org',active:[],lastTest:state.testMail?Date.now():null})
    }
    if(p==='/api/admin/openai-costs'){
      state.org=(state.org||0)+1
      return reply({configured:true,micros:state.actual,checkedAt:Date.now()})
    }
    if (p === '/api/admin/mail-usage') {
      if (state.mailError) return route.fulfill({ status: 503, headers, json: {} })
      const resetsAt = '2026-12-19T00:00:00Z'
      return reply({
        daily: { sent: 78, used: state.daily ?? 79, limit: 100, resetsAt },
        monthly: { sent: 90, used: state.monthly ?? 95, limit: 3000, resetsAt },
        checkedAt: Date.now(),
      })
    }
    if (p === '/api/admin/invite') {
      state.invite = req.postDataJSON()
      return reply({ ok: true })
    }
    if (p === '/api/admin/overview')
      return reply({
        user,
        settings: { userLimit: null, globalLimit: null },
        users: [],
        today: { day: '2026-12-16', used: 0 },
        audit: [],
        history: [],
        administrators: [],
        checkedAt: Date.now(),
        capabilities: { invite: true },
      })
    if (p === '/api/admin/me') return reply({ user, capabilities: {} })
    if (p === '/api/access') return reply({ allowed: true })
    if (url.hostname !== 'chat.xyh.com.de') return route.abort()
    state.requests.push(p)
    if (req.headers().authorization !== 'Bearer fixture')
      return route.fulfill({ status: 401, headers })
    if (p === '/v2/chat/upload') {
      await state.uploadHold
      if (state.uploadFail)
        return route.fulfill({
          status: 413,
          headers,
          json: { code: 'storage_full' },
        })
      const item = {
        id: req.headers()['x-xwork-art'] || crypto.randomUUID(),
        name: decodeURIComponent(req.headers()['x-xwork-file']),
        size:
          req.postDataBuffer()?.length ||
          Number(req.headers()['content-length']),
      }
      ;(state.files ??= []).push(item)
      return reply(item)
    }
    if (p === '/v2/chat/files') {
      const data = req.postDataJSON()
      if (data.agents) state.agents = data.agents
      return reply({ agents: state.agents || [], files: state.files || [] })
    }
    if (p === '/v2/chat/cancel') {
      state.cancel = req.postDataJSON().id
      return route.fulfill({ status: 204, headers })
    }
    if (p === '/v2/chat/config')
      return reply({ models, defaultModel: models[1] })
    if (p === '/v2/chat/admin/ops') {
      const action = req.method() === 'POST' ? req.postDataJSON() : null
      if (action) state.job = action
      return reply({
        alerts: state.alerts || [],
        memory: state.memory,
        latency: state.latency,
        total: 30475000000,
        free: state.alerts?.includes('disk') ? 1500000000 : 24630000000,
        pulse: Date.now(),
        failures: 0,
        snapshots: [{ name: 'snapshot-a', at: Date.now(), files: 2 }],
        success: { at: Date.now(), files: 2, uploaded: 1, expired: 0 },
        verified: { at: Date.now(), files: 2 },
        busy: action?.action,
      })
    }
    if (p === '/v2/chat/admin') {
      if (req.method() === 'POST') {
        if(req.postDataJSON().reconcile){
          const input=req.postDataJSON().reconcile
          if(input.amount!=null) state.statement={amount:input.amount,revision:1}
          return reply({rows:[{source:'usage',calls:2,tracked:1,cached:10,saved:19,micros:700,fee:0}],statement:state.statement})
        }
        if (req.postDataJSON().trendDays) {
          const days=req.postDataJSON().trendDays
          ;(state.trends??=[]).push(days)
          return reply({days,today:settings.day,active:1,daily:[{...settings.daily[0],tokens:150,active:1}],models:[{model:models[0],calls:2,micros:700}]})
        }
        if (req.postDataJSON().testProvider === 'openai') return reply({configured:true,status:200})
        state.saved = req.postDataJSON()
        settings = { ...settings, ...state.saved, version: 2 }
      }
      return reply(settings)
    }
    if (p === '/v2/chat/image') {
      state.lastForm = req.postDataBuffer().toString('latin1')
      if (state.imageConflict && !state.lastForm.includes(state.imageConflict))
        return route.fulfill({
          status: 409,
          headers,
          json: { code: 'image_busy', conflict: state.imageConflict },
        })
      await state.waitImage
      return route.fulfill({
        headers,
        contentType: 'application/x-ndjson',
        body:
          '{"type":"accepted"}\n\n' +
          JSON.stringify({ type: 'image', mime: 'image/png', b64: png }) +
          '\n',
      })
    }
    if (p === '/v2/chat/timing') {
      state.timing = req.postDataJSON()
      return route.fulfill({ status: 204, headers })
    }
    if (p === '/v2/chat/stream') {
      state.body = req.postDataJSON()
      if (state.hang) return
      if (state.conflict && state.body.replaces !== state.conflict)
        return route.fulfill({
          status: 409,
          headers,
          json: { code: 'busy', conflict: state.conflict },
        })
      return route.fulfill({
        headers,
        contentType: 'application/x-ndjson',
        body: [
          { type: 'accepted', prep: 1, timing: state.measure },
          ...(state.body.web
            ? [
                { type: 'searching' },
                {
                  type: 'sources',
                  items: [
                    { title: 'Example', url: 'https://example.org/' },
                    { title: 'bad', url: 'javascript:alert(1)' },
                  ],
                },
              ]
            : []),
          {
            type: 'delta',
            text: state.long ? '好'.repeat(11000) : state.answer || 'OK',
            first: 10,
          },
          ...(state.measure
            ? Array(300).fill({ type: 'delta', text: 'x' })
            : []),
          ...(state.long ? [{ type: 'error', code: 'output_limit' }] : []),
          { type: 'done' },
        ]
          .map((x) => JSON.stringify(x) + '\n')
          .join(''),
      })
    }
    return route.abort()
  })
  return { page, state }
}
test('main shortcut reuses persisted session with stalled sync and no legacy OAuth redirects', async (t) => {
  const { page, state } = await fixture(t)
  await page.goto(origin)
  await page.locator('#chat-launch').click()
  await page.waitForURL(origin + '/chat-lite/')
  await page.waitForFunction(
    () => document.querySelector('#model').value === 'gpt-5.4-mini',
  )
  await page.waitForTimeout(1200)
  assert.ok(state.history > 0)
  await page.fill('#input', 'test')
  await page.click('#send')
  await page.locator('#send:enabled').waitFor()
  assert.equal(state.body.model, 'gpt-5.4-mini')
  assert.deepEqual(state.requests, ['/v2/chat/config', '/v2/chat/stream'])
  assert.equal(await page.locator('#site-links').isVisible(), true)
  assert.deepEqual(await page.locator('#site-links a').allTextContents(), ['返回工具站'])
  assert.equal(await page.locator('link[rel=preconnect][crossorigin][href="https://chat.xyh.com.de"]').count(), 1)
  assert.equal(await page.locator('script[defer][src]').count(), 5)
})
test('guests prompted for login without sending a message', async (t) => {
  const { page, state } = await fixture(t, false)
  await page.goto(origin + '/chat-lite/')
  await page.fill('#input', 'draft')
  await page.click('#send')
  await page.locator('#auth-dialog[open]').waitFor()
  assert.equal(await page.inputValue('#input'), 'draft')
  assert.deepEqual(state.requests, [])
})
for (const width of [360, 768, 1366]) {
  test('AI layout and cross-section validation ' + width, async t => {
    const {page,state} = await fixture(t,true,{viewport:{width,height:800}})
    await page.goto(origin+'/admin/#lite')
    await page.getByLabel('全站每日上限').fill('-1')
    for (const name of ['全站设置','模型与密钥','监控与备份','账号权限']) {
      await page.getByRole('button',{name,exact:true}).click()
      if (name === '模型与密钥') await page.getByText('服务商密钥 · 留空保留原值').click()
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),name)
    }
    await page.getByLabel('按邮箱筛选').fill('other')
    await page.getByText('0 / 1 个账号').waitFor()
    await page.getByRole('button',{name:'保存设置',exact:true}).click()
    assert.ok(await page.getByLabel('全站每日上限').isVisible())
    assert.equal(state.saved,undefined)
  })
}
test('management reads settings and saves scopes only after confirmation', async (t) => {
  const { page, state } = await fixture(t)
  await page.goto(origin + '/admin/#ai')
  await page.waitForURL('**/admin/#lite')
  assert.equal(await page.locator('[data-view="ai"]').count(),0)
  await page.getByRole('heading',{name:'AI 管理',exact:true}).waitFor()
  const area = name => page.getByRole('button',{name,exact:true}).click()
  await area('模型与密钥')
  await page.getByText('服务商密钥 · 留空保留原值').click()
  await page.getByLabel('openai 测试连接').click()
  await page.getByText('连接成功',{exact:true}).waitFor()
  await page.getByLabel('gpt-6.2-sol 模型说明').fill('用于复杂问题')
  await area('全站设置')
  await page.getByLabel('全站每日上限').fill('9')
  await page.getByLabel('全站 图片每日上限').fill('4')
  await area('账号权限')
  await page.getByLabel('fixture@example.org 生图').uncheck()
  await page.getByLabel('fixture@example.org 允许聊天').uncheck()
  await page.getByLabel('新增账号邮箱').fill('new@example.org')
  await page.getByText('加入名单').click()
  await area('模型与密钥')
  await page.getByLabel('默认模型', { exact: true }).selectOption('gpt-6.2-sol')
  await page.getByText('保存设置').click()
  assert.equal(state.saved, undefined)
  await page.click('#confirm-dialog [value=confirm]')
  await page.getByText('AI 设置已保存。').waitFor()
  assert.equal(state.saved.catalog.find(m=>m.id==='gpt-6.2-sol').description,'用于复杂问题')
  assert.equal(state.saved.users.length, 2)
  assert.equal(state.saved.users[0].enabled, false)
  assert.equal(state.saved.limit, 9)
  assert.equal(state.saved.imageLimit, 4)
  assert.equal(state.saved.users[0].generate, false)
  assert.equal(state.saved.version, 1)
  assert.equal(state.saved.defaultModel, 'gpt-6.2-sol')
})
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
async function startTools(t) {
  const ctx = await fixture(t)
  const { page } = ctx
  await page.setViewportSize({ width: 375, height: 750 })
  await page.goto(origin + '/chat-lite/')
  await page.waitForFunction(
    () => document.querySelector('#model').value === 'gpt-5.4-mini',
  )
  ctx.submit = async (text) => {
    await page.fill('#input', text)
    await page.click('#send')
  }
  return ctx
}
test('mobile composer shows notices only when needed and clears them on reset', async (t) => {
  const { page } = await startTools(t)
  const hint = page.locator('#hint')
  const status = page.locator('#status')
  assert.equal(await hint.textContent(), '')
  assert.equal(await status.textContent(), '')
  await page.locator('[data-tool="generate"]').click()
  assert.match(await hint.innerText(), /图片额度/)
  await page.locator('[data-tool="search"]').click()
  assert.match(await hint.innerText(), /不发送历史记录/)
  await page.locator('[data-tool="search"]').click()
  assert.equal(await hint.textContent(), '')
  await page.click('#menu')
  await page.click('#temp')
  assert.match(await status.innerText(), /临时对话.*不保存/)
  await page.click('#menu')
  await page.click('#new')
  assert.equal(await status.textContent(), '')
  assert.equal(await hint.textContent(), '')
})
test('mobile generation, concurrent text, download, new edit from previous result, reload', async (t) => {
  const { page, state, submit } = await startTools(t)
  let release
  state.waitImage = new Promise((r) => (release = r))
  await page.getByText('生图', { exact: true }).click()
  await submit('画一幅风景')
  await page.getByText('停止生图').waitFor()
  try {
    await submit('聊天')
    await page.locator('#thread article').filter({ hasText: 'OK' }).waitFor()
    assert.deepEqual(state.body.messages, [{ role: 'user', content: '聊天' }])
  } finally {
    release()
  }
  await page.getByText('继续改图').waitFor()
  assert.equal(
    await page.locator('.artwork').evaluate((i) => i.naturalWidth),
    1,
  )
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  )
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByText('下载图片').click(),
  ])
  assert.equal(await download.failure(), null)
  await page.getByText('继续改图').click()
  await page.locator('#reference img').waitFor()
  await submit('换个颜色')
  await page.locator('.artwork').nth(1).waitFor()
  assert.match(state.lastForm, /name="image"/)
  assert.match(state.lastForm, /\bedit\b/)
  await page.click('#menu')
  await page.locator('#books span').first().waitFor()
  await page.reload()
  await page.click('#menu')
  await page.locator('#books span').first().click()
  await page.locator('.artwork').nth(1).waitFor()
})
test('uploaded reference, search sources and single-turn tool selection', async (t) => {
  const { page, state, submit } = await startTools(t)
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByText('改图', { exact: true }).click(),
  ])
  await chooser.setFiles({
    name: 'input.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  })
  await page.locator('#reference img').waitFor()
  await submit('美化')
  await page.locator('.artwork').waitFor()
  await page.getByText('联网', { exact: true }).click()
  await submit('搜索')
  await page.locator('a.source').waitFor()
  assert.equal(await page.locator('a.source').count(), 1)
  assert.equal(state.body.web, true)
  await submit('普通')
  await page.waitForFunction(
    () => document.querySelectorAll('#thread article').length >= 7,
  )
  assert.equal(state.body.web, undefined)
  assert.equal(state.body.messages.length, 3)
})
test('continue only on explicit click with bounded context after long model output', async (t) => {
  const { page, state, submit } = await startTools(t)
  state.long = true
  await submit('写文章')
  await page.getByText('继续生成', { exact: true }).waitFor()
  assert.equal(state.requests.filter((p) => p.endsWith('stream')).length, 1)
  state.long = false
  await page.click('#more')
  await page.locator('#send:enabled').waitFor()
  assert.equal(state.body.messages[1].content.length, 8192)
  assert.match(state.body.messages.at(-1).content, /中断/)
})
test('stop sends an explicit cancellation and immediate resend identifies only the stopped request', async (t) => {
  const { page, state, submit } = await startTools(t)
  state.hang = true
  const pending = page.waitForRequest((r) => r.url().endsWith('/stream'))
  await submit('暂停测试')
  const old = (await pending).postDataJSON().id
  const cancelled = page.waitForRequest((r) => r.url().endsWith('/cancel'))
  await page.click('#stop')
  await page.getByText('已停止', { exact: true }).waitFor()
  assert.equal((await cancelled).postDataJSON().id, old)
  assert.equal(await page.inputValue('#input'), '暂停测试')
  state.hang = false
  await submit('立即重新发送')
  await page.locator('#send:enabled').waitFor()
  assert.equal(state.body.replaces, old)
  assert.notEqual(state.body.id, old)
  assert.equal(state.requests.filter((r) => r.endsWith('/stream')).length, 2)
})
test('busy keeps draft and search selection and requires explicit replacement for another tab', async (t) => {
  const { page, state, submit } = await startTools(t)
  state.conflict = crypto.randomUUID()
  await page.getByText('联网', { exact: true }).click()
  await submit('核对来源')
  await page.locator('#replace').waitFor()
  assert.equal(await page.inputValue('#input'), '核对来源')
  assert.equal(state.requests.filter((r) => r.endsWith('/stream')).length, 1)
  assert.equal(state.cancel, undefined)
  await page.click('#replace')
  await page.locator('#send:enabled').waitFor()
  assert.equal(state.body.replaces, state.conflict)
  assert.equal(state.body.web, true)
  assert.equal(state.body.messages.length, 1)
  assert.equal(state.requests.filter((r) => r.endsWith('/stream')).length, 2)
})

test('stop before session refresh returns releases text, search and image jobs', async (t) => {
  const { page, state, submit } = await startTools(t)
  await page.evaluate(() => {
    const auth = window.XworkAuth
    const token = auth.getToken
    const wait = new Promise((resolve) => {
      window.resumeLogin = () => {
        auth.getToken = token
        resolve('fixture')
      }
    })
    auth.getToken = () => wait
  })
  for (const tool of ['', 'search', 'generate']) {
    if (tool) await page.click('[data-tool="' + tool + '"]')
    await submit('登录等待')
    if (tool === 'generate') {
      await page.getByRole('button', { name: '停止生图' }).click()
      await page.getByText('已停止生成图片', { exact: true }).waitFor()
    } else {
      await page.click('#stop')
      await page.getByText('已停止', { exact: true }).waitFor()
    }
    assert.equal(await page.inputValue('#input'), '登录等待')
    assert.ok(await page.locator('#input').isEditable())
    assert.equal(await page.locator('#thread .user').count(), 0)
    if (tool) await page.click('[data-tool="' + tool + '"]')
  }
  await page.evaluate(() => window.resumeLogin())
  await submit('新问题')
  await page.locator('#thread article').filter({ hasText: 'OK' }).waitFor()
  assert.deepEqual(state.requests, ['/v2/chat/config', '/v2/chat/stream'])
  assert.equal(state.body.messages[0].content, '新问题')
})
test('pending text accepts a new draft, double taps cannot stop it, and stopping keeps the draft', async (t) => {
  const { page, state } = await startTools(t)
  state.hang = true
  await page.fill('#input', '第一条')
  const pending = page.waitForRequest((r) => r.url().endsWith('/stream'))
  await page.dblclick('#send')
  const id = (await pending).postDataJSON().id
  await page.locator('#stop').waitFor()
  assert.equal(await page.isDisabled('#send'), true)
  assert.equal(state.cancel, undefined)
  await page.fill('#input', '第二条')
  await page.locator('#input').press('Enter')
  assert.equal(await page.inputValue('#input'), '第二条\n')
  await page.click('#stop')
  await page.locator('#send:enabled').waitFor()
  assert.equal(await page.inputValue('#input'), '第二条\n')
  await page.locator('#entry').click({ position: { x: 5, y: 20 } })
  assert.ok(
    await page.locator('#input').evaluate((i) => i === document.activeElement),
  )
  state.hang = false
  await page.click('#send')
  await page.locator('#thread article').filter({ hasText: 'OK' }).waitFor()
  assert.equal(state.body.replaces, id)
  assert.deepEqual(state.body.messages, [{ role: 'user', content: '第二条' }])
  assert.equal(await page.locator('#stats').isVisible(), false)
  assert.equal(await page.locator('#status').innerText(), '')
})
test('retry after image conflict keeps the attachment and only one prompt', async (t) => {
  const { page, state, submit } = await startTools(t)
  state.imageConflict = crypto.randomUUID()
  await page.setInputFiles('#choose-image', {
    name: 'test.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  })
  await submit('换个背景')
  await page.locator('#replace').waitFor()
  assert.equal(await page.inputValue('#input'), '换个背景')
  assert.equal(await page.locator('#reference img').isVisible(), true)
  assert.equal(await page.locator('#thread article').count(), 0)
  await page.click('#replace')
  await page.locator('.artwork').waitFor()
  assert.match(state.lastForm, /name="image"/)
  assert.ok(state.lastForm.includes(state.imageConflict))
  assert.equal(await page.locator('#thread .user').count(), 1)
  assert.equal(await page.locator('#status').textContent(), '')
  assert.doesNotMatch(
    await page.locator('#thread').innerText(),
    /未结束|图片提示/,
  )
})
test('streaming works without stream iterators, decoder streams or AbortSignal.any', async (t) => {
  const { page, submit } = await startTools(t)
  await page.evaluate(() => {
    delete ReadableStream.prototype[Symbol.asyncIterator]
    delete window.TextDecoderStream
    delete AbortSignal.any
    delete AbortSignal.timeout
    delete AbortSignal.prototype.throwIfAborted
  })
  await submit('测试')
  await page.locator('#thread article').filter({ hasText: 'OK' }).waitFor()
  await page.click('[data-tool="generate"]')
  await submit('画一个圆')
  await page.locator('.artwork').waitFor()
  assert.equal(await page.locator('#status').innerText(), '')
})
test('split UTF-8 streaming paints before completion and stop preserves the partial reply and next draft', async (t) => {
  const { page, submit } = await startTools(t)
  await page.evaluate(() => {
    const original = window.fetch
    window.fetch = (url, opts) => {
      if (!String(url).endsWith('/stream')) return original(url, opts)
      return Promise.resolve(
        new Response(
          new ReadableStream({
            start(out) {
              opts.signal.addEventListener('abort', () =>
                out.error(new Error('aborted')),
              )
              const bytes = new TextEncoder().encode(
                JSON.stringify({ type: 'delta', text: '你好🌻' }) + '\n',
              )
              for (const byte of bytes) out.enqueue(Uint8Array.of(byte))
            },
          }),
        ),
      )
    }
  })
  await submit('第一条')
  await page.locator('#thread').getByText('你好🌻').waitFor()
  assert.ok(await page.locator('#stop').isVisible())
  await page.fill('#input', '另一条草稿')
  await page.click('#stop')
  await page.locator('#send:enabled').waitFor()
  assert.equal(await page.inputValue('#input'), '另一条草稿')
  assert.match(await page.locator('#thread').innerText(), /你好🌻/)
  assert.equal(await page.locator('#status').innerText(), '已停止')
})

test('guest temporary mode survives the email login flow without saving the first reply', async (t) => {
  const { page } = await fixture(t, false)
  let uploads = 0
  await mockLogin(page)
  await page.route('**/rest/v1/xwork_chat_history*', (route) => {
    const req = route.request()
    if (['POST', 'PATCH'].includes(req.method())) uploads++
    return route.fulfill({
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Headers':
          'authorization,apikey,content-type,prefer',
        'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
      },
      json: [],
    })
  })
  await page.goto(origin + '/chat-lite/')
  await page.click('#temp')
  await page.fill('#input', '临时对话')
  await page.click('#send')
  await page.fill('#auth-email', user.email)
  await page.click('#auth-submit')
  await page.fill('#auth-code', '111111')
  await page.click('#auth-submit')
  await page.locator('#auth-dialog').waitFor({ state: 'hidden' })
  assert.equal(await page.inputValue('#input'), '临时对话')
  assert.ok(await page.isHidden('#save'))
  await page.click('#send')
  await page.locator('#thread article').filter({ hasText: 'OK' }).waitFor()
  await page.locator('#send:enabled').waitFor()
  await page.getByText('云端已同步').waitFor()
  assert.match(await page.innerText('#status'), /临时对话.*不保存/)
  assert.equal(await page.locator('#books span').count(), 0)
  assert.equal(uploads, 0)
})

test('reference without text prompts before switching and stays usable on cancel', async (t) => {
  const { page, submit, state } = await startTools(t)
  await page.setInputFiles('#choose-image', {
    name: 'ref.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  })
  const prompts = []
  page.on('dialog', async (d) => {
    prompts.push(d.message())
    await d.dismiss()
  })
  await page.click('#menu')
  await page.click('#new')
  assert.match(prompts[0], /参考图/)
  await page.keyboard.press('Escape')
  assert.ok(await page.isVisible('#reference img'))
  await submit('修图')
  await page.locator('.artwork').waitFor()
  assert.match(state.lastForm, /name="image"/)
})

test('pinning a pending image never stores a placeholder or drops concurrent text', async (t) => {
  const { page, state, submit } = await startTools(t)
  let release
  state.waitImage = new Promise((resolve) => {
    release = resolve
  })
  try {
    await page.click('[data-tool="generate"]')
    await submit('取消这张图')
    const stop = page.getByRole('button', { name: '停止生图' })
    await stop.waitFor()
    await page.click('#save')
    await page.click('#menu')
    assert.equal(await page.locator('#books span').count(), 0)
    await page.keyboard.press('Escape')
    await submit('保留这条文字')
    await page.locator('#thread article').filter({ hasText: 'OK' }).waitFor()
    await page.waitForFunction(
      () =>
        document.querySelector('#books span')?.textContent === '保留这条文字',
    )
    await page.fill('#input', '下一条草稿')
    await stop.click()
    await page
      .locator('#thread .user')
      .filter({ hasText: '取消这张图' })
      .waitFor({ state: 'detached' })
    assert.equal(await page.inputValue('#input'), '下一条草稿')
    await page.reload()
    await page.click('#menu')
    await page
      .locator('#books span')
      .filter({ hasText: '保留这条文字' })
      .click()
    assert.equal(await page.locator('#thread article').count(), 2)
    assert.equal(await page.getAttribute('#save', 'aria-pressed'), 'true')
  } finally {
    release()
  }
})

test('cancelling a pinned first image restores the draft without a stale history row', async (t) => {
  const { page, state, submit } = await startTools(t)
  let release
  state.waitImage = new Promise((resolve) => {
    release = resolve
  })
  try {
    await page.click('[data-tool="generate"]')
    await submit('取消第一张图')
    const stop = page.getByRole('button', { name: '停止生图' })
    await stop.waitFor()
    await page.click('#save')
    await stop.click()
    await page.getByText('已停止生成图片', { exact: true }).waitFor()
    assert.equal(await page.inputValue('#input'), '取消第一张图')
    await page.reload()
    await page.click('#menu')
    await page.waitForFunction(
      () => !document.querySelector('#sync').innerText.includes('加载'),
    )
    assert.equal(await page.locator('#books span').count(), 0)
  } finally {
    release()
  }
})

test('keyboard resize and pan keep both the mobile editor and send action visible', async (t) => {
  const { page } = await fixture(t, true, { isMobile: true, hasTouch: true })
  await page.addInitScript(() => {
    const viewport = window.visualViewport
    let height,
      offset = 0
    Object.defineProperties(viewport, {
      height: { get: () => height ?? window.innerHeight },
      offsetTop: { get: () => offset },
    })
    window.testKeyboard = (h, top) => {
      height = h
      offset = top
      viewport.dispatchEvent(new Event('resize'))
      viewport.dispatchEvent(new Event('scroll'))
    }
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(origin + '/chat-lite/')
  await page.waitForFunction(
    () => document.querySelector('#model').value === 'gpt-5.4-mini',
  )
  const input = page.locator('#input')
  const viewport = async (height, top = 0) => {
    await page.evaluate(
      ([height, top]) => {
        window.testKeyboard(height, top)
        return new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        )
      },
      [height, top],
    )
    for (const id of ['#input', '#send']) {
      const box = await page.locator(id).boundingBox()
      assert.ok(
        box && box.y >= top - 1 && box.y + box.height <= top + height + 1,
        id,
      )
    }
  }
  await input.focus()
  await viewport(480)
  await viewport(844)
  await input.fill('第一条')
  await page.click('#send')
  await page.locator('#send:enabled').waitFor()
  await input.fill('第二条草稿')
  await viewport(480)
  await viewport(480, 240)
  await input.blur()
  await viewport(844)
  await input.click()
  await viewport(426, 65)
  await page.setViewportSize({ width: 844, height: 390 })
  await viewport(178)
  await page.setViewportSize({ width: 390, height: 844 })
  await input.blur()
  await viewport(844)
  assert.equal(await input.inputValue(), '第二条草稿')
})

async function mockLogin(page, account = user) {
  await page.route('**/auth/v1/**', (route) => {
    const req = route.request()
    const headers = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers':
        req.headers()['access-control-request-headers'] || '*',
    }
    if (req.method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers })
    if (req.url().includes('/logout'))
      return route.fulfill({ status: 204, headers })
    if (req.url().includes('/otp')) return route.fulfill({ json: {}, headers })
    if (!req.url().includes('/verify')) return route.abort()
    return route.fulfill({
      headers,
      json: {
        user: account,
        access_token: 'fixture',
        refresh_token: 'test',
        expires_in: 3600,
        token_type: 'bearer',
      },
    })
  })
}
for (const interrupted of [true, false]) {
  test(
    'continuation survives reload after ' +
      (interrupted ? 'disconnect' : 'output limit'),
    async (t) => {
      const { page, state, submit } = await startTools(t)
      if (interrupted) {
        await page.route('**/v2/chat/stream', (r) => {
          if (r.request().method() !== 'POST') return r.fallback()
          return r.fulfill({
            headers: { 'Access-Control-Allow-Origin': origin },
            body: '{"type":"delta","text":"只收到一部分"}\n',
          })
        })
      } else state.long = true
      await submit('测试续写')
      await page.locator('#more').waitFor()
      await page.waitForFunction(() => document.querySelector('#books span'))
      await page.reload()
      await page.click('#menu')
      await page.locator('#books span').first().click()
      await page.locator('#more').waitFor()
      assert.match(
        await page.innerText('#thread'),
        interrupted ? /回复中断/ : /输出上限/,
      )
      state.long = false
      await page.unroute('**/v2/chat/stream')
      await page.click('#more')
      await page.locator('#send:enabled').waitFor()
      assert.equal(state.body.messages.length, 3)
      assert.match(state.body.messages[2].content, /继续/)
      assert.ok(await page.isHidden('#more'))
    },
  )
}
test('edit retry preserves the separate draft, attachment, prompt and conflict id', async (t) => {
  const { page, state, submit } = await startTools(t)
  await page.setInputFiles('#choose-image', {
    name: 'ref.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  })
  let release
  const pending = new Promise((r) => {
    release = r
  })
  const conflict = crypto.randomUUID()
  await page.route('**/v2/chat/image', async (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    await pending
    return r.fulfill({
      status: 409,
      json: { code: 'image_busy', conflict },
      headers: { 'Access-Control-Allow-Origin': origin },
    })
  })
  await submit('original prompt')
  await page.fill('#input', '另一条草稿')
  release()
  await page.locator('#retry-image').waitFor()
  await page.unroute('**/v2/chat/image')
  await page.click('#retry-image')
  await page.locator('.artwork').waitFor()
  assert.equal(await page.inputValue('#input'), '另一条草稿')
  assert.ok(state.lastForm.includes(conflict))
  assert.match(state.lastForm, /original prompt/)
  assert.match(state.lastForm, /name="image"/)
  assert.equal(await page.locator('#thread .user').count(), 1)
})
test('tool switch allows keeping the selected reference', async (t) => {
  const { page } = await startTools(t)
  await page.setInputFiles('#choose-image', {
    name: 'ref.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  })
  page.once('dialog', (d) => d.dismiss())
  await page.click('[data-tool=search]')
  assert.ok(await page.isVisible('#reference img'))
  assert.equal(
    await page.getAttribute('[data-tool=edit]', 'aria-pressed'),
    'true',
  )
  page.once('dialog', (d) => d.accept())
  await page.click('[data-tool=generate]')
  assert.ok(await page.isHidden('#reference img'))
})
for (const same of [true, false]) {
  test(
    'expired login restores draft only to its original account, same=' + same,
    async (t) => {
      const { page, submit } = await startTools(t)
      const next = same
        ? user
        : { ...user, id: crypto.randomUUID(), email: 'other@example.org' }
      await mockLogin(page, next)
      let attempts = 0
      await page.route('**/v2/chat/stream', (r) => {
        if (r.request().method() !== 'POST') return r.fallback()
        attempts++
        return r.fulfill({
          status: 401,
          json: { code: 'SESSION_EXPIRED' },
          headers: { 'Access-Control-Allow-Origin': origin },
        })
      })
      await page.click('#menu')
      await page.click('#temp')
      await page.click('[data-tool=search]')
      await submit('保留我的草稿')
      await page.click('#reauth')
      await page.fill('#auth-email', next.email)
      await page.click('#auth-submit')
      await page.fill('#auth-code', '111111')
      await page.click('#auth-submit')
      await page.locator('#auth-dialog').waitFor({ state: 'hidden' })
      assert.equal(attempts, 1)
      assert.equal(await page.inputValue('#input'), same ? '保留我的草稿' : '')
      assert.equal(await page.isHidden('#save'), same)
      assert.equal(
        await page.getAttribute('[data-tool=search]', 'aria-pressed'),
        String(same),
      )
    },
  )
}

test('a cached page from before the recovery controls can still send and save', async (t) => {
  const { page } = await fixture(t)
  const cached = fs
    .readFileSync(path.join(__dirname, '../../chat-lite/index.html'), 'utf8')
    .replace(/<div id="image-recovery"[^]*?<\/div>/, '')
    .replace(/<button id="reauth".*?<\/button>/, '')
  await page.route(origin + '/chat-lite/', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: cached,
    }),
  )
  await page.goto(origin + '/chat-lite/')
  await page.waitForFunction(
    () => document.querySelector('#model').value === 'gpt-5.4-mini',
  )
  await page.fill('#input', '缓存回归')
  await page.click('#send')
  await page.locator('#books span').filter({ hasText: '缓存回归' }).waitFor()
  assert.equal(await page.locator('#reauth').count(), 1)
  assert.equal(await page.locator('#retry-image').count(), 1)
})

test('deleted tab keeps the parallel image instead of reviving text', async (t) => {
  const { page, state, submit } = await startTools(t)
  await page.setViewportSize({ width: 1200, height: 800 })
  await submit('原对话')
  await page.locator('#books span').waitFor()
  const other = await page.context().newPage()
  other.setDefaultTimeout(5000)
  other.on('dialog', (d) => d.accept())
  await other.goto(page.url())
  await other.locator('#books span').click()
  let release
  state.waitImage = new Promise((resolve) => {
    release = resolve
  })
  await page.click('[data-tool=generate]')
  await submit('新图片')
  await page.locator('[data-job]').waitFor()
  await submit('已删除的文字')
  await other.getByText('已删除的文字').waitFor()
  await other.click('.del')
  await other.locator('#books span').waitFor({ state: 'detached' })
  release()
  await page.locator('#books span').filter({ hasText: '新图片' }).waitFor()
  await page.locator('.artwork').waitFor()
  await page.reload()
  await page.locator('#books span').click()
  await page.locator('.artwork').waitFor()
  assert.deepEqual(await page.locator('article.user').allTextContents(), [
    '新图片',
  ])
})

test('expired continuation restores the original turn before manual resend', async (t) => {
  const { page, state, submit } = await startTools(t)
  await mockLogin(page)
  state.long = true
  await submit('长文章')
  await page.locator('#more').waitFor()
  state.long = false
  await page.route('**/v2/chat/stream', (r) =>
    r.request().method() !== 'POST'
      ? r.fallback()
      : r.fulfill({
          status: 401,
          json: { code: 'SESSION_EXPIRED' },
          headers: { 'Access-Control-Allow-Origin': origin },
        }),
  )
  await page.click('#more')
  await page.click('#reauth')
  await page.fill('#auth-email', user.email)
  await page.click('#auth-submit')
  await page.fill('#auth-code', '111111')
  await page.click('#auth-submit')
  await page.locator('#auth-dialog').waitFor({ state: 'hidden' })
  assert.match(await page.inputValue('#input'), /请紧接/)
  assert.equal(await page.locator('article.user').innerText(), '长文章')
  assert.equal(state.requests.filter((x) => x.endsWith('/stream')).length, 1)
  await page.unroute('**/v2/chat/stream')
  await page.click('#send')
  await page.locator('#send:enabled').waitFor()
  assert.equal(state.body.messages[0].content, '长文章')
  assert.equal(state.body.messages[1].content.length, 8192)
  assert.match(state.body.messages[2].content, /请紧接/)
  assert.equal(await page.locator('#books span').count(), 1)
})

for (const manual of [true, false]) {
  test(
    'slow model configuration respects first selection, manual=' + manual,
    async (t) => {
      const { page, state } = await fixture(t)
      let release
      const pending = new Promise((resolve) => {
        release = resolve
      })
      await page.route('**/v2/chat/config', async (r) => {
        if (r.request().method() === 'GET') await pending
        return r.fallback()
      })
      await page.goto(origin + '/chat-lite/')
      await page.waitForFunction(
        () => document.querySelector('#model').value === '',
      )
      if (manual) await page.selectOption('#model', 'gpt-6.2-sol')
      await page.fill('#input', '第一条')
      await page.click('#send')
      if (manual) await page.locator('#send:enabled').waitFor()
      else {
        await page.getByText('正在加载默认模型…').waitFor()
        assert.equal(state.body, undefined)
      }
      release()
      await page.locator('#send:enabled').waitFor()
      await page.waitForFunction(
        () => document.querySelector('#model').options.length === 2,
      )
      const expected = manual ? 'gpt-6.2-sol' : 'gpt-5.4-mini'
      assert.equal(state.body.model, expected)
      assert.equal(await page.inputValue('#model'), expected)
      assert.equal(
        state.requests.filter((s) => s.endsWith('/stream')).length,
        1,
      )
      assert.equal(
        state.requests.filter((s) => s.endsWith('/config')).length,
        1,
      )
    },
  )
}

test('reading earlier text stays put while streaming and resumes at the bottom', async (t) => {
  const { page, submit } = await startTools(t)
  await page.evaluate(() => {
    const fetch = window.fetch
    window.fetch = (url, opts) => {
      if (!String(url).endsWith('/stream')) return fetch(url, opts)
      return Promise.resolve(
        new Response(
          new ReadableStream({
            start(out) {
              const emit = (obj) =>
                out.enqueue(
                  new TextEncoder().encode(JSON.stringify(obj) + '\n'),
                )
              emit({ type: 'delta', text: '长段落\n'.repeat(80) })
              window.nextChunk = (last) => {
                emit({
                  type: 'delta',
                  text: last ? '结尾\n'.repeat(10) : '中间段落\n',
                })
                if (last) {
                  emit({ type: 'error', code: 'output_limit' })
                  out.close()
                }
              }
            },
          }),
        ),
      )
    }
  })
  await submit('写文章')
  await page.getByText('正在回复…').waitFor()
  const thread = page.locator('#thread')
  await thread.evaluate((el) => {
    el.scrollTop = 100
    window.nextChunk(false)
  })
  await page.getByText(/中间段落/).waitFor()
  assert.equal(await thread.evaluate((el) => el.scrollTop), 100)
  await thread.evaluate((el) => {
    el.scrollTop = el.scrollHeight
    window.nextChunk(true)
  })
  await page.locator('#more').waitFor()
  assert.ok(
    await thread.evaluate(
      (el) => el.scrollHeight - el.scrollTop - el.clientHeight < 3,
    ),
  )
})

test('workspace sends images and text together, no search or video, no cloud files in temporary chat', async (t) => {
  const { page, state, submit } = await startTools(t)
  const files = page.locator('input[type=file][multiple]').first()
  const items = [
    {
      name: 'hello.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png, 'base64'),
    },
    {
      name: '文档.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('测试资料'),
    },
    { name: 'video.mp4', mimeType: 'video/mp4', buffer: Buffer.from('skip') },
  ]
  await page.click('#add-files')
  assert.ok(await page.getByText('图片或文件', { exact: true }).isVisible())
  await files.setInputFiles(items)
  await page.locator('#entry .filebar button').first().waitFor()
  assert.equal(await page.locator('#entry .filebar > *').count(), 2)
  await page.getByRole('button', { name: '预览 hello.png' }).waitFor()
  await submit('解释附件')
  await page.locator('#send:enabled').waitFor()
  await page.getByRole('button', { name: '文档.txt', exact: true }).waitFor()
  assert.equal(state.files?.length, 2)
  assert.equal(state.body.web, undefined)
  assert.match(state.body.parts[0].image, /^data:image\/jpeg;base64,/)
  assert.match(state.body.parts[1].text, /测试资料/)
  await submit('后续')
  await page.locator('#send:enabled').waitFor()
  assert.equal(state.body.parts, undefined)
  assert.equal(state.body.messages.length, 3)
  await page.click('#menu')
  await page.click('#temp')
  await files.setInputFiles(items.slice(0, 2))
  await submit('临时')
  await page.locator('#send:enabled').waitFor()
  assert.equal(state.files.length, 2)
  assert.equal(state.body.parts.length, 2)
})
test('workspace renders safe markdown, exports, labels and restores a typed draft', async (t) => {
  const { page, state, submit } = await startTools(t)
  state.answer =
    '# 标题\n\n|日期|数值|\n|---|---|\n|今天|12|\n\n```js\nalert(1)\n```\n\n<img src="x">\n![a](https://example.org/x)'
  await submit('表格')
  await page.locator('.rich table').waitFor()
  assert.equal(await page.locator('.rich img').count(), 0)
  assert.equal(await page.locator('.rich code').innerText(), 'alert(1)\n')
  await page.click('#details')
  await page.getByPlaceholder('对话名称').fill('新名称')
  await page.getByPlaceholder('标签，用逗号分隔').fill('日报')
  await page.getByText('收藏', { exact: true }).last().click()
  await page.getByText('保存对话信息').click()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.locator('#books span').filter({ hasText: '新名称' }).waitFor()
  await page.fill('#history-query', '日报')
  assert.equal(await page.locator('#books span').count(), 1)
  await page.fill('#input', '尚未发送')
  await page.reload()
  await page.waitForFunction(
    () => document.querySelector('#input').value === '尚未发送',
  )
  await page.locator('.rich table').waitFor()
  await page.click('#details')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByText('导出 JSON').click(),
  ])
  assert.equal(download.suggestedFilename(), 'Xwork.json')
})
test('workspace assistant, persistent search, automatic tools and text import', async (t) => {
  const { page, state, submit } = await startTools(t)
  await page.click('#add-files')
  await page.getByText('本对话持续联网').click()
  await page.getByText('私人助手', { exact: true }).click()
  await page.getByText('新建助手').click()
  await page.getByPlaceholder('助手名称').fill('翻译官')
  await page.getByPlaceholder('用途和指令').fill('只翻译')
  await page.locator('dialog[open]').getByText('保存', { exact: true }).click()
  await page.getByText('翻译官', { exact: true }).click()
  for (const q of ['第一句', '第二句']) {
    await submit(q)
    await page.locator('#send:enabled').waitFor()
    assert.equal(state.body.persona, '只翻译')
    assert.equal(state.body.web, true)
  }
  await page.click('#menu')
  await page.click('#new')
  await submit('请画一只猫')
  await page.locator('.artwork').waitFor()
  await page.click('#menu')
  await page.getByText('导入', { exact: true }).click()
  await page.locator('dialog[open] textarea').fill(
    JSON.stringify({
      messages: [
        ['我', '导入例子'],
        ['ChatGPT', '已导入'],
      ],
    }),
  )
  await page.getByText('预览', { exact: true }).click()
  await page.getByText('确认导入').click()
  await page
    .locator('#thread')
    .getByText('已导入', { exact: false })
    .first()
    .waitFor()
})

test('HEIC photos are decoded under the chat page CSP before sending', async (t) => {
  const { page, state, submit } = await startTools(t)
  // Tiny 32x32 HEIC fixture exercises the actual decoder worker.
  const sample =
    'AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAABhm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAOZpcHJwAAAAxWlwY28AAAATY29scm5jbHgAAgACAAaAAAAADGNsbGkAywBAAAAAFGlzcGUAAAAAAAAAIAAAACAAAAAJaXJvdAAAAAAQcGl4aQAAAAADCAgIAAAAcWh2Y0MBA3AAAACwAAAAAAAe8AD8/fj4AAALA6AAAQAXQAEMAf//A3AAAAMAsAAAAwAAAwAecCShAAEAI0IBAQNwAAADALAAAAMAAAMAHqAUIEHAgwjiHuRZVNwICBgCogABAAlEAcBhcshAUyQAAAAZaXBtYQAAAAAAAAABAAEGgQIDBYaEAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAAboAAAE4AAAAAW1kYXQAAAAAAAABSAAAATQoAa+hMXgNR8J2GF6BwEJNr12Gqaw6V7Evg1t0VULKfJeruQdnOuKg+YYlalggInMBP99wbDuWePdlAL+ZsEJBn6Qw8krDznqXm3i/NmyjDJ6QqEwiY4f+K6AC6n1O9fgt4lSOfGGTpNyzP7F5QZgBdrxH5t3mVypZeHIZiO784lYG6KJWyOkrEj/P9UbDnHlPKKMFVLMqJE4offtA3zMcbpgVZH3PKCwFjw9KQFNw1vSnrwCABOwk2cAg7X4ImGgZjOWCUTdEkTijMhmPrG/MbSURVH4aiVrQbLE7D+JOO8a7WjLsUC+zhxHDWMqmFvNZ4LO8zvPATG52YEcHj8zp1rCLjhUoCQ4VkRWxHv///Gxm//7nJj/8cywrqoRAMmg1f//cydP/Gp2/3+vH6F2f7m/xgA=='
  await page.click('#add-files')
  await page
    .locator('input[type=file][multiple]')
    .first()
    .setInputFiles({
      name: 'sample.heic',
      mimeType: 'image/heic',
      buffer: Buffer.from(sample, 'base64'),
    })
  await page.locator('#entry .filebar button').first().waitFor()
  await submit('解释照片')
  await page.locator('#send:enabled').waitFor()
  assert.ok(state.body?.parts?.[0]?.image.startsWith('data:image/jpeg;base64,'))
})

const sampleDocs = (n) =>
  Array.from({ length: n }, (_, i) => ({
    name: '样本' + i + '.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('正文' + i),
  }))
const addSelection = async (page, files) => {
  await page.click('#add-files')
  await page.locator('input[type=file][multiple]').first().setInputFiles(files)
  await page.locator('#entry .filebar button').first().waitFor()
}
const complete = (page) => page.locator('#send:enabled').waitFor()
test('image questions and chart code use text while explicit edits still use images', async (t) => {
  const { page, state, submit } = await startTools(t)
  const photo = {
    name: '照片.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  }
  await addSelection(page, [photo])
  await page.getByRole('button', { name: '预览 照片.png' }).click()
  await page.getByText('放大', { exact: true }).click()
  await page.locator('.photo-scroll.zoomed img').waitFor()
  await page.locator('.sheet-head button').click()
  await submit('把这张图里的文字提取出来')
  await complete(page)
  assert.ok(state.body?.parts?.[0]?.image)
  await submit('画一个饼图的 Python 代码怎么写？')
  await complete(page)
  assert.equal(state.requests.includes('/v2/chat/image'), false)
  await addSelection(page, [photo])
  await submit('把这张图改成水彩风格')
  await page.locator('img.artwork').waitFor()
  assert.ok(state.lastForm.includes('edit'))
})
test('file analysis outruns uploads, pinned follow-up reuses context, new conversation clears it', async (t) => {
  const { page, state, submit } = await startTools(t)
  let resume
  state.uploadHold = new Promise((r) => (resume = r))
  await addSelection(page, sampleDocs(5))
  await submit('帮我对比五份资料')
  await complete(page)
  assert.equal(state.body.parts.length, 5)
  assert.equal(state.files, undefined)
  assert.equal(
    await page.locator('#thread .filebar button[aria-label*=上传中]').count(),
    5,
  )
  await page.getByText('固定附件', { exact: true }).click()
  await submit('第二份的要点是什么？')
  await complete(page)
  assert.match(state.body.parts[1].text, /正文1/)
  assert.equal(state.requests.filter((n) => n.endsWith('/upload')).length, 1)
  await page.click('#menu')
  await page.click('#new')
  resume()
  await submit('你好')
  await complete(page)
  assert.equal(state.body.parts, undefined)
  await page.waitForTimeout(500)
  assert.equal(state.files.length, 5)
  await page.click('#menu')
  await page.locator('#books').getByText('帮我对比五份资料').click()
  assert.equal(
    await page
      .locator('#thread .filebar button')
      .filter({ hasText: '样本' })
      .count(),
    10,
  )
  assert.doesNotMatch(await page.innerText('#thread'), /请重新选择|上传中/)
  await page.reload()
  await page.click('#menu')
  await page.locator('#books').getByText('帮我对比五份资料').click()
  assert.doesNotMatch(await page.innerText('#thread'), /请重新选择|上传中/)
})
test('failed upload retries only the file and silent long-input truncation is prevented', async (t) => {
  const { page, state, submit } = await startTools(t)
  state.uploadFail = true
  await addSelection(page, sampleDocs(1))
  await submit('内容')
  await complete(page)
  state.uploadFail = false
  await page.getByText(/重试上传/).click()
  await page.getByText('样本0.txt', { exact: true }).waitFor()
  assert.equal(state.requests.filter((p) => p.endsWith('/stream')).length, 1)
  for (const length of [5000, 33000]) {
    const q = '字'.repeat(length - 1) + '尾'
    await submit(q)
    await complete(page)
    if (length === 5000) assert.equal(state.body.messages.at(-1).content, q)
    else assert.ok(state.body.parts[0].text.endsWith(q))
  }
})
test('storage-only archives do not spend a chat request or discard drafted text', async (t) => {
  const { page, state, submit } = await startTools(t)
  await addSelection(page, [
    {
      name: '归档.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from('abc'),
    },
  ])
  await submit('未发送的文字')
  await complete(page)
  assert.equal(state.files.length, 1)
  assert.equal(state.body, undefined)
  assert.equal(await page.inputValue('#input'), '未发送的文字')
})
test('network retry before stream headers uses the same attempt id and original draft', async (t) => {
  const { page, state, submit } = await startTools(t)
  let sent
  await page.route('**/v2/chat/stream', (r) => {
    if (r.request().method() === 'OPTIONS') return r.fallback()
    sent = r.request().postDataJSON().id
    return r.abort()
  })
  await submit('保留这个问题')
  await complete(page)
  assert.equal(await page.inputValue('#input'), '保留这个问题')
  await page.unroute('**/v2/chat/stream')
  await page.getByText('重试发送', { exact: true }).click()
  await complete(page)
  assert.equal(state.body.id, sent)
  assert.equal(state.cancel, undefined)
  assert.equal(await page.locator('#thread .user').count(), 1)
})
test('pagination, long press, scroll to bottom and expanding mobile editor', async (t) => {
  const { page } = await startTools(t)
  await page.click('#menu')
  await page.getByText('导入', { exact: true }).click()
  const messages = Array.from({ length: 100 }, (_, i) => [
    i % 2 ? 'ChatGPT' : '我',
    '消息-' + i,
  ])
  await page.locator('dialog[open] textarea').fill(JSON.stringify({ messages }))
  await page.getByText('预览', { exact: true }).click()
  await page.getByText('确认导入').click()
  assert.equal(await page.locator('#thread article').count(), 60)
  await page.locator('#older').click()
  assert.equal(await page.locator('#thread article').count(), 100)
  const t1 = page.locator('#thread')
  await t1.evaluate((el) => (el.scrollTop = 0))
  await page.locator('#jump-end').click()
  await page.waitForFunction(() => document.querySelector('#jump-end').hidden)
  await page
    .locator('#thread .user')
    .last()
    .dispatchEvent('pointerdown', { pointerType: 'touch' })
  await page.getByText('消息操作', { exact: true }).waitFor()
  await page.locator('.sheet-head button').click()
  const box = page.locator('#input')
  const h = (await box.boundingBox()).height
  await box.fill('多行文字\n'.repeat(10))
  await page.waitForFunction(
    (h) => document.querySelector('#input').clientHeight > h,
    h,
  )
  await box.fill('少量文字')
  await page.waitForFunction(
    (h) => document.querySelector('#input').clientHeight <= h,
    h,
  )
})
for (const width of [390, 1366])
  test(
    'backup alerts, recovery confirmation and independent status refresh ' +
      width,
    async (t) => {
      const { page, state } = await fixture(t, true, {
        viewport: { width, height: 844 },
      })
      state.latency = [{
        model: 'gpt-6.2-sol', kind: 'text', count: 3, failures: 0, timeouts: 0,
        connections: { reused: 2, warmed: 1, cold: 0 },
        connect: { p50: 10, p95: 20, n: 3 },
      }]
      state.memory = {
        tunnel: { current: 155 * 1048576, limit: 160 * 1048576, peak: 160 * 1048576, oomKills: 1 },
      }
      state.alerts = ['disk', 'backup', 'memory', 'oom']
      await page.goto(origin + '/admin/#overview')
      await page
        .locator('#ops-banner')
        .getByText(/空间低于/)
        .waitFor()
      assert.match(await page.locator('#ops-banner').innerText(), /备份失败/)
      await page.locator('#ops-summary a').click()
      await page.getByText('155.0 / 160.0 MiB').waitFor()
      await page.getByText(/聊天响应速度 · 3 次请求/).click()
      await page.getByText(/复用 2 · 预热 1 · 新建 0/).waitFor()
      await page.getByText('0.01 / 0.02', { exact: true }).waitFor()
      assert.match(await page.locator('#ops-banner').innerText(), /内存不足/)
      await page.getByText('全站设置',{exact:true}).click()
      await page.getByLabel('全站每日上限').fill('8')
      await page.getByText('监控与备份',{exact:true}).click()
      await page.getByText('恢复缺失附件', { exact: true }).click()
      await page.locator('#confirm-dialog[open]').waitFor()
      assert.match(
        await page.locator('#confirm-message').innerText(),
        /曾主动删除/,
      )
      await page.locator('#confirm-dialog [value=cancel]').click()
      assert.equal(state.job, undefined)
      state.alerts = []
      await page.getByText('刷新状态', { exact: true }).click()
      await page.locator('#ops-banner').waitFor({ state: 'hidden' })
      assert.equal(await page.getByLabel('全站每日上限').inputValue(), '8')
      assert.equal(
        await page
          .locator('#ops-panel')
          .evaluate(
            (e) =>
              e.scrollWidth <= e.clientWidth &&
              e.getBoundingClientRect().right <= window.innerWidth,
          ),
        true,
      )
      await page.getByText('立即备份', { exact: true }).click()
      await page.locator('#confirm-dialog [value=confirm]').click()
      await page.getByText(/已排队/).waitFor()
      assert.deepEqual(state.job, { action: 'backup', confirm: true })
      assert.ok(
        await page
          .locator('#ops-panel')
          .getByText('恢复缺失附件', { exact: true })
          .isDisabled(),
      )
      assert.equal(state.saved, undefined)
    },
  )
test('preparation reads only local bytes before send and reuses them exactly once', async (t) => {
  const { page, state, submit } = await startTools(t)
  await page.evaluate(() => {
    window.reads = 0
    const read = Blob.prototype.text
    Blob.prototype.text = function () {
      window.reads++
      return read.call(this)
    }
  })
  await addSelection(page, sampleDocs(2))
  await page.waitForFunction(() => window.reads === 2)
  assert.ok(!state.requests.includes('/v2/chat/upload'))
  assert.ok(!state.requests.includes('/v2/chat/stream'))
  await submit('阅读')
  await complete(page)
  assert.equal(await page.evaluate(() => window.reads), 2)
  assert.equal(state.body.parts.length, 2)
})
test('stream updates are batched and anonymous timings follow a completed reply', async (t) => {
  const { page, state, submit } = await startTools(t)
  state.measure = true
  await page.evaluate(() => {
    window.appendCount = 0
    const write = CharacterData.prototype.appendData
    CharacterData.prototype.appendData = function (s) {
      window.appendCount++
      return write.call(this, s)
    }
  })
  await submit('私有输入')
  await complete(page)
  const text = await page.locator('#thread article').last().innerText()
  assert.match(text, /OKx{300}/)
  assert.ok((await page.evaluate(() => window.appendCount)) < 30)
  await page.waitForTimeout(650)
  assert.deepEqual(Object.keys(state.timing).sort(), [
    'accepted',
    'arrival',
    'id',
    'paint',
    'prepare',
  ])
  assert.ok(state.timing.accepted >= state.timing.prepare)
  assert.ok(state.timing.arrival >= state.timing.accepted)
  assert.ok(state.timing.paint >= state.timing.arrival)
  assert.equal(state.timing.id, state.body.id)
})

test('long contexts keep exactly the same complete pairs at UTF-8 boundaries', async (t) => {
  const { page } = await startTools(t)
  const exact = await page.evaluate(() => {
    const bytes = new TextEncoder()
    for (const n of [1, 2, 8, 24]) {
      const messages = Array.from({ length: 2*n+1 }, (_, i) => ({
        role: i % 2 ? 'assistant' : 'user',
        content: ('中文🙂' + String.fromCharCode(34, 10, 92)).repeat(1700),
      }))
      const input = { messages, persona: '测试', replaces: undefined }
      const length = bytes.encode(JSON.stringify(input)).length
      for (const limit of [65000, 170000, length - 1, length, length + 1]) {
        const expected = structuredClone(input), actual = structuredClone(input)
        while (expected.messages.length > 1 && bytes.encode(JSON.stringify(expected)).length > limit)
          expected.messages.splice(0, 2)
        const changed = trimContext(actual, limit)
        if (changed !== (expected.messages.length !== messages.length) ||
            JSON.stringify(actual) !== JSON.stringify(expected)) return false
      }
    }
    return true
  })
  assert.ok(exact)
})

test('returning to an idle composer refreshes once without changing a picked model', async (t) => {
  const { page, state } = await startTools(t)
  await page.selectOption('#model', 'gpt-6.2-sol')
  await page.locator('#input').blur()
  await page.clock.setFixedTime(new Date(Date.now() + 50000))
  const ready = page.waitForResponse((r) => r.url().endsWith('/config'))
  await page.focus('#input')
  await page.fill('#input', 'draft')
  await ready
  assert.equal(state.requests.filter((v) => v.endsWith('/config')).length, 2)
  assert.equal(await page.inputValue('#model'), 'gpt-6.2-sol')
  assert.equal(await page.inputValue('#input'), 'draft')
})

test('legacy threads keep full text, draft and DOM identity through lazy history and cache failure', async (t) => {
  const { page } = await startTools(t)
  await page.setViewportSize({ width: 1280, height: 800 })
  const id = await page.evaluate(async (uid) => {
    const db = await new Promise((resolve) => {
      const req = indexedDB.open('xwork.threads.v2.' + uid)
      req.onsuccess = () => resolve(req.result)
    })
    const tx = db.transaction('threads', 'readwrite')
    const store = tx.objectStore('threads')
    const id = crypto.randomUUID()
    for (const key of [id, crypto.randomUUID()]) {
      const version = crypto.randomUUID()
      store.put({
        id: key,
        owner_id: uid,
        edited_ms: Date.now(),
        version,
        base: version,
        pinned: key === id,
        messages:
          key === id
            ? [
                ['设置', JSON.stringify({ title: '保留的标题', star: true })],
                ...Array.from({ length: 120 }, (_, i) => [
                  i % 2 ? 'gpt-5.4-mini' : '我',
                  i === 2 ? '深处的关键词' : '第' + i + '条',
                ]),
              ]
            : [['我', '无关对话']],
      })
    }
    await new Promise((resolve) => (tx.oncomplete = resolve))
    db.close()
    return id
  }, user.id)
  const title = page.locator('#books span').filter({ hasText: '★ 保留的标题' })
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (sessionStorage.failIndex && Array.isArray(value.id)) {
        // Duplicate keys abort the entire optional index transaction.
        this.add(value)
        return this.add(value)
      }
      return put.call(this, value, ...args)
    }
    const get = IDBObjectStore.prototype.get
    window.bodyReads = []
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === 'threads' && typeof key === 'string')
        window.bodyReads.push(key)
      return get.call(this, key)
    }
  })
  await page.evaluate(() => (sessionStorage.failIndex = '1'))
  await page.reload()
  await title.waitFor()
  await page.evaluate(() => sessionStorage.removeItem('failIndex'))
  await page.reload()
  await title.waitFor()
  await page.reload()
  await title.waitFor()
  assert.deepEqual(await page.evaluate(() => window.bodyReads), [])
  await page.fill('#history-query', '关键词')
  await page.waitForFunction(
    () => document.querySelectorAll('#books span').length === 1,
  )
  await title.click()
  await page.locator('#older').waitFor()
  assert.ok(
    await page.evaluate(
      (key) => window.bodyReads.filter((k) => k === key).length >= 2,
      id,
    ),
  )
  const tail = await page.locator('#thread article').last().elementHandle()
  await page.click('#older')
  assert.ok(await tail.evaluate((node) => node.isConnected))
  assert.equal(await page.locator('#thread article').count(), 120)
  await page.getByText('深处的关键词', { exact: true }).waitFor()
  await page.fill('#input', '未发送草稿')
  await page.reload()
  await page.waitForFunction(
    () => document.querySelector('#input').value === '未发送草稿',
  )
  await page.locator('#older').waitFor()
  assert.equal(await page.locator('#thread article').count(), 60)
})

test('version checks continue past a server cap and detect a later deletion', async (t) => {
  const { page } = await fixture(t)
  const rows = Array.from({ length: 101 }, (_, i) => ({
    owner_id: user.id,
    id: '10000000-0000-4000-8000-' + String(i).padStart(12, '0'),
    version: crypto.randomUUID(),
    edited_ms: i,
    pinned: false,
    removed: false,
    messages: [['我', '分页记录' + i]],
  }))
  const limits = []
  let details = 0
  await page.route('**/rest/v1/xwork_chat_history*', (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const query = new URL(route.request().url()).searchParams
    const id = query.get('id')
    let json
    if (query.get('select') === 'id,version') {
      limits.push(query.get('limit'))
      json = rows
        .filter((row) => !id || row.id > id.slice(3))
        .slice(0, 100)
        .map(({ id, version }) => ({ id, version }))
    } else {
      details++
      json = rows.filter((row) => id.includes(row.id))
    }
    return route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': origin } })
  })
  await page.goto(origin + '/chat-lite/')
  await page.getByText('云端已同步').waitFor()
  const last = page.getByText('分页记录100', { exact: true })
  await last.waitFor()
  assert.deepEqual(limits, ['1000', '1000'])
  assert.equal(details, 11)
  Object.assign(rows.at(-1), {
    version: crypto.randomUUID(),
    removed: true,
    messages: [],
  })
  await page.reload()
  await page.getByText('云端已同步').waitFor()
  assert.equal(await last.count(), 0)
  assert.equal(limits.length, 4)
  assert.equal(details, 12)
})

async function interruptibleStream(page, partial) {
  await page.evaluate((partial) => {
    const fetch = window.fetch
    window.fetch = (url, options) => {
      if (!String(url).endsWith('/stream')) return fetch(url, options)
      return Promise.resolve(
        new Response(
          new ReadableStream({
            start(out) {
              const emit = (value) =>
                out.enqueue(
                  new TextEncoder().encode(JSON.stringify(value) + '\n'),
                )
              emit({ type: 'accepted', prep: 1 })
              if (partial) emit({ type: 'delta', text: '已收到第一段' })
              window.addDelta = () => emit({ type: 'delta', text: '第二段' })
            },
          }),
        ),
      )
    }
  }, partial)
}
async function checkpoints(page) {
  return page.evaluate(async (uid) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('xwork.threads.v2.' + uid)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const rows = await new Promise((resolve, reject) => {
      const req = db.transaction('threads').objectStore('threads').getAll()
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    db.close()
    return rows.filter((r) => r.id[0] === 'turn-v1')
  }, user.id)
}
test('reload before first token keeps the sent question and a separate draft without replay', async (t) => {
  const { page, submit, state } = await startTools(t)
  await interruptibleStream(page, false)
  await submit('未收到回答的问题')
  await page.getByText(/正在等待 gpt/).waitFor()
  assert.equal((await checkpoints(page))[0].question, '未收到回答的问题')
  await page.fill('#input', '下一条草稿')
  await page.reload()
  await page.getByText('查看中断记录').click()
  await page.getByText('未收到回答的问题', { exact: true }).waitFor()
  await page.getByText('保存到历史', { exact: true }).click()
  await page
    .locator('#books span')
    .filter({ hasText: '未收到回答的问题' })
    .waitFor({ state: 'attached' })
  assert.equal(await page.inputValue('#input'), '下一条草稿')
  assert.deepEqual(await checkpoints(page), [])
  assert.equal(state.requests.includes('/v2/chat/stream'), false)
})
test('partial answer survives reload and only continues manually; active sibling is protected', async (t) => {
  const { page, submit, state } = await startTools(t)
  await interruptibleStream(page, true)
  await submit('中断示例')
  await page.getByText('正在回复…').waitFor()
  const other = await page.context().newPage()
  await other.goto(origin + '/chat-lite/')
  await other.getByText('正在同步…').waitFor()
  assert.equal(await other.getByText('查看中断记录').isVisible(), false)
  await other.close()
  await page.evaluate(() => window.addDelta())
  await page.getByText('已收到第一段第二段').waitFor()
  await page.reload()
  await page.getByText('查看中断记录').click()
  await page.getByText('已收到第一段第二段').waitFor()
  await page.getByText('保存到历史', { exact: true }).click()
  await page.locator('#more').waitFor()
  assert.deepEqual(await checkpoints(page), [])
  assert.equal(state.requests.includes('/v2/chat/stream'), false)
  await page.click('#more')
  await page.locator('#send:enabled').waitFor()
  assert.equal(state.body.messages[1].content, '已收到第一段第二段')
  assert.equal(state.requests.filter((p) => p === '/v2/chat/stream').length, 1)
  await page.reload()
  await page.locator('#books span').first().waitFor({ state: 'attached' })
  assert.deepEqual(await checkpoints(page), [])
})
test('temporary messages never create recovery records', async (t) => {
  const { page, submit } = await startTools(t)
  await page.click('#menu')
  await page.click('#temp')
  await interruptibleStream(page, true)
  await submit('临时问题')
  await page.getByText('已收到第一段').waitFor()
  assert.deepEqual(await checkpoints(page), [])
  await page.reload()
  await page.getByText('正在同步…').waitFor({ state: 'attached' })
  assert.deepEqual(await checkpoints(page), [])
})
test('a changed or deleted base cannot be overwritten by recovery from two tabs', async (t) => {
  const { page, submit, state } = await startTools(t)
  await submit('旧记录')
  await page.locator('#books span').waitFor({ state: 'attached' })
  await interruptibleStream(page, true)
  await submit('中断问题')
  await page.getByText('正在回复…').waitFor()
  await page.reload()
  const review = page.getByText('查看中断记录')
  await review.waitFor()
  const other = await page.context().newPage()
  await other.goto(origin + '/chat-lite/')
  await other.getByText('查看中断记录').click()
  await page.click('#menu')
  page.once('dialog', (d) => d.accept())
  await page.locator('#books .del').click()
  await page.locator('#books span').waitFor({ state: 'detached' })
  await page.click('#new')
  await review.click()
  await page.getByText('保存到历史', { exact: true }).click()
  await page.locator('#more').waitFor()
  assert.doesNotMatch(await page.locator('#thread').innerText(), /旧记录/)
  await other.getByText('保存到历史', { exact: true }).click()
  await other.getByText('查看中断记录').waitFor({ state: 'hidden' })
  await page.reload()
  await page.locator('#books span').first().waitFor({ state: 'attached' })
  assert.equal(await page.locator('#books span').count(), 1)
  assert.deepEqual(await checkpoints(page), [])
  assert.equal(state.requests.filter((p) => p === '/v2/chat/stream').length, 1)
})
test('storage errors warn without blocking an ordinary reply or changing its content', async (t) => {
  const { page, submit } = await startTools(t)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (value.id?.[0] === 'turn-v1') {
        this.transaction.abort()
        return
      }
      return put.call(this, value, ...args)
    }
  })
  await submit('本机存储异常')
  await page.getByText('本机暂时无法保存进度，请勿关闭页面').waitFor()
  await page.locator('#thread article').filter({ hasText: 'OK' }).waitFor()
  await page.locator('#books span').waitFor({ state: 'attached' })
  assert.deepEqual(await checkpoints(page), [])
})

test('closed tab recovers only its own pending turn, appending to unchanged history once', async (t) => {
  const { page, submit, state } = await startTools(t)
  const context = page.context()
  await submit('已完成问题')
  await page.locator('#books span').waitFor({ state: 'attached' })
  await interruptibleStream(page, true)
  await submit('继续追问')
  await page.getByText('正在回复…').waitFor()
  assert.equal((await checkpoints(page))[0].answer, '已收到第一段')
  await page.close()
  const reopened = await context.newPage()
  reopened.setDefaultTimeout(7000)
  await reopened.goto(origin + '/chat-lite/')
  await reopened.getByText('查看中断记录').click()
  await reopened.getByText('保存到历史', { exact: true }).click()
  await reopened.locator('#more').waitFor()
  assert.deepEqual(await reopened.locator('article.user').allTextContents(), [
    '已完成问题',
    '继续追问',
  ])
  assert.equal(await reopened.locator('#books span').count(), 1)
  assert.deepEqual(await checkpoints(reopened), [])
  assert.equal(state.requests.filter((p) => p === '/v2/chat/stream').length, 1)
})
test('discarding a pending turn clears only its checkpoint and keeps prior messages', async (t) => {
  const { page, submit } = await startTools(t)
  await submit('保留问题')
  await page.locator('#books span').waitFor({ state: 'attached' })
  await interruptibleStream(page, false)
  await submit('不保留问题')
  await page.getByText(/正在等待 gpt/).waitFor()
  await page.reload()
  await page.getByText('查看中断记录').click()
  page.once('dialog', (d) => d.accept())
  await page.getByText('放弃记录', { exact: true }).click()
  await page.getByText('查看中断记录').waitFor({ state: 'hidden' })
  await page.reload()
  await page.click('#menu')
  await page.locator('#books span').click()
  assert.deepEqual(await page.locator('article.user').allTextContents(), [
    '保留问题',
  ])
  assert.deepEqual(await checkpoints(page), [])
})

test('interrupted review is scoped to its owner and hidden in a temporary conversation', async (t) => {
  const { page, submit } = await startTools(t)
  await interruptibleStream(page, false)
  await submit('原账号待确认问题')
  await page.getByText(/正在等待 gpt/).waitFor()
  await page.reload()
  const review = page.getByText('查看中断记录')
  await review.waitFor()
  await page.click('#menu')
  await page.click('#temp')
  assert.equal(await review.isVisible(), false)
  await page.click('#menu')
  await page.click('#new')
  await review.click()
  await page.getByText('原账号待确认问题', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.XworkAuth.getUser = () => ({
      id: '00000000-0000-4000-8000-000000000002',
    })
    window.dispatchEvent(new Event('xwork-auth-change'))
  })
  await page.getByText('正在同步…').waitFor({ state: 'attached' })
  assert.equal(await review.isVisible(), false)
  assert.equal(
    await page.getByText('原账号待确认问题', { exact: true }).count(),
    0,
  )
  await page.reload()
  await review.click()
  await page.getByText('原账号待确认问题', { exact: true }).waitFor()
})

test('Chat install is opt-in, consumes each prompt once and preserves the draft and thread', async (t) => {
  const { page, submit, state } = await startTools(t)
  await submit('安装前的对话')
  await page.locator('#books span').waitFor({ state: 'attached' })
  await page.fill('#input', '安装时保留的草稿')
  await page.click('#menu')
  const install = page.getByRole('button', { name: '安装 Chat' })
  await install.click()
  await page.getByText('安装 Xwork Chat', { exact: true }).waitFor()
  await page.getByText(/Safari 打开此页/).waitFor()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  assert.equal(
    await page.evaluate(() => {
      window.promptCount = 0
      const event = new Event('beforeinstallprompt', { cancelable: true })
      event.prompt = async () => {
        window.promptCount++
        return { outcome: 'dismissed' }
      }
      window.dispatchEvent(event)
      return event.defaultPrevented && window.promptCount === 0
    }),
    true,
  )
  await install.click()
  assert.equal(await page.evaluate(() => window.promptCount), 1)
  await install.click()
  await page.getByText('安装 Xwork Chat', { exact: true }).waitFor()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')))
  assert.ok(await install.isHidden())
  assert.equal(await page.inputValue('#input'), '安装时保留的草稿')
  assert.deepEqual(await page.locator('article.user').allTextContents(), [
    '安装前的对话',
  ])
  assert.equal(state.requests.filter((p) => p === '/v2/chat/stream').length, 1)
  await page.reload()
  await page.waitForFunction(
    () => document.querySelector('#input').value === '安装时保留的草稿',
  )
  assert.deepEqual(await page.locator('article.user').allTextContents(), [
    '安装前的对话',
  ])
})

test('standalone and Apple home screen hide install, keep navigation and respect theme and safe insets', async (t) => {
  const { page } = await fixture(t, true, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  await page.addInitScript(() => {
    const media = window.matchMedia.bind(window)
    window.matchMedia = (q) =>
      q === '(display-mode: standalone)' && location.hash === '#standalone'
        ? { matches: true }
        : media(q)
    Object.defineProperty(navigator, 'standalone', {
      value: location.hash === '#apple',
    })
  })
  for (const kind of ['standalone', 'apple']) {
    await page.goto(origin + '/chat-lite/#' + kind)
    await page.reload()
    await page.waitForFunction(() => document.querySelector('#install-chat'))
    await page.evaluate(() => {
      const root = document.documentElement
      root.style.setProperty('--safe-top', '54px')
      root.style.setProperty('--safe-bottom', '34px')
    })
    await page.click('#menu')
    assert.ok(await page.locator('#install-chat').isHidden())
    assert.ok(await page.getByText('返回工具站').isVisible())
    const theme = page.locator('meta[name=theme-color]')
    const previous = await theme.getAttribute('content')
    await page.getByRole('button', { name: '外观' }).click()
    assert.notEqual(await theme.getAttribute('content'), previous)
    const auth = await page.locator('#auth-open').boundingBox()
    assert.ok(auth.y + auth.height <= 844 - 34)
    await page.locator('#shade').click({ position: { x: 380, y: 120 } })
    assert.ok((await page.locator('#menu').boundingBox()).y >= 54)
    await page.setViewportSize({ width: 844, height: 390 })
    await page.evaluate(() => {
      for (const [edge, value] of Object.entries({
        top: 0,
        bottom: 21,
        left: 48,
        right: 48,
      }))
        document.documentElement.style.setProperty(
          '--safe-' + edge,
          value + 'px',
        )
    })
    assert.ok(
      await page.evaluate(() =>
        ['#input', '#send', '#model', '#save'].every((selector) => {
          const target = document.querySelector(selector)
          const r = target.getBoundingClientRect()
          return (
            r.x >= 48 &&
            r.right <= innerWidth - 48 &&
            r.bottom <= innerHeight - 21 &&
            target.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            )
          )
        }),
      ),
    )
    await page.setViewportSize({ width: 390, height: 844 })
  }
})

test('a backdrop tap closes only the mobile sheet and preserves the draft', async (t) => {
  const { page } = await fixture(t, true, {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  })
  await page.goto(origin + '/chat-lite/')
  await page.fill('#input', '保留这段草稿')
  await page.tap('#menu')
  const install = page.locator('#install-chat')
  const sheet = page.locator('dialog.sheet')
  await install.tap()
  await sheet.tap({ position: { x: 6, y: 20 } })
  assert.ok(await sheet.isVisible())
  await page.touchscreen.tap(10, 10)
  await sheet.waitFor({ state: 'hidden' })
  assert.ok(await install.isVisible())
  await install.tap()
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'hidden' })
  assert.ok(await install.isVisible())
  assert.equal(await page.inputValue('#input'), '保留这段草稿')
})

test('login backdrop dismisses on click but not dragging out of the dialog', async (t) => {
  const { page, state } = await fixture(t, false)
  await page.goto(origin + '/chat-lite/')
  await page.fill('#input', 'draft')
  await page.click('#send')
  const login = page.locator('#auth-dialog')
  await login.waitFor()
  const box = await login.boundingBox()
  await page.mouse.move(box.x + 15, box.y + 15)
  await page.mouse.down()
  await page.mouse.move(5, 5)
  await page.mouse.up()
  assert.ok(await login.isVisible())
  await page.mouse.click(5, 5)
  await login.waitFor({ state: 'hidden' })
  assert.equal(await page.inputValue('#input'), 'draft')
  assert.deepEqual(state.requests, [])
})

test('photo backdrop closes the preview without removing the attachment', async (t) => {
  const { page } = await startTools(t)
  await addSelection(page, [{
    name: '照片.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  }])
  const preview = page.getByRole('button', { name: '预览 照片.png' })
  await preview.click()
  await page.locator('.photo-scroll img').click()
  await page.locator('.photo-scroll.zoomed').waitFor()
  await page.getByText('适应屏幕', { exact: true }).click()
  await page.locator('.photo-scroll').click({ position: { x: 5, y: 5 } })
  await page.locator('dialog.sheet').waitFor({ state: 'hidden' })
  assert.ok(await preview.isVisible())
})

test('admin invites a new user with a personal chat limit', async (t) => {
  const { page, state } = await fixture(t, true, { viewport: { width: 390, height: 844 } })
  await page.goto(origin + '/admin/#users')
  await page.locator('[data-invite]:visible').click()
  await page.fill('#new-email', 'NEW@example.org')
  await page.uncheck('#new-access')
  await page.fill('#invite-limit', '12')
  await page.getByText('发送邀请', { exact: true }).click()
  await page.getByText(/邀请邮件已提交至/).waitFor()
  assert.deepEqual(state.invite, { email: 'new@example.org', chat: true, enabled: false, limit: 12 })
  await page.locator('[data-add-user]:visible').click()
  assert.equal(await page.locator('#invite-fields').isVisible(), false)
})

for (const width of [390, 1366]) {
  test('mail quota thresholds and recovery ' + width, async t => {
    const { page, state } = await fixture(t, true, { viewport: { width, height: 844 } })
    await page.goto(origin + '/admin/#overview')
    const alert = page.locator('#mail-alert')
    const refresh = async () => {
      await page.click('#mail-refresh')
      await page.waitForSelector('#mail-refresh:enabled')
    }
    await page.getByText('今日已发送 78 封').waitFor()
    await page.getByText('剩余 21 封', { exact: true }).waitFor()
    assert.equal(await alert.isVisible(), false)
    state.daily = 80
    await refresh()
    await alert.waitFor()
    assert.match(await alert.innerText(), /仅剩 20 封/)
    await page.locator('[data-view=users]').click()
    await page.locator('[data-panel=users] #mail-panel').waitFor()
    state.monthly = 2850
    await refresh()
    assert.match(await alert.innerText(), /本月邮件额度仅剩 150 封/)
    assert.equal(await alert.getAttribute('class'), 'urgent')
    state.daily = 101
    await refresh()
    assert.match(await alert.innerText(), /今日邮件额度已用完/)
    assert.equal(await page.locator('#mail-panel').evaluate(el => el.scrollWidth <= el.clientWidth), true)
    await page.locator('[data-view=audit]').click()
    assert.equal(await alert.isVisible(), true)
    await page.locator('[data-view=overview]').click()
    state.mailError = true
    await refresh()
    await page.getByText(/邮件用量暂不可用/).waitFor()
    state.mailError = false
    state.daily = state.monthly = 0
    await refresh()
    await page.getByText('剩余 100 封', { exact: true }).waitFor()
    assert.equal(await alert.isVisible(), false)
  })
}

for (const width of [390,1366]) test('directory, model scope and global budget '+width,async t=>{
  const {page,state}=await fixture(t,true,{viewport:{width,height:844}})
  await page.goto(origin+'/admin/#users')
  await page.getByRole('button',{name:user.email,exact:true}).click()
  await page.getByText(/本月 2 次/).waitFor()
  await page.getByLabel('跟随全站可用模型').uncheck()
  await page.locator('#account-body').getByLabel('gpt-5.4-mini').uncheck()
  await page.locator('#account-body').getByLabel('每日预算（美元）').fill('1')
  await page.getByRole('button',{name:'保存个人预算和模型'}).click()
  await page.locator('#confirm-dialog [value=confirm]').click()
  await page.locator('#account-dialog').waitFor({state:'hidden'})
  assert.deepEqual(state.saved.budget,{email:user.email,models:['gpt-6.2-sol'],daily:1,monthly:null})
  await page.locator('[data-view=costs]').click()
  await page.getByText('用户消费排行').waitFor()
  assert.match(await page.locator('#cost-root').innerText(),/0\.0007/)
  await page.getByRole('button',{name:'预算与定价'}).click()
  await page.locator('#cost-root').getByLabel('每月预算（美元）').fill('0')
  await page.getByRole('button',{name:'保存预算及价格'}).click()
  await page.locator('#confirm-dialog [value=confirm]').click()
  await page.waitForResponse(r=>r.url().endsWith('/api/admin/overview'))
  assert.equal(state.saved.budget.monthly,0)
  await page.locator('[data-view=users]').click()
  await page.getByRole('button',{name:user.email,exact:true}).click()
  await page.getByRole('button',{name:'停用账号',exact:true}).click()
  await page.locator('#confirm-dialog [value=confirm]').click()
  await page.locator('#account-dialog').waitFor({state:'hidden'})
  assert.equal(state.account.action,'disable')
})

for (const width of [360, 768, 1366]) {
  test('cost layout, history and pricing drafts ' + width, async t => {
    const {page,state} = await fixture(t,true,{viewport:{width,height:800}})
    await page.goto(origin+'/admin/#costs')
    const root = page.locator('#cost-root')
    const choose = name => root.getByRole('button',{name,exact:true}).click()
    await root.getByText('用户消费排行').waitFor()
    assert.match(await root.innerText(), /剩余 \$9\.9993/)
    await choose('今日')
    await choose('模型排行')
    assert.equal(await root.getByRole('button',{name:'今日',exact:true}).getAttribute('aria-pressed'),'true')
    for (const name of ['模型排行','用户排行','调用明细','预算与定价']) {
      await choose(name)
      if (name === '调用明细') {
        await root.getByText('用量回执',{exact:true}).waitFor()
        await choose('每日汇总')
        await root.getByText('近 30 天有调用的日期').waitFor()
      }
      assert.ok(await root.evaluate(el=>el.scrollWidth<=el.clientWidth &&
        Array.from(el.querySelectorAll('.table-wrap')).every(t=>t.scrollWidth<=t.clientWidth)),name)
    }
    const field = root.getByLabel('gpt-6.2-sol 输入')
    await field.fill('3.25')
    await choose('用户排行')
    await choose('预算与定价')
    assert.equal(await field.inputValue(),'3.25')
    await choose('保存预算及价格')
    await page.locator('#confirm-dialog [value=cancel]').click()
    assert.equal(state.saved,undefined)
    assert.equal(await field.inputValue(),'3.25')
  })
}

for(const width of [360,1366]) test('dashboard metrics, trend and confirmed test mail '+width,async t=>{
  const {page,state}=await fixture(t,true,{viewport:{width,height:844}})
  await page.goto(origin+'/admin/#overview')
  const dash=page.locator('#dashboard')
  await dash.getByText('注册用户').waitFor()
  assert.equal(await dash.locator('li').count(),7)
  assert.match(await dash.innerText(),/0\.0007/)
  assert.match(await dash.innerText(),/合计 2 次/)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  const test=page.getByRole('button',{name:'发送测试邮件'})
  await test.click()
  await page.locator('#confirm-dialog [value=cancel]').click()
  assert.equal(state.testMail,undefined)
  await test.click()
  await page.locator('#confirm-dialog [value=confirm]').click()
  await page.getByText('测试邮件已提交至发信服务。').waitFor()
  assert.deepEqual(state.testMail,{})
})

for(const width of [360,768,1366]) test('on-demand trends and member filters '+width,async t=>{
  const {page,state}=await fixture(t,true,{viewport:{width,height:800}})
  state.directory=Array.from({length:24},(_,i)=>({id:'id'+i,email:'account'+i+'@example.org',registered:'2026-10-01',disabled:i===3,expires:i===2?Date.now()+86400000:null}))
  state.directory.push({...user,registered:'2026-10-02',lastLogin:'2026-12-01'})
  await page.goto(origin+'/admin/#users')
  await page.getByText('25 / 25 条记录').waitFor()
  const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.table-wrap')].every(t=>t.scrollWidth<=t.clientWidth)))
  await fits()
  assert.equal(await page.locator('#user-rows tr').count(),20)
  await page.locator('#pick-all').check()
  await page.locator('#users-next').click()
  assert.ok(await page.locator('#apply-members').isDisabled())
  assert.equal(await page.locator('#user-rows tr').count(),5)
  await page.locator('#member-state').selectOption({label:'即将到期'})
  await page.getByRole('button',{name:'account2@example.org'}).waitFor()
  await page.locator('#clear-members').click()
  await page.locator('#member-order').selectOption('calls')
  await page.locator('#chat-filter').selectOption('enabled')
  assert.equal(await page.locator('#user-rows tr').count(),1)
  await page.getByRole('button',{name:user.email,exact:true}).click()
  await page.getByText('本月分模型用量').click()
  await page.getByText(/gpt-6.2-sol · 2 次/).waitFor()
  await page.locator('#account-close').click()
  await page.locator('[data-view=costs]').click()
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  await page.getByText('用户消费排行').waitFor()
  assert.equal(state.trends,undefined)
  await click('使用趋势')
  await page.getByText('模型调用占比').waitFor()
  await fits()
  await click('近 30 天')
  const slider=page.getByLabel('选择趋势日期')
  await page.locator('input[type=range][max="29"]').waitFor()
  await slider.press('Home')
  await page.getByText(/2026-11-17 · 0 次/).waitFor()
  await page.locator('.trend-cards button').filter({hasText:'活跃用户'}).click()
  await click('近 7 天')
  await page.locator('input[type=range][max="6"]').waitFor()
  assert.deepEqual(state.trends,[7,30])
  assert.equal(state.saved,undefined)
})

for(const width of [360,768,1366])test('reconcile UTC and manual statements '+width,async t=>{
 const {page,state}=await fixture(t,true,{viewport:{width,height:840}})
 await page.goto(origin+'/admin/#costs')
 await page.getByText('用户消费排行').waitFor()
 assert.equal(state.org,undefined)
 state.actual=1000
 const click=name=>page.getByRole('button',{name,exact:true}).click()
 await click('消费对账')
 await page.getByText('占实际消费 30.00%').waitFor()
 await page.getByText('+$0.0003',{exact:true}).waitFor()
 const fits=async()=>assert.ok(await page.locator('#cost-root').evaluate(el=>el.scrollWidth<=el.clientWidth))
 await fits()
 state.actual=0
 await click('刷新对账')
 await page.getByText(/实际消费为零/).waitFor()
 state.actual=null
 await click('刷新对账')
 await page.getByText(/未取得完整账单/).waitFor()
 await page.getByLabel('账单范围').selectOption('JST')
 await page.getByText('录入实际消费').click()
 await page.getByLabel('实际消费（美元）').fill('0.002')
 await fits()
 await click('保存账单')
 await page.locator('#confirm-dialog [value=confirm]').click()
 await page.getByText('手动账单已保存。').waitFor()
 assert.equal(state.statement.amount,2000)
 assert.equal(state.org,3)
 assert.equal(state.saved,undefined)
})
test('monthly organization response supplies daily costs without extra upstream calls',async t=>{
 const {page,state}=await fixture(t,true,{viewport:{width:390,height:810}})
 let times=0
 await page.route('**/api/admin/openai-costs',route=>{
 if(route.request().method()==='OPTIONS')return route.fallback()
 times++
 const day=new Date().toISOString().slice(0,10)
 return route.fulfill({headers:{'Access-Control-Allow-Origin':origin},json:{configured:true,micros:1234,total:1234,days:{[day]:500},through:day,checkedAt:Date.now()}})
 })
 await page.goto(origin+'/admin/#costs')
 await page.getByRole('button',{name:'消费对账'}).click()
 await page.getByText(/查询结果缓存/).waitFor()
 await page.getByLabel('账期类型').selectOption('date')
 await page.getByText('$0.0005',{exact:true}).waitFor()
 assert.equal(times,1)
})
