import { afterEach, expect, it, vi } from 'vitest'
import { welcomeOnInstall } from './setup'

afterEach(() => vi.unstubAllGlobals())

it('opens the welcome page for a fresh install and for nothing else', () => {
  const create = vi.fn(async () => ({}))
  const listeners: ((details: { reason: string }) => void)[] = []
  vi.stubGlobal('chrome', {
    runtime: {
      getURL: (path: string) => 'chrome-extension://id/' + path,
      onInstalled: { addListener: (listener: (typeof listeners)[0]) => listeners.push(listener) },
    },
    tabs: { create },
  })
  welcomeOnInstall()
  expect(listeners).toHaveLength(1)
  for (const reason of ['update', 'chrome_update', 'shared_module_update']) listeners[0]({ reason })
  expect(create).not.toHaveBeenCalled()
  listeners[0]({ reason: 'install' })
  expect(create.mock.calls).toEqual([[{ url: 'chrome-extension://id/welcome.html' }]])
})
