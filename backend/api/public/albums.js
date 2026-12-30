import { publicAlbums } from '../../utils/galleryAlbumService.js';
export function onRequest(context) { return publicAlbums(context); }
