import { S3Client, CopyObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';

export function objectKey(channel, id) {
    const parts = (channel.storagePath || '').trim().split('/').filter(Boolean);
    if (parts.some(s => s === '.' || s === '..' || /[\\?#]/.test(s))) throw new Error('存储路径无效');
    return [...parts, id].join('/');
}

export function updateObjectLinks(meta, id, channel = {}) {
    const prefix = channel.storagePath ?? meta.S3Prefix ?? '';
    const key = objectKey({storagePath: prefix}, id);
    const path = key.split('/').map(encodeURIComponent).join('/');
    const endpoint = new URL(meta.S3Endpoint);
    const bucket = meta.S3BucketName;
    const base = meta.S3PathStyle ? endpoint.origin + '/' + bucket
        : endpoint.protocol + '//' + bucket + '.' + endpoint.host;
    const cdn = (channel.cdnDomain ?? meta.S3CdnDomain ?? '').replace(/\/+$/, '');
    const suffix = channel.urlSuffix ?? meta.S3Suffix ?? '';
    meta.S3FileKey = key;
    meta.S3Location = base + '/' + path + suffix;
    if (prefix) meta.S3Prefix = prefix;
    if (suffix) meta.S3Suffix = suffix;
    if (cdn) {
        meta.S3CdnDomain = cdn;
        meta.S3CdnFileUrl = cdn + '/' + path + suffix;
    }
}

export async function copyObject(meta, id) {
    const client = new S3Client({
        region: meta.S3Region || 'auto', endpoint: meta.S3Endpoint,
        credentials: { accessKeyId: meta.S3AccessKeyId, secretAccessKey: meta.S3SecretAccessKey },
        forcePathStyle: !!meta.S3PathStyle
    });
    const Bucket = meta.S3BucketName;
    const Key = meta.S3FileKey;
    if (meta.S3CdnFileUrl && !meta.S3CdnDomain && meta.S3CdnFileUrl.endsWith('/' + Key)) {
        meta.S3CdnDomain = meta.S3CdnFileUrl.slice(0, -Key.length - 1);
    }
    updateObjectLinks(meta, id);
    await client.send(new CopyObjectCommand({
        Bucket, Key: meta.S3FileKey,
        CopySource: '/' + Bucket + '/' + Key.split('/').map(encodeURIComponent).join('/')
    }));
    return () => client.send(new DeleteObjectCommand({Bucket, Key}));
}

// Independent EdgeOne KV namespaces cannot reserve names across regions.
// On COS let the storage service reject a conflicting write before replacement.
export function guardCosWrite(client, channel, env) {
    if (typeof env.allocateImage !== 'function' ||
        !/^cos[.-].*\.myqcloud\.com$/i.test(new URL(channel.endpoint).hostname)) return;
    client.middlewareStack.add(next => async args => {
        args.request.headers['x-cos-forbid-overwrite'] = 'true';
        return next(args);
    }, { step: 'build', name: 'guardCosWrite' });
}
