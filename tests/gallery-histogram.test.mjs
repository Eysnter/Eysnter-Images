import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { SqliteD1 } from '../deploy/server/sqliteD1.js';
import { analyzeGalleryPreview,galleryHistogram } from '../deploy/server/galleryHistogram.js';
import { thumbnail } from '../deploy/server/thumbnail.js';
import { checkedHistogram,histogramKey,saveHistogram,readHistogram } from '../backend/utils/galleryHistogram.js';
import '../deploy/server/register.mjs';
const {default:worker}=await import('../deploy/worker/index.js');
const {getDatabase}=await import('../backend/utils/databaseAdapter.js');
const {revision}=await import('../backend/utils/galleryCache.js');
const {galleryMetadata}=await import('../backend/utils/galleryPreviews.js');

test('synthetic histogram exactly matches frontend RGB/128-bin and tone contract; transparent excluded',async()=>{
 const solid=await sharp({create:{width:40,height:20,channels:4,background:{r:255,g:0,b:0,alpha:1}}}).png().toBuffer();
 const h=await analyzeGalleryPreview(solid);
 assert.equal(h.samplePixels,800);assert.equal(h.red[127],800);assert.equal(h.green[0],800);assert.equal(h.blue[0],800);
 assert.equal(h.luminance[27],800);assert.deepEqual(h.values,[21,0,100,0]);assert.deepEqual(h.tint,[255,0,0]);assert.equal(h.kind,'low');
 const invisible=await sharp({create:{width:5,height:5,channels:4,background:{r:255,g:255,b:255,alpha:0}}}).png().toBuffer();
 assert.equal(await analyzeGalleryPreview(invisible),null);
 assert.equal(checkedHistogram({...h,red:[0]}),null);assert.equal(checkedHistogram({...h,samplePixels:9999999}),null);
 const projected=checkedHistogram({...h,S3AccessKeyId:'fixture-secret',gps:'fixture-private'});
 assert.ok(!('S3AccessKeyId' in projected)&&!('gps' in projected));
});

test('thumbnail warming avoids second source read, versioned histogram misses after replacement',async()=>{
 const png=await sharp({create:{width:600,height:350,channels:3,background:'white'}}).png().toBuffer();
 const m={TimeStamp:1,FileSizeBytes:png.length,Channel:'CloudflareR2',FileType:'image/png'};
 let loads=0;const load=()=>{loads++;return new Response(png,{headers:{'Content-Type':'image/png'}})};
 await thumbnail('warm-test.png',m,240,load,true);
 let result=galleryHistogram('warm-test.png',m,load);
 if(result.status==='pending')await result.task;
 result=galleryHistogram('warm-test.png',m,load);assert.equal(result.status,'ready');
 assert.deepEqual(result.histogram.values,[100,0,0,100]);assert.equal(loads,1);
 const next=galleryHistogram('warm-test.png',{...m,TimeStamp:2},load);assert.equal(next.status,'pending');await next.task;
 assert.equal(loads,2);
 assert.notEqual(await histogramKey('warm-test.png',m),await histogramKey('warm-test.png',{...m,TimeStamp:2}));
});

