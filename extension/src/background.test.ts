// @vitest-environment jsdom
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { noticeKey, noticeVersion } from '../../shared/consent'
import { partOf } from './messages'
import { readOptions } from './parser'
import grid from '../fixtures/class-options.html?raw'

const page = 'https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_MD_SP_FL.GBL'
const key = 'listing:public-2027-Spring:CSCE 1030'
let data: Record<string, unknown> = {}
let session: Record<string, unknown> = {}
let receive: (message: unknown, sender: object, reply: (value: unknown) => void) => boolean
let storageChanged: (changes: Record<string, object>) => void
const tell = vi.fn(async (_tab: number, _message: unknown, _options: object) => {})
const create = vi.fn(async (_options: { url: string }) => ({}))
const fetch = vi.fn(async () => Response.json({ records: [], coverage: [], courses: [] }))

/** The worker's answer to a message from the top frame of a class options page. */
const ask = (message: unknown, sender = { id: 'extension-id', url: page, frameId: 0 }) =>
  new Promise((resolve) => {
    if (!receive(message, sender, resolve)) resolve('unanswered')
  })

document.body.innerHTML = grid
const capture = readOptions(document).capture!
const [first] = capture.course.options
const one = partOf(capture, [first])
const course = { term: '2027 Spring', code: 'CSCE 1030' }
const commands = [
  { type: 'records', code: 'CSCE 1030', names: ['Avery Sample'] },
  { type: 'summaries', codes: ['CSCE 1030'], titles: { 'CSCE 1030': 'Full Sample Title' } },
  { type: 'chosen', ...course },
  { type: 'choose', capture: one },
  { type: 'refresh', capture: one, changed: first },
  { type: 'fits', capture: one },
  { type: 'drop', ...course },
  { type: 'open', ...course },
]

beforeAll(async () => {
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal(
    'BroadcastChannel',
    class {
      postMessage() {}
    },
  )
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_name: string, work: () => unknown) => work() },
  })
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'extension-id',
      getURL: (path: string) => 'chrome-extension://extension-id/' + path,
      getContexts: async () => [],
      onMessage: { addListener: (listener: typeof receive) => (receive = listener) },
      onInstalled: { addListener: () => {} },
    },
    storage: {
      session: {
        get: async (name: string) => (name in session ? { [name]: session[name] } : {}),
        set: async (values: object) => void Object.assign(session, values),
      },
      local: {
        setAccessLevel: async () => {},
        get: async (name: string | null) =>
          name === null ? { ...data } : name in data ? { [name]: data[name] } : {},
        set: async (values: object) => void Object.assign(data, values),
        remove: async (names: string | string[]) => {
          for (const name of [names].flat()) delete data[name]
        },
        onChanged: { addListener: (listener: typeof storageChanged) => (storageChanged = listener) },
      },
    },
    tabs: { create, query: async () => [{ id: 4 }, {}, { id: 9 }], sendMessage: tell },
  })
  await import('./background')
})
beforeEach(() => {
  data = {}
  session = {}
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
  expect(session).toEqual({})
  expect(fetch).not.toHaveBeenCalled()
  expect(create).not.toHaveBeenCalled()
})

it('answers each command once the student agrees', async () => {
  data[noticeKey] = { version: noticeVersion }
  expect(await ask({ type: 'consent' })).toEqual({ agreed: true })
  const [records, summaries, chosen, choose, refresh, fits, drop, open] = commands
  expect(await ask(records)).toEqual({
    ok: true,
    records: {
      course: null,
      instructors: [{ name: 'Avery Sample', here: null, earlier: null, elsewhere: null }],
    },
  })
  expect(await ask(summaries)).toEqual({ ok: true, summaries: { 'CSCE 1030': null } })
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(await ask(chosen)).toEqual({ ok: true, chosen: null, credits: null })
  expect(await ask(refresh)).toEqual({ ok: true, chosen: null })
  expect(data[key]).toBeUndefined()
  const saved = { ok: true, chosen: { options: [first], collected: capture.collected } }
  expect(await ask(choose)).toEqual(saved)
  expect(data[key]).toMatchObject({ term: '2027 Spring', course: { code: 'CSCE 1030' } })
  expect(await ask(chosen)).toEqual({ ...saved, credits: null })
  expect(await ask(open)).toEqual({ ok: true })
  expect(create.mock.calls[0][0].url).toBe(
    'chrome-extension://extension-id/index.html?term=public-2027-Spring&add=CSCE+1030',
  )
  // The course itself is not one of the other saved courses.
  expect(await ask(fits)).toEqual({ ok: true, fits: [null] })
  data[key.replace('CSCE 1030', 'MATH 1710')] = {
    ...one,
    course: { ...one.course, code: 'MATH 1710' },
  }
  expect(await ask(fits)).toEqual({
    ok: true,
    fits: [{ overlaps: ['MATH 1710'], some: [], may: [], unsure: false }],
  })
  expect(await ask(drop)).toEqual({ ok: true, chosen: null })
  expect(data[key]).toBeUndefined()
})

