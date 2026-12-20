import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SqliteD1 } from '../deploy/server/sqliteD1.js';
import '../deploy/server/register.mjs';
const { default: worker } = await import('../deploy/worker/index.js');

function fixture(config = {}) {
  const db = new SqliteD1(':memory:');
  db.exec(readFileSync(new URL('../database/init.sql', import.meta.url), 'utf8'));
  const env = { img_d1: db, ...config };
  const pending = [];
  const ctx = { waitUntil(p) { pending.push(p); } };
  let cookie = '';
  return async (path, body, method, extraHeaders = {}) => {
    const request = new Request('https://gallery.test' + path, {
      headers: body instanceof FormData ? {cookie, ...extraHeaders} : { cookie, 'content-type': 'application/json', ...extraHeaders },
      method: method || (body ? 'POST' : 'GET'),
      body: body instanceof FormData ? body : body && JSON.stringify(body)
    });
    const response = await worker.fetch(request, env, ctx);
    await Promise.all(pending.splice(0));
    cookie = response.headers.get('set-cookie')?.split(';')[0] || cookie;
    return response;
  };
}

test('Gallery pages load the compiled app without masking API or asset errors', async () => {
  const html = readFileSync(new URL('../frontend-dist/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="app"/);
  for (const [, path] of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
    assert.ok(readFileSync(new URL('../frontend-dist' + path, import.meta.url)).length, path);
  }
  const call = fixture({
    ASSETS: {
      fetch(request) {
        const path = new URL(request.url).pathname;
        return path === '/' ? new Response(html) : new Response(null, { status: 404 });
      }
    }
  });
  for (const page of ['/', '/add', '/dashboard/', '/favorites', '/browse/a/b', '/login?next=/add']) {
    assert.equal(await (await call(page)).text(), html, page);
  }
  assert.equal((await call('/api/missing')).status, 404);
  assert.equal((await call('/js/missing.js')).status, 404);
  assert.equal((await call('/upload', {})).status, 401);
  const config = await call('/api/userConfig');
  assert.match(config.headers.get('content-type'), /application\/json/);
  assert.equal(typeof await config.json(), 'object');
});

test('Gallery starts dark, and a saved site preference reaches visitors', async () => {
  const call = fixture();
  const theme = async () => (await (await call('/api/userConfig')).json()).defaultTheme;
  assert.equal(await theme(), 'dark');
  await call('/api/auth/login', {authCode:'admin'});
  const page = '/api/manage/sysConfig/page';
  const settings = await (await call(page)).json();
  const field = settings.config.find(item => item.id === 'defaultTheme');
  assert.deepEqual(field.options.map(entry => entry.value), ['dark','light']);
  field.value = 'light';
  assert.equal((await call(page, settings)).status, 200);
  assert.equal(await theme(), 'light');
});

test('Deleting the last photo preserves its upload directory and adjacent folders', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const removed = [];
  const call = fixture({img_r2:{put:async () => {}, delete:async key => removed.push(key)}});
  await call('/api/auth/login',{authCode:'admin'});
  for (const folder of ['风景','风景副本']) {
    const body = new FormData();
    body.set('file',new File(['test'],'星空.png',{type:'image/png'}));
    const uploaded = await call('/upload?uploadChannel=cfr2&autoRetry=false&uploadFolder='+encodeURIComponent(folder),body);
    assert.equal(uploaded.status,200);
  }
  const deleted = await call('/api/manage/delete/风景/星空.png?folder=false');
  assert.equal(deleted.status,200,await deleted.text());
  assert.deepEqual(removed,['风景/星空.png']);
  const list = await (await call('/api/manage/list')).json();
  assert.deepEqual(list.directories.sort(),['风景','风景副本']);
  const gallery = await (await call('/api/manage/gallery')).json();
  assert.deepEqual(gallery.files.map(file => file.name), ['风景副本/星空.png']);
});

test('gallery serves bounded variants, backfills old files and deletes derivatives with the original', async () => {
  const objects = new Map();
  const call = fixture({img_r2: {
    put: async (key, body) => objects.set(key, body),
    get: async key => ({ body: objects.get(key), size: objects.get(key).size, writeHttpMetadata() {} }),
    delete: async key => objects.delete(key)
  }});
  const route = '/api/manage/previews';
  assert.equal((await call(route, new FormData())).status, 401);
  await call('/api/auth/login', {authCode:'admin'});
  const webp = new Uint8Array(32);
  webp.set(Buffer.from('RIFF....WEBPVP8 '));
  webp[26] = 240;
  webp[28] = 120;
  function variant() {
    const form = new FormData();
    form.set('preview240', new Blob([webp], {type:'image/webp'}), '240.webp');
    form.set('previewColor', '#123456');
    form.set('displayWidth','1200');
    form.set('displayHeight','600');
    return form;
  }
  const original = new Uint8Array(70000);
  async function upload(form) {
    form.set('file', new File([original], 'test.jpg', {type:'image/jpeg'}));
    const res = await call('/upload?uploadChannel=cfr2&autoRetry=false', form);
    assert.equal(res.status, 200);
    return (await res.json())[0].src;
  }
  const path = await upload(variant());
  assert.equal(objects.size, 2);
  assert.equal((await (await call(path)).arrayBuffer()).byteLength, original.length);
  const preview = await call(path+'?galleryWidth=240');
  assert.equal(preview.headers.get('content-type'), 'image/webp');
  assert.deepEqual(new Uint8Array(await preview.arrayBuffer()), webp);
  assert.equal((await call(path+'?galleryWidth=241')).status, 404);
  await call('/api/manage/gallery', { action:'publish', mode:'all' });
  const gallery = async () => (await (await call('/api/public/gallery')).json()).files;
  const first = (await gallery())[0].metadata;
  assert.deepEqual(first.Preview, {widths:[240],color:'#123456'});
  assert.equal(first.Width,1200);
  assert.equal(first.FileSizeBytes,70000);
  assert.equal((await call('/api/manage/delete/'+path.slice(6), null, 'DELETE')).status,200);
  assert.equal(objects.size,0);
  const invalid = new FormData();
  invalid.set('preview240', new Blob(['fake'], {type:'image/webp'}));
  const old = await upload(invalid);
  assert.equal(objects.size,1);
  const form = variant();
  form.set('name',old.slice(6));
  const post = () => call(route, form, 'POST', { 'x-gallery-preview':'1' });
  assert.equal((await post()).status,409);
  form.set('time', String((await gallery())[0].metadata.TimeStamp));
  assert.equal((await post()).status,200);
  assert.equal((await post()).status,200);
  assert.equal(objects.size,2);
  assert.deepEqual((await gallery())[0].metadata.Preview.widths,[240]);
});

test('Worker routes protect uploads and initialize a new gallery', async () => {
  const call = fixture();
  assert.equal((await call('/upload', {})).status, 401);
  assert.equal((await call('/api/manage/gallery')).status, 401);
  assert.equal((await call('/api/auth/login', {authCode:'admin'})).status, 200);
  const first = await call('/api/manage/gallery');
  assert.equal(first.status, 200);
  assert.deepEqual((await first.json()).files, []);
  assert.equal((await call('/api/manage/folders',{parent:'',name:'旅行'})).status, 201);
  assert.deepEqual((await (await call('/api/manage/gallery')).json()).folders, ['旅行']);
});
test('Explicit upload password overrides the initial password and stays separate from admin',async()=>{
  const call=fixture({AUTH_CODE:'test-only',BASIC_USER:'owner',BASIC_PASS:'separate-test'});
  assert.equal((await call('/api/auth/login',{authCode:'admin'})).status,401);
  assert.equal((await call('/api/auth/login',{authCode:'test-only'})).status,200);
  assert.equal((await call('/api/manage/gallery')).status,401);
});

test('Default image names, collisions, editable links and favorites', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const objects = new Map();
  const call = fixture({ img_r2: {
    put: async (key, body) => objects.set(key, {body}),
    get: async key => objects.get(key),
    delete: async key => objects.delete(key)
  }});
  await call('/api/auth/login', {authCode:'admin'});
  async function upload(name) {
    const body = new FormData();
    body.set('file', new File(['test'], name, {type:'image/png'}));
    const result = await call('/upload?uploadChannel=cfr2&autoRetry=false&uploadFolder=album', body);
    const raw = await result.text();
    assert.equal(result.status, 200, raw);
    return JSON.parse(raw)[0].src;
  }
  assert.equal(await upload('DSC_001.png'), '/file/album/00001.png');
  assert.equal(await upload('初音4K.png'), '/file/album/初音4K.png');
  assert.equal(await upload('初音4K.png'), '/file/album/初音4K_2.png');
  assert.equal(await upload('�%ab.png'), '/file/album/00002.png');
  assert.equal((await call('/api/manage/gallery', {action:'favorite', name:'album/00001.png', favorite:true})).status,200);
  const edit = FileName => call('/api/manage/metadata/album/00001.png',{FileName},'PATCH');
  assert.equal((await edit('初音4K.png')).status,409);
  assert.ok(objects.has('album/00001.png'));
  const renamed = await edit('白露');
  const data = await renamed.json();
  assert.equal(renamed.status, 200, data.message);
  assert.equal(data.newFileId,'album/白露.png');
  assert.equal(data.metadata.FileName,'白露.png');
  assert.ok(objects.has('album/白露.png'));
  assert.ok(!objects.has('album/00001.png'));
  const {files} = await (await call('/api/manage/gallery')).json();
  assert.ok(files.find(f => f.name === 'album/白露.png')?.favorite);
});

