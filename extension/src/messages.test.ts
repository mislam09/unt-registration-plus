// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  accepts,
  gradeDetails,
  gradeSummary,
  listingLimit,
  savedListing,
  send,
  supported,
  validMessage,
} from './messages'
import { readOptions } from './parser'
import grid from '../fixtures/class-options.html?raw'
import manifest from '../manifest.json'
import { unverifiedCampus } from '../../shared/public'
import type { Coverage, History } from '../../shared/model'

describe('the pages the extension runs on', () => {
  const page = (host: string, site: string, component: string) =>
    `https://${host}/psc/${site}/EMPLOYEE/SA/c/SSR_STUDENT_FL.${component}.GBL`
  // Search results, then class options as myUNT opens them signed out and signed in.
  const components = ['SSR_CLSRCH_ES_FL', 'SSR_MD_SP_FL', 'SSR_MD_CRSEINFO_FL']

  it.each(components)('accepts %s on myUNT only', (component) => {
    expect(supported(page('my.unt.edu', 'ps', component))).toBe(true)
    expect(supported(page('my.unt.edu', 'ps_42', component) + '?Action=U&MD=Y')).toBe(true)
    expect(supported(page('my.unt.edu.example.com', 'ps', component))).toBe(false)
    expect(supported(page('my.unt.edu', 'ps', component).replace('https:', 'http:'))).toBe(false)
  })

  it('refuses every other myUNT page', () => {
    for (const component of ['SSR_MD_ENROLL_FL', 'SSR_CRSE_INFO_FL', 'SSR_CLSRCH_MAIN_FL', 'SSR_MD_FL'])
      expect(supported(page('my.unt.edu', 'ps', component))).toBe(false)
  })

  it('are the same in the manifest', () => {
    expect(manifest.content_scripts.flatMap((script) => script.matches)).toEqual(
      components.map((component) => page('my.unt.edu', 'ps*', component) + '*'),
    )
  })
})
it('rejects unexpected commands and invalid identifiers', () => {
  expect(validMessage({ type: 'history', code: 'CSCE 1030' })).toBe(true)
  expect(validMessage({ type: 'history', code: 'https://example.org' })).toBe(false)
  expect(validMessage({ type: 'save', capture: {} })).toBe(false)
  expect(validMessage({ type: 'unknown' })).toBe(false)
  expect(validMessage(null)).toBe(false)
  expect(validMessage({ type: 'open' })).toBe(true)
  expect(validMessage({ type: 'open', term: '2027 Spring', code: 'CSCE 1030' })).toBe(true)
  expect(validMessage({ type: 'open', term: ['2027 Spring'] })).toBe(false)
  expect(validMessage({ type: 'saved', term: '2027 Spring', code: 'CSCE 1030' })).toBe(true)
  expect(validMessage({ type: 'saved', code: 'CSCE 1030' })).toBe(false)
  expect(validMessage({ type: 'saved', term: '2027 Spring', code: 'listing:x' })).toBe(false)
  expect(validMessage({ type: 'consent' })).toBe(true)
})

describe('a message the worker does not answer', () => {
  afterEach(() => vi.unstubAllGlobals())
  const ask = (runtime: object) => {
    vi.stubGlobal('chrome', { runtime })
    return send({ type: 'history', code: 'CSCE 1030' })
  }
  const sendMessage = async () => {
    throw new Error('Synthetic failure')
  }
  it('asks for a reload once the extension was updated under the page', async () => {
    const updated = {
      ok: false,
      error: 'UNT Registration Plus was updated. Reload this page to keep using it.',
    }
    expect(await ask({ id: undefined, sendMessage })).toEqual(updated)
    expect(await ask({ id: undefined })).toEqual(updated)
  })
  it('asks for another attempt while the extension is still there', async () => {
    expect(await ask({ id: 'extension-id', sendMessage })).toEqual({
      ok: false,
      error: 'This did not work. Try again.',
    })
  })
})

