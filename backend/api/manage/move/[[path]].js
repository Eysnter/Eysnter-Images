import { remapSelection } from '../../../utils/galleryService.js';
import { histogramIdentity,removeHistogram } from '../../../utils/galleryHistogram.js';
import { remapFolder } from '../../../utils/folderRegistry.js';
import { copyObject } from '../../../utils/storage/s3Keys.js';
import { purgeCFCache, purgeRandomFileListCache, purgePublicFileListCache } from "../../../utils/purgeCache";
import { moveFileInIndex, batchMoveFilesInIndex } from "../../../utils/indexManager.js";
import { getDatabase } from '../../../utils/databaseAdapter.js';
import { sanitizeUploadFolder } from "../../../upload/uploadTools.js";
import { WebDAVAPI } from "../../../utils/storage/webdavAPI.js";
import { resolveWebDAVConfig } from "../../../utils/webdavConfig.js";

export async function onRequest(context) {
    const { request, env, params, waitUntil } = context;

    const url = new URL(request.url);

    // 读取目标文件夹，并进行路径安全处理
    const rawDist = url.searchParams.get('dist') || '';
    const dist = sanitizeUploadFolder(rawDist);

    // 读取folder参数，判断是否为文件夹移动请求
    const folder = url.searchParams.get('folder');
    if (folder === 'true') {
        try {
            params.path = decodeURIComponent(params.path);
            // 使用队列存储需要处理的文件夹
            const source = params.path.split(',').join('/').replace(/\/$/, '');
            if (!source) return new Response('Invalid folder', {status:400});
            const target = [dist, source.split('/').pop()].filter(Boolean).join('/');
            if (target === source || target.startsWith(source + '/')) return new Response('Invalid destination', {status:400});
            const folderQueue = [{
                path: source,
                dist: dist
            }];

            const processedFiles = [];
            const failedFiles = [];

            while (folderQueue.length > 0) {
                const currentFolder = folderQueue.shift();
                const curFolderName = currentFolder.path.split('/').pop();

                // 获取指定目录下的所有文件
                const listUrl = new URL(`${url.origin}/api/manage/list?count=-1&dir=${currentFolder.path}`);
                const listRequest = new Request(listUrl, {
                    headers: request.headers,
                });
                const listResponse = await fetch(listRequest);
                const listData = await listResponse.json();

                const files = listData.files;
                const folderDist = currentFolder.dist === '' ? curFolderName : `${currentFolder.dist}/${curFolderName}`;

                // 处理当前文件夹下的所有文件
                for (const file of files) {
                    const fileId = file.name;
                    const fileName = file.name.split('/').pop();
                    const newFileId = `${folderDist}/${fileName}`;
                    const cdnUrl = `https://${url.hostname}/file/${fileId}`;

                    const success = await moveFile(env, fileId, newFileId, cdnUrl, url);
                    if (success) {
                        processedFiles.push({ fileId: fileId, newFileId: newFileId });
                    } else {
                        failedFiles.push(fileId);
                    }
                }

                // 将子文件夹添加到队列
                const directories = listData.directories;
                for (const dir of directories) {
                    folderQueue.push({
                        path: dir,
                        dist: folderDist
                    });
                }
            }

            // 批量从索引中删除文件，添加新文件
            if (processedFiles.length > 0) {
                waitUntil(batchMoveFilesInIndex(context, processedFiles.map(file => {
                    return {
                        originalFileId: file.fileId,
                        newFileId: file.newFileId,
                    };
                })));
            }

            // 返回处理结果
            if (!failedFiles.length) await remapFolder(env, source, target);
            return new Response(JSON.stringify({
                success: true,
                processed: processedFiles,
                failed: failedFiles
            }));

        } catch (e) {
            return new Response(JSON.stringify({
                success: false,
                error: e.message
            }), { status: 400 });
        }
    }

    // 单个文件移动处理
    try {
        // 解码params.path
        params.path = decodeURIComponent(params.path);
        const fileId = params.path.split(',').join('/');
        const fileKey = fileId.split('/').pop();
        const newFileId = dist === '' ? fileKey : `${dist}/${fileKey}`;
        const cdnUrl = `https://${url.hostname}/file/${fileId}`;

        const success = await moveFile(env, fileId, newFileId, cdnUrl, url);
        if (!success) {
            throw new Error('Move file failed');
        } else {
            // 从索引中删除旧文件，并添加新文件
            waitUntil(moveFileInIndex(context, fileId, newFileId));
        }

        return new Response(JSON.stringify({
            success: true,
            fileId: fileId,
            newFileId: newFileId
        }));
    } catch (e) {
        return new Response(JSON.stringify({
            success: false,
            error: e.message
        }), { status: 400 });
    }
}

