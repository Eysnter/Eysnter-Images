import { readFolders } from './folderRegistry.js';
import { remapAlbumReferences } from './galleryAlbumRegistry.js';
import { serializeMutation } from './galleryMutation.js';
export { serializeMutation } from './galleryMutation.js';
import { getDatabase } from './databaseAdapter.js';
import { readIndex } from './indexManager.js';
import { galleryMetadata, supportsPreviews } from './galleryPreviews.js';
import { fetchOthersConfig, fetchSecurityConfig } from './sysConfig.js';
import { validateSession } from './auth/sessionManager.js';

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
export async function pictures(context, admin = false, versions = null, pickerPreviews = false) {
  const result = await readIndex(context, {
    directory: '',
    start: 0,
    count: -1,
    accessStatus: 'normal',
    includeSubdirFiles: true,
  });
  if (!result.success) throw new Error('Gallery index unavailable');
  const { access } = await fetchSecurityConfig(context.env);
  return result.files
    .filter(f => (!access?.whiteListMode || f.metadata?.ListType === 'White') && (!f.metadata?.ExpiresAt || Number(f.metadata.ExpiresAt) > Date.now()))
    .filter(
      (f) =>
        /\.(jpe?g|png|gif|webp|avif|bmp|svg)$/i.test(f.id) &&
        !f.id.split('/').some((s) => s === '..' || s === '.'),
    )
    .map(({ id, metadata: m }) => {
      versions?.set(id, m);
      return {
        name: id,
        metadata: {...galleryMetadata(m, (!admin || pickerPreviews) && context.env.thumbnail),
          ...(admin && typeof m?.FileName === 'string' ? {FileName:m.FileName.slice(0,1024)} : {})},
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
    case 'manual': {
      const selected = new Set(Array.isArray(config.selected) ? config.selected : []);
      return files.filter(f => selected.has(f.name) && selectionStamp(f) !== null &&
        Object.hasOwn(config.selectedVersions || {}, f.name) && config.selectedVersions[f.name] === selectionStamp(f));
    }
    default:
      return [];
  }
}
// A replacement at a deleted file's path cannot inherit the old selection.
export function selectionStamp(file) {
  const stamp = file?.metadata?.TimeStamp;
  return stamp != null && String(stamp).length && Number.isFinite(Number(stamp)) ? String(stamp) : null;
}
function selectionConfig(config, files) {
  const selected = files.filter(f => selectionStamp(f) !== null);
  return { ...config, mode: 'manual', selected: selected.map(f => f.name),
    selectedVersions: Object.fromEntries(selected.map(f => [f.name, selectionStamp(f)])) };
}
export async function visibleNow(env, files, current) {
  if (current.config.mode !== 'unset') return publish(files, current);
  const { publicBrowse = {} } = await fetchOthersConfig(env);
  const dirs = String(publicBrowse.allowedDir || '').split(',').map(x => x.trim()).filter(Boolean);
  return publicBrowse.enabled && (!dirs.length || dirs.some(x => x === '*' || !x.replace(/^\/+|\/+$/g, '')))
    ? files : [];
}
// Omitted dir means all folders; an explicit empty dir refers to root only.
function matchesDirectory(name, dir, recursive) {
  if (dir === null) return true;
  const prefix = dir ? dir + '/' : '';
  return name.startsWith(prefix) && (recursive || !name.slice(prefix.length).includes('/'));
}

function pickerPage(params, files, dirs, current, shown) {
  const page = Number(params.get('page'));
  const pageSize = Number(params.get('pageSize') || 50);
  const dir = params.get('dir');
  const recursive = params.get('recursive') === 'true';
  const status = params.get('status') || 'all';
  const sort = params.get('sort') || 'new';
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100 ||
      (dir !== null && dir !== '' && !dirs.includes(dir)) ||
      !['all','displayed','hidden','favorite','notFavorite'].includes(status) ||
      !['new','old','name'].includes(sort)) return null;
  const search = (params.get('search') || '').trim().toLowerCase();
  const formats = new Set((params.get('format') || '').toLowerCase().split(',').map(x => x.trim().replace(/^\./,'')).filter(Boolean));
  const data = files.filter(f => matchesDirectory(f.name, dir, recursive) &&
    (!search || f.name.toLowerCase().includes(search) || f.metadata.FileName?.toLowerCase().includes(search)) &&
    (!formats.size || formats.has(f.name.split('.').pop().toLowerCase()) ||
      (formats.has('jpg') || formats.has('jpeg')) && /\.jpe?g$/i.test(f.name)) &&
    (status === 'all' || (status === 'displayed' && shown.has(f.name)) || (status === 'hidden' && !shown.has(f.name)) ||
      (status === 'favorite' && current.favorites.has(f.name)) || (status === 'notFavorite' && !current.favorites.has(f.name))));
  const compareName = (a,b) => a.name.localeCompare(b.name);
  data.sort(sort === 'name' ? compareName : (a,b) => ((sort === 'old' ? 1 : -1) *
    ((Number(a.metadata.TimeStamp)||0)-(Number(b.metadata.TimeStamp)||0))) || compareName(a,b));
  const start = (page-1)*pageSize;
  return { files:data.slice(start,start+pageSize),totalCount:data.length,page,pageSize,
    allCount:files.length,displayedCount:shown.size,favoriteCount:files.filter(f=>current.favorites.has(f.name)).length };
}

export async function requireGalleryOwner(env, request) {
  const { auth } = await fetchSecurityConfig(env);
  const adminSet = !!auth.admin?.adminUsername?.trim() || !!auth.admin?.adminPassword?.trim();
  const ownerSecret = adminSet ? auth.admin?.adminPassword : auth.user?.authCode;
  if (!ownerSecret?.trim()) return reply({error:'请先配置站主密码'},403);
  const session = await validateSession(env, request, adminSet ? 'admin' : 'user');
  if (!session.valid) return reply({error:'请使用站主账号登录后操作'},401);
  return null;
}

export function manage(context) {
  return context.request.method === 'POST' ? serializeMutation(context.env, () => manageUnlocked(context)) : manageUnlocked(context);
}
async function manageUnlocked(context) {
  const { request, env } = context;
  const db = getDatabase(env);
  const current = await state(env);
  const paginated = request.method === 'GET' && new URL(request.url).searchParams.has('page');
  const files = await pictures(context, true, null, paginated);
  const dirs = [...new Set([...folders(files), ...await readFolders(env)])].sort();
  const shown = new Set((await visibleNow(env, files, current)).map(f => f.name));
  if (request.method === 'GET') {
    const params = new URL(request.url).searchParams;
    const page = params.has('page') ? pickerPage(params, files, dirs, current, shown) : { files };
    if (!page) return reply({error:'筛选或分页参数无效'},400);
    return reply({
      config: current.config,
      folders: dirs,
      ...page,
      files: page.files.map((f) => ({ ...f, favorite: current.favorites.has(f.name), displayed: shown.has(f.name) })),
    });
  }
  if (request.method !== 'POST') return reply({}, 405);
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply({}, 415);
  let body;
  try { body = await request.json(); } catch { return reply({},400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return reply({},400);
  if (['selection','selectionFolder'].includes(body.action) || (body.action === 'publish' && (body.mode === 'manual' || current.config.mode === 'manual'))) {
    const denied = await requireGalleryOwner(env, request);
    if (denied) return denied;
  }
  if (body.action === 'favorite') {
    if (typeof body.favorite !== 'boolean' || !files.some((f) => f.name === body.name)) return reply({}, 400);
    if (body.favorite) current.favorites.add(body.name);
    else current.favorites.delete(body.name);
    await db.put(heartsKey, JSON.stringify([...current.favorites]));
    return reply({ favorite: body.favorite });
  }
  if (body.action === 'selection' || body.action === 'selectionFolder') {
    const wholeFolder = body.action === 'selectionFolder';
    if (typeof body.selected !== 'boolean') return reply({},400);
    let names = body.names;
    if (wholeFolder) {
      if (typeof body.folder !== 'string' || typeof body.recursive !== 'boolean' ||
          (body.folder !== '' && !dirs.includes(body.folder))) return reply({error:'文件夹参数无效'},400);
      names = files.filter(f => matchesDirectory(f.name, body.folder, body.recursive) &&
        selectionStamp(f) !== null && (!body.selected || !current.config.hiddenFolders?.some(dir => f.name.startsWith(dir + '/'))))
        .map(f => f.name);
      if (names.length > 5000) return reply({error:'文件夹图片超过5000张，请分批操作'},400);
      if (!names.length) return reply({config:current.config,selected:body.selected,names:[]});
    } else if (!Array.isArray(names) || !names.length || names.length > 500 ||
        names.some(name => typeof name !== 'string' || name.length > 1024)) return reply({}, 400);
    const available = new Map(files.map(f => [f.name, f]));
    const picked = [...new Set(names)];
    if (picked.some(name => !available.has(name) || selectionStamp(available.get(name)) === null ||
        (body.selected && current.config.hiddenFolders?.some(dir => name.startsWith(dir + '/'))))) return reply({},400);
    // Manual edits leave dormant selections intact (e.g. a temporarily hidden directory).
    const config = current.config.mode === 'manual' ? { ...current.config,
      selected: Array.isArray(current.config.selected) ? [...current.config.selected] : [],
      selectedVersions: { ...current.config.selectedVersions } }
      : selectionConfig(current.config, [...shown].map(name => available.get(name)));
    const chosen = new Set(config.selected);
    for (const name of picked) {
      if (body.selected) { chosen.add(name); config.selectedVersions[name] = selectionStamp(available.get(name)); }
      else { chosen.delete(name); delete config.selectedVersions[name]; }
    }
    config.selected = [...chosen];
    const data = JSON.stringify(config);
    if (new TextEncoder().encode(data).length > 1500000) return reply({error:'展示图片索引过大，请减少选择'},400);
    await db.put(settingsKey, data);
    return reply({ config, selected: body.selected, names: picked });
  }
  if (body.action !== 'publish' || !['all', 'folder', 'favorites', 'manual', 'off'].includes(body.mode))
    return reply({}, 400);
  if (body.mode === 'folder' && !dirs.includes(body.folder)) return reply({}, 400);
  const hidden = body.hiddenFolders ?? current.config.hiddenFolders ?? [];
  const known = new Set([...dirs, ...(current.config.hiddenFolders || [])]);
  if (!Array.isArray(hidden) || hidden.some(path => !known.has(path))) return reply({}, 400);
  let config = { ...current.config, mode: body.mode, folder: body.mode === 'folder' ? body.folder : '', hiddenFolders: [...new Set(hidden)] };
  if (body.mode === 'manual' && current.config.mode !== 'manual') config = selectionConfig(config, files.filter(f => shown.has(f.name)));
  await db.put(settingsKey, JSON.stringify(config));
  return reply({ config });
}

// Preserve the selected generation through an explicit file rename or move.
export function remapSelection(env, source, target = '') {
  return serializeMutation(env, async () => {
    await remapSelectionUnlocked(env, source, target);
    await remapAlbumReferences(env, source, target);
  });
}
async function remapSelectionUnlocked(env, source, target) {
  const db = getDatabase(env);
  const raw = await db.get(settingsKey);
  if (!raw) return;
  const config = JSON.parse(raw);
  if (!Array.isArray(config.selected) || !config.selected.includes(source)) return;
  const versions = { ...config.selectedVersions };
  const stamp = versions[source];
  delete versions[source];
  config.selected = config.selected.filter(name => name !== source && name !== target);
  if (target && stamp != null) { config.selected.push(target); versions[target] = stamp; }
  config.selectedVersions = versions;
  await db.put(settingsKey, JSON.stringify(config));
}
