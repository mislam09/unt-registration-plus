import { afterEach, expect, it, vi } from 'vitest'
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

it('describes everything that a schedule request sends', async () => {
  // The words that stand for each field. A new field fails here until the notice describes it.
  const words: Record<string, string> = {
    groups: 'which sections go together',
    options: 'which sections go together',
    optional: 'which courses you marked optional',
    slots: 'sections',
    id: 'sections',
    open: 'are open',
    preferred: 'have an instructor you prefer',
    timing: 'meeting times',
    times: 'meeting times',
    day: 'meeting times',
    start: 'meeting times',
    end: 'meeting times',
    from: 'relative dates',
    to: 'relative dates',
    zone: 'numbers in place of campuses',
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
  const fetch = vi.fn().mockResolvedValue(Response.json({ reasons: [], plans: [], truncated: false }))
  vi.stubGlobal('fetch', fetch)
  await preview([course], initial({ kind: 'public' } as Term).prefs, new AbortController().signal)
  const sent = new Set<string>()
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(collect)
    else if (value && typeof value === 'object')
      for (const [key, inner] of Object.entries(value)) {
        sent.add(key)
        // The student's own settings, which the notice names together.
        if (key !== 'preferences') collect(inner)
      }
  }
  collect(JSON.parse(fetch.mock.calls[0][1].body))
  expect([...sent].sort()).toEqual(Object.keys(words).sort())
  const { text } = notice.points.find((point) => point.heading === 'What a schedule sends')!
  for (const [field, phrase] of Object.entries(words)) expect(text, field).toContain(phrase)
})
