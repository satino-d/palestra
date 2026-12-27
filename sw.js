// Una versione alla volta: ogni pubblicazione ha la sua copia completa, controllata file per file.
// La versione nuova si scarica da parte e prende il posto della vecchia solo quando l'app lo chiede o viene riaperta.
// VERSIONE e FILE li scrive `npm run prepara`: non modificarli a mano.
const VERSIONE = '2026-12-27.6';
const FILE = {
  'index.html': '89d615fce4a63393',
  'style.css': '19a2a3e53abc55fe',
  'app.js': 'bfe1891214d58704',
  'calcoli.js': '971359387294d3a9',
  'scheda.json': '0c59bb671c5cd285',
  'manifest.webmanifest': 'fda1bf3bd86d2bc9',
  'icone/icona-180.png': 'a7be56014e32ef80',
  'icone/icona-192.png': '5919967187d55240',
  'icone/icona-512.png': '4a9201ac6de722c3',
  'foto/leg-press.jpg': 'ef4ff8547f3b618b',
  'foto/leg-press-una-gamba.jpg': '79b27f7fea2f2f8f',
  'foto/chest-press.jpg': '8cc729b0dee88ed0',
  'foto/pectoral-machine.jpg': 'd19ea4f438104afd',
  'foto/rematore.jpg': '992e366f4f3e022b',
  'foto/alzate-posteriori.jpg': '450d1249975e0a46',
  'foto/leg-curl.jpg': '7315faaf7de87dfa',
  'foto/lat-machine.jpg': '7d93df6d595100c8',
  'foto/pulldown-braccia-tese.jpg': 'c24d9ccc20550700',
  'foto/pallof-press.jpg': '8e3c6b31c817b223',
  'foto/passi-laterali-cavo.jpg': '82078c11b7d62065',
  'foto/bird-dog.jpg': 'fa6a8b16698e61c3',
  'foto/abductor-machine.jpg': '0f0468142575482e',
};
const CACHE = `palestra-${VERSIONE}`;

const impronta = async (dati) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', dati))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    // Se un solo file manca o è di un'altra versione non si salva nulla: si riprova più tardi.
    const pronti = await Promise.all(Object.entries(FILE).map(async ([nome, attesa]) => {
      const r = await fetch(new Request(nome, { cache: 'reload' }));
      if (!r.ok || await impronta(await r.clone().arrayBuffer()) !== attesa) throw new Error(`${nome}: non è della versione ${VERSIONE}`);
      return [nome, r];
    }));
    const cache = await caches.open(CACHE);
    await Promise.all(pronti.map(([nome, r]) => cache.put(nome, r)));
  })());
});

self.addEventListener('message', (e) => { if (e.data === 'attiva') self.skipWaiting(); });

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('palestra-') && n !== CACHE).map((n) => caches.delete(n)))));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const base = new URL('./', location).href;
  if (e.request.method !== 'GET' || !url.href.startsWith(base)) return;
  const nome = url.href.slice(base.length).split(/[?#]/)[0] || 'index.html';
  if (!(nome in FILE)) return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(nome)).then((r) => r ?? fetch(e.request)));
});
