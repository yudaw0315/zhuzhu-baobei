// 離線＋自動更新用的 Service Worker
// 程式檔一律先問網路（拿最新版），斷線才用快取；圖片用快取優先。
const VERSION = '1212-155525';
const ART = 'zzbb-art-v1';
const CACHE = 'zzbb-' + VERSION;
const CORE = ['./', 'index.html', 'css/style.css', 'js/main.js', 'js/game.js', 'js/beads.js', 'js/levels.js',
  'js/audio.js', 'js/chick.js', 'js/store.js', 'js/mine.js', 'js/update.js', 'js/util.js', 'js/catalog.js',
  'js/version.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE).catch(() => {})));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // 只清自己的舊快取（github.io 上同帳號的其他網站共用同一個網域，別動到它們的）
    for (const k of await caches.keys()) if (k.startsWith('zzbb-') && k !== CACHE && k !== ART) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.endsWith('version.json')) return; // 版本檔永遠直接問網路
  // 圖庫圖片的網址帶內容指紋，內容不會變，存起來一直用（更新版本也不用重新下載）
  const isAsset = url.pathname.includes('/assets/') && !/\.(json|txt|md)$/i.test(url.pathname);
  if (isAsset) {
    e.respondWith(caches.open(ART).then((c) => c.match(req)).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(ART).then((c) => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  e.respondWith(fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true })));
});
