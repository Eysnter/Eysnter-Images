import { getDatabase } from './databaseAdapter.js';

const albumsKey = 'manage@gallery@albums';
export async function readAlbums(env) {
    return JSON.parse(await getDatabase(env).get(albumsKey) || '[]');
}
export async function writeAlbums(env, albums) {
    const value = JSON.stringify(albums);
    // D1 has a 2MB maximum record size; leave headroom for the key and metadata.
    if (new TextEncoder().encode(value).length > 1500000) throw new RangeError('相册索引过大');
    await getDatabase(env).put(albumsKey, value);
}

export async function remapAlbumReferences(env, source, target = '') {
    const albums = await readAlbums(env);
    if (!albums.some(album => album.items.some(item => item.name === source))) return;
    const targetMetadata = target ? (await getDatabase(env).getWithMetadata(target))?.metadata : null;
    const next = albums.map(album => {
        const old = album.items.find(item => item.name === source);
        if (!old) return album;
        const keep = !!target && targetMetadata?.TimeStamp != null && old.stamp === String(targetMetadata.TimeStamp);
        // An old reference must not point at a replacement at the destination.
        const items = album.items.flatMap(item => item.name === source
            ? (keep ? [{name:target,stamp:old.stamp}] : [])
            : item.name === target && keep ? [] : [item]);
        const cover = album.cover === source ? (keep ? target : '') : album.cover;
        return {...album, items, cover, updatedAt:Date.now()};
    });
    await writeAlbums(env, next);
}
