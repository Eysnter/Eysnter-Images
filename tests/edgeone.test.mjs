import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import { GalleryKV } from '../deploy/edgeone/kv.js';
process.env.DB_TYPE = 'kv';
await import('../deploy/edgeone/build.js');
const { onRequest } = await import('../edge-functions/api/[[path]].js');

function namespace() {
  const store = new Map();
  const check = key => assert.match(key, /^[a-zA-Z0-9_]{1,512}$/);
  return {
    store,
    async get(key) { check(key); return store.get(key) ?? null; },
    async put(key,value) { check(key); store.set(key, value); },
    async delete(key) { check(key); store.delete(key); },
    async list({prefix,limit,cursor}) {
      check(prefix);
      const all = Array.from(store.keys()).filter(k=>k.startsWith(prefix)).sort();
      const start = Number(cursor || 0), end = start + limit;
      return {keys:all.slice(start,end).map(key=>({key})), complete:end>=all.length, cursor:String(end)};
    }
  };
}

import { makeClient, cosFlow } from './cos-flow.mjs';
const client = env => makeClient(onRequest, env);

test('EdgeOne keeps the loader in the static shell and publishes the Vue assets', () => {
  const html = readFileSync('public/index.html','utf8');
  assert.match(html, /edgeone-pages/);
  assert.doesNotMatch(html, /"\/entry\//);
  assert.match(html, /\.entry-loader-duck\{[^}]*width:48px;height:40px/);
  assert.match(html, /window\.__siteEntry=/);
  assert.match(html, /gallery-startup-error/);
  const assets = Array.from(html.matchAll(/(?:src|href)="(\/[^"]+)"/g), m => m[1]);
  assert.ok(assets.some(path=>path.startsWith('/js/')));
  assert.ok(assets.some(path=>path.startsWith('/css/')));
  for (const path of assets) assert.ok(existsSync('public'+path),path);
});

test('EdgeOne only sends backend paths to functions and rewrites Vue routes', async () => {
  assert.ok(!existsSync('edge-functions/[[path]].js'));
  const {rewrites} = JSON.parse(readFileSync('edgeone.json','utf8'));
  for (const route of ['/dashboard','/add','/adminLogin','/browse/*']) {
    assert.ok(rewrites.some(rule=>rule.source===route && rule.destination==='/index.html'));
  }
  for (const entry of ['api/[[path]]','dav/index','dav/[[path]]','file/[[path]]','random','upload/index','upload/[[path]]']) {
    assert.equal(typeof (await import('../edge-functions/'+entry+'.js')).onRequest,'function');
  }
});

test('EdgeOne fails closed without a database or passwords', async () => {
  const call = client({});
  assert.equal((await call('/js/absent.js')).status,404);
  assert.equal((await call('/api/auth/login',{authCode:'admin'})).status,503);
  assert.equal((await client({img_url:namespace()})('/api/public/gallery')).status,503);
});

test('EdgeOne KV preserves key prefixes, metadata, binary values, TTL and cursors', async () => {
  const db = new GalleryKV(namespace());
  const key = "照片/风_雪 1(!).png";
  await db.put(key,'',{metadata:{FileName:'风雪'}});
  await db.put('照片/z',new Uint8Array([0,255]));
  await db.put('manage@stale','stale',{expiration:1});
  assert.equal(await db.get('manage@stale'),null);
  const page = await db.list({prefix:'照片/',limit:1});
  const next = await db.list({prefix:'照片/',cursor:page.cursor});
  assert.equal(next.list_complete,true);
  assert.equal(next.cursor,undefined);
  assert.equal([...page.keys,...next.keys].find(k=>k.name===key).metadata.FileName,'风雪');
  assert.deepEqual(new Uint8Array(await db.get('照片/z')),new Uint8Array([0,255]));
});

test('EdgeOne can use an explicitly configured HTTPS origin with same-site sessions', async t => {
  t.mock.method(globalThis,'fetch', async (url,init) => {
    assert.equal(new URL(url).host,'origin.test');
    if (init.method === 'POST') return new Response('ok',{headers:{'Set-Cookie':'user_session=test; HttpOnly; Path=/'}});
    assert.equal(init.headers.get('cookie'),'user_session=test');
    return Response.json({totalCount:14});
  });
  const call = client({GALLERY_ORIGIN:'https://origin.test'});
  assert.equal((await call('/api/auth/login',{authCode:'sample'})).status,200);
  assert.equal((await (await call('/api/public/gallery')).json()).totalCount,14);
  assert.equal((await client({GALLERY_ORIGIN:'https://gallery.test'})('/api/public/gallery')).status,503);
});

test('EdgeOne bundle signs COS uploads and reads back a multi-part photo after login', async t => {
  const raw = namespace();
  const env = {img_url:raw, AUTH_CODE:'upload-test', BASIC_USER:'owner', BASIC_PASS:'admin-test',
    S3_ACCESS_KEY_ID:'test-id', S3_SECRET_ACCESS_KEY:'test-secret',
    S3_BUCKET_NAME:'images-123', S3_ENDPOINT:'https://cos.ap-guangzhou.myqcloud.com', S3_REGION:'ap-guangzhou'};
  await cosFlow(t, env, onRequest, () => {
    assert.ok(![...raw.store.keys()].some(key=>key.startsWith('galleryParts_')));
  });
});
