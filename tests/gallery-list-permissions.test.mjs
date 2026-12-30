import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SqliteD1 } from '../deploy/server/sqliteD1.js';
import '../deploy/server/register.mjs';
const { default: worker } = await import('../deploy/worker/index.js');
const { getDatabase } = await import('../backend/utils/databaseAdapter.js');

function fixture(){
 const sqlite=new SqliteD1(':memory:');sqlite.exec(readFileSync(new URL('../database/init.sql',import.meta.url),'utf8'));
 const env={img_d1:sqlite,img_r2:{put:async()=>{},delete:async()=>{}}},pending=[];let ownerCookie='';
 const db=getDatabase(env);
 async function call(path,{method='GET',body,headers={},owner=true}={}){
  const options={method,headers:{...(owner&&ownerCookie?{cookie:ownerCookie}:{}),...(!(body instanceof FormData)?{'content-type':'application/json'}:{}),...headers},...(body===undefined?{}:{body:body instanceof FormData?body:JSON.stringify(body)})};
  const response=await worker.fetch(new Request('https://fixture.gallery.test'+path,options),env,{waitUntil(p){pending.push(p)}});
  await Promise.allSettled(pending.splice(0));
  if(owner&&response.headers.get('set-cookie'))ownerCookie=response.headers.get('set-cookie').split(';')[0];
  return response;
 }
 const login=()=>call('/api/auth/login',{method:'POST',body:{authCode:'admin'}});
 async function configureBrowse(){const old=await (await call('/api/manage/sysConfig/others')).json();old.publicBrowse={...old.publicBrowse,enabled:true,allowedDir:''};assert.equal((await call('/api/manage/sysConfig/others',{method:'POST',body:old})).status,200)}
 async function upload(name,folder,type='image/png'){
  const body=new FormData();body.set('file',new File(['fixture only'],name,{type}));
  const r=await call('/upload?uploadChannel=cfr2&autoRetry=false&uploadNameType=origin&uploadFolder='+encodeURIComponent(folder),{method:'POST',body});assert.equal(r.status,200,await r.text());
 }
 return {call,login,configureBrowse,upload,db};
}

test('list-only API token cannot rebuild, merge or delete index operations; owner and manage scopes retain access',async t=>{
 t.mock.method(globalThis,'fetch',async()=>Response.json({}));const f=fixture();assert.equal((await f.login()).status,200);
 async function token(permissions){const r=await f.call('/api/manage/apiTokens',{method:'POST',body:{name:'fixture',owner:'fixture',permissions}});assert.equal(r.status,200);return (await r.json()).token}
 const readonly=await token(['list']),manager=await token(['manage']);
 const as=(value)=>({owner:false,headers:{Authorization:'Bearer '+value}});
 assert.equal((await f.call('/api/manage/list',as(readonly))).status,200);
 assert.equal((await f.call('/api/manage/list?action=info',as(readonly))).status,200);
 for(const action of ['rebuild','merge-operations','delete-operations'])assert.equal((await f.call('/api/manage/list?action='+action,as(readonly))).status,401,action);
 assert.equal((await f.call('/api/manage/list?action=delete-operations',as(manager))).status,200);
 assert.equal((await f.call('/api/manage/list?action=merge-operations')).status,200);
 assert.equal((await f.call('/api/manage/list?action=delete-operations',{...as(manager),method:'DELETE'})).status,405);
 assert.equal((await f.call('/api/manage/list',{method:'POST',body:{}})).status,405);
 assert.equal((await f.call('/api/manage/list?action=delete-operations',{...as(manager),method:'POST',body:{}})).status,200);
});

test('normal and public list accept literal percent, including already encoded literal percent sequences',async t=>{
 t.mock.method(globalThis,'fetch',async()=>Response.json({}));const f=fixture();await f.login();await f.configureBrowse();await f.upload('plain.png','folder');
 for(const route of ['/api/manage/list?recursive=true','/api/public/list?recursive=true']){
  for(const query of ['%','%ZZ','%2F']){
   const r=await f.call(route+'&search='+encodeURIComponent(query));assert.equal(r.status,200,`${route} ${query}: ${await r.clone().text()}`);
   assert.equal((await r.json()).files.length,0,`${query} must remain a literal search term`);
  }
 }
});

test('manual publication gates browse files, directories, total and search before pagination, while other file types remain available',async t=>{
 t.mock.method(globalThis,'fetch',async()=>Response.json({}));const f=fixture();await f.login();await f.configureBrowse();
 await f.upload('selected.png','visible');await f.upload('unselected.png','private-folder');await f.upload('mixed.png','mixed');await f.upload('note.txt','mixed','text/plain');
 const admin=await (await f.call('/api/manage/gallery')).json();const chosen=admin.files.find(x=>x.name==='visible/selected.png');assert.ok(chosen);
 await f.db.put('manage@sysConfig@gallery',JSON.stringify({mode:'manual',selected:[chosen.name],selectedVersions:{[chosen.name]:String(chosen.metadata.TimeStamp)}}));
 const root=await (await f.call('/api/public/list?count=1',{owner:false})).json();
 assert.deepEqual(root.directories.sort(),['mixed','visible']);assert.equal(root.files.length,0);
 const recursive=await (await f.call('/api/public/list?recursive=true&count=1',{owner:false})).json();assert.equal(recursive.totalCount,2);assert.equal(recursive.files.length,1);
 const next=await (await f.call('/api/public/list?recursive=true&start=1&count=1',{owner:false})).json();assert.deepEqual([recursive.files[0].name,next.files[0].name].sort(),['mixed/note.txt','visible/selected.png']);
 const hidden=await (await f.call('/api/public/list?dir=private-folder',{owner:false})).json();assert.equal(hidden.totalCount,0);assert.deepEqual(hidden.files,[]);
 assert.equal((await (await f.call('/api/public/list?recursive=true&search=unselected',{owner:false})).json()).totalCount,0);
 const imageOnly=await (await f.call('/api/public/list?recursive=true&type=image',{owner:false})).json();assert.deepEqual(imageOnly.files.map(x=>x.name),['visible/selected.png']);
 // Version mismatch cannot re-publish replacement contents merely by filename.
 await f.db.put('manage@sysConfig@gallery',JSON.stringify({mode:'manual',selected:[chosen.name],selectedVersions:{[chosen.name]:String(Number(chosen.metadata.TimeStamp)+1)}}));
 const replaced=await (await f.call('/api/public/list?recursive=true',{owner:false})).json();assert.deepEqual(replaced.files.map(x=>x.name),['mixed/note.txt']);assert.deepEqual(replaced.directories,['mixed']);
});
