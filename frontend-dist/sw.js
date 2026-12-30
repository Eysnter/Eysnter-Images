const images = 'eysnter-gallery-images-v2';
const assets = 'eysnter-gallery-static-v2';
const lifetime = 30 * 86400000;
const allowed = response => response.status === 200 && !response.redirected &&
  response.type === 'basic' && !/private|no-store/i.test(response.headers.get('cache-control'));
let publicUrls;
let mutations = Promise.resolve();
let quota, quotaAt = 0;
const ledgers = new Map();

function mutate(action) {
  const task = mutations.then(action);
  mutations = task.catch(() => {});
  return task;
}

self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const name of await caches.keys()) {
    if (/^eysnter-gallery-(images|static)-v\d+$/.test(name) && ![images,assets].includes(name))
      await caches.delete(name);
  }
  await self.clients.claim();
})()));

async function budget(name) {
  if (!quotaAt || Date.now() - quotaAt > 30000) {
    let estimate;
    try { estimate = await navigator.storage?.estimate?.(); } catch { /* use hard cap */ }
    quota = Math.min(300 * 1048576, (estimate?.quota || Infinity) / 5);
    quotaAt = Date.now();
  }
  // Bound assets separately so immutable JS/CSS cannot starve photo thumbnails.
  return quota * (name === images ? 0.9 : 0.1);
}

// Loaded once per worker incarnation; subsequent mutations update the ledger, not
// every picture in CacheStorage. The serial mutation queue also orders revocation.
async function ledger(cache, name) {
  if (!ledgers.has(name)) {
    const entries = new Map();
    for (const key of await cache.keys()) {
      const item = await cache.match(key, { ignoreVary:true });
      if (item) entries.set(key.url, { time:Number(item.headers.get('x-gallery-used')), size:Number(item.headers.get('x-gallery-size')) });
    }
    ledgers.set(name, entries);
  }
  return ledgers.get(name);
}

async function remove(cache, name, url) {
  const entries = await ledger(cache,name);
  await cache.delete(url,{ignoreVary:true});
  entries.delete(url);
}

async function trim(cache, name, keep, reserve=0) {
  const entries = await ledger(cache,name);
  const limit = (await budget(name))-reserve;
  const now = Date.now();
  let bytes = 0;
  for (const [url,item] of entries) {
    if ((keep && !keep.has(url)) || !Number.isFinite(item.size) || item.size<=0 || !item.time || now-item.time>lifetime) {
      await remove(cache,name,url);
    } else bytes += item.size;
  }
  // Last-use order is insertion order. Refresh a hit at most once per day.
  const countLimit = (name === images ? 3000 : 100)-(reserve?1:0);
  while (entries.size && (bytes>limit || entries.size>countLimit)) {
    const [url,item] = entries.entries().next().value;
    bytes -= item.size;
    await remove(cache,name,url);
  }
}

self.addEventListener('message', event => {
  if (event.data?.type === 'gallery-sync' && Array.isArray(event.data.urls)) {
    publicUrls = new Set(event.data.urls);
    event.waitUntil(mutate(async()=>trim(await caches.open(images),images,publicUrls)).catch(() => {}));
  }
});

async function save(cache, name, key, response) {
  const blob = await response.blob();
  if (!blob.size || blob.size > 4194304) return;
  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.set('x-gallery-used', String(Date.now()));
  headers.set('x-gallery-size', String(blob.size));
  await mutate(async()=>{
    // A request started before revocation may finish afterwards. Do not put it
    // back into storage after the authoritative gallery list removed its URL.
    if (name===images && publicUrls && !publicUrls.has(key.url)) return;
    const entries = await ledger(cache,name);
    if (blob.size>await budget(name)) return;
    // Reserve before the write: avoid temporarily exceeding the limit or repeatedly
    // hitting browser quota errors on writes.
    if(entries.has(key.url))await remove(cache,name,key.url);
    await trim(cache,name,name===images?publicUrls:undefined,blob.size);
    // A gallery-sync may have arrived while pre-write eviction awaited disk I/O.
    if(name===images&&publicUrls&&!publicUrls.has(key.url))return;
    await cache.put(key.url,new Response(blob,{headers}));
    entries.set(key.url,{time:Number(headers.get('x-gallery-used')),size:blob.size});
  });
}

async function serve(event, preview) {
  const req = event.request;
  const name = preview ? images : assets;
  let cache, hit;
  try {
    cache = await caches.open(name);
    hit = await cache.match(req,{ignoreVary:true});
  } catch {
    if(!preview)return fetch(req);
    const headers=new Headers(req.headers);headers.delete('If-None-Match');
    return fetch(req.url,{mode:'same-origin',credentials:'omit',headers,cache:'no-store',referrer:req.referrer,redirect:'error'});
  }
  const age = hit ? Date.now() - Number(hit.headers.get('x-gallery-used')) : Infinity;
  if (!preview && hit && age < lifetime) {
    if (age > 86400000) event.waitUntil(save(cache,name,req,hit.clone()).catch(() => {}));
    return hit;
  }
  const tag = age < lifetime && hit.headers.get('etag');
  const headers = new Headers(req.headers);
  if (tag) headers.set('If-None-Match', tag);
  // Image elements issue no-cors requests. Every use must pass an anonymous,
  // same-origin authorization revalidation, including a warm CacheStorage hit.
  const revalidate = () => fetch(req.url, { mode:'same-origin', credentials:'omit', headers, cache:'no-store',
        referrer:req.referrer, redirect:'error' });
  let response = preview ? await revalidate() : await fetch(req);
  let validated = response.headers.get('x-gallery-cache') === 'validate' && !/private|no-store/i.test(response.headers.get('cache-control'));
  if (preview && tag && response.status === 304 && validated && response.headers.get('etag') === tag) {
    if (age > 86400000) event.waitUntil(save(cache,name,req,hit.clone()).catch(() => {}));
    return hit;
  }
  if (preview && response.status===304) {
    // A mismatched/missing validator (e.g. an intermediary's 304) is not authorization.
    headers.delete('If-None-Match');
    response=await revalidate();
    validated=response.headers.get('x-gallery-cache')==='validate'&&!/private|no-store/i.test(response.headers.get('cache-control'));
  }
  const type = response.headers.get('content-type') || '';
  if (allowed(response) && (preview ? validated && type === 'image/webp' && response.headers.has('etag')
    : /^(text\/css|(?:application|text)\/javascript)\b/.test(type))) {
    event.waitUntil(save(cache,name,req,response.clone()).catch(() => {}));
  } else if (hit) event.waitUntil(mutate(()=>remove(cache,name,req.url)).catch(() => {}));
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
