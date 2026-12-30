import { readFolders } from './folderRegistry.js';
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
export async function pictures(context, admin = false, versions = null) {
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
function selectionStamp(file) {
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
const mutationQueues = new WeakMap();
async function serializeMutation(env, operation) {
  const key = env.img_d1 || env.img_url || env.img || env;
  const previous = mutationQueues.get(key) || Promise.resolve();
  let release;
  const pending = new Promise(resolve => release = resolve);
  mutationQueues.set(key, pending);
  await previous.catch(()=>{});
  try { return await operation(); }
  finally { release(); if (mutationQueues.get(key) === pending) mutationQueues.delete(key); }
}
export function manage(context) {
  return context.request.method === 'POST' ? serializeMutation(context.env, () => manageUnlocked(context)) : manageUnlocked(context);
}
async function manageUnlocked(context) {
  const { request, env } = context;
  const db = getDatabase(env);
  const current = await state(env);
  const files = await pictures(context, true);
  const dirs = [...new Set([...folders(files), ...await readFolders(env)])].sort();
  const shown = new Set((await visibleNow(env, files, current)).map(f => f.name));
  if (request.method === 'GET') {
    return reply({
      config: current.config,
      folders: dirs,
      files: files.map((f) => ({ ...f, favorite: current.favorites.has(f.name), displayed: shown.has(f.name) })),
    });
  }
  if (request.method !== 'POST') return reply({}, 405);
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply({}, 415);
  let body;
  try { body = await request.json(); } catch { return reply({},400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return reply({},400);
  if (body.action === 'selection' || (body.action === 'publish' && (body.mode === 'manual' || current.config.mode === 'manual'))) {
    // Existing installations can deliberately leave the management API open;
    // a manual visibility decision always needs a genuine configured owner session.
    const { auth } = await fetchSecurityConfig(env);
    const adminSet = !!auth.admin?.adminUsername?.trim() || !!auth.admin?.adminPassword?.trim();
    const ownerSecret = adminSet ? auth.admin?.adminPassword : auth.user?.authCode;
    if (!ownerSecret?.trim()) return reply({error:'请先配置站主密码，再使用手动选图'},403);
    const session = await validateSession(env, request, adminSet ? 'admin' : 'user');
    if (!session.valid) return reply({error:'请使用站主账号登录后操作'},401);
  }
  if (body.action === 'favorite') {
    if (typeof body.favorite !== 'boolean' || !files.some((f) => f.name === body.name)) return reply({}, 400);
    if (body.favorite) current.favorites.add(body.name);
    else current.favorites.delete(body.name);
    await db.put(heartsKey, JSON.stringify([...current.favorites]));
    return reply({ favorite: body.favorite });
  }
  if (body.action === 'selection') {
    const names = body.names;
    if (typeof body.selected !== 'boolean' || !Array.isArray(names) || !names.length || names.length > 500 ||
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
    await db.put(settingsKey, JSON.stringify(config));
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
  return serializeMutation(env, () => remapSelectionUnlocked(env, source, target));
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
