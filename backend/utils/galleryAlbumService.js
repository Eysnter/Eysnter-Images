import { getDatabase } from './databaseAdapter.js';
import { readAlbums, writeAlbums } from './galleryAlbumRegistry.js';
import { pictures, state, visibleNow, selectionStamp, serializeMutation, requireGalleryOwner, reply } from './galleryService.js';
import { galleryMetadata } from './galleryPreviews.js';
import { revision } from './galleryCache.js';
import { fetchSecurityConfig } from './sysConfig.js';

export async function manageAlbums(context) {
    const {request, env}=context;
    const denied=await requireGalleryOwner(env,request);
    if (denied) return denied;
    if (request.method==='GET') return reply({albums:await readAlbums(env)});
    if (request.method!=='POST') return reply({},405);
    if (request.headers.get('content-type')?.split(';')[0]!=='application/json') return reply({},415);
    let body;
    try { body=await request.json(); } catch { return reply({},400); }
    if (!body || typeof body!=='object' || Array.isArray(body)) return reply({},400);
    return serializeMutation(env,async()=>{
        const albums=await readAlbums(env);
        const previous=body.id==null ? null : albums.find(album=>album.id===body.id);
        if (body.id!=null && !previous) return reply({error:'相册不存在'},404);
        if (body.action==='delete') {
            if (!previous) return reply({},400);
            await writeAlbums(env,albums.filter(album=>album!==previous));
            return reply({deleted:true});
        }
        if (body.action!=='save' || typeof body.title!=='string' || !body.title.trim() || body.title.trim().length>100 ||
            typeof body.description!=='string' || body.description.length>500 || typeof body.public!=='boolean' ||
            !Array.isArray(body.items) || body.items.length>1000 || body.items.some(name=>typeof name!=='string' || !name || name.length>1024) ||
            (body.cover!=null && typeof body.cover!=='string')) return reply({error:'相册参数无效'},400);
        if (!previous && albums.length>=100) return reply({error:'最多可创建100个相册'},400);
        const names=[...new Set(body.items)];
        const cover=body.cover || '';
        if (cover && !names.includes(cover)) return reply({error:'封面必须属于相册'},400);
        const available=new Map((await pictures(context,true)).map(file=>[file.name,file]));
        const oldItems=new Map((previous?.items||[]).map(item=>[item.name,item.stamp]));
        const items=[];
        for (const name of names) {
            // An unchanged reference keeps its original generation, even if the path is reused.
            if (oldItems.has(name)) {items.push({name,stamp:oldItems.get(name)});continue;}
            const stamp=selectionStamp(available.get(name));
            if (stamp===null) return reply({error:'图片不存在或当前不可选'},400);
            const record=await getDatabase(env).getWithMetadata(name);
            if (String(record?.metadata?.TimeStamp)!==stamp) return reply({error:'图片已变化，请刷新后重试'},409);
            items.push({name,stamp});
        }
        const album={id:previous?.id||crypto.randomUUID(),title:body.title.trim(),description:body.description.trim(),
            public:body.public,items,cover,updatedAt:Date.now()};
        const updated=previous?albums.map(item=>item===previous?album:item):[...albums,album];
        try {await writeAlbums(env,updated);} catch(err) {
            if (err instanceof RangeError) return reply({error:err.message},400);
            throw err;
        }
        return reply({album});
    });
}

function recordEligible(metadata,access) {
    return !!metadata && metadata.ListType!=='Block' &&
        (metadata.Label!=='adult'||metadata.ListType==='White') &&
        (!metadata.ExpiresAt||Number(metadata.ExpiresAt)>Date.now()) &&
        (!access?.whiteListMode||metadata.ListType==='White');
}

export async function publicAlbums(context) {
    const {request,env}=context;
    if (request.method!=='GET') return reply({},405);
    const url=new URL(request.url);
    const id=url.searchParams.get('id');
    const registry=await readAlbums(env);
    const albums=registry.filter(album=>album.public===true&&(!id||id===album.id));
    if (id&&!albums.length) return reply({},404);
    if (!albums.length) return reply({albums:[]});
    const current=await state(env);
    // Album media requires the same versioned authorization as gallery previews.
    const visible=current.config.mode==='unset'||current.config.mode==='off' ? [] : await visibleNow(env,await pictures(context),current);
    const visibleNames=new Set(visible.map(file=>file.name));
    const {access}=await fetchSecurityConfig(env);
    const db=getDatabase(env);
    const names=[...new Set(albums.flatMap(album=>album.items.map(item=>item.name)).filter(name=>visibleNames.has(name)))];
    const records=new Map();
    // Bound parallel lookups; a stale index cannot leak a revoked file or replacement.
    for (let start=0;start<names.length;start+=32) {
        await Promise.all(names.slice(start,start+32).map(async name=>{
            const metadata=(await db.getWithMetadata(name))?.metadata;
            if (recordEligible(metadata,access)) records.set(name,{name,metadata});
        }));
    }
    const latest=await state(env);
    const latestSecurity=await fetchSecurityConfig(env);
    // Refuse a read racing with publication, moderation or album edits.
    async function unchanged(next, security) {
        return JSON.stringify(current.config)===JSON.stringify(next.config) &&
            JSON.stringify([...current.favorites])===JSON.stringify([...next.favorites]) &&
            JSON.stringify(access)===JSON.stringify(security.access) &&
            JSON.stringify(registry)===JSON.stringify(await readAlbums(env));
    }
    if (!(await unchanged(latest,latestSecurity))) return reply({},409);
    const currentVisible=new Map((await visibleNow(env,[...records.values()],latest)).map(file=>[file.name,file]));
    const filtered=album=>album.items.map(item=>{
        const file=currentVisible.get(item.name);
        return file&&item.stamp===selectionStamp(file)?file:null;
    }).filter(Boolean);
    async function publicFile(file) {
        if (!file) return null;
        const metadata=galleryMetadata(file.metadata,env.thumbnail);
        const token=await revision(file.name,file.metadata);
        metadata.GalleryRevision=token;
        if (metadata.Preview) metadata.Preview.revision=token;
        return {name:file.name,metadata};
    }
    async function summary(album,files) {
        return {id:album.id,title:album.title,description:album.description,count:files.length,
            cover:await publicFile(files.find(file=>file.name===album.cover)||files[0])};
    }
    if (id) {
        const album=albums[0],files=filtered(album);
        const start=Math.max(0,parseInt(url.searchParams.get('start'),10)||0);
        const count=Math.max(1,Math.min(100,parseInt(url.searchParams.get('count'),10)||100));
        const data={album:await summary(album,files),totalCount:files.length,
            files:await Promise.all(files.slice(start,start+count).map(publicFile))};
        return await unchanged(await state(env),await fetchSecurityConfig(env)) ? reply(data) : reply({},409);
    }
    const data={albums:await Promise.all(albums.map(album=>summary(album,filtered(album))))};
    return await unchanged(await state(env),await fetchSecurityConfig(env)) ? reply(data) : reply({},409);
}