test('real galleryStats route gate: public publish, private cached denial, version, admin auth, lazy persist',async t=>{
 t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:404}));
 const sqlite=new SqliteD1(':memory:');sqlite.exec(readFileSync(new URL('../database/init.sql',import.meta.url),'utf8'));
 const png=await sharp({create:{width:320,height:180,channels:3,background:'blue'}}).png().toBuffer();
 let reads=0;
 const env={img_d1:sqlite,thumbnail,galleryHistogram,img_r2:{put:async()=>{},delete:async()=>{},get:async()=>{reads++;return {body:png,writeHttpMetadata(h){h.set('Content-Type','image/png');h.set('Content-Length',String(png.length))}}}}};
 const db=getDatabase(env),tasks=[];let owner='';
 const call=async(path,{admin=false,method='GET',body,headers={}}={})=>{
  const response=await worker.fetch(new Request('https://fixture.gallery.test'+path,{method,headers:{...(admin?{cookie:owner}:{}),'content-type':'application/json',...headers},...(body?{body:JSON.stringify(body)}:{})}),env,{waitUntil(p){tasks.push(p)}});
  if(response.headers.has('set-cookie'))owner=response.headers.get('set-cookie').split(';')[0];
  return response;
 };
 const m={TimeStamp:123,FileType:'image/png',FileName:'p.png',FileSizeBytes:png.length,Channel:'CloudflareR2',Width:320,Height:180};
 await db.put('open/p.png','',{metadata:m});
 await db.put('hidden/secret.png','',{metadata:{...m,FileName:'secret.png',S3FileKey:'fixture-private-key'}});
 await db.put('manage@sysConfig@gallery',JSON.stringify({mode:'all',hiddenFolders:['hidden']}));
 const hist=await analyzeGalleryPreview(png);
 await saveHistogram(db,'hidden/secret.png',{...m,FileName:'secret.png',S3FileKey:'fixture-private-key'},hist);
 const v=await revision('open/p.png',m);
 const url='/file/open/p.png?galleryStats=1&v='+v;
 assert.equal((await call('/file/hidden/secret.png?galleryStats=1')).status,404);assert.equal(reads,0);
 assert.equal((await call('/file/open/p.png?galleryStats=1&v=wrong')).status,409);assert.equal(reads,0);
 assert.equal((await call(url,{headers:{Range:'bytes=0-10'}})).status,405);assert.equal(reads,0);
 assert.equal((await call('/file/open/p.png?galleryStats=1&from=admin')).status,401);
 let response=await call(url);assert.equal(response.status,202);
 await Promise.allSettled(tasks.splice(0));
 response=await call(url);assert.equal(response.status,200);
 const result=await response.json();assert.equal(result.histogram.revision,v);assert.equal(result.histogram.blue[127],result.histogram.samplePixels);assert.equal(reads,1);
 assert.ok(!JSON.stringify(result).includes('fixture-private-key'));assert.equal(response.headers.get('cache-control'),'private, no-store');
 assert.ok(await readHistogram(db,'open/p.png',m));
 // A gallery thumbnail, before the viewer is opened, warms persistent metadata.
 const warm={...m,TimeStamp:124,FileSizeBytes:100000,FileName:'warm.png'};
 await db.put('open/warm.png','',{metadata:warm});
 const warmV=await revision('open/warm.png',warm);
 const thumb=await call('/file/open/warm.png?galleryWidth=240&v='+warmV);
 assert.equal(thumb.status,200);assert.equal(thumb.headers.get('content-type'),'image/webp');
 await Promise.allSettled(tasks.splice(0));assert.ok(await readHistogram(db,'open/warm.png',warm));
 const beforeDetail=reads;
 const freshDetail=await call('/file/open/warm.png?galleryStats=1&v='+warmV);
 assert.equal(freshDetail.status,200);assert.equal(reads,beforeDetail);

 // Manual selection also binds original timestamp, so path reuse cannot disclose a new file.
 await db.put('manage@sysConfig@gallery',JSON.stringify({mode:'manual',selected:['open/p.png'],selectedVersions:{'open/p.png':'122'}}));
 assert.equal((await call(url)).status,404);
 await db.put('manage@sysConfig@gallery',JSON.stringify({mode:'manual',selected:['open/p.png'],selectedVersions:{'open/p.png':'123'}}));
 assert.equal((await call(url)).status,200);
 const original='/file/open/p.png?galleryOriginal=1&v='+v;
 assert.equal((await call(original,{method:'HEAD'})).status,405);
 assert.equal((await call('/file/open/p.png?galleryOriginal=1&v=wrong')).status,409);
 const originalImage=await call(original);assert.equal(originalImage.status,200);assert.match(originalImage.headers.get('cache-control'),/no-store/);
 const afterOriginal=reads;
 // Cache cannot outlive public selection: stored public histogram becomes hidden.
 await db.put('manage@sysConfig@gallery',JSON.stringify({mode:'off'}));
 assert.equal((await call(url)).status,404);assert.equal((await call(original)).status,404);assert.equal(reads,afterOriginal);
 assert.equal((await call('/file/open/p.png')).status,200); // Ordinary explicit sharing unchanged.
 assert.equal((await call('/api/auth/login',{method:'POST',body:{authCode:'admin'}})).status,200);
 assert.equal((await call('/file/hidden/secret.png?galleryStats=1&from=admin',{admin:true})).status,200);
 // Legacy unset mode only permits the old root public browsing configuration.
 const settings=await (await call('/api/manage/sysConfig/others',{admin:true})).json();
 settings.publicBrowse={...settings.publicBrowse,enabled:true,allowedDir:''};
 assert.equal((await call('/api/manage/sysConfig/others',{admin:true,method:'POST',body:settings})).status,200);
 await db.put('manage@sysConfig@gallery',JSON.stringify({mode:'unset'}));
 assert.equal((await call(url)).status,200);
 settings.publicBrowse={...settings.publicBrowse,enabled:true,allowedDir:'other-folder'};
 assert.equal((await call('/api/manage/sysConfig/others',{admin:true,method:'POST',body:settings})).status,200);
 assert.equal((await call(url)).status,404);
 // Genuine successful management operations remove only their old dynamic statistics.
 const originalMetadata=(await db.getWithMetadata('open/p.png')).metadata;
 const rename=await call('/api/manage/rename/open/p.png',{admin:true,method:'POST',body:{newFileId:'open/renamed.png'}});
 assert.equal(rename.status,200,await rename.clone().text());assert.equal(await readHistogram(db,'open/p.png',originalMetadata),null);
 const renamedMetadata=(await db.getWithMetadata('open/renamed.png')).metadata;
 await saveHistogram(db,'open/renamed.png',renamedMetadata,hist);
 const move=await call('/api/manage/move/open/renamed.png?dist=new-folder&folder=false',{admin:true});
 assert.equal(move.status,200,await move.clone().text());assert.equal(await readHistogram(db,'open/renamed.png',renamedMetadata),null);
 const movedMetadata=(await db.getWithMetadata('new-folder/renamed.png')).metadata;
 await saveHistogram(db,'new-folder/renamed.png',movedMetadata,hist);
 assert.equal((await call('/api/manage/delete/new-folder/renamed.png',{admin:true,method:'DELETE'})).status,200);
 assert.equal(await readHistogram(db,'new-folder/renamed.png',movedMetadata),null);

 // Public projection cannot emit full stats, storage credentials or keys.
 const manifest=galleryMetadata({...m,Preview:{id:'0'.repeat(32),widths:[240]},Histogram:{version:1,previewId:'0'.repeat(32)},S3AccessKeyId:'fixture-secret'});
 assert.deepEqual(manifest.Histogram,{version:1,available:true});assert.ok(!JSON.stringify(manifest).includes('fixture-secret'));
});