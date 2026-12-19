export const foldersKey = 'manage@gallery@folders';
export const previewsKey = 'manage@gallery@folder-previews';
export const favoritesKey = 'manage@gallery@hearts';

export function route(key, scope = 0) {
  if (scope === 1) return 'upload_parts';
  if (scope === 2) return 'image_allocations';
  if (scope !== 0) throw Error('Unsupported record scope');
  if (key.startsWith('manage@session@')) return 'sessions';
  if (key.startsWith('manage@index@operation_')) return 'index_operations';
  if (key.startsWith('manage@index')) return 'gallery_index';
  if (key.startsWith('manage@sysConfig@') || [foldersKey,previewsKey,favoritesKey].includes(key)) return 'settings';
  if (key.startsWith('manage@') || key.startsWith('chunk_')) return 'extra_records';
  return 'files';
}

export const groups = [
  ['files','settings','sessions','gallery_index','index_operations','extra_records'],
  ['upload_parts'], ['image_allocations']
];

const id = 'id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY';
const path = 'path VARCHAR(2048) GENERATED ALWAYS AS (CONVERT(record_key USING utf8mb4)) VIRTUAL';
const numeric = key => `JSON_VALUE(metadata,'$.${key}' RETURNING UNSIGNED NULL ON ERROR)`;
const text = key => `JSON_VALUE(metadata,'$.${key}' RETURNING CHAR(2048) NULL ON ERROR)`;
const fields = {
  files: `${path},
    folder_id BIGINT UNSIGNED,
    FOREIGN KEY(folder_id) REFERENCES folders(id),
    file_name VARCHAR(2048) AS (COALESCE(${text('FileName')},SUBSTRING_INDEX(path,'/',-1))),
    file_type VARCHAR(2048) AS (${text('FileType')}),
    size_bytes BIGINT UNSIGNED AS (${numeric('FileSizeBytes')}),
    width BIGINT UNSIGNED AS (${numeric('Width')}),
    height BIGINT UNSIGNED AS (${numeric('Height')}),
    uploaded_ms BIGINT UNSIGNED AS (${numeric('TimeStamp')}),
    channel VARCHAR(2048) AS (${text('Channel')}),
    channel_name VARCHAR(2048) AS (${text('ChannelName')}),
    visibility VARCHAR(2048) AS (${text('ListType')}),
    KEY by_folder(folder_id,uploaded_ms), KEY by_name(file_name(180)), KEY by_time(uploaded_ms)`,
  settings: path,
  sessions: "auth_type VARCHAR(32) AS (IF(JSON_VALID(CONVERT(payload USING utf8mb4)),JSON_VALUE(CONVERT(payload USING utf8mb4),'$.authType'),NULL))",
  image_allocations: `${path}, current_value BIGINT UNSIGNED AS (CAST(payload AS UNSIGNED))`
};

export const columns = 'record_key,payload,metadata,is_binary,expires,updated_at';
export const legacyColumns = `record_key VARBINARY(2048) NOT NULL,
  payload LONGBLOB NOT NULL, metadata JSON, is_binary BOOLEAN NOT NULL DEFAULT FALSE,
  expires BIGINT UNSIGNED, updated_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3)
  ON UPDATE CURRENT_TIMESTAMP(3), KEY expiry(expires)`;

const definitions = {
  schema_migrations: 'version INT PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP',
  folders: `${id}, record_key VARBINARY(2048) UNIQUE NOT NULL, ${path},
    parent_id BIGINT UNSIGNED, FOREIGN KEY(parent_id) REFERENCES folders(id),
    explicit_order INT UNSIGNED, preview_order INT UNSIGNED,
    is_explicit BOOLEAN AS (explicit_order IS NOT NULL), preview_enabled BOOLEAN AS (preview_order IS NOT NULL)`,
  tags: `${id}, name VARCHAR(512) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin UNIQUE NOT NULL`,
  favorites: 'position_no INT UNSIGNED PRIMARY KEY, file_path VARCHAR(2048) NOT NULL, KEY by_path(file_path(180))'
};
for (const table of groups.flat()) {
  definitions[table] = `${id}, ${legacyColumns}, UNIQUE KEY by_key(record_key)` +
    (fields[table] ? ', '+fields[table] : '');
}
definitions.file_tags = `file_id BIGINT UNSIGNED NOT NULL, tag_id BIGINT UNSIGNED NOT NULL,
  position_no INT UNSIGNED NOT NULL, PRIMARY KEY(file_id,position_no), KEY by_tag(tag_id,file_id),
  FOREIGN KEY(file_id) REFERENCES files(id) ON DELETE CASCADE,
  FOREIGN KEY(tag_id) REFERENCES tags(id)`;

export async function install(conn) {
  for (const [table, definition] of Object.entries(definitions)) {
    await conn.query(`CREATE TABLE IF NOT EXISTS ${table} (${definition}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  }
}

export async function state(conn, resume = false) {
  const [rows] = await conn.query("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()");
  const has = name => rows.some(row => row.name === name);
  if (has('schema_migrations')) {
    const [[{version}]] = await conn.query('SELECT MAX(version) version FROM schema_migrations');
    if (version === 2) {
      if (!Object.keys(definitions).every(has)) throw Error('Incomplete gallery schema');
      return 'ready';
    }
    if (version != null) throw Error('Unknown gallery version');
  }
  if (has('gallery_records')) return 'legacy';
  if (resume && has('schema_migrations')) return 'partial';
  if (Object.keys(definitions).some(has)) throw Error('Incomplete initialization, inspect schema before retry');
  return 'empty';
}

export async function locked(pool, fn) {
  const conn = await pool.getConnection();
  const lock = "LEFT(CONCAT('eysnter:',DATABASE()),64)";
  try {
    const [[{ok}]] = await conn.query(`SELECT GET_LOCK(${lock},15) ok`);
    if (!ok) throw Error('Another migration is active');
    try { return await fn(conn); }
    finally { await conn.query(`SELECT RELEASE_LOCK(${lock})`); }
  } finally { conn.release(); }
}

export async function ensureSchema(pool) {
  if (await state(pool) === 'ready') return;
  await locked(pool, async conn => {
    const status = await state(conn);
    if (status === 'ready') return;
    if (status === 'legacy') throw Error('Existing gallery_records requires npm run mysql:migrate');
    await install(conn);
    await conn.query('INSERT INTO schema_migrations(version) VALUES (2)');
  });
}
