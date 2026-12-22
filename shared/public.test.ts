// @vitest-environment jsdom
import { expect, it, vi, afterEach } from 'vitest'
import {
  captures,
  collections,
  filterLocal,
  listingVersion,
  listings,
  preview,
  storageKey,
  unreadable,
  unreadableCaptures,
  unreadableMessage,
  validCapture,
  versioned,
} from './public'
import type { Capture } from './public'
import type { Course, Filters, Meeting, Plan, Section, Term } from './model'
import { initial } from '../frontend/src/state'
import { readOptions } from '../extension/src/parser'
import grid from '../extension/fixtures/class-options.html?raw'

afterEach(() => vi.unstubAllGlobals())

/** A plan as the API returns it, for tests that look only at the classes it chose. */
const plan = (classes: Plan['classes'], omitted?: string[]): Plan => ({
  classes,
  penalty: 0,
  breakdown: { outsideHours: 0, gaps: 0, instructors: 0, days: 0, transfers: 0, longDays: 0 },
  days: 1,
  gapMinutes: 0,
  transfers: 0,
  longestDay: 50,
  outsideMinutes: 0,
  omitted,
})

it('sends only ordinal references, meeting constraints and preferences', async () => {
  document.body.innerHTML = grid
  const capture = readOptions(document).capture!
  capture.course.sections[1].requirements = 'Private test requirement'
  capture.course.description = 'Description kept on device'
  const term = collections([capture]).get('public-2027-Spring')!.term
  const prefs = initial(term).prefs
  prefs.pinned = ['90004']
  const fetch = vi.fn().mockResolvedValue(
    Response.json({
      reasons: ['C0 cannot be scheduled because of your pinned sections. Unpin a section.'],
      plans: [plan({ C0: ['4', '5'] })],
      truncated: false,
    }),
  )
  vi.stubGlobal('fetch', fetch)
  const result = await preview([capture.course], prefs, new AbortController().signal)
  const body = fetch.mock.calls[0][1].body
  expect(body).not.toMatch(/CSCE|Instructor Sample|90004|Discovery Park|NTDP|2027|Computer Science/i)
  expect(body).not.toMatch(/requirement|Description kept on device/i)
  expect(JSON.parse(body).preferences.pinned).toEqual(['4'])
  expect(result.plans[0].classes).toEqual({ 'CSCE 1030': ['90004', '90005'] })
  expect(result.reasons[0]).toContain('CSCE 1030')
})
it('marks optional groups and maps the courses a plan leaves out back to their codes', async () => {
  const courses = [
    course('ZZ 1', [section('001', 'In person', meetings([1, 600, 650, 'Denton']))]),
    course('ZZ 2', [section('002', 'In person', meetings([1, 620, 670, 'Denton']))]),
  ]
  const respond = (plans: object[], unavailable?: object) => async () =>
    Response.json({ reasons: [], plans, unavailable, truncated: false })
  const fetch = vi.fn<(url: string, init: { body: string }) => Promise<Response>>(
    respond([plan({ C0: ['1'] }, ['C1']), plan({ C1: ['2'] }, ['C0'])], {}),
  )
  vi.stubGlobal('fetch', fetch)
  const prefs = initial({ kind: 'public' } as Term).prefs
  const result = await preview(courses, prefs, new AbortController().signal, ['ZZ 1', 'ZZ 2'])
  const body = fetch.mock.calls[0][1].body
  expect(JSON.parse(body).groups.map((g: { optional: boolean }) => g.optional)).toEqual([true, true])
  expect(body).not.toMatch(/ZZ/)
  expect(result.plans.map((p) => [p.classes, p.omitted])).toEqual([
    [{ 'ZZ 1': ['001'] }, ['ZZ 2']],
    [{ 'ZZ 2': ['002'] }, ['ZZ 1']],
  ])
  expect(result.unavailable).toEqual({})
  // Reasons for optional courses that cannot be scheduled are keyed and worded by course code.
  fetch.mockImplementation(
    respond([plan({ C0: ['1'] }, ['C1'])], {
      C1: 'C1 cannot be scheduled because of sections that are not open. Turn off “Only use open sections” in Preferences.',
    }),
  )
  const closed = await preview(courses, prefs, new AbortController().signal, ['ZZ 2'])
  expect(
    JSON.parse(fetch.mock.calls[1][1].body).groups.map((g: { optional: boolean }) => g.optional),
  ).toEqual([false, true])
  expect(closed.unavailable).toEqual({
    'ZZ 2':
      'ZZ 2 cannot be scheduled because of sections that are not open. Turn off “Only use open sections” in Preferences.',
  })
  // Requests without optional courses get no omitted or unavailable lists.
  fetch.mockImplementation(respond([plan({ C0: ['1'] })]))
  const plain = await preview(courses, prefs, new AbortController().signal)
  expect(plain.plans[0]).not.toHaveProperty('omitted')
  expect(plain).not.toHaveProperty('unavailable')
})
it('sends seat state, asynchronous timing and travel groups for verified campuses only', async () => {
  const seats = 'SSR_CLSRCH_F_WK_SSR_DESCR50_1$3" class="ps_box-value">Open Seats '
  document.body.innerHTML = grid.replace(seats + '4', seats + '0').replace('>NTDP E264<', '>XYZ 110<')
  const capture = readOptions(document).capture!
  const prefs = initial(collections([capture]).get('public-2027-Spring')!.term).prefs
  const fetch = vi.fn().mockResolvedValue(Response.json({ reasons: [], plans: [], truncated: false }))
  vi.stubGlobal('fetch', fetch)
  await preview([capture.course], prefs, new AbortController().signal)
  const body = fetch.mock.calls[0][1].body
  expect(body).not.toMatch(/XYZ|unverified/i)
  const [group] = JSON.parse(body).groups
  expect(group.slots.map((s: { open: boolean }) => s.open)).toEqual([true, true, true, false, true])
  expect(group.slots[0]).toMatchObject({ timing: 'async', times: [] })
  const zones = group.slots.flatMap((s: { times: { zone: number }[] }) => s.times.map((t) => t.zone))
  // An unverified building may stand beside a listed one, so it gets no hard travel buffer.
  expect(zones).toEqual([1, 1, 0, 0, 1])
})
const sent = async (courses: Course[]) => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ reasons: [], plans: [], truncated: false }))
  vi.stubGlobal('fetch', fetch)
  await preview(courses, initial({ kind: 'public' } as Term).prefs, new AbortController().signal)
  return fetch.mock.calls[0][1].body as string
}
it('sends meeting dates only as day offsets from the Monday on or before the earliest one', async () => {
  const dated = (day: number, starts: string | null, ends: string | null) => ({
    ...meetings([day, 780, 940, 'Denton'])[0],
    starts,
    ends,
  })
  const older = meetings([5, 600, 650, null])[0] as Partial<Meeting>
  delete older.starts
  delete older.ends
  const listed = (shift: number) => {
    const date = (iso: string) => new Date(Date.parse(iso) + shift * 86400000).toISOString().slice(0, 10)
    return [
      course('ZZ 1', [
        section('801', 'In person', [dated(3, date('2027-01-13'), date('2027-03-03'))]),
        section('802', 'In person', [dated(1, date('2027-03-15'), date('2027-05-03'))]),
      ]),
      course('ZZ 2', [
        section('001', 'In person', [dated(2, null, null), older as Meeting]),
        section('002', 'In person', [dated(4, date('2027-01-14'), date('2027-05-06'))]),
      ]),
    ]
  }
  const body = await sent(listed(0))
  expect(body).not.toMatch(/2027|2028|starts|ends/)
  const times = JSON.parse(body).groups.map((g: { slots: { times: object[] }[] }) =>
    g.slots.map((s) => s.times),
  )
  // Offset 0 is Monday, January 11, so every offset keeps its meeting's weekday.
  expect(times).toEqual([
    [
      [{ day: 3, start: 780, end: 940, zone: 1, from: 2, to: 51 }],
      [{ day: 1, start: 780, end: 940, zone: 1, from: 63, to: 112 }],
    ],
    [
      [
        { day: 2, start: 780, end: 940, zone: 1 },
        { day: 5, start: 600, end: 650, zone: 0 },
      ],
      [{ day: 4, start: 780, end: 940, zone: 1, from: 3, to: 115 }],
    ],
  ])
  // The same listing a year of whole weeks later sends the same request.
  expect(await sent(listed(364))).toBe(body)
  // Offsets above the API's limit of 400 are never sent; every meeting then counts as all term.
  const long = listed(0)
  long[1].sections[1].meetings[0].ends = '2028-02-16'
  expect(await sent(long)).not.toMatch(/"from"|"to"/)
  long[1].sections[1].meetings[0].ends = '2028-02-15'
  expect(JSON.parse(await sent(long)).groups[1].slots[1].times[0]).toMatchObject({ from: 3, to: 400 })
})
it('counts day offsets in whole days in any time zone, across a new year and clock changes', async () => {
  const dated = (day: number, starts: string, ends: string) => ({
    ...meetings([day, 600, 650, 'Denton'])[0],
    starts,
    ends,
  })
  // The second course's Wednesday, December 29, comes first, so offset 0 is Monday, December 27.
  // The Thursdays run past a leap day, the start of daylight saving time in Chicago on March 12
  // and its end in Auckland on April 2.
  const courses = [
    course('ZZ 3', [section('901', 'In person', [dated(4, '2028-01-06', '2028-04-13')])]),
    course('ZZ 4', [section('902', 'In person', [dated(3, '2027-12-29', '2028-01-05')])]),
  ]
  const zone = process.env.TZ
  try {
    for (const tz of ['UTC', 'America/Chicago', 'Pacific/Auckland', 'Asia/Kolkata']) {
      process.env.TZ = tz
      const groups = JSON.parse(await sent(courses)).groups
      expect(
        groups.map((g: { slots: { times: object[] }[] }) => g.slots[0].times),
        tz,
      ).toEqual([
        [{ day: 4, start: 600, end: 650, zone: 1, from: 10, to: 108 }],
        [{ day: 3, start: 600, end: 650, zone: 1, from: 2, to: 9 }],
      ])
    }
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }
})
it('skips malformed or misfiled listings instead of failing every reader', () => {
  document.body.innerHTML = grid
  const capture = readOptions(document).capture!
  const older = { ...capture, term: '2026 Fall', collected: '2026-08-01T00:00:00.000Z' }
  const other = (code: string) => ({ ...capture, course: { ...capture.course, code } })
  expect(
    listings({
      [storageKey(older)]: older,
      [storageKey(capture)]: capture,
      'listing:public-2027-Spring:CSCE 1040': capture,
      'listing:public-2027-Spring:MATH 1710': { term: '2027 Spring', course: { code: 'MATH 1710' } },
      // Values that pass a bare RegExp.test once converted to strings.
      'listing:public-2027-Spring:CSCE 2100': { ...other('CSCE 2100'), collected: [capture.collected] },
      'listing:public-2027-Spring:CSCE 2110': { ...other('CSCE 2110'), term: ['2027 Spring'] },
      'listing:public-2027-Spring:CSCE 2120': other(['CSCE 2120'] as unknown as string),
      'listing:public-2027-Spring:CSCE 2130': {
        ...other('CSCE 2130'),
        course: { ...other('CSCE 2130').course, title: 'COMPUTER\r\nSCIENCE' },
      },
      'planner:term': 'demo-2027',
    }),
  ).toEqual([capture, older])
})
it('reads listings saved with this version or before listings had one', () => {
  document.body.innerHTML = grid
  const older = readOptions(document).capture!
  const current = versioned(older)
  expect(older).not.toHaveProperty('version')
  expect(current).toEqual({ ...older, version: listingVersion })
  for (const listing of [older, current]) {
    const all = { [storageKey(listing)]: listing }
    expect(listings(all)).toEqual([listing])
    expect(unreadable(all)).toEqual([])
  }
  for (const version of [0, listingVersion + 1, String(listingVersion), null, [listingVersion]])
    expect(validCapture({ ...older, version }), JSON.stringify(version)).toBe(false)
})
it('names every saved listing it cannot read and ignores other stored values', () => {
  document.body.innerHTML = grid
  const capture = versioned(readOptions(document).capture!)
  const key = 'listing:public-2027-Spring:MATH 1710'
  const all = {
    [storageKey(capture)]: capture,
    // A later release's listing, one filed under another course, and a key of no known form.
    [key]: { ...capture, version: listingVersion + 1 },
    'listing:public-2026-Fall:CSCE 1040': capture,
    'listing:damaged': null,
    'data-notice': { version: 1 },
    'planner:term': 'demo-2027',
  }
  expect(listings(all)).toEqual([capture])
  expect(unreadable(all)).toEqual([
    { key, label: 'MATH 1710 (Spring 2027)' },
    { key: 'listing:public-2026-Fall:CSCE 1040', label: 'CSCE 1040 (Fall 2026)' },
    { key: 'listing:damaged', label: 'Unnamed course' },
  ])
})
it('says in one message which saved options to save again', () => {
  const message = (...keys: string[]) =>
    unreadableMessage(unreadable(Object.fromEntries(keys.map((key) => ['listing:' + key, {}]))))
  const math = 'public-2027-Spring:MATH 1710'
  const csce = 'public-2026-Fall:CSCE 1040'
  expect(message()).toBe('')
  for (const [keys, named] of [
    [[math], 'MATH 1710 (Spring 2027)'],
    [[math, csce], 'MATH 1710 (Spring 2027) and CSCE 1040 (Fall 2026)'],
    // Keys of another form name no course, so those are counted once, after the names.
    [['v2:a', math], 'MATH 1710 (Spring 2027) and 1 other course'],
    [
      ['v2:a', math, 'v2:b', csce, 'v2:c'],
      'MATH 1710 (Spring 2027), CSCE 1040 (Fall 2026) and 3 other courses',
    ],
    [['v2:a'], '1 course'],
    [['v2:a', 'v2:b', 'v2:c'], '3 courses'],
  ] as const)
    expect(message(...keys)).toBe(
      `This version cannot read the saved options for ${named}. Save them again from myUNT.`,
    )
})
it('reads saved listings only in the extension', async () => {
  document.body.innerHTML = grid
  const capture = versioned(readOptions(document).capture!)
  const get = vi.fn(async () => ({ [storageKey(capture)]: capture, 'listing:damaged': {} }))
  vi.stubGlobal('chrome', { storage: { local: { get } } })
  expect(await captures()).toEqual([])
  expect(await unreadableCaptures()).toEqual([])
  expect(get).not.toHaveBeenCalled()
  vi.stubGlobal('location', { protocol: 'chrome-extension:' })
  expect(await captures()).toEqual([capture])
  expect(await unreadableCaptures()).toEqual([{ key: 'listing:damaged', label: 'Unnamed course' }])
})
it('accepts meeting dates only as an ordered pair of real dates that include the weekday', () => {
  document.body.innerHTML = grid
  const capture = readOptions(document).capture!
  const monday = capture.course.sections[1].meetings[0]
  expect(monday).toMatchObject({ day: 1, starts: '2027-01-11', ends: '2027-05-07' })
  const valid = (dates: object) => {
    const copy = structuredClone(capture)
    Object.assign(copy.course.sections[1].meetings[0], dates)
    return validCapture(copy)
  }
  expect(valid({ starts: '2027-01-11', ends: '2027-01-11' })).toBe(true)
  expect(valid({ starts: '2027-03-08', ends: '2027-03-14' })).toBe(true)
  expect(valid({ starts: null, ends: null })).toBe(true)
  for (const dates of [
    { starts: '2027-01-11', ends: null },
    { starts: null, ends: '2027-05-07' },
    { starts: '2027-01-12', ends: '2027-01-17' },
    { starts: '2027-05-07', ends: '2027-01-11' },
    { starts: '2027-02-29', ends: '2027-05-07' },
    { starts: '2027-1-11', ends: '2027-05-07' },
    { starts: '2027-01-11T00:00', ends: '2027-05-07' },
    { starts: ['2027-01-11'], ends: '2027-05-07' },
    { starts: 20270111, ends: '2027-05-07' },
  ])
    expect(valid(dates), JSON.stringify(dates)).toBe(false)
  // Listings saved before meetings had dates omit both fields.
  const older = JSON.parse(
    JSON.stringify(capture, (key, value) => (key === 'starts' || key === 'ends' ? undefined : value)),
  )
  expect(older.course.sections[1].meetings[0]).not.toHaveProperty('starts')
  expect(listings({ [storageKey(older)]: older })).toEqual([older])
})
it('accepts a variable credit maximum only above known credits and within the same bounds', () => {
  document.body.innerHTML = grid
  const capture = readOptions(document).capture!
  // A listing saved with Course Information collapsed has no known credits.
  expect(capture.course).toMatchObject({ credits: null })
  expect(capture.course).not.toHaveProperty('creditsMax')
  expect(validCapture(capture)).toBe(true)
  const valid = (credits: unknown, creditsMax: unknown) =>
    validCapture({ ...capture, course: { ...capture.course, credits, creditsMax } })
  for (const [credits, creditsMax] of [
    [null, null],
    [3, null],
    [3, undefined],
    [1, 6],
    [0, 20],
    [1.5, 2],
  ])
    expect(valid(credits, creditsMax), `${credits} to ${creditsMax}`).toBe(true)
  for (const [credits, creditsMax] of [
    [3, 3],
    [3, 2],
    [1, 21],
    [null, 6],
    [1, '6'],
    [1, NaN],
    [1, Infinity],
    [1, [6]],
  ])
    expect(valid(credits, creditsMax), `${credits} to ${creditsMax}`).toBe(false)
})
it('dates a captured term from its meetings only when every timed meeting has dates', () => {
  const listing = (code: string, ...ranges: [string | null, string | null][]): Capture => ({
    term: '2027 Spring',
    collected: '2026-12-19T00:00:00.000Z',
    course: course(code, [
      section(
        code.slice(-1) + '00',
        'In person',
        ranges.map(([starts, ends], i) => ({ ...meetings([i + 1, 600, 650, null])[0], starts, ends })),
      ),
      section(code.slice(-1) + '01', 'Web', []),
    ]),
  })
  const term = (...saved: Capture[]) => {
    const { starts, ends } = collections(saved).get('public-2027-Spring')!.term
    return [starts, ends]
  }
  const first: [string, string] = ['2027-01-11', '2027-03-05'],
    second: [string, string] = ['2027-03-08', '2027-05-07']
  expect(term(listing('ZZ 1', second), listing('ZZ 2', first, second))).toEqual([
    '2027-01-11',
    '2027-05-07',
  ])
  expect(term(listing('ZZ 1', second))).toEqual(second)
  expect(term(listing('ZZ 1', second), listing('ZZ 2', first, [null, null]))).toEqual(['', ''])
  const older = listing('ZZ 2', first)
  delete (older.course.sections[0].meetings[0] as Partial<Meeting>).starts
  delete (older.course.sections[0].meetings[0] as Partial<Meeting>).ends
  expect(term(listing('ZZ 1', second), older)).toEqual(['', ''])
  expect(term(listing('ZZ 1'))).toEqual(['', ''])
})
it('takes the dates of a term from a class that runs all of it, not from a session before it', () => {
  const listing = (code: string, starts: string | null, ends: string | null, times = false): Capture => {
    const held = times ? [{ ...meetings([1, 600, 650, null])[0], starts, ends }] : []
    const own = { ...section(code.slice(-1), 'Online', held), starts, ends }
    return {
      term: '2027 Spring',
      collected: '2026-12-19T00:00:00.000Z',
      course: course(code, [own]),
    }
  }
  const term = (...saved: Capture[]) => {
    const { starts, ends } = collections(saved).get('public-2027-Spring')!.term
    return [starts, ends]
  }
  const winter = listing('ZZ 1', '2026-12-14', '2027-01-08')
  const half = listing('ZZ 2', '2027-03-15', '2027-05-07', true)
  const whole = listing('ZZ 3', '2027-01-11', '2027-05-07', true)
  expect(term(winter, half, whole)).toEqual(['2027-01-11', '2027-05-07'])
  // Without one, the term reaches from the first date to the last.
  expect(term(half)).toEqual(['2027-03-15', '2027-05-07'])
  expect(term(half, listing('ZZ 4', '2027-01-11', '2027-03-05'))).toEqual(['2027-01-11', '2027-05-07'])
  // A class that says nothing of its dates and has no times changes nothing.
  expect(term(whole, listing('ZZ 5', null, null))).toEqual(['2027-01-11', '2027-05-07'])
  expect(term(whole, listing('ZZ 6', null, null, true))).toEqual(['', ''])
})
it('accepts the dates of a section and how far they are known', () => {
  document.body.innerHTML = grid
  const capture = readOptions(document).capture!
  const valid = (at: number, patch: object) => {
    const copy = structuredClone(capture)
    Object.assign(copy.course.sections[at], patch)
    return validCapture(copy)
  }
  const [online, timed] = [0, 1]
  expect(valid(online, { starts: '2026-12-14', ends: '2027-01-08' })).toBe(true)
  expect(valid(online, { timing: 'arranged' })).toBe(true)
  for (const detailDates of ['unread', 'read']) {
    expect(valid(timed, { detailDates })).toBe(true)
    // Only a class with meetings has any to wait for.
    expect(valid(online, { detailDates })).toBe(false)
  }
  for (const patch of [
    { starts: '2027-01-08', ends: '2026-12-14' },
    { starts: '2026-12-14', ends: null },
    { starts: 'December 14', ends: '2027-01-08' },
    { detailDates: 'later' },
    { detailDates: null },
    { timing: 'arranged' },
  ])
    expect(valid(timed, patch), JSON.stringify(patch)).toBe(false)
  // A class on fifteen weekends has thirty dates.
  const [meeting] = capture.course.sections[timed].meetings
  const held = (count: number) => ({ meetings: Array<Meeting>(count).fill(meeting) })
  expect(valid(timed, held(30))).toBe(true)
  expect(valid(timed, held(31))).toBe(false)
})
it('sends a class without set times as one that fits every schedule', async () => {
  const arranged: Section = { ...section('701', 'In person', []), timing: 'arranged' }
  const unknown: Section = { ...section('702', 'In person', []), timing: 'unknown' }
  const body = JSON.parse(await sent([course('ZZ 1', [arranged, unknown])]))
  expect(body.groups[0].slots.map((slot: { timing: string }) => slot.timing)).toEqual([
    'async',
    'unknown',
  ])
})
it('filters only locally captured sections', () => {
  document.body.innerHTML = grid
  const capture = readOptions(document).capture!
  expect(filterLocal([capture.course], { day: '1', q: 'CSCE' }, 0).items[0].matches).toEqual([
    '90002',
    '90003',
  ])
})

