// Offline support: the whole game is cached on first visit and served from the cache afterwards.
// Each request is also refreshed from the network in the background, so a new deploy shows up
// on the next launch. Bump CACHE_NAME only to force-drop everything that was cached before.
const CACHE_NAME = 'dino-v1';

// Paths are relative to this file, so the game also works when served from a subfolder.
const PRECACHE_URLS = [
    './',
    'style.css',
    'output.js',
    'assets/arcade_font.woff2',
    'manifest.webmanifest',
    'icons/icon-192.png',
    'icons/icon-512.png',
    'icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(PRECACHE_URLS))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) {
        return;
    }

    event.respondWith(caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request, { ignoreSearch: true });
        const fresh = fetch(request).then((response) => {
            // A redirected response must not be cached: browsers refuse to use it for page loads
            if (response.ok && !response.redirected) {
                cache.put(request, response.clone());
            }
            return response;
        });

        if (cached) {
            event.waitUntil(fresh.catch(() => {}));
            return cached;
        }
        return fresh;
    }));
});
