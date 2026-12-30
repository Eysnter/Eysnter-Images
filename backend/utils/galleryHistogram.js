export const HISTOGRAM_VERSION = 1;
export const HISTOGRAM_BINS = 128;
export const HISTOGRAM_MAX_PIXELS = 320 * 320;

// A projection, never expose original object names or metadata. Accept only bounded
// finite statistics generated from a decoded raster preview.
export function checkedHistogram(value) {
    if (!value || value.version !== HISTOGRAM_VERSION || value.bins !== HISTOGRAM_BINS ||
        !Number.isInteger(value.samplePixels) || value.samplePixels < 1 || value.samplePixels > HISTOGRAM_MAX_PIXELS ||
        !['contrast','low','high','normal'].includes(value.kind)) return null;
    for (const key of ['red','green','blue','luminance']) {
        const array=value[key];
        if (!Array.isArray(array) || array.length!==HISTOGRAM_BINS ||
            !array.every(n=>Number.isInteger(n)&&n>=0&&n<=value.samplePixels) ||
            array.reduce((sum,n)=>sum+n,0)!==value.samplePixels) return null;
    }
    if (!Array.isArray(value.values)||value.values.length!==4||!value.values.every(n=>Number.isInteger(n)&&n>=0&&n<=100) ||
        !Array.isArray(value.tint)||value.tint.length!==3||!value.tint.every(n=>Number.isInteger(n)&&n>=0&&n<=255)) return null;
    return Object.fromEntries(['version','bins','red','green','blue','luminance','values','tint','kind','samplePixels'].map(key=>[key,value[key]]));
}

export function supportsHistogram(m) {
    if (!m || !['S3','CloudflareR2'].includes(m.Channel) || !/^image\/(jpeg|png|webp|gif|avif)$/i.test(m.FileType)) return false;
    if (m.Preview?.widths?.length) return true;
    const size=Number(m.FileSizeBytes || m.FileSize*1048576 || 0);
    return size<=32*1024*1024 && (!m.Width || !m.Height || Number(m.Width)*Number(m.Height)<=48000000);
}

// A cached preview is tied to the immutable preview ID plus source revision fields.
// Dynamic generated previews use the same source identity without exposing it.
export function histogramIdentity(name,m) {
    return JSON.stringify([HISTOGRAM_VERSION,m.Preview?.id || name,m.TimeStamp,m.FileSizeBytes,m.FileSize,m.Width,m.Height,m.Preview?.id,m.S3FileKey,m.Channel,m.FileType]);
}
export async function histogramKey(name,m) {
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(histogramIdentity(name,m))));
    return 'manage@gallery@histogram-v'+HISTOGRAM_VERSION+'@'+Array.from(hash.slice(0,16),n=>n.toString(16).padStart(2,'0')).join('');
}

export async function readHistogram(db,name,m) {
    try {
        const raw=await db.get(await histogramKey(name,m));
        return typeof raw==='string' && raw.length<=12000 ? checkedHistogram(JSON.parse(raw)) : null;
    } catch {return null}
}
export async function removeHistogram(db,name,m) {
    try { await db.delete(await histogramKey(name,m)); } catch { /* optional storage cleanup */ }
}
export async function saveHistogram(db,name,m,result) {
    const ready=checkedHistogram(result);
    if (!ready) return false;
    await db.put(await histogramKey(name,m),JSON.stringify(ready));
    return true;
}