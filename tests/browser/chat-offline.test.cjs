const { test } = require('node:test')
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const https = require('node:https')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const origin = 'https://tools.xyh.com.de'
const entry = origin + '/chat-lite/'
const key = 'xwork-auth-wkwnfzspbwvjieqojhhg.supabase.co'

// Test the unmodified production build including service worker network
// requests (which are not all interceptable via page.route).
async function launch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-offline-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=tools.xyh.com.de',
      '-keyout',
      'key',
      '-out',
      'cert',
    ],
    { cwd: dir, stdio: 'ignore' },
  )
  const { publicFiles } = await import('../../scripts/public-files.js')
  const types = {
    '.css': 'text/css',
    '.html': 'text/html',
    '.png': 'image/png',
    '.js': 'application/javascript',
    '.webmanifest': 'application/manifest+json',
  }
  const network = { down: false, update: false }
  const server = https.createServer(
    {
      key: fs.readFileSync(path.join(dir, 'key')),
      cert: fs.readFileSync(path.join(dir, 'cert')),
    },
    (req, res) => {
      if (network.down) return req.socket.destroy()
      const url = new URL(req.url, origin)
      if (network.badEntry && url.pathname === '/chat-lite/')
        return res.writeHead(503).end('temporarily unavailable')
      const file =
        url.pathname.slice(1) + (url.pathname.endsWith('/') ? 'index.html' : '')
      if (!publicFiles.includes(file)) return res.writeHead(404).end()
      const body = fs.readFileSync(path.resolve(__dirname, '../../_site', file))
      res.writeHead(200, {
        'content-type': types[path.extname(file)] || 'text/plain',
        'cache-control': 'no-store',
      })
      if (network.update && req.url === '/chat-lite/sw.js')
        return res.end(
          body.toString().replace('"version":"', '"version":"next-'),
        )
      res.end(body)
    },
  )
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || undefined,
    args: [
      '--no-proxy-server',
      '--ignore-certificate-errors',
      '--host-resolver-rules=MAP tools.xyh.com.de 127.0.0.1:' +
        server.address().port +
        ', MAP * ~NOTFOUND',
    ],
  })
  t.after(() => browser.close())
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  })
  context.setDefaultTimeout(7000)
  const errors = []
  context.on('page', (p) =>
    p.on('pageerror', (error) => errors.push(error.message)),
  )
  t.after(() => assert.deepEqual(errors, []))
  const user = { id: randomUUID(), email: 'test@example.org' }
  const row = {
    id: randomUUID(),
    version: randomUUID(),
    owner_id: user.id,
    edited_ms: Date.now(),
    pinned: false,
    removed: false,
    messages: [
      ['设置', JSON.stringify({ star: true })],
      ['我', '离线阅读测试'],
      ['gpt-5.4-mini', '**已保存在本机**'],
    ],
  }
  const calls = []
  await context.route(
    /^https:\/\/(chat\.xyh\.com\.de|[^/]+\.supabase\.co)\//,
    (route) => {
      const req = route.request()
      if (network.down) return route.abort()
      const headers = {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Headers':
          'Content-Type,Authorization,apikey,prefer',
        'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
      }
      if (req.method() === 'OPTIONS')
        return route.fulfill({ status: 204, headers })
      const url = new URL(req.url())
      calls.push(req.method() + ' ' + url.pathname)
      if (url.pathname === '/v2/chat/config' && network.unavailable)
        return route.fulfill({
          status: 503,
          headers,
          body: 'Service unavailable',
        })
      if (url.pathname === '/v2/chat/config')
        return route.fulfill({
          headers,
          json: { models: ['gpt-5.4-mini'], defaultModel: 'gpt-5.4-mini' },
        })
      if (url.pathname === '/rest/v1/rpc/xwork_append_history') {
        const body = req.postDataJSON()
        if (body.p_base !== row.version)
          return route.fulfill({ headers, json: [] })
        Object.assign(row, { version: body.p_next, pinned: body.p_pinned })
        return route.fulfill({ headers, json: [{ version: row.version }] })
      }
      if (
        url.pathname !== '/rest/v1/xwork_chat_history' ||
        req.method() !== 'GET'
      )
        return route.abort()
      return route.fulfill({
        headers,
        json: [
          url.searchParams.get('select') === '*'
            ? row
            : { id: row.id, version: row.version },
        ],
      })
    },
  )
  const page = await context.newPage()
  await page.goto(entry)
  await page.evaluate(
    ({ key, user }) =>
      localStorage.setItem(
        key,
        JSON.stringify({
          user,
          access_token: 'fixture',
          refresh_token: 'fixture',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          token_type: 'bearer',
        }),
      ),
    { key, user },
  )
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await page.reload()
  await page.getByText('云端已同步').waitFor({ state: 'attached' })
  async function offline(value) {
    network.down = value
    await context.setOffline(value)
  }
  return { context, page, calls, row, offline, network }
}

