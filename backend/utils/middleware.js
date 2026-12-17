import { checkDatabaseConfig as checkDbConfig } from './databaseAdapter.js';

export async function checkDatabaseConfig(context) {
  var env = context.env;

  var dbConfig = checkDbConfig(env);

  if (!dbConfig.configured) {
    return new Response(
      JSON.stringify({
        success: false,
        code: "DATABASE_BINDING_ERROR",
        error: "图库数据库未连接 / Database unavailable",
        message: env.img_url
          ? "img_url 必须绑定原有的 KV 命名空间。R2 存储桶请绑定到 img_r2。"
          : "请绑定原有的 KV 命名空间 (img_url) 或 D1 数据库 (img_d1)。"
      }),
      {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store"
        }
      }
    );
  }

  // 继续执行
  return await context.next();
}