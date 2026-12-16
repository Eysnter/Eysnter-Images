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
  return async (path, body) => {
    const request = new Request('https://gallery.test' + path, {
      headers: { cookie, 'content-type': 'application/json' },
      method: body ? 'POST' : 'GET',
      body: body && JSON.stringify(body)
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
