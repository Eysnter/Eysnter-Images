const MAX_PART = 768 * 1024;
const PREFIX = 'galleryParts_';
const LIFETIME = 60 * 60 * 1000;
const reject = (message, status = 400) => new Response(message, {status});

// Bound an abandoned upload's lifetime. EdgeOne KV has no native TTL.
async function sweep(raw) {
  const {keys} = await raw.list({prefix:PREFIX, limit:32});
  await Promise.all(keys.filter(({key}) => Number(key.split('_')[1]) < Date.now() - LIFETIME)
    .map(({key}) => raw.delete(key)));
}

export async function receivePart(request, raw, dispatch, waitUntil) {
  const match = /^([a-f0-9-]{36})\/(\d{1,2})\/(\d{1,2})$/.exec(request.headers.get('X-Gallery-Part'));
  const type = request.headers.get('X-Gallery-Type') || '';
  if (!match || !/^multipart\/form-data; boundary=[a-zA-Z0-9._-]{1,100}$/.test(type)) {
    return reject('Invalid upload headers');
  }
  const [, id, index, count] = match;
  const i = Number(index), total = Number(count);
  if (total < 1 || total > 27 || i >= total || request.method !== 'POST') return reject('Invalid part');
  const cookie = request.headers.get('cookie') || '';
  const check = await dispatch(new Request(new URL('/api/auth/sessionCheck', request.url), {headers:{cookie}}));
  if (!check.ok || !(await check.json()).valid) return reject('Unauthorized', 401);
  const data = await request.arrayBuffer();
  if (data.byteLength > MAX_PART || (i < total-1 && data.byteLength !== MAX_PART)) return reject('Invalid size', 413);

  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(
    JSON.stringify([request.url, cookie, id, type, total])));
  const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
  const root = PREFIX + id.slice(0,13) + '_' + hash + '_';
  const created = Number(id.slice(0,13));
  if (!Number.isSafeInteger(created) || Math.abs(Date.now()-created) > LIFETIME) return reject('Expired upload');
  if (i === 0) waitUntil((raw.cleanupExpired ? raw.cleanupExpired() : sweep(raw)).catch(() => console.warn('Pending part cleanup failed')));
  if (i < total - 1) {
    await raw.put(root + i, data);
    return new Response(null, {status:204});
  }

  const keys = Array.from({length:i}, (_, n) => root+n);
  const bytes = new Uint8Array(i * MAX_PART + data.byteLength);
  for (let n = 0; n < i; n += 4) {
    const parts = await Promise.all(keys.slice(n,n+4).map(key => raw.get(key,{type:'arrayBuffer'})));
    if (parts.some(p => p?.byteLength !== MAX_PART)) return reject('Missing upload part',409);
    parts.forEach((p,j) => bytes.set(new Uint8Array(p), (n+j) * MAX_PART));
  }
  bytes.set(new Uint8Array(data), i * MAX_PART);
  const headers = new Headers(request.headers);
  for (const h of ['content-length','x-gallery-part','x-gallery-type']) headers.delete(h);
  headers.set('content-type', type);
  const result = await dispatch(new Request(request.url, {method:'POST', headers, body:bytes}));
  waitUntil(Promise.allSettled(keys.map(k => raw.delete(k))));
  return result;
}
