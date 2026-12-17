import { handler } from '../../deploy/edgeone/generated.js';

export function onRequest(context) {
  return handler(context);
}