const blank = { room: null, starts: null, ends: null }
const meetings = (...times: [number, number, number, string | null][]): Meeting[] =>
  times.map(([day, start, end, campus]) => ({ day, start, end, campus, ...blank }))
const section = (classNumber: string, mode: string, times: Meeting[]): Section => ({
  classNumber,
  number: '001',
  component: 'Lecture',
  mode,
  status: 'Open',
  seats: 1,
  capacity: 20,
  timing: times.length ? 'scheduled' : 'async',
  instructors: [],
  meetings: times,
})
const course = (code: string, sections: Section[]): Course => ({
  code,
  title: code,
  credits: 3,
  description: '',
  prerequisites: '',
  corequisites: '',
  sections,
  options: sections.map((s) => [s.classNumber]),
  matches: [],
})
const sample = [
  course('ZZ 1', [
    section('200', 'Hybrid', meetings([1, 600, 650, 'Denton'], [2, 800, 850, 'Discovery Park'])),
    section('201', 'In person', meetings([3, 660, 720, 'Denton'])),
  ]),
  course('ZZ 2', [
    section('202', 'In person', meetings([1, 600, 700, 'Denton'])),
    section('203', 'Web', []),
  ]),
]
it.each<[Filters, string[]]>([
  [{ day: '1' }, ['200', '202']],
  [{ day: '2' }, ['200']],
  [{ from: '600' }, ['200', '201', '202']],
  [{ from: '601' }, ['201']],
  [{ from: '700' }, []],
  [{ to: '849' }, ['201', '202']],
  [{ to: '850' }, ['200', '201', '202']],
  [{ campus: 'denton' }, ['201', '202']],
  [{ campus: 'Discovery Park' }, []],
  [{ day: '1', campus: 'Denton' }, ['202']],
  [{ day: '2', campus: 'Denton' }, []],
  [{ day: '2', from: '600', to: '850' }, ['200']],
  [{ day: '3', from: '660', to: '720' }, ['201']],
  [{ mode: 'web' }, ['203']],
  [
    { q: ' ', instructor: ' ', campus: ' ', mode: ' ', status: '', day: '' },
    ['200', '201', '202', '203'],
  ],
])('filters captured meetings like the catalog API: %o', (filters, classes) => {
  expect(filterLocal(sample, filters, 0).items.flatMap((c) => c.matches)).toEqual(classes)
})
const named = (classNumber: string, ...names: string[]) => ({
  ...section(classNumber, 'Web', []),
  instructors: names.map((name) => ({ id: name, name })),
})
const titled = [
  {
    ...course('CSCE 1030', [named('210', 'Avery Reed'), named('211', 'Robin Hale')]),
    title: 'Computer Science I',
  },
  { ...course('CSCE 1040', [named('212', 'Avery Reed', 'Jordan Lee')]), title: 'Computer Science II' },
  { ...course('CHEM 1410', [named('213')]), title: 'General Chemistry I for Science Majors' },
  { ...course('ART 1450', [named('214')]), title: 'Drawing 1: 50% Line' },
]
it.each<[string, string[]]>([
  ['computer science 1', ['210', '211']],
  ['Computer Science 2', ['212']],
  ['computer science 3', []],
  ['comp sci', ['210', '211', '212']],
  ['sci comp', ['210', '211', '212']],
  ['chemistry 1 majors', ['213']],
  ['drawing line 1', ['214']],
  ['csce 1', ['210', '211', '212']],
  ['science 1', ['210', '211', '213']],
  ['csce science 1', ['210', '211']],
  ['science reed', ['210', '212']],
  ['csce1030  hale', ['211']],
  ['lee avery', ['212']],
  ['reed hale', []],
  ['i 1', ['210', '211', '213', '214']],
  ['constructor science', []],
  ['% line', ['214']],
  ['% science', []],
  ['comp_ sci', []],
  // Only the first eight words count.
  ['c o m p u t e r zz', ['210', '211', '212']],
])('the search %o finds its words in any order and place, like the API', (q, classes) => {
  expect(filterLocal(titled, { q }, 0).items.flatMap((c) => c.matches)).toEqual(classes)
})
const subjects = [
  { ...course('ENGL 1310', [named('210')]), title: 'FIRST-YEAR WRITING I' },
  { ...course('ENGL 1320', [named('211')]), title: 'FIRST-YEAR WRITING II' },
  { ...course('MATH 1680', [named('212')]), title: 'ELEM PROB & STAT' },
  { ...course('HIST 2610', [named('213', 'Avery Reed')]), title: 'U S TO 1865' },
  { ...course('MUMH 2040', [named('214')]), title: 'Music Appreciation' },
  { ...course('ZZ 1', [named('215')]), title: 'United States Business Statistics' },
  { ...course('CJUS 4870', [named('216', 'J.R. Vale')]), title: 'U.S.Crime/Justice' },
]
it.each<[string, string[]]>([
  ['english', ['210', '211']],
  ['English 1310', ['210']],
  ['english 2', ['211']],
  ['math', ['212']],
  ['stats', ['212', '215']],
  ['math stats', ['212']],
  ['history', ['213', '214']],
  ['us history', ['213']],
  ['u.s. history', ['213']],
  ['U.S. History', ['213']],
  ['crime u.s.', ['216']],
  ['us crime', ['216']],
  ['vale j.r.', ['216']],
  ['.', ['216']],
  ['history reed', ['213']],
  ['music history', ['214']],
  ['us stats', ['215']],
  ['nglish', []],
  ['english history', []],
])('the search %o finds courses by the name of their subject, like the API', (q, classes) => {
  expect(filterLocal(subjects, { q }, 0).items.flatMap((c) => c.matches)).toEqual(classes)
})
const credited = [
  { ...course('ZZ 1', [section('200', 'Web', [])]), credits: 3 },
  { ...course('ZZ 2', [section('202', 'Web', [])]), credits: 1, creditsMax: 6 },
  { ...course('ZZ 3', [section('204', 'Web', [])]), credits: null, creditsMax: null },
]
it.each<[string, string[]]>([
  ['3', ['ZZ 1', 'ZZ 2']],
  ['3.0', ['ZZ 1', 'ZZ 2']],
  ['1', ['ZZ 2']],
  ['2.5', ['ZZ 2']],
  [' 6 ', ['ZZ 2']],
  ['6.5', []],
  ['0.5', []],
  ['', ['ZZ 1', 'ZZ 2', 'ZZ 3']],
])('credits %o match fixed credits or any value in a variable range, like the API', (credits, codes) => {
  expect(filterLocal(credited, { credits }, 0).items.map((c) => c.code)).toEqual(codes)
})
const later = [
  course('ZZ 1', [section('204', 'In person', meetings([1, 600, 650, 'Denton'], [3, 600, 650, null]))]),
  course('ZZ 2', [section('202', 'Web', meetings([5, 900, 950, 'Frisco']))]),
]
it.each<[Filters, string[]]>([
  [{ campus: 'Denton' }, []],
  [{ day: '1', campus: 'Denton' }, []],
  [{ campus: 'Frisco' }, ['202']],
  [{ day: '1' }, ['204']],
  [{ day: '3' }, ['204']],
  [{ from: '600', to: '650' }, ['204']],
  [{ to: '950' }, ['204', '202']],
])('a meeting with an unknown campus fails only a campus filter: %o', (filters, classes) => {
  expect(filterLocal(later, filters, 0).items.flatMap((c) => c.matches)).toEqual(classes)
})

it('refuses a field outside the documented listing at every level', () => {
  document.body.innerHTML = grid
  const capture = readOptions(document).capture!
  expect(validCapture(structuredClone(capture))).toBe(true)
  const added: [string, (c: Capture) => object][] = [
    ['listing', (c) => c],
    ['course', (c) => c.course],
    ['section', (c) => c.course.sections[1]],
    ['meeting', (c) => c.course.sections[1].meetings[0]],
    ['instructor', (c) => c.course.sections[1].instructors[0]],
  ]
  for (const [level, part] of added) {
    const copy = structuredClone(capture)
    Object.assign(part(copy), { studentId: '11111111' })
    expect(validCapture(copy), level).toBe(false)
    expect(listings({ [storageKey(copy)]: copy }), level).toEqual([])
  }
})
it('checks requirement text on every stored section', () => {
  document.body.innerHTML = grid
  const capture = readOptions(document).capture!
  for (const requirements of ['Too long'.repeat(600), 'Multi\nline', null, {}, ['not text']]) {
    Object.assign(capture.course.sections[0], { requirements })
    expect(validCapture(capture)).toBe(false)
  }
})
