import { manage } from '../../utils/galleryService.js';

export function onRequest(context) {
    return manage(context);
}
