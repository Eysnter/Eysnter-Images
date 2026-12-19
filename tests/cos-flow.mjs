import assert from 'node:assert/strict';

export function makeClient(onRequest, env) {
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

export async function cosFlow(t, env, onRequest, checkCleanup) {
  const client = config => makeClient(onRequest, config);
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
  await checkCleanup();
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
}
