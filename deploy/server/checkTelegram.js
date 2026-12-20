import { telegramDispatcher, telegramRoute } from './telegramProxy.js';

const url = 'https://api.telegram.org/';
try {
    const relay = telegramRoute(process.env)(url);
    const dispatcher = telegramDispatcher(process.env.TELEGRAM_HTTPS_PROXY);
    console.log('Telegram route:', relay ? 'HTTPS relay' : dispatcher ? 'CONNECT proxy' : 'direct');
    const response = await fetch(relay || url, {
        dispatcher, redirect: 'manual', signal: AbortSignal.timeout(10000),
    });
    console.log('HTTP', response.status, '(network only, bot not tested)');
    await response.body?.cancel();
    if (response.status >= 400) process.exitCode = 1;
} catch (error) {
    console.error('Telegram network/configuration check failed:', error.cause?.code || error.name);
    process.exitCode = 1;
}
