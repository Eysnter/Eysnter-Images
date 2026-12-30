import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SqliteD1 } from '../deploy/server/sqliteD1.js';
import '../deploy/server/register.mjs';
const { default: worker } = await import('../deploy/worker/index.js');

function fixture(){
  const db=new SqliteD1(':memory:');
  db.exec(readFileSync(new URL('../database/init.sql',import.meta.url),'utf8'));
  const objects=new Map();
  const env={img_d1:db,img_r2:{put:async(key,body)=>objects.set(key,body),delete:async key=>objects.delete(key),get:async key=>objects.has(key)?{body:objects.get(key),size:objects.get(key).size,writeHttpMetadata(){}}:null},thumbnail:async()=>new Response('fixture preview',{headers:{'Content-Type':'image/webp'}})};
  let cookie='';
  async function call(path,body,method,headers={}){
    const pending=[];
    const res=await worker.fetch(new Request('https://gallery.test'+path,{method:method||(body?'POST':'GET'),headers:{cookie,...(body instanceof FormData?{}:{'content-type':'application/json'}),...headers},body:body instanceof FormData?body:body&&JSON.stringify(body)}),env,{waitUntil(p){pending.push(p)}});
    await Promise.all(pending);
    cookie=res.headers.get('set-cookie')?.split(';')[0]||cookie;
    return res;
  }
  async function upload(folder,name,nameType='default'){
    const body=new FormData();body.set('file',new File([new Uint8Array(70000)],name,{type:'image/png'}));
    const res=await call('/upload?uploadChannel=cfr2&autoRetry=false&uploadNameType='+nameType+'&uploadFolder='+folder,body);
    assert.equal(res.status,200);return (await res.json())[0].src.slice(6);
  }
  return {env,call,upload,login:()=>call('/api/auth/login',{authCode:'admin'})};
}
const manage='/api/manage/gallery', albums='/api/manage/albums', publicAlbums='/api/public/albums';
async function json(r,status=200){assert.equal(r.status,status,await r.clone().text());return r.json();}
test('picker page, global counts, folders, search, status and exact root are independent',async()=>{
  const f=fixture();await f.login();
  const a=await f.upload('cats','a.png','index'),b=await f.upload('cats/kittens','b.png'),c=await f.upload('dogs','c.png'),d=await f.upload('','root.png');
  await f.call(manage,{action:'publish',mode:'folder',folder:'cats'});
  await f.call(manage,{action:'favorite',name:c,favorite:true});
  const legacy=await json(await f.call(manage));assert.equal(legacy.files.length,4); assert.equal(legacy.files.find(x=>x.name===a).metadata.FileName,'a.png'); assert.equal(legacy.files.find(x=>x.name===a).metadata.Preview,undefined);
  const original=await json(await f.call(manage+'?page=1&search=a.png')); assert.deepEqual(original.files.map(x=>x.name),[a]);
  const page=await json(await f.call(manage+'?page=1&pageSize=1&dir=cats&recursive=false'));
  assert.deepEqual(page.files.map(x=>x.name),[a]); assert.ok(page.files[0].metadata.Preview?.widths.includes(240)); assert.equal(page.files[0].canPreview,true);assert.equal(page.totalCount,1);assert.equal(page.allCount,4);assert.equal(page.displayedCount,2);assert.equal(page.favoriteCount,1);
  assert.deepEqual(page.folders,['cats','cats/kittens','dogs']);
  const sub=await json(await f.call(manage+'?page=2&pageSize=1&dir=cats&recursive=true&sort=name'));
  assert.equal(sub.totalCount,2);assert.deepEqual(sub.files.map(x=>x.name),[b]);
  const root=await json(await f.call(manage+'?page=1&pageSize=50&dir=&recursive=false'));
  assert.deepEqual(root.files.map(x=>x.name),[d]);
  const favorite=await json(await f.call(manage+'?page=1&status=favorite&search=dogs&format=png'));
  assert.deepEqual(favorite.files.map(x=>x.name),[c]);
  assert.equal((await f.call(manage+'?page=-1')).status,400);
});
test('folder publication selection honors exact path and exclusion, preserving other folders',async()=>{
  const f=fixture();await f.login();
  const a=await f.upload('cats','a.png'),b=await f.upload('cats/kittens','b.png'),c=await f.upload('dogs','c.png');
  await f.call(manage,{action:'publish',mode:'manual',hiddenFolders:['cats/kittens']});
  await json(await f.call(manage,{action:'selection',names:[c],selected:true}));
  await json(await f.call(manage,{action:'selectionFolder',folder:'cats',recursive:true,selected:true}));
  let current=await json(await f.call(manage));
  assert.deepEqual(new Set(current.config.selected),new Set([a,c]));assert.ok(!current.config.selected.includes(b));
  assert.equal((await f.call(manage,{action:'selectionFolder',folder:'../unsafe',recursive:true,selected:true})).status,400);
  await json(await f.call(manage,{action:'selectionFolder',folder:'cats',recursive:false,selected:false}));
  current=await json(await f.call(manage));assert.deepEqual(current.config.selected,[c]);
  assert.equal((await f.call(manage,{action:'selectionFolder',folder:'dogs',recursive:false,selected:true},'POST',{cookie:''})).status,401);
});
test('albums are virtual, owner-only, filtered by actual per-image publication, versioned and remapped',async()=>{
  const f=fixture();await f.login();
  const a=await f.upload('cats','a.png'),b=await f.upload('dogs','b.png');
  await json(await f.call(manage,{action:'publish',mode:'folder',folder:'cats'}));
  const create=await json(await f.call(albums,{action:'save',title:'Album',description:'virtual',public:true,items:[b,a],cover:b}));
  const id=create.album.id;
  const secret=await json(await f.call(albums,{action:'save',title:'Private',description:'private',public:false,items:[a]}));
  assert.equal((await f.call(albums,null,'GET',{cookie:''})).status,401);
  const list=await json(await f.call(publicAlbums));
  assert.equal(list.albums.length,1);assert.equal(list.albums[0].id,id);assert.equal(list.albums[0].count,1);assert.equal(list.albums[0].cover.name,a);
  assert.equal((await f.call(publicAlbums+'?id='+secret.album.id)).status,404);
  const detail=await json(await f.call(publicAlbums+'?id='+id+'&start=0&count=1'));
  assert.equal(detail.totalCount,1);assert.equal(detail.files[0].name,a);assert.ok(detail.files[0].metadata.GalleryRevision);assert.ok(!JSON.stringify(detail).includes(b));
  assert.equal((await f.call('/file/'+a+'?galleryWidth=240&v='+detail.files[0].metadata.GalleryRevision)).status,200);
  await json(await f.call(manage,{action:'publish',mode:'all'}));
  const renamed=await json(await f.call('/api/manage/metadata/'+a,{FileName:'renamed.png'},'PATCH'));
  let after=await json(await f.call(publicAlbums+'?id='+id));
  assert.deepEqual(after.files.map(x=>x.name),[b,renamed.newFileId]);
  await json(await f.call('/api/manage/delete/'+renamed.newFileId,null,'DELETE'));
  const saved=await json(await f.call(albums));assert.deepEqual(saved.albums.find(x=>x.id===id).items.map(x=>x.name),[b]);
  const adapter=(await import('../backend/utils/databaseAdapter.js')).getDatabase(f.env);
  const old=await adapter.getWithMetadata(b);old.metadata.TimeStamp+=1000;await adapter.put(b,old.value,{metadata:old.metadata});
  // Simulate updated index using the app's metadata endpoint; raw record guard also detects replacement.
  after=await json(await f.call(publicAlbums+'?id='+id));assert.deepEqual(after.files,[]);
  await json(await f.call(albums,{action:'delete',id}));assert.equal((await f.call(publicAlbums+'?id='+id)).status,404);
  assert.equal((await f.call('/file/'+b)).status,200);
});

