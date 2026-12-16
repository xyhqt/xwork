const { test } = require('node:test')
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const path = require('node:path')

test('text chat sends bounded context, renders safely, keeps failed draft and lets the user stop', async (t) => {
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || undefined,
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(3500)
  const posted = [],
    errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname !== 'xwork.test') return route.abort()
    if (url.pathname === '/v2/chat/stream') {
      posted.push(route.request().postDataJSON())
      if (posted.length === 3)
        return route.fulfill({
          status: 429,
          json: { type: 'error', code: 'limit' },
        })
      if (posted.length === 4) return
      return route.fulfill({
        contentType: 'application/x-ndjson',
        body: [
          { type: 'accepted', prep: 1 },
          { type: 'delta', text: '你', first: 30 },
          { type: 'delta', text: '好<img>' },
          { type: 'done', total: 40 },
        ]
          .map((v) => JSON.stringify(v) + '\n')
          .join(''),
      })
    }
    if (!['/', '/chat.css', '/chat.js', '/history.js'].includes(url.pathname))
      return route.abort()
    return route.fulfill({
      path: path.join(
        __dirname,
        '../../chat-lite',
        url.pathname === '/' ? 'index.html' : path.basename(url.pathname),
      ),
    })
  })
  await page.goto('https://xwork.test/')
  const send = async (q) => {
    await page.fill('#input', q)
    await page.click('#send')
  }
  await send('你好')
  await page.getByText('已完成', { exact: true }).waitFor()
  await page.getByText(/首字显示约/).waitFor()
  assert.equal(await page.locator('#thread img').count(), 0)
  await page.selectOption('#model', { label: 'gpt-5.4-mini' })
  await send('继续')
  await page.locator('#thread article').nth(3).waitFor()
  assert.deepEqual(
    posted[1].messages.map((m) => m.content),
    ['你好', '你好<img>', '继续'],
  )
  assert.equal(posted[1].model, 'gpt-5.4-mini')
  await send('这个问题保留')
  await page.getByText('本次额度已用完').waitFor()
  assert.equal(await page.inputValue('#input'), '这个问题保留')
  await send('停止测试')
  await page.getByRole('button', { name: '停止', exact: true }).click()
  await page.getByText('已停止', { exact: true }).waitFor()
  assert.equal(await page.inputValue('#input'), '停止测试')
  assert.deepEqual(errors, [])
})