test('Concurrent name allocation is persistent and works across directories', async () => {
  const {buildUniqueFileId} = await import('../backend/upload/uploadTools.js');
  const db = new SqliteD1(':memory:');
  db.exec(readFileSync(new URL('../database/init.sql', import.meta.url), 'utf8'));
  const next = (i,name='camera.jpg') => buildUniqueFileId({env:{img_d1:db}, url:new URL('https://test/?uploadFolder='+i)},name,'image/jpeg');
  const ids = await Promise.all(Array.from({length:12},(_, i) => next(i)));
  assert.equal(new Set(ids.map(id=>id.split('/')[1])).size,12);
  assert.equal(await next(9), '9/00013.jpg');
  assert.deepEqual((await Promise.all([next(1,'海.jpg'),next(1,'海.jpg')])).sort(), ['1/海.jpg','1/海_2.jpg']);
});

test('Provider object prefixes, virtual-host links and CDN suffix survive rename', async () => {
  const {updateObjectLinks} = await import('../backend/utils/storage/s3Keys.js');
  const meta={S3Endpoint:'https://cos.ap-guangzhou.myqcloud.com',S3BucketName:'sample-123'};
  updateObjectLinks(meta,'01.jpg',{storagePath:'blog/',cdnDomain:'https://cdn.example/',urlSuffix:'?imageMogr2/thumbnail/180x'});
  updateObjectLinks(meta,'海.jpg');
  assert.equal(meta.S3FileKey,'blog/海.jpg');
  assert.equal(meta.S3CdnFileUrl,'https://cdn.example/blog/%E6%B5%B7.jpg?imageMogr2/thumbnail/180x');
  assert.match(meta.S3Location,/^https:\/\/sample-123\.cos\.ap-guangzhou\.myqcloud\.com\/blog\//);
});

test('S3-compatible provider saves an object under the configured prefix and aborts on copy error', async t => {
  const {S3Client} = await import('@aws-sdk/client-s3');
  const calls = [];
  let fail = true;
  t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  t.mock.method(S3Client.prototype, 'send', async command => {
    calls.push([command.constructor.name,command.input.Key]);
    if (command.constructor.name === 'CopyObjectCommand' && fail) throw new Error('copy refused');
    return {};
  });
  const call = fixture();
  await call('/api/auth/login', {authCode:'admin'});
  const channel = {
    provider:'oss', name:'oss-test', enabled:true, type:'s3',
    region:'cn-beijing', endpoint:'https://s3.oss-cn-beijing.aliyuncs.com',
    bucketName:'sample', accessKeyId:'test', secretAccessKey:'test',
    storagePath:'blog/', cdnDomain:'https://cdn.example', urlSuffix:'?x-oss-process=test'
  };
  await call('/api/manage/sysConfig/upload', {s3:{channels:[channel],loadBalance:{enabled:false}}});
  const body = new FormData();
  body.set('file',new File(['test'],'test.png',{type:'image/png'}));
  const result = await call('/upload?uploadChannel=s3&autoRetry=false',body);
  assert.equal(result.status,200,await result.text());
  const rename = () => call('/api/manage/rename/00001.png',{newFileId:'春天.png'});
  assert.equal((await rename()).status,500);
  assert.deepEqual(calls,[['PutObjectCommand','blog/00001.png'],['CopyObjectCommand','blog/春天.png']]);
  fail = false;
  const data = await (await rename()).json();
  assert.equal(data.newFileId, '春天.png');
  assert.equal(data.metadata.S3CdnFileUrl, 'https://cdn.example/blog/%E6%98%A5%E5%A4%A9.png?x-oss-process=test');
  assert.deepEqual(calls.at(-1),['DeleteObjectCommand','blog/00001.png']);
});

test('Folder covers are opt-in, admin-only, persistent and independent of home visibility', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const call = fixture({img_r2:{put:async () => {}}});
  const preview = (path,enabled) => call('/api/manage/folders',{action:'preview',path,enabled});
  const list = async () => (await call('/api/manage/list')).json();
  assert.equal((await preview('相册',true)).status,401);
  await call('/api/auth/login',{authCode:'admin'});
  assert.equal((await preview('不存在',true)).status,404);
  assert.equal((await preview('相册','false')).status,400);
  await call('/api/manage/folders',{parent:'',name:'相册'});
  assert.deepEqual((await list()).folderPreviews,{});
  assert.equal((await (await preview('相册',true)).json()).cover,null);
  for (const folder of ['相册','相册/子目录','相册副本']) {
    const body = new FormData();
    body.set('file',new File(['test'],'星空.png',{type:'image/png'}));
    const upload = await call('/upload?uploadChannel=cfr2&autoRetry=false&uploadFolder='+encodeURIComponent(folder),body);
    assert.equal(upload.status,200,await upload.text());
  }
  assert.deepEqual((await list()).folderPreviews, {相册:'相册/星空.png'});
  assert.equal((await preview('相册',false)).status,200);
  assert.deepEqual((await list()).folderPreviews,{});
  const publish = hiddenFolders => call('/api/manage/gallery',{action:'publish',mode:'all',hiddenFolders});
  const home = async () => (await call('/api/public/gallery')).json();
  assert.equal((await publish([])).status,200);
  assert.equal((await home()).totalCount,3);
  await preview('相册',true);
  assert.equal((await home()).totalCount,3);
  assert.equal((await publish(['相册'])).status,200);
  const result = await home();
  assert.deepEqual(result.files.map(file=>file.name),['相册副本/星空.png']);
  assert.equal(result.folderPreviews,undefined);
  assert.deepEqual((await list()).folderPreviews,{相册:'相册/星空.png'});
});

