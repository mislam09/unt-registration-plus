import { afterEach, expect, it, vi } from 'vitest'
import type { UserConfig } from 'vite'

afterEach(() => vi.unstubAllEnvs())

async function devServer(port?: string) {
  vi.resetModules()
  vi.stubEnv('API_PORT', port)
  return ((await import('../../vite.config')).default as UserConfig).server!
}

it('proxies the API to port 8080 unless API_PORT names another', async () => {
  expect((await devServer()).proxy).toEqual({ '/api': 'http://127.0.0.1:8080' })
  expect((await devServer('')).proxy).toEqual({ '/api': 'http://127.0.0.1:8080' })
  expect((await devServer('18201')).proxy).toEqual({ '/api': 'http://127.0.0.1:18201' })
})

it('fails on a port that is taken instead of moving to another one', async () => {
  expect(await devServer()).toMatchObject({ host: '127.0.0.1', port: 5173, strictPort: true })
})

it('rejects an API_PORT that is not a port number', async () => {
  for (const port of ['80a', 'localhost:8080', '0', '65536', '-1'])
    await expect(devServer(port)).rejects.toThrow('API_PORT must be a port number from 1 to 65535')
})
