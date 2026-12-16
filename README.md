# Eysnter Images

个人图床与摄影相册，支持图片上传、文件夹管理、收藏、首页展示范围设置和 RSS。仓库包含后端和编译后的 Vue 前端，Cloudflare Workers、Node.js 和 Docker 均可在同一域名下提供页面和 API。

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

## 页面与接口

访问 `/` 打开相册，`/favorites` 查看收藏，`/add` 进入上传页，`/dashboard` 进入管理后台。上传与管理页面需要登录。前端通过同域请求访问 API。

前端源码独立维护。更新界面时，在前端项目执行 `npm ci` 和 `npm run build`，用新的构建结果整体替换本仓库的 `frontend-dist/`，连同删除的旧资源一起提交。保留 `index.html` 和各资源子目录，排除源码映射和预压缩副本。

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

Workers Builds 使用仓库根目录 `/`，构建命令留空，部署命令填 `npx wrangler deploy`。根目录的 `wrangler.toml` 会自动生成路由，打包 `deploy/worker/index.js`，并通过 `ASSETS` 提供 `frontend-dist/` 下的网页。

在根目录 `wrangler.toml` 中取消对应资源的注释并填写实际值。元数据使用 KV（img_url）或 D1（img_d1）二选一。新建 D1 时先执行 database/init.sql。使用 R2 时绑定存储桶 img_r2。若预打包只显示 `ASSETS`，仍需配置数据库和上传渠道。

公开访问前，在 Worker 的运行时密钥中设置 `AUTH_CODE`、`BASIC_USER` 和 `BASIC_PASS`，替换默认上传密码并为管理端设置独立密码。不要将密码提交到仓库。

- npm run build:worker 生成路由并执行本地 dry-run，不会发布。
- npm run deploy:worker 发布网页和后端接口。

## 许可

基于 CloudFlare-ImgBed 改造，保留上游 [MIT 许可证与版权声明](LICENSE)。