test('concurrent albums keep separate ordered references; private can publish only eligible entries',async()=>{
  const f=fixture();await f.login();
  const a=await f.upload('cats','a.png'),b=await f.upload('dogs','b.png'),c=await f.upload('','root.png');
  await json(await f.call(manage,{action:'publish',mode:'all',hiddenFolders:['dogs']}));
  const [one,two]=await Promise.all([
    f.call(albums,{action:'save',title:'One',description:'',public:true,items:[b,c,a,c],cover:b}).then(json),
    f.call(albums,{action:'save',title:'Two',description:'',public:false,items:[a]}).then(json)
  ]);
  assert.equal((await json(await f.call(albums))).albums.length,2);
  assert.deepEqual(one.album.items.map(x=>x.name),[b,c,a]);
  const publicData=await json(await f.call(publicAlbums+'?id='+one.album.id));
  assert.deepEqual(publicData.files.map(x=>x.name),[c,a]);assert.equal(publicData.album.cover.name,c);
  assert.equal((await f.call(publicAlbums+'?id='+two.album.id)).status,404);
  await json(await f.call(albums,{action:'save',...two.album,public:true,items:[a]}));
  const published=await json(await f.call(publicAlbums+'?id='+two.album.id));
  assert.equal(published.totalCount,1);
  assert.equal((await f.call(albums,{action:'save',title:'Invalid',description:'',public:true,items:[a],cover:b})).status,400);
  assert.equal((await f.call(albums,{action:'save',title:'Invalid',description:'',public:true,items:['missing.png']})).status,400);
  const moved=await json(await f.call('/api/manage/move/'+a+'?dist=archive&folder=false'));
  assert.deepEqual((await json(await f.call(publicAlbums+'?id='+one.album.id))).files.map(x=>x.name),[c,moved.newFileId]);
  const latest=await json(await f.call(albums));
  const edit=latest.albums.find(x=>x.id===one.album.id);
  const adapter=(await import('../backend/utils/databaseAdapter.js')).getDatabase(f.env);
  const previous=await adapter.getWithMetadata(c);previous.metadata.TimeStamp+=500;await adapter.put(c,previous.value,{metadata:previous.metadata});
  await json(await f.call(albums,{action:'save',...edit,items:edit.items.map(x=>x.name)}));
  assert.deepEqual((await json(await f.call(publicAlbums+'?id='+one.album.id))).files.map(x=>x.name),[moved.newFileId]);
});

