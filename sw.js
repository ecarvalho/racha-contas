// Suba este número a CADA publicação; sem isso os celulares continuam na versão antiga.
const VERSION = 5;

// O prefixo importa: todos os sites em usuario.github.io dividem o mesmo armazenamento.
const PREFIX = 'racha-contas-';
const CACHE = `${PREFIX}v${VERSION}`;
const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';
const FILES = [
  './', 'style.css', 'app.js', 'data.js', 'logic.js', 'firebase-config.js', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
  `${SDK}firebase-app.js`, `${SDK}firebase-auth.js`, `${SDK}firebase-firestore.js`,
].map(f => new URL(f, self.registration.scope).href);

self.addEventListener('install', e => e.waitUntil(
  // "reload" ignora o cache HTTP do GitHub Pages (10 min), que poderia trazer arquivo velho.
  caches.open(CACHE).then(c => c.addAll(FILES.map(u => new Request(u, { cache: 'reload' }))))));

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith(PREFIX) && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('message', e => { if (e.data === 'ativar') self.skipWaiting(); });

// Só os arquivos do app. Login e Firestore passam direto para a rede.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  url.search = url.hash = '';
  if (url.pathname.endsWith('/index.html')) url.pathname = url.pathname.slice(0, -'index.html'.length);
  if (e.request.method !== 'GET' || !FILES.includes(url.href)) return;
  e.respondWith((async () => (await (await caches.open(CACHE)).match(url.href)) ?? fetch(e.request))());
});
