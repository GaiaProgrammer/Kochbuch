// Service Worker: macht die App offline-fähig.
// Bei Änderungen an index.html, style.css oder app.js die Versionsnummer erhöhen,
// damit alle Geräte die neue Fassung laden.
const VERSION = 'kochbuch-v2';
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // GitHub-API nie cachen – das übernimmt die App selbst.
  if (url.origin !== self.location.origin) return;

  // Rezeptdaten: zuerst Netz (aktuell), sonst Cache (offline).
  if (url.pathname.endsWith('rezepte.json')) {
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put('./rezepte.json', copy));
          return res;
        })
        .catch(() => caches.match('./rezepte.json'))
    );
    return;
  }

  // App-Dateien: zuerst Cache (schnell), im Hintergrund aktualisieren.
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
