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

在根目录 `wrangler.toml` 中取消对应资源的注释并填写实际值。元数据使用 KV（img_url）或 D1（img_d1）二选一。新建 D1 时先执行 database/init.sql。使用 R2 时绑定存储桶 img_r2。预打包应列出 `ASSETS` 和 `IMAGE_SEQUENCE`。两者都不代替数据库和上传渠道。

公开访问前，在 Worker 的运行时密钥中设置 `AUTH_CODE`、`BASIC_USER` 和 `BASIC_PASS`，替换默认上传密码并为管理端设置独立密码。不要将密码提交到仓库。

- npm run build:worker 生成路由并执行本地 dry-run，不会发布。
- npm run deploy:worker 发布网页和后端接口。

## 许可

基于 CloudFlare-ImgBed 改造，保留上游 [MIT 许可证与版权声明](LICENSE)。

## 图片命名与管理

默认命名会保留含汉字的图片名（含中英混排），清理路径中的特殊字符。同一目录重名时添加 `_2`、`_3`。其他图片和含常见乱码标记的图片从 `00001` 开始全站递增，超过五位后自然扩展。序号按请求分配，失败或删除的编号不回收。非图片以及主动选择原名、时间戳或短链的上传仍按所选规则处理。

Node.js 与 D1 使用数据库计数。Workers KV 部署通过 `wrangler.toml` 中的 `IMAGE_SEQUENCE` 和对应迁移串行分配序号，请保留绑定和迁移。已有文件不会批量修改。在文件详情中编辑文件名并保存会更新图床路径和收藏，旧链接会失效。对象存储改名需要读取、复制和删除权限。

## 文件夹预览

- 在管理端的卡片或列表中，点击文件夹旁的「预览」开关。默认关闭。开启后用当前目录中最新的可用图片做封面，不取子目录图片。空目录和加载失败时显示文件夹图标。开关保存在服务端，多个设备共用。
- 在「首页展示」展开「不在首页预览的文件夹」，勾选目录并保存。排除规则适用于全部、指定目录和收藏模式，包含子目录，同时影响 RSS。排除目录不影响后台封面、独立公开浏览和已分享的文件直链。

## 接入对象存储

在「设置 → 上传设置」选择「腾讯云 COS」或「阿里云 OSS」，填写授权凭据、存储桶和地域。两个入口使用 S3 兼容接口。在上传页选择 S3 和对应渠道名。建议使用独立子账号并仅授权目标桶，切勿把凭据提交到仓库。

- [腾讯云 COS](https://cloud.tencent.com/document/product/436/41284) 使用 SecretId、SecretKey、完整桶名和地域，例如 `ap-guangzhou`。桶名不含 APPID 时另填 AppID。
- [阿里云 OSS](https://help.aliyun.com/zh/oss/developer-reference/use-aws-sdks-to-access-oss) 使用 AccessKey ID、AccessKey Secret、桶名和地域，例如 `cn-hangzhou`。填入 `oss-cn-hangzhou` 也会自动转换。
- 存储路径只作为桶内对象前缀。自定义域名用于生成可公开读取的外链，网址后缀以 `?` 开头。私有桶可留空自定义域名，通过图床链接访问。
