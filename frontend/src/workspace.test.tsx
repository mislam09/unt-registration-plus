// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { initial, storageKey } from './state'
import type { Workspace } from './state'
import type { Store } from './storage'
import { droppedText, usePlannerWorkspace } from './workspace'
import type { Listings } from './listings'
import { equal } from '../../shared/equal'
import type { Course, Plan, Preferences, Term } from '../../shared/model'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
afterEach(() => vi.unstubAllGlobals())

test('takes over a plan from another tab only when it says something else', async () => {
  const term = { id: 'public-2027-Spring', kind: 'public', label: 'Spring 2027' } as Term
  const plan = initial(term)
  const block = { day: 2, start: 480, end: 540 }
  const kept: Workspace = { ...plan, prefs: { ...plan.prefs, blocked: [block] } }
  const written: unknown[] = []
  let tell: (key: string, value: unknown) => void = () => {}
  const store: Store = {
    read: () => kept,
    write: async (_, value) => (written.push(value), true),
    subscribe: (listener) => ((tell = listener), () => {}),
  }
  const seen: Workspace[] = []
  function Probe() {
    seen.push(usePlannerWorkspace(term, store).ws)
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  const own = seen.at(-1)!
  expect(own.prefs.blocked).toEqual([block])
  // Chrome's storage gives the fields of every object sorted by name.
  const other = (blocked: object) => ({ ...kept, prefs: { ...kept.prefs, blocked: [blocked] } })
  await act(async () => tell(storageKey(term), other({ day: 2, end: 540, start: 480 })))
  expect(seen.at(-1)).toBe(own)
  await act(async () => tell(storageKey(term), other({ day: 3, end: 540, start: 480 })))
  expect(seen.at(-1)!.prefs.blocked).toEqual([{ ...block, day: 3 }])
  await act(async () => root.unmount())
})

test('names the courses and classes that a term no longer lists', () => {
  const term = { id: 'spring-2027', kind: 'official', label: 'Spring 2027' } as Term
  const said = (missing: string[], stale: string[]) => droppedText({ missing, stale }, term)
  expect(said([], ['21002'])).toBe(
    'Class 21002 is no longer listed for Spring 2027, so your choice for it was removed.',
  )
  expect(said([], ['21002', '21004'])).toBe(
    'Classes 21002 and 21004 are no longer listed for Spring 2027, so your choices for them were removed.',
  )
  expect(said(['ART 1300'], [])).toBe('Removed ART 1300 because Spring 2027 no longer lists it.')
  expect(said(['ART 1300', 'MATH 1710'], ['21002'])).toBe(
    'Removed ART 1300 and MATH 1710 because Spring 2027 no longer lists them. ' +
      'Class 21002 is no longer listed for Spring 2027, so your choice for it was removed.',
  )
})

test('opens the present example of a term, with the preferences set, unless the courses are the student’s', async () => {
  const before = { codes: ['MATH 1710', 'HIST 2610'], pinned: ['1'] }
  const term = { id: 'spring-2027', kind: 'official', label: 'Spring 2027' } as Term
  const now: Term = { ...term, example: { codes: ['CSCE 1030'], pinned: ['7'] } }
  const example = { ...initial({ ...term, example: before }), option: 2 }
  // The catalog itself is of no interest here, so its answers never arrive.
  vi.stubGlobal('fetch', () => new Promise(() => {}))
  const opened = async (kept: Workspace | undefined, term: Term) => {
    let ws: Workspace | undefined
    const store: Store = { read: () => kept, write: async () => true, subscribe: () => () => {} }
    function Probe() {
      ws = usePlannerWorkspace(term, store).ws
      return null
    }
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(<Probe />))
    await act(async () => root.unmount())
    return ws
  }
  expect(await opened(undefined, now)).toEqual(initial(now))
  expect(await opened(example, { ...term, example: before })).toEqual(example)
  expect(await opened(example, now)).toEqual(initial(now))
  expect(await opened(example, term)).toEqual(initial(term))
  const open = { ...example, prefs: { ...example.prefs, openOnly: false } }
  expect(await opened(open, { ...term, example: before })).toEqual(open)
  const { prefs } = initial(now)
  expect(await opened(open, now)).toEqual({ ...initial(now), prefs: { ...prefs, openOnly: false } })
  const own = { ...example, example: false }
  expect(await opened(own, now)).toEqual(own)
})

