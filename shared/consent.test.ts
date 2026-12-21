import { afterEach, expect, it, vi } from 'vitest'
import { acceptNotice, noticeKey, noticeVersion, readConsent, subscribeConsent } from './consent'
import { listings } from './public'

type Changes = Record<string, { newValue?: unknown }>

afterEach(() => vi.unstubAllGlobals())

/** The parts of `chrome.storage.local` the notice uses, with the change events Chrome sends. */
function storage(initial: Record<string, unknown> = {}) {
  const data = { ...initial }
  const listeners = new Set<(changes: Changes) => void>()
  const local = {
    get: async (key: string) => (key in data ? { [key]: data[key] } : {}),
    set: async (values: Record<string, unknown>) => {
      Object.assign(data, values)
      const changes = Object.entries(values).map(([key, newValue]) => [key, { newValue }])
      for (const listener of listeners) listener(Object.fromEntries(changes))
    },
    remove: async (key: string) => {
      delete data[key]
      for (const listener of listeners) listener({ [key]: {} })
    },
    onChanged: {
      addListener: (listener: (changes: Changes) => void) => listeners.add(listener),
      removeListener: (listener: (changes: Changes) => void) => listeners.delete(listener),
    },
  }
  vi.stubGlobal('chrome', { storage: { local } })
  return { data, local }
}

it('counts only an agreement to the current notice', async () => {
  storage()
  expect(await readConsent()).toBe(false)
  storage({ [noticeKey]: { version: noticeVersion } })
  expect(await readConsent()).toBe(true)
  for (const other of [{ version: noticeVersion - 1 }, { version: noticeVersion + 1 }, {}, true, null]) {
    storage({ [noticeKey]: other })
    expect(await readConsent(), JSON.stringify(other)).toBe(false)
  }
})

it('records the agreed version where no reader takes it for a saved listing', async () => {
  const { data } = storage()
  await acceptNotice()
  expect(data).toEqual({ 'data-notice': { version: 1 } })
  expect(await readConsent()).toBe(true)
  expect(listings(data)).toEqual([])
})

it('stays off when storage cannot be read or written', async () => {
  const { local } = storage({ [noticeKey]: { version: noticeVersion } })
  local.get = () => Promise.reject(new Error('Access to storage is not allowed from this context.'))
  local.set = () => Promise.reject(new Error('Quota exceeded'))
  expect(await readConsent()).toBe(false)
  await expect(acceptNotice()).rejects.toThrow('Quota exceeded')
})

it('reports agreement and its removal until the listener stops', async () => {
  const { local } = storage()
  const seen: boolean[] = []
  const stop = subscribeConsent((agreed) => seen.push(agreed))
  await local.set({ 'listing:public-2027-Spring:CSCE 1030': {} })
  expect(seen).toEqual([])
  await acceptNotice()
  await local.remove(noticeKey)
  expect(seen).toEqual([true, false])
  stop()
  await acceptNotice()
  expect(seen).toEqual([true, false])
})
