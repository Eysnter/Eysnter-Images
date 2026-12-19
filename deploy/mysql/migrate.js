import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { columns, groups, install, legacyColumns, locked, route, state } from './schema.js';
import { writeRecord, verifyRelations } from './relations.js';

async function atomic(conn, fn) {
  await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
  try {
    const result = await fn();
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}

async function countRows(conn,table) {
  return (await conn.query('SELECT COUNT(*) n FROM ??',[table]))[0][0].n;
}

async function check(conn, legacy) {
  let count = 0;
  for (const [scope,tables] of groups.entries()) {
    for (const table of tables) {
      const [[{n}]] = await conn.query(`SELECT COUNT(*) n FROM ?? r LEFT JOIN ?? l
        ON l.scope=? AND l.record_key=r.record_key
        WHERE l.record_key IS NULL OR NOT (r.payload <=> l.payload)
        OR NOT (r.metadata <=> l.metadata) OR NOT (r.expires <=> l.expires)
        OR r.is_binary<>l.is_binary OR r.updated_at<>l.updated_at`,[table,legacy,scope]);
      if (n) throw Error('Content mismatch in '+table);
      count += await countRows(conn,table);
    }
  }
  if (count !== await countRows(conn,legacy)) throw Error('Record count mismatch');
  await verifyRelations(conn);
  return count;
}

export function migrate(pool) {
  return locked(pool,async conn => {
    const current = await state(conn,true);
    if (current === 'ready') return {status:'ready'};
    await install(conn);
    return atomic(conn,async () => {
      for (const table of [...groups.flat(),'folders','tags','favorites','file_tags']) {
        if (await countRows(conn,table)) throw Error('Nonempty target table: '+table);
      }
      let count = 0;
      if (current === 'legacy') {
        let scope = -1, key = Buffer.alloc(0);
        for (;;) {
          const [rows] = await conn.execute(`SELECT scope,${columns},CAST(metadata AS CHAR CHARACTER SET utf8mb4) metadata_text FROM gallery_records
            WHERE scope>? OR (scope=? AND record_key>?) ORDER BY scope,record_key LIMIT 32`,[scope,scope,key]);
          if (!rows.length) break;
          for (const row of rows) {
            scope = row.scope;
            key = row.record_key;
            await writeRecord(conn,route(key.toString(),scope),row);
          }
        }
        count = await check(conn,'gallery_records');
      }
      await conn.query('INSERT INTO schema_migrations(version) VALUES (2)');
      return {status:'migrated', count};
    });
  });
}

export function exportLegacy(pool) {
  return locked(pool,async conn => {
    if (await state(conn) !== 'ready') throw Error('Version 2 required');
    const table = 'gallery_export_'+randomBytes(8).toString('hex');
    await conn.query(`CREATE TABLE ?? (scope TINYINT UNSIGNED NOT NULL,${legacyColumns},
      PRIMARY KEY(scope,record_key)) ENGINE=InnoDB`,[table]);
    return atomic(conn,async () => {
      for (const [scope,tables] of groups.entries()) {
        for (const src of tables) {
          await conn.query(`INSERT INTO ?? (scope,${columns}) SELECT ?,${columns} FROM ??`,[table,scope,src]);
        }
      }
      return {table,count:await check(conn,table)};
    });
  });
}