// 移动单个文件的核心函数
async function moveFile(env, fileId, newFileId, cdnUrl, url) {
    try {
        const db = getDatabase(env);

        // 读取图片信息
        const img = await db.getWithMetadata(fileId);
        if (!img?.metadata || (await db.getWithMetadata(newFileId))?.metadata) return false;
        const oldHistogramMetadata={...img.metadata};

        // 如果是R2渠道的图片，需要移动R2中对应的图片
        let removeSource;
        if (img.metadata?.Channel === 'CloudflareR2') {
            const R2DataBase = env.img_r2;

            // 获取原文件内容
            const object = await R2DataBase.get(fileId);
            if (!object) {
                throw new Error('R2 Object Not Found');
            }

            // 复制到新位置
            await R2DataBase.put(newFileId, object.body);

            // 删除旧文件
            removeSource = () => R2DataBase.delete(fileId);
        }

        // S3 渠道的图片，需要移动S3中对应的图片
        if (img.metadata?.Channel === 'S3') {
            removeSource = await copyObject(img.metadata, newFileId);
        }

        // WebDAV 渠道的图片，需要移动 WebDAV 中对应的文件
        if (img.metadata?.Channel === 'WebDAV') {
            const { success, error, webdavConfig } = await moveWebDAVFile(env, img, newFileId);
            if (!success) {
                throw new Error(error || 'WebDAV Move Failed');
            }
            img.metadata.WebDAVFilePath = newFileId;
            if (img.metadata.WebDAVPublicBaseUrl || img.metadata.WebDAVPublicUrl || webdavConfig?.publicUrl) {
                const webdavAPI = new WebDAVAPI(webdavConfig || { baseUrl: img.metadata.WebDAVBaseUrl });
                const publicBaseUrl = img.metadata.WebDAVPublicBaseUrl
                    || webdavConfig?.publicUrl
                    || img.metadata.WebDAVPublicUrl.slice(0, img.metadata.WebDAVPublicUrl.length - fileId.split('/').map(encodeURIComponent).join('/').length);
                img.metadata.WebDAVPublicBaseUrl = publicBaseUrl;
                img.metadata.WebDAVPublicUrl = webdavAPI.buildPublicUrl(newFileId, publicBaseUrl);
            }
        }

        // 旧版 Telegram 渠道和 Telegraph 渠道不支持移动
        if (img.metadata?.Channel === 'Telegram' || img.metadata?.Channel === undefined) {
            throw new Error('Unsupported Channel');
        }

        // 更新文件夹信息，根目录为空，否则为 aaa/123/ 的格式
        const DirectoryPath = newFileId.split('/').slice(0, -1).join('/') === '' ? '' : newFileId.split('/').slice(0, -1).join('/') + '/';
        img.metadata.Directory = DirectoryPath;

        // 更新KV存储
        await db.put(newFileId, img.value, { metadata: img.metadata });
        const favoritesKey = 'manage@gallery@hearts';
        const favorites = JSON.parse(await db.get(favoritesKey) || '[]');
        if (favorites.includes(fileId)) {
            await db.put(favoritesKey, JSON.stringify(favorites.map(id => id === fileId ? newFileId : id)));
        }
        await db.delete(fileId);
        if(histogramIdentity(fileId,oldHistogramMetadata)!==histogramIdentity(newFileId,img.metadata)) await removeHistogram(db,fileId,oldHistogramMetadata);
        await remapSelection(env, fileId, newFileId);
        if (removeSource) await removeSource().catch(err => console.error('删除原对象失败', err.message));

        // 清除CDN缓存
        await purgeCFCache(env, cdnUrl);

        // 清除 api/randomFileList 等API缓存
        const normalizedFolder = fileId.split('/').slice(0, -1).join('/');
        const normalizedDist = newFileId.split('/').slice(0, -1).join('/');
        await purgeRandomFileListCache(url.origin, normalizedFolder, normalizedDist);
        await purgePublicFileListCache(url.origin, normalizedFolder, normalizedDist);

        return true;
    } catch (e) {
        console.error('Move file failed:', e);
        return false;
    }
}

async function moveWebDAVFile(env, img, newFileId) {
    const oldPath = img.metadata?.WebDAVFilePath;

    if (!oldPath) {
        return { success: false, error: 'WebDAV file missing required metadata for move' };
    }

    try {
        const webdavConfig = await resolveWebDAVConfig(env, img.metadata);
        if (!webdavConfig) {
            return { success: false, error: 'WebDAV channel config not found for move' };
        }

        const webdavAPI = new WebDAVAPI(webdavConfig);
        await webdavAPI.moveFile(oldPath, newFileId, true);
        return { success: true, newKey: newFileId, webdavConfig };
    } catch (error) {
        console.error("WebDAV Move Failed:", error);
        return { success: false, error: error.message };
    }
}
