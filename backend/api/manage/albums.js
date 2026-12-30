import { manageAlbums } from '../../utils/galleryAlbumService.js';
export function onRequest(context) { return manageAlbums(context); }
