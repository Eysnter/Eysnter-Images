import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SqliteD1 } from '../deploy/server/sqliteD1.js';
import '../deploy/server/register.mjs';
const { default: worker } = await import('../deploy/worker/index.js');
const db = new SqliteD1(':memory:');
db.exec(readFileSync(new URL('../database/init.sql', import.meta.url), 'utf8'));
const objects=new Map();
const env = {img_d1:db,img_r2:{put:async(key,body)=>objects.set(key,body),delete:async key=>objects.delete(key),get:async key=>objects.has(key)?{body:objects.get(key),size:objects.get(key).size,writeHttpMetadata(){}}:null}, thumbnail:async()=>new Response('fixture preview',{headers:{'Content-Type':'image/webp','Cache-Control':'public, max-age=30'}})};
let cookie = '';
async function call(path, body, method, headers={}) {
  const pending=[];
  const response=await worker.fetch(new Request('https://gallery.test'+path, {method:method||(body?'POST':'GET'),headers:{cookie,...(body instanceof FormData?{}:{'content-type':'application/json'}),...headers},body:body instanceof FormData?body:body&&JSON.stringify(body)}),env,{waitUntil(p){pending.push(p)}});
  await Promise.all(pending);
  cookie=response.headers.get('set-cookie')?.split(';')[0]||cookie;
  return response;
}
async function upload(folder,name){const body=new FormData();body.set('file',new File([new Uint8Array(70000)],name,{type:'image/png'}));const r=await call('/upload?uploadChannel=cfr2&autoRetry=false&uploadFolder='+folder,body);assert.equal(r.status,200);return (await r.json())[0].src.slice(6)}
const route='/api/manage/gallery';
const select=(names,selected)=>call(route,{action:'selection',names,selected});
const gallery=async()=> (await (await call('/api/public/gallery')).json()).files.map(f=>f.name);
test('manual selection is owner-only, safely seeds existing public items and never auto-publishes uploads',async()=>{
  assert.equal((await select(['private/b.png'],true)).status,401);
  await call('/api/auth/login',{authCode:'admin'});
  const a=await upload('public','a.png'),b=await upload('private','b.png'),c=await upload('private','c.png');
  assert.equal((await call(route,{action:'publish',mode:'folder',folder:'public'})).status,200);
  assert.deepEqual(await gallery(),[a]);
  assert.equal((await select([b],true)).status,200);
  assert.deepEqual((await gallery()).sort(),[a,b].sort());
  const before=await call('/api/public/gallery?cache=1'); const etag=before.headers.get('etag');
  const listing=await before.json();const version=listing.files.find(f=>f.name===b).metadata.Preview.revision;
  assert.equal(listing.files.find(f=>f.name===b).metadata.GalleryRevision,version);
  const preview=await call('/file/'+b+'?galleryWidth=240&v='+version); assert.equal(preview.status,200);
  assert.equal((await call('/file/'+b+'?galleryOriginal=1&v='+version)).status,200);
  const pvtag=preview.headers.get('etag');
  assert.equal((await select([a,b],false)).status,200);
  assert.deepEqual(await gallery(),[]);
  assert.equal((await call('/file/'+b+'?galleryWidth=240')).status,404);
  assert.equal((await call('/file/'+b+'?galleryWidth=240&v='+version,null,'GET',{'If-None-Match':pvtag})).status,404);
  assert.equal((await call('/file/'+b+'?galleryOriginal=1&v='+version)).status,404);
  assert.equal((await call('/file/'+b)).status,200); // Direct existing share is independent.
  assert.notEqual((await call('/api/public/gallery?cache=1',null,'GET',{'If-None-Match':etag})).status,304);
  assert.equal((await select([c,'missing.jpg'],true)).status,400);
  assert.deepEqual(await gallery(),[]);
  assert.equal((await select([c],true)).status,200);
  const d=await upload('private','d.png');
  assert.deepEqual(await gallery(),[c]);
  const config=(await(await call(route)).json()).config;
  assert.equal(config.mode,'manual'); assert.deepEqual(config.selected,[c]);
  assert.equal((await call(route,{action:'favorite',name:d,favorite:true})).status,200);
  assert.deepEqual(await gallery(),[c]);
  // The owner can pause a folder and edit other selections without losing the old manual choice.
  assert.equal((await call(route,{action:'publish',mode:'manual',hiddenFolders:['private']})).status,200);
  assert.deepEqual(await gallery(),[]);
  assert.equal((await select([d],true)).status,400);
  assert.equal((await select([a],true)).status,200);
  assert.deepEqual(await gallery(),[a]);
  assert.equal((await call(route,{action:'publish',mode:'manual',hiddenFolders:[]})).status,200);
  assert.deepEqual((await gallery()).sort(),[a,c].sort());
  const renamed=await call('/api/manage/metadata/'+c,{FileName:'renamed.png'},'PATCH'); assert.equal(renamed.status,200,await renamed.clone().text());
  const newId=(await renamed.json()).newFileId;
  assert.deepEqual((await gallery()).sort(),[a,newId].sort());
  const moved=await call('/api/manage/move/'+newId+'?dist=moved&folder=false'); assert.equal(moved.status,200,await moved.clone().text());
  const movedId=(await moved.json()).newFileId;
  assert.deepEqual((await gallery()).sort(),[a,movedId].sort());
  assert.equal((await call('/api/manage/delete/'+movedId,null,'DELETE')).status,200);
  assert.deepEqual(await gallery(),[a]);
  const fresh=await upload('moved','renamed.png');
  assert.deepEqual(await gallery(),[a]);
  assert.equal((await call('/file/'+fresh+'?galleryWidth=240')).status,404);
  assert.equal((await call('/file/'+fresh)).status,200);
  // A slow versioned variant must not escape a concurrent pause or replacement.
  const adapter=(await import('../backend/utils/databaseAdapter.js')).getDatabase(env);
  const oldThumbnail=env.thumbnail;
  async function slowVariant(change){
    assert.equal((await call(route,{action:'publish',mode:'all'})).status,200);
    const meta=(await(await call('/api/public/gallery?cache=1')).json()).files.find(f=>f.name===a).metadata;
    let enter,release;const entered=new Promise(r=>enter=r),gate=new Promise(r=>release=r);
    env.thumbnail=async()=>{enter();await gate;return new Response('old variant',{headers:{'Content-Type':'image/webp','Cache-Control':'public'}})};
    const request=call('/file/'+a+'?galleryWidth=240&v='+meta.GalleryRevision);
    await entered;await change();release();const result=await request;env.thumbnail=oldThumbnail;return result;
  }
  const paused=await slowVariant(async()=>{assert.equal((await call(route,{action:'publish',mode:'off'})).status,200)});
  assert.equal(paused.status,409);
  const replaced=await slowVariant(async()=>{const record=await adapter.getWithMetadata(a);record.metadata.TimeStamp+=1000;await adapter.put(a,record.value,{metadata:record.metadata})});
  assert.equal(replaced.status,409);
});

