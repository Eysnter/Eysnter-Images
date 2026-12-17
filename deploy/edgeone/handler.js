import worker from '../worker/index.js';
import { GalleryKV, allocateNumber } from './kv.js';
import { receivePart } from './parts.js';

function unavailable(message) {
  return Response.json({code:'DATABASE_BINDING_ERROR', message}, {
    status:503, headers:{'cache-control':'no-store'}
  });
}

// Only forward application routes to the operator-configured original backend.
async function relay(request, origin) {
  const url = new URL(request.url);
  const target = new URL(origin);
  if (target.protocol !== 'https:' || target.host === url.host || target.username || target.password ||
      target.pathname !== '/' || target.search || target.hash || request.headers.has('x-gallery-hop')) {
    return unavailable('GALLERY_ORIGIN 必须是独立的 HTTPS 后端域名');
  }
  target.pathname = url.pathname;
  target.search = url.search;
  const headers = new Headers(request.headers);
  for (const key of ['host','connection','content-length','cf-connecting-ip','x-forwarded-for','x-real-ip']) headers.delete(key);
  const sessions = (headers.get('cookie') || '').split(';').map(c=>c.trim())
    .filter(c=>/^(admin|user)_session=/.test(c)).join('; ');
  if (sessions) headers.set('cookie',sessions);
  else headers.delete('cookie');
  headers.set('x-gallery-hop','1');
  const response = await fetch(target.href, {
    method:request.method, headers, body:request.body, redirect:'manual',
    ...(request.body ? {duplex:'half'} : {})
  });
  return response;
}

export function createHandler(html) {
  return async function onRequest(context) {
    const {request, env = {}} = context;
    const url = new URL(request.url);
    const waitUntil = promise => context.waitUntil(promise);
    const ASSETS = {
      fetch: req => new URL(req.url).pathname === '/'
        ? new Response(req.method === 'HEAD' ? null : html, {headers:{
          'content-type':'text/html; charset=utf-8', 'cache-control':'no-cache'
        }})
        : new Response('Not Found',{status:404})
    };
    const ctx = {waitUntil};
    if (!/^\/(?:api|upload|file|random|dav)(?:\/|$)/.test(url.pathname)) {
      return worker.fetch(request, {ASSETS}, ctx);
    }
    const raw = typeof img_url !== 'undefined' ? img_url : env.img_url;
    const kv = typeof raw?.list === 'function' && typeof raw?.put === 'function' ? new GalleryKV(raw) : null;
    const origin = env.GALLERY_ORIGIN?.trim();
    if (!origin && (!kv || !env.AUTH_CODE?.trim() || !env.BASIC_USER?.trim() || !env.BASIC_PASS?.trim())) {
      return unavailable('请绑定 EdgeOne KV img_url 并配置 AUTH_CODE、BASIC_USER、BASIC_PASS，或设置 GALLERY_ORIGIN 沿用原站');
    }
    const bindings = {...env, img_url:kv, allocateImage:(key, until) => allocateNumber(kv, key, until)};
    const dispatch = req => origin ? relay(req, origin) : worker.fetch(req, bindings, ctx);
    try {
      let response;
      if (url.pathname === '/upload' && request.headers.has('x-gallery-part')) {
        if (!kv) return unavailable('大图分段上传需要绑定 EdgeOne KV img_url');
        response = await receivePart(request, raw, dispatch, waitUntil);
      } else {
        response = await dispatch(request);
      }
      if (url.pathname.startsWith('/file/') && response.ok) return response;
      const result = new Response(response.body, response);
      result.headers.set('cache-control','private, no-store');
      return result;
    } catch (error) {
      console.error('Gallery request failed:', error.name);
      return Response.json({error:'图库请求失败，请检查数据源和函数日志'}, {status:502, headers:{'cache-control':'no-store'}});
    }
  };
}
