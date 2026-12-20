import test from 'node:test';
import assert from 'node:assert/strict';
import { telegramRoute } from '../deploy/server/telegramProxy.js';

test('relay preserves API and file paths without affecting unrelated hosts', async () => {
    const route = telegramRoute({ TELEGRAM_API_ORIGIN: 'https://relay.example/' });
    for (const path of ['/botTEST/sendDocument','/botTEST/getFile?file_id=x','/file/botTEST/p.png']) {
        const req = new Request('https://api.telegram.org' + path, {method:'POST', body:'image'});
        const result = route(req);
        assert.equal(result.url, 'https://relay.example' + path);
        assert.equal(result.redirect, 'error');
        assert.equal(await result.text(), 'image');
    }
    assert.equal(route('https://api.telegram.org.example/'), undefined);
    assert.equal(telegramRoute({})('https://api.telegram.org/'), undefined);
});
test('invalid routes fail closed without exposing credentials', () => {
    for (const value of ['http://relay.example','https://user:secret@relay.example','https://relay.example/path','invalid']) {
        assert.throws(() => telegramRoute({ TELEGRAM_API_ORIGIN:value }), {message:'Invalid TELEGRAM_API_ORIGIN'});
    }
});

import { TelegramAPI } from '../backend/utils/storage/telegramAPI.js';

test('multipart upload uses relay and reports network errors without leaking the token', async t => {
    const route = telegramRoute({ TELEGRAM_API_ORIGIN:'https://relay.example' });
    const api = new TelegramAPI('TEST');
    t.mock.method(globalThis,'fetch',async (input,init)=>{
        const req = route(input,init);
        const data = await req.formData();
        assert.equal(data.get('chat_id'),'123');
        assert.equal(data.get('document').size,3);
        throw new TypeError('fetch failed TEST',{cause:{code:'ETIMEDOUT'}});
    });
    await assert.rejects(api.sendFile(new File(['abc'],'a.png'),'123','sendDocument','document'),
        error=>error.telegramMessage?.includes('超时') && !error.message.includes('TEST'));
});
