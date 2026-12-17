import { checkDatabaseConfig } from './databaseAdapter.js';

// Workers KV does not offer an atomic increment. Serialize allocations in one
// SQLite-backed object per deployment. Node and D1 use the same SQL directly.
export class ImageSequence {
    constructor(ctx) {
        this.sql = ctx.storage.sql;
        this.sql.exec("CREATE TABLE IF NOT EXISTS numbers (key TEXT PRIMARY KEY, value INTEGER NOT NULL)");
    }
    async fetch(request) {
        const { key, until } = await request.json();
        const rows = this.sql.exec(statement('numbers', until), key, until || 1).toArray();
        if (until) this.sql.exec("DELETE FROM numbers WHERE key != 'image-sequence' AND value < ?", Date.now());
        return Response.json(rows[0]?.value ?? null);
    }
}

function statement(table, lease) {
    return `INSERT INTO ${table}(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=` +
        (lease ? "excluded.value WHERE CAST(value AS INTEGER) < unixepoch()*1000" : "CAST(value AS INTEGER)+1") +
        " RETURNING value";
}

export async function allocate(env, key = 'image-sequence', until = 0) {
    if (typeof env.allocateImage === 'function') return env.allocateImage(key, until);
    if (checkDatabaseConfig(env).usingD1) {
        const db = env.img_d1;
        if (until) await db.prepare("DELETE FROM other_data WHERE key GLOB 'upload-lease:*' AND CAST(value AS INTEGER) < unixepoch()*1000").run();
        const row = await db.prepare(statement('other_data', until)).bind(key, String(until || 1)).first();
        return row?.value ?? null;
    }
    const binding = env.IMAGE_SEQUENCE;
    if (!binding) throw new Error('KV 自动命名需要 IMAGE_SEQUENCE 绑定，请使用项目的 wrangler.toml 部署');
    const response = await binding.get(binding.idFromName('gallery')).fetch('https://sequence/allocate', {
        method: 'POST', body: JSON.stringify({key, until})
    });
    if (!response.ok) throw new Error('图片编号分配失败');
    return response.json();
}
