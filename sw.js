/* MOTO SCOUT — cache hors-ligne léger. Données : réseau d'abord ; coque : cache d'abord. */
const V = 'ms-v1';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/analysis.js', 'data/models.json', 'icons/icon.svg', 'manifest.webmanifest'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const net = u.pathname.endsWith('annonces.json') || u.pathname.endsWith('.js') || u.pathname.endsWith('.css') || u.pathname.endsWith('models.json') || u.pathname.endsWith('/') || u.pathname.endsWith('.html');
  if (net) e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(V).then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
  else e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
});
