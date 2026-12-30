import { getDatabase } from './databaseAdapter.js';
import { serializeMutation } from './galleryMutation.js';

// Store explicit directories separately so an empty folder never becomes a file or photo.
const key = 'manage@gallery@folders';
export async function readFolders(env) {
    const raw = await getDatabase(env).get(key);
    return raw ? JSON.parse(raw) : [];
}

export async function saveFolders(env, paths) {
    const folders = new Set();
    for (const path of paths) {
        const parts = path.split('/');
        while (parts.length) {
            folders.add(parts.join('/'));
            parts.pop();
        }
    }
    await getDatabase(env).put(key, JSON.stringify([...folders].sort()));
}

const previewKey = 'manage@gallery@folder-previews';
export async function readPreviews(env) {
    return new Set(JSON.parse(await getDatabase(env).get(previewKey) || '[]'));
}

export async function savePreviews(env, paths) {
    await getDatabase(env).put(previewKey, JSON.stringify([...new Set(paths)]));
}

// No entry means disabled. null means enabled with no eligible picture yet.
// Only direct children qualify, so a nested folder cannot supply its parent's cover.
export function folderCovers(files, enabled, prefix) {
    const newest = new Map();
    for (const path of enabled) {
        if (path.startsWith(prefix) && !path.slice(prefix.length).includes('/')) newest.set(path, null);
    }
    if (!newest.size) return {};
    const now = Date.now();
    for (const file of files) {
        const id = file.id || file.name;
        const folder = id.slice(0, id.lastIndexOf('/'));
        if (!id.includes('/') || !newest.has(folder) || !/\.(?:jpe?g|png|webp|gif|avif|bmp)$/i.test(id)) continue;
        const meta = file.metadata || {};
        if (meta.ListType === 'Block' || (meta.Label === 'adult' && meta.ListType !== 'White')) continue;
        if (meta.ExpiresAt && Number(meta.ExpiresAt) <= now) continue;
        const time = Number(meta.TimeStamp) || 0;
        const previous = newest.get(folder);
        if (!previous || time > previous.time) newest.set(folder, {id, time});
    }
    return Object.fromEntries([...newest].map(([path, cover]) => [path, cover?.id ?? null]));
}

export function remapFolder(env, source, target = '') {
    return serializeMutation(env, () => remapFolderUnlocked(env,source,target));
}

async function remapFolderUnlocked(env, source, target) {
    const matches = path => path === source || path.startsWith(source + '/');
    function remap(paths) {
        const next = paths.filter(path => !matches(path));
        if (target) {
            for (const path of paths.filter(matches)) next.push(target + path.slice(source.length));
        }
        return [...new Set(next)];
    }
    const db = getDatabase(env);
    const configKey = 'manage@sysConfig@gallery';
    const [paths, previews, raw] = await Promise.all([readFolders(env), readPreviews(env), db.get(configKey)]);
    if (paths.some(matches)) await saveFolders(env, remap(paths));
    if ([...previews].some(matches)) await savePreviews(env, remap([...previews]));
    const config = raw && JSON.parse(raw);
    if (config) {
        let changed = false;
        if (config.hiddenFolders?.some(matches)) {
            config.hiddenFolders = remap(config.hiddenFolders);
            changed = true;
        }
        if (config.mode === 'folder' && config.folder && matches(config.folder)) {
            config.folder = target ? target + config.folder.slice(source.length) : '';
            changed = true;
        }
        if (changed) await db.put(configKey, JSON.stringify(config));
    }
}

export function mergeChildren(result, paths, prefix) {
    const children = new Set(result.directories);
    for (const path of paths) {
        if (path.startsWith(prefix) && !path.slice(prefix.length).includes('/')) children.add(path);
    }
    result.directories = [...children].sort();
    result.directFolderCount = children.size;
}