test('Choose the latest eligible direct image regardless of sort order',async () => {
  const {folderCovers} = await import('../backend/utils/folderRegistry.js');
  const files = ['a.jpg','c.jpg','b.jpg','nested/d.jpg','e.mp4','f.jpg','g.jpg'].map((name,i)=>({
    id:'p/dir/'+name,metadata:{TimeStamp:[1,3,2,4,5,6,7][i]}
  }));
  files[5].metadata.ListType='Block';
  files[6].metadata.ExpiresAt=1;
  assert.deepEqual(folderCovers(files,['p/dir','p/empty','p/dir/nested'],'p/'),{'p/dir':'p/dir/c.jpg','p/empty':null});
});

test('Missing metadata or R2 bound as img_url blocks login and gallery without touching the bucket', async () => {
  let calls = 0;
  const track = () => { calls++; };
  const bucket = { get: track, put: track, delete: track, list: track, head: track };
  for (const img_url of [undefined, bucket]) {
    const call = fixture({ img_d1: undefined, img_url });
    for (const [path, body] of [
      ['/api/auth/login', { authCode: 'admin' }], ['/api/auth/sessionCheck'],
      ['/api/public/gallery'], ['/upload', {}]
    ]) {
      const res = await call(path, body);
      assert.equal(res.status, 503, path);
      assert.equal(res.headers.has('set-cookie'), false);
      assert.equal((await res.json()).code, 'DATABASE_BINDING_ERROR');
    }
  }
  assert.equal(calls, 0);
});

