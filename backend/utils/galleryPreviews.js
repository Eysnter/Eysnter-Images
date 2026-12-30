import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { objectKey } from './storage/s3Keys.js';
import { getImageDimensions } from '../upload/uploadTools.js';
import { authenticate, AUTH_SCOPE } from './auth/authCore.js';
import { getDatabase } from './databaseAdapter.js';
import { histogramKey, saveHistogram, HISTOGRAM_VERSION } from './galleryHistogram.js';

const sizes = [240, 800, 1600];
const maxBytes = 768 * 1024;

export function supportsPreviews(m) {
    return ['CloudflareR2', 'S3'].includes(m?.Channel) &&
        /^image\/(jpeg|png|webp)$/i.test(m.FileType) && Number(m.FileSizeBytes || m.FileSize * 1048576) >= 65536;
}

// Public gallery records must never include storage credentials or internal keys.
export function galleryMetadata(m, dynamic = false) {
    const result = { TimeStamp: m?.TimeStamp, FileSize: m?.FileSize };
    for (const field of ['Width', 'Height', 'FileSizeBytes']) {
        if (Number(m?.[field]) > 0) result[field] = Number(m[field]);
    }
    const p = m?.Preview;
    if (p && Array.isArray(p.widths)) {
        result.Preview = { widths: sizes.filter(w => p.widths.includes(w)) };
        if (/^#[0-9a-f]{6}$/i.test(p.color)) result.Preview.color = p.color;
    }
    if (dynamic && !p && supportsPreviews(m)) result.Preview = { widths: [...sizes] };
    if (m?.Histogram?.version===HISTOGRAM_VERSION && m.Histogram.previewId===m.Preview?.id) result.Histogram={version:HISTOGRAM_VERSION,available:true};
    return result;
}

// Keys are independent of the editable original filename and never supplied by clients.
export function previewKey(m, width) {
    const p = m?.Preview;
    if (!sizes.includes(width) || !p?.widths?.includes(width) || !/^[0-9a-f]{32}$/.test(p.id)) return null;
    return objectKey({ storagePath: m.S3Prefix }, '_gallery_previews/' + p.id + '-' + width + '.webp');
}

function clientFor(m) {
    if (m.Channel !== 'S3') return null;
    return new S3Client({
        region: m.S3Region || 'auto', endpoint: m.S3Endpoint,
        credentials: { accessKeyId: m.S3AccessKeyId, secretAccessKey: m.S3SecretAccessKey },
        forcePathStyle: !!m.S3PathStyle
    });
}

export async function removePreviews(env, m) {
    if (!m?.Preview) return;
    if(m.Histogram?.previewId===m.Preview.id) {try {await getDatabase(env).delete(await histogramKey('',m))}catch {}}
    const client = clientFor(m);
    await Promise.all(sizes.map(async width => {
        const Key = previewKey(m, width);
        if (!Key) return;
        if (client) await client.send(new DeleteObjectCommand({ Bucket: m.S3BucketName, Key }));
        else await env.img_r2.delete(Key);
    }));
}

export async function generatePreviews(env, m, form) {
    if (!supportsPreviews(m) || m.Preview) return null;
    const widths = [];
    let total = 0;
    for (const width of sizes) {
        const file = form.get('preview' + width);
        if (!file) continue;
        if (file.type !== 'image/webp' || (total += file.size) > maxBytes) return null;
        const header = await file.slice(0, 32).arrayBuffer();
        const magic = new TextDecoder().decode(header);
        const dim = getImageDimensions(header, file.type);
        if (!magic.startsWith('RIFF') || magic.slice(8, 12) !== 'WEBP' ||
            dim?.width !== width || !dim.height || dim.height > 4096) return null;
        widths.push(width);
    }
    if (!widths.length) return null;
    const Preview = { id: crypto.randomUUID().replaceAll('-', ''), widths };
    const color = form.get('previewColor');
    if (/^#[0-9a-f]{6}$/i.test(color)) Preview.color = color;
    const updated = { ...m, Preview };
    // Use the browser's displayed dimensions (including EXIF rotation).
    const w = Number(form.get('displayWidth')), h = Number(form.get('displayHeight'));
    if (w >= Math.max(...widths) && h > 0 && w * h <= 64000000 &&
        Number.isInteger(w) && Number.isInteger(h) &&
        (!m.Width || (w === +m.Width && h === +m.Height) || (w === +m.Height && h === +m.Width))) {
        updated.Width = w;
        updated.Height = h;
    }
    const client = clientFor(m);
    // Sequential writes allow complete cleanup on partial failure.
    try {
        for (const width of widths) {
            const Key = previewKey(updated, width);
            const file = form.get('preview' + width);
            if (client) {
                await client.send(new PutObjectCommand({ Bucket: m.S3BucketName, Key,
                    Body: new Uint8Array(await file.arrayBuffer()), ContentType: 'image/webp' }));
            } else {
                await env.img_r2.put(Key, file, { httpMetadata: { contentType: 'image/webp' } });
            }
        }
        // The smallest already validated preview is bounded; no original read and no
        // histogram payload is added to the file metadata or gallery list.
        if(typeof env.galleryAnalyze==='function') {
            try {
                const smallest=form.get('preview'+Math.min(...widths));
                const result=await env.galleryAnalyze(new Uint8Array(await smallest.arrayBuffer()));
                if(await saveHistogram(getDatabase(env),'',updated,result)) updated.Histogram={version:HISTOGRAM_VERSION,previewId:Preview.id};
            } catch { /* Optional statistics never block the original upload. */ }
        }
        return updated;
    } catch (error) {
        await removePreviews(env, updated).catch(() => {});
        throw error;
    }
}

export async function saveImage(db, context, id, metadata) {
    const { env, request, formdata: form } = context;
    let updated;
    try {
        // Only trusted admins can supply alternate pixels for a published image.
        if (sizes.some(w => form.has('preview' + w)) &&
            (await authenticate({ env, request, requiredPermission: 'manage', authScope: AUTH_SCOPE.ADMIN })).authorized) {
            updated = await generatePreviews(env, metadata, form);
        }
        if (updated) {
            await db.put(id, '', { metadata: updated });
            Object.assign(metadata, updated);
            return;
        }
    } catch {
        // An optional preview or KV metadata size failure must not lose the original.
        if (updated) await removePreviews(env, updated).catch(() => {});
        console.warn('Preview unavailable, saving original only');
    }
    await db.put(id, '', { metadata });
}