describe('saved listings', () => {
  document.body.innerHTML = grid
  const capture = readOptions(document).capture!
  const course = capture.course
  const section = course.sections[1]
  const listing = (patch: object) => ({ ...capture, course: { ...course, ...patch } })
  // Each edit changes one field of the scheduled section 90002 and keeps every option valid.
  const edit = (patch: object) =>
    listing({ sections: course.sections.map((s, i) => (i === 1 ? { ...s, ...patch } : s)) })
  const meeting = (patch: object) =>
    edit({ meetings: section.meetings.map((m, i) => (i === 0 ? { ...m, ...patch } : m)) })
  const spare = (classNumber: unknown) =>
    listing({ sections: [...course.sections, { ...section, classNumber }] })
  const extra = Array.from({ length: 7 }, (_, i) => ({ ...section, classNumber: String(91000 + i) }))
  const bundle = (size: number) =>
    listing({
      sections: [...course.sections, ...extra],
      options: [...course.options, extra.slice(0, size).map((s) => s.classNumber)],
    })
  it('keeps local instructor IDs for the same section and name, even after a reorder', () => {
    const prior = edit({
      instructors: [
        { id: '90002-0', name: 'First Sample' },
        { id: '90002-1', name: 'Instructor Sample' },
      ],
    })
    const saved = savedListing(capture, prior)
    expect(saved.course.sections[1].instructors[0].id).toBe('90002-1')
    expect(section.instructors[0].id).toBe('90002-0')
    expect(validMessage({ type: 'save', capture: saved })).toBe(true)
  })

  it('does not reuse instructor IDs across sections, terms or removed listings', () => {
    const first = savedListing(capture, undefined)
    const ids = first.course.sections.flatMap((s) => s.instructors.map((i) => i.id))
    expect(new Set(ids).size).toBe(5)
    for (const previous of [null, { ...first, term: '2028 Spring' }, edit({ number: '900' })]) {
      const saved = savedListing(capture, previous)
      const id = saved.course.sections[1].instructors[0].id
      expect(ids).not.toContain(id)
      expect(id).not.toBe('90002-0')
    }
  })

  const accepted: [string, unknown][] = [
    ['parsed listing', capture],
    ['unchanged section', edit({})],
    ['unchanged meeting', meeting({})],
    ['section with unconfirmed times', edit({ timing: 'unknown', meetings: [] })],
    ['section outside every option', spare('91009')],
    ['six-component option', bundle(6)],
    ['match of a known section', listing({ matches: ['90002'] })],
    [
      'accented instructor name with a non-breaking space',
      edit({ instructors: [{ id: '90002-0', name: 'José\u00a0Núñez' }] }),
    ],
    ['room with a non-control symbol', meeting({ room: 'GAB 105 · Annex' })],
  ]
  // Control characters, U+0000 to U+001F and U+007F to U+009F, in each free-text field.
  const controls: [string, unknown][] = [
    ['null in the title', listing({ title: 'COMPUTER\u0000SCIENCE I' })],
    ['line break in the description', listing({ description: 'Intro\nto programming' })],
    ['carriage return in the prerequisites', listing({ prerequisites: 'CSCE 1025\r' })],
    ['tab in the corequisites', listing({ corequisites: '\tCSCE 1035' })],
    ['escape in the component', edit({ component: 'Lecture\u001b[2J' })],
    ['delete in the mode', edit({ mode: 'Online\u007f' })],
    ['line break in the room', meeting({ room: 'NTDP\nB185' })],
    ['next-line control in the campus', meeting({ campus: 'Denton\u0085' })],
    [
      'last C1 control in an instructor id',
      edit({ instructors: [{ id: '90002-0\u009f', name: 'A B' }] }),
    ],
    ['bell in an instructor name', edit({ instructors: [{ id: '90002-0', name: 'Instructor\u0007' }] })],
  ]
  const variants: [string, unknown][] = [
    ['missing collection time', { ...capture, collected: undefined }],
    ['unparseable collection time', { ...capture, collected: '2027-13-45T99:00:00Z' }],
    ['term in an array', { ...capture, term: [capture.term] }],
    ['collection time in an array', { ...capture, collected: [capture.collected] }],
    ['course code in an array', listing({ code: [course.code] })],
    ['long title', listing({ title: 'x'.repeat(161) })],
    ['non-string option', listing({ options: [[5]] })],
    ['option with unknown section', listing({ options: [['99999']] })],
    ['seven-component option', bundle(7)],
    ['repeated section', listing({ sections: [...course.sections, section] })],
    ['class number in an array', spare(['91009'])],
    ['non-string match', listing({ matches: [90002] })],
    ['match of an unknown section', listing({ matches: ['99999'] })],
    ['section number in an array', edit({ number: [section.number] })],
    ['unknown status', edit({ status: 'Full' })],
    ['negative seat count', edit({ seats: -1 })],
    ['fractional capacity', edit({ capacity: 1.5 })],
    ['unknown timing', edit({ timing: 'weekly', meetings: [] })],
    ['scheduled without meetings', edit({ meetings: [] })],
    ['async with meetings', edit({ timing: 'async' })],
    ['missing instructors', edit({ instructors: null })],
    ['non-string instructor', edit({ instructors: [{ id: '90002-0', name: 5 }] })],
    ['invalid day', meeting({ day: 'x' })],
    ['day as text', meeting({ day: '1' })],
    ['day after Sunday', meeting({ day: 8 })],
    ['reversed meeting', meeting({ end: 0 })],
    ['meeting past midnight', meeting({ end: 1441 })],
    ['long room', meeting({ room: 'x'.repeat(121) })],
    ['long campus', meeting({ campus: 'x'.repeat(41) })],
    // Only documented fields are stored, at every level.
    ['note beside the listing', { ...capture, note: 'Synthetic note' }],
    ['student ID on the course', listing({ studentId: '11111111' })],
    ['cart state on a section', edit({ cart: 'in cart' })],
    ['extra meeting field', meeting({ extra: 'Synthetic' })],
    [
      'extra instructor field',
      edit({ instructors: [{ id: '90002-0', name: 'A B', email: 'synthetic@example.com' }] }),
    ],
  ]
  it.each(accepted)('%s is accepted', (_, value) => {
    expect(validMessage({ type: 'save', capture: value })).toBe(true)
  })
  it.each(variants)('%s is rejected', (_, value) => {
    expect(validMessage({ type: 'save', capture: value })).toBe(false)
  })
  it.each(controls)('%s is rejected', (_, value) => {
    expect(validMessage({ type: 'save', capture: value })).toBe(false)
  })
  it('bounds the stored size of the whole listing', () => {
    // Requirements on fifty more sections fill the listing, and the description makes up the rest.
    const padded = (length: number) => {
      const added = Array.from({ length: 50 }, (_, i) => ({
        ...section,
        classNumber: String(93000 + i),
        requirements: '',
      }))
      const copy = listing({ sections: [...course.sections, ...added], description: '' })
      const each = Math.floor((length - JSON.stringify(copy).length) / added.length)
      for (const s of added) s.requirements = 'x'.repeat(each)
      copy.course.description = 'x'.repeat(length - JSON.stringify(copy).length)
      expect(JSON.stringify(copy)).toHaveLength(length)
      return copy
    }
    expect(validMessage({ type: 'save', capture: padded(listingLimit) })).toBe(true)
    expect(validMessage({ type: 'save', capture: padded(listingLimit + 1) })).toBe(false)
  })
  it('fits a listing at the section and option limits with dated meetings and credit ranges', () => {
    const [monday] = section.meetings
    expect(monday).toMatchObject({ starts: '2027-01-11', ends: '2027-05-07' })
    const week = [1, 2, 3, 4, 5].map((day) => ({
      ...monday,
      day,
      room: 'NTDP B185 / NTDP B190',
      campus: unverifiedCampus,
    }))
    const sections = Array.from({ length: 150 }, (_, i) => {
      const classNumber = String(92000 + i)
      return {
        ...section,
        classNumber,
        number: String(i + 1).padStart(3, '0'),
        status: 'Waitlist',
        seats: null,
        capacity: null,
        meetings: week,
        instructors: [0, 1, 2].map((n) => ({
          id: classNumber + '-' + n,
          name: 'Instructor Sample-Example',
        })),
      }
    })
    const options = Array.from({ length: 120 }, (_, i) =>
      [0, 25, 50, 75, 100, 125].map((k) => sections[(i + k) % 150].classNumber),
    )
    const maximal = listing({ credits: 1, creditsMax: 6, sections, options })
    expect(JSON.stringify(maximal).length).toBeGreaterThan(150000)
    expect(validMessage({ type: 'save', capture: maximal })).toBe(true)
  })
})

