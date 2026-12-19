import { Buffer } from 'node:buffer';
import { foldersKey, previewsKey, favoritesKey, columns } from './schema.js';

export async function transaction(pool, fn) {
  for (let attempt=0; ; attempt++) {
    try { return await runTransaction(pool,fn); }
    catch (err) {
      if (err.code !== 'ER_LOCK_DEADLOCK' || attempt >= 3) throw err;
      await new Promise(resolve=>setTimeout(resolve,10 * (attempt+1) + Math.random()*20));
    }
  }
}

async function runTransaction(pool,fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally { conn.release(); }
}

async function folder(conn, path) {
  let parent = null;
  let current = '';
  for (const part of path.split('/')) {
    if (!part) continue;
    current = current ? current + '/' + part : part;
    const [result] = await conn.execute(
      'INSERT INTO folders(record_key,parent_id) VALUES (?,?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)',
      [Buffer.from(current),parent]);
    parent = result.insertId;
  }
  return parent;
}

export async function registry(conn, key, payload) {
  if (![foldersKey,previewsKey,favoritesKey].includes(key)) return;
  const paths = payload ? JSON.parse(payload.toString()) : [];
  if (!Array.isArray(paths) || paths.some(p=>typeof p !== 'string')) throw Error('Invalid gallery registry');
  if (key === favoritesKey) {
    await conn.query('DELETE FROM favorites');
    if (paths.length) await conn.query('INSERT INTO favorites(position_no,file_path) VALUES ?',
      [paths.map((path,i)=>[i,path])]);
    return;
  }
  const col = key === foldersKey ? 'explicit_order' : 'preview_order';
  await conn.query(`UPDATE folders SET ${col}=NULL WHERE ${col} IS NOT NULL`);
  for (const [i,path] of paths.entries()) {
    const id = await folder(conn,path);
    await conn.execute(`UPDATE folders SET ${col}=? WHERE id=?`,[i,id]);
  }
  await prune(conn);
}

async function prune(conn) {
  // Only remove leaves without files, explicit registration, preview or child folders.
  for (;;) {
    const [result] = await conn.query(`DELETE f FROM folders f
      LEFT JOIN files i ON i.folder_id=f.id LEFT JOIN folders child ON child.parent_id=f.id
      WHERE f.explicit_order IS NULL AND f.preview_order IS NULL AND i.id IS NULL AND child.id IS NULL`);
    if (!result.affectedRows) return;
  }
}

async function syncTags(conn,id,tags) {
  await conn.execute('DELETE FROM file_tags WHERE file_id=?',[id]);
  if (!Array.isArray(tags)) return;
  const sorted = [...tags.entries()].sort((a,b)=>String(a[1]) < String(b[1]) ? -1 : String(a[1]) > String(b[1]) ? 1 : 0);
  for (const [i,name] of sorted) {
    if (typeof name !== 'string') continue;
    const [tag] = await conn.execute('INSERT INTO tags(name) VALUES (?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)',[name]);
    await conn.execute('INSERT INTO file_tags(file_id,tag_id,position_no) VALUES (?,?,?)',[id,tag.insertId,i]);
  }
}

export async function writeRecord(conn,table,row) {
  const key = row.record_key.toString();
  const args = [row.record_key,row.payload,Object.hasOwn(row,'metadata_text') ? row.metadata_text : JSON.stringify(row.metadata ?? null),row.is_binary,row.expires,row.updated_at ?? null];
  const file = table === 'files';
  if (file) args.push(key.includes('/') ? await folder(conn,key.slice(0,key.lastIndexOf('/'))) : null);
  const [result] = await conn.execute(`INSERT INTO ${table} (${columns}${file?',folder_id':''})
    VALUES (?,?,?,?,?,COALESCE(?,CURRENT_TIMESTAMP(3))${file?',?':''})
    ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id),payload=VALUES(payload),metadata=VALUES(metadata),
    is_binary=VALUES(is_binary),expires=VALUES(expires),updated_at=VALUES(updated_at)
    ${file?',folder_id=VALUES(folder_id)':''}`,args);
  if (file) await syncTags(conn,result.insertId,row.metadata?.Tags);
  if (table === 'settings') await registry(conn,key,row.payload);
}

export async function removeRecord(conn,table,key) {
  await conn.execute(`DELETE FROM ${table} WHERE record_key=?`,[key]);
  if (table === 'settings') await registry(conn,key.toString(),null);
  if (table === 'files' && key.includes(47)) await prune(conn);
}

const registries = new Map([
  [foldersKey, 'SELECT path,explicit_order AS seq FROM folders WHERE is_explicit'],
  [previewsKey, 'SELECT path,preview_order AS seq FROM folders WHERE preview_enabled'],
  [favoritesKey, 'SELECT file_path AS path,position_no AS seq FROM favorites']
]);

// The payload preserves the original JSON bytes for exact offline rollback.
export async function readRegistry(pool,key) {
  const query = registries.get(key);
  const [rows] = await pool.execute(`SELECT s.metadata,s.expires,r.path FROM settings s
    LEFT JOIN (${query}) r ON TRUE
    WHERE s.record_key=? AND (s.expires IS NULL OR s.expires>UNIX_TIMESTAMP())
    ORDER BY r.seq`,[key]);
  if (!rows.length) return null;
  return {metadata:rows[0].metadata,expires:rows[0].expires,
    payload:Buffer.from(JSON.stringify(rows.filter(r=>r.path!=null).map(r=>r.path)))};
}

export function isRegistry(key) {
  return registries.has(key);
}

export async function verifyRelations(conn) {
  for (const [key,query] of registries) {
    const [[row]] = await conn.execute('SELECT payload FROM settings WHERE record_key=?',[key]);
    const expected = row ? JSON.parse(row.payload.toString()) : [];
    const paths = (await conn.query(query+" ORDER BY seq"))[0].map(row=>row.path);
    if (JSON.stringify(paths)!==JSON.stringify(expected)) throw Error('Registry mismatch: '+key);
  }
  const [[bad]] = await conn.query(`SELECT COUNT(*) n FROM files f LEFT JOIN folders d ON f.folder_id=d.id
    WHERE NOT (COALESCE(d.path,'') <=> LEFT(f.path,CHAR_LENGTH(f.path)-CHAR_LENGTH(SUBSTRING_INDEX(f.path,'/',-1))-1))`);
  if (bad.n) throw Error('Folder association mismatch');
  const [rows] = await conn.query(`SELECT f.id,JSON_EXTRACT(f.metadata,'$.Tags') AS names, t.name,ft.position_no
    FROM files f LEFT JOIN file_tags ft ON f.id=ft.file_id LEFT JOIN tags t ON t.id=ft.tag_id
    WHERE JSON_TYPE(JSON_EXTRACT(f.metadata,'$.Tags'))='ARRAY' ORDER BY f.id,ft.position_no`);
  let expected = 0;
  let lastId;
  for (const row of rows) {
    if (row.id !== lastId) {
      if (expected !== 0) throw Error('Missing file tags');
      lastId = row.id;
      expected = row.names.filter(name=>typeof name === 'string').length;
    }
    if (row.position_no != null) expected--;
    if (row.position_no != null && row.names[row.position_no] !== row.name) throw Error('Tag mismatch');
  }
  if (expected !== 0) throw Error('Missing file tags');
}
