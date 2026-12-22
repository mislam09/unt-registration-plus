import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function site(base?: string) {
  vi.resetModules()
  if (base) vi.stubEnv('VITE_API_BASE', base)
  return import('./site')
}

it('keeps the website on its own host, also beside an extension that may message it', async () => {
  vi.stubGlobal('chrome', undefined)
  const plain = await site('https://planner.example/api/v1')
  expect(plain.apiRoot).toBe('/api/v1')
  expect(plain.pages).toMatchObject({ home: '/', gradeData: '/legal#grade-data' })
  vi.stubGlobal('chrome', { runtime: {} })
  expect((await site()).pages.privacy).toBe('/privacy')
})

it('takes every address in the extension from the API base it was built with', async () => {
  vi.stubGlobal('chrome', { runtime: { id: 'extension-id' } })
  const { apiRoot, pages } = await site('https://planner.example:8443/api/v1')
  expect(apiRoot).toBe('https://planner.example:8443/api/v1')
  expect(pages).toEqual({
    home: 'https://planner.example:8443/',
    planner: 'https://planner.example:8443/planner',
    privacy: 'https://planner.example:8443/privacy',
    legal: 'https://planner.example:8443/legal',
    gradeData: 'https://planner.example:8443/legal#grade-data',
    support: 'https://planner.example:8443/support',
    update: 'https://planner.example:8443/support#update',
  })
})

it('uses the local service unless a build names another', async () => {
  vi.stubGlobal('chrome', { runtime: { id: 'extension-id' } })
  expect((await site()).apiRoot).toBe('http://127.0.0.1:8080/api/v1')
})
