import sharp from 'sharp';
import { warmGalleryHistogram } from './galleryHistogram.js';

// Process-local LRU. Check file permissions before every lookup, including hits.
const cache = new Map();
const pending = new Map();
let bytes = 0;
let queue = Promise.resolve();
async function resize(load, width) {
    const source = await load();
    if (source.status !== 200 || !source.body) throw Error('Source unavailable');
    const chunks = [];
    let size = 0;
    for await (const chunk of source.body) {
        size += chunk.length;
        if (size > 32 * 1024 * 1024) throw Error('Source too large');
        chunks.push(chunk);
    }
    return sharp(Buffer.concat(chunks), { limitInputPixels: 48000000 })
        .rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
}

export async function thumbnail(id, metadata, width, load, validated = false, onHistogramReady = null) {
    const key = JSON.stringify([id, metadata.TimeStamp, metadata.FileSizeBytes, metadata.S3FileKey, width]);
    try {
        if (!cache.has(key) && !pending.has(key)) {
            if (pending.size >= 32) throw Error('Busy');
            const task = queue.then(() => resize(load, width)).then(data => {
                cache.set(key, data);
                bytes += data.length;
                while (bytes > 64 * 1024 * 1024 || cache.size > 512) {
                    const first = cache.keys().next().value;
                    bytes -= cache.get(first).length;
                    cache.delete(first);
                }
                return data;
            }).finally(() => pending.delete(key));
            pending.set(key, task);
            queue = task.catch(() => {});
        }
        const data = cache.get(key) ?? await pending.get(key);
        if (cache.delete(key)) cache.set(key, data);
        if(validated||typeof onHistogramReady==='function'){
            const task=warmGalleryHistogram(id,metadata,data);
            if(task&&typeof onHistogramReady==='function')onHistogramReady(task);
        }
        return new Response(data, { headers: {
            'Content-Type': 'image/webp', 'Cache-Control': validated ? 'public, no-cache' : 'private, max-age=600',
            'Content-Length': String(data.length)
        } });
    } catch {
        return new Response(null, {status: 503, headers: {'Cache-Control':'no-store'}});
    }
}
