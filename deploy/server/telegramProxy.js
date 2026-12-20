import { ProxyAgent } from 'undici';

export function telegramDispatcher(address) {
    if (!address) return undefined;
    const url = new URL(address);
    if (!['http:', 'https:'].includes(url.protocol)) throw Error('Invalid TELEGRAM_HTTPS_PROXY protocol');
    return new ProxyAgent(url.href);
}

export function telegramRoute({ TELEGRAM_API_ORIGIN, TELEGRAM_HTTPS_PROXY }) {
    if (!TELEGRAM_API_ORIGIN) return () => undefined;
    if (TELEGRAM_HTTPS_PROXY) throw Error('Choose only one Telegram route');
    const origin = URL.parse(TELEGRAM_API_ORIGIN);
    if (!origin || origin.protocol !== 'https:' || origin.username || origin.password ||
        origin.pathname !== '/' || origin.search || origin.hash) {
        throw Error('Invalid TELEGRAM_API_ORIGIN');
    }
    return (input, init) => {
        const url = URL.parse(input instanceof Request ? input.url : input);
        if (url?.origin !== 'https://api.telegram.org') return;
        const request = new Request(input, init);
        const target = origin.origin + url.pathname + url.search;
        return new Request(target, {
            method: request.method, headers: request.headers, body: request.body,
            signal: request.signal, duplex: 'half', redirect: 'error',
        });
    };
}
