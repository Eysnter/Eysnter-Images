import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import { GalleryKV } from '../deploy/edgeone/kv.js';
import '../deploy/edgeone/build.js';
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

function client(env) {
  let cookie = '';
  return async (path, body, headers={}) => {
    const pending = [];
    const request = new Request('https://gallery.test'+path,{
      method:body ? 'POST':'GET', headers:{cookie, 'content-type':'application/json', ...headers},
      body:body && (body instanceof Blob ? body : JSON.stringify(body))
    });
    const res = await onRequest({env,request,waitUntil:task=>pending.push(task)});
    await Promise.all(pending);
    cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
    return res;
  };
}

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
  const call = client(env);
  let saved, preview;
  t.mock.method(globalThis,'fetch', async (input,init) => {
    const request = new Request(input,init);
    if (new URL(request.url).hostname !== 'images-123.cos.ap-guangzhou.myqcloud.com') return Response.json({});
    assert.match(request.headers.get('authorization')||'',/AWS4-HMAC-SHA256/);
    if (new URL(request.url).pathname.includes('/_gallery_previews/')) {
      if (request.method === 'PUT') {
        preview = await request.arrayBuffer();
        return new Response(null, {headers:{etag:'"small"'}});
      }
      return new Response(preview, {headers:{'Content-Type':'image/webp','Content-Length':String(preview.byteLength)}});
    }
    if (request.method==='PUT') {
      assert.equal(request.headers.get('x-cos-forbid-overwrite'),'true');
      saved = await request.arrayBuffer();
      return new Response(null, {headers:{etag:'"dummy"'}});
    }
    return new Response(saved, {headers:{'Content-Type':'image/png','Content-Length':String(saved.byteLength)}});
  });
  const form = new FormData();
  const image = new Uint8Array(1610000);
  image.set([137,80,78,71,13,10,26,10]);
  image[image.length-1] = 32;
  form.set('file',new File([image],'sample.png',{type:'image/png'}));
  const input = new Response(form);
  const body = await input.blob();
  const url = '/upload?uploadChannel=s3&autoRetry=false';
  const size = 768 * 1024;
  const id = Date.now()+'a'.repeat(23);
  const send = i => call(url,body.slice(i*size,(i+1)*size),{
    'x-gallery-part':id+'/'+i+'/3', 'x-gallery-type':input.headers.get('content-type')});
  assert.equal((await send(0)).status,401);
  assert.equal((await call('/api/auth/login',{authCode:'upload-test'})).status,200);
  assert.equal((await (await call('/api/auth/sessionCheck')).json()).valid,true);
  assert.equal((await send(0)).status,204);
  assert.equal((await send(1)).status,204);
  const response = await send(2);
  assert.equal(response.status,200,await response.text());
  assert.equal(saved?.byteLength,image.byteLength);
  assert.ok(![...raw.store.keys()].some(key=>key.startsWith('galleryParts_')));
  const read = await call('/file/00001.png');
  assert.equal(read.status,200);
  assert.ok(Buffer.from(await read.arrayBuffer()).equals(image));
  assert.equal((await call('/api/auth/adminLogin',{username:'owner',password:'admin-test'})).status,200);
  assert.equal((await call('/api/manage/gallery',{action:'publish',mode:'all'})).status,200);
  const gallery = await (await client(env)('/api/public/gallery')).json();
  assert.equal(gallery.files[0].name,'00001.png');
  const variant = new Uint8Array(32);
  variant.set(Buffer.from('RIFF....WEBPVP8 '));
  variant[26] = 240;
  variant[28] = 120;
  const previews = new FormData();
  previews.set('name',gallery.files[0].name);
  previews.set('time',String(gallery.files[0].metadata.TimeStamp));
  previews.set('preview240',new File([variant],'240.webp',{type:'image/webp'}));
  const upload = new Response(previews);
  const result = await call('/api/manage/previews',await upload.blob(),{
    'x-gallery-preview':'1', 'content-type':upload.headers.get('content-type')
  });
  assert.equal(result.status,200,await result.text());
  assert.deepEqual(new Uint8Array(preview),variant);
  const publicFile = (await (await client(env)('/api/public/gallery')).json()).files[0];
  assert.deepEqual(publicFile.metadata.Preview,{widths:[240]});
  assert.ok(!JSON.stringify(publicFile).includes('test-secret'));
  const small = await client(env)('/file/00001.png?galleryWidth=240');
  assert.equal(small.headers.get('content-type'),'image/webp');
  assert.deepEqual(new Uint8Array(await small.arrayBuffer()),variant);
  assert.deepEqual(new Uint8Array(saved),image);
});
