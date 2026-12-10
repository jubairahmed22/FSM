/*
 * FSM Field service worker. Keeps the app shell available without signal: built assets are
 * cached on first use and field pages fall back to an offline page. API responses are never cached here; the
 * write queue lives in IndexedDB (see src/lib/field-queue.ts).
 */
const VERSION = 'fsm-field-v1';
const SHELL = ['/offline.html', '/icon.svg', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(VERSION).then((cache) => cache.put(request, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Pages hold customer details, so they are not stored on the device (the read cache is
  // planned separately, with sign-out wiping). Without a connection, show the offline page.
  if (request.mode === 'navigate' && url.pathname.startsWith('/field')) {
    event.respondWith(fetch(request).catch(() => caches.match('/offline.html')));
  }
});