const course = (code: string, ...names: string[]): Course => ({
  code,
  title: 'Test course',
  credits: 3,
  description: '',
  prerequisites: '',
  corequisites: '',
  options: names.map((_, i) => [code + i]),
  matches: [],
  sections: names.map((name, i) => ({
    classNumber: code + i,
    number: '00' + i,
    component: 'Lecture',
    mode: 'In person',
    status: 'Open',
    seats: null,
    capacity: null,
    timing: 'scheduled',
    instructors: [{ id: name, name }],
    meetings: [
      {
        ...{ day: 1, start: 540 + i * 60, end: 590 + i * 60 },
        ...{ campus: null, room: null, starts: null, ends: null },
      },
    ],
  })),
})

test('adds the course that myUNT names, with every saved course when the plan is empty', async () => {
  const term = { id: 'public-2027-Spring', kind: 'public', label: 'Spring 2027' } as Term
  const local: Listings = {
    ...{ term, name: 'Spring 2027', savedAt: {}, contents: {}, unread: [] },
    courses: ['CSCE 1030', 'HIST 2610', 'MATH 1710'].map((code) => course(code, 'Ada Finch')),
  }
  vi.stubGlobal('fetch', () => new Promise(() => {}))
  /** The courses of the plan that a page with this address opens. */
  const opened = async (address: string, codes: string[] = []) => {
    history.replaceState(null, '', address)
    let ws: Workspace
    const kept = { ...initial(term), codes }
    const store: Store = { read: () => kept, write: async () => true, subscribe: () => () => {} }
    function Probe() {
      ws = usePlannerWorkspace(term, store, local).ws
      return null
    }
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(<Probe />))
    await act(async () => root.unmount())
    return ws!.codes
  }
  expect(await opened('/?add=HIST+2610')).toEqual(['HIST 2610', 'CSCE 1030', 'MATH 1710'])
  // A student with a plan left the others out of it.
  expect(await opened('/?add=HIST+2610', ['MATH 1710'])).toEqual(['MATH 1710', 'HIST 2610'])
  expect(await opened('/?add=HIST+2610', ['HIST 2610'])).toEqual(['HIST 2610'])
  // Without a course that is saved, an empty plan stays empty.
  expect(await opened('/?add=ART+1300')).toEqual([])
  expect(await opened('/')).toEqual([])
})

// Grades stay in memory by course, so each planner has a course of its own.
let opened = 0

/**
 * The planner of a course with a class each by Ada Finch, Ravi Moss and Mina Vale, in this order. `rank`
 * gives the penalty of each class for the preferences of a request, or `Infinity` for one that does not fit.
 * The grades, which put Ada Finch last, arrive with `giveGrades`.
 */
async function openPlanner(rank: (prefs: Preferences) => number[]) {
  const term = { id: 'spring-2027', kind: 'official', label: 'Spring 2027' } as Term
  const code = 'ZZ ' + (7710 + opened++)
  const offered = course(code, 'Ada Finch', 'Ravi Moss', 'Mina Vale')
  const plan = (penalty: number, i: number) =>
    ({
      ...{ classes: { [code]: [code + i] }, penalty, days: 1, gapMinutes: 0, transfers: 0 },
      ...{ longestDay: 50, outsideMinutes: 0 },
      breakdown: { outsideHours: 0, gaps: 0, instructors: 0, days: 0, transfers: 0, longDays: 0 },
    }) satisfies Plan
  const record = (instructor: string, counts: Record<string, number>) => ({
    ...{ period: '2025 Fall', instructor, counts, sample: 10 },
    ...{ source: 'Test grades', url: null, convention: 'Test codes' },
  })
  let giveGrades = () => {}
  const graded = new Promise<Response>((resolve) => {
    const records = [
      record('Ada Finch', { C: 10 }),
      record('Ravi Moss', { A: 10 }),
      record('Mina Vale', { A: 10 }),
    ]
    giveGrades = () => resolve(Response.json({ records, coverage: [] }))
  })
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('/courses/batch')) return Response.json([offered])
    if (url.includes('/schedules/generate')) {
      const plans = rank(JSON.parse(String(init!.body)).preferences)
        .map(plan)
        .filter((p) => p.penalty < Infinity)
        .sort((a, b) => a.penalty - b.penalty)
      return Response.json({ plans, reasons: [], truncated: false })
    }
    return url.includes('/grades?') ? graded : new Promise(() => {})
  })
  let tell: (key: string, value: unknown) => void = () => {}
  const store: Store = {
    read: () => ({ ...initial(term), codes: [code] }),
    write: async () => true,
    subscribe: (listener) => ((tell = listener), () => {}),
  }
  let planner: ReturnType<typeof usePlannerWorkspace>
  function Probe() {
    planner = usePlannerWorkspace(term, store)
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  const teachers = () =>
    planner.result.data?.plans.map(({ classes }) => {
      const { instructors } = offered.sections.find((s) => s.classNumber === classes[code][0])!
      return instructors[0].name
    })
  return {
    planner: () => planner,
    giveGrades: () => act(async () => giveGrades()),
    change: (changes: Partial<Workspace>) =>
      act(async () => planner.update({ ...planner.ws, ...changes })),
    /** Pins only these classes, by their place in the course, and changes these other preferences. */
    pin: (places: number[], others: Partial<Preferences> = {}) => {
      const prefs = { ...planner.ws.prefs, ...others, pinned: places.map((i) => code + i) }
      return act(async () => planner.update({ ...planner.ws, prefs }))
    },
    /** Another tab writes the plan of this one with these changes. */
    elsewhere: (changes: Partial<Workspace>) =>
      act(async () => tell(storageKey(term), { ...planner.ws, ...changes })),
    /** Waits for the schedules in this order, of which the planner shows the one at this place. */
    shows: async (names: string[], option: number) => {
      const seen = () => [teachers(), planner.ws.option]
      const wait = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)))
      for (let i = 0; i < 50 && !equal(seen(), [names, option]); i++) await wait()
      expect(seen()).toEqual([names, option])
    },
    close: () => act(async () => root.unmount()),
  }
}
const [ada, ravi, mina] = ['Ada Finch', 'Ravi Moss', 'Mina Vale']

