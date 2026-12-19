import { openStore } from './store.js';

let store;
try {
  store = await openStore(process.env);
  const [[info]] = await store.pool.query(
    'SELECT DATABASE() AS db, CURRENT_USER() AS account, VERSION() AS version');
  const connection = await store.pool.getConnection();
  try {
    await connection.beginTransaction();
    const key = Buffer.from('probe:' + crypto.randomUUID());
    await connection.execute("INSERT INTO extra_records(record_key,payload) VALUES(?,'test')",[key]);
    await connection.execute("UPDATE extra_records SET payload='ok' WHERE record_key=?",[key]);
    const [result] = await connection.execute("DELETE FROM extra_records WHERE record_key=? AND payload='ok'",[key]);
    if (result.affectedRows !== 1) throw Error('Write verification failed');
  } finally {
    await connection.rollback();
    connection.release();
  }
  console.log('MySQL 连接及读写检查通过',info);
} catch (err) {
  console.error('MySQL 检查失败', err.code || err.message);
  process.exitCode = 1;
} finally {
  await store?.pool.end();
}
