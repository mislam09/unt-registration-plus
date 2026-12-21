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

// A name with a domain that public DNS can hold. An IP address ends in a number or a bracket.
const publicHost = /^(?!.*\.(?:example|internal|invalid|local|localhost|test)$).+\.[a-z][a-z0-9-]*$/

/** The API base of a release, which runs on other people's machines. It has no default. */
export function publicApiBase(value) {
  if (!publicHost.test(URL.parse(value ?? '')?.hostname ?? ''))
    throw new Error(
      'Set VITE_API_BASE to the public HTTPS address of the API, in the form https://HOST/api/v1',
    )
  return apiBase(value)
}
