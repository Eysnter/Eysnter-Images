import mysql from 'mysql2/promise';
import { Buffer } from 'node:buffer';

import { ensureSchema, groups, route } from './schema.js';
import { transaction, writeRecord, removeRecord, isRegistry, readRegistry } from './relations.js';

function linkedTags(table) {
  return table === 'files' ? `(SELECT JSON_OBJECTAGG(ft.position_no,t.name)
    FROM file_tags ft JOIN tags t ON t.id=ft.tag_id WHERE ft.file_id=files.id)` : 'NULL';
}

function readMetadata(row) {
  const links = typeof row.links === 'string' ? JSON.parse(row.links) : row.links;
  if (links && Array.isArray(row.metadata?.Tags)) {
    for (const [index,name] of Object.entries(links)) row.metadata.Tags[index] = name;
  }
  return row.metadata;
}

function keyBytes(key) {
  const bytes = Buffer.from(key, 'utf8');
  if (bytes.length > 2048) throw new RangeError('MySQL key exceeds 2048 bytes');
  return bytes;
}

export function createPool(env) {
  for (const key of ['MYSQL_HOST','MYSQL_DATABASE','MYSQL_USER','MYSQL_PASSWORD']) {
    if (!env[key]) throw new Error('Missing ' + key);
  }
  const local = ['localhost','127.0.0.1','::1'].includes(env.MYSQL_HOST);
  const pool = mysql.createPool({
    host:env.MYSQL_HOST, port:Number(env.MYSQL_PORT || 3306),
    user:env.MYSQL_USER, password:env.MYSQL_PASSWORD, database:env.MYSQL_DATABASE,
    charset:'utf8mb4', connectionLimit:4, maxIdle:2, idleTimeout:30000, queueLimit:100,
    allowPublicKeyRetrieval:local,
    ssl:local && !env.MYSQL_SSL_CA ? undefined : {
      rejectUnauthorized:true, verifyIdentity:true,
      ca:env.MYSQL_SSL_CA?.replaceAll('\\n','\n')
    }
  });
  return pool;
}

export async function openStore(env) {
  const pool = createPool(env);
  try {
    await ensureSchema(pool);
    const store = new Store(pool);
    await store.cleanupExpired();
    return store;
  } catch (err) {
    await pool.end();
    throw err;
  }
}

// Separate namespaces for application data, transient upload parts and counters.
class Store {
  constructor(pool, scope = 0) {
    this.pool = pool;
    this.scope = scope;
    if (scope === 0) this.parts = new Store(pool, 1);
  }

  async cleanupExpired() {
    for (const table of ['sessions','upload_parts','image_allocations','extra_records']) {
      await this.pool.query(`DELETE FROM ${table} WHERE expires <= UNIX_TIMESTAMP() LIMIT 500`);
    }
  }

  async put(key, value, options = {}) {
    const binary = value instanceof ArrayBuffer || ArrayBuffer.isView(value);
    const bytes = binary ? Buffer.from(value.buffer || value, value.byteOffset, value.byteLength)
      : Buffer.from(String(value ?? ''));
    const ttl = this.scope === 1 ? 3600 : options.expirationTtl;
    const expires = options.expiration || (ttl ? Math.floor(Date.now()/1000) + ttl : null);
    return transaction(this.pool, conn => writeRecord(conn,route(key,this.scope), {
      record_key:keyBytes(key),payload:bytes,metadata:options.metadata,is_binary:binary,expires
    }));
  }

  async getWithMetadata(key, options = {}) {
    const table = route(key,this.scope);
    const row = !this.scope && isRegistry(key) ? await readRegistry(this.pool,key) : (await this.pool.execute(`SELECT payload,metadata,is_binary,expires,${linkedTags(table)} links FROM ${table}
      WHERE record_key=? AND (expires IS NULL OR expires>UNIX_TIMESTAMP())`,
      [keyBytes(key)]))[0][0];
    if (!row) return {value:null, metadata:null};
    const type = typeof options === 'string' ? options : options.type;
    const value = type === 'arrayBuffer' || (!type && row.is_binary) ? Uint8Array.from(row.payload).buffer
      : type === 'json' ? JSON.parse(row.payload.toString()) : row.payload.toString();
    return {value,metadata:readMetadata(row),expiration:row.expires};
  }

  async get(key, options) {
    return (await this.getWithMetadata(key, options)).value;
  }

  async delete(key) {
    return transaction(this.pool,conn => removeRecord(conn,route(key,this.scope),keyBytes(key)));
  }

  async list({prefix='', cursor, limit=1000} = {}) {
    const size = Math.max(1, Math.min(1000, Math.floor(Number(limit)) || 1000));
    const lower = keyBytes(prefix);
    const params = [lower, Buffer.concat([lower,Buffer.from([255])])];
    if (cursor) params.push(Buffer.from(cursor,'base64url'));
    const tables = groups[this.scope];
    const queries = tables.map(table => `(SELECT record_key,metadata,expires,${linkedTags(table)} links FROM ${table}
      WHERE record_key>=? AND record_key<? ${cursor ? 'AND record_key>?' : ''}
      AND (expires IS NULL OR expires>UNIX_TIMESTAMP()) ORDER BY record_key LIMIT ${size+1})`);
    const sql = queries.length === 1 ? queries[0] : queries.join(' UNION ALL ') +
      ' ORDER BY record_key LIMIT ' + (size+1);
    const [rows] = await this.pool.execute(sql,tables.flatMap(()=>params));
    const complete = rows.length <= size;
    const keys = rows.slice(0,size).map(row => ({
      name:row.record_key.toString(),metadata:readMetadata(row),expiration:row.expires
    }));
    return {keys,list_complete:complete,cursor:complete ? undefined : rows[size-1].record_key.toString('base64url')};
  }

  async allocate(key, until = 0) {
    const conn = await this.pool.getConnection();
    try {
      const id = keyBytes(key);
      await conn.beginTransaction();
      await conn.execute(`INSERT INTO image_allocations (record_key,payload) VALUES (?,'0')
        ON DUPLICATE KEY UPDATE id=id`, [id]);
      const [[row]] = await conn.execute('SELECT payload FROM image_allocations WHERE record_key=? FOR UPDATE',[id]);
      const previous = Number(row.payload.toString());
      const next = until && previous > Date.now() ? null : until || previous + 1;
      if (next !== null) {
        await conn.execute('UPDATE image_allocations SET payload=?,expires=? WHERE record_key=?',
          [String(next),until ? Math.ceil(until/1000) : null,id]);
      }
      await conn.commit();
      return next;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }
}

export function bindings(store) {
  return {img_url:store, allocateImage:store.allocate.bind(store)};
}
