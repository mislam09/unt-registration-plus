// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_CLSRCH_ES_FL.GBL"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import grid from '../fixtures/class-options.html?raw'
import results from '../fixtures/search.html?raw'
import type { Message } from './messages'

let answer: () => Promise<{ agreed: boolean }>
let told: (message: unknown) => void
let visibility: DocumentVisibilityState
/** The worker answers every command that nothing is saved and nothing is known. */
const sendMessage = vi.fn((message: Message): Promise<object> => {
  if (message.type === 'consent') return answer()
  return Promise.resolve({ ok: true, summaries: {}, chosen: null, fits: [] })
})
const agreed = async () => ({ agreed: true })
const refused = async () => ({ agreed: false })
/** The pieces on the page. The list of results has one for its only course and one above it. */
const panels = () =>
  [...document.querySelectorAll('*')].filter((e) => e.localName.startsWith('unt-planner-')).length
const settled = () => new Promise((resolve) => setTimeout(resolve, 150))

// The script adds its listeners to the page each time it is loaded, so each test removes them.
const added: [EventTarget, Parameters<EventTarget['addEventListener']>][] = []

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  const onMessage = { addListener: (listener: typeof told) => (told = listener) }
  vi.stubGlobal('chrome', { runtime: { id: 'extension-id', sendMessage, onMessage } })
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
  expect(panels()).toBe(2)
})

it('adds its pieces as soon as the whole page has been read', async () => {
  answer = agreed
  const state = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading')
  await import('./content')
  await settled()
  expect(sendMessage).toHaveBeenCalledOnce()
  expect(panels()).toBe(0)
  state.mockReturnValue('interactive')
  document.dispatchEvent(new Event('DOMContentLoaded'))
  await Promise.resolve()
  await Promise.resolve()
  expect(panels()).toBe(2)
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
  expect(panels()).toBe(2)
  // An updated extension no longer answers this page. Its controls stay and say so when used.
  answer = () => Promise.reject(new Error('Extension context invalidated.'))
  document.dispatchEvent(new Event('visibilitychange'))
  await settled()
  expect(panels()).toBe(2)
  answer = refused
  document.dispatchEvent(new Event('visibilitychange'))
  await settled()
  expect(panels()).toBe(0)
  document.body.append(document.createElement('p'))
  await settled()
  expect(panels()).toBe(0)
})

const asked = (type: Message['type']) => sendMessage.mock.calls.filter(([m]) => m.type === type).length

it('asks for the listed courses once, however often myUNT draws the list again', async () => {
  answer = agreed
  await import('./content')
  await settled()
  for (let i = 0; i < 4; i++) {
    document.body.innerHTML = results
    await settled()
  }
  expect(panels()).toBe(2)
  expect(asked('summaries')).toBe(1)
})

it('tells the worker the titles in the list, but none of a course that has two', async () => {
  answer = agreed
  const row = (code: string, title: string) =>
    results.replace('CSCE 1030', code).replace('Example course', title)
  document.body.innerHTML =
    row('CSCE 1030', 'Computer Science I') +
    row('ART 4900', 'Special Problems') +
    row('ART 4900', 'Drawing') +
    row('MATH 1710', '')
  await import('./content')
  await settled()
  expect(sendMessage.mock.calls.map(([m]) => m).filter((m) => m.type === 'summaries')).toEqual([
    {
      type: 'summaries',
      codes: ['CSCE 1030', 'ART 4900', 'MATH 1710'],
      titles: { 'CSCE 1030': 'Computer Science I' },
      again: false,
    },
  ])
})

it('puts a piece into each option and asks what is saved whenever a listing changed', async () => {
  answer = agreed
  document.body.innerHTML = grid
  await import('./content')
  await settled()
  // Each stands after everything that myUNT has in the cell.
  const cells = (field: string) =>
    [...document.querySelectorAll(`td.${field}`)].map((cell) =>
      cell.lastElementChild!.localName.startsWith('unt-planner-'),
    )
  for (const field of ['OPTION_NSFF', 'CMPNT_CLASS_NBR', 'ROOM', 'INSTRUCTOR'])
    expect(cells(field), field).toEqual([true, true, true])
  const above = document.getElementById('win4divSSR_CLS_DTLS_VW$0')!.previousElementSibling
  expect(above?.localName).toMatch(/^unt-planner-/)
  expect(document.body.textContent).not.toContain('Save')
  const before = asked('chosen')
  expect(asked('records')).toBe(1)
  told({ type: 'changed' })
  await settled()
  expect(asked('chosen')).toBe(before + 1)
  told({ type: 'other' })
  await settled()
  expect(asked('chosen')).toBe(before + 1)
})

it('puts the button beside the classes of an option without a number', async () => {
  answer = agreed
  document.body.innerHTML = grid
  for (const link of document.querySelectorAll('[id*="OPTION_DESCR"]')) link.removeAttribute('id')
  await import('./content')
  await settled()
  const added = [...document.querySelector('td.CMPNT_CLASS_NBR')!.children].filter((e) =>
    e.localName.startsWith('unt-planner-'),
  )
  expect(added).toHaveLength(2)
})
