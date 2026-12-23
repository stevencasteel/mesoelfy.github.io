const CACHE_PREFIX = 'mesoelfy-os-cache-';
const CACHE_NAME = `${CACHE_PREFIX}v6`;

// Where the site lives: '/' on its own domain, '/<repo>/' on a GitHub project page
const ROOT = new URL(self.registration.scope).pathname;

// Critical assets only. (Large audio files removed to prevent atomic install failures)
const PRECACHE_URLS = [
  ROOT,
  `${ROOT}favicon.ico`,
  `${ROOT}manifest.json`,
  `${ROOT}assets/images/social-card.jpg`
];

const SKIP_CACHE_PREFIXES = [`${ROOT}assets/audio/`, `${ROOT}assets/art/specs/`];

const shouldCacheResponse = (response) =>
  Boolean(response && response.status === 200 && response.type === 'basic');

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((cacheNames) =>
        Promise.all(
          cacheNames.map((cacheName) => {
            // Other projects can share this origin: only ever touch our own caches
            if (cacheName.startsWith(CACHE_PREFIX) && cacheName !== CACHE_NAME) {
              console.log('// SW: PURGING OLD CACHE', cacheName);
              return caches.delete(cacheName);
            }
            return undefined;
          })
        )
      )
    ])
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Skip large media/spec assets and Range requests so cache storage stays bounded and streaming never breaks
  if (
    event.request.headers.has('range') ||
    SKIP_CACHE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
  ) {
    return;
  }

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (shouldCacheResponse(networkResponse)) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseClone));
          }
          return networkResponse;
        })
        .catch(() => {
          // FIX: explicit fallback to root if specific offline route is missed
          return caches.match(event.request).then((res) => res || caches.match(ROOT));
        })
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((response) => {
      if (response) return response;
      return fetch(event.request).then((networkResponse) => {
        if (shouldCacheResponse(networkResponse)) {
          const responseClone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseClone));
        }
        return networkResponse;
      });
    })
  );
});
