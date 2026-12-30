// Keep config, album and path remaps from overwriting each other in one runtime.
const mutationQueues = new WeakMap();
export async function serializeMutation(env, operation) {
  const key = env.img_d1 || env.img_url || env.img || env;
  const previous = mutationQueues.get(key) || Promise.resolve();
  let release;
  const pending = new Promise(resolve => release = resolve);
  mutationQueues.set(key, pending);
  await previous.catch(()=>{});
  try { return await operation(); }
  finally { release(); if (mutationQueues.get(key) === pending) mutationQueues.delete(key); }
}