test('new manual mode requires configured owner credentials and a genuine owner session, never an automation token',async()=>{
  function fresh(cfg){
    const sqlite=new SqliteD1(':memory:');sqlite.exec(readFileSync(new URL('../database/init.sql',import.meta.url),'utf8'));
    const e={img_d1:sqlite,...cfg};let c='';
    return async(path,body,headers={})=>{const pending=[];const r=await worker.fetch(new Request('https://gallery.test'+path,{method:'POST',headers:{cookie:c,'content-type':'application/json',...headers},body:JSON.stringify(body)}),e,{waitUntil(p){pending.push(p)}});await Promise.all(pending);c=r.headers.get('set-cookie')?.split(';')[0]||c;return r};
  }
  const manual={action:'publish',mode:'manual'};
  const empty=fresh({AUTH_CODE:'',BASIC_USER:'',BASIC_PASS:''});
  assert.equal((await empty(route,manual)).status,403);
  assert.equal((await empty('/api/auth/adminLogin',{})).status,200);
  assert.equal((await empty(route,manual)).status,403);
  assert.equal((await empty(route,{action:'publish',mode:'off'})).status,200); // Historical open-mode behavior unchanged.
  const protectedSite=fresh({AUTH_CODE:'fixture-upload-password',BASIC_USER:'fixture-owner',BASIC_PASS:'fixture-owner-password'});
  assert.equal((await protectedSite(route,manual)).status,401);
  assert.equal((await protectedSite('/api/auth/login',{authCode:'fixture-upload-password'})).status,200);
  assert.equal((await protectedSite(route,manual)).status,401);
  assert.equal((await protectedSite('/api/auth/adminLogin',{username:'fixture-owner',password:'fixture-owner-password'})).status,200);
  assert.equal((await protectedSite(route,manual)).status,200);
  const token=await protectedSite('/api/manage/apiTokens',{name:'fixture',owner:'fixture',permissions:['manage']});assert.equal(token.status,200);
  const headers={cookie:'',Authorization:'Bearer '+(await token.json()).token};
  assert.equal((await protectedSite(route,manual,headers)).status,401);
  assert.equal((await protectedSite(route,{action:'selection',names:['missing.jpg'],selected:true},headers)).status,401);
});
