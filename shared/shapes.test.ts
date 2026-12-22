import { expect, it } from 'vitest'
import * as shapes from './shapes'

const section = {
  classNumber: '11002',
  number: '002',
  component: 'Lecture',
  mode: 'In person',
  status: 'Open',
  seats: 12,
  capacity: 40,
  timing: 'scheduled',
  instructors: [{ id: 'test:a', name: 'Test Instructor' }],
  meetings: [
    { day: 1, start: 540, end: 590, campus: 'Denton', room: 'TEST 100', starts: null, ends: null },
  ],
}
const course = {
  code: 'CSCE 1030',
  title: 'Test course',
  credits: 3,
  creditsMax: null,
  description: '',
  prerequisites: '',
  corequisites: '',
  sections: [section],
  options: [['11002']],
  matches: ['11002'],
}
const series = {
  period: '2025 Fall',
  source: 'Test grades',
  url: 'https://example.org/',
  convention: 'A',
}
const grades = {
  records: [{ ...series, instructor: 'Test Instructor', counts: { A: 5 }, sample: 5 }],
  coverage: [{ ...series, shown: 1, excluded: [{ reason: 'no_grades', sections: 1, students: null }] }],
}
const taught = {
  code: 'CSCE 1030',
  title: 'Test course',
  latest: '2025 Fall',
  semesters: 2,
  counts: { A: 5 },
  sample: 5,
  source: 'Test grades',
  url: 'https://example.org/',
  convention: 'A',
}
const costs = { outsideHours: 0, gaps: 0, instructors: 0, days: 0, transfers: 0, longDays: 0 }
const plan = {
  classes: { 'CSCE 1030': ['11002'] },
  penalty: 0,
  breakdown: costs,
  days: 1,
  gapMinutes: 0,
  transfers: 0,
  longestDay: 50,
  outsideMinutes: 0,
}
const results = { plans: [plan], reasons: [], truncated: false }

it('accepts the answers the API gives, with null and optional fields', () => {
  expect(shapes.course(course)).toBe(true)
  expect(shapes.course({ ...course, credits: null, creditsMax: 4 })).toBe(true)
  expect(shapes.course({ ...course, sections: [{ ...section, seats: null, capacity: null }] })).toBe(
    true,
  )
  const online = { timing: 'arranged', meetings: [], starts: '2027-03-15', ends: '2027-05-07' }
  expect(shapes.course({ ...course, sections: [{ ...section, ...online }] })).toBe(true)
  expect(shapes.page({ items: [course], hasMore: false })).toBe(true)
  expect(shapes.grades(grades)).toBe(true)
  expect(shapes.grades({ records: [], coverage: [] })).toBe(true)
  expect(shapes.grades({ ...grades, formerCode: 'TEST 1000' })).toBe(true)
  expect(shapes.grades({ ...grades, formerCode: 1000 })).toBe(false)
  expect(shapes.results(results)).toBe(true)
  const optional = { plans: [{ ...plan, omitted: ['ART 1300'] }], unavailable: { 'ART 1300': 'Full' } }
  expect(shapes.results({ ...results, ...optional, busy: true })).toBe(true)
})

it('reads a term with or without what its catalog covers and an example', () => {
  const term = {
    id: 'spring-2027',
    label: 'Spring 2027',
    starts: '2027-01-11',
    ends: '2027-05-07',
    collected: '2026-12-22',
    kind: 'official',
    source: 'Test catalog',
  }
  const example = { codes: ['CSCE 1030'], pinned: ['11002'] }
  expect(shapes.term(term)).toBe(true)
  expect(shapes.term({ ...term, scope: null, example: null })).toBe(true)
  expect(shapes.term({ ...term, scope: 'Test courses', example })).toBe(true)
  for (const wrong of [{ scope: 5 }, { example: ['CSCE 1030'] }, { example: { codes: ['CSCE 1030'] } }])
    expect(shapes.term({ ...term, ...wrong }), JSON.stringify(wrong)).toBe(false)
})

it('reads the courses of instructors, with a course that has no title and a name without records', () => {
  const answer = (courses: unknown) => ({ instructors: [{ name: 'Test Instructor', courses }] })
  expect(shapes.instructors(answer([taught, { ...taught, title: null, later: 1 }]))).toBe(true)
  expect(shapes.instructors(answer([]))).toBe(true)
  expect(shapes.instructors({ instructors: [] })).toBe(true)
  for (const wrong of [undefined, [{ ...taught, counts: { A: '5' } }], [{ ...taught, latest: null }]])
    expect(shapes.instructors(answer(wrong))).toBe(false)
  expect(shapes.instructors([])).toBe(false)
})

it('reads the grades of courses in short', () => {
  const { title, ...totals } = taught
  const instructor = {
    name: 'Test Instructor',
    latest: '2025 Fall',
    semesters: 1,
    counts: {},
    sample: 0,
  }
  const summary = { ...totals, instructorCount: 6, instructors: [instructor] }
  const answer = (patch: object) => ({ courses: [{ ...summary, ...patch }] })
  expect(shapes.summaries(answer({}))).toBe(true)
  expect(shapes.summaries(answer({ url: null, instructors: [], instructorCount: 0 }))).toBe(true)
  expect(shapes.summaries({ courses: [] })).toBe(true)
  for (const wrong of [
    { instructorCount: undefined },
    { instructors: [{ ...instructor, counts: null }] },
    { counts: { A: '5' } },
  ])
    expect(shapes.summaries(answer(wrong))).toBe(false)
  expect(shapes.summaries([])).toBe(false)
})

it('accepts fields and codes that a later API adds', () => {
  const later = { ...section, status: 'Reserved', timing: 'hybrid', campusName: 'Denton' }
  expect(shapes.course({ ...course, sections: [later], waitlist: 3 })).toBe(true)
  const reason = { reason: 'a_later_reason', sections: 1, students: 9, share: 0.1 }
  expect(shapes.grades({ ...grades, coverage: [{ ...grades.coverage[0], excluded: [reason] }] })).toBe(
    true,
  )
  expect(shapes.results({ ...results, plans: [{ ...plan, breakdown: { ...costs, walking: 2 } }] })).toBe(
    true,
  )
})

it('refuses answers without a field a page reads', () => {
  // Grade answers were once a plain list, which no page can read as an object.
  expect(shapes.grades(grades.records)).toBe(false)
  expect(shapes.grades({ records: grades.records })).toBe(false)
  expect(shapes.grades({ records: [{ ...grades.records[0], counts: { A: '5' } }], coverage: [] })).toBe(
    false,
  )
  expect(shapes.course({ ...course, sections: [{ ...section, meetings: undefined }] })).toBe(false)
  expect(shapes.course({ ...course, sections: [{ ...section, instructors: [null] }] })).toBe(false)
  expect(shapes.course({ ...course, options: ['11002'] })).toBe(false)
  expect(shapes.results({ ...results, plans: [{ classes: plan.classes }] })).toBe(false)
  expect(shapes.results({ ...results, plans: [{ ...plan, classes: ['11002'] }] })).toBe(false)
  for (const value of [null, undefined, 'text', 1, []]) expect(shapes.page(value)).toBe(false)
})
