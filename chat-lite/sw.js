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
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(bundle.html, {
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          }),
      ),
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
      // Only content-addressed URLs are safe to reuse across online releases.
      if (url.search || !self.navigator.onLine) return cached
      return fetch(request).catch(() => cached)
    })(),
  )
})