it('accepts commands only from the popup and top frames of supported pages', () => {
  const id = 'extension-id'
  const popup = 'chrome-extension://extension-id/popup.html'
  const page = 'https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_CLSRCH_ES_FL.GBL'
  expect(accepts({ id, url: popup }, id, popup)).toBe(true)
  expect(accepts({ id, url: page, frameId: 0 }, id, popup)).toBe(true)
  expect(accepts({ id: 'other', url: page, frameId: 0 }, id, popup)).toBe(false)
  expect(accepts({ id, url: page, frameId: 3 }, id, popup)).toBe(false)
  expect(accepts({ id, url: page.replace('CLSRCH_ES', 'ENROLL'), frameId: 0 }, id, popup)).toBe(false)
  expect(accepts({ id, url: 'chrome-extension://extension-id/index.html' }, id, popup)).toBe(false)
  expect(accepts({ id }, id, popup)).toBe(false)
})

const history = (records: History[], coverage: Coverage[] = []) => ({ records, coverage })
const row = (period: string, convention: string, counts: Record<string, number>): History => ({
  period,
  instructor: 'Sample',
  source: 'Public grade records',
  url: '',
  convention,
  counts,
  sample: Object.values(counts).reduce((a, b) => a + b, 0),
})

it('sums one source and grading convention in the newest semester', () => {
  const grades = gradeDetails(
    history([
      row('2018 Fall', 'Letter grades', { A: 30, B: 10 }),
      row('2018 Fall', 'Letter grades', { A: 10, F: 50 }),
      row('2018 Fall', 'Pass/fail', { A: 100 }),
      { ...row('2018 Fall', 'Letter grades', { B: 50 }), source: 'Another release' },
      { ...row('2018 Fall', 'Letter grades', { C: 90 }), url: 'https://example.org/' },
      { ...row('2016 Fall', 'Letter grades', { F: 5 }), source: 'Earlier release' },
      row('2017 Fall', 'Letter grades', { A: 100 }),
    ]),
  )
  expect(grades).toEqual({
    period: '2018 Fall',
    students: 100,
    shares: [
      ['A', 40],
      ['B', 10],
      ['F', 50],
    ],
  })
  expect(gradeSummary('CSCE 1030', grades)).toBe('Fall 2018 · 100 students')
})

