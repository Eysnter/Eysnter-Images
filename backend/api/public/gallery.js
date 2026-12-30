import { snapshot, validationHeaders, revision } from '../../utils/galleryCache.js';
import { mergeOperationsToIndex } from '../../utils/indexManager.js';
import { getDatabase } from '../../utils/databaseAdapter.js';
import { state, reply, pictures, publish } from '../../utils/galleryService.js';
import { onRequest as oldList } from './list.js';
export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET') return reply({}, 405);
  const current = await state(env);
  const url = new URL(request.url);
  const start = Math.max(0, parseInt(url.searchParams.get('start'), 10) || 0);
  const count = Math.max(1, Math.min(100, parseInt(url.searchParams.get('count'), 10) || 100));
  if (current.config.mode === 'unset') {
    const response = await oldList({
      ...context,
      request: new Request(
        url.origin + '/api/public/list?recursive=true&type=image&count=' + count + '&start=' + start,
      ),
    });
    if (response.status === 403) return reply({ files: [], totalCount: 0, unset: true });
    if (!response.ok) return response;
    const { files, totalCount } = await response.json();
    return reply({ files, totalCount, unset: true });
  }
  if (url.searchParams.get('cache') === '1') {
    // readIndex merges pending writes. Avoid loading all index chunks on a clean hit.
    const pending = await getDatabase(env).list({prefix:'manage@index@operation_', limit:1});
    if (pending.keys.length && !(await mergeOperationsToIndex(context)).success) return reply({},503);
    const version = await snapshot(env, current);
    const tag = version && validationHeaders(version + '-' + start + '-' + count);
    if (tag && request.headers.get('If-None-Match') === tag.ETag)
      return new Response(null, { status: 304, headers: tag });
    const records = new Map();
    const all = current.config.mode === 'off' ? [] : publish(await pictures(context, false, records), current);
    const files = all.slice(start, start + count);
    const after = await snapshot(env, await state(env));
    if (version !== after || (url.searchParams.has('snapshot') && url.searchParams.get('snapshot') !== after))
      return reply({}, 409);
    await Promise.all(files.map(async ({name, metadata}) => {
      const token = await revision(name, records.get(name));
      metadata.GalleryRevision = token;
      if (metadata.Preview) metadata.Preview.revision = token;
    }));
    if (!tag) return reply({files, totalCount:all.length});
    return Response.json({ files, totalCount: all.length, version }, { headers: tag });
  }
  const files = current.config.mode === 'off' ? [] : publish(await pictures(context), current);
  return reply({ files: files.slice(start, start + count), totalCount: files.length });
}
