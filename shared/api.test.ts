// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { api } from './api'

afterEach(() => vi.unstubAllGlobals())
it('escapes inputs and omits credentials', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ items: [], hasMore: false }))
  vi.stubGlobal('fetch', fetch)
  await api.search('demo', { q: 'CS & Math', status: 'Open' }, 12, new AbortController().signal)
  expect(fetch.mock.calls[0][0]).toContain('q=CS+%26+Math')
  expect(fetch.mock.calls[0][1].credentials).toBe('omit')
})
it('distinguishes rate limits from empty results', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 429 })))
  await expect(api.grades('CSCE 1030')).rejects.toThrow('busy')
})
