/* global VERSION, FILES -- both are written in by the build (see vite.config.ts) */
// Every file of the app is saved on the device, so it opens with no internet.
// A new version is fetched in the background and takes over once the app has been closed.
const PREFIX = 'glass-studio-'
const CACHE = PREFIX + VERSION
const HOME = new URL('index.html', self.registration.scope).href

self.addEventListener('install', (e) => {
  // straight from the server: an old copy in the browser's own cache must not be mixed in
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))))
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return
  const home = e.request.mode === 'navigate' && url.pathname === new URL(self.registration.scope).pathname
  e.respondWith(
    caches
      .open(CACHE)
      .then((c) => c.match(home ? HOME : e.request, { ignoreSearch: home, ignoreVary: true }))
      .then((saved) => saved ?? fetch(e.request)),
  )
})
