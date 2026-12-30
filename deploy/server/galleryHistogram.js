import sharp from 'sharp';
import { checkedHistogram,HISTOGRAM_VERSION,HISTOGRAM_BINS,histogramIdentity } from '../../backend/utils/galleryHistogram.js';

const cache=new Map(),pending=new Map(),failed=new Map();
let queue=Promise.resolve();
const LIMIT=256, MAX_PENDING=16;
function bound(map,key,value,limit=LIMIT){
    map.delete(key);map.set(key,value);
    while(map.size>limit) map.delete(map.keys().next().value);
}
export async function analyzeGalleryPreview(bytes) {
    if(!bytes || bytes.length>32*1024*1024) return null;
    const {data,info}=await sharp(bytes,{limitInputPixels:48000000,failOn:'error',animated:false})
        .rotate().resize({width:320,height:320,fit:'inside',withoutEnlargement:true})
        .toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});
    if(info.channels!==4||data.length>320*320*4)return null;
    const channels=Array.from({length:4},()=>Array(HISTOGRAM_BINS).fill(0)),sums=[0,0,0];
    let n=0,sum=0,sq=0,shadow=0,highlight=0;
    for(let i=0;i<data.length;i+=4){
        if(data[i+3]<16)continue;
        const y=Math.min(255,Math.round(.2126*data[i]+.7152*data[i+1]+.0722*data[i+2]));
        for(let c=0;c<3;c++){const v=data[i+c];channels[c][v>>1]++;sums[c]+=v}
        channels[3][y>>1]++;n++;sum+=y;sq+=y*y;
        if(y<64)shadow++;if(y>=192)highlight++;
    }
    if(!n)return null;
    const mean=sum/n,sd=Math.sqrt(Math.max(0,sq/n-mean*mean));
    const values=[mean/255,sd/127.5,shadow/n,highlight/n].map(v=>Math.round(v*100));
    return checkedHistogram({version:HISTOGRAM_VERSION,bins:HISTOGRAM_BINS,red:channels[0],green:channels[1],blue:channels[2],luminance:channels[3],
        values,tint:sums.map(v=>Math.round(v/n)),kind:values[1]>55?'contrast':mean<85?'low':mean>170?'high':'normal',samplePixels:n});
}
async function readBytes(load){
    const response=await load();
    if(response.status!==200||!response.body||!/^image\/(webp|jpeg|png|gif|avif)$/i.test(response.headers.get('Content-Type')||''))throw Error('Image unavailable');
    const len=Number(response.headers.get('Content-Length')||0);
    if(len>32*1024*1024){await response.body.cancel().catch(()=>{});throw Error('Image too large')}
    const reader=response.body.getReader(),chunks=[];let size=0;
    try{
        while(true){
            const {done,value}=await reader.read();if(done)break;
            size+=value.length;if(size>32*1024*1024){await reader.cancel();throw Error('Image too large')}
            chunks.push(value);
        }
    }finally{reader.releaseLock()}
    return Buffer.concat(chunks);
}
function schedule(key, work){
    if(pending.has(key))return pending.get(key);
    if(pending.size>=MAX_PENDING)return null;
    const task=queue.then(work).then(result=>{
        const ready=checkedHistogram(result);
        if(ready){bound(cache,key,ready);failed.delete(key);return ready}
        bound(failed,key,Date.now()+60000);return null;
    }).catch(()=>{bound(failed,key,Date.now()+60000);return null}).finally(()=>pending.delete(key));
    pending.set(key,task);queue=task.catch(()=>{});
    return task;
}
// Called by the normal dynamic thumbnail generation, with no second source download.
export function warmGalleryHistogram(name,m,data){
    const key=histogramIdentity(name,m);
    if(cache.has(key))return Promise.resolve(cache.get(key));
    if(pending.has(key))return pending.get(key);
    return schedule(key,()=>analyzeGalleryPreview(data));
}
export function galleryHistogram(name,m,load){
    const key=histogramIdentity(name,m);
    const cached=cache.get(key);
    if(cached){bound(cache,key,cached);return {status:'ready',histogram:cached}}
    if(failed.get(key)>Date.now())return {status:'unavailable'};
    const task= schedule(key,async()=>analyzeGalleryPreview(await readBytes(load)));
    return task?{status:'pending',task}:{status:'busy'};
}