// The build embeds only public files and the static Chat entry document.
// Never persist a navigation response, signed URL or API response.
const bundle = null /* CHAT_BUILD */
const prefix = 'xwork-chat-shell-'
const cacheName = prefix + bundle.version
const root = new URL('./', self.location.href)
const assets = new Map(
  bundle.files.map(([path, integrity]) => [
    new URL(path, root).href,
    integrity,
  ]),
)

self.addEventListener('install', (event) => {
  // addAll commits as a batch. Leave the running version in control until
  // its last tab closes, even when an update is ready.
  event.waitUntil(
    caches.open(cacheName).then((cache) =>
      cache.addAll(
        [...assets].map(
          ([url, integrity]) =>
            new Request(url, {
              cache: 'reload',
              credentials: 'omit',
              redirect: 'error',
              integrity,
            }),
        ),
      ),
    ),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(
        names
          .filter((key) => key.startsWith(prefix) && key !== cacheName)
          .map((key) => caches.delete(key)),
      )
      await self.clients.claim()
    })(),
  )
})

// A waiting worker may activate only after an explicit request from the
// sole Chat window. Never reload other tabs or interrupt their uploads.
self.addEventListener('message', (event) => {
  if (event.data !== 'apply-chat-update' || !event.source) return
  event.waitUntil(
    (async () => {
      const tabs = (
        await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        })
      ).filter((client) => client.url.startsWith(root.href))
      if (tabs.length !== 1 || tabs[0].id !== event.source.id) {
        event.source.postMessage('chat-update-other-tabs')
        return
      }
      await self.skipWaiting()
    })(),
  )
})

function shell() {
  return new Response(bundle.html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (
    request.method !== 'GET' ||
    request.headers.has('authorization') ||
    request.headers.has('range')
  )
    return
  const url = new URL(request.url)
  if (url.origin !== root.origin) return
  if (request.mode === 'navigate') {
    if (
      url.pathname !== root.pathname &&
      url.pathname !== root.pathname + 'index.html'
    )
      return
    // The active worker owns one integrity-checked release. Don't wait
    // for HTML on the normal launch path. Use the network for parameterized entries.
    event.respondWith(
      (async () => {
        if (!url.search && (await caches.has(cacheName).catch(() => false)))
          return shell()
        try {
          const response = await fetch(request, {
            signal: AbortSignal.timeout(2500),
          })
          return response.status >= 500 ? shell() : response
        } catch {
          return shell()
        }
      })(),
    )
    return
  }
  if (!assets.has(url.href)) return
  event.respondWith(
    (async () => {
      const cached = await caches
        .match(request, { cacheName })
        .catch(() => null)
      if (!cached) return fetch(request)
      return cached
    })(),
  )
})
