/**
 * The extension's API base. It must be written exactly as the browser normalizes it, because requests
 * append their routes to it as text and the links to the website start from its origin.
 */
export function apiBase(value = 'http://127.0.0.1:8080/api/v1') {
  const url = new URL(value)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))
    throw new Error('Use HTTPS or a loopback API')
  if (value !== url.origin + '/api/v1') throw new Error('Invalid API base')
  return url
}

// Labels separated by single dots. The last one starts with a letter, unlike that of an IP address.
const domainName = /^([a-z0-9-]+\.)+[a-z][a-z0-9-]*$/
// Names that public DNS does not hold (RFC 6761, 6762 and 8375) or that documentation uses (RFC 2606).
const reservedName =
  /(^|\.)(corp|example(\.(com|net|org))?|home|home\.arpa|internal|intranet|invalid|lan|local|localhost|private|test)$/

/** The API base of a release, which runs on other people's machines. It has no default. */
export function publicApiBase(value) {
  const host = URL.parse(value ?? '')?.hostname ?? ''
  if (!domainName.test(host) || reservedName.test(host))
    throw new Error(
      'Set VITE_API_BASE to the public HTTPS address of the API, in the form https://HOST/api/v1',
    )
  return apiBase(value)
}