it('lists grades from A to F whichever the first record has', () => {
  const grades = gradeDetails(
    history([
      row('2025 Fall', 'Letter grades', { A: 4, B: 3, C: 5, F: 1, W: 2 }),
      row('2025 Fall', 'Letter grades', { WB: 1, W: 2, P: 1, I: 1, F: 1, D: 2, A: 2 }),
    ]),
  )
  expect(grades?.shares).toEqual([
    ['A', 24],
    ['B', 12],
    ['C', 20],
    ['D', 8],
    ['F', 8],
    ['I', 4],
    ['P', 4],
    ['W', 16],
    ['Other', 4],
  ])
})

it('orders periods by season when the API lists one year by instructor', () => {
  const grades = gradeDetails(
    history([
      row('2019 Spring', 'Letter grades', { A: 10 }),
      row('2019 Summer', 'Letter grades', { A: 3, B: 1 }),
      row('2018 Fall', 'Letter grades', { A: 5 }),
    ]),
  )
  expect(grades).toMatchObject({ period: '2019 Summer', students: 4 })
})

it('groups codes outside the grading list', () => {
  const grades = gradeDetails(
    history([row('2025 Fall', 'Letter grades', { A: 10, WB: 2, W: 4, WA: 3, AU: 1 })]),
  )
  expect(grades?.shares).toEqual([
    ['A', 50],
    ['W', 20],
    ['Other', 30],
  ])
})

describe('sections behind the grades', () => {
  const series = { source: 'Public grade records', url: '', convention: 'Letter grades' }
  const release = (period: string, shown: number, excluded: Coverage['excluded']): Coverage => ({
    ...series,
    period,
    shown,
    excluded,
  })
  const summary = (coverage: Coverage[], students = 40) =>
    gradeSummary(
      'CSCE 1030',
      gradeDetails(history([row('2025 Fall', 'Letter grades', { A: students })], coverage)),
    )

  it('counts those of the same semester and series that list grades', () => {
    const coverage = [
      release('2025 Fall', 12, [
        { reason: 'no_grades', sections: 3, students: null },
        { reason: 'missing_instructor', sections: 1, students: 7 },
        { reason: 'enrollment_mismatch', sections: 2, students: 310 },
      ]),
      release('2025 Spring', 1, [{ reason: 'blank_grade', sections: 4, students: 99 }]),
      { ...release('2025 Fall', 1, []), convention: 'Pass/fail' },
    ]
    expect(summary(coverage)).toBe('Fall 2025 · 40 students in 12 of 15 sections')
  })

  it('gives one number when all of them are included', () => {
    expect(summary([release('2025 Fall', 2, [])], 1234)).toBe('Fall 2025 · 1,234 students in 2 sections')
    expect(summary([release('2025 Fall', 1, [])], 1)).toBe('Fall 2025 · 1 student in 1 section')
  })

  it('names the newest semester with grades when a newer one has none', () => {
    const newer = release('2025 Fall', 0, [{ reason: 'missing_instructor', sections: 1, students: 11 }])
    const older = row('2018 Fall', 'Letter grades', { A: 7, B: 3 })
    const grades = gradeDetails(history([older], [newer, release('2018 Fall', 1, [])]))
    expect(gradeSummary('CSCE 1030', grades)).toBe('Fall 2018 · 10 students in 1 section')
    // Coverage alone holds no grades.
    expect(gradeDetails(history([], [newer]))).toBeNull()
  })
})

it('says when a course has no grades to show', () => {
  expect(gradeDetails(history([]))).toBeNull()
  expect(gradeDetails(history([row('2018 Fall', 'Letter grades', {})]))).toBeNull()
  expect(gradeSummary('CSCE 1030', null)).toBe('No grades to show for CSCE 1030.')
})