it('keeps the titles of listed courses out of requests and saves a course with its own', async () => {
  data[noticeKey] = { version: noticeVersion }
  const title = 'Sample Title of MATH 1720'
  const listed = { type: 'summaries', codes: ['MATH 1720'], titles: { 'MATH 1720': title } }
  expect(await ask(listed)).toEqual({ ok: true, summaries: { 'MATH 1720': null } })
  expect(fetch).toHaveBeenCalledOnce()
  expect(JSON.stringify(fetch.mock.calls)).toMatch(/MATH(\+|%20)1720/)
  expect(JSON.stringify(fetch.mock.calls)).not.toContain('Title')
  expect(session).toEqual({ 'title:MATH 1720': title })
  expect(Object.keys(data)).toEqual([noticeKey])
  await ask({ type: 'choose', capture: { ...one, course: { ...one.course, code: 'MATH 1720' } } })
  await ask({ type: 'choose', capture: one })
  expect(data[key.replace('CSCE 1030', 'MATH 1720')]).toMatchObject({ course: { title } })
  expect(data[key]).toMatchObject({ course: { title: 'Computer Science I' } })
  // A message that is refused leaves nothing behind.
  await ask({ ...listed, titles: { 'MATH 1720': 'Another', 'MATH 1710': 'Not listed' } })
  expect(session).toEqual({ 'title:MATH 1720': title })
})

it('compares the exact dates that are saved of a class until it moves', async () => {
  data[noticeKey] = { version: noticeVersion }
  const [, lab] = first
  const saturday = { ...one.course.sections.find((s) => s.classNumber === lab)!.meetings[0], day: 6 }
  /** The option with a lab on Saturdays, read from the grid or with a date from its class detail. */
  const withLab = (detailDates: 'unread' | 'read', meeting: Partial<typeof saturday> = {}) => ({
    ...one,
    course: {
      ...one.course,
      sections: one.course.sections.map((s) =>
        s.classNumber === lab ? { ...s, detailDates, meetings: [{ ...saturday, ...meeting }] } : s,
      ),
    },
  })
  const on = (day: string) => ({ starts: day, ends: day })
  const other = withLab('read', on('2027-02-06'))
  data[key.replace('CSCE 1030', 'MATH 1710')] = {
    ...other,
    course: {
      ...other.course,
      code: 'MATH 1710',
      sections: other.course.sections.filter((s) => s.classNumber === lab),
      options: [[lab]],
    },
  }
  const fits = async (capture: typeof one) => {
    const reply = (await ask({ type: 'fits', capture })) as { fits: object[] }
    return reply.fits
  }
  const none = { overlaps: [], some: [], may: [], unsure: false }
  const may = { ...none, may: ['MATH 1710'] }
  expect(await fits(withLab('unread'))).toEqual([may])
  data[key] = withLab('read', on('2027-01-30'))
  expect(await fits(withLab('unread'))).toEqual([none])
  // Dates of other times say nothing about it, and newer ones on the page count before those saved.
  expect(await fits(withLab('unread', { start: saturday.start + 5 }))).toEqual([may])
  expect(await fits(withLab('read', on('2027-02-06')))).toEqual([{ ...none, overlaps: ['MATH 1710'] }])
})

it('answers other senders nothing, and says when an option cannot be saved', async () => {
  data[noticeKey] = { version: noticeVersion }
  const frame = { id: 'extension-id', url: page, frameId: 3 }
  expect(await ask({ type: 'consent' }, frame)).toBe('unanswered')
  expect(await ask({ type: 'choose', capture: {} })).toEqual({
    ok: false,
    error: 'Could not save this. Reload the page or save fewer options.',
  })
  vi.spyOn(chrome.storage.local, 'set').mockRejectedValueOnce(new Error('Quota exceeded'))
  expect(await ask({ type: 'choose', capture: one })).toEqual({
    ok: false,
    error: 'Could not save this. Try again.',
  })
})

it('tells every tab that a listing changed, and nothing about which', async () => {
  storageChanged({ [noticeKey]: {}, 'planner:v1:public-2027-Spring': {} })
  await Promise.resolve()
  expect(tell).not.toHaveBeenCalled()
  storageChanged({ [key]: {} })
  await vi.waitFor(() => expect(tell).toHaveBeenCalledTimes(2))
  expect(tell.mock.calls).toEqual([
    [4, { type: 'changed' }, { frameId: 0 }],
    [9, { type: 'changed' }, { frameId: 0 }],
  ])
})
