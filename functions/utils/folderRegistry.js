import { getDatabase } from './databaseAdapter.js';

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

export async function remapFolder(env, source, target = '') {
    const paths = await readFolders(env);
    const matches = path => path === source || path.startsWith(source + '/');
    if (!paths.some(matches)) return;
    const next = paths.filter(path => !matches(path));
    if (target) {
        for (const path of paths.filter(matches)) next.push(target + path.slice(source.length));
    }
    await saveFolders(env, next);
}

export function mergeChildren(result, paths, prefix) {
    const children = new Set(result.directories);
    for (const path of paths) {
        if (path.startsWith(prefix) && !path.slice(prefix.length).includes('/')) children.add(path);
    }
    result.directories = [...children].sort();
    result.directFolderCount = children.size;
}
