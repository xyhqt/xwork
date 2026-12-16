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
async function fixture(t, signed = true) {
  const page = await browser.newPage()
  const state = { requests: [], errors: [], history: 0 }
  page.on('pageerror', (e) => state.errors.push(e.message))
  page.setDefaultTimeout(7000)
  t.after(async () => {
    await page.close()
    assert.deepEqual(state.errors, [])
  })
  if (signed)
    await page.addInitScript((user) => {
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
  await page.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      p = url.pathname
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
        'Content-Type,Authorization,apikey,prefer',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    }
    const reply = (json) => route.fulfill({ json, headers })
    if (req.method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers })
    if (p.startsWith('/rest/v1/')) {
      state.history++
      return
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
        capabilities: {},
      })
    if (p === '/api/admin/me') return reply({ user, capabilities: {} })
    if (p === '/api/access') return reply({ allowed: true })
    if (url.hostname !== 'chat.xyh.com.de') return route.abort()
    state.requests.push(p)
    if (req.headers().authorization !== 'Bearer fixture')
      return route.fulfill({ status: 401, headers })
    if (p === '/v2/chat/cancel') {
      state.cancel = req.postDataJSON().id
      return route.fulfill({ status: 204, headers })
    }
    if (p === '/v2/chat/config')
      return reply({ models, defaultModel: models[1] })
    if (p === '/v2/chat/admin') {
      if (req.method() === 'POST') {
        state.saved = req.postDataJSON()
        settings = { ...settings, ...state.saved, version: 2 }
      }
      return reply(settings)
    }
    if (p === '/v2/chat/image') {
      state.lastForm = req.postDataBuffer().toString('latin1')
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
          { type: 'accepted', prep: 1 },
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
            text: state.long ? '好'.repeat(11000) : 'OK',
            first: 10,
          },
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
  await page.getByText('已完成', { exact: true }).waitFor()
  assert.equal(state.body.model, 'gpt-5.4-mini')
  assert.deepEqual(state.requests, ['/v2/chat/config', '/v2/chat/stream'])
  assert.equal(await page.locator('#site-links').isVisible(), true)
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
test('management reads settings and saves scopes only after confirmation', async (t) => {
  const { page, state } = await fixture(t)
  await page.goto(origin + '/admin/#lite')
  await page.getByLabel('全站每日上限').fill('9')
  await page.getByLabel('全站 图片每日上限').fill('4')
  await page.getByLabel('fixture@example.org 生图').uncheck()
  await page.getByLabel('fixture@example.org 允许聊天').uncheck()
  await page.getByLabel('新增账号邮箱').fill('new@example.org')
  await page.getByText('加入名单').click()
  await page.getByLabel('默认模型', { exact: true }).selectOption('gpt-6.2-sol')
  await page.getByText('保存聊天设置').click()
  assert.equal(state.saved, undefined)
  await page.click('#confirm-dialog [value=confirm]')
  await page.getByText('新版聊天设置已保存。').waitFor()
  assert.equal(state.saved.users.length, 2)
  assert.equal(state.saved.users[0].enabled, false)
  assert.equal(state.saved.limit, 9)
  assert.equal(state.saved.imageLimit, 4)
  assert.equal(state.saved.users[0].generate, false)
  assert.equal(state.saved.version, 1)
  assert.equal(state.saved.defaultModel, 'gpt-6.2-sol')
})
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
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
  await page.getByText('已完成', { exact: true }).waitFor()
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
  await page.click('#send')
  await page.getByText('已停止', { exact: true }).waitFor()
  assert.equal((await cancelled).postDataJSON().id, old)
  assert.equal(await page.inputValue('#input'), '暂停测试')
  state.hang = false
  await submit('立即重新发送')
  await page.getByText('已完成', { exact: true }).waitFor()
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
  await page.getByText('已完成', { exact: true }).waitFor()
  assert.equal(state.body.replaces, state.conflict)
  assert.equal(state.body.web, true)
  assert.equal(state.body.messages.length, 1)
  assert.equal(state.requests.filter((r) => r.endsWith('/stream')).length, 2)
})
