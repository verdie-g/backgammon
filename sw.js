/**
 * Service worker: offline support (PWA).
 *
 * Strategy: cache-first for same-origin GET requests, with runtime caching
 * of anything not in the precache list. Navigations fall back to the cached
 * index.html when the network is unavailable.
 *
 * IMPORTANT: bump CACHE_VERSION whenever any precached file changes
 * (index.html, css, js, assets, manifest). The ?v=N query strings in
 * index.html are ignored when matching the cache, so they do not
 * invalidate entries by themselves.
 */

const CACHE_VERSION = 'backgammon-v17';

const PRECACHE = [
    'index.html',
    'manifest.webmanifest',
    'css/style.css',
    'css/review.css',
    'js/dice.js',
    'js/engine.js',
    'js/gnubg-notation.js',
    'js/gnubg.js',
    'js/gnubg-worker.js',
    'js/ai.js',
    'js/audio.js',
    'js/ui.js',
    'js/stats.js',
    'js/review.js',
    'js/game.js',
    'js/pwa.js',
    'engine/gnubg.js',
    'engine/gnubg.wasm',
    'engine/gnubg.data',
    'assets/art/dice-1.png',
    'assets/art/dice-2.png',
    'assets/art/dice-3.png',
    'assets/art/dice-4.png',
    'assets/art/dice-5.png',
    'assets/art/dice-6.png',
    'assets/audio/bearoff.wav',
    'assets/audio/clack.wav',
    'assets/audio/double.wav',
    'assets/audio/end.wav',
    'assets/audio/gammon.wav',
    'assets/audio/hint.wav',
    'assets/audio/hit.wav',
    'assets/audio/move.wav',
    'assets/audio/open.wav',
    'assets/audio/settle.wav',
    'assets/audio/shake.wav',
    'assets/audio/tap.wav',
    'assets/audio/turn.wav',
    'assets/audio/undo.wav',
    'assets/audio/win.wav',
    'assets/audio/wrong.wav',
    'assets/fonts/Manrope-Variable.ttf',
    'assets/fonts/Outfit-Variable.ttf',
    'assets/icons/icon-192.png',
    'assets/icons/icon-512.png',
    'assets/icons/icon-maskable-512.png',
    'assets/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_VERSION)
            .then((cache) => cache.addAll(PRECACHE))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(
                keys.filter((key) => key !== CACHE_VERSION)
                    .map((key) => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;

    event.respondWith(
        caches.match(request, { ignoreSearch: true }).then((cached) => {
            if (cached) return cached;
            return fetch(request).then((response) => {
                if (response.ok) {
                    const copy = response.clone();
                    // Store under the query-less path so runtime entries
                    // share their cache key with precache entries.
                    caches.open(CACHE_VERSION)
                        .then((cache) => cache.put(url.pathname, copy));
                }
                return response;
            }).catch(() => {
                if (request.mode === 'navigate') {
                    return caches.match('index.html');
                }
                return Response.error();
            });
        })
    );
});
