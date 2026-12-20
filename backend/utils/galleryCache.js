import { getDatabase } from './databaseAdapter.js';
import { state, publish } from './galleryService.js';
import { fetchSecurityConfig } from './sysConfig.js';

async function digest(value) {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(hash.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
}

export function revision(name, m) {
    return digest([name, m.TimeStamp, m.FileSizeBytes, m.FileSize, m.Preview?.id]);
}

export async function snapshot(env, current) {
    const meta = JSON.parse(await getDatabase(env).get('manage@index@meta') || 'null');
    if (!meta || meta.writing) return null;
    const { access } = await fetchSecurityConfig(env);
    return digest([meta, current.config, [...current.favorites].sort(), access, !!env.thumbnail]);
}

export function validationHeaders(tag) {
    return { 'X-Gallery-Cache': 'validate', 'Cache-Control': 'public, no-cache, must-revalidate',
        'ETag': '"' + tag + '"', 'Vary': 'Referer' };
}

// Called only after referer, moderation and file access checks have succeeded.
export async function serveVariant(context, name, metadata, width, load) {
    const { request, url, env } = context;
    if (!url.searchParams.has('v') || context.fileAccess.isAdminPreview ||
        request.method !== 'GET' || request.headers.has('Range')) return load();
    const v = await revision(name, metadata);
    const current = await state(env);
    if (url.searchParams.get('v') !== v || !publish([{name}], current).length)
        return new Response(null, {status: 409, headers:{'Cache-Control':'no-store'}});
    const headers = validationHeaders(v + '-' + width);
    if (request.headers.get('If-None-Match') === headers.ETag)
        return new Response(null, {status:304, headers});
    const result = await load(true);
    if (result.status !== 200 || result.headers.get('Content-Type') !== 'image/webp' ||
        /private|no-store/i.test(result.headers.get('Cache-Control'))) return result;
    const response = new Response(result.body, result);
    for (const [key,value] of Object.entries(headers)) response.headers.set(key,value);
    return response;
}
