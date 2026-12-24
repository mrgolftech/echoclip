const CACHE_NAME = 'echoclip-app-v4'
const IS_VITE_DEV = ['5173', '5174', '5175'].includes(self.location.port)
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest?v=4',
  '/logo-192.png?v=4',
  '/logo-512.png?v=4',
  '/icon-maskable-192.png?v=4',
  '/icon-maskable-512.png?v=4',
  '/logo-32.png?v=4',
  '/logo-180.png?v=4',
  '/favicon.svg?v=4',
]

self.addEventListener('install', (event) => {
  if (IS_VITE_DEV) {
    self.skipWaiting()
    return
  }
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  if (IS_VITE_DEV) {
    event.waitUntil(
      Promise.all([
        self.registration.unregister(),
        caches.keys().then((keys) => Promise.all(
          keys.filter((key) => key.startsWith('echoclip-app-') || key.startsWith('biubiu-app-')).map((key) => caches.delete(key)),
        )),
      ]),
    )
    return
  }
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
    )),
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  if (IS_VITE_DEV) return
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/') || url.pathname.startsWith('/api-proxy/') || url.pathname.startsWith('/__echoclip_offline__/')) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-cache' }))
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy))
          }
          return response
        })
        .catch(() => caches.match('/index.html')),
    )
    return
  }

  if (['script', 'style', 'image', 'font'].includes(request.destination)) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        if (response && response.ok) {
          const copy = response.clone()
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy))
        }
        return response
      })),
    )
  }
})
