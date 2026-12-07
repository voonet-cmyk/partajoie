// Service worker : garde l'appli utilisable hors ligne (les données, elles, sont dans PouchDB).
const CACHE = 'partage-v17';
const SHELL = [
  '/', '/index.html', '/style.css', '/js/main.js', '/js/views.js', '/js/store.js', '/js/util.js', '/js/scanner.js', '/js/help.js', '/js/install.js', '/js/pdf.js',
  '/vendor/pouchdb.min.js', '/vendor/qrcode.js', '/vendor/jsQR.js',
  '/icons/icon.svg', '/manifest.webmanifest',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // Jamais de cache pour l'API et la synchronisation.
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/couchdb/')) {
    return;
  }
  // Réseau d'abord (pour recevoir les mises à jour), cache en secours hors ligne.
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('/index.html'))),
  );
});
