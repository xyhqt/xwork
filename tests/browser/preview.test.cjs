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

test('Chat PWA manifest is scoped to Chat and every icon loads at its declared size', async (t) => {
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
  const page = await browser.newPage()
  await page.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(site.url + '/')
      ? route.continue()
      : route.abort(),
  )
  await page.goto(site.url + '/chat-lite/')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Page.enable')
  const result = await cdp.send('Page.getAppManifest')
  assert.deepEqual(result.errors, [])
  assert.equal(result.url, site.url + '/chat-lite/manifest.webmanifest')
  const response = await fetch(result.url)
  assert.match(
    response.headers.get('content-type'),
    /^application\/manifest\+json/,
  )
  const manifest = JSON.parse(result.data)
  assert.equal(manifest.display, 'standalone')
  for (const key of ['scope', 'id', 'start_url'])
    assert.equal(manifest[key], '/chat-lite/')
  assert.deepEqual(
    manifest.icons.map((i) => [i.sizes, i.purpose]),
    [
      ['192x192', 'any'],
      ['512x512', 'any'],
      ['512x512', 'maskable'],
    ],
  )
  const apple = await page
    .locator('link[rel=apple-touch-icon]')
    .getAttribute('href')
  for (const { src, sizes } of [
    ...manifest.icons,
    { src: apple, sizes: '180x180' },
  ]) {
    const url = new URL(src, result.url)
    assert.ok(url.href.startsWith(site.url + '/chat-lite/'))
    assert.equal((await fetch(url)).headers.get('content-type'), 'image/png')
    assert.equal(
      await page.evaluate(async (src) => {
        const img = new Image()
        img.src = src
        await img.decode()
        return img.naturalWidth + 'x' + img.naturalHeight
      }, url.href),
      sizes,
    )
  }
  assert.equal(
    await page.evaluate(
      async () => (await navigator.serviceWorker.getRegistrations()).length,
    ),
    0,
  )
  assert.doesNotMatch(
    await (await fetch(site.url + '/')).text(),
    /rel="manifest"/,
  )
})
