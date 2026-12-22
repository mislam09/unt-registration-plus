import { afterEach, expect, it, vi } from 'vitest'
import { api } from './api'
import { acceptNotice, notice, noticeKey, noticeVersion, readConsent, subscribeConsent } from './consent'
import { listings, preview } from './public'
import type { Course, Term } from './model'
import { initial } from '../frontend/src/state'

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
  expect(data).toEqual({ 'data-notice': { version: noticeVersion } })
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

/** Records the body of each request and answers it with no schedules. */
function requests() {
  const fetch = vi.fn(async (_url: string, _init: { body: string }) =>
    Response.json({ reasons: [], plans: [], truncated: false }),
  )
  vi.stubGlobal('fetch', fetch)
  return () => fetch.mock.calls.map(([, { body }]) => JSON.parse(body) as unknown)
}

it('describes what the pages of myUNT and the grades in the planner send', async () => {
  const asked: URL[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(new URL(url, 'https://planner.example'))
    return Response.json({ records: [], coverage: [], courses: [], instructors: [] })
  })
  await api.summaries(['SAMP 1000', 'SAMP 2000'])
  await api.grades('SAMP 1000')
  await api.instructors(['Avery Sample'])
  const sent = asked.map(({ pathname, searchParams }) => [pathname, ...new Set(searchParams.keys())])
  expect(sent).toEqual([
    ['/api/v1/grades/summary', 'code'],
    ['/api/v1/grades', 'code'],
    ['/api/v1/instructors', 'name'],
  ])
  const { text } = notice.points.find((point) => point.heading === 'What it sends')!
  expect(text).toContain('the course codes in your search results')
  expect(text).toContain('the code of a course you open and those of your saved courses')
  expect(text).toContain('With a course you open or save')
  expect(text).toContain('the names of its instructors who have no recent grades of their own in it')
  // The extension plans only saved courses, so it asks for nothing of a catalog.
  await api.meta()
  expect(asked.at(-1)!.pathname).toBe('/api/v1/meta')
  expect(text).toContain('The planner also asks the server for any service message.')
})

/** The name of every field in a request, apart from those inside a field in `whole`. */
function fields(value: unknown, whole: string[] = []): string[] {
  if (!value || typeof value !== 'object') return []
  const inner = Array.isArray(value)
    ? value.flatMap((item) => fields(item, whole))
    : Object.entries(value).flatMap(([key, item]) => [
        key,
        ...(whole.includes(key) ? [] : fields(item, whole)),
      ])
  return [...new Set(inner)].sort()
}

/** Expects a point of the notice to have the words that stand for each field of a request. */
function expectDescribed(heading: string, sent: string[], words: Record<string, string>) {
  expect(sent).toEqual(Object.keys(words).sort())
  const { text } = notice.points.find((point) => point.heading === heading)!
  for (const [field, phrase] of Object.entries(words)) expect(text, field).toContain(phrase)
}

it('describes everything that a schedule request sends for saved options', async () => {
  // The words that stand for each field. A new field fails here until the notice describes it.
  const words: Record<string, string> = {
    groups: 'which sections go together',
    options: 'which sections go together',
    optional: 'which courses are optional',
    slots: 'sections',
    id: 'sections',
    open: 'are open',
    preferred: 'have an instructor you prefer',
    timing: 'when your saved classes meet',
    times: 'when your saved classes meet',
    day: 'when your saved classes meet',
    start: 'when your saved classes meet',
    end: 'when your saved classes meet',
    from: 'Dates become day counts',
    to: 'Dates become day counts',
    zone: 'campuses become numbers',
    preferences: 'your schedule preferences',
    // The number of schedules to return, which is the same for every student.
    limit: '',
  }
  const course: Course = {
    code: 'SAMP 1000',
    title: 'Sample course',
    description: '',
    prerequisites: '',
    corequisites: '',
    credits: 3,
    sections: [
      {
        classNumber: '90001',
        number: '001',
        component: 'Section',
        mode: 'In person',
        status: 'Open',
        seats: 5,
        capacity: 30,
        timing: 'scheduled',
        meetings: [
          {
            day: 1,
            start: 540,
            end: 590,

            room: 'GAB 105',
            campus: 'Denton',
            starts: '2027-01-11',
            ends: '2027-05-07',
          },
        ],
        instructors: [],
      },
    ],
    options: [['90001']],
    matches: [],
  }
  const sent = requests()
  await preview([course], initial({ kind: 'public' } as Term).prefs, new AbortController().signal)
  // The notice names the student's own settings together.
  expectDescribed('What a schedule sends', fields(sent(), ['preferences']), words)
})