test('Chat cold starts offline, reads only local history and reconciles on reconnect', async (t) => {
  const { context, page, calls, row, offline } = await launch(t)
  const paths = await page.evaluate(async () => {
    const cache = await caches.open(
      (await caches.keys()).find((k) => k.startsWith('xwork-chat-shell-')),
    )
    return (await cache.keys()).map((req) => new URL(req.url).pathname)
  })
  assert.equal(paths.length, 13)
  assert.ok(paths.every((p) => /\.(css|js|png|webmanifest)$/.test(p)))
  await offline(true)
  await page.close()
  const reader = await context.newPage()
  await reader.goto(entry)
  await reader
    .locator('html[data-cached-start][data-offline] #offline-status')
    .waitFor()
  await reader.click('#menu')
  await reader.locator('#history-query').fill('已保存在本机')
  await reader.getByLabel('对话分类').selectOption('star')
  await reader.locator('#books span').click()
  await reader.locator('#thread strong').waitFor()
  assert.equal(
    await reader.locator('#thread strong').textContent(),
    '已保存在本机',
  )
  await reader.fill('#input', '离线草稿')
  await reader.press('#input', 'Enter')
  assert.equal(await reader.inputValue('#input'), '离线草稿')
  for (const id of ['save', 'send', 'details'])
    assert.equal(await reader.locator('#' + id).isVisible(), false)
  row.version = randomUUID()
  row.messages.push(['我', '其他设备新增'], ['gpt-5.4-mini', '已更新'])
  await offline(false)
  await reader.getByText('其他设备新增', { exact: true }).waitFor()
  await reader.getByText('云端已同步').waitFor({ state: 'attached' })
  assert.ok(await reader.locator('#send').isVisible())
  assert.equal(await reader.inputValue('#input'), '离线草稿')
  await offline(true)
  await reader.locator('#offline-status').waitFor()
  row.version = randomUUID()
  row.removed = true
  row.messages = []
  await offline(false)
  await reader.locator('#thread').waitFor({ state: 'hidden' })
  assert.equal(await reader.inputValue('#input'), '离线草稿')
  assert.ok(calls.every((c) => c.startsWith('GET ')))
})

test('a queued pin syncs once after offline reload, while a signed-out reader cannot see the saved thread', async (t) => {
  const { page, calls, row, offline } = await launch(t)
  await page.click('#menu')
  await page.locator('#books span').click()
  await page.click('#save')
  await page.getByText('已存本机 · 待同步').waitFor({ state: 'attached' })
  await offline(true)
  await page.reload()
  await page.locator('#books span').waitFor({ state: 'attached' })
  assert.equal(row.pinned, false)
  await offline(false)
  await page.getByText('云端已同步').waitFor({ state: 'attached' })
  assert.equal(row.pinned, true)
  assert.equal(calls.filter((c) => c.startsWith('POST ')).length, 1)
  await offline(true)
  await page.evaluate((key) => localStorage.removeItem(key), key)
  await page.reload()
  await page.getByText(/需有效登录/).waitFor()
  assert.equal(await page.locator('#books span').count(), 0)
  assert.equal(await page.getByText('离线阅读测试').count(), 0)
})

test('a new Chat worker waits without refreshing an open editor or changing unrelated caches', async (t) => {
  const { page, network, context } = await launch(t)
  await page.fill('#input', '更新前的草稿')
  await page.evaluate(() => caches.open('another-application').then(() => true))
  network.update = true
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    await registration.update()
  })
  await page.waitForFunction(
    async () => !!(await navigator.serviceWorker.ready).waiting,
  )
  assert.equal(await page.inputValue('#input'), '更新前的草稿')
  const names = await page.evaluate(() => caches.keys())
  assert.ok(names.includes('another-application'))
  assert.equal(names.filter((k) => k.startsWith('xwork-chat-shell-')).length, 2)
  const apply = page.getByRole('button', { name: '立即更新' })
  await apply.click()
  await page.getByText(/请先处理草稿/).waitFor()
  assert.equal(await page.inputValue('#input'), '更新前的草稿')
  await page.fill('#input', '')
  const sibling = await context.newPage()
  await sibling.goto(entry)
  await sibling.fill('#input', '另一窗口草稿')
  await sibling.getByRole('button', { name: '稍后', exact: true }).click()
  assert.equal(await sibling.locator('#chat-update').isVisible(), false)
  await apply.click()
  await page.getByText(/请先关闭其他/).waitFor()
  assert.equal(await sibling.inputValue('#input'), '另一窗口草稿')
  await sibling.close()
  await Promise.all([page.waitForEvent('domcontentloaded'), apply.click()])
  await page.getByText('云端已同步').waitFor({ state: 'attached' })
  assert.ok(
    await page.evaluate(async () =>
      (await caches.keys()).includes('another-application'),
    ),
  )
})

test('cached startup survives an unavailable origin, config retry and focus bursts preserve the editor', async (t) => {
  const { page, network, calls } = await launch(t)
  network.badEntry = true
  await page.goto(entry + '?source=mobile')
  await page
    .locator('html[data-cached-start] #books span')
    .waitFor({ state: 'attached' })
  network.down = true
  await page.reload()
  await page
    .locator('html[data-cached-start] #books span')
    .waitFor({ state: 'attached' })
  await page.locator('html[data-offline] #offline-status').waitFor()
  assert.equal(await page.locator('#send').isVisible(), false)
  await page.fill('#input', '不要自动发送')
  network.down = false
  network.unavailable = true
  await page.getByRole('button', { name: '重新连接' }).click()
  await page.getByText('聊天服务暂不可用').waitFor()
  network.unavailable = false
  await page.getByRole('button', { name: '重新连接' }).click()
  await page.locator('#offline-status').waitFor({ state: 'hidden' })
  await page.getByText('云端已同步').waitFor({ state: 'attached' })
  const before = calls.length
  const result = page.waitForResponse((r) =>
    r.url().includes('/rest/v1/xwork_chat_history'),
  )
  await page.evaluate(() => {
    for (let i = 0; i < 6; i++) {
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))
    }
  })
  await result
  await page.getByText('云端已同步').waitFor({ state: 'attached' })
  assert.deepEqual(calls.slice(before), ['GET /rest/v1/xwork_chat_history'])
  assert.equal(await page.inputValue('#input'), '不要自动发送')
  assert.equal(
    calls.some((c) => c.includes('/stream')),
    false,
  )
})
