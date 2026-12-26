/* English Fun Game service worker: works offline after the first visit. */
const VER = 'efg-7a5bc51cdb';
const SHELL = ['./', 'index.html', 'cloud.js', 'firebase-config.js', 'vendor/fb.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
const HEAVY = ['audio/all-fb63dcf4.mp3', 'vendor/three-bundle.js', "models/Parasaurolophus.glb", "models/RobotExpressive.glb", "models/Stegosaurus.glb", "models/TRex.glb", "models/Triceratops.glb", "models/Velociraptor.glb"];
self.addEventListener('install', e => { e.waitUntil(caches.open(VER).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VER && k.startsWith('efg-')).map(k => caches.delete(k)))).then(() => self.clients.claim()).then(() => caches.open(VER)).then(c => c.addAll(HEAVY).catch(() => {}))); });
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin === location.origin) {
    const heavy = HEAVY.some(h => u.pathname.endsWith(h));
    if (heavy) { e.respondWith(caches.open(VER).then(async c => (await c.match(r, { ignoreSearch: true })) || fetch(r).then(res => { if (res.ok && res.status === 200) c.put(r, res.clone()); return res; }))); return; }
    // app files: network first so updates arrive, cache when offline
    e.respondWith(fetch(r).then(res => { if (res.ok) caches.open(VER).then(c => c.put(r, res.clone())); return res; }).catch(() => caches.match(r, { ignoreSearch: true }).then(m => m || caches.match('index.html'))));
    return;
  }
  if (/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {
    e.respondWith(caches.open('efg-fonts').then(async c => { const m = await c.match(r); const net = fetch(r).then(res => { if (res.ok || res.type === 'opaque') c.put(r, res.clone()); return res; }).catch(() => m); return m || net; }));
  }
});
