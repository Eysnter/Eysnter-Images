// EdgeOne KV has no per-key metadata or expiration options. Keep each value
// and its metadata together so a partial write cannot orphan a file record.
const prefix = 'gallery_v1_';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Only letters, digits and underscores are valid. Escape UTF-8 bytes
// independently to keep prefix searches reversible, including Chinese paths.
function storageKey(key) {
  const encoded = prefix + encodeURIComponent(key).replace(/[_.!~*'()-]/g,
    c => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replaceAll('%','_');
  if (encoded.length > 512) throw new Error('EdgeOne KV key exceeds 512 bytes');
  return encoded;
}

export class GalleryKV {
  constructor(binding) {
    this.raw = binding;
  }

  async put(key, value, options = {}) {
    const expires = options.expiration || (options.expirationTtl
      ? Math.floor(Date.now() / 1000) + options.expirationTtl : null);
    const binary = value instanceof ArrayBuffer || ArrayBuffer.isView(value);
    const head = encoder.encode(JSON.stringify({metadata: options.metadata ?? null, expires, binary}));
    const body = binary ? new Uint8Array(value.buffer || value, value.byteOffset, value.byteLength)
      : encoder.encode(value ?? '');
    const data = new Uint8Array(4 + head.length + body.length);
    new DataView(data.buffer).setUint32(0, head.length);
    data.set(head, 4);
    data.set(body, 4 + head.length);
    await this.raw.put(storageKey(key), data.buffer);
  }

  async getWithMetadata(key, options = {}) {
    const data = await this.raw.get(storageKey(key), {type:'arrayBuffer'});
    const missing = {value:null, metadata:null};
    if (data == null) return missing;
    const end = new DataView(data).getUint32(0) + 4;
    const {metadata, expires, binary} = JSON.parse(decoder.decode(new Uint8Array(data, 4, end - 4)));
    if (expires && expires * 1000 <= Date.now()) return missing;
    const type = typeof options === 'string' ? options : options.type;
    const bytes = new Uint8Array(data, end);
    const value = type === 'arrayBuffer' || (!type && binary) ? bytes.slice().buffer :
      type === 'json' ? JSON.parse(decoder.decode(bytes)) : decoder.decode(bytes);
    return {value, metadata, expiration:expires};
  }

  async get(key, options) {
    return (await this.getWithMetadata(key, options)).value;
  }

  async delete(key) {
    return this.raw.delete(storageKey(key));
  }

  async list({prefix: filter = '', limit = 256, cursor} = {}) {
    const result = await this.raw.list({prefix:storageKey(filter), limit: Math.min(limit, 64),
      ...(cursor ? {cursor} : {})});
    const keys = [];
    for (let i = 0; i < result.keys.length; i += 6) {
      const batch = await Promise.all(result.keys.slice(i,i+6).map(async ({key}) => {
        const name = decodeURIComponent(key.slice(prefix.length).replaceAll('_','%'));
        const record = await this.getWithMetadata(name);
        if (record.value == null) return null;
        return {name, metadata:record.metadata, expiration:record.expiration};
      }));
      keys.push(...batch.filter(Boolean));
    }
    return {keys, list_complete:result.complete, cursor:result.complete ? undefined : result.cursor};
  }
}

// Serialize allocations within one isolate. EdgeOne KV has no cross-region CAS.
let pending = Promise.resolve();
export function allocateNumber(kv, key, until) {
  const run = pending.then(async () => {
    const name = 'manage@allocation@' + key;
    const previous = Number(await kv.get(name) || 0);
    if (until && previous > Date.now()) return null;
    const next = until || previous + 1;
    await kv.put(name, String(next), until ? {expiration:Math.ceil(until / 1000)} : {});
    return next;
  });
  pending = run.catch(() => {});
  return run;
}
