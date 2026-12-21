import { expect, it } from 'vitest'
import { apiBase, publicApiBase } from './api-base.mjs'

it('accepts an HTTPS or loopback origin followed by exactly /api/v1', () => {
  expect(apiBase().href).toBe('http://127.0.0.1:8080/api/v1')
  for (const base of [
    'https://planner.example/api/v1',
    'https://planner.example:8443/api/v1',
    'http://127.0.0.1:8081/api/v1',
  ])
    expect(apiBase(base).href).toBe(base)
  for (const base of [
    'http://localhost:8081/api/v1',
    'http://planner.example/api/v1',
    'ftp://127.0.0.1/api/v1',
  ])
    expect(() => apiBase(base), base).toThrow('Use HTTPS or a loopback API')
  // Each of these would put other text between the origin and the routes, or is not written as the
  // browser writes it.
  for (const base of [
    'https://planner.example/api/v1?',
    'https://planner.example/api/v1#',
    'http://127.0.0.1:8081/api/v1?x=1',
    'http://127.0.0.1:8081/api/v1#x',
    'https://user:secret@planner.example/api/v1',
    'https://planner.example/api/v1/',
    'https://planner.example/api',
    'https://planner.example/api/v2',
    'https://Planner.example/api/v1',
    'https://planner.example:443/api/v1',
    ' https://planner.example/api/v1',
  ])
    expect(() => apiBase(base), base).toThrow('Invalid API base')
})

it('accepts only a public HTTPS host for a release', () => {
  for (const base of [
    'https://planner.mislam09.github.io/api/v1',
    'https://api.planner.mislam09.github.io:8443/api/v1',
    // Only whole labels are refused.
    'https://myexample.com/api/v1',
    'https://example.com.mislam09.github.io/api/v1',
    'https://lan.mislam09.github.io/api/v1',
  ])
    expect(publicApiBase(base).href).toBe(base)
  for (const base of [
    undefined,
    '',
    'http://127.0.0.1:8080/api/v1',
    'https://127.0.0.1/api/v1',
    'https://10.0.0.4/api/v1',
    'https://203.0.113.5/api/v1',
    'https://[::1]/api/v1',
    'https://localhost/api/v1',
    'https://planner.localhost/api/v1',
    'https://planner/api/v1',
    // Endings used on private networks.
    'https://planner.local/api/v1',
    'https://planner.internal/api/v1',
    'https://planner.intranet/api/v1',
    'https://planner.private/api/v1',
    'https://planner.corp/api/v1',
    'https://planner.home/api/v1',
    'https://planner.home.arpa/api/v1',
    'https://planner.lan/api/v1',
    // Names reserved for documentation and tests. The deployment settings template uses the first.
    'https://planner.example.com/api/v1',
    'https://example.com/api/v1',
    'https://example.net/api/v1',
    'https://planner.example.org/api/v1',
    'https://your-host.example/api/v1',
    'https://planner.test/api/v1',
    'https://planner.invalid/api/v1',
    // An empty label, and a root dot, which hides the last one.
    'https://planner..com/api/v1',
    'https://.planner.com/api/v1',
    'https://localhost./api/v1',
    'https://planner.mislam09.github.io./api/v1',
  ])
    expect(() => publicApiBase(base), base).toThrow('Set VITE_API_BASE to the public HTTPS address')
  // A public host still has to be written exactly as the bundles use it.
  expect(() => publicApiBase('http://planner.mislam09.github.io/api/v1')).toThrow('Use HTTPS')
  expect(() => publicApiBase('https://planner.mislam09.github.io/api/v1/')).toThrow('Invalid API base')
})
