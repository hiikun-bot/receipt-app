/* eslint-env serviceworker */
// レシート帳の Service Worker（アプリの部品を、スマホの中に控えておく係）。作りは、名刺アプリと同じ。
//   ・アプリ自身の HTML / JS / CSS … まずネットから取り、取れなければ控えを使う（常に新しい版が優先）
//   ・このアプリのフォルダの外・よその場所への通信 … いっさい手を出さない
// 写真と記録は、ここでは扱わない（保存の係 js/store.js が、スマホの中の別の場所に置く）。
// 版を上げるとき: CACHE_VERSION と config.js の APP_VERSION を一緒に上げる。新しい JS は SHELL にも足す。

const CACHE_VERSION = 'v0.5.0';
const CACHE_NAME = 'receipt-' + CACHE_VERSION;

// 最初に控えておく部品（相対パス。https://…/receipt-app/ のような下の階層でも動く）
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'config.js',
  'css/app.css',
  'js/app.js',
  'js/util.js',
  'js/camera.js',
  'js/frames.js',
  'js/processor.js',
  'js/shot-worker.js',
  'js/flow.js',
  'js/store.js',
  'js/zip.js',
  'js/export.js',
  'js/mac.js',
  'js/outbox.js',
  'js/feedback.js',
  'js/ui-home.js',
  'js/ui-capture.js',
  'js/ui-bundle.js',
  'js/ui-review.js',
  'js/ui-manage.js',
  'js/receipt/band.js',
  'js/receipt/rectify.js',
  'js/receipt/clean.js',
  'js/receipt/profile.js',
  'js/receipt/quality.js',
  'js/receipt/joint.js',
  'js/receipt/cover.js',
  'js/receipt/motion.js',
  'js/receipt/pipeline.js',
  'js/receipt/session.js',
  'js/receipt/sweep.js',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // 1つ取れなくても全体を失敗にしない（電波が悪いときの初回でも動くように）
    await Promise.all(SHELL.map(async (path) => {
      try {
        const res = await fetch(path, { cache: 'no-cache' });
        if (res.ok) await cache.put(path, res);
      } catch (e) { /* 次に開いたときに控え直す */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith('receipt-') && n !== CACHE_NAME).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

const scopePath = new URL(self.registration.scope).pathname;

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // よその場所・このアプリのフォルダの外は対象外
  if (url.origin !== self.location.origin || !url.pathname.startsWith(scopePath)) return;
  if (req.headers.has('range')) return;
  event.respondWith(networkFirst(req));
});

/** まずネットから取る（取れたら控えも新しくする）。取れなければ控えを返す */
async function networkFirst(req) {
  const cache = await caches.open(CACHE_NAME);
  try {
    // ブラウザ自身の古い控えを使わず、毎回サーバーに「変わっていないか」を確かめる
    const res = await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' });
    if (res.ok) cache.put(req.url.split('#')[0].split('?')[0], res.clone()).catch(() => {});
    return res;
  } catch (e) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const page = (await cache.match('index.html')) || (await cache.match('./'));
      if (page) return page;
    }
    throw e;
  }
}
