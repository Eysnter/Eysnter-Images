import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { thumbnail } from '../deploy/server/thumbnail.js';
import { TelegramAPI } from '../backend/utils/storage/telegramAPI.js';

test('dynamic previews coalesce, resize, cache and invalidate on replacement', async () => {
    const image = await sharp({create:{width:1200,height:900,channels:3,background:'blue'}}).jpeg().toBuffer();
    let reads = 0;
    const load = () => { reads++; return new Response(image); };
    const get = (TimeStamp = 1) => thumbnail('test', {TimeStamp}, 800, load);
    const [a,b] = await Promise.all([get(), get()]);
    assert.equal(a.headers.get('content-type'), 'image/webp');
    assert.equal((await sharp(Buffer.from(await b.arrayBuffer())).metadata()).width, 800);
    await get();
    assert.equal(reads, 1);
    await get(2);
    assert.equal(reads, 2);
});

test('Telegram normalizes HTTPS and distinguishes image rejection from credentials', async t => {
    const api = new TelegramAPI('dummy', 'https://example.org/');
    assert.equal(api.baseURL, 'https://example.org/botdummy');
    const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({description:'PHOTO_INVALID_DIMENSIONS'}, {status:400}));
    const send = () => api.sendFile(new Blob(['x']), '1', 'sendPhoto','photo');
    await assert.rejects(send(), {photoRejected:true});
    mock.mock.mockImplementation(async () => Response.json({}, {status:401}));
    await assert.rejects(send(), {photoRejected:false});
});