test('Reconnected KV uses the saved password and resolves the session with a separate R2 binding', async () => {
  const records = new Map([
    ['manage@sysConfig@security', JSON.stringify({ auth: { user: { authCode: 'saved-test-code' } } })],
    ['manage@sysConfig@gallery', JSON.stringify({ mode: 'off' })]
  ]);
  const kv = {
    get: async key => records.get(key) ?? null,
    getWithMetadata: async key => ({ value: records.get(key) ?? null, metadata: null }),
    put: async (key, value) => records.set(key, value)
  };
  for (const binding of ['img_url', 'img']) {
    const call = fixture({ img_d1: undefined, [binding]: kv, img_r2: {} });
    assert.equal((await call('/api/auth/login', {authCode:'admin'})).status, 401);
    assert.equal((await call('/api/auth/login', {authCode:'saved-test-code'})).status, 200);
    assert.equal((await (await call('/api/auth/sessionCheck')).json()).valid, true);
    assert.deepEqual(await (await call('/api/public/gallery')).json(), {files: [], totalCount: 0});
  }
});

test('explicit Telegram failure never writes to R2', async () => {
  let writes = 0;
  const call = fixture({img_r2:{put: async () => { writes++; }}});
  await call('/api/auth/login', {authCode:'admin'});
  const form = new FormData();
  form.set('file', new File(['sample'], 'photo.jpg', {type:'image/jpeg'}));
  const res = await call('/upload?uploadChannel=telegram&autoRetry=true', form);
  assert.equal(res.status, 400);
  assert.match(await res.text(), /Telegram/);
  assert.equal(writes, 0);
});