test('orders schedules that rank alike by grades and keeps the one that the student chose', async () => {
  const { planner, ...page } = await openPlanner(() => [0, 0, 4])
  await page.shows([ada, ravi, mina], 0)
  // The student moves on before the grades have arrived, and stays at the same schedule.
  await page.change({ option: 1 })
  await page.giveGrades()
  await page.shows([ravi, ada, mina], 0)
  // Schedules that are given up do not stay behind as the previous ones.
  await act(async () => planner().result.discardPrevious())
  expect(planner().result.previous).toBeUndefined()
  await page.close()
})

test('keeps the first schedule when the student pins or excludes a class, and shows the best one otherwise', async () => {
  const page = await openPlanner(({ pinned, excluded, fewerDays }) =>
    pinned.length || excluded.length ? [2, 1, 0] : fewerDays ? [1, 0, 2] : [0, 1, 2],
  )
  await page.giveGrades()
  await page.shows([ada, ravi, mina], 0)
  await page.pin([0])
  await page.shows([mina, ravi, ada], 2)
  await page.pin([])
  await page.shows([ada, ravi, mina], 0)
  await page.pin([], { excluded: [page.planner().ws.codes[0] + 1] })
  await page.shows([mina, ravi, ada], 2)
  await page.pin([], { excluded: [] })
  await page.shows([ada, ravi, mina], 0)
  await page.pin([], { fewerDays: true })
  await page.shows([ravi, ada, mina], 0)
  // A pin does not hold the schedule against a preference changed with it.
  await page.pin([1], { fewerDays: false })
  await page.shows([mina, ravi, ada], 0)
  await page.close()
})

test('keeps the schedule of a pin when its grades arrive later', async () => {
  for (const option of [0, 1]) {
    const page = await openPlanner(({ pinned }) => (pinned.length ? [0, 0, 0] : [0, 1, 2]))
    await page.shows([ada, ravi, mina], 0)
    await page.change({ option })
    await page.pin([option])
    await page.shows([ada, ravi, mina], option)
    await page.giveGrades()
    await page.shows([ravi, mina, ada], option ? 0 : 2)
    await page.close()
  }
})

test('keeps the schedule chosen after a pin that the one before does not fit', async () => {
  const page = await openPlanner(({ pinned }) => (pinned.length ? [0, Infinity, 0] : [0, 1, 2]))
  await page.shows([ada, ravi, mina], 0)
  await page.change({ option: 1 })
  await page.pin([0])
  await page.shows([ada, mina], 0)
  await page.change({ option: 1 })
  await page.giveGrades()
  await page.shows([mina, ada], 0)
  await page.close()
})

test('keeps a schedule chosen in another tab when the student pins a class in it', async () => {
  const page = await openPlanner(({ pinned }) => (pinned.length ? [2, 0, 1] : [0, 1, 2]))
  await page.giveGrades()
  await page.shows([ada, ravi, mina], 0)
  await page.elsewhere({ option: 1 })
  await page.pin([1])
  await page.shows([ravi, mina, ada], 0)
  // A pin from there comes with a place among the schedules that it gives.
  await page.elsewhere({ option: 1, prefs: { ...page.planner().ws.prefs, pinned: [] } })
  await page.shows([ada, ravi, mina], 1)
  await page.close()
})
