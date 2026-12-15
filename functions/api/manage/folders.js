import { getDirectoryTree } from '../../utils/indexManager.js';
import { readFolders, saveFolders } from '../../utils/folderRegistry.js';

export async function onRequest(context) {
    const { request, env } = context;
    const error = (message, status) => Response.json({ error: message }, { status });
    if (request.method !== 'POST') return error('仅支持 POST', 405);
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) return error('请求格式有误', 415);
    const data = await request.json().catch(() => null);
    if (typeof data?.name !== 'string' || typeof data?.parent !== 'string') return error('请填写文件夹名称', 400);
    const name = data.name.trim();
    const parent = data.parent.replace(/\/$/, '');
    if (!/^[\p{L}\p{M}\p{N}_-][\p{L}\p{M}\p{N}_.-]{0,99}$/u.test(name) || name.includes('..')) {
        return error('请使用文字、数字、下划线或短横线，最多 100 个字符', 400);
    }
    const path = parent ? parent + '/' + name : name;
    if (new TextEncoder().encode(path).length > 768) return error('目录路径太长，请缩短名称', 400);
    let node = await getDirectoryTree(context);
    if (parent) {
        for (const part of parent.split('/')) {
            node = node.children.find(child => child.name === part);
            if (!node) return error('上级目录不存在，请刷新后重试', 404);
        }
    }
    if (node.children.some(child => child.name === name)) return error('当前目录下已有同名文件夹', 409);
    const paths = await readFolders(env);
    await saveFolders(env, [...paths, path]);
    return Response.json({ path }, { status: 201 });
}
