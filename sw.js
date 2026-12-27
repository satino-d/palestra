// Prima la rete (così gli aggiornamenti arrivano da soli), poi la copia salvata se la rete manca o è lenta.
const CACHE = 'palestra-v1';
const ATTESA = 2500;
const FILE = ['./', 'index.html', 'style.css', 'app.js', 'calcoli.js', 'scheda.json', 'manifest.webmanifest',
  'foto/leg-press.jpg', 'foto/chest-press.jpg', 'foto/rematore.jpg', 'foto/lat-machine.jpg',
  'foto/pallof-press.jpg', 'foto/bird-dog.jpg',
  'foto/leg-press-una-gamba.jpg', 'foto/pectoral-machine.jpg', 'foto/alzate-posteriori.jpg',
  'foto/pulldown-braccia-tese.jpg', 'foto/passi-laterali-cavo.jpg', 'foto/abductor-machine.jpg',
  'icone/icona-180.png', 'icone/icona-192.png', 'icone/icona-512.png'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILE.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((k) => Promise.all(k.filter((n) => n.startsWith('palestra-') && n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const rete = fetch(e.request, { cache: 'no-cache' }).then(async (r) => {
    if (r.ok) await (await caches.open(CACHE)).put(e.request, r.clone());
    return r;
  });
  e.waitUntil(rete.catch(() => {}));
  e.respondWith((async () => {
    const lenta = new Promise((ok) => setTimeout(ok, ATTESA));
    const risposta = await Promise.race([rete.catch(() => null), lenta]);
    if (risposta?.ok) return risposta;
    return (await caches.match(e.request, { ignoreSearch: true })) ?? risposta ?? rete;
  })());
});
