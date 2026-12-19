import { handler as dispatch } from '../edgeone/handler.js';
import { openStore } from './store.js';

let connection;

export async function handler(context) {
  const env = {...process.env, ...context.env};
  const pending = [];
  const waitUntil = task => {
    if (context.waitUntil) context.waitUntil(task);
    else pending.push(Promise.resolve(task).catch(() => console.warn('Gallery background task failed')));
  };
  try {
    connection ??= openStore(env).catch(err => {
      connection = undefined;
      throw err;
    });
    const store = await connection;
    return await dispatch({request:context.request, env, waitUntil}, store);
  } catch (err) {
    console.error('Gallery MySQL unavailable', err.code || err.name);
    return Response.json({error:'图床数据库不可用，请检查 MySQL 配置及网络'},
      {status:503,headers:{'cache-control':'no-store'}});
  } finally {
    while (pending.length) await Promise.all(pending.splice(0));
  }
}
