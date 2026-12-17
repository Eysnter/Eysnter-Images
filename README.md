# Eysnter Images

个人图床与摄影相册，支持图片上传、文件夹管理、收藏、首页展示范围设置和 RSS。仓库包含后端和编译后的 Vue 前端，腾讯云 EdgeOne Pages、Cloudflare Workers、Node.js 和 Docker 均可在同一域名下提供页面和 API。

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

## 腾讯云 EdgeOne Pages / Makers

在腾讯云导入 GitHub 仓库，生产分支选择 `main`，根目录选择 `./`，框架选择「其他」或「自定义」。已有项目可直接沿用。仓库的 [edgeone.json](edgeone.json) 指定 Node 22.11.0、安装命令 `npm ci --include=dev`、构建命令 `npm run build` 和输出目录 `public`。推送前请先选定以下一种数据来源。

### 沿用原站的照片和账号

1. 在项目的生产环境变量设置 `GALLERY_ORIGIN`，值为你自己控制的原图床 HTTPS 根地址，例如 `https://your-worker.example.com`。原地址需支持现有 API，不要指向腾讯云新站或计划切换到新站的自定义域名。登录、上传和管理请求都会转交给这个地址。
2. 在腾讯云 KV 存储中创建专用命名空间并绑定到项目，变量名为 `img_url`，用于暂存大图分段。设置生效后重新部署，在新域名使用原来的账号登录。两个站点的浏览器会话相互独立。
3. 这种方式由腾讯云分发网页、转发请求，旧站仍负责鉴权和持久化。不会搬迁历史数据，不能关闭旧后端。

### 腾讯云独立运行

1. 不设置 `GALLERY_ORIGIN`。绑定独立的 EdgeOne KV 命名空间，变量名为 `img_url`。它存储索引、设置、会话和分段。腾讯云与 Cloudflare 的同名命名空间互不相通，新库初始为空。
2. 在腾讯云的生产环境变量中设置上传密码 `AUTH_CODE`、管理员用户名 `BASIC_USER` 和独立管理密码 `BASIC_PASS`，重新部署。首次配置缺失时接口返回 503。已有库内密码优先。
3. 登录 `/dashboard`，在设置的上传渠道添加腾讯云 COS，填写桶名（含 APPID）、地域、SecretId 和 SecretKey，选择一个新的专用存储路径。也可以在控制台设置 `S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY`、`S3_BUCKET_NAME`、`S3_REGION` 和 `S3_ENDPOINT`（广州示例为 `https://cos.ap-guangzhou.myqcloud.com`）。密钥只在私有配置中填写。
4. 发布测试照片后，在管理端「首页展示」选择展示范围。确认 `/api/auth/sessionCheck` 返回 JSON、`/api/public/gallery` 出现已发布图片，并测试刷新 `/dashboard` 和原图链接。仅绑定旧 COS 桶不会自动导入旧索引。

构建会把编译后的网页复制到 `public/` 并生成边缘函数依赖。业务代码在 `backend/`，平台入口在 `edge-functions/`。不需要运行 SQLite、本地 HTTP 服务或 Wrangler。请保留前端上传组件中的分段逻辑。网页在腾讯云按 768 KiB 分段发送大图，其他客户端直接调用接口时仍受单次 1 MB 请求体限制。中断的临时分段会在后续上传时清理。独立模式的 KV 不具备跨地域原子递增能力，建议串行上传，遇到重名冲突请重试。COS 禁止覆盖保护取决于桶的版本控制设置。

参考腾讯云的 [构建配置](https://cloud.tencent.com/document/product/1552/127389)、[边缘函数](https://cloud.tencent.com/document/product/1552/127416) 和 [KV 存储](https://cloud.tencent.com/document/product/1552/127420)。

## Cloudflare Workers

Workers Builds 使用仓库根目录 `/`，构建命令留空，部署命令填 `npx wrangler deploy`。根目录的 `wrangler.toml` 会自动生成路由，打包 `deploy/worker/index.js`，并通过 `ASSETS` 提供 `frontend-dist/` 下的网页。

根目录 `wrangler.toml` 通过 keep_bindings 请求保留控制台已有的 KV、D1 和 R2 绑定，也可取消对应资源的注释并填写实际值。部署后请核对实际绑定。元数据使用 KV（img_url）或 D1（img_d1）二选一。新建 D1 时先执行 database/init.sql。使用 R2 时绑定存储桶 img_r2。预打包应列出 `ASSETS` 和 `IMAGE_SEQUENCE`。两者都不代替数据库和上传渠道。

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
