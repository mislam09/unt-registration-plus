import { expect, it } from 'vitest'
import { apiBase } from './api-base.mjs'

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
  // Each of these would put other text between the origin and the routes, or differ from the origin
  // in the host permission.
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
