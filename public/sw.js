// 離線支援：第一次連線使用後，程式與 R 執行環境都存在瀏覽器裡，之後沒有網路也能開啟。
// 策略：頁面與版本資訊先問網路（有新版就用新版），其餘檔案（檔名或網址帶有版本）先用快取。
const CACHE = 'pustat-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith('pustat-') && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

async function store(request, response) {
  if (!response || response.status !== 200 || response.type !== 'basic') return;
  try {
    const cache = await caches.open(CACHE);
    const url = new URL(request.url);
    // 同一個檔案的舊版本（網址只差在 ?v=）不再需要，刪掉以免佔空間
    if (url.search) for (const old of await cache.keys()) if (new URL(old.url).pathname === url.pathname && old.url !== request.url) await cache.delete(old);
    await cache.put(request, response);
  } catch {
    // 儲存空間不足等情況：不快取，照常使用網路
  }
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    void store(request, response.clone());
    return response;
  } catch (err) {
    const cached = (await caches.match(request)) ?? (await caches.match(request, { ignoreSearch: true }));
    if (cached) return cached;
    throw err;
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  void store(request, response.clone());
  return response;
}

// webR 以 HEAD 詢問檔案大小，再決定整個下載或分段下載。這裡自己回答 HEAD（不宣告支援分段），
// webR 就會用一般的 GET 下載整個檔案，才能存進快取、離線時取用。
async function head(request) {
  const response = await cacheFirst(new Request(request.url));
  const size = (await response.clone().arrayBuffer()).byteLength;
  return new Response(null, { status: 200, headers: { 'Content-Length': String(size), 'Content-Type': response.headers.get('Content-Type') ?? 'application/octet-stream' } });
}

// 預先存好 webR 之後才會用到的檔案（依建置時產生的清單），之後離線也能做所有分析
async function precache() {
  const base = new URL('./webr/', self.registration.scope);
  const list = await (await fetch(new URL('offline-files.json', base), { cache: 'no-cache' })).json();
  const cache = await caches.open(CACHE);
  for (const name of list) {
    const url = new URL(name, base).href;
    if (await cache.match(url)) continue;
    try {
      const response = await fetch(url);
      if (response.status === 200) await cache.put(url, response);
    } catch {
      return; // 網路中斷：下次再繼續
    }
  }
}
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'precache') event.waitUntil(precache().catch(() => undefined));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.method === 'HEAD' && url.pathname.includes('/webr/')) return event.respondWith(head(request));
  if (request.method !== 'GET') return;
  // 程式要求重新下載（例如快取的檔案損毀）時，一律走網路並更新快取
  const fresh = request.cache === 'reload' || request.cache === 'no-store' || request.cache === 'no-cache';
  const page = request.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('.html') || url.pathname.endsWith('.json') || url.pathname.endsWith('sw.js');
  // 帶 Range 的請求改抓整個檔案（HEAD 已告知不支援分段，正常情況不會出現）
  const plain = request.headers.has('range') ? new Request(request.url) : request;
  event.respondWith(fresh || page ? networkFirst(plain) : cacheFirst(plain));
});
