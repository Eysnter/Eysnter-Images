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
  const files = current.config.mode === 'off' ? [] : publish(await pictures(context), current);
  return reply({ files: files.slice(start, start + count), totalCount: files.length });
}
