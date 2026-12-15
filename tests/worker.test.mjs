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