test('public gallery advertises and serves an on-demand thumbnail for an original-only upload', async () => {
  const {thumbnail} = await import('../deploy/server/thumbnail.js');
  const {default: sharp} = await import('sharp');
  let file;
  const call = fixture({thumbnail, img_r2:{
    put: async (_, body) => {file = body;},
    get: async () => ({ body:file, size:file.size, writeHttpMetadata() {} })
  }});
  await call('/api/auth/login', {authCode:'admin'});
  const image = await sharp({create:{width:1200,height:900,channels:3,background:'blue'}}).png({compressionLevel:0}).toBuffer();
  const form = new FormData();
  form.set('file', new File([image], 'test.png', {type:'image/png'}));
  const res = await call('/upload?uploadChannel=cfr2&autoRetry=false', form);
  const path = (await res.json())[0].src;
  await call('/api/manage/gallery', { action:'publish', mode:'all' });
  const manifest = await call('/api/public/gallery?cache=1');
  const {files} = await manifest.json();
  const etag = manifest.headers.get('etag');
  assert.ok(etag);
  assert.equal((await call('/api/public/gallery?cache=1', null, 'GET', {'If-None-Match':etag})).status,304);
  const versioned = path+'?galleryWidth=800&v='+files[0].metadata.Preview.revision;
  const cached = await call(versioned);
  assert.equal(cached.headers.get('X-Gallery-Cache'), 'validate');
  const headers = {'If-None-Match':cached.headers.get('etag')};
  assert.equal((await call(versioned,null,'GET',headers)).status,304);
  await call('/api/manage/gallery', {action:'publish',mode:'off'});
  assert.notEqual((await call(versioned,null,'GET',headers)).status,304);
  assert.notEqual((await call('/api/public/gallery?cache=1', null,'GET',{'If-None-Match':etag})).status,304);
  assert.deepEqual(files[0].metadata.Preview.widths, [240,800,1600]);
  const preview = await call(path+'?galleryWidth=800');
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('content-type'), 'image/webp');
  assert.ok((await preview.arrayBuffer()).byteLength < image.length);
});
