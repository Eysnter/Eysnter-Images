const images = 'eysnter-gallery-images-v1';
const assets = 'eysnter-gallery-static-v1';
const lifetime = 30 * 86400000;
const allowed = response => response.status === 200 && !response.redirected &&
  response.type === 'basic' && !/private|no-store/i.test(response.headers.get('cache-control'));

self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const name of await caches.keys()) {
    if (/^eysnter-gallery-(images|static)-v\d+$/.test(name) && ![images,assets].includes(name))
      await caches.delete(name);
  }
  await self.clients.claim();
})()));

async function trim(cache, keep) {
  const estimate = await navigator.storage?.estimate?.().catch(() => null);
  const limit = Math.min(300 * 1048576, (estimate?.quota || Infinity) / 5);
  let bytes = 0;
  // Cache keys are in insertion order. Refresh hot entries at most once per day.
  for (const key of (await cache.keys()).reverse()) {
    if (keep && !keep.has(key.url)) { await cache.delete(key); continue; }
    const item = await cache.match(key);
    if (!item) continue;
    const time = Number(item.headers.get('x-gallery-used'));
    bytes += Number(item.headers.get('x-gallery-size'));
    if (!time || Date.now() - time > lifetime || bytes > limit) await cache.delete(key);
  }
}

self.addEventListener('message', event => {
  if (event.data?.type === 'gallery-sync' && Array.isArray(event.data.urls))
    event.waitUntil(caches.open(images).then(cache => trim(cache, new Set(event.data.urls))).catch(() => {}));
});

async function save(cache, key, response) {
  const blob = await response.blob();
  if (!blob.size || blob.size > 4194304) return;
  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.set('x-gallery-used', String(Date.now()));
  headers.set('x-gallery-size', String(blob.size));
  await cache.put(key, new Response(blob, { headers }));
}

async function serve(event, preview) {
  const req = event.request;
  let cache, hit;
  try {
    cache = await caches.open(preview ? images : assets);
    hit = await cache.match(req);
  } catch { return fetch(req); }
  if (!preview && hit) return hit;
  const age = hit ? Date.now() - Number(hit.headers.get('x-gallery-used')) : Infinity;
  const tag = age < lifetime && hit.headers.get('etag');
  const headers = new Headers(req.headers);
  if (tag) headers.set('If-None-Match', tag);
  // Image elements issue no-cors requests. Use a same-origin request for conditional headers.
  const response = preview
    ? await fetch(req.url, { mode:'same-origin', credentials:'omit', headers, cache:'no-store',
        referrer:req.referrer, redirect:'error' })
    : await fetch(req);
  const validated = response.headers.get('x-gallery-cache') === 'validate';
  if (preview && tag && response.status === 304 && validated && response.headers.get('etag') === tag) {
    if (age > 86400000) event.waitUntil(save(cache, req, hit.clone()).catch(() => {}));
    return hit;
  }
  const type = response.headers.get('content-type') || '';
  if (allowed(response) && (preview ? validated && type === 'image/webp' && response.headers.has('etag')
    : /^(text\/css|(?:application|text)\/javascript)\b/.test(type))) {
    const copy = response.clone();
    event.waitUntil((preview ? save(cache, req, copy) : cache.put(req, copy)).catch(() => {}));
  } else if (hit) event.waitUntil(cache.delete(req).catch(() => {}));
  return response;
}

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin ||
      req.headers.has('range') || req.headers.has('authorization')) return;
  const preview = req.destination === 'image' && url.pathname.startsWith('/file/') &&
    /^\?galleryWidth=(240|800|1600)&v=[0-9a-f]{32}$/.test(url.search);
  const asset = !url.search && /^\/(js|css|entry)\/[\w.-]+\.[a-f0-9]{8}\.(js|css)$/.test(url.pathname);
  if (preview || asset) event.respondWith(serve(event, preview));
});
