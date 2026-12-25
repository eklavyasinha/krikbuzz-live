const CACHE_NAME = 'krikbuzz-live-shell-v1';
const PRECACHE_URLS = [
  '/',
  '/login',
  '/signup',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/og-card.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url)));
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('krikbuzz-live-shell-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept live API calls or WebSocket upgrades
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/ws') ||
    request.headers.get('upgrade') === 'websocket'
  ) {
    return;
  }

  // Navigation / HTML pages: network-first so new deployments appear immediately
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetch(request);
          if (networkResponse.ok && networkResponse.type === 'basic') {
            const cache = await caches.open(CACHE_NAME);
            void cache.put(request, networkResponse.clone());
          }
          return networkResponse;
        } catch {
          const cached =
            (await caches.match(request)) || (await caches.match('/'));
          if (cached) return cached;
          throw new Error('Offline and no cached shell available');
        }
      })()
    );
    return;
  }

  // Static Next assets & icons: cache-first with background network populate
  const isStaticAsset =
    url.pathname.startsWith('/_next/static/') ||
    url.pathname === '/favicon.svg' ||
    url.pathname === '/og-card.svg' ||
    url.pathname === '/manifest.webmanifest';

  if (isStaticAsset) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok && response.type === 'basic') {
          const cache = await caches.open(CACHE_NAME);
          void cache.put(request, response.clone());
        }
        return response;
      })()
    );
  }
});
