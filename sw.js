/* オフラインでも開けるようにするサービスワーカー。
 * ネットにつながるときは最新を取りに行き（更新がすぐ反映される）、つながらないときは保存しておいたものを使う。
 * kyuryo-keisan の calc.js（同じサイトの ../kyuryo-keisan/）も、オフラインで給料を計算できるように保存しておく。 */
const CACHE = 'okane-kanri-v10';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'lib/dates.js', 'lib/holidays.js', 'lib/model.js', 'lib/schedule.js', 'lib/balance.js', 'lib/salary.js',
  'assets/cards/saison-platinum.jpg', 'assets/cards/saison-platinum-business.jpg', 'assets/cards/rakuten.jpg',
  'assets/cards/jal-navi.jpg', 'assets/cards/smbc.jpg', 'assets/cards/mufg-debit.jpg',
  'icons/icon.svg', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png'];
const OPTIONAL = ['../kyuryo-keisan/calc.js']; // 無くてもインストールは失敗させない

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(FILES).then(() => Promise.all(OPTIONAL.map((f) => c.add(f).catch(() => {})))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  // okane-kanri のキャッシュだけを整理する（kyuryo-keisan のキャッシュには触れない）
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('okane-kanri-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    // ブラウザの短い期間のキャッシュ（GitHub Pages は10分）も使わず、毎回サーバーに新しいものがないか確かめる
    fetch(e.request.mode === 'navigate' ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : new Request(e.request, { cache: 'no-cache' }))
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true })).then((r) => r || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error())))
  );
});
