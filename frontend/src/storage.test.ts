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

it('moves plans from an earlier version into extension storage', async () => {
  localStorage.setItem('planner:v1:public-2027-Spring', JSON.stringify(plan))
  localStorage.setItem('another', '{"codes":[]}')
  const { data } = extensionStorage({ 'listing:public-2027-Spring:MATH 1710': {} })
  const store = await openExtensionStore()
  expect(store.read('planner:v1:public-2027-Spring')).toEqual(plan)
  expect(data).toEqual({
    'listing:public-2027-Spring:MATH 1710': {},
    'planner:v1:public-2027-Spring': plan,
  })
  expect(Object.keys(localStorage)).toEqual(['another'])
})

it('keeps the plan already in extension storage over an older one', async () => {
  localStorage.setItem('planner:v1:public-a', JSON.stringify({ codes: [] }))
  const { data, local } = extensionStorage({ 'planner:v1:public-a': plan })
  expect((await openExtensionStore()).read('planner:v1:public-a')).toEqual(plan)
  expect(local.set).not.toHaveBeenCalled()
  expect(data).toEqual({ 'planner:v1:public-a': plan })
})

it('leaves the demo’s plan and the old chosen term out of extension storage', async () => {
  localStorage.setItem('planner:v1:demo-2027', JSON.stringify(plan))
  localStorage.setItem('planner:term', 'demo-2027')
  localStorage.setItem('planner:v1:another', JSON.stringify(plan))
  const { data } = extensionStorage()
  expect((await openExtensionStore()).read('planner:v1:demo-2027')).toBeUndefined()
  expect(data).toEqual({})
  expect(Object.keys(localStorage)).toEqual(['planner:v1:another'])
})

it('leaves old plans where they are until extension storage takes them', async () => {
  const text = JSON.stringify(plan)
  localStorage.setItem('planner:v1:public-a', text)
  localStorage.setItem('planner:v1:public-b', '{"codes":[')
  const { local } = extensionStorage()
  local.set.mockRejectedValue(new Error('QUOTA_BYTES quota exceeded'))
  const store = await openExtensionStore()
  // The plan still opens, and the refusal is reported with the next change.
  expect(store.read('planner:v1:public-a')).toEqual(plan)
  expect(localStorage.getItem('planner:v1:public-a')).toBe(text)
  expect(await store.write('planner:v1:public-a', { codes: [] })).toBe(false)
  // A plan cut short is no plan, and is left alone.
  expect(store.read('planner:v1:public-b')).toBeUndefined()
  expect(localStorage.getItem('planner:v1:public-b')).toBe('{"codes":[')
})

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
