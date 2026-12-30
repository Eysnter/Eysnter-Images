import { getDatabase } from './databaseAdapter.js';
import { state, publish, visibleNow } from './galleryService.js';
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
    return digest(['gallery-v2-manual', meta, current.config, [...current.favorites].sort(), access, !!env.thumbnail]);
}

export function validationHeaders(tag) {
    return { 'X-Gallery-Cache': 'validate', 'Cache-Control': 'public, no-cache, must-revalidate',
        'ETag': '"' + tag + '"', 'Vary': 'Referer' };
}

// Revalidate the actual record and publication decision after any slow source IO.
async function latestAllows(env, name, expected) {
    const [record,current,security]=await Promise.all([getDatabase(env).getWithMetadata(name),state(env),fetchSecurityConfig(env)]);
    const m=record?.metadata;
    if (!m || m.ListType === 'Block' || (m.Label === 'adult' && m.ListType !== 'White') ||
        (m.ExpiresAt && Number(m.ExpiresAt) <= Date.now()) || (security.access.whiteListMode && m.ListType !== 'White')) return false;
    if (expected && await revision(name,m) !== expected) return false;
    return (await visibleNow(env,[{name,metadata:m}],current)).length > 0;
}
async function deniedAfterLoad(result) {
    try { await result.body?.cancel(); } catch { /* response is already closed */ }
    return new Response(null,{status:409,headers:{'Cache-Control':'no-store'}});
}
// Called only after referer, moderation and file access checks have succeeded.
export async function serveVariant(context, name, metadata, width, load) {
    const { request, url, env } = context;
    if (context.fileAccess.isAdminPreview) return load();
    const current = await state(env);
    if (current.config.mode === 'manual' && !publish([{name, metadata}], current).length)
        return new Response(null, {status:404, headers:{'Cache-Control':'no-store'}});
    if (!url.searchParams.has('v') || request.method !== 'GET' || request.headers.has('Range')) {
        const result = await load();
        // Public derived previews without a version are never a long-lived bypass.
        if (current.config.mode !== 'manual') return result;
        if (!(await latestAllows(env,name,await revision(name,metadata)))) return deniedAfterLoad(result);
        const headers = new Headers(result.headers);
        headers.set('Cache-Control','no-store');
        return new Response(result.body,{status:result.status,statusText:result.statusText,headers});
    }
    const v = await revision(name, metadata);
    if (url.searchParams.get('v') !== v || !publish([{name, metadata}], current).length)
        return new Response(null, {status: 409, headers:{'Cache-Control':'no-store'}});
    const headers = validationHeaders(v + '-' + width);
    if (request.headers.get('If-None-Match') === headers.ETag)
        return new Response(null, {status:304, headers});
    const result = await load(true);
    if (!(await latestAllows(env,name,v))) return deniedAfterLoad(result);
    if (result.status !== 200 || result.headers.get('Content-Type') !== 'image/webp' ||
        /private|no-store/i.test(result.headers.get('Cache-Control'))) return result;
    const response = new Response(result.body, result);
    for (const [key,value] of Object.entries(headers)) response.headers.set(key,value);
    return response;
}
