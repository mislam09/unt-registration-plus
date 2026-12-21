// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_CLSRCH_ES_FL.GBL"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import results from '../fixtures/search.html?raw'

let answer: () => Promise<{ agreed: boolean }>
let visibility: DocumentVisibilityState
const sendMessage = vi.fn((_message: { type: string }) => answer())
const agreed = async () => ({ agreed: true })
const refused = async () => ({ agreed: false })
const panels = () =>
  [...document.querySelectorAll('*')].filter((e) => e.localName.startsWith('unt-planner-')).length
const settled = () => new Promise((resolve) => setTimeout(resolve, 150))

// The script adds its listeners to the page each time it is loaded, so each test removes them.
const added: [EventTarget, Parameters<EventTarget['addEventListener']>][] = []

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.stubGlobal('chrome', { runtime: { id: 'extension-id', sendMessage } })
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  document.body.innerHTML = results
  for (const target of [window, document]) {
    const add = target.addEventListener
    vi.spyOn(target, 'addEventListener').mockImplementation((...args: unknown[]) => {
      added.push([target, args as (typeof added)[number][1]])
      add.apply(target, args as Parameters<typeof add>)
    })
  }
})
afterEach(() => {
  window.dispatchEvent(new Event('pagehide'))
  for (const [target, args] of added.splice(0)) target.removeEventListener(...args)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('reads nothing and adds nothing until the student agrees', async () => {
  answer = refused
  const observe = vi.spyOn(MutationObserver.prototype, 'observe')
  const reads = (['querySelector', 'querySelectorAll', 'getElementById'] as const).map((name) =>
    vi.spyOn(document, name),
  )
  await import('./content')
  await settled()
  // myUNT opens class details in frames, which the script recognizes by name once it is on.
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const name = vi.spyOn(frame, 'name', 'get').mockReturnValue('ptModFrame_1')
  frame.dispatchEvent(new Event('load'))
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('popstate'))
  await settled()
  expect(name).not.toHaveBeenCalled()
  expect(sendMessage.mock.calls).toEqual([[{ type: 'consent' }], [{ type: 'consent' }]])
  expect(observe).not.toHaveBeenCalled()
  for (const read of reads) expect(read).not.toHaveBeenCalled()
  expect(panels()).toBe(0)
})

it.each([
  ['the page becomes visible again', () => document.dispatchEvent(new Event('visibilitychange'))],
  ['the popup over the page closes', () => window.dispatchEvent(new Event('focus'))],
  [
    'the page returns from the back and forward cache',
    () => window.dispatchEvent(new Event('pageshow')),
  ],
])('starts once the student has agreed and %s', async (_, act) => {
  answer = refused
  await import('./content')
  await settled()
  expect(panels()).toBe(0)
  answer = agreed
  act()
  await settled()
  expect(panels()).toBe(1)
})

it('does not ask while the page is hidden', async () => {
  answer = refused
  await import('./content')
  await settled()
  visibility = 'hidden'
  document.dispatchEvent(new Event('visibilitychange'))
  expect(sendMessage).toHaveBeenCalledOnce()
})

it('takes its controls away when the agreement no longer holds', async () => {
  answer = agreed
  await import('./content')
  await settled()
  expect(panels()).toBe(1)
  // An updated extension no longer answers this page. Its controls stay and say so when used.
  answer = () => Promise.reject(new Error('Extension context invalidated.'))
  document.dispatchEvent(new Event('visibilitychange'))
  await settled()
  expect(panels()).toBe(1)
  answer = refused
  document.dispatchEvent(new Event('visibilitychange'))
  await settled()
  expect(panels()).toBe(0)
  document.body.append(document.createElement('p'))
  await settled()
  expect(panels()).toBe(0)
})
