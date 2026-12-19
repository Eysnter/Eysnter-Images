import { ProxyAgent } from 'undici';

export function telegramDispatcher(address) {
    if (!address) return undefined;
    const url = new URL(address);
    if (!['http:', 'https:'].includes(url.protocol)) throw Error('Invalid TELEGRAM_HTTPS_PROXY protocol');
    return new ProxyAgent(url.href);
}
