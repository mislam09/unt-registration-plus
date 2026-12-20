/**
 * The extension's API base. It must be written exactly as the browser normalizes it, so the bundles
 * and the host permission hold the same origin and requests append routes to exactly `/api/v1`.
 */
export function apiBase(value = 'http://127.0.0.1:8080/api/v1') {
  const url = new URL(value)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))
    throw new Error('Use HTTPS or a loopback API')
  if (value !== url.origin + '/api/v1') throw new Error('Invalid API base')
  return url
}
