import { getDatabase } from '../../utils/databaseAdapter.js';
import { addFileToIndex } from '../../utils/indexManager.js';
import { generatePreviews, removePreviews, galleryMetadata } from '../../utils/galleryPreviews.js';
import { reply } from '../../utils/galleryService.js';
import { purgePublicFileListCache } from '../../utils/purgeCache.js';

export async function onRequest(context) {
    const { request, env, waitUntil } = context;
    if (request.method !== 'POST') return reply({}, 405);
    if (request.headers.get('x-gallery-preview') !== '1') return reply({}, 400);
    const form = await request.formData();
    const name = form.get('name');
    if (typeof name !== 'string' || !name || name.startsWith('manage@')) return reply({}, 400);
    const db = getDatabase(env);
    const original = (await db.getWithMetadata(name))?.metadata;
    if (!original || String(original.TimeStamp) !== form.get('time')) return reply({}, 409);
    if (original.Preview) return reply(galleryMetadata(original));
    let updated;
    try {
        updated = await generatePreviews(env, original, form);
        if (!updated) return reply({}, 422);
        const current = await db.getWithMetadata(name);
        // Do not resurrect a renamed/deleted file or replace changes made while uploading.
        if (JSON.stringify(current?.metadata) !== JSON.stringify(original)) {
            await removePreviews(env, updated);
            return reply({}, 409);
        }
        await db.put(name, current.value, { metadata: updated });
    } catch {
        if (updated) await removePreviews(env, updated).catch(() => {});
        return reply({}, 500);
    }
    waitUntil(addFileToIndex(context, name, updated).then(() =>
        purgePublicFileListCache(new URL(request.url).origin, '', updated.Directory || '')));
    return reply(galleryMetadata(updated));
}
