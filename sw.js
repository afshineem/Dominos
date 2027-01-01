const CACHE_NAME = 'domino-cache-v13';
const INDEX_URL = './index.html';
const CORE_ASSETS = [
  INDEX_URL,
  './styles.css',
  './manifest.json',
  './icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

// Cache-first strategy: repeat opens and refreshes reuse local cache (~0 KB bandwidth).
// Navigation requests map to cached ./index.html so we never store or fetch it twice.
// Also caches the 2 Vazirmatn font files once downloaded so they are never re-fetched.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      caches.match(INDEX_URL).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(INDEX_URL, clone));
          }
          return response;
        }).catch(() => cached);
      })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;

      return fetch(request).then((response) => {
        const isSameOrigin = request.url.startsWith(self.location.origin);
        const isFontFile = request.url.includes('vazirmatn') && request.url.endsWith('.woff2');

        if (response && (response.ok || response.type === 'opaque') && (isSameOrigin || isFontFile)) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      }).catch(() => cached);
    })
  );
});
