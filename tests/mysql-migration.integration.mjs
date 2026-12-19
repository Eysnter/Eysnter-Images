import test from 'node:test';
import assert from 'node:assert/strict';
import { createPool, openStore } from '../deploy/mysql/store.js';
import { legacyColumns } from '../deploy/mysql/schema.js';

test('offline migration, failed transaction, restart and reverse export', async t => {
  assert.match(process.env.MYSQL_DATABASE || '', /^eysnter_images_test_[a-z0-9]+$/);
  assert.equal(process.env.MYSQL_HOST,'127.0.0.1');
  const pool = createPool(process.env);
  t.after(()=>pool.end());
  const {migrate,exportLegacy} = await import('../deploy/mysql/migrate.js');
  await pool.query('CREATE TABLE schema_migrations (version INT PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)');
  await assert.rejects(openStore(process.env),/Incomplete/);
  assert.equal((await migrate(pool)).count,0);
  await pool.query('DELETE FROM schema_migrations');
  await pool.query(`CREATE TABLE gallery_records(scope TINYINT UNSIGNED NOT NULL,${legacyColumns},PRIMARY KEY(scope,record_key)) ENGINE=InnoDB`);
  await assert.rejects(openStore(process.env),/mysql:migrate/);
  const add = (key,body,meta=null,scope=0,expires=null)=>pool.execute(
    'INSERT INTO gallery_records(scope,record_key,payload,metadata,is_binary,expires) VALUES (?,?,?,?,?,?)',
    [scope,Buffer.from(key),body,JSON.stringify(meta),Buffer.isBuffer(body),expires]);
  await add('相册/图.jpg','file',{Tags:['黑','白'],FileName:'图.jpg'});
  await add('manage@session@mock','{"authType":"admin"}',null,0,1);
  await add('manage@index_0',Buffer.from([0,255]));
  await add('manage@gallery@folders','invalid');
  await add('manage@gallery@hearts','["相册/图.jpg"]');
  await add('image-sequence','19',null,2);
  await pool.query('UPDATE gallery_records SET metadata=NULL WHERE scope=2');
  await add('part',Buffer.from([1,2]),null,1);
  await assert.rejects(migrate(pool),SyntaxError);
  assert.equal((await pool.query('SELECT COUNT(*) n FROM files'))[0][0].n,0);
  await pool.execute("UPDATE gallery_records SET payload=? WHERE record_key='manage@gallery@folders'",['["相册"]']);
  assert.equal((await migrate(pool)).count,7);
  assert.equal((await migrate(pool)).status,'ready');
  const store = await openStore(process.env);
  t.after(()=>store.pool.end());
  assert.equal(await store.allocate('image-sequence'),20);
  assert.equal(await store.get('manage@session@mock'),null);
  assert.deepEqual([...new Uint8Array(await store.parts.get('part'))],[1,2]);
  const first = await store.list({limit:2});
  const second = await store.list({cursor:first.cursor});
  assert.deepEqual([...first.keys,...second.keys].map(k=>k.name),
    ['manage@gallery@folders','manage@gallery@hearts','manage@index_0','相册/图.jpg']);
  await store.put('新增.jpg','after');
  const {table,count} = await exportLegacy(pool);
  assert.equal(count,7);
  assert.equal((await pool.query("SELECT payload FROM ?? WHERE record_key='image-sequence'",[table]))[0][0].payload.toString(),'20');
  assert.equal((await pool.query("SELECT payload FROM gallery_records WHERE record_key='image-sequence'"))[0][0].payload.toString(),'19');
});
