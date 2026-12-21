// @vitest-environment jsdom
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { noticeKey, noticeVersion } from '../../shared/consent'
import { readOptions } from './parser'
import grid from '../fixtures/class-options.html?raw'

const page = 'https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_MD_SP_FL.GBL'
const key = 'listing:public-2027-Spring:CSCE 1030'
let data: Record<string, unknown> = {}
let receive: (message: unknown, sender: object, reply: (value: unknown) => void) => boolean
const create = vi.fn(async (_options: { url: string }) => ({}))
const fetch = vi.fn(async () => Response.json({ records: [], coverage: [] }))

/** The worker's answer to a message from the top frame of a class options page. */
const ask = (message: unknown, sender = { id: 'extension-id', url: page, frameId: 0 }) =>
  new Promise((resolve) => {
    if (!receive(message, sender, resolve)) resolve('unanswered')
  })

document.body.innerHTML = grid
const capture = readOptions(document).capture!
const commands = [
  { type: 'history', code: 'CSCE 1030' },
  { type: 'saved', term: '2027 Spring', code: 'CSCE 1030' },
  { type: 'save', capture },
  { type: 'open', term: '2027 Spring', code: 'CSCE 1030' },
]

beforeAll(async () => {
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'extension-id',
      getURL: (path: string) => 'chrome-extension://extension-id/' + path,
      getContexts: async () => [],
      onMessage: { addListener: (listener: typeof receive) => (receive = listener) },
      onInstalled: { addListener: () => {} },
    },
    storage: {
      local: {
        setAccessLevel: async () => {},
        get: async (name: string) => (name in data ? { [name]: data[name] } : {}),
        set: async (values: object) => void Object.assign(data, values),
      },
    },
    tabs: { create },
  })
  await import('./background')
})
beforeEach(() => {
  data = {}
  vi.clearAllMocks()
})

it('refuses every command until the student agrees to the data notice', async () => {
  expect(await ask({ type: 'consent' })).toEqual({ agreed: false })
  for (const command of commands)
    expect(await ask(command), command.type).toEqual({
      ok: false,
      error: 'To turn on UNT Registration Plus, select its icon in the Chrome toolbar.',
    })
  expect(data).toEqual({})
  expect(fetch).not.toHaveBeenCalled()
  expect(create).not.toHaveBeenCalled()
})

it('answers each command once the student agrees', async () => {
  data[noticeKey] = { version: noticeVersion }
  expect(await ask({ type: 'consent' })).toEqual({ agreed: true })
  const [history, saved, save, open] = commands
  expect(await ask(history)).toEqual({ ok: true, grades: null })
  expect(fetch).toHaveBeenCalledOnce()
  expect(await ask(saved)).toEqual({ ok: true, saved: null })
  expect(await ask(save)).toEqual({ ok: true })
  expect(data[key]).toMatchObject({ term: '2027 Spring', course: { code: 'CSCE 1030' } })
  expect(await ask(saved)).toEqual({ ok: true, saved: capture.collected })
  expect(await ask(open)).toEqual({ ok: true })
  expect(create.mock.calls[0][0].url).toBe(
    'chrome-extension://extension-id/index.html?term=public-2027-Spring&add=CSCE+1030',
  )
})

it('answers other senders nothing, and says when a listing cannot be saved', async () => {
  data[noticeKey] = { version: noticeVersion }
  const frame = { id: 'extension-id', url: page, frameId: 3 }
  expect(await ask({ type: 'consent' }, frame)).toBe('unanswered')
  expect(await ask({ type: 'save', capture: {} })).toEqual({
    ok: false,
    error: 'This listing is incomplete or too large to save.',
  })
  vi.spyOn(chrome.storage.local, 'set').mockRejectedValueOnce(new Error('Quota exceeded'))
  expect(await ask({ type: 'save', capture })).toEqual({
    ok: false,
    error: 'Chrome could not save this course. Try again.',
  })
})
