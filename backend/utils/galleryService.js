import { readFolders } from './folderRegistry.js';
import { getDatabase } from './databaseAdapter.js';
import { readIndex } from './indexManager.js';
import { galleryMetadata, supportsPreviews } from './galleryPreviews.js';

const settingsKey = 'manage@sysConfig@gallery';
const heartsKey = 'manage@gallery@hearts';
export const reply = (data, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
export async function state(env) {
  const db = getDatabase(env);
  const [raw, ids] = await Promise.all([db.get(settingsKey), db.get(heartsKey)]);
  return {
    config: raw ? JSON.parse(raw) : { mode: 'unset', folder: '' },
    favorites: new Set(ids ? JSON.parse(ids) : []),
  };
}
export async function pictures(context, admin = false, versions = null) {
  const result = await readIndex(context, {
    directory: '',
    start: 0,
    count: -1,
    accessStatus: 'normal',
    includeSubdirFiles: true,
  });
  if (!result.success) throw new Error('Gallery index unavailable');
  return result.files
    .filter(
      (f) =>
        /\.(jpe?g|png|gif|webp|avif|bmp|svg)$/i.test(f.id) &&
        !f.id.split('/').some((s) => s === '..' || s === '.'),
    )
    .map(({ id, metadata: m }) => {
      versions?.set(id, m);
      return {
        name: id,
        metadata: galleryMetadata(m, !admin && context.env.thumbnail),
        ...(admin && supportsPreviews(m) && !m.Preview ? { canPreview: true } : {}),
      };
    })
    .sort((a, b) => (Number(b.metadata.TimeStamp) || 0) - (Number(a.metadata.TimeStamp) || 0));
}
export function folders(files) {
  const paths = new Set();
  for (const { name } of files) {
    const parts = name.split('/');
    parts.pop();
    while (parts.length) {
      paths.add(parts.join('/'));
      parts.pop();
    }
  }
  return [...paths].sort();
}
export function publish(files, { config, favorites }) {
  if (config.hiddenFolders?.length) {
    const hidden = new Set(config.hiddenFolders);
    files = files.filter(({ name }) => {
      for (let i = name.indexOf('/'); i !== -1; i = name.indexOf('/', i + 1)) {
        if (hidden.has(name.slice(0, i))) return false;
      }
      return true;
    });
  }
  switch (config.mode) {
    case 'all':
      return files;
    case 'folder':
      return config.folder ? files.filter((f) => f.name.startsWith(config.folder + '/')) : [];
    case 'favorites':
      return files.filter((f) => favorites.has(f.name));
    default:
      return [];
  }
}
export async function manage(context) {
  const { request, env } = context;
  const db = getDatabase(env);
  const current = await state(env);
  const files = await pictures(context, true);
  const dirs = [...new Set([...folders(files), ...await readFolders(env)])].sort();
  if (request.method === 'GET') {
    return reply({
      config: current.config,
      folders: dirs,
      files: files.map((f) => ({ ...f, favorite: current.favorites.has(f.name) })),
    });
  }
  if (request.method !== 'POST') return reply({}, 405);
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply({}, 415);
  const body = await request.json();
  if (body.action === 'favorite') {
    if (typeof body.favorite !== 'boolean' || !files.some((f) => f.name === body.name)) return reply({}, 400);
    if (body.favorite) current.favorites.add(body.name);
    else current.favorites.delete(body.name);
    await db.put(heartsKey, JSON.stringify([...current.favorites]));
    return reply({ favorite: body.favorite });
  }
  if (body.action !== 'publish' || !['all', 'folder', 'favorites', 'off'].includes(body.mode))
    return reply({}, 400);
  if (body.mode === 'folder' && !dirs.includes(body.folder)) return reply({}, 400);
  const hidden = body.hiddenFolders ?? current.config.hiddenFolders ?? [];
  const known = new Set([...dirs, ...(current.config.hiddenFolders || [])]);
  if (!Array.isArray(hidden) || hidden.some(path => !known.has(path))) return reply({}, 400);
  const config = { mode: body.mode, folder: body.mode === 'folder' ? body.folder : '', hiddenFolders: [...new Set(hidden)] };
  await db.put(settingsKey, JSON.stringify(config));
  return reply({ config });
}