test('legacy public browsing never supplies unversioned album images',async()=>{
  const f=fixture();await f.login();
  const a=await f.upload('cats','a.png');
  const others=await json(await f.call('/api/manage/sysConfig/others'));
  others.publicBrowse={...others.publicBrowse,enabled:true,allowedDir:''};
  await json(await f.call('/api/manage/sysConfig/others',others));
  const oldGallery=await json(await f.call('/api/public/gallery'));
  assert.equal(oldGallery.totalCount,1);
  const {album}=await json(await f.call(albums,{action:'save',title:'Album',description:'',public:true,items:[a],cover:a}));
  const data=await json(await f.call(publicAlbums+'?id='+album.id));
  assert.equal(data.album.count,0);assert.equal(data.album.cover,null);assert.deepEqual(data.files,[]);
  await json(await f.call(manage,{action:'publish',mode:'all'}));
  const visible=await json(await f.call(publicAlbums+'?id='+album.id));
  assert.equal(visible.files.length,1);assert.ok(visible.files[0].metadata.GalleryRevision);
});

test('folder remapping is serialized with gallery configuration mutations',async()=>{
  const f=fixture();await f.login();
  await f.upload('cats','a.png');
  await json(await f.call(manage,{action:'publish',mode:'folder',folder:'cats',hiddenFolders:['cats']}));
  const {serializeMutation}=await import('../backend/utils/galleryService.js');
  const {remapFolder}=await import('../backend/utils/folderRegistry.js');
  let enter,release;
  const entered=new Promise(resolve=>enter=resolve),gate=new Promise(resolve=>release=resolve);
  const mutation=serializeMutation(f.env,async()=>{enter();await gate;});
  await entered;
  let remapped=false;
  const moving=remapFolder(f.env,'cats','moved').then(()=>{remapped=true;});
  try {await new Promise(r=>setTimeout(r,50));assert.equal(remapped,false);}
  finally {release();await Promise.all([mutation,moving]);}
  const cfg=(await json(await f.call(manage))).config;
  assert.deepEqual(cfg.hiddenFolders,['moved']);
  assert.equal(cfg.folder,'moved');
});
