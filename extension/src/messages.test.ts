// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  accepts,
  gradeDetails,
  gradeSummary,
  listingLimit,
  savedListing,
  supported,
  validMessage,
} from './messages'
import { readCourse } from './parser'
import grid from '../fixtures/class-options.html?raw'
import { unverifiedCampus } from '../../shared/public'
import type { Coverage, History } from '../../shared/model'
import { underFive } from '../../shared/grades'

it('limits adapters to known PeopleSoft search pages', () => {
  const url = 'https://my.unt.edu/psc/ps_4/EMPLOYEE/SA/c/SSR_STUDENT_FL.SSR_MD_SP_FL.GBL'
  expect(supported(url)).toBe(true)
  expect(supported(url.replace('ps_4', 'ps'))).toBe(true)
  expect(supported(url.replace('my.unt.edu', 'my.unt.edu.example.com'))).toBe(false)
  expect(supported(url.replace('MD_SP', 'ENROLL'))).toBe(false)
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

describe('saved listings', () => {
  document.body.innerHTML = grid
  const capture = readCourse(document)!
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

it('summarizes one source and grading convention in the newest period', () => {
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
    first: '2017 Fall',
    sample: 100,
    source: 'Public grade records',
    shares: [
      ['A', 40],
      ['B', 10],
      ['F', 50],
    ],
    others: '',
    left: '',
    newer: '',
    coverage: ['No count of left-out sections was recorded for Fall 2018.', underFive],
  })
  expect(gradeSummary(grades)).toBe('Fall 2018 · A grades 40.0% of 100 outcomes · Public grade records')
  expect(gradeDetails(history([]))).toBeNull()
  expect(gradeDetails(history([row('2018 Fall', 'Letter grades', {})]))).toBeNull()
  expect(gradeSummary(null)).toBe('No verified grade history.')
})

it('orders periods by season when the API lists one year by instructor', () => {
  const grades = gradeDetails(
    history([
      row('2019 Spring', 'Letter grades', { A: 10 }),
      row('2019 Summer', 'Letter grades', { A: 3, B: 1 }),
      row('2018 Fall', 'Letter grades', { A: 5 }),
      row('2017 Spring', 'Letter grades', { B: 5 }),
      row('2017 Summer', 'Letter grades', { A: 5 }),
    ]),
  )
  expect(grades).toMatchObject({ period: '2019 Summer', first: '2017 Spring', sample: 4 })
})

it('only links to secure grade sources without embedded credentials', () => {
  const urlFor = (url: string) =>
    gradeDetails(history([{ ...row('2025 Fall', 'Letter grades', { A: 12 }), url }]))?.url
  expect(urlFor('https://example.org/grades')).toBe('https://example.org/grades')
  for (const url of ['https://test@example.org', 'http://example.org', 'javascript:void(0)', '/'])
    expect(urlFor(url)).toBeUndefined()
})

it('groups codes outside the grading list and says what UNT defines', () => {
  const grades = gradeDetails(
    history([row('2025 Fall', 'Letter grades', { A: 10, WB: 2, W: 4, WA: 3, AU: 1 })]),
  )
  expect(grades?.shares).toEqual([
    ['A', 50],
    ['W', 20],
    ['Other', 30],
  ])
  expect(grades?.others).toBe(
    "AU 1 (audit), WA 3 (administrative withdrawal), WB 2 (not defined in UNT's catalog)",
  )
})

it('says which sections of the newest period and series are not shown', () => {
  const series = { source: 'Public grade records', url: '', convention: 'Letter grades' }
  const coverage: Coverage[] = [
    {
      ...series,
      period: '2025 Fall',
      shown: 12,
      excluded: [
        { reason: 'no_grades', sections: 3, students: null },
        { reason: 'missing_instructor', sections: 1, students: 7 },
        { reason: 'enrollment_mismatch', sections: 2, students: 310 },
      ],
    },
    {
      ...series,
      period: '2025 Spring',
      shown: 1,
      excluded: [{ reason: 'blank_grade', sections: 4, students: 99 }],
    },
    {
      ...series,
      period: '2025 Fall',
      convention: 'Pass/fail',
      shown: 1,
      excluded: [{ reason: 'zero_count', sections: 5, students: 60 }],
    },
  ]
  const grades = gradeDetails(history([row('2025 Fall', 'Letter grades', { A: 30, B: 10 })], coverage))
  expect(grades).toMatchObject({
    left: '3 of 15 sections not shown',
    coverage: [
      '3 of 15 sections not shown: 1 section (7 students): no instructor named; ' +
        '2 sections (310 students): grade totals that do not match enrollment. ' +
        '3 more sections list no grades.',
      underFive,
    ],
  })
  expect(gradeSummary(grades)).toBe(
    'Fall 2025 · A grades 75.0% of 40 outcomes · 3 of 15 sections not shown · Public grade records',
  )
  const one = gradeDetails(
    history(
      [row('2025 Fall', 'Letter grades', { A: 30 })],
      [
        {
          ...series,
          period: '2025 Fall',
          shown: 2,
          excluded: [{ reason: 'missing_instructor', sections: 1, students: 22 }],
        },
      ],
    ),
  )
  expect(one?.coverage).toEqual([
    '1 of 3 sections (22 students) not shown: no instructor named.',
    underFive,
  ])
  const all = gradeDetails(
    history(
      [row('2025 Fall', 'Letter grades', { A: 30 })],
      [{ ...series, period: '2025 Fall', shown: 2, excluded: [] }],
    ),
  )
  expect(all).toMatchObject({ left: '', coverage: ['All 2 sections with grades are shown.', underFive] })
  expect(gradeSummary(all)).toBe('Fall 2025 · A grades 100.0% of 30 outcomes · Public grade records')
})

it('explains a course whose every section in the newest period was left out', () => {
  const series = { source: 'Public grade records', url: '', convention: 'Letter grades' }
  const grades = gradeDetails(
    history(
      [],
      [
        {
          ...series,
          period: '2024 Fall',
          shown: 0,
          excluded: [{ reason: 'duplicate_grade', sections: 2, students: 41 }],
        },
        {
          ...series,
          period: '2025 Fall',
          shown: 0,
          excluded: [{ reason: 'ambiguous_instructor', sections: 1, students: 18 }],
        },
      ],
    ),
  )
  expect(grades).toMatchObject({
    period: '2025 Fall',
    first: '2024 Fall',
    sample: 0,
    shares: [],
    left: '1 of 1 section not shown',
    coverage: [
      '1 of 1 section (18 students) not shown: different grades listed under each instructor.',
      underFive,
    ],
  })
  expect(gradeSummary(grades)).toBe(
    'Fall 2025 · No outcomes shown · 1 of 1 section not shown · Public grade records',
  )
})

it('notes newer semesters in which every section with grades was left out', () => {
  const recent = { source: 'Recent release', url: '', convention: 'Recent codes' }
  const older = { ...row('2018 Fall', 'Letter grades', { A: 7, B: 3 }) }
  const left = (period: string, excluded: Coverage['excluded']): Coverage => ({
    ...recent,
    period,
    shown: 0,
    excluded,
  })
  const one = gradeDetails(
    history(
      [older],
      [
        { ...older, shown: 1, excluded: [] },
        left('2025 Fall', [{ reason: 'missing_instructor', sections: 1, students: 11 }]),
      ],
    ),
  )
  expect(one).toMatchObject({
    period: '2018 Fall',
    sample: 10,
    newer: 'no grades shown for Fall 2025',
    coverage: [
      'The one section with grades is shown.',
      'For Fall 2025, 1 of 1 section (11 students) not shown: no instructor named.',
      underFive,
    ],
  })
  expect(gradeSummary(one)).toBe(
    'Fall 2018 · A grades 70.0% of 10 outcomes · no grades shown for Fall 2025 · Public grade records',
  )
  const several = gradeDetails(
    history(
      [older],
      [
        left('2025 Fall', [{ reason: 'enrollment_mismatch', sections: 3, students: 191 }]),
        left('2023 Spring', [
          { reason: 'no_grades', sections: 1, students: null },
          { reason: 'enrollment_mismatch', sections: 3, students: 178 },
        ]),
        left('2024 Fall', [{ reason: 'enrollment_mismatch', sections: 2, students: 120 }]),
      ],
    ),
  )
  expect(several).toMatchObject({
    period: '2018 Fall',
    newer: 'no grades shown for 3 newer semesters',
    coverage: [
      'No count of left-out sections was recorded for Fall 2018.',
      'From Spring 2023 to Fall 2025, 8 of 8 sections (489 students) not shown: grade totals ' +
        'that do not match enrollment. 1 more section lists no grades.',
      underFive,
    ],
  })
  expect(gradeSummary(several)).toBe(
    'Fall 2018 · A grades 70.0% of 10 outcomes · no grades shown for 3 newer semesters · ' +
      'Public grade records',
  )
})

it('counts one series for each newer semester that more than one release covers', () => {
  const older = row('2018 Fall', 'Letter grades', { A: 7, B: 3 })
  const release = (source: string, convention: string, excluded: Coverage['excluded']): Coverage => ({
    source,
    url: '',
    convention,
    period: '2025 Fall',
    shown: 0,
    excluded,
  })
  const another = release('Another copy', 'Recent codes', [
    { reason: 'enrollment_mismatch', sections: 2, students: 120 },
  ])
  // The newest record's series counts when it covers the semester, though another sorts first.
  const own = gradeDetails(
    history(
      [older],
      [
        another,
        release('Public grade records', 'Letter grades', [
          { reason: 'missing_instructor', sections: 1, students: 11 },
        ]),
      ],
    ),
  )
  expect(own?.coverage[1]).toBe(
    'For Fall 2025, 1 of 1 section (11 students) not shown: no instructor named.',
  )
  // Otherwise the series whose source sorts first counts.
  const first = gradeDetails(
    history(
      [older],
      [
        release('Recent release', 'Recent codes', [
          { reason: 'enrollment_mismatch', sections: 3, students: 191 },
        ]),
        another,
      ],
    ),
  )
  expect(first).toMatchObject({
    newer: 'no grades shown for Fall 2025',
    coverage: [
      'No count of left-out sections was recorded for Fall 2018.',
      'For Fall 2025, 2 of 2 sections (120 students) not shown: grade totals that do not match ' +
        'enrollment.',
      underFive,
    ],
  })
})
