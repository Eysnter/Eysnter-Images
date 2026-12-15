# Eysnter Images

个人图床与摄影相册的后端服务。提供登录、文件上传与读取、文件夹管理、收藏、首页展示范围和 RSS 接口。此仓库只包含后端，前端可独立构建并通过同域反向代理接入。

## 本地运行

使用 Node.js 24，在仓库根目录执行

```sh
npm ci
npm test
npm start
```

默认监听 http://127.0.0.1:8080 。访问 /api/auth/sessionCheck 检查服务状态。首次启动自动初始化 SQLite，图片保存在本地磁盘。升级前请备份整个 data 目录。

> 新安装的上传密码默认为 **admin**。未设置独立管理员时，上传用户也有管理权限。请在对公网开放前设置下列三个环境变量，并使用不同的强密码。已有数据库中的认证设置优先。请勿将密码或数据目录提交至 Git。

| 环境变量 | 用途 |
| --- | --- |
| AUTH_CODE | 上传密码 |
| BASIC_USER、BASIC_PASS | 独立管理员账号与密码 |
| HOST、PORT | Node 服务监听地址与端口 |
| DATA_DIR | 本地数据目录，默认 data |

## 前端接入

推荐同域部署。将 /api/、/upload、/file/、/dav/ 和 /random 转发到后端，保留请求路径和 Cookie。上传页面可使用 /add，避免与 POST /upload 冲突。Node 模式也可以将单独构建的前端放入根目录 frontend-dist 后重启。

| 接口 | 用途 |
| --- | --- |
| POST /api/auth/login | 提交 JSON 字段 authCode，登录后保留会话 Cookie |
| POST /upload?uploadChannel=cfr2 | 使用 multipart/form-data 的 file 字段上传到本地存储或 R2 |
| GET /api/public/gallery | 查询公开相册 |
| GET /api/manage/list | 管理端文件列表 |
| GET 或 POST /api/manage/gallery | 管理首页范围和收藏 |
| POST /api/manage/folders | 创建文件夹 |

## Docker

先在主机设置认证环境变量，再创建容器。公网访问建议使用 HTTPS 反向代理。

```sh
docker build -t eysnter-images .
docker run -d --name eysnter-images -p 127.0.0.1:8080:8080 -v eysnter-data:/app/data -e AUTH_CODE -e BASIC_USER -e BASIC_PASS eysnter-images
```

## Cloudflare Workers

Workers Builds 使用仓库根目录 `/`，构建命令留空，部署命令填 `npx wrangler deploy`。根目录的 `wrangler.toml` 会自动生成路由并打包 `deploy/worker/index.js`。

在根目录 `wrangler.toml` 中取消对应资源的注释并填写实际值。元数据使用 KV（img_url）或 D1（img_d1）二选一。新建 D1 时先执行 database/init.sql。使用 R2 时绑定存储桶 img_r2。预打包显示 `No bindings found` 时尚未配置资源，打包通过不代表上传可用。

公开访问前，在 Worker 的运行时密钥中设置 `AUTH_CODE`、`BASIC_USER` 和 `BASIC_PASS`，替换默认上传密码并为管理端设置独立密码。不要将密码提交到仓库。

- npm run build:worker 生成路由并执行本地 dry-run，不会发布。
- npm run deploy:worker 实际发布后端。此配置不包含前端静态资源。

## 许可

基于 CloudFlare-ImgBed 改造，保留上游 [MIT 许可证与版权声明](LICENSE)。
