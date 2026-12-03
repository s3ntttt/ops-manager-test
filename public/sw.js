// Service worker: makes the site installable and keeps a copy of the app files for a faster/safer open.
// It NEVER touches /api/*, Firebase, Google Sheets or any other site — live data always comes from the network.
// Strategy for our own files: network first (so a new deploy shows straight away), cached copy only if offline.
const CACHE = 'ops-shell-v2';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;          // Firebase, Google, CDNs: leave alone
  if (url.pathname.startsWith('/api/')) return;             // live data + login: never cached
  e.respondWith(
    fetch(req)
      .then(res => {
        if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); }
        return res;
      })
      .catch(() => caches.match(req).then(hit => hit || (req.mode === 'navigate' ? caches.match('/') : undefined)))
  );
});
