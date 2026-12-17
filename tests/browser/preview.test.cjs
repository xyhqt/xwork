const { test } = require('node:test')
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
test('built site serves both entry points, delays downloader and switches tools without JS errors', async (t) => {
  const { startServer } = await import('../../scripts/dev.js')
  const site = await startServer({
    port: 0,
    liveReload: false,
    directory: path.resolve(__dirname, '../../_site'),
  })
  t.after(() => site.close())
  const browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || undefined,
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1366, height: 820 } })
  const errors = [],
    loads = []
  page.setDefaultTimeout(5000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
    loads.push(r.url())
  })
  await page.route('**/*', (r) =>
    r
      .request()
      .url()
      .startsWith(site.url + '/')
      ? r.continue()
      : r.abort(),
  )
  await page.goto(site.url)
  assert.equal(loads.filter((u) => u.includes('image-downloader.js')).length, 0)
  await page
    .locator('[data-tool="timestamp-converter"] .feature-select:visible')
    .first()
    .click()
  await page.locator('#timestamp-converter.active').waitFor()
  await page.evaluate(() => {
    window.XworkAuth.canDownload = () => true
    window.dispatchEvent(
      new CustomEvent('xwork-download-access-change', {
        detail: { allowed: true },
      }),
    )
  })
  await page.waitForFunction(
    () => !document.querySelector('#image-downloader').inert,
  )
  assert.equal(loads.filter((u) => u.includes('image-downloader.js')).length, 1)
  await page.goto(site.url + '/chat-lite/')
  await page.locator('#input').fill('test')
  assert.equal(await page.locator('#input').inputValue(), 'test')
  assert.deepEqual(errors, [])
})
