/*
 * FSM Field service worker. Keeps the app shell available without signal: built assets are
 * cached on first use and field pages fall back to an offline page. API responses are never cached here; the
 * write queue lives in IndexedDB (see src/lib/field-queue.ts).
 *
 * TEC-007: the page saves the /field/offline page (no customer data) and its files in the
 * shell cache, and the technician's assigned work in IndexedDB (src/lib/field-cache.ts). A
 * field page that cannot load opens that page, which shows the saved copy. Sign-out deletes
 * both.
 */
const VERSION = 'fsm-field-v2';
const SHELL_CACHE = 'fsm-field-shell';
const OFFLINE_PATH = '/field/offline';
const SHELL = ['/offline.html', '/icon.svg', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== VERSION && k !== SHELL_CACHE).map((k) => caches.delete(k)),
        ),
      )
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

  // Pages hold customer details, so they are not stored here. Without a connection, open the
  // saved offline page if this device has one, else the plain offline notice.
  if (request.mode === 'navigate' && url.pathname.startsWith('/field')) {
    event.respondWith(
      fetch(request).catch(async () => {
        const shell = await caches.match(OFFLINE_PATH, { ignoreSearch: true });
        if (!shell) return caches.match('/offline.html');
        if (url.pathname === OFFLINE_PATH) return shell;
        const target = `${OFFLINE_PATH}?${new URLSearchParams({ from: url.pathname })}`;
        return Response.redirect(new URL(target, self.location.origin).href, 302);
      }),
    );
  }
});
