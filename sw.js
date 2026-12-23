// Service worker: precache dello shell per l'uso offline.
// - Mai intercettare le chiamate allo script Google (script.google.com, googleusercontent.com):
//   passano solo richieste GET dello stesso dominio.
// - Nessun skipWaiting automatico: la nuova versione si attiva solo quando l'app lo chiede
//   (tocco su "Aggiorna", mai durante un allenamento).
// Tenere CACHE allineato con js/version.js.

const CACHE = 'palestra-0.3.0';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/tokens.css',
  './css/app.css',
  './data/esercizi.json',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './js/app.js',
  './js/db.js',
  './js/state.js',
  './js/store.js',
  './js/library.js',
  './js/version.js',
  './js/lib/config.js',
  './js/lib/number.js',
  './js/lib/search.js',
  './js/lib/sheetdata.js',
  './js/lib/stats.js',
  './js/ui/chart.js',
  './js/views/exercises.js',
  './js/sync/core.js',
  './js/sync/engine.js',
  './js/ui/dom.js',
  './js/views/common.js',
  './js/views/home.js',
  './js/views/workout.js',
  './js/views/picker.js',
  './js/views/history.js',
  './js/views/settings.js',
  './js/workout/session.js',
  './js/workout/timer.js',
  './js/workout/persist.js',
  './js/workout/controller.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('palestra-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // script Google e tutto il resto: rete diretta
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;
  const rel = url.pathname.slice(scope.pathname.length);
  if (rel.startsWith('spike/')) return; // la pagina dello spike resta fuori dalla cache

  if (req.mode === 'navigate') {
    // L'app è una sola pagina: qualunque navigazione dentro lo scope apre lo shell dalla cache.
    event.respondWith(caches.match('./index.html').then((r) => r || fetch(req)));
    return;
  }
  event.respondWith(caches.match(req, { ignoreSearch: true }).then((r) => r || fetch(req)));
});
