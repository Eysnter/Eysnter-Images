import {createPool} from './store.js';
import {migrate,exportLegacy} from './migrate.js';

const pool = createPool(process.env);
try {
  const action = {migrate,export:exportLegacy}[process.argv[2]];
  if (!action) throw Error('Expected migrate or export');
  console.log(await action(pool));
} catch (err) {
  console.error('MySQL offline operation failed:',err.code || (err instanceof SyntaxError ? 'invalid JSON' : err.message));
  process.exitCode = 1;
} finally {
  await pool.end();
}
