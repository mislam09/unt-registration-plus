// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { openExtensionStore, webStore } from './storage'

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

/** `chrome.storage.local`, which hands out copies as Chrome does. */
function extensionStorage(initial: Record<string, unknown> = {}) {
  const data = structuredClone(initial)
  const local = {
    get: async () => structuredClone(data),
    set: vi.fn(async (values: object) => void Object.assign(data, structuredClone(values))),
  }
  vi.stubGlobal('chrome', { storage: { local } })
  return { data, local }
}
const plan = { codes: ['MATH 1710'], option: 2 }

it('tells other planner tabs about a change and never the tab that made it', async () => {
  const { data } = extensionStorage()
  const [here, there] = [await openExtensionStore(), await openExtensionStore()]
  const own = vi.fn()
  const others = vi.fn()
  here.subscribe(own)
  const stop = there.subscribe(others)
  expect(await here.write('planner:v1:a', plan)).toBe(true)
  expect(here.read('planner:v1:a')).toEqual(plan)
  expect(data).toEqual({ 'planner:v1:a': plan })
  await vi.waitFor(() => expect(others).toHaveBeenCalledWith('planner:v1:a', plan))
  expect(there.read('planner:v1:a')).toEqual(plan)
  expect(own).not.toHaveBeenCalled()
  stop()
  await here.write('planner:v1:a', { codes: [] })
  await vi.waitFor(() => expect(there.read('planner:v1:a')).toEqual({ codes: [] }))
  expect(others).toHaveBeenCalledTimes(1)
})

it('says when extension storage refuses a change, which lasts until the page closes', async () => {
  const { data, local } = extensionStorage({ 'planner:v1:a': { codes: [] } })
  local.set.mockRejectedValue(new Error('QUOTA_BYTES quota exceeded'))
  const store = await openExtensionStore()
  expect(store.read('planner:v1:a')).toEqual({ codes: [] })
  expect(await store.write('planner:v1:a', plan)).toBe(false)
  expect(store.read('planner:v1:a')).toEqual(plan)
  expect(data).toEqual({ 'planner:v1:a': { codes: [] } })
})

it('keeps the website’s plan in the browser and follows its other tabs', async () => {
  expect(webStore.read('planner:v1:a')).toBeUndefined()
  expect(await webStore.write('planner:v1:a', plan)).toBe(true)
  expect(localStorage.getItem('planner:v1:a')).toBe(JSON.stringify(plan))
  expect(webStore.read('planner:v1:a')).toEqual(plan)
  localStorage.setItem('planner:v1:a', '{')
  expect(webStore.read('planner:v1:a')).toBeUndefined()

  const listener = vi.fn()
  const stop = webStore.subscribe(listener)
  const event = (newValue: string) => new StorageEvent('storage', { key: 'planner:v1:a', newValue })
  window.dispatchEvent(event(JSON.stringify(plan)))
  expect(listener).toHaveBeenCalledExactlyOnceWith('planner:v1:a', plan)
  stop()
  window.dispatchEvent(event('{}'))
  expect(listener).toHaveBeenCalledTimes(1)
})

it('works without storage in a private session', async () => {
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw new DOMException('Access is denied', 'SecurityError')
    },
    setItem: () => {
      throw new DOMException('Access is denied', 'SecurityError')
    },
  })
  expect(webStore.read('planner:v1:a')).toBeUndefined()
  expect(await webStore.write('planner:v1:a', plan)).toBe(false)
  vi.unstubAllGlobals()
})
